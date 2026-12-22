"""Search page endpoints: location lists, start / watch / stop a search.

Every endpoint needs a logged-in user.
"""

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

import geo_service
import search_service
import storage
try:
    from backend.security import get_current_user
except ImportError:  # files kept in one flat folder
    from security import get_current_user
from lead_logic import result_breakdown_options

router = APIRouter(prefix="/api/search", dependencies=[Depends(get_current_user)])

# location lists
@router.get("/countries")
def countries():
    names = geo_service.get_country_names()
    return {"countries": names, "default": "India" if "India" in names else None}

@router.get("/states")
def states(country: str = Query(..., min_length=1)):
    return {"states": geo_service.get_states_for_country(country)}

@router.get("/cities")
def cities(country: str = Query(..., min_length=1), state_code: str = Query(..., min_length=1)):
    return {"cities": geo_service.get_city_names_for_state(country, state_code)}

# the search
@router.get("/options")
def options(user: dict = Depends(get_current_user)):
    """Today's limits + the 'Number of Results' choices (50/100/150/200, capped)."""
    usage = storage.usage_summary(user["id"])
    return {**usage, "result_options": result_breakdown_options(usage["remaining_today"])}

class StartSearch(BaseModel):
    keyword: str = Field(min_length=1, max_length=200)
    country: str = Field(min_length=1, max_length=100)
    state: Optional[str] = None
    city: Optional[str] = None
    area: Optional[str] = None
    count: int = Field(ge=1, le=1000)
    # How many pages of each company website the crawler may read (dropdown on the Search page)
    max_pages: int = Field(default=5, ge=1, le=10)

@router.post("/start")
def start(data: StartSearch, user: dict = Depends(get_current_user)):
    location = search_service.build_location(data.country, data.state, data.city, data.area)
    try:
        job = search_service.start_search(user["id"], data.keyword, location, data.count, data.max_pages)
    except search_service.SearchBusy as e:
        raise HTTPException(status_code=409, detail=str(e))
    except search_service.SearchRejected as e:
        raise HTTPException(status_code=400, detail=str(e))
    return job.snapshot()

@router.get("/status")
def status(since: int = Query(0, ge=0), user: dict = Depends(get_current_user)):
    """The latest search. Ask with ?since=<next_since from the last answer> to get only new log lines."""
    job = search_service.get_job(user["id"])
    return {"job": job.snapshot(since) if job else None}

@router.post("/stop")
def stop(user: dict = Depends(get_current_user)):
    return {"stopping": search_service.request_stop(user["id"])}
