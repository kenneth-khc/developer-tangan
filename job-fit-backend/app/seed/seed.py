"""Load static app data (seed/static.json, the same data as ui-preview/src/data/static.json) into SQLite.

`assessments` were the canned analysis results; they are not served. Their `resources` become the
learning-resource catalog the pipeline picks from, and their `jobs` the demo postings (DATA_SOURCE=demo),
both tagged with each assessment's niche.
"""

import hashlib
import json
from pathlib import Path
from typing import Any

from app.db import Database

STATIC_PATH = Path(__file__).with_name("static.json")
SERVED_KEYS = (
    "platforms",
    "states",
    "niches",
    "types",
    "sample",
    "communities",
    "events",
    "contributions",
    "institutions",
    "rewards",
)


def load_static_file() -> dict[str, Any]:
    return json.loads(STATIC_PATH.read_text(encoding="utf-8"))


def resource_catalog(data: dict[str, Any]) -> list[dict[str, Any]]:
    catalog = []
    for assessment in data.get("assessments", {}).values():
        for resource in assessment.get("resources", []):
            catalog.append({**resource, "niche": assessment["niche"]})
    return catalog


def demo_jobs(data: dict[str, Any]) -> list[dict[str, Any]]:
    jobs = []
    for assessment in data.get("assessments", {}).values():
        for job in assessment.get("jobs", []):
            jobs.append({**job, "niche": assessment["niche"]})
    return jobs


SEED_HASH_KEY = "_seed_hash"  # keys starting with "_" are internal and not served


def seed(db: Database, force: bool = False) -> None:
    """(Re)load static.json whenever its contents change, so edits show up after a restart."""
    raw = STATIC_PATH.read_bytes()
    digest = hashlib.sha256(raw).hexdigest()
    if db.get_static(SEED_HASH_KEY) == digest and not force:
        return
    data = json.loads(raw)
    for key in SERVED_KEYS:
        db.set_static(key, data[key])
    db.set_static("resources", resource_catalog(data))
    db.set_static("demo_jobs", demo_jobs(data))
    db.set_static(SEED_HASH_KEY, digest)
