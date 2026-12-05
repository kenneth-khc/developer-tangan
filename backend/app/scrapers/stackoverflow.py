import html
import re

from app.scrapers.base import Document, ScrapeContext, ScrapeError, clip, get_json, path_parts

API = "https://api.stackexchange.com/2.3"
TAG_RE = re.compile(r"<[^>]+>")


def strip_html(value: str) -> str:
    return html.unescape(TAG_RE.sub(" ", value))


class StackOverflowScraper:
    name = "Stack Overflow"
    hosts = ("stackoverflow.com",)

    async def fetch(self, url: str, ctx: ScrapeContext) -> list[Document]:
        parts = path_parts(url)
        if len(parts) < 2 or parts[0] != "users" or not parts[1].isdigit():
            raise ScrapeError("Stack Overflow link must look like stackoverflow.com/users/<id>/<name>")
        uid = parts[1]
        site = {"site": "stackoverflow"}
        users = await get_json(ctx, f"{API}/users/{uid}", params=site)
        tags = await get_json(ctx, f"{API}/users/{uid}/top-tags", params={**site, "pagesize": 15})
        answers = await get_json(
            ctx,
            f"{API}/users/{uid}/answers",
            params={**site, "order": "desc", "sort": "votes", "pagesize": 8, "filter": "withbody"},
        )
        if not users.get("items"):
            raise ScrapeError(f"Stack Overflow user {uid} not found")
        user = users["items"][0]
        top_tags = ", ".join(
            f"{t['tag_name']} ({t['answer_count']} answers, score {t['answer_score']})" for t in tags.get("items", [])
        )
        docs = [
            Document(
                source=self.name,
                kind="profile",
                url=user.get("link", url),
                title=f"Stack Overflow {uid}",
                text=f"Stack Overflow user {html.unescape(user.get('display_name', ''))}, "
                f"reputation {user.get('reputation', 0)}. Top tags: {top_tags or 'none'}.",
            )
        ]
        answer_items = answers.get("items", [])
        titles: dict[int, str] = {}
        if answer_items:
            ids = ";".join(str(a["question_id"]) for a in answer_items)
            questions = await get_json(ctx, f"{API}/questions/{ids}", params=site)
            titles = {q["question_id"]: html.unescape(q["title"]) for q in questions.get("items", [])}
        for answer in answer_items:
            title = titles.get(answer["question_id"], f"Answer {answer['answer_id']}")
            docs.append(
                Document(
                    source=self.name,
                    kind="answer",
                    url=f"https://stackoverflow.com/a/{answer['answer_id']}",
                    title=title,
                    text=f"Answer (score {answer.get('score', 0)}) to: {title}\n"
                    + clip(strip_html(answer.get("body", "")), 2500),
                )
            )
        return docs
