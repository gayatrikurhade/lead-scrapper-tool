"""Step 6 endpoints: Enrichment, AI Assistant and Admin (user management)."""

from typing import Optional

import re
import threading
import time

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from auth import (
    change_password,
    create_access_token,
    create_refresh_token,
    list_users,
    revoke_all_user_tokens,
    set_user_active,
    set_user_role,
    update_profile,
)
try:
    from backend.routes import _fetch_leads, _safe
    from backend.security import get_current_user, require_admin
except ImportError:  # files kept in one flat folder
    from routes import _fetch_leads, _safe
    from security import get_current_user, require_admin
import plans
import storage
from database import _run_query
from enrichment_service import build_enrichment

router = APIRouter(prefix="/api")


# client panel: my account

class ProfileIn(BaseModel):
    username: str = Field(min_length=3, max_length=100)
    email: str = Field(min_length=5, max_length=255)
    current_password: str = Field(min_length=1, max_length=200)


class PasswordIn(BaseModel):
    current_password: str = Field(min_length=1, max_length=200)
    new_password: str = Field(min_length=1, max_length=200)


def _new_tokens(user):
    return {
        "access_token": create_access_token(user),
        "refresh_token": create_refresh_token(user["id"]),
        "token_type": "bearer",
    }


@router.get("/account")
def account(user: dict = Depends(get_current_user)):
    """Profile + plan limits + today's usage for the logged-in client."""
    return {
        "user": user,
        "usage": storage.usage_summary(user["id"]),
        "subscription": plans.get_subscription(user["id"]),
        "plans": plans.list_plans(only_active=True),
    }


@router.post("/account/profile")
def account_profile(data: ProfileIn, user: dict = Depends(get_current_user)):
    ok, message, new_user = update_profile(user["id"], data.username, data.email, data.current_password)
    if not ok:
        raise HTTPException(status_code=400, detail=message)
    # the old token still says the old name, so give a fresh one
    return {"message": message, "user": new_user, **_new_tokens(new_user)}


@router.post("/account/password")
def account_password(data: PasswordIn, user: dict = Depends(get_current_user)):
    ok, message = change_password(user["id"], data.current_password, data.new_password)
    if not ok:
        raise HTTPException(status_code=400, detail=message)
    # all other devices were logged out; keep THIS one logged in
    return {"message": message, **_new_tokens(user)}


# enrichment
@router.get("/enrichment")
def enrichment(user: dict = Depends(get_current_user)):
    return _safe(lambda: build_enrichment(_fetch_leads(user["id"])))


# AI assistant
class ChatIn(BaseModel):
    message: str = Field(min_length=1, max_length=1000)


@router.post("/ai/chat")
def ai_chat(data: ChatIn, user: dict = Depends(get_current_user)):
    """Same rule-based assistant as before - it reads YOUR leads table."""
    from ai_assistant import send_message

    try:
        reply = send_message([], data.message, user["id"])
    except Exception as e:  # same wording as the old page
        reply = f"Sorry, something went wrong: {e}"
    return {"reply": reply}


#  admin
class RoleIn(BaseModel):
    role: str = Field(pattern="^(admin|user)$")


def _target(user_id, admin):
    if user_id == admin["id"]:
        raise HTTPException(status_code=400, detail="You cannot change your own account here.")
    for u in list_users():
        if u["id"] == user_id:
            return u
    raise HTTPException(status_code=404, detail="User not found.")

@router.get("/admin/users")
def admin_users(admin: dict = Depends(require_admin)):
    return {"users": list_users(), "me": admin["id"]}

class LimitsIn(BaseModel):
    daily_limit: int = Field(ge=1, le=10000)
    max_calls_per_day: int = Field(ge=1, le=100)


@router.post("/admin/users/{user_id}/limits")
def admin_set_limits(user_id: int, data: LimitsIn, admin: dict = Depends(require_admin)):
    """Admin sets how many leads / searches per day ONE client may use."""
    for u in list_users():
        if u["id"] == user_id:
            storage.save_settings(user_id, data.model_dump())
            return {"message": f"Limits saved for {u['username']}.",
                    "settings": storage.load_settings(user_id)}
    raise HTTPException(status_code=404, detail="User not found.")


@router.get("/admin/users/{user_id}/limits")
def admin_get_limits(user_id: int, admin: dict = Depends(require_admin)):
    return {"settings": storage.load_settings(user_id), "usage": storage.usage_summary(user_id)}


@router.post("/admin/users/{user_id}/role")
def admin_set_role(user_id: int, data: RoleIn, admin: dict = Depends(require_admin)):
    if data.role == "admin":
        # clients must never become admins from the website; the owner sets admins on the server
        raise HTTPException(
            status_code=403,
            detail="Admin accounts can only be created on the server (ADMIN_EMAIL or the database).",
        )
    target = _target(user_id, admin)
    set_user_role(user_id, data.role)
    revoke_all_user_tokens(user_id)  # they log in again with the new role
    return {"message": f"{target['username']} is now '{data.role}'."}

@router.get("/admin/clients")
def admin_clients(admin: dict = Depends(require_admin)):
    """One row per account: leads, today's usage, limits, searches. For the Admin page."""
    rows = _run_query(
        "SELECT u.id, u.username, u.email, u.role, u.is_active, "
        " (SELECT COUNT(*) FROM leads l WHERE l.user_id = u.id) AS leads, "
        " COALESCE(d.used, 0) AS used_today, COALESCE(d.calls, 0) AS calls_today, "
        " COALESCE(d.extra_calls, 0) AS extra_calls, "
        " COALESCE(s.daily_limit, %s) AS daily_limit, "
        " COALESCE(s.max_calls_per_day, %s) AS max_calls_per_day, "
        " (SELECT COUNT(*) FROM search_history h WHERE h.user_id = u.id) AS searches, "
        " (SELECT MAX(h.search_date) FROM search_history h WHERE h.user_id = u.id) AS last_search, "
        " p.name AS plan_name, sub.expires_on AS plan_expires_on, sub.billing AS plan_billing "
        "FROM users u "
        "LEFT JOIN subscriptions sub ON sub.user_id = u.id "
        "LEFT JOIN plans p ON p.id = sub.plan_id "
        "LEFT JOIN daily_usage d ON d.user_id = u.id AND d.usage_date = %s "
        "LEFT JOIN user_settings s ON s.user_id = u.id "
        "ORDER BY u.id",
        (storage.DEFAULT_SETTINGS["daily_limit"], storage.DEFAULT_SETTINGS["max_calls_per_day"], storage._today()),
        "all",
    )
    clients = []
    for r in rows:
        r["is_active"] = bool(r["is_active"])
        r["last_search"] = r["last_search"].strftime("%Y-%m-%d") if r["last_search"] else None
        exp = r["plan_expires_on"]
        r["plan_expires_on"] = exp.strftime("%Y-%m-%d") if exp else None
        r["plan_expired"] = bool(exp and exp < plans._today())
        clients.append(r)
    clients_only = [c for c in clients if c["role"] != "admin"]
    summary = {
        "clients": len(clients_only),
        "active_clients": sum(1 for c in clients_only if c["is_active"]),
        "total_leads": sum(c["leads"] for c in clients),
        "searches_today": sum(c["calls_today"] for c in clients),
        "leads_today": sum(c["used_today"] for c in clients),
    }
    return {"summary": summary, "clients": clients, "me": admin["id"]}


class PlanEditIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    daily_limit: int = Field(ge=1, le=10000)
    max_calls_per_day: int = Field(ge=1, le=100)
    price_monthly: int = Field(ge=0, le=10000000)
    price_yearly: int = Field(ge=0, le=100000000)
    is_active: bool = True


class AssignPlanIn(BaseModel):
    plan_id: int
    billing: str = Field(default="monthly", pattern="^(monthly|yearly)$")
    expires_on: Optional[str] = None  # YYYY-MM-DD; empty = 30 / 365 days from today


# public (no login): landing page

@router.get("/public/plans")
def landing_plans():
    """Plans and prices for the landing page. Nothing private in here."""
    rows = plans.list_plans(only_active=True)
    return {"plans": [
        {k: r[k] for k in ("id", "code", "name", "daily_limit", "max_calls_per_day", "price_monthly", "price_yearly")}
        for r in rows
    ]}


_contact_hits = {}
_contact_lock = threading.Lock()
CONTACT_MAX_PER_HOUR = 5
_EMAIL_OK = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class ContactIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    email: str = Field(min_length=5, max_length=255)
    phone: str = Field(default="", max_length=30)
    company: str = Field(default="", max_length=150)
    message: str = Field(min_length=1, max_length=2000)


@router.post("/public/contact")
def landing_contact(data: ContactIn, request: Request):
    """The landing page contact form. Saved for the admin; max 5 messages per hour per address."""
    if not _EMAIL_OK.match(data.email.strip()):
        raise HTTPException(status_code=400, detail="Please enter a valid email address.")
    forwarded = request.headers.get("x-forwarded-for")
    ip = forwarded.split(",")[0].strip() if forwarded else (request.client.host if request.client else "?")
    now = time.time()
    with _contact_lock:
        hits = [t for t in _contact_hits.get(ip, []) if now - t < 3600]
        if len(hits) >= CONTACT_MAX_PER_HOUR:
            raise HTTPException(status_code=429, detail="Too many messages. Please try again later.")
        hits.append(now)
        _contact_hits[ip] = hits
    _run_query(
        "INSERT INTO contact_messages (name, email, phone, company, message) VALUES (%s, %s, %s, %s, %s)",
        (data.name.strip(), data.email.strip(), data.phone.strip() or None,
         data.company.strip() or None, data.message.strip()),
    )
    return {"message": "Thank you! We have received your message."}


@router.get("/admin/messages")
def admin_messages(admin: dict = Depends(require_admin)):
    rows = _run_query(
        "SELECT id, name, email, phone, company, message, created_at FROM contact_messages "
        "ORDER BY id DESC LIMIT 200", (), "all")
    for r in rows:
        r["created_at"] = r["created_at"].strftime("%Y-%m-%d %H:%M") if r["created_at"] else ""
    return {"messages": rows}


@router.post("/admin/messages/{message_id}/delete")
def admin_delete_message(message_id: int, admin: dict = Depends(require_admin)):
    _run_query("DELETE FROM contact_messages WHERE id = %s", (message_id,))
    return {"message": "Message deleted."}


@router.get("/plans")
def public_plans(user: dict = Depends(get_current_user)):
    return {"plans": plans.list_plans(only_active=True)}


@router.get("/admin/plans")
def admin_plans(admin: dict = Depends(require_admin)):
    return {"plans": plans.list_plans()}


@router.post("/admin/plans/{plan_id}")
def admin_edit_plan(plan_id: int, data: PlanEditIn, admin: dict = Depends(require_admin)):
    if not plans.get_plan(plan_id):
        raise HTTPException(status_code=404, detail="Plan not found.")
    plans.update_plan(plan_id, data.name.strip(), data.daily_limit, data.max_calls_per_day,
                      data.price_monthly, data.price_yearly, data.is_active)
    return {"message": f"Plan '{data.name.strip()}' saved. (Clients already on it keep their current limits until you assign it again.)",
            "plans": plans.list_plans()}


@router.post("/admin/users/{user_id}/plan")
def admin_assign_plan(user_id: int, data: AssignPlanIn, admin: dict = Depends(require_admin)):
    """Gives a plan to a client: limits are copied and the expiry date is set."""
    target = next((u for u in list_users() if u["id"] == user_id), None)
    if not target:
        raise HTTPException(status_code=404, detail="User not found.")
    try:
        sub = plans.assign_plan(user_id, data.plan_id, data.billing, (data.expires_on or "").strip() or None)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return {"message": f"{target['username']} is now on {sub['plan_name']} until {sub['expires_on']}.",
            "subscription": sub}


@router.post("/admin/users/{user_id}/plan/remove")
def admin_remove_plan(user_id: int, admin: dict = Depends(require_admin)):
    target = next((u for u in list_users() if u["id"] == user_id), None)
    if not target:
        raise HTTPException(status_code=404, detail="User not found.")
    plans.remove_plan(user_id)
    return {"message": f"Plan removed from {target['username']} (limits unchanged)."}


class ActiveIn(BaseModel):
    active: bool


@router.post("/admin/users/{user_id}/active")
def admin_set_active(user_id: int, data: ActiveIn, admin: dict = Depends(require_admin)):
    """Switch a client's account on or off. Off = cannot log in, and is logged out at once."""
    target = _target(user_id, admin)
    set_user_active(user_id, data.active)
    if not data.active:
        revoke_all_user_tokens(user_id)
    state = "activated" if data.active else "deactivated"
    return {"message": f"{target['username']} {state}."}


@router.post("/admin/users/{user_id}/logout")
def admin_force_logout(user_id: int, admin: dict = Depends(require_admin)):
    target = _target(user_id, admin)
    revoke_all_user_tokens(user_id)
    return {"message": f"{target['username']} will be logged out within 20 minutes."}

