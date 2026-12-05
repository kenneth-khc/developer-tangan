"""GitLab parser (gitlab.com), using the official REST API.

Public data needs no token; set GITLAB_TOKEN for higher rate limits.
"""

import asyncio
import os
import re
from datetime import datetime, timezone

import httpx

from app.models import Project, SourceProfile
from app.parsers import (ParserError, activity_weight, add_evidence, first_mention, get_json, handle_from,
                         parse_time)
from app.skills import canonical, extract_skills

API = "https://gitlab.com/api/v4"
PROFILE_URL = re.compile(r"gitlab\.com/(?!(?:explore|users|help|dashboard|groups|projects)\b)([\w.-]+)")
HANDLE = re.compile(r"[\w.-]{2,255}")
DETAIL_PROJECTS = 10


class GitLabParser:
    def __init__(self, client: httpx.AsyncClient):
        self.client = client

    def _headers(self):
        return {"PRIVATE-TOKEN": t} if (t := os.getenv("GITLAB_TOKEN")) else {}

    async def parse(self, value: str) -> SourceProfile:
        username = handle_from(value, PROFILE_URL, HANDLE, "GitLab", "https://gitlab.com/username")
        h = self._headers()
        users = await get_json(self.client, f"{API}/users", "GitLab", params={"username": username}, headers=h)
        if not users:
            raise ParserError(f"GitLab user {username} not found", 404)
        user = users[0]
        projects = await get_json(self.client, f"{API}/users/{user['id']}/projects", "GitLab", headers=h,
                                  params={"per_page": 100, "order_by": "last_activity_at"})
        now = datetime.now(timezone.utc)
        own = [p for p in projects if not p.get("forked_from_project") and not p.get("archived")]
        own.sort(key=lambda p: activity_weight(p.get("star_count", 0), parse_time(p.get("last_activity_at")), now),
                 reverse=True)
        langs_list = await asyncio.gather(*(
            get_json(self.client, f"{API}/projects/{p['id']}/languages", "GitLab", headers=h, allow_404=True)
            for p in own[:DETAIL_PROJECTS]))
        languages = {p["id"]: (l or {}) for p, l in zip(own, langs_list)}

        out = SourceProfile(source="gitlab", identifier=user.get("username", username))
        for p in own:
            w = activity_weight(p.get("star_count", 0), parse_time(p.get("last_activity_at")), now)
            stars = p.get("star_count", 0)
            label = f"project {p['name']}" + (f" ({stars}★)" if stars else "")
            best: dict[str, tuple[float, str]] = {}

            def offer(skill, weight, why):
                if skill and weight > best.get(skill, (0, ""))[0]:
                    best[skill] = (weight, why)

            for lang, pct in languages.get(p["id"], {}).items():  # GitLab gives percentages
                if pct >= 10:
                    offer(canonical(lang), w * (1.0 if pct >= 50 else 0.6), f"{lang}, {pct:.0f}% of code")
            for topic in p.get("topics") or p.get("tag_list") or []:
                offer(canonical(topic.replace("-", " ")), w * 0.7, f"topic '{topic}'")
            for skill in extract_skills(p.get("description") or ""):
                offer(skill, w * 0.5, "mentioned in description")
            for skill, (weight, why) in best.items():
                add_evidence(out.skills, skill, "gitlab", "code", f"GitLab {label}: {why}", weight,
                             url=p.get("web_url"), location=f"GitLab project {p['name']}",
                             quote=first_mention(p.get("description"), skill) if why == "mentioned in description"
                             else None)
            out.projects.append(Project(name=p["name"], source="gitlab", description=p.get("description"),
                                        url=p.get("web_url"), skills=sorted(best, key=lambda s: -best[s][0]),
                                        stars=stars, last_updated=p.get("last_activity_at")))
        out.projects = out.projects[:15]
        out.stats = {"public_projects": len(projects), "original_projects": len(own),
                     "total_stars": sum(p.get("star_count", 0) for p in own)}
        out.links["gitlab"] = user.get("web_url") or f"https://gitlab.com/{username}"
        if not own:
            out.warnings.append("No original public GitLab projects found")
        return out
