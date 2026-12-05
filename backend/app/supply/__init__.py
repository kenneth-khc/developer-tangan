"""Talent supply behind the Explore map: GitHub developer profiles per state and niche (supply/github.py) with
official OpenDOSM workforce figures as context (supply/opendosm.py). One snapshot, refreshed in the background at
most every SUPPLY_REFRESH_DAYS (GitHub search is paced at 10-30 queries/min, so a refresh takes minutes)."""

import copy
import logging
import time

import httpx

from app.config import Settings
from app.db import Database
from app.supply.github import count_developers
from app.supply.opendosm import OpenDOSMError, fetch_workforce

log = logging.getLogger(__name__)
RETRY_INCOMPLETE_SECONDS = 3600  # a refresh that stopped early (rate limit, network) is retried after an hour


def is_stale(snapshot: dict | None, settings: Settings) -> bool:
    if not snapshot or not snapshot.get("refreshed_at"):
        return True
    age = time.time() - snapshot["refreshed_at"]
    complete = bool(snapshot.get("github") and snapshot["github"].get("complete") and snapshot.get("workforce"))
    return age > settings.supply_refresh_days * 86400 or (not complete and age > RETRY_INCOMPLETE_SECONDS)


async def refresh_supply(client: httpx.AsyncClient, db: Database, settings: Settings, states: list[str]) -> dict:
    previous = db.get_supply() or {}
    warnings: list[str] = []
    try:
        workforce = await fetch_workforce(client)
    except OpenDOSMError as error:
        log.warning("OpenDOSM refresh failed: %s", error)
        warnings.append(f"Official workforce figures couldn't be updated ({error}).")
        workforce = previous.get("workforce")

    snapshot = {
        "refreshed_at": previous.get("refreshed_at"),
        "github": previous.get("github"),
        "workforce": workforce,
        "warnings": warnings,
        "progress": None,
    }
    db.set_supply(snapshot)  # the workforce shows straight away; GitHub takes minutes
    had_complete = bool(previous.get("github") and previous["github"].get("complete"))

    def on_progress(result: dict, done: int, total: int) -> None:
        snapshot["progress"] = {"done": done, "total": total}
        if not had_complete:  # first run: show states as they arrive instead of nothing
            snapshot["github"] = copy.deepcopy(result)
        db.set_supply(snapshot)

    github = await count_developers(client, settings, states, on_progress)
    if github["complete"] or not had_complete:
        snapshot["github"] = github
    if github["error"]:
        warnings.append(
            f"GitHub developer counts stopped early ({github['error']})"
            + ("; the previous complete counts are shown." if had_complete and not github["complete"] else ".")
        )
    if not settings.github_token:
        warnings.append("No GITHUB_TOKEN: GitHub search is limited to 10 queries a minute, so refreshes are slow.")
    snapshot.update(refreshed_at=time.time(), progress=None)
    db.set_supply(snapshot)
    log.info(
        "Supply refresh: %d GitHub searches, complete=%s, warnings=%s", github["queries"], github["complete"], warnings
    )
    return snapshot
