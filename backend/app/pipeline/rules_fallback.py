"""When every AI model fails (quotas used up, outages), the analysis still finishes: the rules engine (/v1's
rules mode: app/job.py + app/scoring.py) scores the profile, and its FitReport is converted to the frontend's
skills and projects. The result carries a warning saying the AI models were unavailable.

Tiers: strong → 3, moderate → 2, weak or missing → 1. "Weak" means the skill was only listed or mentioned
(a resume skills list, a bio), which the AI path would also not count as evidence of use.
"""

import re

from app.job import parse_job
from app.models import Evidence as RuleEvidence
from app.models import FitReport, Profile
from app.pipeline.documents import SOURCE_NAMES
from app.pipeline.result import Evidence, Project, Skill
from app.scoring import merge_profiles, score_fit

FALLBACK_WARNING = ("The AI models were unavailable, so this analysis used the rule-based matcher: skills are "
                    "matched by keywords and project ideas are generic. Try again later for a full analysis.")
TIERS = {"strong": 3, "moderate": 2, "weak": 1, "missing": 1}
COVERAGE = {
    "strong": "Shown in several pieces of your work",
    "moderate": "Shown in your work, but in only one place",
    "weak": "Only listed or mentioned by you, not shown in your work",
    "missing": "No matching evidence",
}
KIND_NAMES = {"code": "repo-stats", "work": "resume", "project": "project-page", "answers": "answer",
              "competition": "stats", "listed": "resume", "mention": "profile", "inferred": "profile"}
SENIORITY = {"intern": "entry", "junior": "entry", "mid": "mid", "senior": "senior", "lead": "senior",
             "staff": "senior", "principal": "senior"}
MAX_EVIDENCE = 3


def title_and_description(job_text: str, title_hint: str | None = None) -> tuple[str, str]:
    """The title is the user's role when they typed only a role, else the posting's first line."""
    first = next((line.strip() for line in job_text.splitlines() if line.strip()), "")
    title = title_hint or re.split(r"\s+[—–|-]\s+|\s*\(", first)[0].strip()[:200] or "the role"
    return title, job_text if job_text.strip() != title else ""


def _evidence(items: list[RuleEvidence]) -> list[Evidence]:
    out: list[Evidence] = []
    seen: set[str] = set()
    for ev in sorted(items, key=lambda e: -e.weight):
        key = ev.url or ev.location or ev.detail
        if key in seen or ev.source == "inferred":
            continue
        seen.add(key)
        out.append(Evidence(source=SOURCE_NAMES.get(ev.source, ev.source.title()), label=ev.detail,
                            url=ev.url or "", snippet=ev.quote or ev.location or ev.detail,
                            note=ev.location or "", kind=KIND_NAMES.get(ev.kind, "profile")))
        if len(out) == MAX_EVIDENCE:
            break
    return out


def report_to_result(report: FitReport) -> tuple[list[Skill], list[Project]]:
    steps_by_skill: dict[str, list[str]] = {}
    for step in report.narrative.next_steps:
        if step.skill:
            steps_by_skill.setdefault(step.skill, []).append(f"{step.title}: {step.how}")
    skills = []
    for m in report.skill_matches:
        names = m.skill.split(" or ")
        skills.append(Skill(
            name=m.skill,
            tier=TIERS[m.status],
            requirement=f"{'The job asks for' if m.required else 'Nice to have:'} {m.skill}.",
            coverage=m.reason or COVERAGE[m.status],
            evidence=_evidence(m.evidence) if m.status != "missing" else [],
            next_steps=next((steps_by_skill[n] for n in names if n in steps_by_skill), [])[:3],
        ))
    projects = [
        Project(title=step.title, tags=[step.skill] if step.skill else [], duration=step.effort,
                description=step.why, steps=[step.how], proof="")
        for step in report.narrative.next_steps if step.skill and step.priority in ("high", "stretch")
    ][:3]
    return skills, projects


def rules_assessment(profile: Profile | None, title: str, description: str) -> tuple[list[Skill], list[Project], str]:
    """(skills, projects, seniority) from the rules engine."""
    job = parse_job(title, description or None)
    report = score_fit(profile or merge_profiles([]), job)
    skills, projects = report_to_result(report)
    return skills, projects, SENIORITY.get(job.seniority or "", "entry")
