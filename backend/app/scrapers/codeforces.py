from collections import Counter

from app.scrapers.base import Document, ScrapeContext, ScrapeError, get_json, path_parts

API = "https://codeforces.com/api"


class CodeforcesScraper:
    name = "Codeforces"
    hosts = ("codeforces.com",)

    async def fetch(self, url: str, ctx: ScrapeContext) -> list[Document]:
        parts = path_parts(url)
        if len(parts) < 2 or parts[0] != "profile":
            raise ScrapeError("Codeforces link must look like codeforces.com/profile/<handle>")
        handle = parts[1]
        info = await get_json(ctx, f"{API}/user.info", params={"handles": handle})
        status = await get_json(ctx, f"{API}/user.status", params={"handle": handle, "from": 1, "count": 500})
        if info.get("status") != "OK":
            raise ScrapeError(f"Codeforces user {handle} not found")
        user = info["result"][0]

        solved: dict[str, dict] = {}
        for sub in status.get("result", []):
            if sub.get("verdict") == "OK":
                problem = sub["problem"]
                solved[f"{problem.get('contestId')}{problem.get('index')}"] = problem
        tags = Counter(tag for p in solved.values() for tag in p.get("tags", []))
        ratings = Counter(p["rating"] for p in solved.values() if p.get("rating"))
        languages = Counter(s.get("programmingLanguage") for s in status.get("result", []) if s.get("verdict") == "OK")

        text = (
            f"Codeforces competitive programmer {handle}: rating {user.get('rating', 'unrated')} "
            f"(max {user.get('maxRating', 'n/a')}), rank {user.get('rank', 'unrated')}.\n"
            f"Solved {len(solved)} distinct problems.\n"
            f"Most-solved topics: {', '.join(f'{t} ({n})' for t, n in tags.most_common(12)) or 'none'}.\n"
            f"Problem difficulty solved: {', '.join(f'{r} ({n})' for r, n in sorted(ratings.items())) or 'n/a'}.\n"
            f"Languages: {', '.join(f'{lang} ({n})' for lang, n in languages.most_common(5)) or 'n/a'}."
        )
        return [Document(source=self.name, kind="stats", url=url, title=f"Codeforces {handle}", text=text)]
