"""Merge source profiles and score them against a target job.

Design goals: every number is explainable, the LLM-free baseline is deterministic,
and the overall score is assembled in code from separately-reported components.
"""

import math
from dataclasses import dataclass, field

from app.models import (DEMONSTRATED_KINDS, Bonus, ComponentScore, Evidence, FitReport, JobRequirements, Profile,
                        SkillMatch, SkillStrength, SourceProfile)
from app.narrative import build_narrative
from app.skills import category, implied_by

STRONG, MODERATE = 0.6, 0.3
# Coding only: years of experience and degrees are not scored (the tool finds coding gaps, not a verdict on
# the person). Skills and projects keep their earlier 5:2 balance.
WEIGHTS = {"skills": 0.7, "projects": 0.3}
BONUS_MAX = 10  # points nice-to-haves can add on top; missing ones never lower the score
LEVEL_STRENGTH = {"strong": 0.8, "moderate": 0.45, "weak": 0.2, "missing": 0.0}  # AI levels → strength


@dataclass
class Judgment:
    """AI mode: how well the evidence covers one requirement. Checked against the evidence before use."""

    level: str  # strong | moderate | weak | missing
    shown: bool  # used in real work, not just listed
    reason: str
    evidence: list[Evidence] = field(default_factory=list)
    projects: list[str] = field(default_factory=list)  # names of the person's projects it cited

    @property
    def strength(self) -> float:
        return LEVEL_STRENGTH[self.level]


def strength_of(evidence: list[Evidence]) -> float:
    return 1 - math.exp(-sum(e.weight for e in evidence))


def level_of(strength: float) -> str:
    return "strong" if strength >= STRONG else "moderate" if strength >= MODERATE else "weak"


def merge_profiles(parts: list[SourceProfile]) -> Profile:
    direct: dict[str, list[Evidence]] = {}
    for p in parts:
        for skill, evs in p.skills.items():
            direct.setdefault(skill, []).extend(evs)

    # Inferred evidence: Django ⇒ some Python. Keep only the best inference per target
    # so ten Python libraries don't add up to "expert Python".
    inferred: dict[str, Evidence] = {}
    for skill, evs in direct.items():
        total = sum(e.weight for e in evs)
        used = any(e.kind in DEMONSTRATED_KINDS for e in evs)
        for target, mult in implied_by(skill).items():
            w = min(0.6, total * mult)
            if w > (inferred[target].weight if target in inferred else 0):
                inferred[target] = Evidence(
                    source="inferred", kind="inferred", via=skill, weight=round(w, 3),
                    detail=f"implied by {skill}" + (" (used in real work)" if used else ""),
                    location=f"implied by your {skill} evidence",
                )

    skills = []
    for skill in set(direct) | set(inferred):
        evs = sorted(direct.get(skill, []) + ([inferred[skill]] if skill in inferred else []), key=lambda e: -e.weight)
        s = strength_of(evs)
        skills.append(SkillStrength(skill=skill, category=category(skill), strength=round(s, 3),
                                    level=level_of(s), evidence=evs[:6]))
    skills.sort(key=lambda s: -s.strength)

    years = [p.total_years_experience for p in parts if p.total_years_experience is not None]
    edu = [p.education_level for p in parts if p.education_level]
    links: dict[str, str] = {}
    for p in parts:
        links.update({k: v for k, v in p.links.items() if k not in links})
    return Profile(
        sources=[f"{p.source}:{p.identifier}" for p in parts],
        skills=skills,
        projects=[pr for p in parts for pr in p.projects],
        experience=[e for p in parts for e in p.experience],
        education_level=max(edu) if edu else None,
        total_years_experience=max(years) if years else None,
        links=links,
        warnings=[w for p in parts for w in p.warnings],
        raw_sections=next((p.raw_sections for p in parts if p.raw_sections), {}),
    )


def _demonstrated(skill: str, by_skill: dict[str, SkillStrength], _depth: int = 0) -> bool:
    """Shown in real work (code, a job, a project, a paper) rather than just listed.
    Inferred evidence counts if the skill it came from was demonstrated (PostgreSQL at work ⇒ SQL)."""
    s = by_skill.get(skill)
    if not s or _depth > 3:
        return False
    return any(
        e.kind in DEMONSTRATED_KINDS or (e.kind == "inferred" and e.via and _demonstrated(e.via, by_skill, _depth + 1))
        for e in s.evidence
    )


def score_fit(profile: Profile, job: JobRequirements, judgments: dict[str, Judgment] | None = None) -> FitReport:
    """`judgments` (AI mode) maps a requirement label ("Python", "Go or Java") to the AI's judgment; it replaces
    the rule-based match for that requirement. The score formula is the same either way."""
    by_skill = {s.skill: s for s in profile.skills}
    judgments = judgments or {}

    def match(names: list[str], required: bool) -> tuple[SkillMatch, str]:
        """Match one skill, or the best member of an alternatives group. Returns (match, best member)."""
        best = max(names, key=lambda n: by_skill[n].strength if n in by_skill else -1)
        if j := judgments.get(" or ".join(names)):
            return SkillMatch(skill=" or ".join(names), required=required, status=j.level, strength=j.strength,
                              evidence=j.evidence[:3], reason=j.reason), best
        s = by_skill.get(best)
        return SkillMatch(
            skill=" or ".join(names), required=required,
            status=s.level if s else "missing", strength=s.strength if s else 0.0,
            evidence=s.evidence[:3] if s else [],
        ), best

    req_items = [match([n], True) for n in job.required_skills] + [match(g, True) for g in job.required_any]
    pref_items = [match([n], False) for n in job.preferred_skills]
    req = [m for m, _ in req_items]
    pref = [m for m, _ in pref_items]
    matches = req + pref
    best_of = {m.skill: b for m, b in req_items + pref_items}
    shown = {m.skill: m.status != "missing" and (judgments[m.skill].shown if m.skill in judgments
                                                  else _demonstrated(best_of[m.skill], by_skill))
             for m in matches}
    credit = lambda ms: sum(min(1.0, m.strength / STRONG) for m in ms) / len(ms)  # noqa: E731

    comps: dict[str, tuple[float, str]] = {}

    # Skills: the required ones. Nice-to-haves are a bonus on top (below), unless they're all the posting has.
    base = req or pref
    if base:
        have = sum(m.status != "missing" for m in base)
        kind = "required" if req else "nice-to-have"
        comps["skills"] = (credit(base), f"{have}/{len(base)} {kind} skills found; credit scales with evidence "
                                         f"strength")

    # Projects: relevant work + required skills shown in real work (not just listed)
    job_skills = set(job.required_skills) | set(job.preferred_skills) | {s for g in job.required_any for s in g}
    cited = {name for j in judgments.values() for name in j.projects}
    relevant = [p for p in profile.projects if job_skills & set(p.skills) or p.name in cited]
    if job_skills:
        n_demo = sum(shown[m.skill] for m in req)
        demo_ratio = n_demo / len(req) if req else 0.5
        pr = 0.5 * min(1.0, len(relevant) / 3) + 0.5 * demo_ratio
        n_rel = len(relevant)
        comps["projects"] = (pr, f"{n_rel} {'project uses' if n_rel == 1 else 'projects use'} the job's skills; "
                                 f"{n_demo}/{len(req)} required "
                                 f"skills are shown in code, jobs or projects rather than only listed")

    total_w = sum(WEIGHTS[k] for k in comps) or 1
    components = {
        k: ComponentScore(score=round(v, 3), weight=round(WEIGHTS[k] / total_w, 3), explanation=why)
        for k, (v, why) in comps.items()
    }
    overall = sum(c.score * c.weight for c in components.values()) * 100

    bonus = None
    if req and pref:
        points = round(BONUS_MAX * credit(pref), 1)
        earned = sorted((m for m in pref if m.status != "missing"), key=lambda m: -m.strength)
        level = {"strong": "strong", "moderate": "some evidence", "weak": "light evidence"}
        bonus = Bonus(points=points, max_points=BONUS_MAX, earned=[m.skill for m in earned],
                      explanation=(f"+{points:g} for nice-to-haves you show: "
                                   + ", ".join(f"{m.skill} ({level[m.status]})" for m in earned)) if earned
                      else f"None of the {len(pref)} nice-to-haves show yet; each one you show adds points")
        overall = min(100.0, overall + points)

    warnings = list(job.warnings)
    missing_req = [m for m in req if m.status == "missing"]
    if req and len(missing_req) / len(req) > 0.5 and overall >= 50:
        overall = 49
        warnings.append("Score capped below 50: more than half of the required skills are missing")
    if not comps:
        warnings.append("Nothing to compare: the job has no recognisable skills or requirements")
    job = job.model_copy(update={"warnings": warnings})

    overall_i = round(overall)
    verdict = "strong fit" if overall_i >= 75 else "partial fit" if overall_i >= 50 else "weak fit"

    # Strengths: strong AND shown in real work
    strengths = []
    for m in sorted((m for m in matches if m.status == "strong" and shown[m.skill]),
                    key=lambda m: (not m.required, -m.strength))[:5]:
        e = next((e for e in m.evidence if e.kind != "inferred"), m.evidence[0])
        strengths.append(f"{best_of[m.skill]}: {e.detail}")

    # Gaps (short list form), most important first
    gaps = []
    for m in missing_req:
        gaps.append(f"Missing required skill: {m.skill}")
    for m in req:
        if m.status != "missing" and not shown[m.skill]:
            gaps.append(f"{m.skill} is only listed or mentioned, not shown in code, a job or a project")
        elif m.status == "weak":
            gaps.append(f"{m.skill}: only light evidence so far")
    missing_pref = [m.skill for m in pref if m.status == "missing"]
    if missing_pref:
        gaps.append("Nice-to-haves not shown yet (they'd add bonus points): " + ", ".join(missing_pref[:6]))

    narrative = build_narrative(
        job, profile, overall_i, verdict, req, pref, best_of, shown,
        {k: (c.score, c.weight, c.explanation) for k, c in components.items()}, bonus,
    )
    return FitReport(
        overall_score=overall_i, verdict=verdict, components=components, skill_matches=matches,
        strengths=strengths, gaps=gaps, recommendations=[f"{st.title}: {st.how}" for st in narrative.next_steps],
        narrative=narrative, bonus=bonus, job=job, profile=profile,
    )
