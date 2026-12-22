"""Lead intelligence - Phase 1: Smart Lead Score (0 to 100).

Pure Python, no database change and no network calls. The score is worked out
from the lead's saved data every time leads are read, so it is always in sync.

    score_lead(lead) -> {"score": 0-100, "priority": "High|Medium|Low",
                         "score_reasons": [...], "missing": [...]}

Points (total 100):
    Contact details     35   email 20, phone 15
    Website             15   website 8, matches company 4, crawled OK 3
    Business credibility 20  rating 10, reviews 10
    Decision maker      15   director 8, LinkedIn page 3, followers 4
    Industry relevance  15   Yes 15, Unknown 7, No 0
"""

import re

HIGH_MIN = 70      # score >= 70 -> High
MEDIUM_MIN = 45    # score >= 45 -> Medium, otherwise Low

_NO_VALUE = {"", "n/a", "not found", "not available", "crawler error", "none", "null", "-", "—"}


def _found(value):
    return value is not None and str(value).strip().lower() not in _NO_VALUE


def _float(value):
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _followers(value):
    digits = re.sub(r"[^\d]", "", str(value or ""))
    return int(digits) if digits else 0


def score_lead(lead):
    points = 0
    reasons = []
    missing = []

    def add(pts, text):
        nonlocal points
        points += pts
        reasons.append(f"{text} (+{pts})")

    # 1) contact details - 35
    if _found(lead.get("email")):
        add(20, "Email found")
    else:
        missing.append("Email")
    if _found(lead.get("phone")):
        add(15, "Phone found")
    else:
        missing.append("Phone")

    # 2) website - 15
    website_ok = _found(lead.get("website"))
    wrong_site = str(lead.get("website_check") or "").strip().lower() == "verify website"
    if website_ok:
        add(8, "Has a website")
        if not wrong_site:
            add(4, "Website matches the company")
        else:
            reasons.append("Website may belong to another company (0)")
        if str(lead.get("crawl_status") or "").lower().startswith("ok"):
            add(3, "Website read successfully")
    else:
        missing.append("Website")

    # 3) business credibility - 20
    rating = _float(lead.get("rating"))
    if rating is not None:
        if rating >= 4.5:
            add(10, f"Rating {rating:g}")
        elif rating >= 4.0:
            add(8, f"Rating {rating:g}")
        elif rating >= 3.0:
            add(4, f"Rating {rating:g}")
    reviews = _float(lead.get("reviews"))
    if reviews is not None:
        if reviews >= 100:
            add(10, f"{int(reviews)} reviews")
        elif reviews >= 25:
            add(7, f"{int(reviews)} reviews")
        elif reviews >= 10:
            add(4, f"{int(reviews)} reviews")
        elif reviews >= 1:
            add(2, f"{int(reviews)} reviews")


    if wrong_site:
        missing.append("Verified director / LinkedIn")
    else:
        if _found(lead.get("director")):
            add(8, "Director / owner found")
        else:
            missing.append("Director")
        if _found(lead.get("linkedin_url")):
            add(3, "LinkedIn page found")
            followers = _followers(lead.get("linkedin_followers"))
            if followers >= 1000:
                add(4, "1000+ LinkedIn followers")
            elif followers >= 1:
                add(2, "LinkedIn followers known")
        else:
            missing.append("LinkedIn")

    # 5) industry relevance - 15
    match = str(lead.get("industry_match") or "").strip().lower()
    if match == "yes":
        add(15, "Matches the searched industry")
    elif match == "no":
        reasons.append("Does not match the searched industry (0)")
    else:
        add(7, "Industry not checked")

    score = max(0, min(100, points))
    priority = "High" if score >= HIGH_MIN else "Medium" if score >= MEDIUM_MIN else "Low"
    return {"score": score, "priority": priority, "score_reasons": reasons, "missing": missing}

def apply_score(lead):
    """Adds score, priority, score_reasons and missing to a lead dict."""
    lead.update(score_lead(lead))
    return lead

def priority_of(lead):
    return score_lead(lead)["priority"]