"""Pure lead helpers copied from app.py (priority score, WhatsApp / Call
links, Excel export). No Streamlit, no database - easy to test."""

from io import BytesIO

import pandas as pd

NOT_FOUND = ("", "N/A", "Not Found", "Not Available", "Crawler Error", "None")

def is_found(value):
    if value is None or (isinstance(value, float) and value != value):
        return False  # None / NaN
    return str(value).strip() not in NOT_FOUND

def lead_points(row):
    """0-7 points: rating (0-2) + reviews (0-2) + email + director + LinkedIn."""
    score = 0
    try:
        rating = float(row.get("Rating"))
        score += 2 if rating >= 4.0 else 1 if rating >= 3.0 else 0
    except (TypeError, ValueError):
        pass
    try:
        reviews = float(row.get("Reviews"))
        score += 2 if reviews >= 100 else 1 if reviews >= 10 else 0
    except (TypeError, ValueError):
        pass
    if is_found(row.get("Email")):
        score += 1
    if is_found(row.get("Director")):
        score += 1
    if is_found(row.get("LinkedIn Followers")):
        score += 1
    return score

def priority_label(points):
    return "High" if points >= 5 else "Medium" if points >= 3 else "Low"

PRIORITY_EXPORT_LABEL = {"High": "🔥 High", "Medium": "⚡ Medium", "Low": "💤 Low"}

def normalize_indian_phone(phone):
    if not is_found(phone):
        return None
    digits = "".join(ch for ch in str(phone) if ch.isdigit())
    if not digits:
        return None
    if len(digits) == 11 and digits.startswith("0"):
        digits = digits[1:]
    if len(digits) == 12 and digits.startswith("91"):
        return digits
    if len(digits) == 10:
        return "91" + digits
    return None

def whatsapp_link(phone):
    n = normalize_indian_phone(phone)
    return f"https://wa.me/{n}" if n else None

def call_link(phone):
    n = normalize_indian_phone(phone)
    return f"tel:+{n}" if n else None

def lead_source(lead):
    """Same rule as the old dashboard: Website > LinkedIn > Google Maps."""
    if is_found(lead.get("website")):
        return "Website"
    if is_found(lead.get("linkedin_url")):
        return "LinkedIn"
    return "Google Maps"

def decorate_lead(row):
    """DB row (lowercase keys) -> row the React tables use."""
    as_old = {
        "Rating": row.get("rating"),
        "Reviews": row.get("reviews"),
        "Email": row.get("email"),
        "Director": row.get("director"),
        "LinkedIn Followers": row.get("linkedin_followers"),
    }
    points = lead_points(as_old)
    created = row.get("created_at")
    return {
        **row,
        "created_at": created.strftime("%Y-%m-%d %H:%M") if hasattr(created, "strftime") else created,
        "points": points,
        "score": round(points / 7 * 100),
        "priority": priority_label(points),
        "source": lead_source(row),
        "status": "New",
        "whatsapp": whatsapp_link(row.get("phone")),
        "call": call_link(row.get("phone")),
    }

EXPORT_COLUMNS = [
    ("id", "S.No"), ("company", "Company"), ("email", "Email"), ("phone", "Phone"),
    ("rating", "Rating"), ("reviews", "Reviews"), ("website", "Website"),
    ("linkedin_url", "LinkedIn URL"), ("linkedin_followers", "LinkedIn Followers"),
    ("director", "Director"), ("google_maps", "Google Maps"),
]

def leads_dataframe(decorated):
    """Same columns / order as the old Results table."""
    rows = []
    for d in decorated:
        r = {label: d.get(key) for key, label in EXPORT_COLUMNS}
        r["Priority"] = PRIORITY_EXPORT_LABEL[d["priority"]]
        r["WhatsApp"] = d.get("whatsapp")
        r["Call"] = d.get("call")
        rows.append(r)
    return pd.DataFrame(rows)

def build_excel(df):
    """Excel with orange header, frozen top row and clickable links."""
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter

    out = df.copy().where(df.notna(), None)
    buffer = BytesIO()
    with pd.ExcelWriter(buffer, engine="openpyxl") as writer:
        out.to_excel(writer, index=False, sheet_name="Leads")
        ws = writer.sheets["Leads"]
        fill = PatternFill("solid", fgColor="F97316")
        for cell in ws[1]:
            cell.font = Font(bold=True, color="FFFFFF")
            cell.fill = fill
            cell.alignment = Alignment(vertical="center")
        ws.freeze_panes = "A2"
        ws.auto_filter.ref = ws.dimensions
        link_cols = {"Website", "LinkedIn URL", "Google Maps", "WhatsApp", "Call"}
        for idx, name in enumerate(out.columns, start=1):
            longest = max([len(str(name))] + [len(str(v)) for v in out[name].head(200)])
            ws.column_dimensions[get_column_letter(idx)].width = min(longest + 2, 45)
            if name in link_cols:
                for row in range(2, ws.max_row + 1):
                    cell = ws.cell(row=row, column=idx)
                    if isinstance(cell.value, str) and cell.value.startswith(("http", "tel:")):
                        cell.hyperlink = cell.value
                        cell.font = Font(color="0563C1", underline="single")
    return buffer.getvalue()

def result_breakdown_options(remaining):
    """50/100/150/200 steps capped to what is left today (for Search page)."""
    options = [s for s in (50, 100, 150, 200) if s <= remaining]
    if remaining > 0 and remaining not in options:
        options.append(remaining)
    return options or [max(remaining, 0)]
