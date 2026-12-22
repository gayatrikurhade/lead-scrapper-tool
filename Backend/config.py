"""Settings and secrets for the whole project - works WITHOUT Streamlit.

Values are read from environment variables first, then from
`.config/secrets.toml` , so you do not
have to move or re-type anything.

    [mysql]            host, port, user, password, database
    [auth]             jwt_secret
    MY_API_KEY         Google Maps Places API key
    CSC_API_KEY        countrystatecity.in API key

Environment variable overrides (optional):
    MYSQL_HOST, MYSQL_PORT, MYSQL_USER, MYSQL_PASSWORD, MYSQL_DATABASE,
    JWT_SECRET, MY_API_KEY, CSC_API_KEY
"""

import os
from pathlib import Path

try:  
    import tomllib
except ModuleNotFoundError:  
    try:
        import tomli as tomllib
    except ModuleNotFoundError:
        tomllib = None

PROJECT_ROOT = Path(__file__).resolve().parent
SECRETS_FILE = PROJECT_ROOT / ".config" / "secrets.toml"

_cache = {"mtime": None, "data": {}}

class ConfigError(Exception):
    """A required setting is missing. The message says what to add and where."""


def _load_secrets():
    """Read secrets.toml (re-read automatically when the file changes)."""
    if not SECRETS_FILE.exists():
        return {}
    mtime = SECRETS_FILE.stat().st_mtime
    if _cache["mtime"] != mtime:
        if tomllib is None:
            raise ConfigError(
                "Cannot read .streamlit/secrets.toml on this Python version. "
                "Run:  python -m pip install tomli"
            )
        with open(SECRETS_FILE, "rb") as f:
            _cache["data"] = tomllib.load(f)
        _cache["mtime"] = mtime
    return _cache["data"]


def get_secret(*path, default=None):
    """get_secret("mysql", "host")  or  get_secret("MY_API_KEY")."""
    node = _load_secrets()
    for key in path:
        if not isinstance(node, dict) or key not in node:
            return default
        node = node[key]
    return node


def mysql_config():
    """Returns dict(host, port, user, password, database)."""
    section = get_secret("mysql", default={}) or {}

    def pick(env_name, key, default=None):
        value = os.environ.get(env_name)
        if value not in (None, ""):
            return value
        return section.get(key, default)

    cfg = {
        "host": pick("MYSQL_HOST", "host"),
        "port": pick("MYSQL_PORT", "port", 3306),
        "user": pick("MYSQL_USER", "user"),
        "password": pick("MYSQL_PASSWORD", "password"),
        "database": pick("MYSQL_DATABASE", "database"),
    }
    missing = [k for k, v in cfg.items() if v in (None, "")]
    if missing:
        raise ConfigError(f"Missing MySQL setting(s): {', '.join(missing)}")
    cfg["port"] = int(cfg["port"])
    return cfg


def jwt_secret():
    secret = os.environ.get("JWT_SECRET") or get_secret("auth", "jwt_secret")
    if not secret:
        raise ConfigError(
            "Login secret missing. Add to .config/secrets.toml:\n\n"
            '[auth]\njwt_secret = "a-long-random-string"'
        )
    return str(secret)


def google_maps_api_key():
    return os.environ.get("MY_API_KEY") or get_secret("MY_API_KEY")


def csc_api_key():
    return os.environ.get("CSC_API_KEY") or get_secret("CSC_API_KEY")
