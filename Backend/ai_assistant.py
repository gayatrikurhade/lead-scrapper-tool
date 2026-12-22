"""
AI Assistant - answers questions only about the leads in this tool's own database.

Rule-based: no external AI API, no API key and no limits.
All replies are in English.
"""

import re

from database import get_all_leads
from lead_insights import smart_answer
from lead_intelligence import apply_score, score_lead


def _is_found(value):
    return value not in (None, "", "N/A", "Not Found", "Not Available")


def _lead_priority(lead):
    """Same score-based priority as the Leads page."""
    return score_lead(lead)["priority"]


STATUS_OPTIONS = ["New", "Contacted", "Interested", "Not Interested", "Closed"]
PRIORITY_OPTIONS = ["High", "Medium", "Low"]


def get_leads_summary(user_id):
    leads = get_all_leads(user_id)
    total = len(leads)

    if total == 0:
        return {"total_leads": 0}

    priority_counts = {"High": 0, "Medium": 0, "Low": 0}
    status_counts = {}
    emails_found = 0
    phones_found = 0
    linkedin_found = 0

    for lead in leads:
        priority_counts[_lead_priority(lead)] += 1

        status = lead.get("status") or "New"
        status_counts[status] = status_counts.get(status, 0) + 1

        if _is_found(lead.get("email")):
            emails_found += 1
        if _is_found(lead.get("phone")):
            phones_found += 1
        if _is_found(lead.get("linkedin_followers")):
            linkedin_found += 1

    return {
        "total_leads": total,
        "priority_counts": priority_counts,
        "status_counts": status_counts,
        "emails_found": emails_found,
        "phones_found": phones_found,
        "linkedin_found": linkedin_found,
    }


def search_leads(user_id, keyword=None, priority=None, status=None, limit=20):
    leads = get_all_leads(user_id)
    results = []

    for lead in leads:
        if keyword:
            company = (lead.get("company") or "").lower()
            if keyword.lower() not in company:
                continue

        lead_priority = _lead_priority(lead)
        if priority and lead_priority.lower() != priority.lower():
            continue

        lead_status = lead.get("status") or "New"
        if status and lead_status.lower() != status.lower():
            continue

        results.append({
            "company": lead.get("company"),
            "phone": lead.get("phone"),
            "email": lead.get("email"),
            "rating": lead.get("rating"),
            "reviews": lead.get("reviews"),
            "priority": lead_priority,
            "score": score_lead(lead)["score"],
            "status": lead_status,
        })

        if len(results) >= limit:
            break

    return results

GREETING_WORDS = ["hi", "hello", "hey", "namaste", "hii", "hiii"]

HELP_WORDS = ["help", "what can you do", "kay karu shakto", "options"]

TOTAL_WORDS = [
    "how many leads", "total leads", "total lead", "किती लीड्स",
    "किती लीड", "leads total", "number of leads", "kiti lead",
    "kiti leads",
]

COUNT_WORDS = ["how many", "kiti", "count", "number of", "total", "किती"]

UNRELATED_HINTS = [
    "weather", "recipe", "joke", "news", "cricket", "movie", "song",
    "capital of", "president", "who is", "what is the", "translate",
    "poem", "story", "math", "calculate", "code", "python", "write a",
]

EXAMPLES = (
    "  • \"How many total leads are there?\"\n"
    "  • \"How many high priority leads are there?\"\n"
    "  • \"Show contacted leads\"\n"
    "  • Type any company name to search for it\n"
    "  • \"Show high-priority real estate companies in Pune with email and phone\"\n"
    "  • \"Which leads are missing email?\"  /  \"Industry wise leads\"\n"
    "  • \"Summarize Prima Solar\""
)

NO_LEADS = "There are no leads in your database yet."


def _has_word(word, text):
    return re.search(rf"\b{re.escape(word)}\b", text) is not None


def _find_status_in_text(text):
    # "Not Interested" must be checked before "Interested"
    if _has_word("not interested", text):
        return "Not Interested"
    if _has_word("interested", text):
        return "Interested"
    if re.search(r"\bcontacted\b", text):
        return "Contacted"
    if re.search(r"\bclosed?\b", text):
        return "Closed"
    if _has_word("new", text):
        return "New"
    return None


def _find_priority_in_text(text):
    for priority in PRIORITY_OPTIONS:
        if _has_word(priority.lower(), text):
            return priority
    return None


def _format_summary_reply(summary):
    if summary.get("total_leads", 0) == 0:
        return NO_LEADS + " Scrape some leads from the Search page first."

    priority_counts = summary["priority_counts"]
    status_lines = "\n".join(
        f"  • {status}: {count}"
        for status, count in summary["status_counts"].items()
    )

    return (
        f"There are currently **{summary['total_leads']} leads** saved in your tool.\n\n"
        f"**By priority:**\n"
        f"  • High: {priority_counts['High']}\n"
        f"  • Medium: {priority_counts['Medium']}\n"
        f"  • Low: {priority_counts['Low']}\n\n"
        f"**By pipeline status:**\n{status_lines}\n\n"
        f"**Contact info found:**\n"
        f"  • Email: {summary['emails_found']}\n"
        f"  • Phone: {summary['phones_found']}\n"
        f"  • LinkedIn: {summary['linkedin_found']}"
    )


def _format_leads_list(leads, heading):
    if not leads:
        return f"No results for: {heading}."

    lines = [heading + ":\n"]
    for lead in leads:
        lines.append(
            f"  • {lead['company']} — Score: {lead['score']}, Priority: {lead['priority']}, "
            f"Status: {lead['status']}, "
            f"Phone: {lead['phone'] or 'N/A'}, "
            f"Email: {lead['email'] or 'N/A'}"
        )
    return "\n".join(lines)


def answer_question(user_message, user_id):
    """Takes the typed question and returns an English answer based only
    on this tool's own leads table."""

    text = (user_message or "").strip().lower()

    if not text:
        return "Please type a question about your leads."

    # 1) Greeting (whole message only, so "high priority" is not a greeting)
    if text.strip(" !.?,") in GREETING_WORDS:
        return (
            "Hello! I am the AI Assistant of your Lead Scrapper Tool. "
            "I can answer questions about the leads in your database, for example:\n"
            + EXAMPLES
        )

    # 2) Help
    if any(_has_word(word, text) for word in HELP_WORDS):
        return "I can answer these kinds of questions:\n" + EXAMPLES

    # 2b) Smart questions: location / industry / contact filters, summaries, analysis
    try:
        smart = smart_answer(text, [apply_score(dict(l)) for l in get_all_leads(user_id)])
    except Exception:
        smart = None
    if smart:
        return smart

    priority = _find_priority_in_text(text)
    status = _find_status_in_text(text)
    wants_count = any(word in text for word in COUNT_WORDS)
    wants_list = any(word in text for word in ["show", "dakhva", "list", "dakhav", "name"])

    # 3) Email / phone / LinkedIn counts
    if wants_count and not priority and not status:
        for words, key, label in (
            (["email"], "emails_found", "an email"),
            (["phone", "number ahe"], "phones_found", "a phone number"),
            (["linkedin"], "linkedin_found", "LinkedIn details"),
        ):
            if any(word in text for word in words):
                summary = get_leads_summary(user_id)
                if summary.get("total_leads", 0) == 0:
                    return NO_LEADS
                return (
                    f"Leads with {label}: **{summary[key]}** "
                    f"(out of {summary['total_leads']})."
                )

    # 4) Total leads / summary
    asks_total = any(phrase in text for phrase in TOTAL_WORDS) or (
        "how many" in text and "lead" in text
    )
    if (asks_total and not priority and not status) or any(
        phrase in text for phrase in ["summary", "overview", "sagla sang"]
    ):
        return _format_summary_reply(get_leads_summary(user_id))

    # 5) Priority and/or status
    if priority or status:
        parts = []
        if priority:
            parts.append(f"{priority} priority")
        if status:
            parts.append(f"'{status}' status")
        label = " and ".join(parts) + " leads"

        if wants_count and not wants_list:
            count = len(search_leads(user_id, priority=priority, status=status, limit=10**9))
            return f"{label}: **{count}**"

        results = search_leads(user_id, priority=priority, status=status, limit=20)
        return _format_leads_list(results, label)

    # 6) Company-name search (remove filler words first)
    cleaned = text
    for filler in [
        "sapadli ka", "sapadla ka", "is there", "find", "search",
        "company", "leads", "lead", "dakhva", "show me", "show",
        "ahe ka", "the",
    ]:
        cleaned = re.sub(rf"\b{filler}\b", "", cleaned)
    cleaned = " ".join(cleaned.replace("?", "").split())

    if len(cleaned) >= 2:
        results = search_leads(user_id, keyword=cleaned, limit=10)
        if results:
            return _format_leads_list(results, f"Leads matching \"{cleaned}\"")

    # 7) Unrelated question
    if any(_has_word(hint, text) for hint in UNRELATED_HINTS):
        return (
            "Sorry, I can only answer questions about the leads saved in this tool. "
            "Try asking:\n" + EXAMPLES
        )

    # 8) Nothing matched
    return "Sorry, I did not understand that question. Try asking:\n" + EXAMPLES


def start_chat_session():
    """No real AI session needed anymore (no external API). This
    just returns an empty list that app.py can keep in
    st.session_state, so the existing code in app.py keeps
    working without any edits."""
    return []


def send_message(chat_session, user_message, user_id):
    """Same signature as before. `chat_session` is ignored (kept
    only so app.py doesn't need to change) — every answer is
    computed fresh from the real data in your `leads` table."""
    return answer_question(user_message, user_id)