import copy
import json
import threading
import time
from functools import wraps

import mysql.connector
from mysql.connector import pooling

from config import mysql_config

_connection_pool = None
_column_limits = None

def ttl_cache(ttl_seconds):
    """Tiny replacement for st.cache_data(ttl=...): caches the result for a few
    seconds and offers .clear(), so old code like get_all_leads.clear() still works."""

    def decorator(func):
        store = {}
        lock = threading.Lock()

        @wraps(func)
        def wrapper(*args, **kwargs):
            key = (args, tuple(sorted(kwargs.items())))
            now = time.monotonic()
            with lock:
                hit = store.get(key)
                if hit and now - hit[0] < ttl_seconds:
                    return copy.deepcopy(hit[1])
            value = func(*args, **kwargs)
            with lock:
                store[key] = (time.monotonic(), copy.deepcopy(value))
            return value

        def clear():
            with lock:
                store.clear()

        wrapper.clear = clear
        return wrapper

    return decorator

class DatabaseUnavailable(Exception):
    """Raised with a human-readable message when MySQL can't be used."""

_SCHEMA = [
    """
    CREATE TABLE IF NOT EXISTS users (
        id INT AUTO_INCREMENT PRIMARY KEY,
        username VARCHAR(100) NOT NULL UNIQUE,
        email VARCHAR(255) NOT NULL UNIQUE,
        password_hash VARCHAR(255) NOT NULL,
        role VARCHAR(20) NOT NULL DEFAULT 'user',
        is_active TINYINT(1) NOT NULL DEFAULT 1,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) CHARACTER SET utf8mb4
    """,
    """
    CREATE TABLE IF NOT EXISTS refresh_tokens (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NOT NULL,
        token_hash CHAR(64) NOT NULL,
        expires_at DATETIME NOT NULL,
        revoked TINYINT(1) NOT NULL DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_token_hash (token_hash),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) CHARACTER SET utf8mb4
    """,
    """
    CREATE TABLE IF NOT EXISTS leads (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NULL,
        company VARCHAR(255),
        email VARCHAR(500),
        phone VARCHAR(255),
        rating DECIMAL(3,1) NULL,
        reviews INT NULL,
        website VARCHAR(500),
        linkedin_url VARCHAR(500),
        linkedin_followers VARCHAR(50),
        director VARCHAR(255),
        google_maps VARCHAR(500),
        crawl_status VARCHAR(50) NULL,
        website_check VARCHAR(50) NULL,
        industry_match VARCHAR(20) NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_leads_user (user_id),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) CHARACTER SET utf8mb4
    """,
    """
    CREATE TABLE IF NOT EXISTS user_settings (
        user_id INT NOT NULL PRIMARY KEY,
        daily_limit INT NOT NULL DEFAULT 200,
        max_calls_per_day INT NOT NULL DEFAULT 4,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) CHARACTER SET utf8mb4
    """,
    """
    CREATE TABLE IF NOT EXISTS daily_usage (
        user_id INT NOT NULL,
        usage_date DATE NOT NULL,
        used INT NOT NULL DEFAULT 0,
        calls INT NOT NULL DEFAULT 0,
        extra_calls INT NOT NULL DEFAULT 0,
        PRIMARY KEY (user_id, usage_date),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) CHARACTER SET utf8mb4
    """,
    """
    CREATE TABLE IF NOT EXISTS search_history (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NOT NULL,
        search_date DATE NOT NULL,
        search_time VARCHAR(8) NULL,
        keyword VARCHAR(200) NULL,
        location VARCHAR(255) NULL,
        total_count INT NOT NULL DEFAULT 0,
        new_count INT NOT NULL DEFAULT 0,
        duplicate_count INT NOT NULL DEFAULT 0,
        INDEX idx_history_user (user_id, search_date),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) CHARACTER SET utf8mb4
    """,
    """
    CREATE TABLE IF NOT EXISTS contact_messages (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(100) NOT NULL,
        email VARCHAR(255) NOT NULL,
        phone VARCHAR(30) NULL,
        company VARCHAR(150) NULL,
        message TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) CHARACTER SET utf8mb4
    """,
    """
    CREATE TABLE IF NOT EXISTS plans (
        id INT AUTO_INCREMENT PRIMARY KEY,
        code VARCHAR(30) NOT NULL UNIQUE,
        name VARCHAR(60) NOT NULL,
        daily_limit INT NOT NULL,
        max_calls_per_day INT NOT NULL,
        price_monthly INT NOT NULL DEFAULT 0,
        price_yearly INT NOT NULL DEFAULT 0,
        is_active TINYINT(1) NOT NULL DEFAULT 1,
        sort_order INT NOT NULL DEFAULT 0
    ) CHARACTER SET utf8mb4
    """,
    """
    CREATE TABLE IF NOT EXISTS subscriptions (
        user_id INT NOT NULL PRIMARY KEY,
        plan_id INT NULL,
        billing VARCHAR(10) NOT NULL DEFAULT 'monthly',
        started_on DATE NOT NULL,
        expires_on DATE NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) CHARACTER SET utf8mb4
    """,
    """
    CREATE TABLE IF NOT EXISTS seen_leads (
        user_id INT NOT NULL,
        key_hash CHAR(64) NOT NULL,
        scraped_at DATETIME NULL,
        PRIMARY KEY (user_id, key_hash),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) CHARACTER SET utf8mb4
    """,
    """
    CREATE TABLE IF NOT EXISTS saved_dashboards (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NOT NULL,
        name VARCHAR(150) NOT NULL,
        content LONGTEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_dashboard_user (user_id),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) CHARACTER SET utf8mb4
    """,
]

_LEAD_EXTRA_COLUMNS = (
    ("crawl_status", "VARCHAR(50)"),
    ("website_check", "VARCHAR(50)"),
    ("industry_match", "VARCHAR(20)"),
    ("field_sources", "TEXT"),      # where each detail came from + date (JSON)
    ("enriched_at", "DATETIME"),    # last time missing details were searched again
    ("address", "VARCHAR(500)"),    # Google Maps address
    ("industry", "VARCHAR(150)"),   # the keyword that was searched, e.g. "Solar installers"
    ("search_location", "VARCHAR(255)"),  # the place that was searched, e.g. "Pune, Maharashtra, India"
)

def _ensure_lead_columns(cursor):
    cursor.execute(
        "SELECT COLUMN_NAME FROM information_schema.columns "
        "WHERE table_schema = DATABASE() AND table_name = 'leads'"
    )
    existing = {str(row[0]).lower() for row in cursor.fetchall()}
    for name, definition in _LEAD_EXTRA_COLUMNS:
        if name not in existing:
            cursor.execute(f"ALTER TABLE leads ADD COLUMN {name} {definition} NULL")

def _create_pool():
    try:
        cfg = mysql_config()
        host, port = cfg["host"], int(cfg["port"])
        user, password, database = cfg["user"], cfg["password"], cfg["database"]
    except Exception:
        raise DatabaseUnavailable(
            "MySQL settings are missing. Add a [mysql] section "
            "(host, port, user, password, database) to .streamlit/secrets.toml "
            "(or set MYSQL_HOST / MYSQL_PORT / MYSQL_USER / MYSQL_PASSWORD / MYSQL_DATABASE)."
        )

    try:
        pool = pooling.MySQLConnectionPool(
            pool_name="lead_scrapper_pool",
            pool_size=10,
            pool_reset_session=True,
            host=host,
            port=port,
            user=user,
            password=password,
            database=database,
            connection_timeout=10,
            charset="utf8mb4",
        )
    except mysql.connector.Error as e:
        raise DatabaseUnavailable(
            f"Cannot connect to MySQL at {host}:{port} (database '{database}'). "
            f"Check that MySQL is running, the port/user/password in secrets.toml "
            f"are correct and the database exists. Details: {e}"
        )

    connection = pool.get_connection()
    cursor = connection.cursor()
    try:
        for statement in _SCHEMA:
            cursor.execute(statement)
        _ensure_lead_columns(cursor)
        connection.commit()
    finally:
        cursor.close()
        connection.close()
    return pool

def _get_pool():
    """Create the pool once per Streamlit server process."""
    global _connection_pool
    if _connection_pool is None:
        _connection_pool = _create_pool()
    return _connection_pool

def check_database():
    """Returns (ok, message). Used by app.py to show a friendly error."""
    try:
        _get_pool()
        return True, ""
    except DatabaseUnavailable as e:
        return False, str(e)
    except Exception as e:
        return False, f"Database error: {e}"

def get_db_connection():
    """Return a pooled connection; caller must close it in finally."""
    return _get_pool().get_connection()

# leads

_LEAD_INSERT_SQL = """
    INSERT INTO leads
    (
        user_id, company, email, phone, rating, reviews, website,
        linkedin_url, linkedin_followers, director, google_maps,
        crawl_status, website_check, industry_match, field_sources,
        address, industry, search_location
    )
    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
"""

_NO_VALUE = (None, "", "N/A", "Not Found", "Not Available", "Crawler Error")


def _number(value, cast):
    """'N/A' / None / garbage -> NULL, so numeric columns never reject a row."""
    if value in _NO_VALUE:
        return None
    try:
        return cast(float(value)) if cast is int else cast(value)
    except (TypeError, ValueError):
        return None

def _get_column_limits():
    """Max text length of each leads column (so long values never make the
    whole batch fail with 'Data too long')."""
    global _column_limits
    if _column_limits is None:
        connection = get_db_connection()
        cursor = None
        try:
            cursor = connection.cursor()
            cursor.execute(
                "SELECT COLUMN_NAME, CHARACTER_MAXIMUM_LENGTH "
                "FROM information_schema.columns "
                "WHERE table_schema = DATABASE() AND table_name = 'leads'"
            )
            _column_limits = {
                name.lower(): limit for name, limit in cursor.fetchall() if limit
            }
        finally:
            if cursor is not None:
                cursor.close()
            connection.close()
    return _column_limits

def _text(value, column):
    if value is None:
        return None
    value = str(value)
    limit = _get_column_limits().get(column)
    return value[:limit] if limit else value

def _lead_values(user_id, lead):
    return (
        user_id,
        _text(lead.get("Company"), "company"),
        _text(lead.get("Email"), "email"),
        _text(lead.get("Phone"), "phone"),
        _number(lead.get("Rating"), float),
        _number(lead.get("Reviews"), int),
        _text(lead.get("Website"), "website"),
        _text(lead.get("LinkedIn URL"), "linkedin_url"),
        _text(lead.get("LinkedIn Followers"), "linkedin_followers"),
        _text(lead.get("Director"), "director"),
        _text(lead.get("Google Maps"), "google_maps"),
        _text(lead.get("Crawl Status"), "crawl_status"),
        _text(lead.get("Website Check"), "website_check"),
        _text(lead.get("Industry Match"), "industry_match"),
        lead.get("Field Sources"),
        _text(lead.get("Address"), "address"),
        _text(lead.get("Industry"), "industry"),
        _text(lead.get("Search Location"), "search_location"),
    )

def _require_user(user_id):
    """Every lead belongs to a client. Refuse to save or read without one."""
    if not isinstance(user_id, int) or user_id < 1:
        raise ValueError("user_id is required")


def insert_lead(user_id, lead):
    _require_user(user_id)
    connection = get_db_connection()
    cursor = None
    try:
        cursor = connection.cursor()
        cursor.execute(_LEAD_INSERT_SQL, _lead_values(user_id, lead))
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        if cursor is not None:
            cursor.close()
        connection.close()

def insert_leads_batch(user_id, leads):
    """Insert multiple leads (all for one client) in one transaction."""
    _require_user(user_id)
    if not leads:
        return
    values = [_lead_values(user_id, lead) for lead in leads]
    connection = get_db_connection()
    cursor = None
    try:
        cursor = connection.cursor()
        cursor.executemany(_LEAD_INSERT_SQL, values)
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        if cursor is not None:
            cursor.close()
        connection.close()

@ttl_cache(10)
def get_all_leads(user_id):
    """The leads of ONE client (the cache is kept separately per user_id)."""
    _require_user(user_id)
    connection = get_db_connection()
    cursor = None
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute(
            """
            SELECT id, company, email, phone, rating, reviews, website,
                   linkedin_url, linkedin_followers, director, google_maps,
                   crawl_status, website_check, industry_match,
                   address, industry, search_location
            FROM leads
            WHERE user_id = %s
            ORDER BY id DESC
            """,
            (user_id,),
        )
        rows = cursor.fetchall()
    finally:
        if cursor is not None:
            cursor.close()
        connection.close()

    for row in rows:  # DECIMAL -> float so pandas / charts handle it cleanly
        if row.get("rating") is not None:
            try:
                row["rating"] = float(row["rating"])
            except (TypeError, ValueError):
                pass
    return rows

def _run_query(sql, params, fetch=None):
    """fetch: 'one', 'all' or None (a change: returns (new id, affected rows))."""
    connection = get_db_connection()
    cursor = None
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute(sql, params)
        if fetch == "one":
            result = cursor.fetchone()
        elif fetch == "all":
            result = cursor.fetchall()
        else:
            result = (cursor.lastrowid, cursor.rowcount)
        connection.commit()
        return result
    except Exception:
        connection.rollback()
        raise
    finally:
        if cursor is not None:
            cursor.close()
        connection.close()

ENRICHABLE_COLUMNS = {"email", "phone", "director", "linkedin_url", "linkedin_followers"}


def get_lead_row(user_id, lead_id):
    """A lead, but only if it belongs to this client (otherwise None)."""
    _require_user(user_id)
    return _run_query(
        "SELECT id, company, email, phone, website, director, linkedin_url, "
        "linkedin_followers, website_check FROM leads WHERE id = %s AND user_id = %s",
        (lead_id, user_id), "one",
    )


def update_lead_fields(user_id, lead_id, updates, new_sources):
    """Fills missing details and records their source. Returns False if the lead
    does not exist or belongs to another client."""
    _require_user(user_id)
    updates = {k: v for k, v in (updates or {}).items() if k in ENRICHABLE_COLUMNS}
    row = _run_query(
        "SELECT field_sources FROM leads WHERE id = %s AND user_id = %s",
        (lead_id, user_id), "one",
    )
    if row is None:
        return False
    try:
        merged = json.loads(row.get("field_sources") or "{}")
        if not isinstance(merged, dict):
            merged = {}
    except ValueError:
        merged = {}
    merged.update(new_sources or {})

    sets = "".join(f"{column} = %s, " for column in updates)
    params = [_text(value, column) for column, value in updates.items()]
    _run_query(
        f"UPDATE leads SET {sets}field_sources = %s, enriched_at = NOW() "
        "WHERE id = %s AND user_id = %s",
        (*params, json.dumps(merged, ensure_ascii=False), lead_id, user_id),
    )
    get_all_leads.clear()
    return True


def list_dashboards(user_id):
    return _run_query(
        "SELECT id, name, updated_at FROM saved_dashboards "
        "WHERE user_id = %s ORDER BY updated_at DESC, id DESC",
        (user_id,), "all",
    )

def get_dashboard(user_id, dashboard_id):
    return _run_query(
        "SELECT id, name, content FROM saved_dashboards WHERE id = %s AND user_id = %s",
        (dashboard_id, user_id), "one",
    )

def create_dashboard(user_id, name, content):
    new_id, _ = _run_query(
        "INSERT INTO saved_dashboards (user_id, name, content) VALUES (%s, %s, %s)",
        (user_id, name, content),
    )
    return new_id

def update_dashboard(user_id, dashboard_id, name, content):
    _run_query(
        "UPDATE saved_dashboards SET name = %s, content = %s WHERE id = %s AND user_id = %s",
        (name, content, dashboard_id, user_id),
    )

def rename_dashboard(user_id, dashboard_id, name):
    _run_query(
        "UPDATE saved_dashboards SET name = %s WHERE id = %s AND user_id = %s",
        (name, dashboard_id, user_id),
    )

def delete_dashboard(user_id, dashboard_id):
    _, affected = _run_query(
        "DELETE FROM saved_dashboards WHERE id = %s AND user_id = %s",
        (dashboard_id, user_id),
    )
    return affected > 0