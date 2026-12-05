"""Codeforces parser, using the official public API (no key needed).

Rating is the main signal for algorithm skill. Accepted solutions also show which
languages the person writes, and which problem topics they've solved.
The API asks for at most one call per two seconds, so calls are sequential.
"""

import asyncio
import re
from collections import Counter

import httpx

from app.models import SourceProfile
from app.parsers import ParserError, add_evidence, get_json, handle_from

API = "https://codeforces.com/api"
PROFILE_URL = re.compile(r"codeforces\.com/profile/([\w.-]+)")
HANDLE = re.compile(r"[\w.-]{3,24}")
MAX_SUBMISSIONS = 2000

# Submission language → skill. Codeforces names look like "GNU C++17", "PyPy 3-64", "Java 21".
LANGUAGES = [
    (re.compile(r"C\+\+|G\+\+|Clang\+\+"), "C++"), (re.compile(r"\bC#|Mono C#|\.NET"), "C#"),
    (re.compile(r"\bGNU C\d*\b|\bC1[17]\b"), "C"), (re.compile(r"Python|PyPy"), "Python"),
    (re.compile(r"Java\b"), "Java"), (re.compile(r"Kotlin"), "Kotlin"), (re.compile(r"Rust"), "Rust"),
    (re.compile(r"\bGo\b"), "Go"), (re.compile(r"JavaScript|Node"), "JavaScript"), (re.compile(r"Ruby"), "Ruby"),
    (re.compile(r"Haskell"), "Haskell"), (re.compile(r"Scala"), "Scala"), (re.compile(r"OCaml"), "OCaml"),
]


def rating_weight(rating: int | None, solved: int) -> float:
    """Codeforces rating bands: <1200 newbie/pupil, 1400 specialist, 1600 expert, 1900 candidate master."""
    if rating is None:
        return min(0.6, 0.2 + solved / 250)
    return 0.4 if rating < 1200 else 0.6 if rating < 1600 else 0.8 if rating < 1900 else 1.0


class CodeforcesParser:
    def __init__(self, client: httpx.AsyncClient):
        self.client = client

    async def _call(self, method: str, params: dict):
        for attempt in range(2):
            data = await get_json(self.client, f"{API}/{method}", "Codeforces", params=params, allow_404=True)
            if data is None:
                raise ParserError("Codeforces user not found", 404)
            if data.get("status") == "OK":
                return data["result"]
            comment = data.get("comment", "")
            if "not found" in comment:
                raise ParserError("Codeforces user not found", 404)
            if "limit exceeded" in comment.lower() and attempt == 0:
                await asyncio.sleep(2.1)
                continue
            raise ParserError(f"Codeforces API error: {comment or 'unknown'}", 502)

    async def parse(self, value: str) -> SourceProfile:
        handle = handle_from(value, PROFILE_URL, HANDLE, "Codeforces", "https://codeforces.com/profile/tourist")
        info = (await self._call("user.info", {"handles": handle}))[0]
        subs = await self._call("user.status", {"handle": handle, "from": 1, "count": MAX_SUBMISSIONS})

        accepted = [s for s in subs if s.get("verdict") == "OK"]
        solved: dict[tuple, dict] = {}
        for s in accepted:
            prob = s.get("problem", {})
            solved.setdefault((prob.get("contestId"), prob.get("index"), prob.get("name")), prob)
        tags = Counter(t for prob in solved.values() for t in prob.get("tags", []))
        langs: Counter = Counter()
        for s in accepted:
            lang = s.get("programmingLanguage", "")
            if skill := next((sk for pat, sk in LANGUAGES if pat.search(lang)), None):
                langs[skill] += 1

        out = SourceProfile(source="codeforces", identifier=info.get("handle", handle))
        rating, max_rating = info.get("rating"), info.get("maxRating")
        cf = info.get("handle", handle)
        profile_url, subs_url = f"https://codeforces.com/profile/{cf}", f"https://codeforces.com/submissions/{cf}"
        n = len(solved)
        if n or rating:
            rated = (f"rating {rating} (max {max_rating}, {info.get('rank', 'unranked')})" if rating
                     else "unrated")
            add_evidence(out.skills, "Algorithms", "codeforces", "competition",
                         f"Codeforces {rated}, {n} problems solved", rating_weight(max_rating, n),
                         url=profile_url, location="Codeforces profile")
        for skill, count in langs.most_common(4):
            add_evidence(out.skills, skill, "codeforces", "competition",
                         f"{count} accepted Codeforces solutions in {skill}", 0.3 + min(0.4, count / 100),
                         url=subs_url, location="Codeforces submissions")
        if tags.get("probabilities", 0) >= 5:
            add_evidence(out.skills, "Probability", "codeforces", "competition",
                         f"solved {tags['probabilities']} probability problems on Codeforces", 0.4,
                         url=profile_url, location="Codeforces profile")

        out.stats = {
            "rating": rating or 0, "max_rating": max_rating or 0, "rank": info.get("rank", "unrated"),
            "problems_solved": n,
            "hardest_solved": max((p.get("rating") or 0 for p in solved.values()), default=0),
            "top_topics": ", ".join(t for t, _ in tags.most_common(6)),
        }
        out.links["codeforces"] = f"https://codeforces.com/profile/{out.identifier}"
        if len(subs) >= MAX_SUBMISSIONS:
            out.warnings.append(f"Only the latest {MAX_SUBMISSIONS} Codeforces submissions were read")
        if not n:
            out.warnings.append("No accepted Codeforces solutions yet")
        return out
