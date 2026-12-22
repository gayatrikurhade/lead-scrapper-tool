from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from auth import decode_access_token, get_live_user
from config import ConfigError

_bearer = HTTPBearer(auto_error=False)

def get_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(_bearer),
):
    """Returns {id, username, email, role} from the Authorization: Bearer <token> header.

    The token only proves WHO the person is. Their role and on/off switch are read from
    the database on every request, so deactivating a client or changing a role works
    immediately."""
    try:
        user = (
            decode_access_token(credentials.credentials) if credentials else None
        )
    except ConfigError as e:
        raise HTTPException(status_code=500, detail=str(e))

    if not user:
        raise HTTPException(
            status_code=401,
            detail="Not logged in, or the session has expired.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    live = get_live_user(user["id"])
    if not live:
        raise HTTPException(
            status_code=401,
            detail="Not logged in, or the session has expired.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    if not live.get("is_active", 1):
        raise HTTPException(
            status_code=403,
            detail="This account has been deactivated. Please contact support.",
        )
    return {
        "id": live["id"],
        "username": live["username"],
        "email": live["email"],
        "role": live["role"],
    }

def require_admin(user: dict = Depends(get_current_user)):
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Admin privileges are required.")
    return user
