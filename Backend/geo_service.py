"""Country / State / City lists for the Search page (no Streamlit needed).

Countries come from `pycountry`. India's states come from `pycountry` too; every
other country's states and all cities come from the countrystatecity.in API
(CSC_API_KEY in .streamlit/secrets.toml). Results are remembered for 24 hours.
"""

import threading
import time

import pycountry
import requests

from config import csc_api_key

CSC_API_BASE = "https://api.countrystatecity.in/v1"
_KEEP_SECONDS = 24 * 60 * 60

_cache = {}
_lock = threading.Lock()

def _remember(key, loader):
    """Cache loader()'s result for 24h. If loader raises, nothing is cached."""
    now = time.monotonic()
    with _lock:
        hit = _cache.get(key)
        if hit and now - hit[0] < _KEEP_SECONDS:
            return hit[1]
    value = loader()
    with _lock:
        _cache[key] = (time.monotonic(), value)
    return value

def _csc_fetch(endpoint):
    api_key = csc_api_key()
    if not api_key:
        raise RuntimeError("CSC_API_KEY is not set in .streamlit/secrets.toml")
    response = requests.get(
        f"{CSC_API_BASE}{endpoint}",
        headers={"X-CSCAPI-KEY": api_key},
        timeout=15,
    )
    response.raise_for_status()
    return response.json()

def csc_get(endpoint):
    """List from the CSC API, or [] if the API is down (a failure is never cached)."""
    try:
        data = _remember(("csc", endpoint), lambda: _csc_fetch(endpoint))
        return data if isinstance(data, list) else []
    except Exception as e:
        print(f"[CSC API] {endpoint}: {e}")
        return []

def get_country_names():
    return _remember(
        ("countries",), lambda: sorted(country.name for country in pycountry.countries)
    )

def get_country_code(country_name):
    
    try:
        match = pycountry.countries.get(name=country_name)
        if match:
            return match.alpha_2
    except Exception:
        pass
    for country in csc_get("/countries"):
        if country.get("name") == country_name:
            return country.get("iso2")
    return None

def get_states_for_country(country_name):
    """[{'name': 'Maharashtra', 'iso2': 'MH'}, ...] sorted by name."""
    if country_name == "India":
        def india():
            states = []
            for subdivision in pycountry.subdivisions:
                if subdivision.code.startswith("IN-"):
                    states.append({"name": subdivision.name, "iso2": subdivision.code.split("-")[-1]})
            return sorted(states, key=lambda s: s["name"].lower())

        return _remember(("india-states",), india)

    code = get_country_code(country_name)
    if not code:
        return []
    states = csc_get(f"/countries/{code}/states")
    return sorted(
        [{"name": s.get("name"), "iso2": s.get("iso2")} for s in states if s.get("name")],
        key=lambda s: s["name"].lower(),
    )

def get_city_names_for_state(country_name, state_code):
    country_code = get_country_code(country_name)
    if not country_code or not state_code:
        return []
    cities = csc_get(f"/countries/{country_code}/states/{state_code}/cities")
    return sorted((c.get("name") for c in cities if c.get("name")), key=lambda x: x.lower())
