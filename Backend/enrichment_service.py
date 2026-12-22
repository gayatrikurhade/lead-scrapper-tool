"""Enrichment coverage numbers (pure function, no database, no Streamlit)."""

from lead_logic import is_found

FIELDS = [
    ("Email", "email"),
    ("Phone", "phone"),
    ("Director", "director"),
    ("LinkedIn URL", "linkedin_url"),
    ("LinkedIn Followers", "linkedin_followers"),
    ("Website", "website"),
]
CONTACT = ("email", "phone", "director")
SOURCES = ("Website", "LinkedIn", "Google Maps")

def _pct(found, total):
    return round(found / total * 100) if total else 0

def build_enrichment(leads, attention_limit=25):
    """leads = decorated leads (lead_logic.decorate_lead)."""
    total = len(leads)

    fields = []
    for label, key in FIELDS:
        found = sum(1 for l in leads if is_found(l.get(key)))
        fields.append({"label": label, "key": key, "found": found,
                       "total": total, "percent": _pct(found, total)})

    by_source = []
    for src in SOURCES:
        group = [l for l in leads if l.get("source") == src]
        row = {"source": src, "count": len(group)}
        for label, key in FIELDS[:3]:
            row[key] = _pct(sum(1 for l in group if is_found(l.get(key))), len(group))
        by_source.append(row)

    priority = {p: sum(1 for l in leads if l.get("priority") == p) for p in ("High", "Medium", "Low")}

    complete = sum(1 for l in leads if all(is_found(l.get(k)) for k in CONTACT))
    all_found = sum(f["found"] for f in fields)

    attention = []
    for l in leads:
        missing = [label for label, key in FIELDS if not is_found(l.get(key))]
        if missing:
            attention.append({"id": l.get("id"), "company": l.get("company"),
                              "missing": missing, "score": l.get("score", 0)})
    attention.sort(key=lambda a: (-len(a["missing"]), -(a["id"] or 0)))

    return {
        "total": total,
        "fields": fields,
        "by_source": by_source,
        "priority": priority,
        "complete_contacts": {"count": complete, "percent": _pct(complete, total)},
        "average_coverage": _pct(all_found, total * len(FIELDS)),
        "attention": attention[:attention_limit],
        "attention_total": len(attention),
    }
