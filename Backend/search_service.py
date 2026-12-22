"""The search itself: Google Maps -> crawl every company website -> save to MySQL.

This is the old Streamlit "Start Scraping" code (app.py) moved into a background
job, so the React page can start it and then watch the live log + progress.

Same rules as before:
  * Google Places "Text Search" pages of up to 20 companies, with retries on 5xx
  * if a query runs out of pages, 3 related queries are tried
  * companies already scraped before (per client, in MySQL) are skipped as duplicates
  * websites are crawled 3 at a time
  * every page of results is saved to MySQL straight away, and the daily usage
    (companies used / searches used) is updated at the same moment
  * if the daily company limit is not full but all searches are used, 1 bonus
    search is granted automatically
  * one line is added to the search history at the end
"""

import json
import threading
import time
import uuid
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from time import perf_counter
from urllib.parse import urlparse

import requests

import plans
import storage
from config import google_maps_api_key
from database import insert_leads_batch
from lead_enrichment import make_sources

PLACES_URL = "https://places.googleapis.com/v1/places:searchText"
FIELD_MASK = (
    "places.displayName,"
    "places.formattedAddress,"
    "places.nationalPhoneNumber,"
    "places.rating,"
    "places.userRatingCount,"
    "places.websiteUri,"
    "places.googleMapsUri,"
    "places.types,"
    "nextPageToken"
)
CRAWL_WORKERS = 3
STOP_GRACE_SECONDS = 15  # after Stop, wait at most this long for websites already being crawled
MAX_RETRIES = 3
MAX_PAGES_OF_CRAWL = 5  # default pages of each website the crawler may read


IT_QUERIES = [
    "software company",
    "IT services",
    "managed IT services",
    "web development company",
    "IT support",
]
IT_KEYWORD_ALIASES = {
    "it", "i.t.", "it company", "it companies", "it industry", "it sector",
    "information technology", "it services", "software", "software company",
    "software companies", "it firm", "it firms",
}
FILTER_BY_WEBSITE_TEXT = True   # False = keep companies whose website has no IT words

SAVE_EXTRA_COLUMNS = True
EXTRA_COLUMNS = ("Crawl Status", "Website Check", "Industry Match")

LIMIT_EXPIRED = "🚫 Your today's limit is expired. Please try again after midnight (00:00)."


class SearchRejected(Exception):
    """The search cannot start (limits used up, bad numbers...). Message is shown to the user."""


class SearchBusy(Exception):
    """Another search is still running."""


def sleep(seconds):  # a function of its own so tests can skip the waiting
    time.sleep(seconds)


def _analyze_website(**kwargs):
    from website_crawler import analyze_website  # heavy import: only when needed

    return analyze_website(**kwargs)


def normalize_domain(website):
    try:
        url = website if website.startswith(("http://", "https://")) else "https://" + website
        domain = urlparse(url).netloc.lower()
        if domain.startswith("www."):
            domain = domain[4:]
        return domain
    except Exception:
        return (website or "").strip().lower()


def get_dedup_key(name, address, website):
    """Same key as the old app: the website's domain, else name + address."""
    if website and website not in ("N/A", ""):
        domain = normalize_domain(website)
        if domain:
            return f"site:{domain}"
    return f"name:{(name or '').strip().lower()}|{(address or '').strip().lower()}"


def classify_log(message):
    """Which colour/icon the console shows for a line (same rules as the old app)."""
    upper = message.upper()
    if "ERROR" in upper or "FAILED" in upper or upper.startswith("STOPPED"):
        return "error"
    if "RETRYING" in upper or "WAITING" in upper or upper.startswith("SENDING"):
        return "wait"
    if "COMPLETED" in upper or "SUCCESS" in upper or "FOUND" in upper:
        return "success"
    if upper.startswith("PROCESSING"):
        return "process"
    return "info"


def build_location(country, state=None, city=None, area=None):
    """'Chinchwad, Pune, Maharashtra, India' - area is only used together with a city."""
    parts = [
        (area or "").strip() if (city or "").strip() else "",
        (city or "").strip(),
        (state or "").strip(),
        (country or "").strip(),
    ]
    return ", ".join(p for p in parts if p and p != "-- Select --")


def _empty_site_data(name, value="Not Found", followers="Not Available", status="no_website"):
    return {
        "Company": name,
        "Email": value,
        "Phone": value,
        "Director": value,
        "LinkedIn URL": value,
        "LinkedIn Followers": followers,
        "Crawl Status": status,
        "Website Check": "No website" if status == "no_website" else "",
        "Industry Match": "Unknown",
    }


def is_it_search(keyword):
    return (keyword or "").strip().lower() in IT_KEYWORD_ALIASES


def build_queries(keyword, location, it_mode):
    """The Google Maps text queries, tried one after the other when pages run out."""
    if it_mode:
        return [f"{q} in {location}" for q in IT_QUERIES]
    return [
        f"{keyword} in {location}",
        f"{keyword} company in {location}",
        f"{keyword} services in {location}",
        f"{keyword} firms in {location}",
    ]


def _it_config():
    """(IT words, non-IT Google place types) from website_crawler (heavy import, so lazy)."""
    from website_crawler import IT_KEYWORDS, NON_IT_PLACE_TYPES

    return IT_KEYWORDS, NON_IT_PLACE_TYPES


def _no_website_data(name, it_mode):
    data = _empty_site_data(name)
    if it_mode:
        from website_crawler import IT_KEYWORDS, industry_match

        data["Industry Match"] = industry_match(name, [], IT_KEYWORDS)
    return data


class SearchJob:
    MAX_LOGS = 3000

    def __init__(self, user_id, keyword, location, count, max_pages=MAX_PAGES_OF_CRAWL):
        self.user_id = user_id
        self.id = uuid.uuid4().hex[:12]
        self.keyword = keyword
        self.location = location
        self.count = count
        self.max_pages = max_pages  # website pages to crawl per company
        self.status = "running"  # running | completed | failed | stopped
        self.stop_requested = False
        self.progress = 0.0
        self.progress_label = "Starting search..."
        self.collected = 0
        self.duplicates = 0
        self.errors = []
        self.result = None
        self.started_at = time.time()
        self.finished_at = None
        self._logs = []
        self._offset = 0  # number of log lines dropped from the front
        self._lock = threading.Lock()

    # -- called by the search thread
    def log(self, message):
        with self._lock:
            self._logs.append(
                {
                    "i": self._offset + len(self._logs),
                    "time": time.strftime("%H:%M:%S"),
                    "level": classify_log(message),
                    "message": message,
                }
            )
            if len(self._logs) > self.MAX_LOGS:
                drop = len(self._logs) - self.MAX_LOGS + 500
                del self._logs[:drop]
                self._offset += drop

    def set_progress(self, fraction, label):
        self.progress = max(0.0, min(1.0, fraction))
        self.progress_label = label

    def error(self, message):
        self.errors.append(message)

    def finish(self, status, result):
        self.result = result
        self.status = status
        self.finished_at = time.time()

    # -- called by the web API
    def snapshot(self, since=0):
        with self._lock:
            logs = [entry for entry in self._logs if entry["i"] >= since]
            next_since = self._offset + len(self._logs)
        end = self.finished_at or time.time()
        return {
            "id": self.id,
            "status": self.status,
            "keyword": self.keyword,
            "location": self.location,
            "count": self.count,
            "progress": round(self.progress, 4),
            "progress_label": self.progress_label,
            "collected": self.collected,
            "duplicates": self.duplicates,
            "errors": list(self.errors),
            "result": self.result,
            "stop_requested": self.stop_requested,
            "elapsed_seconds": round(end - self.started_at, 1),
            "logs": logs,
            "next_since": next_since,
        }


_manager_lock = threading.Lock()
_jobs = {}  # user_id -> that client's latest SearchJob (clients never see each other's job)
MAX_CONCURRENT_JOBS = 3  # across all clients, so the server (and Google quota) is not overloaded


def get_job(user_id):
    return _jobs.get(user_id)


def request_stop(user_id):
    job = _jobs.get(user_id)
    if job and job.status == "running":
        job.stop_requested = True
        job.log("Stop requested - companies not started yet are skipped; finishing the ones already being crawled...")
        return True
    return False


def check_quota(user_id, count):
    """Raises SearchRejected with the same messages the old Search page showed."""
    try:
        plans.check_active(user_id)
    except plans.PlanExpired as e:
        raise SearchRejected(str(e))
    settings = storage.load_settings(user_id)
    usage = storage.load_usage(user_id)
    allowed_calls = settings["max_calls_per_day"] + usage.get("extra_calls", 0)
    if usage["calls"] >= allowed_calls or usage["used"] >= settings["daily_limit"]:
        raise SearchRejected(LIMIT_EXPIRED)
    left = settings["daily_limit"] - usage["used"]
    if count > left:
        raise SearchRejected(
            f"Only {left} results remain in today's quota. "
            "Lower 'Number of Results' or come back tomorrow."
        )


def start_search(user_id, keyword, location, count, max_pages=MAX_PAGES_OF_CRAWL):
    """Validates, then runs the search in a background thread. Returns the job."""
    keyword = (keyword or "").strip()
    if not keyword or not location:
        raise SearchRejected("Please enter a Keyword and select at least a Country/State/City.")
    if count < 1:
        raise SearchRejected("Number of Results must be at least 1.")
    max_pages = max(1, min(int(max_pages or MAX_PAGES_OF_CRAWL), 10))

    with _manager_lock:
        mine = _jobs.get(user_id)
        if mine is not None and mine.status == "running":
            raise SearchBusy("A search is already running. Wait for it to finish (or stop it).")
        running = sum(1 for j in _jobs.values() if j.status == "running")
        if running >= MAX_CONCURRENT_JOBS:
            raise SearchBusy("The server is busy with other searches right now. Please try again in a minute.")
        check_quota(user_id, count)
        job = SearchJob(user_id, keyword, location, count, max_pages)
        _jobs[user_id] = job
        threading.Thread(target=_run_safely, args=(job,), daemon=True, name=f"search-{job.id}").start()
    return job


def _run_safely(job):
    try:
        run_search(job)
    except Exception as e:  # never leave the page waiting on a dead job
        print(f"[SEARCH] unexpected error: {type(e).__name__}: {e}")
        job.log(f"ERROR: unexpected {type(e).__name__}: {e}")
        job.error(f"Unexpected error: {e}")
        if job.status == "running":
            job.finish("failed", {"type": "error", "message": f"Unexpected error: {e}"})


def _crawl_company(place, max_pages=MAX_PAGES_OF_CRAWL, it_mode=False):
    """Reads one company's website. Never raises: a failure becomes 'Not Found'."""
    name = place.get("displayName", {}).get("text", "N/A")
    website = place.get("websiteUri", "N/A")
    timing = {}
    if website != "N/A" and website:
        try:
            kwargs = {
                "company": name,
                "website": website,
                "max_pages": max_pages,
                "address": place.get("formattedAddress", ""),
                "place_types": place.get("types", []),
            }
            if it_mode:
                kwargs["industry_keywords"] = _it_config()[0]
            data = _analyze_website(**kwargs)
            timing = data.pop("_timing", {})
        except Exception as e:
            print(f"[CRAWLER ERROR] {name}: {e}")
            data = _empty_site_data(name, status="crawl_failed")
    else:
        data = _no_website_data(name, it_mode)
    return place, data, timing


def _crawl_with_timing(place, max_pages=MAX_PAGES_OF_CRAWL, it_mode=False):
    name = place.get("displayName", {}).get("text", "N/A")
    started = perf_counter()
    try:
        _, data, timing = _crawl_company(place, max_pages, it_mode)
        return place, data, perf_counter() - started, None, timing
    except Exception as e:
        data = _empty_site_data(name, value="Crawler Error", status="crawl_failed")
        return place, data, perf_counter() - started, e, {}


def _crawl_parallel(job, places, it_mode):
    """Crawls websites CRAWL_WORKERS at a time and yields each result as it is ready.

    When Stop is pressed: websites not started yet are cancelled, the ones already
    running get STOP_GRACE_SECONDS to finish, and then the search stops anyway.
    """
    executor = ThreadPoolExecutor(max_workers=CRAWL_WORKERS)
    pending = {executor.submit(_crawl_with_timing, p, job.max_pages, it_mode) for p in places}
    stop_seen_at = None
    try:
        while pending:
            done, pending = wait(pending, timeout=1, return_when=FIRST_COMPLETED)
            for future in done:
                yield future.result()

            if job.stop_requested and pending:
                if stop_seen_at is None:
                    stop_seen_at = time.monotonic()
                    for future in list(pending):
                        if future.cancel():  # not started yet
                            pending.discard(future)
                    if pending:
                        job.log(
                            f"Waiting up to {STOP_GRACE_SECONDS} seconds for "
                            f"{len(pending)} website(s) that are already being crawled..."
                        )
                elif time.monotonic() - stop_seen_at > STOP_GRACE_SECONDS:
                    job.log(f"Gave up on {len(pending)} unfinished website(s) because of Stop.")
                    break
    finally:
        executor.shutdown(wait=False, cancel_futures=True)


def run_search(job):
    keyword, location, count = job.keyword, job.location, job.count
    log = job.log

    job.set_progress(0, "Starting search...")
    log("Starting search...")

    # (checked again here in case another browser tab changed the limits)
    try:
        check_quota(job.user_id, count)
    except SearchRejected as e:
        log(f"ERROR: {e}")
        job.error(str(e))
        return job.finish("failed", {"type": "error", "message": str(e)})

    api_key = google_maps_api_key()
    if not api_key:
        log("Google Maps API key not found.")
        msg = "MY_API_KEY was not found in .streamlit/secrets.toml"
        job.error(msg)
        return job.finish("failed", {"type": "error", "message": msg})

    it_mode = is_it_search(keyword)
    if it_mode:
        log("IT search detected: using IT-specific queries and skipping non-IT businesses.")
    log(f"Searching Google Maps: {keyword} in {location}")
    headers = {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": api_key,
        "X-Goog-FieldMask": FIELD_MASK,
    }
    user_id = job.user_id
    log(f"Duplicate check ready: {storage.count_seen(user_id)} companies you scraped before.")

    data_list = []
    duplicates_skipped = 0
    page_token = None
    page_number = 1
    retry_count = 0
    call_counted = False
    stopped = False
    fatal = None
    total_start = perf_counter()

    queries = build_queries(keyword, location, it_mode)
    irrelevant_keys = set()  # non-IT places already skipped (NOT stored as "seen")
    query_index = 0
    current_query = queries[0]

    while len(data_list) < count:
        if job.stop_requested:
            stopped = True
            log("STOPPED: search stopped by the user.")
            break

        page_size = min(20, count - len(data_list))
        body = {"textQuery": current_query, "pageSize": page_size}
        if page_token:
            body["pageToken"] = page_token
            log("Waiting for next page token to become valid...")
            sleep(2)

        job.set_progress(
            len(data_list) / count,
            f"Fetching companies (page {page_number})... {len(data_list)} / {count}",
        )
        log(f"Google Maps progress: {len(data_list)} / {count} (page {page_number})")
        log("Sending request to Google Maps API...")

        google_start = perf_counter()
        try:
            response = requests.post(PLACES_URL, headers=headers, json=body, timeout=30)
        except requests.RequestException as e:
            log(f"Google API connection failed after {perf_counter() - google_start:.2f} seconds.")
            job.error(f"Could not connect to Google API: {e}")
            break
        google_time = perf_counter() - google_start

        if response.status_code == 200:
            retry_count = 0
            log(f"Google Maps API completed in {google_time:.2f} seconds.")
        elif response.status_code in (500, 502, 503, 504):
            retry_count += 1
            log(f"Google API returned {response.status_code} after {google_time:.2f} seconds.")
            if retry_count > MAX_RETRIES:
                log(f"Google API failed after {MAX_RETRIES} retries.")
                job.error("Google Places API is temporarily unavailable. Please try again later.")
                break
            delay = 2 ** (retry_count - 1)
            log(f"Retrying Google API ({retry_count}/{MAX_RETRIES}) after {delay} seconds...")
            sleep(delay)
            continue
        else:
            log(f"Google API error: {response.status_code}")
            log(f"Google API error body: {response.text[:500]}")
            job.error(f"Google API Error: {response.status_code} - {response.text[:300]}")
            break

        results = response.json()
        log("Google Maps API response received.")
        places = results.get("places", [])
        log(f"Google Maps returned {len(places)} companies on page {page_number}.")
        if not places:
            log("STOPPED: Google Maps returned 0 companies on this page.")
            break

        # ---- 1. drop duplicates
        places_to_process = []
        pending_keys = set()
        page_keys = [
            get_dedup_key(
                p.get("displayName", {}).get("text", "N/A"),
                p.get("formattedAddress", "N/A"),
                p.get("websiteUri", "N/A"),
            )
            for p in places
        ]
        seen_leads = storage.find_seen(user_id, page_keys)  # {key: scraped_at}
        for place in places:
            name = place.get("displayName", {}).get("text", "N/A")
            address = place.get("formattedAddress", "N/A")
            website = place.get("websiteUri", "N/A")
            key = get_dedup_key(name, address, website)

            # IT search: skip parks, supermarkets, clinics... before crawling anything
            if it_mode:
                bad_types = set(place.get("types", [])) & _it_config()[1]
                if bad_types:
                    if key not in irrelevant_keys:
                        irrelevant_keys.add(key)
                        log(f"Skipped (not an IT business): {name} [{', '.join(sorted(bad_types))}]")
                    continue

            if key in seen_leads or key in pending_keys:
                duplicates_skipped += 1
                job.duplicates = duplicates_skipped
                if key in seen_leads:
                    when = seen_leads[key] or "an earlier search"
                    log(f"Duplicate skipped: {name} was already scraped on {when} — not added to results.")
                else:
                    log(f"Duplicate skipped: {name} appeared more than once on this Google Maps page.")
                continue

            pending_keys.add(key)
            places_to_process.append(
                {
                    "place": place,
                    "name": name,
                    "address": address,
                    "google_phone": place.get("nationalPhoneNumber", "N/A"),
                    "rating": place.get("rating", "N/A"),
                    "reviews": place.get("userRatingCount", "N/A"),
                    "website": website,
                    "maps_link": place.get("googleMapsUri", "N/A"),
                    "dedup_key": key,
                }
            )

        # ---- 2. crawl the websites (3 at a time)
        crawl_results = {}
        website_places = []
        for item in places_to_process:
            if item["website"] != "N/A" and item["website"]:
                website_places.append(item["place"])
            else:
                crawl_results[item["dedup_key"]] = {"website_data": _no_website_data(item["name"], it_mode)}

        if website_places:
            log(
                f"Starting parallel website crawling for {len(website_places)} "
                f"companies using {CRAWL_WORKERS} workers..."
            )
            done = 0
            for place, website_data, crawl_time, error, timing in _crawl_parallel(job, website_places, it_mode):
                name = place.get("displayName", {}).get("text", "N/A")
                key = get_dedup_key(name, place.get("formattedAddress", "N/A"), place.get("websiteUri", "N/A"))
                log(
                    f"[TIME] {name} | Scrapy: {timing.get('scrapy', 0):.2f}s | "
                    f"Playwright: {timing.get('playwright', 0):.2f}s | "
                    f"LinkedIn: {timing.get('linkedin', 0):.2f}s"
                )
                if error is not None:
                    log(f"CRAWLER ERROR for {name}")
                    log(f"Error type: {type(error).__name__}")
                    log(f"Error message: {error}")
                    log(f"Time before error: {crawl_time:.2f} seconds")
                else:
                    log(f"Website crawl completed: {name} ({crawl_time:.2f} seconds)")
                crawl_results[key] = {"website_data": website_data}
                done += 1
                job.set_progress(
                    len(data_list) / count,
                    f"Crawled {done} / {len(website_places)} websites on page {page_number}...",
                )

        # ---- 3. turn every company into a lead row
        page_start_index = len(data_list)
        page_seen_keys = []
        for item in places_to_process:
            result = crawl_results.get(item["dedup_key"])
            if job.stop_requested:
                if not stopped:
                    stopped = True
                    log("STOPPED: search stopped by the user. Saving the companies already crawled...")
                if result is None:  # never crawled: skip it, keep the crawled ones
                    continue

            company_start = perf_counter()
            name = item["name"]
            log(f"Processing company: {name}")

            website_data = result["website_data"] if result else _no_website_data(name, it_mode)
            if item["website"] == "N/A" or not item["website"]:
                log(f"No website available for: {name}")

            if it_mode and FILTER_BY_WEBSITE_TEXT and website_data.get("Industry Match") == "No":
                log(f"Skipped (website shows no IT services): {name}")
                continue

            log(
                f"Crawl status for {name}: {website_data.get('Crawl Status', '')} | "
                f"Website check: {website_data.get('Website Check', '')} | "
                f"Industry match: {website_data.get('Industry Match', '')}"
            )
            if website_data.get("Website Check") == "Verify website":
                log(f"WARNING: the website of {name} may belong to another company - please check it.")

            page_seen_keys.append(item["dedup_key"])  # saved as "seen" once the page is safe in MySQL

            phone = item["google_phone"]
            if phone == "N/A" or not phone:
                phone = website_data.get("Phone", "Not Found")

            row = {
                "Company": name,
                "Address": item["address"],
                "Phone": phone,
                "Rating": item["rating"],
                "Reviews": item["reviews"],
                "Website": item["website"],
                "Email": website_data.get("Email", "Not Found"),
                "Director": website_data.get("Director", "Not Found"),
                "LinkedIn URL": website_data.get("LinkedIn URL", "Not Found"),
                "LinkedIn Followers": website_data.get("LinkedIn Followers", "Not Available"),
                "Google Maps": item["maps_link"],
            }
            if SAVE_EXTRA_COLUMNS:
                for column in EXTRA_COLUMNS:
                    row[column] = website_data.get(column, "")
            phone_from_google = item["google_phone"] not in ("N/A", "", None)
            row["Industry"] = keyword
            row["Search Location"] = location
            row["Field Sources"] = json.dumps(make_sources(row, phone_from_google), ensure_ascii=False)
            data_list.append(row)
            job.collected = len(data_list)
            log(f"Total time for {name}: {perf_counter() - company_start:.2f} seconds")
            log(f"Progress: {len(data_list)} / {count}")
            job.set_progress(len(data_list) / count, f"Processed {name} — {len(data_list)} / {count} companies")
            if len(data_list) >= count:
                break

        # ---- 4. save this page now (MySQL + seen leads + today's usage)
        page_rows = data_list[page_start_index:]
        if page_rows:
            try:
                insert_leads_batch(user_id, page_rows)
            except Exception as e:
                log(f"ERROR saving to MySQL: {e}")
                fatal = f"Could not save leads to MySQL: {e}"
                job.error(fatal)
                break

            storage.mark_seen(user_id, page_seen_keys)
            storage.add_usage(user_id, used=len(page_rows), calls=0 if call_counted else 1)
            call_counted = True
            log(f"Saved {len(page_rows)} leads to MySQL.")

        if stopped:
            break

        # ---- 5. next page / related query / finish
        page_token = results.get("nextPageToken")
        if page_token:
            page_number += 1
            continue

        if len(data_list) < count and query_index < len(queries) - 1:
            query_index += 1
            current_query = queries[query_index]
            page_token = None
            page_number = 1
            log(f"No more pages for current search. Trying related search: {current_query}")
            continue

        log(f"STOPPED: No more search results available. Collected {len(data_list)} of {count} requested.")
        break

    # the end
    if fatal:
        return job.finish("failed", {"type": "error", "message": fatal})

    total_time = perf_counter() - total_start
    minutes, seconds = int(total_time // 60), total_time % 60
    log("TOTAL SEARCH TIME: " + (f"{minutes} min {seconds:.2f} sec" if minutes else f"{seconds:.2f} sec"))
    log(
        f"Search completed. {len(data_list)} NEW companies collected (requested {count}), "
        f"{duplicates_skipped} duplicate(s) skipped (not added to results)."
    )
    job.duplicates = duplicates_skipped

    if not data_list:
        if job.errors:
            return job.finish("failed", {"type": "error", "message": job.errors[0]})
        if duplicates_skipped > 0:
            message = (
                f"No NEW companies found — all {duplicates_skipped} results in this search were "
                "duplicates already scraped before, so nothing was added."
            )
        else:
            message = "Search stopped. No new companies were collected." if stopped else "No companies found."
        job.set_progress(1.0, "Done — 0 companies collected")
        return job.finish("stopped" if stopped else "completed", {"type": "warning", "message": message,
                                                                    "new_count": 0, "duplicates": duplicates_skipped})

    # today's usage was already updated page by page; decide about a bonus search
    settings = storage.load_settings(user_id)
    usage = storage.load_usage(user_id)
    limit_left_after = max(settings["daily_limit"] - usage["used"], 0)
    calls_left_after = max((settings["max_calls_per_day"] + usage.get("extra_calls", 0)) - usage["calls"], 0)
    granted_bonus = False
    if limit_left_after > 0 and calls_left_after <= 0:
        storage.add_usage(user_id, extra_calls=1)
        granted_bonus = True
        log(
            f"Daily quota not yet complete ({usage['used']}/{settings['daily_limit']} companies) — "
            "auto-granting 1 extra search attempt for today."
        )

    log(
        f"This search: {len(data_list)} new company(ies) crawled and added to results, "
        f"{duplicates_skipped} duplicate(s) skipped (not added to results)."
    )
    storage.append_history(user_id, len(data_list), len(data_list), duplicates_skipped, keyword=keyword, location=location)

    message = (
        f"{len(data_list)} new companies collected successfully "
        f"({duplicates_skipped} duplicate(s) skipped). Go to the Leads page to view and download them."
    )
    if granted_bonus:
        message += (
            " Daily quota not complete yet, so 1 extra search attempt has been added for today "
            "— you can search again."
        )
    job.set_progress(1.0, f"Done — {len(data_list)} companies collected")
    job.finish(
        "stopped" if stopped else "completed",
        {
            "type": "success",
            "message": message,
            "new_count": len(data_list),
            "duplicates": duplicates_skipped,
            "granted_bonus": granted_bonus,
            "warnings": list(job.errors),
        },
    )