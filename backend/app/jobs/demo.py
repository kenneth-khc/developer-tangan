"""Demo job postings (DATA_SOURCE=demo, or `source=demo` on a request): the seeded postings from
seed/static.json, for presenting without spending SerpAPI quota. They are labelled as sample data in the
analysis warnings; nothing is invented per request."""

from typing import Any

from app.db import Database

DEMO_WARNING = "Job postings are sample data (demo mode), not live listings."


def demo_postings(db: Database, niche: str) -> list[dict[str, Any]]:
    """The seeded postings for this niche, or all of them when the niche has none. Shaped like serpapi.normalize
    output, so ranking and tiering treat them like live postings."""
    jobs = db.get_static("demo_jobs") or []
    pool = [j for j in jobs if j.get("niche") == niche] or jobs
    return [
        {
            "title": j["title"],
            "company": j["company"],
            "location": j.get("location", "Malaysia"),
            "salary": j.get("salary", ""),
            "description": j.get("description", ""),
            "url": "",
            "highlights": [],
            "schedule": "",
            "posted": "",
            "via": "Sample data",
            "remote": "remote" in j.get("location", "").lower(),
        }
        for j in pool
    ]
