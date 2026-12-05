import time

import httpx
from fastapi.testclient import TestClient

from app.main import app
from app.supply import is_stale, refresh_supply
from app.supply.github import (
    SEARCH_URL,
    STATE_TERMS,
    Term,
    count_developers,
    location_queries,
    plan,
)
from app.supply.opendosm import API as DOSM_API
from app.supply.opendosm import fetch_workforce


async def no_sleep(_seconds: float) -> None:
    return None


def test_location_queries_exclude_earlier_terms():
    terms = [Term("Selangor"), Term("Petaling Jaya"), Term("Shah Alam")]
    assert location_queries(terms) == [
        "location:Selangor",
        'location:"Petaling Jaya" -location:Selangor',
        'location:"Shah Alam" -location:Selangor -location:"Petaling Jaya"',
    ]


def test_queries_never_repeat_a_positive_location():
    # GitHub ORs repeated location: qualifiers, so `location:X location:Malaysia` would count all of Malaysia.
    for _, _, query in plan(list(STATE_TERMS)):
        assert sum(part.startswith("location:") for part in query.split()) == 1, query


def test_plan_has_total_and_measurable_niches_per_term():
    searches = plan(["Perak"])  # Perak, Ipoh
    assert len(searches) == 2 * 6  # total + 5 measurable niches, per term
    assert searches[0] == ("Perak", None, "type:user location:Perak")
    assert ("Perak", "Web development") in {(s, n) for s, n, _ in searches}
    assert all(n != "Cybersecurity" for _, n, _ in searches)
    ai = next(q for _, n, q in searches if n == "AI / Machine learning" and "Ipoh" in q)
    assert ai == 'type:user location:Ipoh -location:Perak language:"Jupyter Notebook" language:R'


def github_counts(request: httpx.Request) -> httpx.Response:
    query = request.url.params["q"]
    count = 100 if "location:Perak" in query.split() else 7  # the Ipoh term excludes Perak, so it's a separate 7
    if "language:" in query:
        count //= 10
    return httpx.Response(200, json={"total_count": count}, headers={"x-ratelimit-remaining": "25"})


async def test_count_developers_sums_terms_and_marks_cyber_unmeasured(respx_mock, settings):
    respx_mock.get(SEARCH_URL).mock(side_effect=github_counts)
    async with httpx.AsyncClient() as client:
        result = await count_developers(client, settings, ["Perak"], sleep=no_sleep)
    perak = result["states"]["Perak"]
    assert result["complete"] and result["error"] is None
    assert perak["total"] == 107  # Perak 100 + Ipoh (excluding Perak) 7
    assert perak["niches"]["Web development"] == 10  # 100 // 10 + 7 // 10
    assert perak["niches"]["Cybersecurity"] is None
    assert result["malaysia"] == 7 and result["queries"] == 13


async def test_count_developers_waits_out_rate_limits(respx_mock, settings):
    responses = iter(
        [httpx.Response(403, headers={"retry-after": "2", "x-ratelimit-remaining": "0"})]
        + [httpx.Response(200, json={"total_count": 1}, headers={"x-ratelimit-remaining": "9"})] * 20
    )
    respx_mock.get(SEARCH_URL).mock(side_effect=lambda request: next(responses))
    waits: list[float] = []

    async def record(seconds: float) -> None:
        waits.append(seconds)

    async with httpx.AsyncClient() as client:
        result = await count_developers(client, settings, ["Perlis"], sleep=record)
    assert result["complete"] and waits == [2.0]


async def test_count_developers_retries_network_errors(respx_mock, settings):
    responses = iter(
        [httpx.ConnectError("Temporary failure in name resolution")]
        + [httpx.Response(200, json={"total_count": 1}, headers={"x-ratelimit-remaining": "9"})] * 20
    )

    def respond(request):
        item = next(responses)
        if isinstance(item, Exception):
            raise item
        return item

    respx_mock.get(SEARCH_URL).mock(side_effect=respond)
    async with httpx.AsyncClient() as client:
        result = await count_developers(client, settings, ["Perlis"], sleep=no_sleep)
    assert result["complete"] and result["error"] is None


async def test_count_developers_reports_a_failure(respx_mock, settings):
    respx_mock.get(SEARCH_URL).respond(422, json={"message": "Validation Failed"})
    async with httpx.AsyncClient() as client:
        result = await count_developers(client, settings, ["Perlis"], sleep=no_sleep)
    assert not result["complete"] and "422" in result["error"]


def dosm(request: httpx.Request) -> httpx.Response:
    dataset = request.url.params["id"]
    quarters = [f"20{y}-{m:02d}-01" for y in (23, 24, 25, 26) for m in (1, 4, 7, 10)][:-1]  # 2023 Q1..2026 Q3
    if dataset == "lfs_qtr_state":
        rows = [
            {"date": d, "state": s, "lf_employed": 100.0 + i}
            for i, d in enumerate(quarters)
            for s in ("Pulau Pinang", "W.P. Kuala Lumpur")
        ]
    elif dataset == "lfs_qtr":
        rows = [{"date": d, "lf_employed": 16000.5} for d in quarters]
    elif dataset == "lfs_district":
        rows = [
            {"date": "2023-01-01", "state": "Johor", "district": "Muar", "lf_employed": 1.0},
            {"date": "2024-01-01", "state": "Pulau Pinang", "district": "Timur Laut", "lf_employed": 321.4},
        ]
    elif dataset == "formal_wages_msic":
        rows = [
            {"date": "2026-06-01", "sector": "services", "industry": "info_comm", "employees": 250000},
            {"date": "2026-06-01", "sector": "overall", "industry": "overall", "employees": 7196639},
            {"date": "2026-05-01", "sector": "services", "industry": "info_comm", "employees": 1},
        ]
    else:
        return httpx.Response(404, json={"status_code": 404})
    return httpx.Response(200, json=rows)


async def test_fetch_workforce_keeps_last_12_quarters_and_maps_state_names(respx_mock):
    respx_mock.get(DOSM_API).mock(side_effect=dosm)
    async with httpx.AsyncClient() as client:
        workforce = await fetch_workforce(client)
    assert workforce["quarters"][0] == "2023 Q4" and workforce["quarters"][-1] == "2026 Q3"
    assert len(workforce["quarters"]) == 12
    assert workforce["states"]["Penang"][-1] == 114_000  # thousands → persons, latest quarter
    assert set(workforce["states"]) == {"Penang", "Kuala Lumpur"}
    assert workforce["national"][0] == 16_000_500
    assert workforce["district_year"] == 2024
    assert workforce["districts"] == [{"state": "Penang", "district": "Timur Laut", "employed": 321_400}]
    assert workforce["ict"] == {"month": "2026-06", "info_comm_employees": 250000, "formal_employees": 7196639}


async def test_refresh_keeps_previous_complete_counts_when_github_fails(respx_mock, db, settings):
    db.set_supply(
        {
            "refreshed_at": 1,
            "github": {"complete": True, "states": {"Perlis": {"total": 5}}},
            "workforce": None,
            "warnings": [],
        }
    )
    respx_mock.get(DOSM_API).mock(side_effect=dosm)
    respx_mock.get(SEARCH_URL).respond(500)
    async with httpx.AsyncClient() as client:
        snapshot = await refresh_supply(client, db, settings, ["Perlis"])
    assert snapshot["github"]["states"]["Perlis"]["total"] == 5
    assert snapshot["workforce"]["ict"]["info_comm_employees"] == 250000
    assert any("stopped early" in w for w in snapshot["warnings"])
    assert any("GITHUB_TOKEN" in w for w in snapshot["warnings"])
    assert is_stale(db.get_supply(), settings) is False  # incomplete runs are retried after an hour, not at once


def test_supply_api_refreshes_in_background(respx_mock):
    respx_mock.route(host="testserver").pass_through()
    respx_mock.get(DOSM_API).mock(side_effect=dosm)
    respx_mock.get(SEARCH_URL).mock(side_effect=github_counts)
    with TestClient(app) as client:
        first = client.get("/api/supply").json()
        assert first["status"] == "refreshing"
        deadline = time.time() + 10
        while time.time() < deadline:
            body = client.get("/api/supply").json()
            if body["status"] != "refreshing":
                break
            time.sleep(0.05)
        assert body["status"] == "ready"
        assert body["github"]["complete"] and body["github"]["states"]["Perak"]["total"] == 107
        assert body["workforce"]["states"]["Penang"][-1] == 114_000
        assert body["niche_languages"]["Cybersecurity"] is None
        assert client.post("/api/supply/refresh").status_code == 429
