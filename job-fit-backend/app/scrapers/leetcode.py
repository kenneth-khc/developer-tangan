"""LeetCode via its public (unofficial, undocumented) GraphQL endpoint. It can change or be blocked
without notice; failures surface as a warning only."""

from app.scrapers.base import Document, ScrapeContext, ScrapeError, path_parts

GRAPHQL = "https://leetcode.com/graphql"
QUERY = """
query userProfile($username: String!) {
  matchedUser(username: $username) {
    username
    profile { realName aboutMe skillTags ranking }
    submitStatsGlobal { acSubmissionNum { difficulty count } }
    languageProblemCount { languageName problemsSolved }
    tagProblemCounts {
      advanced { tagName problemsSolved }
      intermediate { tagName problemsSolved }
      fundamental { tagName problemsSolved }
    }
  }
}
"""


class LeetCodeScraper:
    name = "LeetCode"
    hosts = ("leetcode.com",)

    async def fetch(self, url: str, ctx: ScrapeContext) -> list[Document]:
        parts = path_parts(url)
        if not parts:
            raise ScrapeError("LeetCode link has no username")
        username = parts[1] if parts[0] == "u" and len(parts) > 1 else parts[0]
        response = await ctx.client.post(
            GRAPHQL,
            json={"query": QUERY, "variables": {"username": username}},
            headers={"Referer": f"https://leetcode.com/u/{username}/", "Content-Type": "application/json"},
        )
        if response.status_code != 200:
            raise ScrapeError(f"LeetCode blocked the request (HTTP {response.status_code})")
        user = (response.json().get("data") or {}).get("matchedUser")
        if not user:
            raise ScrapeError(f"LeetCode user {username} not found")

        solved = {s["difficulty"]: s["count"] for s in user["submitStatsGlobal"]["acSubmissionNum"]}
        tag_counts = user.get("tagProblemCounts") or {}
        tag_lines = []
        for level in ("advanced", "intermediate", "fundamental"):
            tags = sorted(tag_counts.get(level) or [], key=lambda t: t["problemsSolved"], reverse=True)[:8]
            if tags:
                tag_lines.append(f"{level}: " + ", ".join(f"{t['tagName']} ({t['problemsSolved']})" for t in tags))
        languages = ", ".join(
            f"{lang['languageName']} ({lang['problemsSolved']})" for lang in user.get("languageProblemCount") or []
        )
        profile = user.get("profile") or {}
        text = (
            f"LeetCode user {username}, global ranking {profile.get('ranking', 'n/a')}.\n"
            f"Solved: {solved.get('All', 0)} total ({solved.get('Easy', 0)} easy, {solved.get('Medium', 0)} medium, "
            f"{solved.get('Hard', 0)} hard).\n"
            f"Topics solved by level: {'; '.join(tag_lines) or 'n/a'}.\n"
            f"Languages: {languages or 'n/a'}. Skill tags: {', '.join(profile.get('skillTags') or []) or 'none'}.\n"
            f"About: {profile.get('aboutMe') or '-'}"
        )
        return [Document(source=self.name, kind="stats", url=url, title=f"LeetCode {username}", text=text)]
