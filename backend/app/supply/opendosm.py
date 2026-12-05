"""Official workforce figures from OpenDOSM (data.gov.my open API, no key needed).

- lfs_qtr_state: employed labour force per state, quarterly (thousands of persons).
- lfs_qtr: the same for Malaysia.
- lfs_district: employed labour force per district, annual.
- formal_wages_msic: formal-sector employees by industry, monthly, national ("info_comm" is the only ICT series).

None of these break the workforce down by tech niche or ICT per state; they give context and a denominator for the
GitHub developer counts, not a niche-level supply.
"""

import httpx

API = "https://api.data.gov.my/data-catalogue/"
QUARTERS = 12  # same span as the sample timeline
STATE_NAMES = {
    "Pulau Pinang": "Penang",
    "W.P. Kuala Lumpur": "Kuala Lumpur",
    "W.P. Labuan": "Labuan",
    "W.P. Putrajaya": "Putrajaya",
}


class OpenDOSMError(Exception):
    pass


async def _catalogue(client: httpx.AsyncClient, dataset: str, **params) -> list[dict]:
    try:
        response = await client.get(API, params={"id": dataset, "limit": 10000, **params})
    except httpx.HTTPError as error:
        raise OpenDOSMError(f"OpenDOSM {dataset}: {error}") from error
    body = response.json() if response.headers.get("content-type", "").startswith("application/json") else None
    if response.status_code != 200 or not isinstance(body, list):
        raise OpenDOSMError(f"OpenDOSM {dataset} returned {response.status_code}")
    return body


def _persons(thousands: float | None) -> int:
    return round((thousands or 0) * 1000)


def _quarter_label(date: str) -> str:
    year, month = int(date[:4]), int(date[5:7])
    return f"{year} Q{(month - 1) // 3 + 1}"


async def fetch_workforce(client: httpx.AsyncClient) -> dict:
    states_rows = await _catalogue(client, "lfs_qtr_state")
    national_rows = await _catalogue(client, "lfs_qtr")
    district_rows = await _catalogue(client, "lfs_district")
    industry_rows = await _catalogue(client, "formal_wages_msic")

    dates = sorted({row["date"] for row in states_rows})[-QUARTERS:]
    states: dict[str, list[int | None]] = {}
    for row in states_rows:
        if row["date"] not in dates:
            continue
        name = STATE_NAMES.get(row["state"], row["state"])
        states.setdefault(name, [None] * len(dates))[dates.index(row["date"])] = _persons(row.get("lf_employed"))
    by_date = {row["date"]: row for row in national_rows}
    national = [_persons(by_date[d].get("lf_employed")) if d in by_date else None for d in dates]

    district_year = max((row["date"] for row in district_rows), default=None)
    districts = [
        {
            "state": STATE_NAMES.get(row["state"], row["state"]),
            "district": row["district"],
            "employed": _persons(row.get("lf_employed")),
        }
        for row in district_rows
        if row["date"] == district_year
    ]

    latest = max((row["date"] for row in industry_rows), default=None)
    latest_rows = {(row["sector"], row["industry"]): row for row in industry_rows if row["date"] == latest}
    info_comm = latest_rows.get(("services", "info_comm"), {}).get("employees")
    formal = latest_rows.get(("overall", "overall"), {}).get("employees")

    return {
        "quarters": [_quarter_label(d) for d in dates],
        "states": states,
        "national": national,
        "district_year": int(district_year[:4]) if district_year else None,
        "districts": districts,
        "ict": {"month": latest[:7] if latest else None, "info_comm_employees": info_comm, "formal_employees": formal},
        "sources": ["lfs_qtr_state", "lfs_qtr", "lfs_district", "formal_wages_msic"],
    }
