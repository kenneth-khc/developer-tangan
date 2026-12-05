"""Structured outputs the LLM must return. Passed to Ollama as a JSON schema (`format`), then validated.
Keep these flat and small: a 7B model follows simple schemas far more reliably."""

from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, Field

# Small models sometimes answer 0 or 4; clamp rather than fail the whole call.
TierInt = Annotated[int, AfterValidator(lambda value: max(1, min(3, value)))]


class Requirement(BaseModel):
    name: str = Field(description="Short skill name, 1-4 words, e.g. 'Model deployment'")
    requirement: str = Field(description="One sentence: what the job needs for this skill")
    level: Literal["core", "specialised"]
    keywords: list[str] = Field(description="4-8 search keywords incl. tools, libraries, synonyms")


class JobUnderstanding(BaseModel):
    title: str = Field(description="The role's own title from the input, without Senior/Junior/Lead")
    niche: str = Field(description="Exactly one of the allowed niches")
    seniority: Literal["entry", "mid", "senior"]
    requirements: list[Requirement] = Field(description="4 to 6 distinct requirements")


class Citation(BaseModel):
    chunk_id: str = Field(description="An id like 'c12' from the evidence list")
    note: str = Field(description="One sentence to the developer ('you'): what relevant work this chunk shows")


class SkillJudgement(BaseModel):
    number: int = Field(description="The requirement number from the prompt")
    tier: TierInt = Field(description="3 = strong evidence, 2 = partial evidence, 1 = no real evidence")
    coverage: str = Field(description="Max 14 words to 'you': what is shown and the SPECIFIC thing missing")
    citations: list[Citation] = Field(default_factory=list)
    next_steps: list[str] = Field(
        default_factory=list,
        description="Up to 3 concrete actions to reach tier 3: '<specific missing piece>: <what to build or show, and "
        "where>'. Empty when nothing is missing.",
    )


class SkillJudgements(BaseModel):
    skills: list[SkillJudgement] = Field(min_length=1, description="One entry per requirement, in order")


class ProjectIdea(BaseModel):
    title: str
    tags: list[str] = Field(description="Skill names (from the given list) this project builds")
    duration: str = Field(description="Between 1 and 4 weeks")
    description: str = Field(description="Max 30 words to 'you': the problem it solves and who would use it")
    steps: list[str] = Field(description="3 or 4 short instructions naming concrete tools and files")
    proof: str = Field(default="", description="What an employer can check when it is done, and which skill it proves")


class ProjectIdeas(BaseModel):
    projects: list[ProjectIdea]


class JobJudgement(BaseModel):
    index: int
    tier: TierInt = Field(description="3 = ready to apply, 2 = nearly ready, 1 = stretch role")


class JobJudgements(BaseModel):
    jobs: list[JobJudgement]
