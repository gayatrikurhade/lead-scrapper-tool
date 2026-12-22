"""Data endpoints for the React app (Step 2): settings, usage, dashboard,
leads (+ CSV / Excel export) and search history.

Every endpoint needs a logged-in user (Authorization: Bearer <access token>).
"""

import json
import traceback
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from pydantic import BaseModel, Field

import storage
try:
    from backend.security import get_current_user, require_admin
except ImportError:  # files kept in one flat folder
    from security import get_current_user, require_admin
from dashboard_service import build_dashboard
from database import get_db_connection, get_lead_row, update_lead_fields
from lead_enrichment import enrich_lead
from lead_insights import build_insights
from lead_intelligence import apply_score
from lead_logic import build_excel, decorate_lead, leads_dataframe

router = APIRouter(prefix="/api", dependencies=[Depends(get_current_user)])


def _fetch_leads(user_id):
    """All leads of ONE client, newest first. Works even if the old leads table has no
    created_at column (then 'Added' just stays empty)."""
    base = (
        "SELECT id, company, email, phone, rating, reviews, website, "
        "linkedin_url, linkedin_followers, director, google_maps{extra} "
        "FROM leads WHERE user_id = %s ORDER BY id DESC"
    )
    
    extra_options = (
        ", crawl_status, website_check, industry_match, created_at, field_sources, enriched_at, address, industry, search_location",
        ", crawl_status, website_check, industry_match, created_at, field_sources, enriched_at",
        ", crawl_status, website_check, industry_match, created_at",
        ", crawl_status, website_check, industry_match",
        ", created_at",
        "",
    )
    connection = get_db_connection()
    cursor = None
    try:
        cursor = connection.cursor(dictionary=True)
        for position, extra in enumerate(extra_options):
            try:
                cursor.execute(base.format(extra=extra), (user_id,))
                break
            except Exception:
                if position == len(extra_options) - 1:
                    raise
        rows = cursor.fetchall()
    finally:
        if cursor is not None:
            cursor.close()
        connection.close()
    for row in rows:
        # rating can be text like 'N/A' in your table - keep it as it is then
        if row.get("rating") is not None:
            try:
                row["rating"] = float(row["rating"])
            except (TypeError, ValueError):
                pass
    leads = []
    total = len(rows)
    for position, r in enumerate(rows):
        lead = apply_score(decorate_lead(r))
        lead["serial"] = total - position  # this client's own S.No: 1, 2, 3 ... (not the shared database id)
        lead["sources"] = _sources(r.get("field_sources"))
        lead["created_at"] = str(r.get("created_at") or "")
        lead["enriched_at"] = str(r.get("enriched_at") or "")
        lead["address"] = r.get("address")
        lead["industry"] = r.get("industry")
        lead["search_location"] = r.get("search_location")
        leads.append(lead)
    return leads


def _sources(raw):
    try:
        data = json.loads(raw) if raw else {}
        return data if isinstance(data, dict) else {}
    except ValueError:
        return {}


def _safe(fn):
    """Turn any crash into a readable message for React.
    (Without this the browser only says 'Cannot connect to the server'.)"""
    try:
        return fn()
    except HTTPException:
        raise
    except Exception as e:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"{type(e).__name__}: {e}")


# settings
class SettingsIn(BaseModel):
    daily_limit: int = Field(ge=1, le=1000)
    max_calls_per_day: int = Field(ge=1, le=20)


@router.get("/settings")
def get_settings(user: dict = Depends(get_current_user)):
    return storage.load_settings(user["id"])


@router.put("/settings")
def save_settings(data: SettingsIn, user: dict = Depends(get_current_user)):
    # The limits belong to the client's plan, so only the admin may change them
    # (admins change a client's limits with POST /api/admin/users/<id>/limits).
    if user.get("role") != "admin":
        raise HTTPException(
            status_code=403,
            detail="Your daily limits are set by your plan. Contact the admin to change them.",
        )
    uid = user["id"]
    storage.save_settings(uid, {"daily_limit": data.daily_limit, "max_calls_per_day": data.max_calls_per_day})
    return {"message": "Settings saved.", "settings": storage.load_settings(uid),
            "usage": storage.usage_summary(uid)}


@router.get("/usage")
def get_usage(user: dict = Depends(get_current_user)):
    return storage.usage_summary(user["id"])


#dashboard
@router.get("/dashboard")
def dashboard(
    start: Optional[str] = Query(None, description="YYYY-MM-DD"),
    end: Optional[str] = Query(None, description="YYYY-MM-DD"),
    status: str = "All",
    source: str = "All",
    mode: str = Query("Year", pattern="^(Year|Month)$"),
    metric: str = Query("Leads", pattern="^(Leads|New|Duplicate)$"),
    user: dict = Depends(get_current_user),
):
    uid = user["id"]
    for value in (start, end):
        if value:
            try:
                datetime.strptime(value, "%Y-%m-%d")
            except ValueError:
                raise HTTPException(status_code=422, detail="Dates must be YYYY-MM-DD.")
    return _safe(lambda: build_dashboard(
        storage.load_history(uid), storage.load_usage(uid), storage.load_settings(uid),
        _fetch_leads(uid), start, end, status, source, mode, metric,
    ))


# leads
@router.get("/leads")
def list_leads(user: dict = Depends(get_current_user)):
    leads = _safe(lambda: _fetch_leads(user["id"]))
    return {"total": len(leads), "leads": leads}


@router.post("/leads/{lead_id}/enrich")
def enrich_one(lead_id: int, user: dict = Depends(get_current_user)):
    """Searches the company's website again for the details that are still missing."""
    uid = user["id"]
    row = get_lead_row(uid, lead_id)  # only finds the lead if it belongs to this client
    if not row:
        raise HTTPException(status_code=404, detail="Lead not found.")
    out = _safe(lambda: enrich_lead(row))
    _safe(lambda: update_lead_fields(uid, lead_id, out["updates"], out["sources"]))
    lead = next((l for l in _safe(lambda: _fetch_leads(uid)) if l["id"] == lead_id), None)
    return {"message": out["message"], "lead": lead}


@router.get("/insights")
def insights(user: dict = Depends(get_current_user)):
    """Numbers for the Insights page."""
    return _safe(lambda: build_insights(_fetch_leads(user["id"])))


@router.get("/leads/export")
def export_leads(format: str = Query("csv", pattern="^(csv|xlsx)$"), user: dict = Depends(get_current_user)):
    df = _safe(lambda: leads_dataframe(_fetch_leads(user["id"])))
    if format == "xlsx":
        return Response(
            build_excel(df),
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": 'attachment; filename="lead_scrapper_data.xlsx"'},
        )
    return Response(
        df.to_csv(index=False).encode("utf-8-sig"),
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="lead_scrapper_data.csv"'},
    )

#  history
@router.get("/history")
def history(user: dict = Depends(get_current_user)):
    rows = storage.load_history(user["id"])
    return {"total_searches": len(rows), "history": list(reversed(rows))}