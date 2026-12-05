"""API and result models. The analysis result mirrors the shape the frontend renderers expect
(formerly MOCK.assessments.* in the old vanilla prototype's data.js), plus `seniority`.
"""

from typing import Literal

from pydantic import BaseModel, Field

Tier = Literal[1, 2, 3]
Seniority = Literal["entry", "mid", "senior"]


class Evidence(BaseModel):
    source: str
    label: str
    url: str
    snippet: str
    note: str
    # What the evidence is: code | config | repo (README and metadata) | resume | profile | notebook | ...
    kind: str = "page"


class Skill(BaseModel):
    name: str
    tier: Tier
    requirement: str
    coverage: str
    evidence: list[Evidence] = Field(default_factory=list)
    next_steps: list[str] = Field(default_factory=list)  # what to address to reach tier 3 (shown when expanded)


class Project(BaseModel):
    title: str
    tags: list[str]
    duration: str
    description: str
    steps: list[str]
    proof: str = ""  # what an employer can check when it is done, and which skill it proves


class Resource(BaseModel):
    title: str
    type: str
    description: str
    duration: str


class JobHighlight(BaseModel):
    title: str  # e.g. "Qualifications", "Responsibilities", "Benefits"
    items: list[str]


class Posting(BaseModel):
    """A live job posting (SerpAPI Google Jobs), as stored in the cache and shown in the UI."""

    title: str
    company: str
    location: str
    salary: str
    description: str  # cleaned: paragraphs separated by blank lines, bullets as "• "
    url: str = ""
    highlights: list[JobHighlight] = Field(default_factory=list)
    schedule: str = ""
    posted: str = ""
    via: str = ""
    remote: bool = False


class Job(Posting):
    tier: Tier


class AssessmentResult(BaseModel):
    title: str
    niche: str
    seniority: Seniority
    skills: list[Skill]
    projects: list[Project]
    resources: list[Resource]
    jobs: list[Job]


class StageStatus(BaseModel):
    key: str
    label: str
    state: Literal["pending", "running", "done"]


class AnalysisStatus(BaseModel):
    id: str
    status: Literal["queued", "running", "done", "error"]
    stage: str | None
    stage_label: str | None
    stages: list[StageStatus]
    warnings: list[str]
    error: str | None = None
    result: AssessmentResult | None = None


class AnalysisCreated(BaseModel):
    id: str
