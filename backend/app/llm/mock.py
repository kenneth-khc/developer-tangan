"""A free, offline stand-in for a model: answers built by simple rules from the same inputs.

Use it for demos, UI work and tests (LLM_PROVIDERS=mock). The answers have the right shape and pass the
same checks as a real model's, but they are not smarter than rules mode. Reports say when it was used.
"""

from app.llm.base import JsonRequest, JsonResult
from app.skills import extract_skills


class MockProvider:
    name = "mock"
    model = "rules-based"

    async def complete_json(self, req: JsonRequest) -> JsonResult:
        answer = getattr(self, f"_{req.task}")(**req.context)
        return JsonResult(req.schema.model_validate(answer))

    @staticmethod
    def _read_job(title: str, description: str) -> dict:
        from app.job import parse_job, split_lines

        job = parse_job(title, description)
        lines = split_lines(description)

        def quote(skill: str) -> str:
            line = next((ln for ln in lines if skill in extract_skills(ln)), None)
            return (line or title)[:120]

        def req(names: list[str]) -> dict:
            return {"skill": names[0], "alternatives": names[1:], "quote": quote(names[0]), "coding": True}

        return {
            "required": [req([s]) for s in job.required_skills] + [req(g) for g in job.required_any],
            "preferred": [req([s]) for s in job.preferred_skills],
            "min_years": job.min_years, "seniority": job.seniority if job.seniority in
            ("intern", "junior", "senior", "lead", "staff") else None,
            "education": {None: "none", 1: "diploma", 2: "bachelor", 3: "master", 4: "phd"}[job.education_level],
            "education_flexible": job.education_flexible,
            "student_role": any("current students" in w for w in job.warnings),
        }

    @staticmethod
    def _judge_evidence(labels: list[tuple[str, bool]], items: dict) -> dict:
        from app.models import DEMONSTRATED_KINDS

        out = []
        for label, _ in labels:
            names = label.split(" or ")
            hits = [i for i, (text, ev, _) in items.items()
                    if any(n in extract_skills(text) or n.lower() in text.lower() for n in names)]
            real = [i for i in hits if items[i][1].kind in DEMONSTRATED_KINDS]
            level = "strong" if len(real) >= 2 else "moderate" if real else "weak" if hits else "missing"
            reason = {
                "strong": f"{names[0]} shows up in several pieces of real work.",
                "moderate": f"{names[0]} shows up in one piece of real work.",
                "weak": f"{names[0]} appears only in a list or a mention.",
                "missing": f"Nothing we read shows {label}.",
            }[level]
            out.append({"requirement": label, "level": level, "shown_in_real_work": bool(real),
                        "evidence_ids": (real or hits)[:3], "reason": reason})
        return {"judgments": out}

    @staticmethod
    def _project_ideas(report, tutorials: list[dict]) -> dict:
        from app.narrative import idea_for

        gaps = [m.skill.split(" or ")[0] for m in report.skill_matches
                if m.required and m.status in ("missing", "weak")]
        gaps += [m.skill for m in report.skill_matches if not m.required and m.status == "missing"]
        gaps = gaps or [m.skill.split(" or ")[0] for m in report.skill_matches][:2] or ["Python"]
        title, how, _ = idea_for(gaps[0])
        projects = report.profile.projects
        base = next((p.name for p in projects if set(p.skills) & set(gaps)), projects[0].name if projects else None)
        hard_skills = gaps[:3]
        return {"ideas": [
            {"difficulty": "easy", "title": title, "skills": [gaps[0]], "why": f"{gaps[0]} is a gap for this job.",
             "steps": [how, "Publish it with a README that explains what it shows."], "effort": "weekend",
             "builds_on": None, "tutorial_ids": []},
            {"difficulty": "medium", "title": f"A small {report.job.title or 'portfolio'} project using "
                                              f"{', '.join(gaps[:2])}",
             "skills": gaps[:2], "why": "It shows this job's main gaps, and no more than that.",
             "steps": [f"Build one feature that needs {', '.join(gaps[:2])}", "Add a short demo",
                       "Explain in the README what it shows"],
             "effort": "1–2 weeks", "builds_on": base, "tutorial_ids": []},
            {"difficulty": "hard", "title": f"A complete {report.job.title or 'portfolio'} project using "
                                            f"{', '.join(hard_skills)}",
             "skills": hard_skills, "why": "It goes beyond the requirements, covering several of this job's gaps in one polished project.",
             "steps": [f"Plan a project that needs {', '.join(hard_skills)}", "Build the core feature first",
                       "Add tests, deployment and a short demo", "Write up the results in the README"],
             "effort": "1–2 months", "builds_on": None, "tutorial_ids": [t["id"] for t in tutorials[:1]]},
        ]}
