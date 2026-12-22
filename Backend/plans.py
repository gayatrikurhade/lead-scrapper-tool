"""Plans (Starter / Pro / Enterprise) and each client's subscription.

* The admin (owner) creates / edits plans and gives a plan to a client.
* Giving a plan copies its limits to the client (user_settings) and sets an expiry date.
* When the date has passed the client cannot start new searches until the admin renews.
* A client with no subscription keeps working with the limits they already have.

Prices are plain numbers in rupees. They are only shown for now (the payment gateway comes later).
"""

import time
from datetime import date, datetime, timedelta

import storage
from database import _run_query

DEFAULT_PLANS = [
    # code, name, leads/day, searches/day, price monthly, price yearly, order
    ("starter", "Starter", 50, 2, 999, 9990, 1),
    ("pro", "Pro", 200, 4, 2999, 29990, 2),
    ("enterprise", "Enterprise", 1000, 10, 9999, 99990, 3),
]

BILLING_DAYS = {"monthly": 30, "yearly": 365}


class PlanExpired(Exception):
    pass


def _today():
    return date.today()


def ensure_default_plans():
    row = _run_query("SELECT COUNT(*) AS n FROM plans", (), "one")
    if row["n"] == 0:
        for code, name, daily, calls, monthly, yearly, order in DEFAULT_PLANS:
            _run_query(
                "INSERT IGNORE INTO plans (code, name, daily_limit, max_calls_per_day, "
                "price_monthly, price_yearly, sort_order) VALUES (%s, %s, %s, %s, %s, %s, %s)",
                (code, name, daily, calls, monthly, yearly, order),
            )


def list_plans(only_active=False):
    ensure_default_plans()
    sql = "SELECT id, code, name, daily_limit, max_calls_per_day, price_monthly, price_yearly, " \
          "is_active, sort_order FROM plans"
    if only_active:
        sql += " WHERE is_active = 1"
    sql += " ORDER BY sort_order, id"
    rows = _run_query(sql, (), "all")
    for r in rows:
        r["is_active"] = bool(r["is_active"])
    return rows


def get_plan(plan_id):
    ensure_default_plans()
    r = _run_query(
        "SELECT id, code, name, daily_limit, max_calls_per_day, price_monthly, price_yearly, is_active "
        "FROM plans WHERE id = %s", (plan_id,), "one")
    return r


def update_plan(plan_id, name, daily_limit, max_calls_per_day, price_monthly, price_yearly, is_active):
    _run_query(
        "UPDATE plans SET name = %s, daily_limit = %s, max_calls_per_day = %s, "
        "price_monthly = %s, price_yearly = %s, is_active = %s WHERE id = %s",
        (name, daily_limit, max_calls_per_day, price_monthly, price_yearly, 1 if is_active else 0, plan_id),
    )


def _as_date(value):
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.date()
    return value


def get_subscription(user_id):
    """None when the client has no plan, else a dict ready for the website."""
    r = _run_query(
        "SELECT s.plan_id, s.billing, s.started_on, s.expires_on, "
        "p.name AS plan_name, p.daily_limit, p.max_calls_per_day "
        "FROM subscriptions s LEFT JOIN plans p ON p.id = s.plan_id WHERE s.user_id = %s",
        (user_id,), "one")
    if not r:
        return None
    expires = _as_date(r["expires_on"])
    days_left = (expires - _today()).days if expires else None
    return {
        "plan_id": r["plan_id"],
        "plan_name": r["plan_name"] or "Custom",
        "billing": r["billing"],
        "started_on": _as_date(r["started_on"]).strftime("%Y-%m-%d"),
        "expires_on": expires.strftime("%Y-%m-%d") if expires else None,
        "days_left": days_left,
        "expired": days_left is not None and days_left < 0,
    }


def assign_plan(user_id, plan_id, billing="monthly", expires_on=None):
    """Gives the plan to the client: copies the limits and sets the expiry date.
    expires_on: 'YYYY-MM-DD' or None (= today + 30 / 365 days)."""
    plan = get_plan(plan_id)
    if not plan:
        raise ValueError("Plan not found.")
    if billing not in BILLING_DAYS:
        raise ValueError("Billing must be monthly or yearly.")
    if expires_on:
        try:
            end = datetime.strptime(expires_on, "%Y-%m-%d").date()
        except ValueError:
            raise ValueError("Expiry date must be YYYY-MM-DD.")
        if end < _today():
            raise ValueError("Expiry date cannot be in the past.")
    else:
        end = _today() + timedelta(days=BILLING_DAYS[billing])
    _run_query(
        "INSERT INTO subscriptions (user_id, plan_id, billing, started_on, expires_on) "
        "VALUES (%s, %s, %s, %s, %s) "
        "ON DUPLICATE KEY UPDATE plan_id = VALUES(plan_id), billing = VALUES(billing), "
        "started_on = VALUES(started_on), expires_on = VALUES(expires_on)",
        (user_id, plan_id, billing, _today(), end),
    )
    storage.save_settings(user_id, {
        "daily_limit": plan["daily_limit"], "max_calls_per_day": plan["max_calls_per_day"],
    })
    return get_subscription(user_id)


def remove_plan(user_id):
    """Takes the plan away (no expiry any more). The limits stay as they are."""
    _run_query("DELETE FROM subscriptions WHERE user_id = %s", (user_id,))


def check_active(user_id):
    """Raises PlanExpired when the client's plan date has passed."""
    sub = get_subscription(user_id)
    if sub and sub["expired"]:
        raise PlanExpired(
            f"Your {sub['plan_name']} plan expired on {sub['expires_on']}. "
            "Please contact support to renew it."
        )


def start_trial(user_id):
    """New sign-ups get the Starter plan free for TRIAL_DAYS days (env, default 7; 0 = off)."""
    import os
    try:
        days = int(os.environ.get("TRIAL_DAYS", "7"))
    except ValueError:
        days = 7
    if days <= 0:
        return None
    plans = [p for p in list_plans(only_active=True) if p["code"] == "starter"]
    if not plans:
        return None
    end = (_today() + timedelta(days=days)).strftime("%Y-%m-%d")
    return assign_plan(user_id, plans[0]["id"], "monthly", end)

