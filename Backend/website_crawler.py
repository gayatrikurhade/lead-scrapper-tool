import re
import html as html_lib
import json
import time
import random
import hashlib
import requests
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urljoin, urlparse

from bs4 import BeautifulSoup
from playwright.sync_api import (
    sync_playwright,
    TimeoutError as PlaywrightTimeoutError,
)
from scrapy_bridge import crawl_with_scrapy

CONTACT_KEYWORDS = [
    "contact",
    "contact-us",
    "contactus",
    "get-in-touch",
    "reach-us",
    "enquiry",
    "enquiries",
    "inquiry",
    "inquiries",
    "contact-details",
    "contact-info",
    "support",
    "sales",
    "customer-care",
]

DEFAULT_MAX_PAGES = 10
PLAYWRIGHT_MAX_PAGES = 6      # Playwright is slow, so it never crawls more than this
PAGE_TIMEOUT = 15000
PAGE_WAIT_MS = 1500
DEEP_SEARCH = True

COMMON_PATHS = [
    "", "/contact", "/contact-us", "/about", "/about-us", "/team",
    "/our-team", "/meet-the-team", "/our-story", "/about-me", "/leadership",
    "/management", "/who-we-are", "/staff", "/people", "/our-people",
    "/contactus", "/aboutus", "/the-team", "/leadership-team",
    "/management-team", "/meet-the-owner", "/board-of-directors",
    "/directors", "/company",
]

PLAYWRIGHT_SEED_PATHS = ["/contact", "/contact-us", "/about"]

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/151.0.0.0 Safari/537.36"
)

IMPORTANT_KEYWORDS = [
    "about", "about-us", "company", "contact", "team", "leadership",
    "management", "director", "who-we-are", "our-team", "our-people",
    "board", "profile", "owner", "our-story", "staff", "people", "meet",
]

NON_IT_PLACE_TYPES = {
    "park", "supermarket", "grocery_store", "doctor", "hospital", "dentist",
    "pharmacy", "lawyer", "car_rental", "restaurant", "cafe", "bar",
    "tourist_attraction", "school", "primary_school", "secondary_school",
    "church", "gym", "beauty_salon", "hair_care", "car_repair", "car_dealer",
    "lodging", "real_estate_agency", "veterinary_care", "bakery",
    "clothing_store", "department_store", "shopping_mall", "campground",
    "nursing_home", "physiotherapist", "health",
    # councils / community places
    "local_government_office", "government_office", "city_hall",
    "community_center", "library", "museum", "stadium", "sports_complex",
    "swimming_pool", "playground", "event_venue", "wedding_venue",
    "place_of_worship", "hindu_temple", "mosque", "synagogue",
    "funeral_home", "cemetery", "fire_station", "police", "post_office",
    "courthouse", "university", "child_care_agency", "preschool",
    # trades / shops
    "plumber", "electrician", "roofing_contractor", "general_contractor",
    "painter", "locksmith", "florist", "meal_takeaway", "liquor_store",
    "convenience_store", "gas_station", "furniture_store", "hardware_store",
    "pet_store", "spa", "hair_salon", "barber_shop", "nail_salon",
    "insurance_agency", "travel_agency", "moving_company", "storage",
}

IT_KEYWORDS = [
    "it services", "it support", "it solutions", "it consulting",
    "it consultancy", "it helpdesk", "it help desk", "managed services",
    "managed it", "cloud services", "cloud computing", "cloud", "cyber",
    "cybersecurity", "cyber security", "network security", "saas", "devops",
    "web development", "website development", "web design",
    "app development", "software development", "mobile app", "software",
    "web hosting", "data centre", "data center", "computer repair",
    "computer support", "computer services", "laptop repair", "helpdesk",
    "help desk", "technical support", "information technology",
    "microsoft 365", "office 365", "virtualisation", "virtualization",
    "backup and recovery", "erp software", "artificial intelligence",
    "machine learning", "i.t.",
]

IT_NAME_WORDS = {
    "it", "i.t.", "ict", "tech", "technology", "technologies", "computer",
    "computers", "software", "cyber", "cloud", "digital", "web", "data",
    "network", "networks", "saas", "app", "apps",
}

def _keyword_regex(words):
    alts = "|".join(
        re.escape(w) for w in sorted(set(words), key=len, reverse=True)
    )
    return re.compile(
        rf"(?<![a-z0-9])(?:{alts})s?(?![a-z0-9])", re.IGNORECASE
    )

GOV_EDU_DOMAIN = re.compile(r"\.(gov|edu)(\.[a-z]{2})?$", re.IGNORECASE)

def industry_match(company, pages, keywords, website=""):
    """
    Returns "Yes", "No" or "Unknown".
    No      = a government / education website, or the website was read and
              none of the industry phrases appear on it.
    Yes     = the company name has an industry word, or the website has at
              least 2 different industry phrases.
    Unknown = no keywords given, no website text to judge by, or only 1
              industry phrase found (kept, so a real but thin IT site is
              never thrown away).
    """
    if not keywords:
        return "Unknown"

    if website:
        host = urlparse(
            website if "//" in website else "//" + website
        ).netloc.lower().split(":")[0]
        if GOV_EDU_DOMAIN.search(host):
            return "No"

    name_words = set(keywords)
    if "it services" in name_words:  # the IT list
        name_words |= IT_NAME_WORDS
    name_pattern = _keyword_regex(name_words)
    if name_pattern.search(company or ""):
        return "Yes"

    if not pages:
        return "Unknown"

    pattern = _keyword_regex(keywords)
    text = " ".join((p.get("text", "") or "")[:8000] for p in pages[:5])
    text_hits = {m.group(0).lower().rstrip("s") for m in pattern.finditer(text)}
    if len(text_hits) >= 2:
        return "Yes"
    if len(text_hits) == 1:
        return "Unknown"
    return "No"

def normalize_url(url):
    if not url:
        return ""
    url = url.strip()
    if not url.startswith(("http://", "https://")):
        url = "https://" + url
    return url.rstrip("/")

def is_same_domain(base_url, target_url):
    """True for the same site, www or a sub-domain."""
    try:
        base = urlparse(base_url).netloc.lower().split(":")[0]
        target = urlparse(target_url).netloc.lower().split(":")[0]
        base = base[4:] if base.startswith("www.") else base
        target = target[4:] if target.startswith("www.") else target
        return (
            target == base
            or target.endswith("." + base)
            or base.endswith("." + target)
        )
    except Exception:
        return False

NOT_COMPANY_SITES = (
    "instagram.com", "facebook.com", "fb.com", "fb.me", "linkedin.com",
    "twitter.com", "x.com", "youtube.com", "youtu.be", "wa.me",
    "whatsapp.com", "t.me", "pinterest.com", "linktr.ee",
    "justdial.com", "indiamart.com",
)

def is_social_site(url):
    try:
        host = (urlparse(url if "//" in url else "//" + url).hostname or "").lower()
    except ValueError:
        return False
    return any(host == d or host.endswith("." + d) for d in NOT_COMPANY_SITES)

def _drop_social_pages(pages):
    """Remove pages that were redirected to a social / directory site."""
    return [page for page in pages if not is_social_site(page["url"])]

def is_important_link(url, link_text=""):
    combined = f"{url} {link_text}".lower()
    return any(keyword in combined for keyword in IMPORTANT_KEYWORDS)

def crawl_website(website, max_pages=DEFAULT_MAX_PAGES):
    website = normalize_url(website)
    if not website:
        return []

    pages = []
    saved_urls = set()
    visited = set()
    priority_queue = [website] + [
        website + path for path in PLAYWRIGHT_SEED_PATHS
    ]
    normal_queue = []
    browser = None

    try:
        with sync_playwright() as p:
            try:
                browser = p.chromium.launch(headless=True)
            except Exception as e:
                print("[PLAYWRIGHT START ERROR]")
                print(f"{type(e).__name__}: {e}")
                print("Run: python -m playwright install chromium")
                return []

            page = browser.new_page(
                viewport={"width": 1366, "height": 768},
                user_agent=USER_AGENT,
            )

            page.route(
                "**/*",
                lambda route: (
                    route.abort()
                    if route.request.resource_type in ["image", "media", "font"]
                    else route.continue_()
                ),
            )

            while (priority_queue or normal_queue) and len(pages) < max_pages:
                current_url = (
                    priority_queue.pop(0)
                    if priority_queue
                    else normal_queue.pop(0)
                )
                current_url = current_url.split("#")[0].rstrip("/")

                if current_url in visited:
                    continue
                if not is_same_domain(website, current_url):
                    continue

                try:
                    print(f"[CRAWLER] Opening: {current_url}")
                    response = page.goto(
                        current_url,
                        wait_until="domcontentloaded",
                        timeout=PAGE_TIMEOUT,
                    )
                    if response is not None and response.status >= 400:
                        print(
                            f"[CRAWLER] HTTP {response.status}: {current_url}"
                        )
                        visited.add(current_url)
                        continue
                    try:
                        page.wait_for_load_state("networkidle", timeout=4000)
                    except Exception:
                        pass
                    page.wait_for_timeout(PAGE_WAIT_MS)
                    html = page.content()
                    final_url = page.url
                    print(f"[CRAWLER] Loaded: {final_url}")
                except PlaywrightTimeoutError:
                    print(f"[CRAWLER] Timeout: {current_url}")
                    visited.add(current_url)
                    continue
                except Exception as e:
                    print(f"[CRAWLER] Page error: {current_url}")
                    print(f"{type(e).__name__}: {e}")
                    visited.add(current_url)
                    continue

                visited.add(current_url)

                final_key = final_url.split("#")[0].rstrip("/")
                if final_key in saved_urls:
                    # e.g. /contact redirected to the home page
                    continue
                saved_urls.add(final_key)

                soup = BeautifulSoup(html, "html.parser")
                text_soup = BeautifulSoup(html, "html.parser")
                for tag in text_soup(["script", "style", "noscript"]):
                    tag.decompose()
                text = text_soup.get_text(" ", strip=True)

                pages.append({
                    "url": final_url,
                    "soup": soup,
                    "text": text,
                    "raw_html": html,
                })
                print(
                    f"[CRAWLER] Saved page {len(pages)}/{max_pages}: "
                    f"{final_url}"
                )

                priority_links = []
                normal_links = []
                for link in soup.find_all("a", href=True):
                    href = link.get("href", "").strip()
                    if not href or href.startswith(
                        ("mailto:", "tel:", "javascript:", "#")
                    ):
                        continue

                    full_url = urljoin(final_url, href).split("#")[0].rstrip("/")
                    parsed = urlparse(full_url)
                    if parsed.scheme not in ("http", "https"):
                        continue
                    if not is_same_domain(website, full_url):
                        continue
                    if full_url in visited:
                        continue

                    link_text = link.get_text(" ", strip=True)
                    if is_important_link(full_url, link_text):
                        priority_links.append(full_url)
                    else:
                        normal_links.append(full_url)

                for link in priority_links:
                    if (
                        link not in priority_queue
                        and link not in normal_queue
                        and link not in visited
                    ):
                        priority_queue.append(link)

                for link in normal_links:
                    if (
                        link not in priority_queue
                        and link not in normal_queue
                        and link not in visited
                    ):
                        normal_queue.append(link)

            if browser:
                browser.close()
                browser = None

    except Exception as e:
        print("[CRAWLER ERROR]")
        print(f"{type(e).__name__}: {e}")
        if browser:
            try:
                browser.close()
            except Exception:
                pass

    return pages

#EMAIL

EMAIL_RE = re.compile(
    r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b",
    re.IGNORECASE
)
BAD_EMAIL_EXT = (
    ".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".css", ".js",
    ".ico", ".woff", ".woff2", ".ttf", ".eot", ".mp4", ".pdf",
)
BAD_EMAIL_PARTS = (
    "sentry", "wixpress", "example.", "domain.com", "yourdomain",
    "yourcompany", "email.com", "test.com", "mysite.com", "godaddy",
)
BAD_EMAIL_LOCALS = {
    "your", "name", "email", "user", "username", "yourname", "example",
    "test", "john.doe", "johndoe", "someone", "mail", "you", "yourbusiness",
    "yourcompany", "youremail", "yourmail", "emailaddress",
}

def _decode_cfemail(hex_string):
    try:
        data = bytes.fromhex(hex_string)
        key = data[0]
        return bytes(b ^ key for b in data[1:]).decode("utf-8")
    except Exception:
        return ""

def _clean_email(raw):
    email = html_lib.unescape(raw or "").strip().strip(".,;:<>()[]\"' ")
    email = email.replace("%20", "").lower()
    if email.startswith("mailto:"):
        email = email[7:]
    email = email.split("?")[0]
    email = re.sub(r"^\d{8,}(?=[a-z])", "", email)
    if email.count("@") != 1:
        return ""
    local, domain = email.split("@")
    if domain.startswith("www."):  # "support@www.site.com.au" -> "support@site.com.au"
        domain = domain[4:]
        email = f"{local}@{domain}"
    if not local or "." not in domain:
        return ""
    if email.endswith(BAD_EMAIL_EXT):
        return ""
    if any(part in email for part in BAD_EMAIL_PARTS):
        return ""
    if local in BAD_EMAIL_LOCALS:
        return ""
    if not EMAIL_RE.fullmatch(email):
        return ""
    return email

def _root_domain(url_or_host):
    host = urlparse(
        url_or_host if "//" in url_or_host else "//" + url_or_host
    ).netloc.lower().split(":")[0]
    host = host[4:] if host.startswith("www.") else host
    parts = host.split(".")
    if len(parts) >= 3 and parts[-2] in (
        "co", "com", "org", "net", "gov", "ac", "edu"
    ):
        return ".".join(parts[-3:])
    return ".".join(parts[-2:]) if len(parts) >= 2 else host

def extract_emails(pages, website=None):
    """Extract emails from text, mailto, obfuscated text, Cloudflare and HTML."""
    found = set()

    def add(raw):
        email = _clean_email(raw)
        if email:
            found.add(email)

    for page in pages:
        text = page.get("text", "") or ""
        raw_html = page.get("raw_html", "") or ""
        soup = page.get("soup")

        for match in EMAIL_RE.findall(text):
            add(match)

        deob = re.sub(
            r"\s*[\[\(\{]\s*at\s*[\]\)\}]\s*", "@", text, flags=re.I
        )
        deob = re.sub(
            r"\s*[\[\(\{]\s*dot\s*[\]\)\}]\s*", ".", deob, flags=re.I
        )
        for match in EMAIL_RE.findall(deob):
            add(match)

        if soup is not None:
            for link in soup.find_all("a", href=True):
                href = link.get("href", "").strip()
                if href.lower().startswith("mailto:"):
                    for part in re.split(r"[;,]", href[7:]):
                        add(part)
            for tag in soup.find_all(attrs={"data-cfemail": True}):
                add(_decode_cfemail(tag.get("data-cfemail", "")))

        if raw_html:
            for match in re.findall(
                r'data-cfemail="([0-9a-fA-F]+)"', raw_html
            ):
                add(_decode_cfemail(match))
            for match in re.findall(
                r"mailto:([^\"'<>\s?]+)", raw_html, flags=re.I
            ):
                add(match)
            for match in EMAIL_RE.findall(html_lib.unescape(raw_html)):
                add(match)

    site_domain = _root_domain(website) if website else ""

    def sort_key(email):
        own = (
            site_domain
            and _root_domain(email.split("@")[1]) == site_domain
        )
        return (0 if own else 1, email)

    return sorted(found, key=sort_key)[:6]

# PHONE

def clean_phone(phone):
    if not phone:
        return ""
    return re.sub(r"[^\d+]", "", phone.strip())

def extract_phones(pages):
    phones = set()
    mobile_pattern = re.compile(r"(?:\+91[\s-]?)?[6-9]\d{9}")

    for page in pages:
        found = mobile_pattern.findall(page.get("text", "") or "")
        for phone in found:
            cleaned = clean_phone(phone)
            if cleaned:
                phones.add(cleaned)

        soup = page.get("soup")
        if soup is not None:
            for link in soup.find_all("a", href=True):
                href = link.get("href", "").strip()
                if href.lower().startswith("tel:"):
                    phone = clean_phone(href[4:])
                    if phone:
                        phones.add(phone)

    return sorted(phones)

#DIRECTOR

def extract_director_from_jsonld(pages, titles):
    """Read founder/director names from schema.org JSON-LD."""

    def walk(node):
        if isinstance(node, dict):
            yield node
            for value in node.values():
                yield from walk(value)
        elif isinstance(node, list):
            for value in node:
                yield from walk(value)

    for page in pages:
        raw = page.get("raw_html", "") or ""
        if "ld+json" not in raw:
            continue

        blocks = re.findall(
            r'<script[^>]+ld\+json[^>]*>(.*?)</script>',
            raw,
            flags=re.S | re.I,
        )
        for block in blocks:
            try:
                data = json.loads(block.strip())
            except Exception:
                continue

            for node in walk(data):
                if not isinstance(node, dict):
                    continue

                for key in ("founder", "founders", "owner"):
                    people = node.get(key)
                    people = people if isinstance(people, list) else [people]
                    for person in people:
                        if isinstance(person, dict) and person.get("name"):
                            name = str(person["name"]).strip()
                            if len(name.split()) >= 2:
                                print(
                                    f"[DIRECTOR] Found '{name}' via JSON-LD ({key})"
                                )
                                return name

                if node.get("@type") == "Person":
                    title = str(node.get("jobTitle", "")).lower()
                    name = str(node.get("name", "")).strip()
                    if (
                        name
                        and len(name.split()) >= 2
                        and any(title_word in title for title_word in titles)
                    ):
                        print(
                            f"[DIRECTOR] Found '{name}' via JSON-LD (Person)"
                        )
                        return name

    return ""

def _strip_honorific(name):
    return re.sub(
        r"^(?:Mr|Ms|Mrs|Dr|Shri|Smt|Sri)\.?\s+", "", name
    ).strip()


TITLES = [
    "managing director", "executive director", "whole time director",
    "director", "founder & ceo", "co-founder", "founder",
    "chief executive officer", "ceo", "managing partner",
    "proprietor", "owner", "chairman", "chairperson",
    "founder and director", "founder & director", "director & founder",
    "director and founder", "founder and ceo", "ceo and founder",
    "ceo & founder", "founder/director", "co-owner", "co-director",
    "business owner", "owner/operator", "owner operator",
    "principal consultant", "principal", "general manager",
    "technical director", "managing owner",
]
TITLE_ALT = "|".join(
    re.escape(title) for title in sorted(TITLES, key=len, reverse=True)
)
T = rf"(?i:{TITLE_ALT})"
NAME = (
    r"(?:Mr\.?|Ms\.?|Mrs\.?|Dr\.?|Shri\.?|Smt\.?)?\s*"
    r"([A-Z][A-Za-z\u00C0-\u00FF.'\u2019-]*"
    r"(?:\s+[A-Z][A-Za-z\u00C0-\u00FF.'\u2019-]*){1,3})"
)

TITLE_ONLY = re.compile(
    rf"^\W*(?:{TITLE_ALT})(?:\s*(?:&|and|/)\s*(?:{TITLE_ALT}))*\W*$",
    re.I,
)

SAME_LINE = [
    re.compile(rf"\b{T}\b\s*[:\-–|,]\s*{NAME}"),
    re.compile(rf"{NAME}\s*[,\-–|(]\s*{T}\b"),
    re.compile(rf"{NAME}\s+{T}\b"),
]

_BY = r"(?i:founded|owned|run|operated|started|established|created|led|managed)\s+(?i:by)\s+"
SENTENCE_PATTERNS = [
    re.compile(_BY + NAME),
    re.compile(
        rf"(?i:my\s+name\s+is|i\s+am|i['\u2019]m)\s+{NAME}\s*[,\-\u2013]\s*"
        rf"(?i:the\s+|a\s+|and\s+(?:i\s+am\s+)?(?:the\s+)?)?{T}\b"
    ),
    re.compile(rf"{NAME}\s+(?i:is|was)\s+(?i:the\s+|our\s+|a\s+)?{T}\b"),
]

NON_NAME_WORDS = {
    "pvt", "ltd", "limited", "private", "llp", "inc", "corp", "company",
    "co", "traders", "trading", "academy", "services", "service",
    "solutions", "technologies", "technology", "tech", "systems",
    "software", "development", "business", "digital", "marketing",
    "consulting", "enterprises", "industries", "group", "india",
    "warehousing", "logistics", "team", "management", "leadership",
    "board", "about", "contact", "home", "our", "message", "profile",
    "platform", "office", "careers", "products", "football", "director",
    "directors", "founder", "ceo", "owner", "proprietor", "chairman",
    "partner", "managing", "executive", "chief", "officer", "education",
    "institute", "school", "college", "foundation", "agency", "labs",
    "studio", "global",
}

PLACE_WORDS = {
    "downs", "hills", "creek", "valley", "road", "street", "heights",
    "gardens", "beach", "plains", "springs", "island", "grange", "village",
    "avenue", "drive", "court", "place", "lane", "terrace", "highway",
    "crescent", "boulevard", "parade", "square", "centre", "center", "plaza",
    "tower", "towers", "building", "level", "suite", "unit", "australia",
    "queensland", "tasmania", "canberra", "brisbane", "melbourne", "perth",
}
# Capitalised words that appear next to a job title but are not a person.
NON_NAME_WORDS |= {
    "the", "and", "of", "for", "with", "your", "you", "we", "meet", "hello",
    "welcome", "get", "call", "email", "phone", "book", "now", "free",
    "quote", "enquire", "enquiry", "apply", "read", "more", "learn", "view",
    "see", "all", "new", "best", "top", "quality", "family", "local",
    "professional", "experienced", "certified", "licensed", "trusted",
    "friendly", "expert", "experts", "specialist", "specialists",
    "consultant", "consultants", "engineer", "engineers", "manager",
    "managers", "staff", "technician", "technicians", "support", "sales",
    "customer", "customers", "client", "clients", "community", "council",
    "city", "care", "health", "medical", "dental", "clinic", "practice",
    "homes", "house", "building", "construction", "plumbing", "electrical",
    "repairs", "repair", "cleaning", "landscaping", "mechanical",
    "automotive", "legal", "law", "lawyers", "accounting", "accountants",
    "finance", "financial", "insurance", "real", "estate", "operated",
    "owned", "pty", "operator", "operators", "hire", "rental", "rentals",
    "supply", "supplies", "installation", "installations", "solutions",
}
NON_NAME_WORDS |= PLACE_WORDS

NON_NAME_WORDS |= {
    "squared", "tutor", "tutors", "tutoring", "learning", "learn", "kids",
    "partners", "capital", "ventures", "creative", "media", "design",
    "designs", "studios", "works", "hub", "lab", "online", "network",
    "networks", "universal", "premier", "elite", "prime", "pro", "plus",
    "express", "direct", "first", "one", "advanced", "applied", "smart",
    "bright", "blue", "green", "red", "black", "white", "golden", "silver",
    "united", "national", "international", "worldwide", "associates",
    "assoc", "holdings", "trust", "fund", "bank", "club", "society",
    "association", "centre", "center", "store", "shop", "market", "cafe",
}

SKIP_SECTION = re.compile(
    r"testimonial|review|client|portfolio|case-stud|casestud|partner|"
    r"logo|quote|slider|carousel|brands|trusted-by|customer-stor",
    re.I,
)

def _remove_skip_sections(soup):
    """Remove testimonial / client / portfolio blocks from a soup."""
    try:
        total_len = len(soup.get_text(" ", strip=True)) or 1
    except Exception:
        return

    for attr in ("class", "id"):
        for tag in soup.find_all(attrs={attr: SKIP_SECTION}):
            try:
                if tag.name in ("html", "body", "main", "header", "footer"):
                    continue
               
                if len(tag.get_text(" ", strip=True)) > 0.5 * total_len:
                    continue
                tag.decompose()
            except Exception:
                continue

NAME_WORD = re.compile(
    r"^[A-Z][a-z\u00DF-\u00FF]*(?:[A-Z][a-z\u00DF-\u00FF]+)?"
    r"(?:['\u2019-][A-Z][a-z\u00DF-\u00FF]+)?\.?$"
)

def is_person_name(name, company=""):
    name = _strip_honorific((name or "").strip())
    words = name.split()

    if not 2 <= len(words) <= 4:
        return False

    for word in words:
        if not NAME_WORD.match(word):
            return False
        if word.endswith(".") and len(word) > 2:
            return False

    low = {word.lower().strip(".") for word in words}
    if low & NON_NAME_WORDS:
        return False

    company_words = {
        word.lower()
        for word in re.findall(r"[A-Za-z]+", company or "")
    }
    if company_words and low <= company_words:
        return False

    return True

def extract_director(pages, company=""):
    # Company name is passed into validation to avoid returning company names.
    ld = extract_director_from_jsonld(pages, TITLES)
    if ld and is_person_name(ld, company):
        return _strip_honorific(ld)

    best = (0, "")

    def consider(score, name, url):
        nonlocal best
        name = _strip_honorific(name.strip(" ,.-–|:"))
        if name.isupper():  # "JOHN SMITH" headings
            name = name.title()
        if score > best[0] and is_person_name(name, company):
            best = (score, name)
            print(
                f"[DIRECTOR] Candidate '{name}' (score {score}) on {url}"
            )

    for page in pages:
        page_url = page.get("url", "")
        bonus = (
            10
            if re.search(
                r"team|about|leader|manage|director|board|who-we",
                page_url,
                re.I,
            )
            else 0
        )
        soup = BeautifulSoup(page.get("raw_html") or "", "html.parser")
        for tag in soup(["script", "style", "noscript", "nav"]):
            tag.decompose()

        _remove_skip_sections(soup)

        lines = [
            line.strip()
            for line in soup.get_text("\n").split("\n")
            if line.strip()
        ]

        for index, line in enumerate(lines):
            if len(line) > 80:
                continue

            if TITLE_ONLY.match(line):
               
                if bonus:
                    for neighbour in (index - 1, index + 1):
                        if (
                            0 <= neighbour < len(lines)
                            and len(lines[neighbour]) <= 40
                        ):
                            consider(60 + bonus, lines[neighbour], page_url)
                continue

            for pattern in SAME_LINE:
                match = pattern.search(line)
                if match:
                    consider(80 + bonus, match.group(1), page_url)

        # names written inside a sentence ("Founded by Sarah McDonald ...")
        full_text = " ".join(lines)[:30000]
        for pattern in SENTENCE_PATTERNS:
            for match in pattern.finditer(full_text):
                consider(70 + bonus, match.group(1), page_url)

    return best[1] or "Not Found"

#LINKEDIN

LINKEDIN_COMPANY_RE = re.compile(
    r"linkedin\.com/company/([A-Za-z0-9%._-]+)",
    re.IGNORECASE,
)
LINKEDIN_SKIP_SLUGS = {
    "linkedin", "share", "sharing", "add", "setup", "jobs",
    "instagram", "facebook", "meta", "youtube", "twitter", "whatsapp",
}

def extract_linkedin_url(pages):
    counts = Counter()

    for page in pages:
        found = []
        soup = page.get("soup")
        if soup is not None:
            for link in soup.find_all("a", href=True):
                found += LINKEDIN_COMPANY_RE.findall(link.get("href", ""))

        raw_html = (page.get("raw_html", "") or "").replace("\\/", "/")
        if "linkedin.com" in raw_html.lower():
            found += LINKEDIN_COMPANY_RE.findall(raw_html)

        for slug in found:
            slug = slug.strip("/.")
            if slug and slug.lower() not in LINKEDIN_SKIP_SLUGS:
                counts[slug] += 1

    if counts:
        slug = counts.most_common(1)[0][0]
        return f"https://www.linkedin.com/company/{slug}/"

    return "Not Found"

#LINKDIN FOLLOWERS

def extract_followers_from_text(text):
    patterns = [
        r"([\d,.]+)\s*([KkMmBb])?\s*\+?\s*followers",
        r"followers\s*[:\-]?\s*([\d,.]+)\s*([KkMmBb])?",
    ]

    for pattern in patterns:
        match = re.search(pattern, text, re.IGNORECASE)
        if not match:
            continue

        number = match.group(1).replace(",", "").strip()
        suffix = match.group(2)

        try:
            value = float(number)
            if suffix:
                suffix = suffix.lower()
                if suffix == "k":
                    value *= 1000
                elif suffix == "m":
                    value *= 1000000
                elif suffix == "b":
                    value *= 1000000000
            return str(int(value))
        except (ValueError, TypeError):
            continue

    return "Not Found"

def _followers_near_linkedin(text):
    num = r"([\d,.]+)\s*([KkMmBb])?\+?\s*followers"
    patterns = (
        rf"linkedin[^.\n]{{0,40}}?{num}",
        rf"{num}\s*(?:on|at)\s*linkedin",
    )

    for pattern in patterns:
        match = re.search(pattern, text, flags=re.I)
        if match:
            return extract_followers_from_text(match.group(0))

    return "Not Found"

def get_followers(pages):
    for page in pages:
        text = " ".join((page.get("text", "") or "").split())
        followers = _followers_near_linkedin(text)
        if followers != "Not Found":
            print(f"[FOLLOWERS FOUND - TEXT] {followers}")
            return followers
    return "Not Found"

def get_linkedin_followers_direct(linkedin_url):
    if not linkedin_url or linkedin_url == "Not Found":
        return "Not Found"

    headers = {
        "User-Agent": USER_AGENT,
        "Accept-Language": "en-US,en;q=0.9",
        "Accept": (
            "text/html,application/xhtml+xml,application/xml;"
            "q=0.9,image/webp,*/*;q=0.8"
        ),
    }

    try:
        print(f"[LINKEDIN DIRECT] Fetching: {linkedin_url}")
        response = requests.get(
            linkedin_url, headers=headers, timeout=15
        )
        print(
            f"[LINKEDIN DIRECT] Status: {response.status_code}, "
            f"length: {len(response.text)} chars"
        )

        soup = BeautifulSoup(response.text, "html.parser")
        meta_texts = []

        meta_desc = soup.find("meta", attrs={"name": "description"})
        if meta_desc and meta_desc.get("content"):
            meta_texts.append(meta_desc["content"])

        og_desc = soup.find(
            "meta", attrs={"property": "og:description"}
        )
        if og_desc and og_desc.get("content"):
            meta_texts.append(og_desc["content"])

        combined = " ".join(meta_texts)
        if combined:
            print(f"[LINKEDIN DIRECT] Meta description: {combined[:200]}")

        followers = extract_followers_from_text(combined)
        if followers != "Not Found":
            print(
                f"[FOLLOWERS FOUND - LINKEDIN DIRECT - META] {followers}"
            )
            return followers

        followers = extract_followers_from_text(response.text)
        if followers != "Not Found":
            print(
                f"[FOLLOWERS FOUND - LINKEDIN DIRECT - HTML] {followers}"
            )
        else:
            print(
                "[LINKEDIN DIRECT] No follower count in meta tags or HTML"
            )

        return followers

    except Exception as e:
        print(f"[LINKEDIN DIRECT ERROR] {e}")
        return "Not Found"

def build_followers_query(linkedin_url, company_name):
    if company_name:
        return f"{company_name} linkedin followers"

    if linkedin_url and linkedin_url != "Not Found":
        slug = linkedin_url.rstrip("/").split("/company/")[-1]
        return f"{slug.replace('-', ' ')} linkedin followers"

    return None

def get_followers_via_duckduckgo(linkedin_url, company_name, browser):
    query = build_followers_query(linkedin_url, company_name)
    if not query:
        return "Not Found"

    search_url = (
        "https://html.duckduckgo.com/html/?q="
        + requests.utils.quote(query)
    )
    page = None

    try:
        page = browser.new_page(user_agent=USER_AGENT)
        print(f"[DUCKDUCKGO] Searching: {query}")
        page.goto(
            search_url,
            wait_until="domcontentloaded",
            timeout=PAGE_TIMEOUT,
        )
        page.wait_for_timeout(PAGE_WAIT_MS)
        text = page.content()
        print(f"[DUCKDUCKGO] Landed on: {page.url}")
        print(f"[DUCKDUCKGO] Result page length: {len(text)} chars")

        followers = extract_followers_from_text(text)
        if followers != "Not Found":
            print(f"[FOLLOWERS FOUND - DUCKDUCKGO] {followers}")
            return followers

        soup = BeautifulSoup(text, "html.parser")
        snippets = soup.find_all("a", class_="result__snippet")
        preview = " | ".join(
            snippet.get_text(" ", strip=True)
            for snippet in snippets[:3]
        )
        print(
            f"[DUCKDUCKGO] No follower count in snippets "
            f"({len(snippets)} snippets). Preview: {preview[:300]}"
        )
        return "Not Found"

    except Exception as e:
        print(f"[DUCKDUCKGO SEARCH ERROR] {e}")
        return "Not Found"

    finally:
        if page:
            try:
                page.close()
            except Exception:
                pass

def get_followers_via_duckduckgo_lite(
    linkedin_url, company_name, browser
):
    query = build_followers_query(linkedin_url, company_name)
    if not query:
        return "Not Found"

    search_url = (
        "https://lite.duckduckgo.com/lite/?q="
        + requests.utils.quote(query)
    )
    page = None

    try:
        page = browser.new_page(user_agent=USER_AGENT)
        print(f"[DUCKDUCKGO-LITE] Searching: {query}")
        page.goto(
            search_url,
            wait_until="domcontentloaded",
            timeout=PAGE_TIMEOUT,
        )
        page.wait_for_timeout(PAGE_WAIT_MS)
        text = page.content()
        print(
            f"[DUCKDUCKGO-LITE] Result page length: {len(text)} chars"
        )

        followers = extract_followers_from_text(text)
        if followers != "Not Found":
            print(f"[FOLLOWERS FOUND - DUCKDUCKGO-LITE] {followers}")
        return followers

    except Exception as e:
        print(f"[DUCKDUCKGO-LITE SEARCH ERROR] {e}")
        return "Not Found"

    finally:
        if page:
            try:
                page.close()

            except Exception:
                pass

def get_followers_via_google(linkedin_url, company_name, browser):
    query = build_followers_query(linkedin_url, company_name)
    if not query:
        return "Not Found"

    search_url = (
        "https://www.google.com/search?hl=en&gl=us&q="
        + requests.utils.quote(query)
    )
    page = None

    try:
        page = browser.new_page(user_agent=USER_AGENT)
        print(f"[GOOGLE] Searching: {query}")
        page.goto(
            search_url,
            wait_until="domcontentloaded",
            timeout=PAGE_TIMEOUT,
        )
        page.wait_for_timeout(PAGE_WAIT_MS)

        for consent_text in ("Accept all", "I agree", "Accept"):
            try:
                button = page.get_by_role("button", name=consent_text)
                if button.count() > 0:
                    button.first.click(timeout=2000)
                    page.wait_for_timeout(PAGE_WAIT_MS)
                    print(f"[GOOGLE] Clicked consent: {consent_text}")
                    break
            except Exception:
                continue

        print(f"[GOOGLE] Landed on: {page.url}")
        if "sorry/index" in page.url or "consent.google" in page.url:
            print("[GOOGLE] Blocked (captcha/consent wall)")
            return "Not Found"

        followers = extract_followers_from_text(page.content())
        if followers != "Not Found":
            print(f"[FOLLOWERS FOUND - GOOGLE] {followers}")
        return followers

    except Exception as e:
        print(f"[GOOGLE SEARCH ERROR] {e}")
        return "Not Found"

    finally:
        if page:
            try:
                page.close()
            except Exception:
                pass

def get_followers_via_bing(linkedin_url, company_name):
    query = build_followers_query(linkedin_url, company_name)
    if not query:
        return "Not Found"

    slug = ""
    if linkedin_url and linkedin_url != "Not Found":
        slug = linkedin_url.rstrip("/").split("/company/")[-1].lower()

    try:
        print(f"[BING] Searching: {query}")
        response = requests.get(
            "https://www.bing.com/search",
            params={
                "q": query + " site:linkedin.com/company",
                "setlang": "en",
            },
            headers={
                "User-Agent": USER_AGENT,
                "Accept-Language": "en-US,en;q=0.9",
            },
            timeout=12,
        )

        soup = BeautifulSoup(response.text, "html.parser")
        for block in soup.select("li.b_algo"):
            link = block.find("a", href=True)
            href = (link["href"] if link else "").lower()
            block_text = block.get_text(" ", strip=True)

            if (
                "linkedin.com/company" not in href
                and "linkedin.com/company" not in block_text.lower()
            ):
                continue

            if (
                slug
                and slug not in href
                and slug not in block_text.lower().replace(" ", "-")
            ):
                continue

            followers = extract_followers_from_text(block_text)
            if followers != "Not Found":
                print(f"[FOLLOWERS FOUND - BING] {followers}")
                return followers

        print("[BING] No follower count in results")

    except Exception as e:
        print(f"[BING ERROR] {e}")

    return "Not Found"


def fetch_linkedin_followers(linkedin_url, company_name):
    """
    Fallback order:
    1. LinkedIn direct HTML
    2. Bing
    3. DuckDuckGo HTML
    4. DuckDuckGo Lite
    5. Google

    Browser startup/search failures are caught so they cannot stop
    the complete company crawl.
    """
    followers = get_linkedin_followers_direct(linkedin_url)
    if followers != "Not Found":
        return followers

    followers = get_followers_via_bing(linkedin_url, company_name)
    if followers != "Not Found":
        return followers

    browser = None
    try:
        with sync_playwright() as p:
            try:
                browser = p.chromium.launch(headless=True)
            except Exception as e:
                print(
                    f"[LINKEDIN PLAYWRIGHT START ERROR] "
                    f"{type(e).__name__}: {e}"
                )
                return "Not Found"

            followers = get_followers_via_duckduckgo(
                linkedin_url, company_name, browser
            )
            if followers != "Not Found":
                return followers

            followers = get_followers_via_duckduckgo_lite(
                linkedin_url, company_name, browser
            )
            if followers != "Not Found":
                return followers

            return get_followers_via_google(
                linkedin_url, company_name, browser
            )

    except Exception as e:
        print(f"[LINKEDIN FOLLOWER FALLBACK ERROR] {e}")
        return "Not Found"

    finally:
        if browser:
            try:
                browser.close()
            except Exception:
                pass

# STATIC PROBE

def _http_get(url, timeout=8):
    headers = {
        "User-Agent": USER_AGENT,
        "Accept-Language": "en-US,en;q=0.9",
        "Accept": "text/html,application/xhtml+xml,*/*;q=0.8",
    }

    try:
        try:
            response = requests.get(
                url,
                headers=headers,
                timeout=timeout,
                allow_redirects=True,
            )
        except requests.exceptions.SSLError:
            requests.packages.urllib3.disable_warnings()
            response = requests.get(
                url,
                headers=headers,
                timeout=timeout,
                allow_redirects=True,
                verify=False,
            )
    except Exception:
        return None

    if response.status_code != 200:
        return None

    content_type = response.headers.get("Content-Type", "").lower()
    if "html" not in content_type and not response.text.lstrip().startswith("<"):
        return None

    return response

def _make_page(url, html):
    soup = BeautifulSoup(html, "html.parser")
    text_soup = BeautifulSoup(html, "html.parser")

    for tag in text_soup(["script", "style", "noscript"]):
        tag.decompose()

    return {
        "url": url,
        "soup": soup,
        "text": text_soup.get_text(" ", strip=True),
        "raw_html": html,
    }

def _text_hash(page):
    return hashlib.md5(
        page["text"][:2000].encode("utf-8", "ignore")
    ).hexdigest()

def fetch_static_pages(website, known_pages, limit=18):
    parsed = urlparse(website)
    root = f"{parsed.scheme}://{parsed.netloc}"

    known_urls = {
        page["url"].split("#")[0].rstrip("/")
        for page in known_pages
    }
    known_hashes = {_text_hash(page) for page in known_pages}
    candidates = []

    def add(url):
        url = url.split("#")[0].rstrip("/")
        if url and url not in candidates and url not in known_urls:
            candidates.append(url)

    def discover(pages, max_new):
        found = 0
        for page in pages:
            soup = page.get("soup")
            if soup is None:
                continue

            for anchor in soup.find_all("a", href=True):
                if found >= max_new:
                    return

                href = anchor["href"].strip()
                if not href or href.startswith(
                    ("mailto:", "tel:", "javascript:", "#")
                ):
                    continue

                full = (
                    urljoin(page["url"], href)
                    .split("#")[0]
                    .split("?")[0]
                )
                if urlparse(full).scheme not in ("http", "https"):
                    continue
                if not is_same_domain(website, full):
                    continue

                if is_important_link(
                    full, anchor.get_text(" ", strip=True)
                ):
                    before = len(candidates)
                    add(full)
                    found += len(candidates) - before

    discover(known_pages, 6)

    for path in COMMON_PATHS:
        add(root + path)

    candidates = candidates[:limit]
    seen_hashes = set(known_hashes)

    def fetch_many(urls):
        with ThreadPoolExecutor(max_workers=6) as pool:
            responses = list(pool.map(_http_get, urls))

        got = []
        for url, response in zip(urls, responses):
            if response is None or len(response.text) < 200:
                continue

            page = _make_page(response.url, response.text)
            content_hash = _text_hash(page)

            if content_hash in seen_hashes:
                continue

            seen_hashes.add(content_hash)
            got.append(page)

        return got

    new_pages = fetch_many(candidates)

    if new_pages:
        tried = set(candidates)
        before = len(candidates)
        discover(new_pages, 4)
        second = [
            url for url in candidates[before:] if url not in tried
        ][:4]

        if second:
            new_pages += fetch_many(second)

    print(
        f"[STATIC PROBE] Tried {len(candidates)} URLs, "
        f"{len(new_pages)} new pages"
    )
    return new_pages

def _merge_pages(pages, extra):
    have = {
        page["url"].split("#")[0].rstrip("/")
        for page in pages
    }
    merged = list(pages)

    for page in extra:
        key = page["url"].split("#")[0].rstrip("/")
        if key not in have:
            merged.append(page)
            have.add(key)

    return merged

#DATA EXTRACTION

def _extract_all(pages, website, company=""):
    """Extract every field; pass company to director name validation."""
    return {
        "emails": extract_emails(pages, website),
        "phones": extract_phones(pages),
        "director": extract_director(pages, company),
        "linkedin_url": extract_linkedin_url(pages),
        "followers": get_followers(pages),
    }

def _missing_fields(data):
    if not data:
        return [
            "Email", "Phone", "Director",
            "LinkedIn URL", "LinkedIn Followers",
        ]

    missing = []
    if not data.get("emails"):
        missing.append("Email")
    if not data.get("phones"):
        missing.append("Phone")
    if data.get("director") == "Not Found":
        missing.append("Director")
    if data.get("linkedin_url") == "Not Found":
        missing.append("LinkedIn URL")
    if data.get("followers") == "Not Found":
        missing.append("LinkedIn Followers")

    return missing

def _fields_worth_more_crawling(data):
    """
    Fields that more website crawling can still fill.
    Phone is NOT included (it comes from Google Places), and followers are
    NOT included (they come from LinkedIn, not from the website).
    """
    if not data:
        return ["Email", "Director", "LinkedIn URL"]

    missing = []
    if not data.get("emails"):
        missing.append("Email")
    if data.get("director") == "Not Found":
        missing.append("Director")
    if data.get("linkedin_url") == "Not Found":
        missing.append("LinkedIn URL")
    return missing

def _squash(text):
    return re.sub(r"[^a-z0-9]", "", (text or "").lower())

def website_matches_company(company, website):
    """
    Cheap check that the website really belongs to the company
    (catches a medical centre getting the parent AMP website).
    """
    if not website:
        return False

    domain = _squash(_root_domain(website).split(".")[0])
    name = _squash(company)
    if not domain or not name:
        return True

    if len(domain) >= 4 and (domain in name or name in domain):
        return True

    words = [
        _squash(w) for w in re.findall(r"[A-Za-z0-9]+", company or "")
    ]
    words = [w for w in words if len(w) >= 4]
    return any(w in domain or domain in w for w in words if len(domain) >= 4) \
        or any(w == domain for w in words)

def _crawl_status(website, pages, data):
    if not website:
        return "no_website"
    if not pages:
        return "crawl_failed"
    if data and data.get("emails"):
        return "ok_email_found"
    return "ok_no_email"

def _empty_result(company, status="no_website"):
    return {
        "Company": company,
        "Email": "Not Found",
        "Phone": "Not Found",
        "Director": "Not Found",
        "LinkedIn URL": "Not Found",
        "LinkedIn Followers": "Not Found",
        "Crawl Status": status,
        "Website Check": "No website" if status == "no_website" else "",
        "Industry Match": "Unknown",
    }

#MAIN ANALYSIS

def analyze_website(
    company,
    website,
    max_pages=DEFAULT_MAX_PAGES,
    address="",
    place_types=None,
    industry_keywords=None,
    exclude_types=None,
):
    """
    Crawl sequence:
      1. Scrapy
      2. Static HTTP probe for contact/about/team pages
      3. Playwright for JavaScript-rendered pages (only if email is missing)
      4. LinkedIn follower fallbacks (only if a LinkedIn page was found)

    Extra (optional) arguments:
      address            Google Maps address; stops suburb names such as
                         "Salisbury Downs" being returned as a director.
      place_types        Google Places "types" list of this business.
      exclude_types      e.g. NON_IT_PLACE_TYPES. If place_types overlaps it,
                         the company is skipped without crawling.
      industry_keywords  e.g. IT_KEYWORDS. Adds an "Industry Match" column
                         (Yes / No / Unknown) judged from name + website text.

    Any failed stage is caught so the next fallback can still run.
    """

    scrapy_time = 0
    probe_time = 0
    playwright_time = 0
    linkedin_time = 0

    print(f"\n[ANALYZING] {company}")

    # 0. Skip businesses that Google says are not in the wanted industry.
    if exclude_types and set(place_types or []) & set(exclude_types):
        print(f"[SKIP] {company}: place type is not in the wanted industry")
        result = _empty_result(company, "skipped_not_relevant")
        result["Industry Match"] = "No"
        return result

    website = normalize_url(website)

    if not website:
        result = _empty_result(company, "no_website")
        result["Industry Match"] = industry_match(
            company, [], industry_keywords
        )
        return result

    # The "website" is only a social / directory link: do not crawl it.
    if is_social_site(website):
        print(f"[SKIP] {company}: '{website}' is not the company's own website")
        result = _empty_result(company, "social_link_only")
        result["Website Check"] = "Verify website"
        result["Industry Match"] = industry_match(
            company, [], industry_keywords
        )
        # A direct LinkedIn company link is still the company's own page.
        result["LinkedIn URL"] = extract_linkedin_url(
            [{"raw_html": website}]
        )
        return result

    # Company + address is used for director-name validation.
    name_context = f"{company} {address or ''}".strip()

    # 1. Scrapy - protect the rest of the process if Scrapy fails.
    print("[CRAWLER] Trying Scrapy first...")
    t0 = time.perf_counter()

    try:
        pages = crawl_with_scrapy(
            website, max_pages=max_pages
        ) or []
        pages = _drop_social_pages(pages)
    except Exception as e:
        print(f"[SCRAPY ERROR] {type(e).__name__}: {e}")
        pages = []

    scrapy_time = time.perf_counter() - t0
    print(
        f"[TIME] Scrapy: {scrapy_time:.2f} seconds "
        f"({len(pages)} pages)"
    )

    data = _extract_all(pages, website, name_context) if pages else None
    print(
        "[SCRAPY] Missing fields: "
        + (", ".join(_missing_fields(data)) if data else "ALL (no pages)")
    )

    if _fields_worth_more_crawling(data):
        print(
            "[CRAWLER] Probing contact/about/team pages (plain HTTP)..."
        )
        t0 = time.perf_counter()

        try:
            extra = _drop_social_pages(fetch_static_pages(website, pages))
        except Exception as e:
            print(f"[STATIC PROBE ERROR] {type(e).__name__}: {e}")
            extra = []

        probe_time = time.perf_counter() - t0
        print(f"[TIME] Static probe: {probe_time:.2f} seconds")

        if extra:
            pages = _merge_pages(pages, extra)
            data = _extract_all(pages, website, name_context)

    email_missing = (not data) or (not data.get("emails"))
    needs_playwright = (not pages) or email_missing

    if needs_playwright:
        print(
            "[CRAWLER] Email still missing. "
            "Using Playwright as fallback..."
        )
        t0 = time.perf_counter()

        playwright_pages = _drop_social_pages(crawl_website(
            website, max_pages=min(max_pages, PLAYWRIGHT_MAX_PAGES)
        ))

        playwright_time = time.perf_counter() - t0
        print(
            f"[TIME] Playwright fallback: {playwright_time:.2f} seconds "
            f"({len(playwright_pages)} pages)"
        )

        if playwright_pages:
            pages = _merge_pages(pages, playwright_pages)
            data = _extract_all(pages, website, name_context)

    else:
        print("[CRAWLER] Email found. Skipping Playwright.")

    timing = {
        "scrapy": scrapy_time,
        "playwright": playwright_time,
        "linkedin": linkedin_time,
        "probe": probe_time,
    }

    if not pages or data is None:
        print(f"[NO DATA] Could not crawl: {website}")
        result = _empty_result(company, "crawl_failed")
        result["Website Check"] = (
            "OK" if website_matches_company(company, website)
            else "Verify website"
        )
        result["Industry Match"] = industry_match(
            company, [], industry_keywords, website
        )
        result["_timing"] = timing
        return result

    emails = data["emails"]
    phones = data["phones"]
    director = data["director"]
    linkedin_url = data["linkedin_url"]
    linkedin_followers = data["followers"]

    if linkedin_followers == "Not Found" and linkedin_url != "Not Found":
        print("[CRAWLER] Trying LinkedIn follower fallback...")
        t0 = time.perf_counter()

        try:
            linkedin_followers = fetch_linkedin_followers(
                linkedin_url, company
            )
        except Exception as e:
            print(
                f"[LINKEDIN FOLLOWER ERROR] "
                f"{type(e).__name__}: {e}"
            )
            linkedin_followers = "Not Found"

        linkedin_time = time.perf_counter() - t0
        timing["linkedin"] = linkedin_time
        print(
            f"[TIME] LinkedIn extraction: {linkedin_time:.2f} seconds"
        )

    final_data = {
        "emails": emails,
        "phones": phones,
        "director": director,
        "linkedin_url": linkedin_url,
        "followers": linkedin_followers,
    }

    print(
        "[RESULT] Missing: "
        + (", ".join(_missing_fields(final_data)) or "None")
    )

    website_ok = website_matches_company(company, website)
    if not website_ok:
        print(
            f"[WARNING] Website '{website}' does not look like it belongs "
            f"to '{company}'. Check it manually."
        )

    return {
        "Company": company,
        "Email": ", ".join(emails) if emails else "Not Found",
        "Phone": ", ".join(phones) if phones else "Not Found",
        "Director": director,
        "LinkedIn URL": linkedin_url,
        "LinkedIn Followers": linkedin_followers,
        "Crawl Status": _crawl_status(website, pages, final_data),
        "Website Check": "OK" if website_ok else "Verify website",
        "Industry Match": industry_match(
            company, pages, industry_keywords, website
        ),
        "_timing": timing,
    }

if __name__ == "__main__":
    print("==========================================")
    print(" WEBSITE CRAWLER V3 TEST")
    print("==========================================")

    company = input("\nEnter company name: ").strip()
    website = input("Enter company website: ").strip()
    address = input("Enter address (optional): ").strip()

    result = analyze_website(
        company=company,
        website=website,
        max_pages=DEFAULT_MAX_PAGES,
        address=address,
        industry_keywords=IT_KEYWORDS,
    )

    print("\n==========================================")
    print("RESULT")
    print("==========================================")

    for key, value in result.items():
        print(f"{key}: {value}")