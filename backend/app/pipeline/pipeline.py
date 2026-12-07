"""The /api analysis pipeline (ported from the old Ollama backend): scrape → understand job → index → assess (BM25 +
LLM, cited) → projects → resources → jobs. Each stage is written to the analyses table so the frontend can poll
progress.

Profiles are read by the /v1 parsers (app/parsers) and turned into documents (pipeline/documents.py); LeetCode
and any other page are read by app/scrapers. The LLM is any chain of free cloud models (app/llm, LangChain
with_fallbacks). When every model fails, the rules engine scores the profile instead (pipeline/rules_fallback.py).

Grounding rules enforced here (not trusted to the LLM):
- a skill's evidence is built only from chunk ids that BM25 actually retrieved for that requirement;
- a skill with no valid citation is tier 1;
- Strong needs proof: evidence that is only the user's own words (README, resume, profile, website) caps at
  Partial (cap_claims);
- jobs come only from SerpAPI results (or the seeded demo postings); resources only from the seeded catalog.
"""

import asyncio
import difflib
import hashlib
import logging
import re
from dataclasses import dataclass, field

import httpx

from app.config import Settings
from app.db import Database
from app.jobs.demo import DEMO_WARNING, demo_postings
from app.jobs.niche import classify_niche
from app.jobs.serpapi import clean_description, search_jobs
from app.llm.client import LLM, LLMUnavailable
from app.models import Profile, SourceProfile
from app.parsers import ParserError
from app.parsers.kaggle import credentials as kaggle_credentials
from app.pipeline import prompts
from app.pipeline.documents import dedupe_documents, profile_documents
from app.pipeline.llm_schemas import JobJudgements, JobUnderstanding, ProjectIdeas, Requirement, SkillJudgements
from app.pipeline.result import AssessmentResult, Evidence, Job, Project, Resource, Skill
from app.pipeline.rules_fallback import FALLBACK_WARNING, rules_assessment, title_and_description
from app.rag.bm25 import BM25Index, tokenize
from app.rag.chunker import CODE_KINDS, Chunk, chunk_document
from app.scoring import merge_profiles
from app.scrapers.base import Document, ScrapeContext, ScrapeError, clip, host_of
from app.scrapers.generic import fetch_page, read_page
from app.scrapers.leetcode import LeetCodeScraper
from app.scrapers.registry import is_blocked, route_urls

LLMError = LLMUnavailable  # every model failed for a step

log = logging.getLogger(__name__)

STAGES: list[tuple[str, str]] = [
    ("scrape", "Fetching your public profiles…"),
    ("understand", "Reading the job requirements…"),
    ("index", "Indexing your evidence…"),
    ("assess", "Matching evidence to each requirement…"),
    ("projects", "Designing projects for your gaps…"),
    ("resources", "Picking learning resources…"),
    ("jobs", "Finding jobs that fit you today…"),
]
STAGE_LABELS = dict(STAGES)

TOP_K_CHUNKS = 6  # per requirement: up to CODE_SLOTS proof chunks (repo stats, notebooks, ...), the rest claims
CODE_SLOTS = 3
MAX_EVIDENCE = 3
MAX_CHUNKS_PER_DOC = 2  # retrieval diversity: one long file must not fill every slot
ASSESS_BATCH = 1  # one requirement per call: batching made small models mix requirements up
CHUNK_PROMPT_CHARS = 700
MAX_JOBS = 5
PROJECT_KINDS = {"repo", "repo-stats", "notebook", "model", "dataset", "space", "project-page"}
URL_RE = re.compile(r"^https?://\S+$")


class AnalysisError(Exception):
    """User-facing failure that stops the analysis (e.g. the job posting cannot be read)."""


@dataclass
class AnalysisInput:
    profiles: list[str]
    job: str
    location: str = "all"
    resume: tuple[str, bytes] | None = None  # (filename, data)
    source: str = "live"  # jobs: "live" (SerpAPI) or "demo" (seeded postings)
    # GitHub repos you picked for a deep scan: only these are read, including their source and config files
    repos: list[str] = field(default_factory=list)


@dataclass
class RunState:
    analysis_id: str
    warnings: list[str] = field(default_factory=list)
    profile: Profile | None = None  # merged parser output, for the rules fallback
    rules: bool = False  # the AI models were unavailable and the rules engine judged the skills


VAGUE_RE = re.compile(
    r"detailed implementation|implementation details?|more details?|lacks? (?:specific )?details|more depth|"
    r"in-depth|could be improved|further improvements?|well[- ]documented|fully demonstrate",
    re.I,
)
BUT_RE = re.compile(r",?\s+but\s+", re.I)


def tidy_feedback(tier: int, coverage: str, steps: list[str]) -> tuple[str, list[str]]:
    """Enforce what the 7B model doesn't reliably follow from the prompt:
    - a strong (tier 3) skill isn't given an invented gap: drop the "but ..." clause, keep at most one step;
    - vague filler ("lacks detailed implementation") is removed from the summary, and steps made of it are dropped."""
    parts = BUT_RE.split(coverage, maxsplit=1)
    if len(parts) == 2:
        head, gap = parts
        if (tier == 3 or VAGUE_RE.search(gap)) and len(head.split()) >= 3:
            coverage = head.rstrip(" .,;") + "."
    steps = [step.strip() for step in steps if step.strip() and not VAGUE_RE.search(step)]
    return coverage, steps[: 1 if tier == 3 else 3]


# "add <object>", "implement <object>": the object runs until a preposition. Only the object is checked, so
# "Add a Dockerfile to containerize the FastAPI app" isn't dropped just because FastAPI is shown.
ADD_VERBS = r"(?:add|use|using|integrate|implement|introduce|adopt|document|include|compute|report|track|measure)"
ADD_OBJECT_RE = re.compile(
    rf"\b{ADD_VERBS}(?:\s+and\s+{ADD_VERBS})*\s+"  # "implement and document X": X is the object
    r"(.+?)(?=\s+(?:to|in|into|for|with|that|so|by|and|from|on|via|of)\b|[.,;:]|$)",
    re.I,
)
GENERIC_TERMS = {
    "api",
    "apis",
    "endpoint",
    "endpoints",
    "python",
    "code",
    "data",
    "model",
    "models",
    "service",
    "services",
    "app",
    "application",
    "test",
    "tests",
    "readme",
    "project",
    "pipeline",
}
# Words too vague to say whether something is already there ("add error handling", "add metrics").
VAGUE_TERMS = {
    "other",
    "relevant",
    "more",
    "metric",
    "metrics",
    "detail",
    "details",
    "detailed",
    "documentation",
    "docs",
    "section",
    "script",
    "scripts",
    "file",
    "files",
    "example",
    "examples",
    "support",
    "feature",
    "features",
    "error",
    "errors",
    "handling",
    "logging",
    "comments",
    "type",
    "hints",
    "validation",
    "input",
    "simple",
    "basic",
    "new",
    "proper",
    "clear",
    "explicit",
    "better",
    "process",
    "steps",
    "step",
    "logic",
    "function",
    "functions",
    "class",
    "classes",
    "case",
    "cases",
    "usage",
    "set",
    "results",
    "result",
    "score",
    "scores",
}


BROAD_TERMS = {"ai", "ml", "llm", "llms", "agent", "agents"}  # too broad to show a specific thing is there
TERM_RE = re.compile(r"[\w@#+.\-]+")
TECHNICAL_RE = re.compile(r"[A-Z@#+\d]|\w[.\-]\w")  # a capital, digit or symbol: ChromaDB, JWT, recall@k, scikit-learn
STEM_SUFFIXES = ("ations", "ation", "ating", "ated", "ates", "ate", "ings", "ing", "ers", "er", "ed", "es", "s", "e")


def stem(token: str) -> str:
    """Crude suffix stripping so "evaluation" matches "evaluate" and "queries" matches "query"-ish forms."""
    for suffix in STEM_SUFFIXES:
        if token.endswith(suffix) and len(token) - len(suffix) >= 4:
            return token[: -len(suffix)]
    return token


@dataclass
class RepoTokens:
    """The tokens of each of the developer's repos (README, manifests, source), to check whether a step asks for
    something a repo already has. Built from every indexed chunk, not just the ones cited for one requirement:
    evidence for "RAG" may cite models.py while evaluate.py, cited elsewhere, already computes recall@k."""

    tokens: dict[str, set[str]] = field(default_factory=dict)  # repo name -> tokens
    files: dict[str, set[str]] = field(default_factory=dict)  # file name (lowercase) -> repo names

    @classmethod
    def from_chunks(cls, chunks: list[Chunk]) -> "RepoTokens":
        index = cls()
        for chunk in chunks:
            if chunk.source != "GitHub" and chunk.source != "GitLab" or chunk.kind not in (*CODE_KINDS, "repo",
                                                                                         "repo-stats"):
                continue
            repo, _, path = chunk.title.partition("/")
            # file paths count too: a Dockerfile shows Docker even if its text never says "dockerfile"
            index.tokens.setdefault(repo, set()).update(stem(t) for t in tokenize(f"{chunk.title}\n{chunk.text}"))
            if "." in path.rsplit("/", 1)[-1].strip("."):  # api.py, not Dockerfile: that one is also a thing to add
                index.files.setdefault(path.rsplit("/", 1)[-1].lower(), set()).add(repo)
        return index

    def distinctive(self, token: str) -> bool:
        """A word in at most half the repos says something about one of them. "clean" (every Makefile) or "create"
        (most code) are in nearly all, so they can't tell whether this repo already does the thing."""
        if len(self.tokens) < 2:
            return True
        return sum(token in tokens for tokens in self.tokens.values()) * 2 <= len(self.tokens)

    def scope(self, step: str, cited_labels: list[str]) -> set[str]:
        """Tokens of the repos the step is about: the ones it names (repo or file name), else the cited ones."""
        lowered = step.lower()
        named = {repo for repo in self.tokens if repo.lower() in lowered}
        named |= {
            repo
            for name, repos in self.files.items()
            if re.search(rf"(?<![\w/]){re.escape(name)}\b", lowered)
            for repo in repos
        }
        repos = named or {label.split("/", 1)[0] for label in cited_labels} & self.tokens.keys()
        return set().union(*(self.tokens[repo] for repo in repos)) if repos else set()


def drop_shown_steps(steps: list[str], repos: RepoTokens, cited_labels: list[str]) -> list[str]:
    """Drop "add X" steps when the repo they point at already has X: every specific word of what the step
    asks to add appears there (e.g. "recall@k" when evaluate.py computes recall). The 7B model only sees the
    chunks retrieved for one requirement, so it sometimes asks for work that is shown elsewhere."""

    def asks_for_shown(step: str) -> bool:
        objects = " ".join(match.group(1) for match in ADD_OBJECT_RE.finditer(step))

        def specific(words: list[str]) -> set[str]:
            tokens = {t for word in words for t in tokenize(word) if len(t) > 1 and "." not in t}
            return {stem(t) for t in tokens - GENERIC_TERMS - VAGUE_TERMS - BROAD_TERMS}

        # Word overlap can only vouch for technical terms: tool names, file names, metrics ("ChromaDB", "JWT",
        # "Dockerfile", "recall@k"). Plain words ("feature creation") turn up in any repo, so they can't make
        # a step redundant on their own, but every one of them must be present too ("agentic AI framework").
        words = TERM_RE.findall(objects)
        technical = {t for t in specific([w for w in words if TECHNICAL_RE.search(w)]) if repos.distinctive(t)}
        return bool(technical) and technical | specific(words) <= repos.scope(step, cited_labels)

    return [step for step in steps if not asks_for_shown(step)]


# A citation whose own note says it isn't evidence ("... but does not involve agentic AI"). Retrieval always
# returns its top chunks, so the model sometimes cites one just to reject it; the prompt forbids that, but the
# 7B model still does it.
REJECT_RE = re.compile(r"\b(?:unrelated|not related|irrelevant|not relevant|no relation)\b", re.I)
NEGATION_RE = re.compile(r"\b(?:not(?! only| just)|no|lacks?|lacking|without)\s+([^.;,]{1,60})", re.I)
# Words between the negation and what it negates: "does not show X", "no evidence of X".
NEGATED_FILLER_RE = re.compile(
    r"^(?:(?:involve|relate to|concern|show|demonstrate|use|include|cover|indicate|reflect|have|contain|"
    r"evidence of|sign of|signs of|any|a|an|the)\s+)+",
    re.I,
)
# "not explicit X", "no direct X": the work is related, only shallower. That's a partial, not a rejection.
QUALIFIED_RE = re.compile(
    r"^(?:explicit(?:ly)?|full(?:y)?|complete(?:ly)?|direct(?:ly)?|detailed|comprehensive|production|advanced|"
    r"deep|specific|formal|extensive|much|enough|many|large-scale|end-to-end|robust)\b",
    re.I,
)


def rejects_itself(note: str, requirement_name: str) -> bool:
    """True when the citation's note says it isn't evidence for the requirement: "unrelated", or a negation that
    names the requirement ("does not involve agentic AI", "focuses on retrieval, not data preprocessing").
    Kept as partial: negations of a qualified or different thing ("not explicit containerization", "does not show
    role-based access control" for Authentication), and requirements named only by generic words (API, data)."""
    if REJECT_RE.search(note):
        return True
    named = set(tokenize(requirement_name)) - GENERIC_TERMS
    if not named:
        return False
    for match in NEGATION_RE.finditer(note):
        phrase = NEGATED_FILLER_RE.sub("", match.group(1).strip())
        if QUALIFIED_RE.match(phrase):
            continue
        if len(named & set(tokenize(phrase))) * 2 >= len(named):  # at least half the requirement's own words
            return True
    return False


# Self-description: the developer's own words about their work. Third-party records (badges, contest stats,
# answers, published models, notebooks) and measured repo facts (language share, topics, stars: "repo-stats")
# are proof, not claims. Source code isn't read, so "repo-stats" is the strongest repo evidence.
CLAIM_KINDS = {"repo": "README", "resume": "resume", "profile": "profile", "page": "website"}


def cap_claims(tier: int, coverage: str, steps: list[str], evidence: list[Evidence]) -> tuple[int, str, list[str]]:
    """Strong (tier 3) needs proof. Evidence that is only README, resume or profile text caps at Partial, with a
    first step telling the developer how to make it Strong."""
    if tier < 3 or not evidence or any(item.kind not in CLAIM_KINDS for item in evidence):
        return tier, coverage, steps
    where = " and ".join(dict.fromkeys(CLAIM_KINDS[item.kind] for item in evidence))
    coverage = f"{coverage.rstrip(' .')}, but only described in your {where}, not shown in your work."
    show = (
        f"Show the code: publish the code behind this in a public repo, so a reviewer can check what your {where} says."
    )
    return 2, coverage, [show, *steps][:3]


PROBLEM_AREAS = (
    "developer tooling",
    "education and learning",
    "logistics and operations",
    "open-source maintenance",
    "security and privacy",
    "healthcare operations",
    "personal finance",
    "energy and climate data",
    "accessibility",
    "research and science",
    "small-business operations",
    "games and interactive media",
    "public transport and mobility",
    "community and nonprofits",
)


def problem_areas(title: str, skills: list[str], count: int = 3) -> list[str]:
    """Three different problem areas to set project ideas in. A 7B model gets generic even at high temperature;
    a concrete area per project makes ideas specific. Picked from a hash of the role, so they're repeatable."""
    seed = int(hashlib.sha256((title + "|" + "|".join(skills)).encode()).hexdigest(), 16)
    start, step = seed % len(PROBLEM_AREAS), 5  # 5 is coprime with 14, so the picks never repeat
    return [PROBLEM_AREAS[(start + i * step) % len(PROBLEM_AREAS)] for i in range(count)]


def diverse_top(ranked: list[tuple[Chunk, float]], k: int = TOP_K_CHUNKS, code_slots: int = CODE_SLOTS) -> list[Chunk]:
    """The best k chunks for a requirement, kept in rank order, with two kinds of balance:
    - at most MAX_CHUNKS_PER_DOC from one document, so one long file can't fill every slot;
    - proof (measured repo facts, notebooks, answers, contest stats, code) and claims (README, resume, profile,
      website: CLAIM_KINDS) each get up to code_slots / k - code_slots slots. Your own descriptions repeat keywords
      densely and would otherwise outrank the records that prove them. Unused slots go to the other side."""
    per_doc: dict[int, int] = {}
    code: list[Chunk] = []
    prose: list[Chunk] = []
    for chunk, _ in ranked:
        if per_doc.get(chunk.doc_id, 0) >= MAX_CHUNKS_PER_DOC:
            continue
        per_doc[chunk.doc_id] = per_doc.get(chunk.doc_id, 0) + 1
        (prose if chunk.kind in CLAIM_KINDS else code).append(chunk)
    take_code = min(len(code), max(code_slots, k - len(prose)))
    chosen = {id(c) for c in code[:take_code] + prose[: k - take_code]}
    return [chunk for chunk, _ in ranked if id(chunk) in chosen]


def code_snippet(text: str, query_tokens: set[str], limit: int = 240) -> str:
    """The best-matching line of a code chunk plus the following lines, keeping newlines."""
    body = text.split(":\n", 1)[1] if ":\n" in text else text
    lines = [line.rstrip() for line in body.splitlines()]
    if not lines:
        return ""
    best = max(range(len(lines)), key=lambda i: (len(query_tokens & set(tokenize(lines[i]))), -i))
    snippet: list[str] = []
    for line in lines[best:]:
        if snippet and len("\n".join([*snippet, line])) > limit:
            break
        snippet.append(line)
    text = "\n".join(snippet).strip("\n")
    return text if len(text) <= limit else text[: limit - 1] + "…"


def best_snippet(text: str, query_tokens: set[str], limit: int = 240) -> str:
    body = text.split(": ", 1)[1] if text.startswith("[") and ": " in text else text
    sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+|\n+", body) if len(s.strip()) > 20]
    if not sentences:
        return clip(body, limit)
    best = max(sentences, key=lambda s: len(query_tokens & set(tokenize(s))))
    return clip(best, limit)


ROLE_ONLY_MAX_WORDS = 8
ACRONYMS = {w: w.upper() for w in ("ai", "ml", "ui", "ux", "qa", "it", "bi", "nlp", "llm", "iot", "sre", "api")}
ACRONYMS |= {"devops": "DevOps", "mlops": "MLOps", "fullstack": "Fullstack", "ios": "iOS"}
SENIORITY_PREFIX_RE = re.compile(r"^(senior|sr\.?|junior|jr\.?|lead|principal|staff)\s+", re.I)


def grounded_title(model_title: str, job_text: str) -> str:
    """When the user typed just a role ("Applied AI Intern"), that IS the title: a 7B model tends to swap it for
    a more common one. For a full posting, trust the model's extraction."""
    text = " ".join(job_text.split()).strip(" .,:;-")
    # A bare role has no sentences or lists: "Junior ML Engineer. Python, FastAPI" is a description, not a title.
    if (
        "\n" in job_text.strip()
        or not text
        or len(text.split()) > ROLE_ONLY_MAX_WORDS
        or re.search(r"[.,;:!?()]", text)
        or URL_RE.match(text)
    ):
        return model_title
    title = SENIORITY_PREFIX_RE.sub("", text)
    if any(c.isupper() for c in title):  # the user's own capitalisation wins
        return title
    return " ".join(ACRONYMS.get(word, word.capitalize()) for word in title.split())


def snap_niche(value: str, title: str, job_text: str, niches: list[str]) -> str:
    """Map the model's niche to a seeded one. Exact match first; then the Explore map's keyword classifier on the
    model's niche, then on the title and text ("AI" -> AI / Machine learning); fuzzy matching only as a last
    resort, and never with a cutoff of 0 (that once turned "AI" into "Data engineering")."""
    lowered = {niche.lower(): niche for niche in niches}
    if value.strip().lower() in lowered:
        return lowered[value.strip().lower()]
    for text, extra in ((value, ""), (title, job_text)):
        niche = classify_niche(text, extra)
        if niche in niches:
            return niche
    match = difflib.get_close_matches(value.lower(), list(lowered), n=1, cutoff=0.5)
    return lowered[match[0]] if match else niches[0]


GITHUB_REPO_RE = re.compile(r"github\.com/([A-Za-z0-9][A-Za-z0-9-]{0,38})/([A-Za-z0-9._-]+)", re.I)
MAX_LINKED_REPOS = 5


def linked_github_repos(text: str, exclude: list[str]) -> list[str]:
    """Repo links in a resume, minus ones the user already pasted (case- and slash-insensitive)."""
    seen = {url.lower().rstrip("/") for url in exclude}
    repos: list[str] = []
    for owner, name in GITHUB_REPO_RE.findall(text):
        name = name.rstrip(".").removesuffix(".git")
        url = f"https://github.com/{owner}/{name}"
        if name and url.lower() not in seen:
            seen.add(url.lower())
            repos.append(url)
    return repos[:MAX_LINKED_REPOS]


SENIOR_TITLE_RE = re.compile(r"\b(senior|sr\.?|lead|head|principal|staff|manager|director|architect)\b", re.I)


# "Minimum 8 years", "8+ years of experience", "3-5 yrs experience", "at least 5 years' experience".
YEARS_RE = re.compile(r"(\d{1,2})\s*\+?\s*(?:(?:-|–|to)\s*\d{1,2}\s*)?(?:years?|yrs?)\b", re.I)
EXPERIENCE_RE = re.compile(r"experience|exp\b|professional|industry|working|track record", re.I)


def required_years(text: str) -> int | None:
    """The largest minimum years of experience a posting asks for (lower bound of a range), or None.
    Only counts numbers with an experience word nearby, so "20 years in business" is ignored."""
    found = []
    for match in YEARS_RE.finditer(text or ""):
        years = int(match.group(1))
        window = text[max(0, match.start() - 40) : match.end() + 60]
        if 1 <= years <= 15 and EXPERIENCE_RE.search(window):
            found.append(years)
    return max(found) if found else None


def cap_job_tier(tier: int, posting: dict, skills: list[Skill]) -> int:
    """Readiness can't exceed what the evidence supports, whatever the LLM says. Users are students and fresh
    graduates and evidence can't prove years of employment, so:
    - with no strong or partial skill, every job is a stretch;
    - postings asking for 5+ years are a stretch, and 3-4 years at most "nearly ready";
    - senior titles stay a stretch unless most requirements are strong."""
    if not any(skill.tier >= 2 for skill in skills):
        return 1
    years = required_years(posting.get("description", ""))
    if years is not None and years >= 5:
        return 1
    if years is not None and years >= 3:
        tier = min(tier, 2)
    strong = sum(skill.tier == 3 for skill in skills)
    if SENIOR_TITLE_RE.search(posting.get("title", "")) and strong * 2 < len(skills):
        return 1
    return tier


def _norm(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", value.lower()).strip()


class Pipeline:
    def __init__(self, db: Database, settings: Settings, llm: LLM, client: httpx.AsyncClient, services,
                 check_url=None):
        """`services`: app.main.Services (the /v1 parsers). `check_url`: the SSRF check for fetched pages."""
        self.db = db
        self.settings = settings
        self.llm = llm
        self.client = client
        self.services = services
        self.check_url = check_url

    def _ctx(self) -> ScrapeContext:
        ctx = ScrapeContext(client=self.client, settings=self.settings)
        if self.check_url is not None:
            ctx.check_url = self.check_url
        return ctx

    # ---- orchestration -------------------------------------------------------------------------

    async def run(self, analysis_id: str, inp: AnalysisInput) -> None:
        state = RunState(analysis_id)
        try:
            result = await self._run(state, inp)
            self.db.update_analysis(
                analysis_id, status="done", stage=None, result=result.model_dump(), warnings=state.warnings
            )
        except AnalysisError as exc:
            self.db.update_analysis(analysis_id, status="error", error=str(exc), warnings=state.warnings)
        except Exception as exc:
            log.exception("Analysis %s failed", analysis_id)
            self.db.update_analysis(
                analysis_id, status="error", error=f"Unexpected error: {exc}", warnings=state.warnings
            )

    def _stage(self, state: RunState, key: str) -> None:
        log.info("[%s] %s", state.analysis_id[:8], key)
        self.db.update_analysis(state.analysis_id, status="running", stage=key, warnings=state.warnings)

    async def _run(self, state: RunState, inp: AnalysisInput) -> AssessmentResult:
        """Independent work overlaps: the job is read and understood while profiles download, job postings are
        fetched while skills are assessed, and project ideas are generated while jobs are ranked."""
        pending: list[asyncio.Task] = []

        def start(coro) -> asyncio.Task:
            task = asyncio.create_task(coro)
            pending.append(task)
            return task

        try:
            self._stage(state, "scrape")
            job_text = await self.read_job(inp.job)
            job_task = start(self.understand(job_text))
            docs = await self.scrape(state, inp)
            if not job_task.done():
                self._stage(state, "understand")
            try:
                job = await job_task
            except LLMUnavailable:
                job = self.rules_job(state, job_text)
            postings_task = start(self.fetch_postings(state, job, inp.location, inp.source))

            self._stage(state, "index")
            chunks = self.index(state, docs)
            bm25 = BM25Index(chunks, [chunk.text for chunk in chunks])

            self._stage(state, "assess")
            rules_projects: list[Project] = []
            if not state.rules:
                try:
                    skills = await self.assess(job, bm25)
                except LLMUnavailable:
                    self.rules_job(state, job_text, job)
            if state.rules:
                skills, rules_projects, _ = rules_assessment(state.profile, *self._title_desc(job_text, job))

            self._stage(state, "projects")
            projects_task = start(self.projects(job, skills, docs)) if not state.rules else None
            resources = self.resources(job.niche, skills)
            jobs_task = start(self.rank_jobs(job, skills, await postings_task))
            projects = rules_projects
            if projects_task is not None:
                try:
                    projects = await projects_task
                except LLMUnavailable:
                    state.warnings.append("The AI models were unavailable for project ideas, so these come from "
                                          "the rule-based suggestions.")
                    projects = rules_assessment(state.profile, *self._title_desc(job_text, job))[1]
            if not jobs_task.done():
                self._stage(state, "jobs")
            jobs = await jobs_task
        finally:
            for task in pending:
                task.cancel()

        return AssessmentResult(
            title=job.title,
            niche=job.niche,
            seniority=job.seniority,
            skills=skills,
            projects=projects,
            resources=resources,
            jobs=jobs,
        )

    # ---- rules fallback ------------------------------------------------------------------------

    def _title_desc(self, job_text: str, job: JobUnderstanding) -> tuple[str, str]:
        return title_and_description(job_text, job.title or None)

    def rules_job(self, state: RunState, job_text: str, job: JobUnderstanding | None = None) -> JobUnderstanding:
        """Switch this run to the rules engine. Without an AI reading of the job, the title, niche and seniority
        come from the text."""
        if not state.rules:
            state.rules = True
            state.warnings.append(FALLBACK_WARNING)
        if job is not None:
            return job
        title, description = title_and_description(job_text, grounded_title("", job_text) or None)
        # seniority from the user's own words: grounded_title drops "Junior"/"Senior" from the title
        _, _, seniority = rules_assessment(None, *title_and_description(job_text))
        niches = [niche["name"] for niche in self.db.get_static("niches") or []]
        niche = snap_niche("", title, job_text, niches) if niches else ""
        return JobUnderstanding(title=title, niche=niche, seniority=seniority, requirements=[])

    # ---- 1. scrape -----------------------------------------------------------------------------

    async def scrape(self, state: RunState, inp: AnalysisInput) -> list[Document]:
        from app.main import ApiError, build_profile  # app.main builds this pipeline; import late

        routed = route_urls(inp.profiles)
        state.warnings.extend(routed.warnings)
        handles = dict(routed.handles)
        if "kaggle" in handles and not kaggle_credentials():
            handles.pop("kaggle")
            state.warnings.append("Skipped Kaggle: this server has no Kaggle API credentials.")
        resume = (inp.resume[1], inp.resume[0]) if inp.resume else None
        # A deep scan reads your GitHub profile separately: limited to the repos you picked, plus their code.
        github = handles.pop("github", None) if inp.repos else None
        had_github = "github" in handles or github is not None
        if inp.repos and github is None:
            state.warnings.append("The deep scan needs your GitHub profile link, so the repos you picked weren't read.")

        ctx = self._ctx()
        parts: list[SourceProfile] = []
        docs: list[Document] = []

        async def parsed() -> None:
            if not (handles or resume):
                return
            try:
                profile = await build_profile(self.services, handles, [], resume=resume, follow_links=False,
                                              parts_out=parts)
            except ApiError as exc:
                details = exc.details if isinstance(exc.details, dict) else {}
                state.warnings.extend(f"Couldn't read {name}: {why}" for name, why in details.items())
                if not details:
                    state.warnings.append(exc.message)
                return
            state.warnings.extend(profile.warnings)

        async def leetcode(url: str) -> None:
            try:
                docs.extend(await LeetCodeScraper().fetch(url, ctx))
            except (ScrapeError, httpx.HTTPError) as exc:
                state.warnings.append(f"Couldn't read {url}: {exc}")

        async def page(url: str) -> None:
            try:
                doc, profile = await read_page(url, ctx)
            except (ScrapeError, httpx.HTTPError) as exc:
                state.warnings.append(f"Couldn't read {url}: {exc}")
                return
            docs.append(doc)
            parts.append(profile)

        async def deep_scan() -> None:
            if github is None:
                return
            gh = self.services.github
            try:
                part, (code, warnings) = await asyncio.gather(
                    gh.parse(github, only=frozenset(name.lower() for name in inp.repos)),
                    gh.read_code(github, inp.repos),
                )
            except ParserError as exc:
                state.warnings.append(f"Couldn't read GitHub: {exc}")
                return
            parts.append(part)
            state.warnings.extend(part.warnings)
            state.warnings.extend(warnings)
            docs.extend(Document(**{**doc, "text": clip(doc["text"])}) for doc in code)

        await asyncio.gather(parsed(), deep_scan(), *(leetcode(u) for u in routed.leetcode),
                             *(page(u) for u in routed.pages))

        # Repos your resume links to are evidence even when you didn't paste your GitHub profile.
        resume_text = "\n".join(line for p in parts for lines in p.raw_sections.values() for line in lines)
        if not had_github and (linked := linked_github_repos(resume_text, exclude=[])):
            owner = linked[0].split("/")[3]
            try:
                parts.append(await self.services.github.parse(owner))
                state.warnings.append(f"Read GitHub profile {owner}, linked from your resume.")
            except Exception as exc:  # noqa: BLE001 - a resume link must never fail the analysis
                log.info("Resume-linked GitHub profile %s skipped: %r", owner, exc)

        for part in parts:
            docs.extend(profile_documents(part))
        docs = dedupe_documents(docs)
        state.profile = merge_profiles(parts) if parts else None
        if not docs:
            state.warnings.append("No evidence could be collected, so every requirement shows as a gap.")
        return docs

    async def read_job(self, job: str) -> str:
        job = job.strip()
        if not job:
            raise AnalysisError("Add a target job: a posting's text, its link, or just the role.")
        if not URL_RE.match(job):
            return clip(job, 8000)
        if is_blocked(job):
            raise AnalysisError(
                f"{host_of(job)} does not allow scraping. Paste the job's requirements as text instead."
            )
        try:
            title, text = await fetch_page(job, self._ctx())
        except (ScrapeError, httpx.HTTPError) as exc:
            raise AnalysisError(f"Couldn't read the job posting ({exc}). Paste its text instead.") from exc
        if len(text) < 100:
            raise AnalysisError("The job posting page had no readable text. Paste its requirements instead.")
        return clip(f"{title}\n{text}", 8000)

    # ---- 2. understand -------------------------------------------------------------------------

    async def understand(self, job_text: str) -> JobUnderstanding:
        niches = [niche["name"] for niche in self.db.get_static("niches") or []]
        job = await self.llm.structured(
            JobUnderstanding,
            prompts.UNDERSTAND_SYSTEM.format(niches="; ".join(niches)),
            prompts.UNDERSTAND_USER.format(job=job_text),
            task="understand",
        )
        job.title = grounded_title(job.title, job_text)
        if niches:
            job.niche = snap_niche(job.niche, job.title, job_text, niches)
        seen: set[str] = set()
        requirements: list[Requirement] = []
        for requirement in job.requirements:
            if requirement.name.strip() and _norm(requirement.name) not in seen:
                seen.add(_norm(requirement.name))
                requirements.append(requirement)
        if not requirements:
            raise LLMUnavailable("The model could not extract any requirements from the job.")
        job.requirements = requirements[:6]
        return job

    # ---- 3. index ------------------------------------------------------------------------------

    def index(self, state: RunState, docs: list[Document]) -> list[Chunk]:
        chunks: list[Chunk] = []
        for doc in docs:
            doc_id = self.db.add_document(state.analysis_id, doc.source, doc.kind, doc.url, doc.title, doc.text)
            chunks.extend(chunk_document(doc_id, doc.source, doc.url, doc.title, doc.text, len(chunks) + 1, doc.kind))
        self.db.add_chunks(state.analysis_id, [chunk.__dict__ for chunk in chunks])
        return chunks

    # ---- 4. assess -----------------------------------------------------------------------------

    async def assess(self, job: JobUnderstanding, bm25: BM25Index[Chunk]) -> list[Skill]:
        retrieved: list[list[Chunk]] = []
        for requirement in job.requirements:
            query = [requirement.name, requirement.requirement, *requirement.keywords]
            retrieved.append(diverse_top(bm25.search(query, k=TOP_K_CHUNKS * 8)))

        # Batches run concurrently (one model call per requirement).
        pairs = list(zip(job.requirements, retrieved, strict=True))
        batches = [pairs[i : i + ASSESS_BATCH] for i in range(0, len(pairs), ASSESS_BATCH)]
        repos = RepoTokens.from_chunks(bm25.items)
        results = await asyncio.gather(*(self._assess_batch(job, batch, repos) for batch in batches))
        skills = [skill for batch in results for skill in batch]

        # A small model sometimes leaves a requirement out, or every model fails for one call. Ask about each one
        # again on its own rather than reporting "no evidence" for something it never judged. When nothing at all
        # was judged, the models are down: LLMUnavailable switches the run to the rules engine.
        missing = [i for i, skill in enumerate(skills) if skill is None]
        if missing:
            log.info("Re-assessing %d skipped requirement(s) one at a time", len(missing))
            retried = await asyncio.gather(*(self._assess_batch(job, [pairs[i]], repos) for i in missing))
            if all(skill is None for skill in skills) and all(skill is None for (skill,) in retried):
                raise LLMUnavailable("no model returned a judgement for any requirement")
            for i, (skill,) in zip(missing, retried, strict=True):
                requirement = pairs[i][0]
                skills[i] = skill or Skill(
                    name=requirement.name,
                    tier=1,
                    requirement=requirement.requirement,
                    coverage="Not assessed: the model skipped this one. Run the analysis again.",
                    evidence=[],
                )
        return skills

    async def _assess_batch(
        self, job: JobUnderstanding, batch: list[tuple[Requirement, list[Chunk]]], repos: "RepoTokens | None" = None
    ) -> list[Skill | None]:
        """One Skill per requirement, or None where the model returned no judgement for it."""
        blocks = []
        for number, (requirement, chunks) in enumerate(batch, 1):
            evidence = (
                "\n".join(f"[{c.id}] {clip(c.text, CHUNK_PROMPT_CHARS)}" for c in chunks) or "(no evidence found)"
            )
            blocks.append(
                f"## Requirement {number}: {requirement.name}\n"
                f"Importance: {requirement.level}. Needed: {requirement.requirement}\nEvidence chunks:\n{evidence}"
            )
        try:
            judgements = await self.llm.structured(
                SkillJudgements,
                prompts.ASSESS_SYSTEM.format(seniority_bar=prompts.SENIORITY_BAR[job.seniority]),
                prompts.ASSESS_USER.format(blocks="\n\n".join(blocks)),
                task="assess",
            )
        except LLMUnavailable as exc:
            log.warning("Assessment batch returned no valid judgements: %s", exc)
            return [None] * len(batch)
        by_number = {j.number: j for j in judgements.skills}

        skills: list[Skill | None] = []
        for position, (requirement, chunks) in enumerate(batch):
            judgement = by_number.get(position + 1)
            if judgement is None and len(judgements.skills) == len(batch):
                judgement = judgements.skills[position]  # numbered wrongly, but one per requirement in order
            if judgement is None:
                skills.append(None)
                continue
            allowed = {chunk.id: chunk for chunk in chunks}
            query_tokens = set(tokenize(" ".join([requirement.name, *requirement.keywords])))
            evidence: list[Evidence] = []
            cited_docs: set[int] = set()
            for citation in judgement.citations:
                chunk = allowed.pop(citation.chunk_id.strip().strip("[]"), None)  # pop: no duplicate cites
                if chunk and rejects_itself(citation.note, requirement.name):
                    continue
                if chunk and chunk.doc_id not in cited_docs and len(evidence) < MAX_EVIDENCE:  # one row per document
                    cited_docs.add(chunk.doc_id)
                    evidence.append(
                        Evidence(
                            source=chunk.source,
                            label=chunk.title,
                            url=chunk.url,
                            snippet=code_snippet(chunk.text, query_tokens)
                            if chunk.kind in CODE_KINDS
                            else best_snippet(chunk.text, query_tokens),
                            note=citation.note,
                            kind=chunk.kind,
                        )
                    )
            if evidence:
                tier, coverage = judgement.tier, judgement.coverage
                coverage, next_steps = tidy_feedback(tier, coverage, judgement.next_steps)
                next_steps = drop_shown_steps(
                    next_steps, repos or RepoTokens.from_chunks(chunks), [e.label for e in evidence]
                )
                tier, coverage, next_steps = cap_claims(tier, coverage, next_steps, evidence)
            else:
                tier, coverage = 1, "No matching evidence"
                next_steps = tidy_feedback(1, coverage, judgement.next_steps)[1]  # still says what to build
            skills.append(
                Skill(
                    name=requirement.name,
                    tier=tier,
                    requirement=requirement.requirement,
                    coverage=coverage,
                    evidence=evidence,
                    next_steps=next_steps,
                )
            )
        return skills

    # ---- 5. projects ---------------------------------------------------------------------------

    async def projects(self, job: JobUnderstanding, skills: list[Skill], docs: list[Document]) -> list[Project]:
        existing = [doc.title for doc in docs if doc.kind in PROJECT_KINDS]
        stack_text = " ".join(doc.text[:400] for doc in docs if doc.kind in PROJECT_KINDS)
        stack = sorted({m.group(1) for m in re.finditer(r"Languages?: ([^.\n]+)", stack_text)})
        ideas = await self.llm.structured(
            ProjectIdeas,
            prompts.PROJECTS_SYSTEM.format(seniority=job.seniority),
            prompts.PROJECTS_USER.format(
                title=job.title,
                niche=job.niche,
                seniority=job.seniority,
                skills="\n".join(f"- {s.name}: {s.tier}" for s in skills),
                gaps="\n".join(f"- {s.name} (tier {s.tier}): {s.requirement}" for s in skills if s.tier < 3)
                or "\n".join(f"- {s.name} (tier 3): go deeper, at production level" for s in skills),
                areas="; ".join(problem_areas(job.title, [s.name for s in skills])),
                existing=", ".join(existing[:40]) or "none found",
                stack="; ".join(stack)[:400] or "unknown",
            ),
            temperature=self.settings.projects_temperature,
            task="projects",
        )
        skill_names = {_norm(s.name): s.name for s in skills}
        gaps = [s.name for s in skills if s.tier < 3] or [s.name for s in skills]
        existing_norm = [_norm(title) for title in existing]
        projects: list[Project] = []
        for idea in ideas.projects:
            title_norm = _norm(idea.title)
            if any(difflib.SequenceMatcher(None, title_norm, other).ratio() > 0.85 for other in existing_norm):
                continue  # duplicates something the candidate already built
            tags = list(dict.fromkeys(skill_names[_norm(t)] for t in idea.tags if _norm(t) in skill_names))
            projects.append(
                Project(
                    title=idea.title,
                    tags=tags or gaps[:2],
                    duration=idea.duration,
                    description=idea.description,
                    steps=[step for step in idea.steps if step.strip()][:5],
                    proof=idea.proof.strip(),
                )
            )
        return projects[:3]

    # ---- 6. resources --------------------------------------------------------------------------

    def resources(self, niche: str, skills: list[Skill]) -> list[Resource]:
        catalog = self.db.get_static("resources") or []
        in_niche = [item for item in catalog if item.get("niche") == niche]
        pool = in_niche if len(in_niche) >= 2 else catalog
        gaps = " ".join(s.name + " " + s.requirement for s in skills if s.tier < 3) or niche
        ranked = [
            item for item, _ in BM25Index(pool, [f"{r['title']} {r['description']}" for r in pool]).search(gaps, k=3)
        ]
        for item in pool:  # top up with unranked niche resources
            if len(ranked) >= 3:
                break
            if item not in ranked:
                ranked.append(item)
        return [Resource(**{k: item[k] for k in ("title", "type", "description", "duration")}) for item in ranked]

    # ---- 7. jobs -------------------------------------------------------------------------------

    async def fetch_postings(self, state: RunState, job: JobUnderstanding, location: str, source: str) -> list[dict]:
        if source == "demo":
            state.warnings.append(DEMO_WARNING)
            return demo_postings(self.db, job.niche)
        query = job.title
        if location and location not in ("all", "Online"):
            query = f"{query} {location}"
        postings, warning = await search_jobs(query, self.client, self.db, self.settings, remote=location == "Online")
        if warning:
            state.warnings.append(warning)
        return postings

    async def rank_jobs(self, job: JobUnderstanding, skills: list[Skill], postings: list[dict]) -> list[Job]:
        if not postings:
            return []
        strengths = [s for s in skills if s.tier >= 2] or skills
        profile_query = " ".join(f"{s.name} {s.requirement}" for s in strengths) + f" {job.niche}"
        index = BM25Index(postings, [f"{p['title']} {p['title']} {p['description']}" for p in postings])
        top = [p for p, _ in index.search(profile_query, k=MAX_JOBS)]
        top += [p for p in postings if p not in top][: MAX_JOBS - len(top)]

        try:
            judgements = await self._judge_jobs(skills, top)
        except LLMUnavailable:
            # No model: readiness from your strengths alone, then the same caps (years, senior titles).
            judgements = JobJudgements(jobs=[{"index": i, "tier": 2} for i in range(len(top))])
        tiers = {j.index: j.tier for j in judgements.jobs if 0 <= j.index < len(top)}
        jobs = [
            Job.model_validate(
                {
                    **p,
                    "description": clean_description(p["description"]),
                    "tier": cap_job_tier(tiers.get(i, 1), p, skills),
                }
            )
            for i, p in enumerate(top)
        ]
        return sorted(jobs, key=lambda j: j.tier, reverse=True)

    async def _judge_jobs(self, skills: list[Skill], top: list[dict]) -> JobJudgements:
        return await self.llm.structured(
            JobJudgements,
            prompts.JOBS_SYSTEM,
            prompts.JOBS_USER.format(
                skills="\n".join(f"- {s.name}: {s.tier}" for s in skills),
                postings="\n\n".join(
                    f"[{i}] {p['title']} at {p['company']}"
                    + (f" (requires {y}+ years of experience)" if (y := required_years(p["description"])) else "")
                    + f"\n{clip(p['description'], 1200)}"
                    for i, p in enumerate(top)
                ),
            ),
            task="rank_jobs",
        )
