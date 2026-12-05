"""Shared data shapes.

Every parser outputs a `SourceProfile`. Downstream code (merging, scoring) never
needs to know which platform the data came from.
"""

from typing import Literal

from pydantic import BaseModel, Field


# code: in a repo/notebook/model · work: a job on the resume · project: a project/paper/dataset
# answers: upvoted Stack Overflow answers · competition: competitive programming results
# listed: a resume skills list · mention: website/bio text · inferred: implied by another skill
DEGREE_NAMES = {1: "diploma/associate", 2: "bachelor's", 3: "master's", 4: "PhD"}

EvidenceKind = Literal["code", "work", "project", "answers", "competition", "listed", "mention", "inferred"]
DEMONSTRATED_KINDS = {"code", "work", "project", "answers", "competition"}  # used for real, not just claimed


class Evidence(BaseModel):
    source: str  # "github" | "website" | "resume" | "inferred"
    kind: EvidenceKind
    detail: str  # human-readable: "repo kv-store (Rust, 87% of code, 42★)"
    weight: float  # how strongly this demonstrates the skill (0..1-ish)
    via: str | None = None  # for inferred evidence: the skill it was inferred from
    url: str | None = None  # where to see it: a repository, notebook, answers, web page or profile
    location: str | None = None  # where it is, for people: "Resume › Experience › Data Analyst | Acme"
    quote: str | None = None  # the exact text that shows the skill, e.g. the resume line


class Project(BaseModel):
    name: str
    source: str
    description: str | None = None
    url: str | None = None
    skills: list[str] = Field(default_factory=list)
    stars: int = 0
    last_updated: str | None = None


class Experience(BaseModel):
    header: str  # the line(s) the dates were found on: title / company
    start: str | None = None  # "2021-03"
    end: str | None = None  # "2023-06" or "present"
    years: float | None = None
    skills: list[str] = Field(default_factory=list)


class SourceProfile(BaseModel):
    """What one parser learned from one source."""

    source: str
    identifier: str  # username, URL or filename
    skills: dict[str, list[Evidence]] = Field(default_factory=dict)
    projects: list[Project] = Field(default_factory=list)
    experience: list[Experience] = Field(default_factory=list)
    education_level: int | None = None  # 1 associate, 2 bachelor, 3 master, 4 PhD
    total_years_experience: float | None = None
    links: dict[str, str] = Field(default_factory=dict)  # other profiles found
    stats: dict[str, float | int | str] = Field(default_factory=dict)
    warnings: list[str] = Field(default_factory=list)
    # resume text by section, for AI mode only; never returned by the API
    raw_sections: dict[str, list[str]] = Field(default_factory=dict, exclude=True)
    # full texts already fetched (e.g. READMEs) for the /api RAG pipeline: dicts with the fields of
    # app.scrapers.base.Document; never returned by the API
    documents: list[dict] = Field(default_factory=list, exclude=True)


class SkillStrength(BaseModel):
    skill: str
    category: str
    strength: float  # 0..1, from the summed evidence
    level: Literal["strong", "moderate", "weak"]
    evidence: list[Evidence]


class Profile(BaseModel):
    """All sources merged."""

    sources: list[str]
    skills: list[SkillStrength]
    projects: list[Project]
    experience: list[Experience]
    education_level: int | None = None
    total_years_experience: float | None = None
    links: dict[str, str] = Field(default_factory=dict)
    warnings: list[str] = Field(default_factory=list)
    raw_sections: dict[str, list[str]] = Field(default_factory=dict, exclude=True)  # see SourceProfile


class JobRequirements(BaseModel):
    title: str | None = None
    required_skills: list[str] = Field(default_factory=list)
    required_any: list[list[str]] = Field(default_factory=list)  # "Go or Java": one of each group
    preferred_skills: list[str] = Field(default_factory=list)
    min_years: float | None = None
    seniority: str | None = None
    education_level: int | None = None
    education_flexible: bool = True  # "or equivalent experience"
    derived_from: Literal["description", "title_template", "description+template"] = "description"
    read_by: Literal["rules", "ai"] = "rules"
    not_analysed: list[str] = Field(default_factory=list)  # requirements left out: not coding skills
    warnings: list[str] = Field(default_factory=list)


class SkillMatch(BaseModel):
    skill: str  # a skill, or "Go or Java" for an alternatives group
    required: bool
    status: Literal["strong", "moderate", "weak", "missing"]
    strength: float
    evidence: list[Evidence] = Field(default_factory=list)
    reason: str | None = None  # AI mode: why this level, in one sentence


class ComponentScore(BaseModel):
    score: float  # 0..1
    weight: float  # share of the overall score after re-normalising
    explanation: str


class NextStep(BaseModel):
    skill: str | None  # the skill this addresses (None for e.g. experience)
    priority: Literal["high", "medium", "stretch"]
    title: str  # "Build a web scraper"
    why: str  # one sentence tied to this posting
    how: str  # concrete action
    effort: str  # "weekend" | "1–2 weeks" | "2–4 weeks" | "ongoing"


class Narrative(BaseModel):
    """The report in plain language: paragraphs a person can read, no markdown."""

    headline: str
    summary: str
    strengths: str
    gaps: str
    next_steps: list[NextStep]
    how_scored: str


class Tutorial(BaseModel):
    title: str
    url: str
    languages: list[str]
    category: str  # build-your-own-x category: "Database", "Shell"...


class ProjectIdea(BaseModel):
    """AI mode: a project tailored to this job and to what the person has already built."""

    difficulty: Literal["easy", "medium", "hard"]
    title: str
    skills: list[str]  # the job's skills it shows
    why: str
    steps: list[str]
    effort: str
    builds_on: str | None = None  # one of the person's existing projects, if it extends one
    tutorials: list[Tutorial] = Field(default_factory=list)  # from build-your-own-x


class AIUsage(BaseModel):
    calls: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    providers: dict[str, str] = Field(default_factory=dict)  # step → "provider/model" that answered it
    cached: list[str] = Field(default_factory=list)  # steps answered from the cache (no call, no tokens)


class Analysis(BaseModel):
    """How this report was made."""

    requested_mode: Literal["rules", "ai"] = "rules"
    mode: Literal["rules", "ai", "mixed"] = "rules"  # mixed: some AI steps fell back to rules
    ai_steps: list[str] = Field(default_factory=list)  # done by AI: "read_job", "judge_evidence", "project_ideas"
    warnings: list[str] = Field(default_factory=list)
    usage: AIUsage | None = None


class Bonus(BaseModel):
    """Nice-to-have skills add points on top of the score; missing ones never lower it."""

    points: float  # added to the score
    max_points: int
    earned: list[str]  # nice-to-haves that gave points, strongest first
    explanation: str


class FitReport(BaseModel):
    overall_score: int  # 0..100
    verdict: Literal["strong fit", "partial fit", "weak fit"]
    components: dict[str, ComponentScore]
    skill_matches: list[SkillMatch]
    strengths: list[str]
    gaps: list[str]
    recommendations: list[str]  # one line per next step: "title: how"
    narrative: Narrative
    bonus: Bonus | None = None  # None when the posting has no nice-to-haves, or only nice-to-haves
    project_ideas: list[ProjectIdea] = Field(default_factory=list)  # AI mode only
    analysis: Analysis = Field(default_factory=Analysis)
    job: JobRequirements
    profile: Profile
