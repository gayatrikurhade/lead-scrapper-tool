"""Authentication: users, password hashing, JWT access tokens and
refresh tokens stored (hashed) in MySQL.

Every account that signs up is a normal client ("user").
The admin is the owner company only: set ADMIN_EMAIL on the server and register with that
email while no admin exists yet (or give the role in the database).
"""

import hashlib
import os
import re
import secrets
from datetime import datetime, timedelta, timezone

import bcrypt
import jwt

from config import jwt_secret
from database import get_db_connection

ACCESS_TOKEN_MINUTES = 20
REFRESH_TOKEN_DAYS = 7
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class AccountDisabled(Exception):
    """The account exists but the admin has switched it off."""


def _jwt_secret():
    return jwt_secret()

def _utcnow():
    # MySQL DATETIME columns are stored as naive UTC
    return datetime.now(timezone.utc).replace(tzinfo=None)

def _hash_token(token):
    return hashlib.sha256(token.encode("utf-8")).hexdigest()

def _row_to_user(row):
    return {
        "id": row["id"],
        "username": row["username"],
        "email": row["email"],
        "role": row["role"],
    }

# users

def create_user(username, email, password):
    """Returns (success: bool, message: str)."""
    username = (username or "").strip()
    email = (email or "").strip().lower()

    if len(username) < 3:
        return False, "Username must be at least 3 characters."
    if not _EMAIL_RE.match(email):
        return False, "Please enter a valid email address."
    if len(password or "") < 8:
        return False, "Password must contain at least 8 characters."

    password_hash = bcrypt.hashpw(
        password.encode("utf-8"), bcrypt.gensalt()
    ).decode("utf-8")

    connection = get_db_connection()
    cursor = None
    try:
        cursor = connection.cursor(dictionary=True)

        cursor.execute(
            "SELECT id FROM users WHERE username = %s OR email = %s",
            (username, email),
        )
        if cursor.fetchone():
            return False, "Username or email is already registered."

        # Nobody becomes admin just by signing up. The only exception: the owner's
        # ADMIN_EMAIL, and only while the system has no admin at all.
        role = "user"
        admin_email = (os.environ.get("ADMIN_EMAIL") or "").strip().lower()
        if admin_email and email == admin_email:
            cursor.execute("SELECT COUNT(*) AS total FROM users WHERE role = 'admin'")
            if cursor.fetchone()["total"] == 0:
                role = "admin"

        cursor.execute(
            "INSERT INTO users (username, email, password_hash, role) "
            "VALUES (%s, %s, %s, %s)",
            (username, email, password_hash, role),
        )
        connection.commit()
        return True, "Account created."
    except Exception as e:
        connection.rollback()
        print(f"[AUTH ERROR] create_user: {e}")
        return False, "Could not create account. Please try again."
    finally:
        if cursor is not None:
            cursor.close()
        connection.close()

def authenticate_user(identifier, password):
    """identifier = username or email. Returns user dict or None."""
    identifier = (identifier or "").strip()
    if not identifier or not password:
        return None

    connection = get_db_connection()
    cursor = None
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute(
            "SELECT id, username, email, password_hash, role, is_active FROM users "
            "WHERE username = %s OR email = %s LIMIT 1",
            (identifier, identifier.lower()),
        )
        row = cursor.fetchone()

        if not row:
            return None

        try:
            ok = bcrypt.checkpw(
                password.encode("utf-8"),
                row["password_hash"].encode("utf-8"),
            )
        except ValueError:
            ok = False

        if not ok:
            return None
        if not row.get("is_active", 1):
            raise AccountDisabled()
        return _row_to_user(row)
    except AccountDisabled:
        raise
    except Exception as e:
        print(f"[AUTH ERROR] authenticate_user: {e}")
        return None
    finally:
        if cursor is not None:
            cursor.close()
        connection.close()

# access token

def create_access_token(user):
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user["id"]),
        "username": user["username"],
        "email": user["email"],
        "role": user["role"],
        "iat": now,
        "exp": now + timedelta(minutes=ACCESS_TOKEN_MINUTES),
    }
    return jwt.encode(payload, _jwt_secret(), algorithm="HS256")

def decode_access_token(token):
    """Returns user dict, or None if token is missing/invalid/expired."""
    if not token or not isinstance(token, str):
        return None
    try:
        payload = jwt.decode(token, _jwt_secret(), algorithms=["HS256"])
        return {
            "id": int(payload["sub"]),
            "username": payload["username"],
            "email": payload["email"],
            "role": payload["role"],
        }
    except Exception:
        return None

def get_live_user(user_id):
    """The user's CURRENT row from the database (role and on/off switch), or None.
    Checked on every request so a deactivated client is locked out at once and a
    changed role applies at once - not only after the 20-minute token ends."""
    connection = get_db_connection()
    cursor = None
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute(
            "SELECT id, username, email, role, is_active FROM users WHERE id = %s", (user_id,)
        )
        return cursor.fetchone()
    finally:
        if cursor is not None:
            cursor.close()
        connection.close()

# refresh token

def create_refresh_token(user_id):
    token = secrets.token_urlsafe(48)
    expires_at = _utcnow() + timedelta(days=REFRESH_TOKEN_DAYS)

    connection = get_db_connection()
    cursor = None
    try:
        cursor = connection.cursor()
        # housekeeping: drop this user's expired / revoked tokens
        cursor.execute(
            "DELETE FROM refresh_tokens WHERE user_id = %s "
            "AND (revoked = 1 OR expires_at < %s)",
            (user_id, _utcnow()),
        )
        cursor.execute(
            "INSERT INTO refresh_tokens (user_id, token_hash, expires_at) "
            "VALUES (%s, %s, %s)",
            (user_id, _hash_token(token), expires_at),
        )
        connection.commit()
        return token
    except Exception:
        connection.rollback()
        raise
    finally:
        if cursor is not None:
            cursor.close()
        connection.close()

def get_user_from_refresh_token(token):
    if not token or not isinstance(token, str):
        return None

    connection = get_db_connection()
    cursor = None
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute(
            "SELECT u.id, u.username, u.email, u.role "
            "FROM refresh_tokens r JOIN users u ON u.id = r.user_id "
            "WHERE r.token_hash = %s AND r.revoked = 0 AND u.is_active = 1 "
            "AND r.expires_at > %s LIMIT 1",
            (_hash_token(token), _utcnow()),
        )
        row = cursor.fetchone()

        return _row_to_user(row) if row else None
    except Exception as e:
        print(f"[AUTH ERROR] get_user_from_refresh_token: {e}")
        return None
    finally:
        if cursor is not None:
            cursor.close()
        connection.close()

def revoke_refresh_token(token):
    if not token or not isinstance(token, str):
        return

    connection = get_db_connection()
    cursor = None
    try:
        cursor = connection.cursor()
        cursor.execute(
            "UPDATE refresh_tokens SET revoked = 1 WHERE token_hash = %s",
            (_hash_token(token),),
        )
        connection.commit()
    except Exception as e:
        connection.rollback()
        print(f"[AUTH ERROR] revoke_refresh_token: {e}")
    finally:
        if cursor is not None:
            cursor.close()
        connection.close()

#  admin tools

def list_users():
    connection = get_db_connection()
    cursor = None
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute("SELECT id, username, email, role, is_active FROM users ORDER BY id")
        return cursor.fetchall()
    finally:
        if cursor is not None:
            cursor.close()
        connection.close()

def set_user_role(user_id, role):
    if role not in ("admin", "user"):
        raise ValueError("role must be 'admin' or 'user'")
    connection = get_db_connection()
    cursor = None
    try:
        cursor = connection.cursor()
        cursor.execute("UPDATE users SET role = %s WHERE id = %s", (role, user_id))
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        if cursor is not None:
            cursor.close()
        connection.close()

def set_user_active(user_id, active):
    connection = get_db_connection()
    cursor = None
    try:
        cursor = connection.cursor()
        cursor.execute("UPDATE users SET is_active = %s WHERE id = %s", (1 if active else 0, user_id))
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        if cursor is not None:
            cursor.close()
        connection.close()

def revoke_all_user_tokens(user_id):
    """Log the user out on every device."""
    connection = get_db_connection()
    cursor = None
    try:
        cursor = connection.cursor()
        cursor.execute(
            "UPDATE refresh_tokens SET revoked = 1 WHERE user_id = %s", (user_id,)
        )
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        if cursor is not None:
            cursor.close()
        connection.close()

# account (client panel)

_pw_fails = {}  # user_id -> [times of wrong current passwords]
PW_MAX_FAILS = 5
PW_WINDOW_SECONDS = 15 * 60


def _check_current_password(user_id, password):
    """Returns (ok, message). Limits wrong guesses of the CURRENT password."""
    import time
    now = time.time()
    fails = [t for t in _pw_fails.get(user_id, []) if now - t < PW_WINDOW_SECONDS]
    _pw_fails[user_id] = fails
    if len(fails) >= PW_MAX_FAILS:
        return False, "Too many wrong passwords. Please try again after 15 minutes."

    connection = get_db_connection()
    cursor = None
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute("SELECT password_hash FROM users WHERE id = %s", (user_id,))
        row = cursor.fetchone()
    finally:
        if cursor is not None:
            cursor.close()
        connection.close()
    try:
        ok = bool(row) and bcrypt.checkpw(
            (password or "").encode("utf-8"), row["password_hash"].encode("utf-8")
        )
    except ValueError:
        ok = False
    if not ok:
        fails.append(now)
        return False, "Your current password is wrong."
    _pw_fails.pop(user_id, None)
    return True, ""


def change_password(user_id, current_password, new_password):
    """Returns (success, message). On success every old login is logged out."""
    if len(new_password or "") < 8:
        return False, "New password must contain at least 8 characters."
    if len(new_password.encode("utf-8")) > 72:
        return False, "New password is too long (72 characters maximum)."
    if new_password == current_password:
        return False, "The new password must be different from the current one."
    ok, message = _check_current_password(user_id, current_password)
    if not ok:
        return False, message

    new_hash = bcrypt.hashpw(new_password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")
    connection = get_db_connection()
    cursor = None
    try:
        cursor = connection.cursor()
        cursor.execute("UPDATE users SET password_hash = %s WHERE id = %s", (new_hash, user_id))
        connection.commit()
    except Exception as e:
        connection.rollback()
        print(f"[AUTH ERROR] change_password: {e}")
        return False, "Could not change the password. Please try again."
    finally:
        if cursor is not None:
            cursor.close()
        connection.close()
    revoke_all_user_tokens(user_id)
    return True, "Password changed."


def update_profile(user_id, username, email, current_password):
    """Returns (success, message, user dict or None)."""
    username = (username or "").strip()
    email = (email or "").strip().lower()
    if len(username) < 3 or len(username) > 100:
        return False, "Username must be 3 to 100 characters.", None
    if not _EMAIL_RE.match(email):
        return False, "Please enter a valid email address.", None
    ok, message = _check_current_password(user_id, current_password)
    if not ok:
        return False, message, None

    connection = get_db_connection()
    cursor = None
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute(
            "SELECT id FROM users WHERE (username = %s OR email = %s) AND id <> %s",
            (username, email, user_id),
        )
        if cursor.fetchone():
            return False, "That username or email is already used by another account.", None
        cursor.execute(
            "UPDATE users SET username = %s, email = %s WHERE id = %s", (username, email, user_id)
        )
        connection.commit()
    except Exception as e:
        connection.rollback()
        print(f"[AUTH ERROR] update_profile: {e}")
        return False, "Could not save the profile. Please try again.", None
    finally:
        if cursor is not None:
            cursor.close()
        connection.close()
    live = get_live_user(user_id)
    return True, "Profile saved.", _row_to_user(live)

