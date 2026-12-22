"""All Dashboard numbers in one pure function (same rules as the old
dashboard_view.py, no Streamlit). Easy to test: give it data, get a dict."""

from datetime import datetime, timedelta

from lead_logic import is_found

MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
          "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
METRIC_KEY = {"Leads": "count", "New": "new", "Duplicate": "duplicate"}

def pct(cur, prev):
    """('+12%', 'up' | 'down' | 'flat'), same as the old _pct()."""
    if not prev:
        return {"text": "0%", "direction": "flat"}
    c = (cur / prev - 1) * 100
    return {"text": f"{c:+.0f}%", "direction": "up" if c > 0 else "down" if c < 0 else "flat"}

def _day_totals(history):
    day = {}
    for h in history:
        e = day.setdefault(h.get("date", ""), {"count": 0, "new": 0, "duplicate": 0})
        for k in e:
            e[k] += h.get(k, 0) or 0
    return day

def _month_key(now, months_back):
    y, m = now.year, now.month - months_back
    while m <= 0:
        m += 12
        y -= 1
    return f"{y}-{m:02d}"

def build_dashboard(history, usage, settings, leads, start=None, end=None,
                    status="All", source="All", mode="Year", metric="Leads", now=None):
    """leads = decorated leads (see lead_logic.decorate_lead).
    start / end = 'YYYY-MM-DD' strings or None."""
    now = now or datetime.now()
    ymd = lambda dt: dt.strftime("%Y-%m-%d")
    day = _day_totals(history)

    # ---- date range
    lo = start or ymd(now.replace(day=1))
    hi = end or ymd(now)
    in_range = {d: v for d, v in day.items() if d and lo <= d <= hi}

    # ---- lead filters (date + source + status), like the old filter bar
    def created_day(l):
        return str(l.get("created_at") or "")[:10]

    filtered = [l for l in leads if (not created_day(l) or lo <= created_day(l) <= hi)]
    if source != "All":
        filtered = [l for l in filtered if l["source"] == source]
    if status != "All":
        filtered = [l for l in filtered if l["status"].lower() == status.lower()]

    # ---- KPI cards
    last7 = [day.get(ymd(now - timedelta(days=i)), {}).get("count", 0) for i in range(6, -1, -1)]
    month_sum = lambda back: sum(
        v["count"] for d, v in day.items() if d[:7] == _month_key(now, back))
    total = sum(v["count"] for v in day.values())
    calls_allowed = settings["max_calls_per_day"] + usage.get("extra_calls", 0)
    calls_left = max(calls_allowed - usage["calls"], 0)
    yesterday = day.get(ymd(now - timedelta(days=1)), {}).get("count", 0)

    kpis = {
        "total_leads": {"value": total, "caption": "All-time records",
                        "trend": pct(month_sum(0), month_sum(1)), "vs": "vs. last month",
                        "spark": last7},
        "leads_today": {"value": usage["used"], "caption": f"of {settings['daily_limit']} daily limit",
                        "trend": pct(usage["used"], yesterday), "vs": "vs. yesterday",
                        "spark": last7},
        "daily_limit": {"value": settings["daily_limit"], "caption": "companies per day",
                        "trend": {"text": "0%", "direction": "flat"}, "vs": "vs. last week",
                        "spark": [settings["daily_limit"]] * 7},
        "searches_left": {"value": calls_left, "caption": f"of {calls_allowed} allowed",
                          "trend": {"text": "0%", "direction": "flat"}, "vs": "vs. yesterday",
                          "spark": last7},
    }

    # ---- trend chart
    key = METRIC_KEY.get(metric, "count")
    if mode == "Month":
        labels = [str(d) for d in range(1, now.day + 1)]
        values = [day.get(f"{now:%Y-%m}-{d:02d}", {}).get(key, 0) for d in range(1, now.day + 1)]
        tips = [f"{now:%b} {l}" for l in labels]
    else:
        labels = MONTHS
        values = [sum(v[key] for d, v in day.items() if d[:7] == f"{now.year}-{m:02d}")
                  for m in range(1, 13)]
        tips = [f"{MONTHS[i]} {now.year}" for i in range(12)]
    peak = values.index(max(values)) if values and max(values) > 0 else None
    trend = {"mode": mode, "metric": metric, "labels": labels, "values": values,
             "tips": tips, "peak_index": peak}

    # ---- new vs duplicate (latest search day inside the range)
    days = sorted(in_range) or sorted(day)
    last = day[days[-1]] if days else {"new": 0, "duplicate": 0}
    n, dp = last["new"], last["duplicate"]
    tot = n + dp
    new_vs_dup = {
        "date": days[-1] if days else None, "new": n, "duplicate": dp, "total": tot,
        "new_pct": round(n / tot * 100, 1) if tot else 0,
        "duplicate_pct": round(dp / tot * 100, 1) if tot else 0,
    }

    # ---- enrichment coverage (source filter only, like the old page)
    q = leads if source == "All" else [l for l in leads if l["source"] == source]
    fields = [("Email", "email"), ("Phone", "phone"), ("Director", "director"),
              ("LinkedIn", "linkedin_url"), ("Website", "website")]
    enrichment = []
    for label, col in fields:
        found = sum(1 for l in q if is_found(l.get(col)))
        enrichment.append({"label": label, "found": found, "total": len(q),
                           "percent": round(found / len(q) * 100) if q else 0})

    # ---- search performance: last 3 searches in range, newest first
    rows = [h for h in history if h.get("date", "") in in_range or not in_range][-3:][::-1]
    perf = []
    for i, r in enumerate(rows):
        prev = rows[i + 1].get("count", 0) if i + 1 < len(rows) else 0
        perf.append({"date": r.get("date", ""), "count": r.get("count", 0),
                     "new": r.get("new", 0), "duplicate": r.get("duplicate", 0),
                     "trend": pct(r.get("count", 0), prev)})
    top = max([p["count"] for p in perf] or [1]) or 1
    for p in perf:
        p["bar_percent"] = round(p["count"] / top * 100)

    # ---- recent leads (newest 5)
    recent_src = leads if source == "All" else [l for l in leads if l["source"] == source]
    if status.lower() == "duplicate":
        recent_src = []
    recent = sorted(recent_src, key=lambda l: l.get("id") or 0, reverse=True)[:5]

    return {
        "range": {"start": lo, "end": hi},
        "kpis": kpis,
        "trend": trend,
        "new_vs_duplicate": new_vs_dup,
        "enrichment": enrichment,
        "search_performance": perf,
        "recent_leads": recent,
        "filtered_count": len(filtered),
    }
