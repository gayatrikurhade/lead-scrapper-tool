"""One-time migration: make the Lead Scrapper database multi-client (Step 1).

Run it from the PROJECT ROOT (the folder that contains app.py and backend/):

    python migrate_multi_client.py

What it does (it only ADDS things, it never deletes anything):
  1. users.is_active          - so the admin can deactivate a client later
  2. leads.user_id            - every lead belongs to one client
  3. new tables               - user_settings, daily_usage, search_history, seen_leads
  4. old data                 - your current leads and the old .json files are
                                given to the OWNER account (the first admin)

It is safe to run more than once, and the current app keeps working afterwards.
Take a database backup before you run it.
"""

import argparse
import hashlib
import json
import sys
from datetime import datetime

from config import PROJECT_ROOT
from database import get_db_connection

DEFAULT_DAILY_LIMIT = 200
DEFAULT_MAX_CALLS = 4

TABLES = {
    "user_settings": """
        CREATE TABLE IF NOT EXISTS user_settings (
            user_id INT NOT NULL PRIMARY KEY,
            daily_limit INT NOT NULL DEFAULT 200,
            max_calls_per_day INT NOT NULL DEFAULT 4,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        ) CHARACTER SET utf8mb4
    """,
    "daily_usage": """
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
    "search_history": """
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
    "seen_leads": """
        CREATE TABLE IF NOT EXISTS seen_leads (
            user_id INT NOT NULL,
            key_hash CHAR(64) NOT NULL,
            scraped_at DATETIME NULL,
            PRIMARY KEY (user_id, key_hash),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        ) CHARACTER SET utf8mb4
    """,
}


def column_exists(cursor, table, column):
    cursor.execute(
        "SELECT COUNT(*) AS n FROM information_schema.columns "
        "WHERE table_schema = DATABASE() AND table_name = %s AND column_name = %s",
        (table, column),
    )
    return cursor.fetchone()["n"] > 0


def index_exists(cursor, table, index):
    cursor.execute(
        "SELECT COUNT(*) AS n FROM information_schema.statistics "
        "WHERE table_schema = DATABASE() AND table_name = %s AND index_name = %s",
        (table, index),
    )
    return cursor.fetchone()["n"] > 0


def key_hash(dedup_key):
    """Duplicate keys are stored as a short fingerprint (same rule must be used by the search)."""
    return hashlib.sha256(dedup_key.encode("utf-8")).hexdigest()


def read_json(name, fallback):
    path = PROJECT_ROOT / name
    if not path.exists():
        print(f"   - {name}: not found, skipped")
        return fallback
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception as e:
        print(f"   - {name}: could not be read ({e}), skipped")
        return fallback


def as_int(value, default):
    try:
        return max(int(value), 0)
    except (TypeError, ValueError):
        return default


def parse_datetime(text):
    for fmt in ("%Y-%m-%d %H:%M", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d"):
        try:
            return datetime.strptime(str(text), fmt)
        except ValueError:
            continue
    return None


def pick_owner(cursor, username):
    if username:
        cursor.execute("SELECT id, username FROM users WHERE username = %s", (username,))
    else:
        cursor.execute(
            "SELECT id, username FROM users WHERE role = 'admin' ORDER BY id LIMIT 1"
        )
    owner = cursor.fetchone()
    if not owner:
        sys.exit(
            "No owner account found. Register in the app once (the first account "
            "becomes the admin), then run this script again."
        )
    return owner


def main():
    parser = argparse.ArgumentParser(description="Make the database multi-client.")
    parser.add_argument("--owner", help="username that should own the OLD leads/data (default: first admin)")
    parser.add_argument("--yes", action="store_true", help="do not ask the backup question")
    args = parser.parse_args()

    connection = get_db_connection()
    cursor = connection.cursor(dictionary=True)
    try:
        owner = pick_owner(cursor, args.owner)
        owner_id = owner["id"]
        print(f"Owner of the old leads and old data: '{owner['username']}' (id {owner_id})")

        if not args.yes:
            answer = input("Did you take a database backup? Type yes to continue: ")
            if answer.strip().lower() != "yes":
                sys.exit("Stopped. Take a backup first, then run again.")

        print("1. users.is_active")
        if not column_exists(cursor, "users", "is_active"):
            cursor.execute("ALTER TABLE users ADD COLUMN is_active TINYINT(1) NOT NULL DEFAULT 1")
            print("   added")
        else:
            print("   already there")

        print("2. leads.user_id")
        if not column_exists(cursor, "leads", "user_id"):
            cursor.execute("ALTER TABLE leads ADD COLUMN user_id INT NULL")
            print("   column added")
        if not index_exists(cursor, "leads", "idx_leads_user"):
            cursor.execute("ALTER TABLE leads ADD INDEX idx_leads_user (user_id)")
            print("   index added")
        try:
            cursor.execute(
                "ALTER TABLE leads ADD CONSTRAINT fk_leads_user "
                "FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE"
            )
            print("   link to users added")
        except Exception as e:
            if "Duplicate" in str(e) or "already exists" in str(e):
                print("   link to users already there")
            else:
                print(f"   (link to users skipped: {e})")

        print("3. new tables")
        for name, statement in TABLES.items():
            cursor.execute(statement)
            print(f"   {name}: ready")

        print("4. old data -> owner account")
        cursor.execute("UPDATE leads SET user_id = %s WHERE user_id IS NULL", (owner_id,))
        print(f"   leads given to the owner: {cursor.rowcount}")

        settings = read_json("settings.json", {})
        if not isinstance(settings, dict):
            settings = {}
        cursor.execute(
            "INSERT IGNORE INTO user_settings (user_id, daily_limit, max_calls_per_day) "
            "VALUES (%s, %s, %s)",
            (
                owner_id,
                as_int(settings.get("daily_limit"), DEFAULT_DAILY_LIMIT),
                as_int(settings.get("max_calls_per_day"), DEFAULT_MAX_CALLS),
            ),
        )
        cursor.execute(
            "INSERT IGNORE INTO user_settings (user_id, daily_limit, max_calls_per_day) "
            "SELECT id, %s, %s FROM users",
            (DEFAULT_DAILY_LIMIT, DEFAULT_MAX_CALLS),
        )
        print("   settings: ready for every account")

        usage = read_json("daily_usage.json", {})
        if isinstance(usage, dict) and usage.get("date"):
            usage_date = parse_datetime(usage["date"])
            if usage_date:
                cursor.execute(
                    "INSERT IGNORE INTO daily_usage (user_id, usage_date, used, calls, extra_calls) "
                    "VALUES (%s, %s, %s, %s, %s)",
                    (
                        owner_id,
                        usage_date.date(),
                        as_int(usage.get("used"), 0),
                        as_int(usage.get("calls"), 0),
                        as_int(usage.get("extra_calls"), 0),
                    ),
                )
                print("   today's usage: " + ("copied" if cursor.rowcount else "already there"))

        cursor.execute(
            "SELECT COUNT(*) AS n FROM search_history WHERE user_id = %s", (owner_id,)
        )
        if cursor.fetchone()["n"] == 0:
            history = read_json("leads_history.json", [])
            rows = []
            for row in history if isinstance(history, list) else []:
                day = parse_datetime(row.get("date"))
                if not day:
                    continue
                rows.append((
                    owner_id,
                    day.date(),
                    row.get("time"),
                    (row.get("keyword") or None),
                    (row.get("location") or None),
                    as_int(row.get("count"), 0),
                    as_int(row.get("new"), 0),
                    as_int(row.get("duplicate"), 0),
                ))
            if rows:
                cursor.executemany(
                    "INSERT INTO search_history (user_id, search_date, search_time, keyword, "
                    "location, total_count, new_count, duplicate_count) "
                    "VALUES (%s, %s, %s, %s, %s, %s, %s, %s)",
                    rows,
                )
            print(f"   search history rows copied: {len(rows)}")
        else:
            print("   search history: already copied before, skipped")

        seen = read_json("seen_leads.json", {})
        rows = []
        for dedup_key, info in (seen.items() if isinstance(seen, dict) else []):
            when = parse_datetime(info.get("scraped_at")) if isinstance(info, dict) else None
            rows.append((owner_id, key_hash(dedup_key), when))
        added = 0
        for start in range(0, len(rows), 1000):
            cursor.executemany(
                "INSERT IGNORE INTO seen_leads (user_id, key_hash, scraped_at) VALUES (%s, %s, %s)",
                rows[start:start + 1000],
            )
            added += cursor.rowcount
        print(f"   duplicate-check list: {added} new companies copied ({len(rows)} in the file)")

        connection.commit()

        cursor.execute("SELECT COUNT(*) AS n FROM leads WHERE user_id IS NULL")
        left = cursor.fetchone()["n"]
        print("\nDone." + (f" WARNING: {left} leads still have no owner." if left else ""))
        print("Your old .json files were NOT deleted. Keep them as a backup.")
    except Exception:
        connection.rollback()
        raise
    finally:
        cursor.close()
        connection.close()

if __name__ == "__main__":
    main()