"""AI mode: a cloud model reads the job, judges the evidence, and suggests projects.

Which model is used is configuration, not code: see app/llm/config.py (LLM_PROVIDERS). The default
setup uses free tiers, and AI mode is off when no provider is configured.

Code still fetches every fact (repos, ratings, resume lines) and computes the score with the
same formula as rules mode. The model only makes the judgement calls the rules are bad at, and
each answer is checked before it is used:
  - read_job:        each requirement must quote words that are really in the posting
  - judge_evidence:  each judgement must cite evidence IDs that exist, or it counts as missing
  - project_ideas:   tutorials must come from the bundled build-your-own-x catalog

If every provider fails for a step (no key, free quota used up, invalid answer), AIError is
raised and the caller uses the rules for that step.
"""

import hashlib
import json
import os
import pathlib
import re
import time
from collections import OrderedDict
from typing import Literal

import httpx
from pydantic import BaseModel

from app.llm import Chain, ChainError, JsonRequest, load_chains
from app.models import (DEGREE_NAMES, DEMONSTRATED_KINDS, AIUsage, Evidence, FitReport, JobRequirements, Profile,
                        ProjectIdea, Tutorial)
from app.job import keep_coding_only
from app.parsers.resume import SECTION_KIND, clean_line, line_locations
from app.scoring import Judgment
from app.skills import SKILLS, category, extract_skills, is_coding

CATALOG_PATH = pathlib.Path(__file__).parent / "data" / "build_your_own_x.json"
# Free tiers have small per-request budgets (Groq: 8K tokens a minute), so prompts are kept compact.
# About 4 characters per token.
MAX_PROMPT_CHARS = int(os.getenv("LLM_MAX_PROMPT_CHARS", "14000"))
MAX_TUTORIALS = 25


class AIError(Exception):
    pass


def _norm(text: str) -> str:
    return re.sub(r"[\W_]+", " ", text.lower()).strip()


def _clean_skill(name: str) -> str | None:
    """Use the taxonomy's spelling when the name is a known skill or alias ("sklearn" -> scikit-learn);
    otherwise keep the model's name, so skills outside the taxonomy still count."""
    name = re.sub(r"\s+", " ", name).strip(" .,;:")
    if not name or len(name) > 60:
        return None
    if exact := _BY_LOWER.get(name.lower()):
        return exact
    hits = extract_skills(name)
    return next(iter(hits)) if len(hits) == 1 and len(name.split()) <= 2 else name


_BY_LOWER = {s.name.lower(): s.name for s in SKILLS}


# ---------- what the model must return ----------

class _Req(BaseModel):
    skill: str
    alternatives: list[str]
    quote: str
    coding: bool  # only coding skills are analysed; the rest are named as "not analysed"


class _JobOut(BaseModel):
    required: list[_Req]
    preferred: list[_Req]
    min_years: float | None
    seniority: Literal["intern", "junior", "mid", "senior", "lead", "staff"] | None
    education: Literal["none", "diploma", "bachelor", "master", "phd"]
    education_flexible: bool
    student_role: bool


class _Judged(BaseModel):
    requirement: str
    level: Literal["strong", "moderate", "weak", "missing"]
    shown_in_real_work: bool
    evidence_ids: list[str]
    reason: str


class _JudgeOut(BaseModel):
    judgments: list[_Judged]


class _Idea(BaseModel):
    difficulty: Literal["easy", "medium", "hard"]
    title: str
    skills: list[str]
    why: str
    steps: list[str]
    effort: Literal["weekend", "1–2 weeks", "2–4 weeks", "1–2 months", "2–3 months"]
    builds_on: str | None
    tutorial_ids: list[str]


TIERS = ("easy", "medium", "hard")


class _IdeasOut(BaseModel):
    ideas: list[_Idea]


# ---------- prompts ----------

SKILL_NAMES = ", ".join(s.name for s in SKILLS)

JOB_SYSTEM = f"""You read job postings for a career tool used mostly by computer science students and new graduates.
Turn the posting into structured requirements.

How to read it:
- required: what the posting says the candidate must have, or what the core duties clearly need even when not
  phrased as a requirement ("you will build dashboards in Power BI" makes Power BI required).
- preferred: anything marked as a plus, bonus, nice to have, preferred, "familiarity with", "interest in" or
  "exposure to".
- Name each skill with the matching name from this list when one fits, spelled exactly the same:
  {SKILL_NAMES}.
  Otherwise use a short standard name (e.g. "Stakeholder Communication", "ETL"). One skill per item: split
  "Python/SQL" into two items. Leave out benefits and vague traits (hard-working, passionate).
- coding: this tool analyses coding skills only. true for programming languages, frameworks, libraries,
  databases, cloud and DevOps tools, data engineering and ML tooling, computer science concepts (algorithms,
  system design, networking, security), testing and automation scripting. false for everything else: spoken
  languages (English, Mandarin), soft skills (communication, teamwork, leadership), business or domain
  knowledge (accounting, supply chain), office and BI tools (Excel, Power BI, Tableau), maths and statistics,
  research, and ways of working (Agile, Scrum). List every such requirement too, with coding false: the
  candidate is told which requirements were not analysed, so leaving them out hides them.
- alternatives: other skills that would satisfy the same requirement ("Java or Go" -> skill "Java",
  alternatives ["Go"]). Empty when there are none.
- quote: copy the exact words from the posting (3-12 words) that the item comes from. Items without a real
  quote will be thrown away, so never paraphrase it.
- min_years: the minimum years of experience asked for, or null if not stated.
- seniority: from the title and wording; null if unclear.
- education: the minimum degree asked for ("none" if not stated). education_flexible is true when the posting
  accepts equivalent experience or doesn't insist on the degree.
- student_role: true when the role is for current students (internships, placements, "currently pursuing")."""

JUDGE_SYSTEM = """You assess how well a candidate's evidence covers each requirement of a job, for a career tool
used mostly by computer science students. You are given the requirements and a numbered list of evidence that
was read from the candidate's resume, code repositories and other profiles.

For every requirement return one judgement:
- level: strong (clearly used in substantial or repeated real work), moderate (used for real at least once),
  weak (only listed, mentioned, or very light use), missing (nothing relevant).
- Judge what the evidence shows, not keywords. A repository description, a resume bullet describing work done,
  or answers and contest results count as real use. A skills-list entry alone is weak. Related skills count
  when they genuinely transfer (PostgreSQL work shows SQL; Flask work shows Python and REST APIs), and say so.
- shown_in_real_work: true only if a cited item shows the skill used in a job, project, repository, answer or
  contest, not only listed.
- evidence_ids: the IDs of the items you relied on (e.g. "R12", "P3"). Cite only IDs from the list. A level
  other than missing with no valid IDs will be treated as missing.
- reason: one plain sentence for the candidate, naming the evidence ("Your resume describes cleaning sales
  data with Python and Pandas at Acme"). Address them as "you". No markdown."""


def _catalog_lines(items: list[dict]) -> str:
    return "\n".join(f"{i['id']} | {i['category']} | {'/'.join(i['languages'])} | {i['title']}" for i in items)


IDEAS_SYSTEM = """You suggest portfolio projects for a career tool used mostly by computer science students.
Given a target job, how the candidate matches it, and the projects they have already built, suggest exactly
three projects, one per difficulty:
- easy: a weekend project (effort "weekend"). Small and finishable in two days; shows the single most
  important gap, even if only at a basic level.
- medium: just enough to close the job's gaps (effort "1–2 weeks" or "2–4 weeks"). Covers the missing or weakly
  shown required skills, and no more than that: the smallest project that would make this candidate a credible
  applicant.
- hard: an overkill showcase (effort "1–2 months" or "2–3 months"). Goes well beyond the requirements: covers the
  required and preferred skills, plus production touches such as tests, deployment, monitoring or a real user,
  so it stands out against other applicants.
Each tier must be a different project, not the same one scaled up.

What makes a good suggestion:
- It closes the most important gaps for this specific job (missing or weakly shown required skills first),
  while using languages and tools the candidate already knows where possible.
- It produces something an employer can look at: a public repository with a README, a demo or measurable
  results. Name the deliverable in the steps.
- It is specific to the job's domain. "A price tracker that scrapes three e-commerce sites into PostgreSQL"
  beats "a web scraper".
- If one of the candidate's existing projects could be extended to show the missing skills, set builds_on to
  its exact name and describe the extension. Otherwise null.
- steps: 3-6 short, concrete steps in order.
- skills: the job's skills this project shows, spelled as in the job requirements.
- tutorial_ids: up to 2 IDs from the tutorial list in the message whose tutorial would genuinely help build
  this project. Use an empty list when nothing fits; never invent IDs.
- Write for the candidate ("you"), plain text, no markdown."""

# build-your-own-x categories → skills that make them relevant
CATEGORY_SKILLS = {
    "AI Model": {"Machine Learning", "Deep Learning", "LLMs", "NLP", "PyTorch"},
    "Neural Network": {"Machine Learning", "Deep Learning", "PyTorch", "TensorFlow", "Linear Algebra"},
    "Visual Recognition System": {"Computer Vision", "Machine Learning", "Deep Learning"},
    "Database": {"SQL", "PostgreSQL", "Databases", "Distributed Systems", "Data Structures"},
    "Search Engine": {"NLP", "Information Retrieval", "Web Scraping", "Elasticsearch"},
    "Web Server": {"Backend", "REST", "Networking", "Linux", "HTTP"},
    "Bot": {"Automation (RPA)", "Web Scraping", "REST", "Python"},
    "Command-Line Tool": {"Linux", "Bash", "Automation (RPA)"},
    "Docker": {"Docker", "Linux", "DevOps", "Kubernetes"},
    "Distributed Systems": {"Distributed Systems", "Kubernetes", "Kafka", "Go"},
    "Operating System": {"Operating Systems", "C", "Embedded Systems", "Assembly"},
    "Emulator / Virtual Machine": {"Computer Architecture", "C", "C++", "Embedded Systems"},
    "Processor": {"Computer Architecture", "Verilog", "FPGA"},
    "Network Stack": {"Networking", "C", "Linux"},
    "Front-end Framework / Library": {"JavaScript", "TypeScript", "React", "Frontend"},
    "Programming Language": {"Compilers", "Algorithms", "Data Structures"},
    "Regex Engine": {"Algorithms", "Compilers"},
    "Blockchain / Cryptocurrency": {"Blockchain", "Cryptography", "Distributed Systems"},
    "Git": {"Git", "Data Structures"},
    "3D Renderer": {"Computer Graphics", "Linear Algebra", "C++"},
    "Game": {"Game Development", "C++", "C#", "Unity"},
}


# Identical requests get the identical answer for this long (seconds; 0 turns the cache off). Models vary a
# little even at temperature 0, and a repeated analysis should not change its score.
CACHE_TTL = float(os.getenv("LLM_CACHE_TTL", "86400"))
CACHE_SIZE = 500


class AIEngine:
    """Runs the three AI steps through the configured provider chains (see app/llm/config.py)."""

    def __init__(self, client: httpx.AsyncClient | None = None, chains: dict | None = None):
        self.client = client or httpx.AsyncClient()
        if chains is None:
            chains, self.config_problems = load_chains(self.client)
        else:
            self.config_problems = []
        self.chains = chains
        self.runner = Chain()
        self._cache: OrderedDict[str, tuple[float, BaseModel, str]] = OrderedDict()
        self.catalog: list[dict] = json.loads(CATALOG_PATH.read_text())["items"]

    def available(self) -> bool:
        return any(self.chains.values())

    def describe(self) -> dict[str, list[str]]:
        return {task: [self.runner.label(p) for p in ps] for task, ps in self.chains.items()}

    async def _ask(self, task: str, system: str, user: str, schema: type[BaseModel], usage: AIUsage,
                   context: dict, max_tokens: int = 4096):
        chain = self.chains.get(task, [])
        key = hashlib.sha256(json.dumps([task, system, user, schema.__name__,
                                         [self.runner.label(p) for p in chain]]).encode()).hexdigest()
        if (hit := self._cache.get(key)) and hit[0] > time.monotonic():
            usage.providers[task] = hit[2]
            usage.cached.append(task)
            return hit[1].model_copy(deep=True)  # callers may not mutate the cached answer
        try:
            result, provider = await self.runner.run(
                chain,
                JsonRequest(task=task, system=system, user=user, schema=schema, max_tokens=max_tokens,
                            context=context))
        except ChainError as e:
            raise AIError(str(e)) from e
        usage.calls += 1
        usage.input_tokens += result.input_tokens
        usage.output_tokens += result.output_tokens
        usage.providers[task] = self.runner.label(provider)
        if CACHE_TTL > 0:
            self._cache[key] = (time.monotonic() + CACHE_TTL, result.data.model_copy(deep=True),
                                usage.providers[task])
            while len(self._cache) > CACHE_SIZE:
                self._cache.popitem(last=False)  # oldest first
        return result.data

    # ---- step 1: read the job ----

    async def read_job(self, title: str, description: str, usage: AIUsage) -> JobRequirements:
        text = description[:MAX_PROMPT_CHARS]
        out: _JobOut = await self._ask(
            "read_job", JOB_SYSTEM, f"<job_title>{title}</job_title>\n<job_posting>\n{text}\n</job_posting>",
            _JobOut, usage, {"title": title, "description": description}, max_tokens=3000)
        job = job_from_ai(out, title, description)
        if len(description) > MAX_PROMPT_CHARS:
            job.warnings.append(f"The posting is long, so the AI read only its first {MAX_PROMPT_CHARS:,} characters")
        return job

    # ---- step 2: judge the evidence ----

    async def judge(self, job: JobRequirements, profile: Profile, usage: AIUsage) -> dict[str, Judgment]:
        labels = requirement_labels(job)
        if not labels:
            return {}
        items = evidence_catalog(profile, MAX_PROMPT_CHARS)
        if not items:
            raise AIError("there was no evidence to judge")
        req_text = "\n".join(f"- {label} ({'required' if req else 'preferred'})" for label, req in labels)
        facts = []
        if profile.total_years_experience is not None:
            facts.append(f"Years of experience found on the resume: {profile.total_years_experience:g}")
        if profile.education_level:
            facts.append(f"Highest degree found: {DEGREE_NAMES[profile.education_level]}")
        user = (f"<job_title>{job.title}</job_title>\n<requirements>\n{req_text}\n</requirements>\n"
                f"<evidence>\n" + "\n".join(f"{i}: {text}" for i, (text, _, _) in items.items()) + "\n</evidence>"
                + (f"\n<facts>\n{chr(10).join(facts)}\n</facts>" if facts else ""))
        out: _JudgeOut = await self._ask("judge_evidence", JUDGE_SYSTEM, user, _JudgeOut, usage,
                                         {"labels": labels, "items": items})
        return judgments_from_ai(out, labels, items)

    # ---- step 3: project ideas ----

    def relevant_tutorials(self, report: FitReport, n: int = MAX_TUTORIALS) -> list[dict]:
        """The catalog has 383 tutorials; send only the ones that fit this person and job."""
        langs = {s.skill.lower() for s in report.profile.skills if category(s.skill) == "language"}
        wanted = {name for m in report.skill_matches for name in m.skill.split(" or ")}
        gaps = {name for m in report.skill_matches if m.status in ("missing", "weak") for name in m.skill.split(" or ")}

        def score(t: dict) -> float:
            cat = CATEGORY_SKILLS.get(t["category"], set())
            t_langs = {x.lower() for x in t["languages"]}
            return (3 * len(cat & gaps) + 1.5 * len(cat & wanted) + (2 if t_langs & langs else 0)
                    + (0.5 if "(any)" in t_langs else 0) - (0.5 if t["video"] else 0))

        ranked = sorted(self.catalog, key=lambda t: -score(t))
        return [t for t in ranked if score(t) > 0][:n] or ranked[:n]

    async def project_ideas(self, report: FitReport, usage: AIUsage) -> list[ProjectIdea]:
        job, profile = report.job, report.profile
        lines = [f"Target job: {job.title}"]
        for m in report.skill_matches:
            note = f" - {m.reason}" if m.reason else ""
            lines.append(f"- {m.skill} ({'required' if m.required else 'preferred'}): {m.status}{note}")
        known = [s.skill for s in profile.skills if s.level != "weak" and s.category in ("language", "framework",
                                                                                          "library", "tool")][:12]
        projects = [f"- {p.name} ({p.source}): {(p.description or '').strip()[:200]} "
                    f"[skills: {', '.join(p.skills[:8]) or 'unknown'}]" for p in profile.projects[:12]]
        tutorials = self.relevant_tutorials(report)
        user = ("<match>\n" + "\n".join(lines) + "\n</match>\n"
                f"<known_skills>{', '.join(known) or 'unknown'}</known_skills>\n"
                "<existing_projects>\n" + ("\n".join(projects) or "none") + "\n</existing_projects>\n"
                "<tutorials>\nid | category | languages | tutorial\n" + _catalog_lines(tutorials) + "\n</tutorials>")
        out: _IdeasOut = await self._ask("project_ideas", IDEAS_SYSTEM, user, _IdeasOut, usage,
                                         {"report": report, "tutorials": tutorials})
        return self.ideas_from_ai(out, report, tutorials)

    def ideas_from_ai(self, out: _IdeasOut, report: FitReport, offered: list[dict]) -> list[ProjectIdea]:
        by_id = {t["id"]: t for t in offered}  # only tutorials we actually showed the model
        names = {p.name.lower(): p.name for p in report.profile.projects}
        ideas, seen = [], set()
        for idea in out.ideas[:6]:
            if idea.difficulty in seen:  # one project per tier
                continue
            tutorials = [Tutorial(**{k: t[k] for k in ("title", "url", "languages", "category")})
                         for t in (by_id.get(i.strip()) for i in idea.tutorial_ids[:2]) if t]
            builds_on = names.get((idea.builds_on or "").strip().lower())
            skills = [s for s in (_clean_skill(x) for x in idea.skills) if s]
            steps = [s.strip() for s in idea.steps if s.strip()][:6]
            if not idea.title.strip() or not steps:
                continue
            seen.add(idea.difficulty)
            ideas.append(ProjectIdea(difficulty=idea.difficulty, title=idea.title.strip(), skills=skills,
                                     why=idea.why.strip(), steps=steps, effort=idea.effort, builds_on=builds_on,
                                     tutorials=tutorials))
        if not ideas:
            raise AIError("the AI suggested no usable projects")
        return sorted(ideas, key=lambda i: TIERS.index(i.difficulty))


# ---------- checking and converting the model's answers ----------

EDUCATION = {"none": None, "diploma": 1, "bachelor": 2, "master": 3, "phd": 4}


def job_from_ai(out: _JobOut, title: str, description: str) -> JobRequirements:
    source = _norm(f"{title}\n{description}")
    dropped = 0

    not_coding: list[str] = []

    def keep(r: _Req) -> list[str] | None:
        nonlocal dropped
        quote = _norm(r.quote)
        if len(quote) < 3 or quote not in source:
            dropped += 1
            return None
        names = [n for n in (_clean_skill(x) for x in [r.skill, *r.alternatives]) if n]
        # The taxonomy decides for skills it knows; the model decides for the rest.
        coding = [n for n in names if is_coding(n) is not False and (is_coding(n) or r.coding)]
        not_coding.extend(n for n in names if n not in coding)
        return list(dict.fromkeys(coding)) or None

    required, required_any, preferred = [], [], []
    for r in out.required:
        if names := keep(r):
            if len(names) == 1:
                required.append(names[0])
            else:
                required_any.append(names)
    taken = set(required) | {n for g in required_any for n in g}
    for r in out.preferred:
        if names := keep(r):
            preferred.extend(n for n in names if n not in taken)
    required = list(dict.fromkeys(required))
    preferred = list(dict.fromkeys(preferred))
    if not (required or required_any or preferred) and not not_coding:
        raise AIError("the AI found no requirements it could quote from the posting")

    warnings = []
    if dropped:
        warnings.append(f"{dropped} requirement(s) suggested by the AI were left out because their quoted "
                        "text isn't in the posting")
    education = None if out.student_role else EDUCATION[out.education]  # returned, not scored
    job = JobRequirements(
        title=title, required_skills=required, required_any=required_any, preferred_skills=preferred,
        min_years=out.min_years if out.min_years and out.min_years > 0 else None,
        seniority=out.seniority if out.seniority != "mid" else None,
        education_level=education, education_flexible=out.education_flexible,
        derived_from="description", read_by="ai", warnings=warnings,
    )
    # Non-coding skills the taxonomy finds in the posting are reported even if the model didn't list them.
    seen = set(not_coding) | set(required) | set(preferred) | {n for g in required_any for n in g}
    not_coding += [n for n in extract_skills(f"{title}\n{description}") if is_coding(n) is False and n not in seen]
    return keep_coding_only(job, not_coding)


def requirement_labels(job: JobRequirements) -> list[tuple[str, bool]]:
    """The labels score_fit uses for each requirement, with required=True/False."""
    return ([(s, True) for s in job.required_skills] + [(" or ".join(g), True) for g in job.required_any]
            + [(s, False) for s in job.preferred_skills])


_HF = re.compile(r"^(.*) \((model|Space|dataset|notebook)\)$")


def _project_evidence(p) -> Evidence:
    desc = f": {p.description.strip()[:160]}" if p.description else ""
    quote = " ".join(p.description.split())[:200] if p.description else None
    if p.source in ("github", "gitlab"):
        return Evidence(source=p.source, kind="code", detail=f"repo {p.name}{desc}", weight=0.5, url=p.url,
                        location=f"{'GitHub repo' if p.source == 'github' else 'GitLab project'} {p.name}",
                        quote=quote)
    if p.source in ("huggingface", "kaggle") and (m := _HF.match(p.name)):
        name, kind = m.groups()
        detail = f"Hugging Face {kind} {name}" if p.source == "huggingface" else f"Kaggle {kind} '{name}'"
        return Evidence(source=p.source, kind="code", detail=detail, weight=0.5, url=p.url, location=detail)
    location = f"Resume › Projects › {p.name}" if p.source == "resume" else f"{p.source} project {p.name}"
    return Evidence(source=p.source, kind="project", detail=f"project {p.name}{desc}", weight=0.5, url=p.url,
                    location=location, quote=quote)


_EMAIL = re.compile(r"[\w.+-]+@[\w-]+\.[\w.]+")
_PHONE = re.compile(r"\+?\d[\d\s().-]{7,}\d")


def redact(text: str) -> str:
    """Contact details never help a judgement, so they aren't sent to the model."""
    def phone(m: re.Match) -> str:  # 9+ digits: a phone number, not "2021 - 2023"
        return "[phone]" if sum(c.isdigit() for c in m.group()) >= 9 else m.group()

    return _PHONE.sub(phone, _EMAIL.sub("[email]", text))


def evidence_catalog(profile: Profile, budget: int = MAX_PROMPT_CHARS) -> dict[str, tuple[str, Evidence, str | None]]:
    """ID → (text shown to the model, the Evidence it becomes if cited, project name if it's a project).

    Kept within `budget` characters: about half for resume lines, then projects, then other evidence.
    The resume header (name, contact details) is never included."""
    resume, projects, other = [], [], []
    n = 0
    for sec, lines in profile.raw_sections.items():
        if sec == "header":
            continue
        for raw, location in zip(lines, line_locations(sec, lines)):
            line = redact(raw.strip().lstrip("-•*▪● ").strip())
            if len(line) < 3:
                continue
            n += 1
            kind = SECTION_KIND.get(sec, "listed")
            resume.append((f"R{n}", f"resume [{sec}] {line[:240]}",  # what the model sees is unchanged
                           Evidence(source="resume", kind=kind, detail=f"resume {sec}: {line[:200]}", weight=0.5,
                                    location=location, quote=clean_line(raw)[:200]), None))
    for n, p in enumerate(profile.projects[:30], 1):
        bits = [f"{p.source} project '{p.name}'"]
        if p.description:
            bits.append(redact(p.description.strip()[:200]))
        if p.skills:
            bits.append("tech: " + ", ".join(p.skills[:8]))
        if p.stars:
            bits.append(f"{p.stars} stars/likes")
        if p.last_updated:
            bits.append(f"updated {p.last_updated[:10]}")
        projects.append((f"P{n}", " | ".join(bits), _project_evidence(p), p.name))
    n = 0
    for s in profile.skills:
        for e in s.evidence:
            if e.kind == "inferred" or (e.source == "resume" and profile.raw_sections):
                continue  # resume lines are already listed verbatim; inferences are the model's job
            n += 1
            other.append((f"S{n}", f"{s.skill}: {e.source} ({e.kind}) {redact(e.detail)[:200]}", e, None))

    items: dict[str, tuple[str, Evidence, str | None]] = {}
    used = 0

    def take(group: list, limit: int) -> None:
        nonlocal used
        for key, text, ev, proj in group:
            if key in items:
                continue
            if used + len(text) + 6 > limit:
                break
            items[key] = (text, ev, proj)
            used += len(text) + 6

    take(resume, budget // 2)
    take(projects, budget * 4 // 5)
    take(other, budget)
    take(resume, budget)  # leftover room
    take(projects, budget)
    return items


def judgments_from_ai(out: _JudgeOut, labels: list[tuple[str, bool]],
                      items: dict[str, tuple[str, Evidence, str | None]]) -> dict[str, Judgment]:
    wanted = {label.lower(): label for label, _ in labels}
    result: dict[str, Judgment] = {}
    for j in out.judgments:
        label = wanted.get(j.requirement.strip().lower())
        if not label or label in result:
            continue
        cited = [items[i.strip().upper()] for i in j.evidence_ids if i.strip().upper() in items]
        level, reason = j.level, j.reason.strip()
        if level != "missing" and not cited:
            level, reason = "missing", reason + " (No evidence was cited, so this counts as missing.)"
        evidence = [ev for _, ev, _ in cited]
        shown = level != "missing" and j.shown_in_real_work and any(e.kind in DEMONSTRATED_KINDS for e in evidence)
        result[label] = Judgment(level=level, shown=shown, reason=reason,
                                 evidence=evidence if level != "missing" else [],
                                 projects=[p for _, _, p in cited if p] if level != "missing" else [])
    return result
