"""Per-client settings, daily usage, search history and the duplicate-check list.

Everything lives in MySQL and every function takes the client's user_id, so one
client can never see or use up another client's limits, history or "already
scraped" list.

(Before this change these were four shared .json files. The migration script
migrate_multi_client.py copied their content to the owner account.)
"""

import hashlib
import time

from database import _run_query, get_db_connection

DEFAULT_SETTINGS = {"daily_limit": 200, "max_calls_per_day": 4}


def _today():
    return time.strftime("%Y-%m-%d")


# settings (the limits are set by the admin, see the /api/admin/users/<id>/limits endpoint)

def load_settings(user_id):
    _run_query(
        "INSERT IGNORE INTO user_settings (user_id, daily_limit, max_calls_per_day) "
        "VALUES (%s, %s, %s)",
        (user_id, DEFAULT_SETTINGS["daily_limit"], DEFAULT_SETTINGS["max_calls_per_day"]),
    )
    row = _run_query(
        "SELECT daily_limit, max_calls_per_day FROM user_settings WHERE user_id = %s",
        (user_id,), "one",
    )
    return {"daily_limit": row["daily_limit"], "max_calls_per_day": row["max_calls_per_day"]}


def save_settings(user_id, settings):
    _run_query(
        "INSERT INTO user_settings (user_id, daily_limit, max_calls_per_day) "
        "VALUES (%s, %s, %s) "
        "ON DUPLICATE KEY UPDATE daily_limit = VALUES(daily_limit), "
        "max_calls_per_day = VALUES(max_calls_per_day)",
        (user_id, int(settings["daily_limit"]), int(settings["max_calls_per_day"])),
    )


# usage (resets by itself every day: a new date is a new row)

def load_usage(user_id):
    today = _today()
    _run_query(
        "INSERT IGNORE INTO daily_usage (user_id, usage_date) VALUES (%s, %s)",
        (user_id, today),
    )
    row = _run_query(
        "SELECT used, calls, extra_calls FROM daily_usage "
        "WHERE user_id = %s AND usage_date = %s",
        (user_id, today), "one",
    )
    return {
        "date": today,
        "used": row["used"],
        "calls": row["calls"],
        "extra_calls": row["extra_calls"],
    }


def add_usage(user_id, used=0, calls=0, extra_calls=0):
    """Adds to today's numbers in one step, so two searches running at the same
    time can never overwrite each other's counts."""
    _run_query(
        "INSERT INTO daily_usage (user_id, usage_date, used, calls, extra_calls) "
        "VALUES (%s, %s, %s, %s, %s) "
        "ON DUPLICATE KEY UPDATE used = used + VALUES(used), "
        "calls = calls + VALUES(calls), extra_calls = extra_calls + VALUES(extra_calls)",
        (user_id, _today(), used, calls, extra_calls),
    )


def usage_summary(user_id):
    """Everything the Dashboard / Search / Settings pages need about limits."""
    settings = load_settings(user_id)
    usage = load_usage(user_id)
    remaining_today = max(settings["daily_limit"] - usage["used"], 0)
    total_calls_allowed = settings["max_calls_per_day"] + usage["extra_calls"]
    calls_left = max(total_calls_allowed - usage["calls"], 0)
    return {
        "date": usage["date"],
        "used": usage["used"],
        "calls": usage["calls"],
        "extra_calls": usage["extra_calls"],
        "daily_limit": settings["daily_limit"],
        "max_calls_per_day": settings["max_calls_per_day"],
        "remaining_today": remaining_today,
        "total_calls_allowed": total_calls_allowed,
        "calls_left": calls_left,
    }


# history (same row shape as the old leads_history.json)

def load_history(user_id):
    rows = _run_query(
        "SELECT search_date, search_time, keyword, location, total_count, "
        "new_count, duplicate_count FROM search_history "
        "WHERE user_id = %s ORDER BY search_date, id",
        (user_id,), "all",
    )
    history = []
    for r in rows:
        item = {
            "date": r["search_date"].strftime("%Y-%m-%d"),
            "count": r["total_count"],
            "new": r["new_count"],
            "duplicate": r["duplicate_count"],
        }
        if r["keyword"] or r["location"]:  # older rows do not have them
            item["keyword"] = r["keyword"] or ""
            item["location"] = r["location"] or ""
            item["time"] = r["search_time"] or ""
        history.append(item)
    return history


def append_history(user_id, count, new_count, duplicates_count, keyword=None, location=None):
    has_details = bool(keyword or location)
    _run_query(
        "INSERT INTO search_history (user_id, search_date, search_time, keyword, "
        "location, total_count, new_count, duplicate_count) "
        "VALUES (%s, %s, %s, %s, %s, %s, %s, %s)",
        (
            user_id, _today(),
            time.strftime("%H:%M:%S") if has_details else None,
            (keyword or "")[:200] if has_details else None,
            (location or "")[:255] if has_details else None,
            count, new_count, duplicates_count,
        ),
    )


# duplicate check ("already scraped by THIS client")

def key_hash(dedup_key):
    """Duplicate keys are stored as a short fingerprint. The migration script
    uses exactly the same rule."""
    return hashlib.sha256(dedup_key.encode("utf-8")).hexdigest()


def count_seen(user_id):
    row = _run_query(
        "SELECT COUNT(*) AS n FROM seen_leads WHERE user_id = %s", (user_id,), "one"
    )
    return row["n"]


def find_seen(user_id, dedup_keys):
    """Which of these keys did this client scrape before?
    Returns {dedup_key: 'YYYY-MM-DD HH:MM' or None}."""
    keys = list(dict.fromkeys(dedup_keys))
    if not keys:
        return {}
    by_hash = {key_hash(k): k for k in keys}
    marks = ", ".join(["%s"] * len(by_hash))
    rows = _run_query(
        f"SELECT key_hash, scraped_at FROM seen_leads "
        f"WHERE user_id = %s AND key_hash IN ({marks})",
        (user_id, *by_hash.keys()), "all",
    )
    found = {}
    for r in rows:
        when = r["scraped_at"]
        found[by_hash[r["key_hash"]]] = when.strftime("%Y-%m-%d %H:%M") if when else None
    return found

def mark_seen(user_id, dedup_keys):
    rows = [(user_id, key_hash(k), time.strftime("%Y-%m-%d %H:%M:%S")) for k in dedup_keys]
    if not rows:
        return
    connection = get_db_connection()
    cursor = None
    try:
        cursor = connection.cursor()
        cursor.executemany(
            "INSERT IGNORE INTO seen_leads (user_id, key_hash, scraped_at) VALUES (%s, %s, %s)",
            rows,
        )
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        if cursor is not None:
            cursor.close()
        connection.close()
