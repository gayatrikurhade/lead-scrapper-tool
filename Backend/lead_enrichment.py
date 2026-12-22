"""Lead intelligence - Phase 3: Smart Enrichment.

* missing_fields(lead)  -> which details are still empty
* make_sources(row, ..) -> where each detail came from, and on which date
* enrich_lead(lead)     -> looks for the missing details again on the company's
                           own website and returns ONLY the details that were
                           missing (existing data is never overwritten)
"""

import time

_NO_VALUE = {"", "n/a", "not found", "not available", "crawler error", "none", "null", "-", "—"}

# database column -> (key in the crawler result, source label)
ENRICH_MAP = {
    "email": ("Email", "Website crawl"),
    "phone": ("Phone", "Website crawl"),
    "director": ("Director", "Website crawl"),
    "linkedin_url": ("LinkedIn URL", "Website crawl"),
    "linkedin_followers": ("LinkedIn Followers", "LinkedIn / web search"),
}
# These come from a person's profile; if the website looks wrong they are not trusted.
UNTRUSTED_IF_WRONG_SITE = {"director", "linkedin_url", "linkedin_followers"}

def found(value):
    return value is not None and str(value).strip().lower() not in _NO_VALUE

def today():
    return time.strftime("%Y-%m-%d")

def missing_fields(lead):
    return [col for col in ENRICH_MAP if not found(lead.get(col))]

def make_sources(row, phone_from_google=False):
    """Sources for a freshly scraped row (keys are the Excel-style names)."""
    date = today()
    plan = (
        ("email", "Email", "Website crawl"),
        ("phone", "Phone", "Google Maps" if phone_from_google else "Website crawl"),
        ("director", "Director", "Website crawl"),
        ("linkedin_url", "LinkedIn URL", "Website crawl"),
        ("linkedin_followers", "LinkedIn Followers", "LinkedIn / web search"),
        ("website", "Website", "Google Maps"),
        ("rating", "Rating", "Google Maps"),
        ("reviews", "Reviews", "Google Maps"),
    )
    return {
        column: {"source": label, "date": date}
        for column, key, label in plan
        if found(row.get(key))
    }

def enrich_lead(row, analyzer=None):
    """row: dict with id, company, website and the five detail columns.
    Returns {"updates": {column: value}, "sources": {column: {...}}, "message": str}."""
    empty = {"updates": {}, "sources": {}}
    missing = missing_fields(row)
    if not missing:
        return {**empty, "message": "Nothing is missing for this company."}

    website = (row.get("website") or "").strip()
    if not found(website):
        return {**empty, "message": "This company has no website, so there is nowhere to search."}

    if analyzer is None:
        from website_crawler import analyze_website, is_social_site  # heavy import: only when needed

        if is_social_site(website):
            return {**empty, "message": "The saved website is a social media or directory link, not the company's own site."}
        analyzer = analyze_website

    result = analyzer(company=row.get("company") or "", website=website, max_pages=5)

    if result.get("Crawl Status") == "crawl_failed":
        return {**empty, "message": "Could not read the website right now. Try again later."}

    wrong_site = result.get("Website Check") == "Verify website"
    updates, sources, skipped = {}, {}, False
    date = today()
    for column in missing:
        key, label = ENRICH_MAP[column]
        value = result.get(key)
        if not found(value):
            continue
        if wrong_site and column in UNTRUSTED_IF_WRONG_SITE:
            skipped = True
            continue
        updates[column] = value
        sources[column] = {"source": label, "date": date}

    if updates:
        names = ", ".join(c.replace("_", " ") for c in updates)
        message = f"Found {len(updates)} new detail(s): {names}."
    else:
        message = "No new details were found on the website."
    if skipped:
        message += " Director / LinkedIn were skipped because the website may belong to another company."
    return {"updates": updates, "sources": sources, "message": message}