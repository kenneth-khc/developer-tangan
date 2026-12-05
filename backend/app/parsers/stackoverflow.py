"""Stack Overflow parser, using the official Stack Exchange API.

Top tags with answer scores are strong evidence: other developers upvoted the
person's answers in that technology. Without a key the API allows 300
requests/day per IP; set STACKEXCHANGE_KEY (free, register an app) for 10,000.
"""

import math
import os
import re
from urllib.parse import quote_plus

import httpx

from app.models import SourceProfile
from app.parsers import ParserError, add_evidence, get_json
from app.skills import canonical

API = "https://api.stackexchange.com/2.3"
PROFILE_URL = re.compile(r"stackoverflow\.com/users/(\d+)")


def user_id_from(value: str) -> str:
    value = value.strip()
    if m := PROFILE_URL.search(value):
        return m.group(1)
    if value.isdigit():
        return value
    raise ParserError(
        "Give your Stack Overflow profile link (stackoverflow.com/users/<number>/<name>) or the number in it; "
        "display names aren't unique, so they can't be looked up", 400)


def tag_weight(answer_score: int) -> float:
    """0.3 base, rising with upvotes: score 10 → 0.56, 100 → 0.8, 1000+ → 1.0."""
    return min(1.0, 0.3 + 0.25 * math.log10(max(answer_score, 0) + 1))


class StackOverflowParser:
    def __init__(self, client: httpx.AsyncClient):
        self.client = client

    async def parse(self, value: str) -> SourceProfile:
        uid = user_id_from(value)
        params = {"site": "stackoverflow"}
        if key := os.getenv("STACKEXCHANGE_KEY"):
            params["key"] = key
        user = await get_json(self.client, f"{API}/users/{uid}", "Stack Overflow", params=params)
        if not user.get("items"):
            raise ParserError(f"Stack Overflow user {uid} not found", 404)
        u = user["items"][0]
        tags = await get_json(self.client, f"{API}/users/{uid}/top-tags", "Stack Overflow",
                              params={**params, "pagesize": 30})

        out = SourceProfile(source="stackoverflow", identifier=u.get("display_name") or uid)
        best: dict[str, tuple[float, str, str, str]] = {}  # skill -> (weight, kind, detail, search URL)
        for t in tags.get("items", []):
            name = t.get("tag_name", "")
            skill = canonical(name.replace("-", " "))
            if not skill:
                continue
            answers, score = t.get("answer_count", 0), t.get("answer_score", 0)
            posts = "answer" if answers else "question"
            search = f"https://stackoverflow.com/search?q=user:{uid}+[{quote_plus(name)}]+is:{posts}"
            if answers:
                kind = "answers" if score >= 5 else "mention"
                detail = f"{answers} Stack Overflow answers tagged {name} (total score {score})"
                weight = tag_weight(score) if kind == "answers" else 0.25
            else:
                kind, weight = "mention", 0.2
                detail = f"asked {t.get('question_count', 0)} Stack Overflow questions tagged {name}"
            if weight > best.get(skill, (0,))[0]:
                best[skill] = (weight, kind, detail, search)
        for skill, (weight, kind, detail, search) in best.items():
            add_evidence(out.skills, skill, "stackoverflow", kind, detail, weight, url=search,
                         location="Stack Overflow " + ("answers" if "answers" in detail else "questions"))

        badges = u.get("badge_counts") or {}
        out.stats = {
            "reputation": u.get("reputation", 0),
            "gold_badges": badges.get("gold", 0),
            "silver_badges": badges.get("silver", 0),
            "bronze_badges": badges.get("bronze", 0),
            "top_tags": ", ".join(t["tag_name"] for t in tags.get("items", [])[:8]),
        }
        out.links["stackoverflow"] = u.get("link") or f"https://stackoverflow.com/users/{uid}"
        if not tags.get("items"):
            out.warnings.append("Stack Overflow profile has no answers or questions yet")
        return out
