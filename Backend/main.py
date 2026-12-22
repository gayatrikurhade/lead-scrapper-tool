"""Kunash Media API.

Run from the PROJECT ROOT folder (the one that contains app.py and backend/):

    python -m uvicorn backend.main:app --reload --port 8000

Then open  http://127.0.0.1:8000/docs  to see every endpoint.
"""

import csv
import io
import json
import os
import re
import threading
import time
from typing import Optional

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel, EmailStr

from auth import (
    AccountDisabled,
    authenticate_user,
    create_access_token,
    create_refresh_token,
    create_user,
    get_user_from_refresh_token,
    revoke_refresh_token,
)
from extra_routes import router as extra_router
from routes import router as data_router
from search_routes import router as search_router
from security import get_current_user
from config import ConfigError, jwt_secret
from database import (
    check_database,
    create_dashboard,
    delete_dashboard,
    get_dashboard,
    list_dashboards,
    rename_dashboard,
    update_dashboard,
)

# On the live server set APP_ENV=production: the /docs pages are then switched off.
_PRODUCTION = os.environ.get("APP_ENV", "").lower() == "production"
app = FastAPI(
    title="Kunash Media API",
    docs_url=None if _PRODUCTION else "/docs",
    redoc_url=None if _PRODUCTION else "/redoc",
    openapi_url=None if _PRODUCTION else "/openapi.json",
)

# Website addresses allowed to call this API, e.g. on the live server:
#   CORS_ORIGINS=https://app.yourdomain.com,https://www.yourdomain.com
_EXTRA_ORIGINS = [o.strip() for o in os.environ.get("CORS_ORIGINS", "").split(",") if o.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_EXTRA_ORIGINS,
    allow_origin_regex=r"^http://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Step 2 endpoints: settings, usage, dashboard, leads, history
app.include_router(data_router)

# Step 5 endpoints: search (location lists, start / watch / stop)
app.include_router(search_router)
app.include_router(extra_router)  # Step 6: enrichment, AI, admin

# helpers

def ensure_database():
    """Give a clear 'MySQL is down' error instead of a fake 'wrong password'."""
    ok, message = check_database()
    if not ok:
        raise HTTPException(status_code=503, detail=message)

def issue_tokens(user):
    try:
        access_token = create_access_token(user)
    except ConfigError as e:
        raise HTTPException(status_code=500, detail=str(e))
    return {
        "access_token": access_token,
        "refresh_token": create_refresh_token(user["id"]),
        "token_type": "bearer",
    }

# rate limiting (in memory, per server): stops password guessing and fake sign-up floods

_attempts = {}
_attempts_lock = threading.Lock()
LOGIN_MAX_FAILS = 5          # wrong passwords ...
LOGIN_WINDOW_SECONDS = 15 * 60  # ... within this time block the login for this long
REGISTER_MAX = 10            # new accounts per address ...
REGISTER_WINDOW_SECONDS = 60 * 60  # ... per hour


def _client_ip(request):
    # (behind a proxy / host, the real address arrives in X-Forwarded-For)
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def _recent(key, window):
    now = time.time()
    hits = [t for t in _attempts.get(key, []) if now - t < window]
    _attempts[key] = hits
    return hits


def _too_many(key, limit, window):
    """Raises 429 when `key` already has `limit` hits inside the window."""
    with _attempts_lock:
        hits = _recent(key, window)
        if len(hits) >= limit:
            wait = int(window - (time.time() - hits[0])) // 60 + 1
            raise HTTPException(
                status_code=429,
                detail=f"Too many attempts. Please try again after {wait} minute(s).",
            )


def _note(key, window):
    with _attempts_lock:
        _recent(key, window).append(time.time())


def _forget(key):
    with _attempts_lock:
        _attempts.pop(key, None)


@app.on_event("startup")
def check_setup_on_startup():
    """Print problems in the terminal as soon as the server starts."""
    ok, message = check_database()
    print("[STARTUP] MySQL:", "connected" if ok else f"PROBLEM - {message}")
    try:
        jwt_secret()
        print("[STARTUP] Login secret: found")
        if len(jwt_secret()) < 32:
            print("[STARTUP] WARNING: JWT_SECRET is short. Use at least 32 random characters before going live.")
    except ConfigError as e:
        print(f"[STARTUP] Login secret: PROBLEM - {e}")

# schemas

class RegisterRequest(BaseModel):
    username: str
    email: EmailStr
    password: str

class LoginRequest(BaseModel):
    identifier: str
    password: str

class RefreshRequest(BaseModel):
    refresh_token: str

class LogoutRequest(BaseModel):
    refresh_token: Optional[str] = None

# endpoints

@app.get("/")
def home():
    return {"message": "Kunash Media API is running"}

@app.get("/api/health")
def health():
    """Open in the browser to see if MySQL and the login secret are OK."""
    db_ok, db_message = check_database()
    try:
        jwt_secret()
        secret_ok, secret_message = True, ""
    except ConfigError as e:
        secret_ok, secret_message = False, str(e)
    return {
        "status": "ok" if (db_ok and secret_ok) else "problem",
        "database": {"ok": db_ok, "message": db_message},
        "login_secret": {"ok": secret_ok, "message": secret_message},
    }

@app.post("/api/register")
def register(data: RegisterRequest, request: Request):
    ensure_database()
    ip_key = ("register", _client_ip(request))
    _too_many(ip_key, REGISTER_MAX, REGISTER_WINDOW_SECONDS)
    success, message = create_user(data.username, data.email, data.password)
    if success:
        _note(ip_key, REGISTER_WINDOW_SECONDS)

    if not success:
        raise HTTPException(status_code=400, detail=message)

    # Log the new user in straight away.
    try:
        user = authenticate_user(data.username, data.password)
    except AccountDisabled:
        user = None
    if not user:
        raise HTTPException(
            status_code=500,
            detail="Account created, but automatic login failed.",
        )

    # free trial for new clients (never for the admin account)
    if user.get("role") != "admin":
        try:
            import plans as _plans
            _plans.start_trial(user["id"])
        except Exception as e:
            print(f"[TRIAL] could not start trial: {e}")

    return {"message": message, "user": user, **issue_tokens(user)}

@app.post("/api/login")
def login(data: LoginRequest, request: Request):
    ensure_database()
    # blocked per (address + username) so one person cannot lock out everybody
    key = ("login", _client_ip(request), (data.identifier or "").strip().lower())
    _too_many(key, LOGIN_MAX_FAILS, LOGIN_WINDOW_SECONDS)
    try:
        user = authenticate_user(data.identifier, data.password)
    except AccountDisabled:
        raise HTTPException(
            status_code=403,
            detail="This account has been deactivated. Please contact support.",
        )

    if not user:
        _note(key, LOGIN_WINDOW_SECONDS)
        raise HTTPException(
            status_code=401, detail="Invalid username/email or password."
        )
    _forget(key)

    return {"message": "Login successful", "user": user, **issue_tokens(user)}

@app.post("/api/refresh")
def refresh(data: RefreshRequest):
    ensure_database()
    user = get_user_from_refresh_token(data.refresh_token)

    if not user:
        raise HTTPException(
            status_code=401,
            detail="Refresh token is invalid, expired, or revoked.",
        )

    # Rotate: the old refresh token stops working, a new pair is issued.
    revoke_refresh_token(data.refresh_token)
    return issue_tokens(user)

@app.post("/api/logout")
def logout(data: LogoutRequest):
    if data.refresh_token:
        revoke_refresh_token(data.refresh_token)
    return {"message": "Logged out successfully"}

@app.get("/api/me")
def me(user: dict = Depends(get_current_user)):
    """Protected example: works only with a valid access token."""
    return {"user": user}

# saved dashboards

MAX_DASHBOARD_BYTES = 15 * 1024 * 1024

class DashboardRequest(BaseModel):
    name: str
    content: dict

class RenameRequest(BaseModel):
    name: str

def clean_name(name):
    name = name.strip()
    if not name or len(name) > 150:
        raise HTTPException(status_code=400, detail="Name must be 1 to 150 characters.")
    return name

def pack_content(content):
    text = json.dumps(content, ensure_ascii=False)
    if len(text.encode("utf-8")) > MAX_DASHBOARD_BYTES:
        raise HTTPException(status_code=413, detail="Dashboard data is too large to save.")
    return text

def find_dashboard(user, dashboard_id):
    row = get_dashboard(user["id"], dashboard_id)
    if not row:
        raise HTTPException(status_code=404, detail="Dashboard not found.")
    return row

@app.get("/api/dashboards")
def dashboards_list(user: dict = Depends(get_current_user)):
    rows = list_dashboards(user["id"])
    for row in rows:
        row["updated_at"] = row["updated_at"].strftime("%d-%m-%Y %H:%M")
    return {"dashboards": rows}

@app.post("/api/dashboards")
def dashboards_create(data: DashboardRequest, user: dict = Depends(get_current_user)):
    new_id = create_dashboard(user["id"], clean_name(data.name), pack_content(data.content))
    return {"id": new_id}

@app.get("/api/dashboards/{dashboard_id}")
def dashboards_open(dashboard_id: int, user: dict = Depends(get_current_user)):
    row = find_dashboard(user, dashboard_id)
    return {**json.loads(row["content"]), "id": row["id"], "name": row["name"]}

@app.post("/api/dashboards/{dashboard_id}")
def dashboards_update(dashboard_id: int, data: DashboardRequest, user: dict = Depends(get_current_user)):
    find_dashboard(user, dashboard_id)
    update_dashboard(user["id"], dashboard_id, clean_name(data.name), pack_content(data.content))
    return {"id": dashboard_id}

@app.post("/api/dashboards/{dashboard_id}/rename")
def dashboards_rename(dashboard_id: int, data: RenameRequest, user: dict = Depends(get_current_user)):
    find_dashboard(user, dashboard_id)
    rename_dashboard(user["id"], dashboard_id, clean_name(data.name))
    return {"id": dashboard_id}

@app.post("/api/dashboards/{dashboard_id}/delete")
def dashboards_delete(dashboard_id: int, user: dict = Depends(get_current_user)):
    if not delete_dashboard(user["id"], dashboard_id):
        raise HTTPException(status_code=404, detail="Dashboard not found.")
    return {"message": "Dashboard deleted."}

def safe_cell(value):
    """Stops Excel from running text such as =1+1 as a formula in a CSV file."""
    text = str(value if value is not None else "")
    if text.startswith(("=", "+", "-", "@")) and not re.fullmatch(r"[+-]?[0-9 ().-]+", text):
        return "'" + text
    return text

@app.get("/api/dashboards/{dashboard_id}/export")
def dashboards_export(dashboard_id: int, format: str = "xlsx", user: dict = Depends(get_current_user)):
    row = find_dashboard(user, dashboard_id)
    data = json.loads(row["content"]).get("data") or {}
    columns = data.get("columns", [])
    table = [[str(item.get(c, "")) for c in columns] for item in data.get("rows", [])]

    if format == "csv":
        buffer = io.StringIO()
        writer = csv.writer(buffer)
        writer.writerow([safe_cell(c) for c in columns])
        writer.writerows([[safe_cell(v) for v in line] for line in table])
        body = buffer.getvalue().encode("utf-8-sig")
        media_type = "text/csv"
    elif format == "xlsx":
        from openpyxl import Workbook
        from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE

        book = Workbook()
        sheet = book.active
        for r, line in enumerate([columns] + table, start=1):
            for c, value in enumerate(line, start=1):
                cell = sheet.cell(row=r, column=c, value=ILLEGAL_CHARACTERS_RE.sub("", value))
                cell.data_type = "s"  # always text: phone numbers stay as they are
        buffer = io.BytesIO()
        book.save(buffer)
        body = buffer.getvalue()
        media_type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    else:
        raise HTTPException(status_code=400, detail="format must be csv or xlsx")

    return Response(
        content=body,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="dashboard_{dashboard_id}.{format}"'},
    )