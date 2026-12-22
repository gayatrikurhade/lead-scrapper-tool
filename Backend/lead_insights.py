"""Lead intelligence - Phase 4A: analytics (Insights page) and smart AI answers.

build_insights(leads)       -> numbers for the Insights page
smart_answer(text, leads)   -> answer for natural-language questions such as
    "Show me high-priority real estate companies in Pune with email and phone"
    "Which leads are missing email?"   "Industry wise leads"   "Summarize Prima Solar"
  Returns None when the question is not one of these, so the old rules still run.

`leads` are dicts that already have score / priority (see lead_intelligence.apply_score).
"""

import re
from collections import Counter, defaultdict

from lead_intelligence import _found

FIELDS = {
    "email": "email",
    "phone": "phone",
    "website": "website",
    "director": "director",
    "linkedin": "linkedin_url",
}
FIELD_LABEL = {"email": "email", "phone": "phone", "website": "website", "director": "director", "linkedin": "LinkedIn"}
INDUSTRY_STOP = {"companies", "company", "services", "service", "firms", "agencies", "agency", "with", "from"}
PRIORITIES = ("high", "medium", "low")


#  helpers
def _parts(text):
    return [re.sub(r"\d+", "", p).strip() for p in str(text or "").split(",") if re.sub(r"\d+", "", p).strip()]

def lead_city(lead):
    """City (or state when only a state was searched). 'Unknown' for old leads."""
    parts = _parts(lead.get("search_location"))
    if len(parts) >= 3:
        return parts[-3]
    if len(parts) == 2:
        return parts[0]
    parts = _parts(lead.get("address"))
    if len(parts) >= 3:
        return parts[-3]
    return "Unknown"

def lead_industry(lead):
    return (lead.get("industry") or "").strip() or "Unknown"

def _location_text(lead):
    return f"{lead.get('search_location') or ''} {lead.get('address') or ''}".lower()

def _avg(values):
    return round(sum(values) / len(values)) if values else 0

#  Insights page
def build_insights(leads):
    total = len(leads)
    priority = Counter(l.get("priority", "Low") for l in leads)

    contact = {}
    for key, column in FIELDS.items():
        n = sum(1 for l in leads if _found(l.get(column)))
        contact[key] = {"count": n, "percent": round(100 * n / total) if total else 0}

    def group(keyfunc, limit):
        bucket = defaultdict(list)
        for l in leads:
            bucket[keyfunc(l)].append(l)
        rows = [
            {
                "name": name,
                "count": len(items),
                "avg_score": _avg([i.get("score", 0) for i in items]),
                "high": sum(1 for i in items if i.get("priority") == "High"),
            }
            for name, items in bucket.items()
        ]
        rows.sort(key=lambda r: (-r["count"], r["name"]))
        return rows[:limit]

    days = Counter(str(l.get("created_at") or "")[:10] for l in leads if l.get("created_at"))
    over_time = [{"date": d, "count": c} for d, c in sorted(days.items())[-30:]]

    buckets = [(0, 19), (20, 39), (40, 59), (60, 79), (80, 100)]
    score_bands = [
        {"label": f"{a}-{b}", "count": sum(1 for l in leads if a <= l.get("score", 0) <= b)}
        for a, b in buckets
    ]

    hot_missing = [
        {"id": l.get("id"), "company": l.get("company"), "score": l.get("score", 0), "missing": l.get("missing", [])}
        for l in sorted(leads, key=lambda x: -x.get("score", 0))
        if l.get("priority") == "High" and l.get("missing")
    ][:10]

    return {
        "total": total,
        "avg_score": _avg([l.get("score", 0) for l in leads]),
        "priority": {p: priority.get(p, 0) for p in ("High", "Medium", "Low")},
        "contact": contact,
        "by_industry": group(lead_industry, 10),
        "by_location": group(lead_city, 10),
        "over_time": over_time,
        "score_bands": score_bands,
        "hot_missing": hot_missing,
    }


# AI: filters
def _vocab_locations(leads):
    words = set()
    for l in leads:
        for p in _parts(l.get("search_location")) + _parts(l.get("address"))[-3:]:
            p = p.lower()
            if len(p) >= 3 and p not in ("india", "unknown"):
                words.add(p)
    return words

def _industry_match(text, leads):
    """Industries (as saved on the leads) that the question talks about."""
    hits = set()
    tokens = set(re.findall(r"[a-z]+", text))
    for industry in {lead_industry(l) for l in leads}:
        if industry == "Unknown":
            continue
        low = industry.lower()
        words = [w for w in re.findall(r"[a-z]+", low) if len(w) >= 4 and w not in INDUSTRY_STOP]
        if low in text or any(w in tokens or (w.endswith("s") and w[:-1] in tokens) for w in words):
            hits.add(industry)
    return hits

def parse_filters(text, leads):
    t = text.lower()
    f = {"priority": None, "locations": set(), "industries": set(), "has": [], "missing": [],
         "top": None, "min_score": None}

    for p in PRIORITIES:
        if re.search(rf"\b{p}\b", t):
            f["priority"] = p.capitalize()
            break

    for loc in _vocab_locations(leads):
        if re.search(rf"\b{re.escape(loc)}\b", t):
            f["locations"].add(loc)
    f["industries"] = _industry_match(t, leads)

    for key, word in (("email", "email"), ("phone", "phone"), ("website", "website"),
                      ("director", "director"), ("linkedin", "linkedin")):
        if not re.search(rf"\b{word}s?\b", t):
            continue
        if re.search(rf"\b(missing|without|no|lacking|don'?t have|do not have)\s+(?:an?\s+)?{word}", t) \
                or re.search(rf"{word}s?\s+(?:is|are)?\s*missing", t):
            f["missing"].append(key)
        elif re.search(rf"\b(with|having|has|have|available|and)\b[^.?]*\b{word}", t) \
                and re.search(r"\b(with|having|has|have|available)\b", t):
            f["has"].append(key)

    m = re.search(r"\btop\s+(\d{1,3})\b", t)
    if m:
        f["top"] = int(m.group(1))
    if "score" in t:
        m = re.search(r"(?:above|over|more than|greater than|at least|>=|>|min(?:imum)?)\s*(\d{1,3})", t) \
            or re.search(r"score\s*(?:of|is)?\s*(\d{1,3})", t)
        if m:
            f["min_score"] = int(m.group(1))
    return f

def apply_filters(leads, f):
    out = []
    for l in leads:
        if f["priority"] and l.get("priority") != f["priority"]:
            continue
        if f["locations"] and not any(loc in _location_text(l) for loc in f["locations"]):
            continue
        if f["industries"] and lead_industry(l) not in f["industries"]:
            continue
        if any(not _found(l.get(FIELDS[k])) for k in f["has"]):
            continue
        if any(_found(l.get(FIELDS[k])) for k in f["missing"]):
            continue
        if f["min_score"] is not None and l.get("score", 0) < f["min_score"]:
            continue
        out.append(l)
    out.sort(key=lambda x: -x.get("score", 0))
    return out

def describe(f):
    parts = []
    if f["priority"]:
        parts.append(f"{f['priority']} priority")
    if f["industries"]:
        parts.append(" / ".join(sorted(f["industries"])))
    parts.append("leads")
    text = " ".join(parts)
    if f["locations"]:
        text += " in " + ", ".join(sorted(x.title() for x in f["locations"]))
    if f["has"]:
        text += " with " + " and ".join(FIELD_LABEL[k] for k in f["has"])
    if f["missing"]:
        text += " missing " + " and ".join(FIELD_LABEL[k] for k in f["missing"])
    if f["min_score"] is not None:
        text += f" (score {f['min_score']}+)"
    return text

def _line(l):
    bits = [f"Score {l.get('score', 0)} ({l.get('priority')})"]
    if _found(l.get("email")):
        bits.append(f"Email: {str(l['email']).split(',')[0].strip()}")
    if _found(l.get("phone")):
        bits.append(f"Phone: {l['phone']}")
    return f"  • {l.get('company')} — " + ", ".join(bits)


def _list_reply(heading, rows, limit):
    if not rows:
        return f"No {heading} found."
    shown = rows[:limit]
    text = f"**{len(rows)}** {heading}" + (f" (showing the top {limit}):" if len(rows) > limit else ":")
    return text + "\n\n" + "\n".join(_line(l) for l in shown)


# AI: answers
def _company_summary(lead):
    has = [FIELD_LABEL[k] for k, c in FIELDS.items() if _found(lead.get(c))]
    lines = [f"**{lead.get('company')}** — Score {lead.get('score', 0)}/100 ({lead.get('priority')} priority)"]
    where = lead_city(lead)
    industry = lead_industry(lead)
    lines.append(f"Industry: {industry} · Location: {where}")
    if _found(lead.get("rating")):
        lines.append(f"Google rating: {lead['rating']} from {lead.get('reviews') or 0} reviews")
    lines.append("Contact details available: " + (", ".join(has) if has else "none"))
    if lead.get("missing"):
        lines.append("Still missing: " + ", ".join(lead["missing"]))
    if lead.get("score_reasons"):
        lines.append("Why this score: " + "; ".join(lead["score_reasons"][:5]))
    lines.append("Tip: open the company on the Leads page and press 'Find missing info' to search for the gaps.")
    return "\n".join(lines)


def _table(rows, title, col):
    if not rows:
        return "No data yet."
    body = "\n".join(
        f"  • {r['name']}: {r['count']} leads (avg score {r['avg_score']}, {r['high']} high priority)" for r in rows
    )
    return f"**{title}:**\n{body}"


def smart_answer(text, leads):
    t = (text or "").lower().strip()
    if not t or not leads:
        return None

    # a plain company name goes to the older company search
    plain = re.sub(r"[?.!]", "", t).strip()
    if plain and any(plain in (l.get("company") or "").lower() for l in leads):
        return None

    # company summary / research
    m = re.search(r"(?:summari[sz]e|summary of|summary for|profile of|tell me about|details (?:of|about)|research summary (?:of|for|on)|research on)\s+(.+)", t)
    if m:
        name = re.sub(r"[?.!]", "", m.group(1)).strip()
        name = re.sub(r"\b(company|lead|profile)\b", "", name).strip()
        if len(name) >= 3:
            for l in leads:
                low = (l.get("company") or "").lower()
                if low and (name in low or low in name):
                    return _company_summary(l)

    if re.search(r"industry[\s-]*wise|by industry|per industry|industry (?:analysis|distribution|breakdown)", t):
        return _table(build_insights(leads)["by_industry"], "Leads by industry", "industry")
    if re.search(r"(?:city|location)[\s-]*wise|by (?:city|location)|per city|city (?:analysis|distribution|breakdown)", t):
        return _table(build_insights(leads)["by_location"], "Leads by city", "city")
    if re.search(r"\b(average|avg|mean)\b.*\bscore\b", t):
        return f"The average lead score is **{build_insights(leads)['avg_score']}/100** across {len(leads)} leads."

    f = parse_filters(t, leads)

    # missing information, e.g. "which leads are missing email"
    if re.search(r"\bmissing\b|\bincomplete\b", t) and not f["missing"] and not f["has"]:
        counts = {FIELD_LABEL[k]: sum(1 for l in leads if not _found(l.get(c))) for k, c in FIELDS.items()}
        body = "\n".join(f"  • {name}: {n} leads" for name, n in sorted(counts.items(), key=lambda x: -x[1]))
        return f"Missing information across {len(leads)} leads:\n{body}"

    asks_filter = bool(f["locations"] or f["industries"] or f["has"] or f["missing"]
                       or f["top"] or f["min_score"] is not None)
    # a bare "high priority leads" question is answered by the older rules
    if not asks_filter:
        return None
    # "how many emails found" style questions also stay with the older rules
    if not (f["locations"] or f["industries"] or f["missing"] or f["top"] or f["min_score"] is not None
            or f["priority"] or len(f["has"]) > 1 or re.search(r"\bwith\b|\bhaving\b", t)):
        return None

    rows = apply_filters(leads, f)
    if f["top"]:
        rows = rows[: f["top"]]
    heading = describe(f)
    if re.search(r"how many|count|number of", t):
        return f"There are **{len(rows)}** {heading}."
    return _list_reply(heading, rows, f["top"] or 15)