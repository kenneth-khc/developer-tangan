"""Kaggle parser, using the official Kaggle API.

Kaggle requires API credentials for every call, so the *server* needs a Kaggle
account token: Kaggle → Settings → API → "Create New Token" gives kaggle.json
with a username and key. Set KAGGLE_USERNAME and KAGGLE_KEY, or KAGGLE_API_TOKEN for the newer
single-token format (sent as a bearer token). The server's token
can read any user's public notebooks and datasets.

The API does not expose competition medals or tiers.
"""

import asyncio
import math
import os
import re

import httpx

from app.models import Project, SourceProfile
from app.parsers import ParserError, add_evidence, get_json, handle_from
from app.skills import extract_skills

API = "https://www.kaggle.com/api/v1"
PROFILE_URL = re.compile(r"kaggle\.com/(?!(?:code|datasets|competitions|discussions|learn|models)\b)([\w-]+)")
HANDLE = re.compile(r"[\w-]{3,40}")


def credentials() -> tuple[str, str] | str | None:
    """KAGGLE_API_TOKEN (the newer single token, sent as a bearer token), or the legacy KAGGLE_USERNAME +
    KAGGLE_KEY pair (basic auth)."""
    if token := os.getenv("KAGGLE_API_TOKEN"):
        return token
    user, key = os.getenv("KAGGLE_USERNAME"), os.getenv("KAGGLE_KEY")
    return (user, key) if user and key else None


class KaggleParser:
    def __init__(self, client: httpx.AsyncClient):
        self.client = client

    async def parse(self, value: str) -> SourceProfile:
        user = handle_from(value, PROFILE_URL, HANDLE, "Kaggle", "https://www.kaggle.com/cdeotte")
        creds = credentials()
        if not creds:
            raise ParserError("Kaggle isn't set up on this server: it needs KAGGLE_API_TOKEN, or KAGGLE_USERNAME "
                              "and KAGGLE_KEY (Kaggle → Settings → API → Create New Token)", 503)
        auth = creds if isinstance(creds, tuple) else None
        headers = {"Authorization": f"Bearer {creds}"} if isinstance(creds, str) else None
        kernels, datasets = await asyncio.gather(
            get_json(self.client, f"{API}/kernels/list", "Kaggle", auth=auth, headers=headers,
                     params={"user": user, "pageSize": 100, "sortBy": "voteCount"}),
            get_json(self.client, f"{API}/datasets/list", "Kaggle", auth=auth, headers=headers,
                     params={"user": user, "sortBy": "votes"}),
        )
        kernels, datasets = kernels or [], datasets or []
        if not isinstance(kernels, list) or not isinstance(datasets, list):
            raise ParserError("Kaggle API returned an unexpected response", 502)

        out = SourceProfile(source="kaggle", identifier=user)
        projects = []
        for kind_name, item in [("notebook", k) for k in kernels[:40]] + [("dataset", d) for d in datasets[:20]]:
            title = item.get("title") or item.get("ref", "").split("/")[-1]
            votes = item.get("totalVotes") or item.get("voteCount") or 0
            w = (0.5 + 0.4 * min(1, math.log10(votes + 1) / 2)) * (0.8 if kind_name == "dataset" else 1.0)
            text = " ".join(str(x) for x in (title, item.get("subtitle") or "", item.get("language") or ""))
            skills = set(extract_skills(text))
            lang = (item.get("language") or "").lower()
            if lang in ("python", "r"):
                skills.add("Python" if lang == "python" else "R")
            if kind_name == "notebook":
                skills.add("Jupyter")
            ref = item.get("ref", "")
            url = f"https://www.kaggle.com/{'code/' if kind_name == 'notebook' else 'datasets/'}{ref}" if ref else None
            for skill in skills:
                add_evidence(out.skills, skill, "kaggle", "code" if kind_name == "notebook" else "project",
                             f"Kaggle {kind_name} '{title[:60]}'" + (f" ({votes} votes)" if votes else ""), w,
                             url=url, location=f"Kaggle {kind_name} '{title[:80]}'")
            projects.append((votes, Project(name=f"{title[:80]} ({kind_name})", source="kaggle", url=url,
                                            skills=sorted(skills), stars=votes)))

        out.projects = [p for _, p in sorted(projects, key=lambda x: -x[0])[:10]]
        out.stats = {"notebooks": len(kernels), "datasets": len(datasets),
                     "total_votes": sum((k.get("totalVotes") or 0) for k in kernels)}
        out.links["kaggle"] = f"https://www.kaggle.com/{user}"
        out.warnings.append("Kaggle's API doesn't include competition medals or tier; only notebooks and datasets are read")
        if not (kernels or datasets):
            out.warnings.append("No public Kaggle notebooks or datasets found (or the username doesn't exist)")
        return out
