"""Parser output (SourceProfile) → Documents for the RAG pipeline.

The /v1 parsers read each platform's API into evidence, projects and stats. The pipeline needs text to retrieve
and cite, so each source becomes documents, without any new requests:
  - texts a parser already fetched and kept (`SourceProfile.documents`, e.g. GitHub READMEs);
  - one document per project (repo, notebook, model...): its description plus the evidence the parser found;
  - one document per resume section (from the header, which holds the name and contact details, only full
    sentences are kept, and emails and phone numbers are masked everywhere);
  - one profile document per source for evidence that isn't tied to a project (answers, contest stats, bio).

The document `kind` decides whether citing it is proof or a claim (pipeline.grounding.CLAIM_KINDS).
"""

import re

from app.ai import redact
from app.models import Evidence, SourceProfile
from app.parsers.resume import SECTION_TITLES
from app.scrapers.base import Document, clip

SOURCE_NAMES = {
    "github": "GitHub", "gitlab": "GitLab", "stackoverflow": "Stack Overflow", "codeforces": "Codeforces",
    "huggingface": "Hugging Face", "kaggle": "Kaggle", "website": "Web", "resume": "Resume",
}
HEADER_MIN_WORDS = 7
# Evidence kinds (app.models.EvidenceKind) → document kind for evidence not tied to a project
PROFILE_KINDS = {"answers": "answer", "competition": "stats", "code": "repo-stats", "project": "project-page",
                 "work": "profile", "listed": "profile", "mention": "profile", "inferred": "profile"}


def project_kind(source: str, url: str) -> str:
    if source in ("github", "gitlab"):
        return "repo-stats"  # languages by share of code, topics, stars: measured, not self-described
    if source == "huggingface":
        return "dataset" if "/datasets/" in url else "space" if "/spaces/" in url else "model"
    if source == "kaggle":
        return "dataset" if "/datasets/" in url else "notebook"
    return "project-page"


def _evidence_line(skill: str, ev: Evidence) -> str:
    line = f"- {skill}: {ev.detail}"
    return f"{line}. \"{ev.quote}\"" if ev.quote else line


def profile_documents(part: SourceProfile) -> list[Document]:
    name = SOURCE_NAMES.get(part.source, part.source.title())
    docs = [Document(**{**d, "text": clip(d["text"])}) for d in part.documents]

    if part.source == "resume":
        for section, lines in part.raw_sections.items():
            if section == "header":
                # The top of a resume is the name and contact details: keep only sentences (a resume without
                # headings has all its content here), never short lines like a name, phone or address.
                lines = [line for line in lines if len(line.split()) >= HEADER_MIN_WORDS]
            text = redact("\n".join(line for line in lines if line.strip()))
            if text.strip():
                docs.append(Document(source=name, kind="resume", url="",
                                     title=f"Resume › {SECTION_TITLES.get(section, section.title())}",
                                     text=clip(text)))
        return docs

    by_url: dict[str, list[str]] = {}
    loose: dict[str, list[str]] = {}  # document kind → evidence lines not tied to a project
    for skill, items in part.skills.items():
        for ev in items:
            if "mentioned in" in ev.detail:
                continue  # the README/description text itself is a document (a claim); don't restate it as proof
            if ev.url and any(p.url == ev.url for p in part.projects):
                by_url.setdefault(ev.url, []).append(_evidence_line(skill, ev))
            else:
                loose.setdefault(PROFILE_KINDS.get(ev.kind, "profile"), []).append(_evidence_line(skill, ev))

    for p in part.projects:
        lines = [f"{p.name}" + (f": {p.description}" if p.description else "")]
        if p.stars:
            lines.append(f"{p.stars} stars.")
        lines += by_url.get(p.url or "", [])
        langs = [m.group(1) for line in lines if (m := re.search(r": (\w[\w#+.]*), \d+% of code", line))]
        if langs:
            lines.append(f"Languages: {', '.join(langs)}.")
        docs.append(Document(source=name, kind=project_kind(part.source, p.url or ""), url=p.url or "",
                             title=p.name, text=clip("\n".join(lines))))

    stats = ", ".join(f"{k.replace('_', ' ')}: {v}" for k, v in part.stats.items() if v not in (None, ""))
    for kind, lines in loose.items():
        head = f"{name} {part.identifier}" + (f" ({stats})" if stats and kind != "profile" else "")
        docs.append(Document(source=name, kind=kind, url=_profile_url(part), title=f"{name} {part.identifier}",
                             text=clip("\n".join([head, *lines]))))
    if not loose and stats and part.source in ("codeforces", "stackoverflow"):
        docs.append(Document(source=name, kind="stats", url=_profile_url(part), title=f"{name} {part.identifier}",
                             text=f"{name} {part.identifier}: {stats}"))
    return docs


def _profile_url(part: SourceProfile) -> str:
    base = {"github": "https://github.com/", "gitlab": "https://gitlab.com/", "huggingface": "https://huggingface.co/",
            "kaggle": "https://www.kaggle.com/", "codeforces": "https://codeforces.com/profile/"}.get(part.source)
    if part.identifier.startswith("http"):
        return part.identifier
    return f"{base}{part.identifier}" if base else ""


def dedupe_documents(docs: list[Document]) -> list[Document]:
    """The same page can arrive twice (a profile and a link on the resume); keep the first copy. A repo has two
    documents of different kinds (README, stats), so the key is kind + URL."""
    seen: set[tuple[str, str]] = set()
    unique = []
    for doc in docs:
        key = (doc.kind, doc.url.lower().rstrip("/"))
        if key[1] and key in seen:
            continue
        seen.add(key)
        unique.append(doc)
    return unique
