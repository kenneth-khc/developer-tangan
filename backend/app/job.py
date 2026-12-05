"""Target-job parser: description text (and/or title) → structured requirements."""

import re

from app.models import JobRequirements
from app.skills import extract_skills, is_coding

REQUIRED_HEADINGS = (
    "requirements", "qualifications", "minimum qualifications", "basic qualifications", "required qualifications",
    "what you'll need", "what you need", "what we're looking for", "what we are looking for", "must have",
    "must haves", "must-haves", "you have", "you should have", "required skills", "who you are", "skills",
    "responsibilities", "what you'll do", "what you will do", "the role", "about the role", "key responsibilities",
    "key requirements", "job requirements", "requirements and qualifications", "job summary", "summary", "overview",
    "job description", "role overview", "the opportunity", "about the job", "about this role", "about the position",
    "duties", "job duties", "your role", "your responsibilities", "who we're looking for", "what you bring",
)
ROLE_ABOUT = ("about the role", "about the job", "about this role", "about the position")
PREFERRED_HEADINGS = (
    "preferred qualifications", "preferred", "nice to have", "nice to haves", "nice-to-have", "bonus",
    "bonus points", "pluses", "extra credit", "it would be great if", "preferred skills", "good to have",
)
IGNORED_HEADINGS = ("about us", "about the company", "benefits", "perks", "compensation", "equal opportunity", "why join us")
PREFERRED_LINE = re.compile(
    r"\b(preferred|nice[- ]to[- ]have|a plus|is a plus|bonus|ideally|familiarity with|interest in|"
    r"passionate about|exposure to|willingness to learn)\b", re.I)
STUDENT_RE = re.compile(r"\b(currently (pursuing|enrolled|studying)|pursuing a (degree|bachelor|master)|"
                        r"current(ly a)? students?|penultimate|final[- ]year)\b", re.I)
_ALL_HEADINGS = sorted({*REQUIRED_HEADINGS, *PREFERRED_HEADINGS, *IGNORED_HEADINGS}, key=len, reverse=True)
# A heading glued to the next sentence: "Key Requirements Currently pursuing..." (title-case heading, then a capital).
_INLINE_HEADING = re.compile(
    r"^(" + "|".join(re.escape(h).replace("\\ ", "\\s+") for h in _ALL_HEADINGS) + r")\s*[:\-–]?\s+(?=[A-Z])", re.I)


def split_lines(description: str) -> list[str]:
    """Postings pasted from web forms often lose their line breaks. Split on line breaks, runs of spaces,
    bullets, sentence ends and semicolons, and peel off headings stuck to the start of a sentence."""
    parts = re.split(r"\n|\s{2,}|\s*[•▪●◦]\s*|(?<=[.!?])\s+(?=[A-Z(])|;\s+", description.replace("\r", ""))
    lines = []
    for part in parts:
        part = part.strip(" \t-*")
        while part and (m := _INLINE_HEADING.match(part)) and part[: m.end(1)].istitle():
            lines.append(m.group(1))
            part = part[m.end():].strip()
        if part:
            lines.append(part)
    return lines
YEARS_RE = re.compile(r"(\d{1,2})\s*\+?\s*(?:(?:-|–|to)\s*\d{1,2}\s*\+?\s*)?years?", re.I)

SENIORITY = [  # (level, pattern, typical years if the posting doesn't say)
    ("intern", re.compile(r"\bintern(ship)?\b", re.I), 0),
    ("staff", re.compile(r"\b(staff|principal|distinguished)\b", re.I), 8),
    ("lead", re.compile(r"\b(lead|manager|head of)\b", re.I), 6),
    ("senior", re.compile(r"\b(senior|sr\.?)\b", re.I), 5),
    ("junior", re.compile(r"\b(junior|jr\.?|entry[- ]level|new grad|recent graduate|associate)\b", re.I), 0),
]
DEGREE_REQ = [
    (4, re.compile(r"\b(ph\.?\s?d|doctorate)\b", re.I)),
    (3, re.compile(r"\b(master'?s|m\.s\.|ms degree)\b", re.I)),
    (2, re.compile(r"\b(bachelor'?s|b\.s\.|bs degree|bs/ms|undergraduate degree|degree in computer science)\b", re.I)),
]

# Used when the user gives only a job title. Ordered most-specific first.
ROLE_TEMPLATES: list[tuple[re.Pattern, list[str], list[str]]] = [
    (re.compile(r"quantum", re.I), ["Quantum Computing", "Python", "Linear Algebra"],
     ["Qiskit", "Cirq", "Quantum Error Correction", "Research", "Numerical Methods"]),
    (re.compile(r"robotic", re.I), ["C++", "Python", "ROS", "Robotics"],
     ["SLAM", "Control Systems", "Computer Vision", "Embedded Systems", "Linux"]),
    (re.compile(r"embedded|firmware", re.I), ["C", "Embedded Systems", "C++"],
     ["Linux", "Assembly", "PCB Design", "FPGA", "Python"]),
    (re.compile(r"fpga|asic|hardware|rtl|chip", re.I), ["Verilog", "FPGA", "Computer Architecture"],
     ["SystemVerilog", "VHDL", "Python", "C"]),
    (re.compile(r"quant\b|quantitative|trading", re.I), ["Python", "Statistics", "Probability", "C++"],
     ["Quantitative Finance", "Optimization", "Machine Learning", "Linear Algebra"]),
    (re.compile(r"research (scientist|engineer)|scientist.*(ai|ml)", re.I), ["Research", "Python", "Machine Learning", "Deep Learning"],
     ["PyTorch", "JAX", "LaTeX", "Linear Algebra"]),
    (re.compile(r"\b(ml|machine learning|ai|llm|deep learning)\b", re.I), ["Python", "Machine Learning", "Deep Learning", "PyTorch"],
     ["MLOps", "Docker", "AWS", "LLMs", "SQL", "Distributed Systems"]),
    (re.compile(r"data scien", re.I), ["Python", "SQL", "Statistics", "Machine Learning", "Pandas"],
     ["scikit-learn", "Spark", "Tableau", "Probability"]),
    (re.compile(r"data engineer|analytics engineer", re.I), ["Python", "SQL", "Spark", "Airflow"],
     ["Kafka", "AWS", "dbt", "Docker", "PostgreSQL"]),
    (re.compile(r"security|pentest|appsec", re.I), ["Security", "Linux", "Networking", "Python"],
     ["Penetration Testing", "Reverse Engineering", "Cryptography", "C"]),
    (re.compile(r"devops|sre|site reliability|platform|infrastructure", re.I), ["Linux", "Docker", "Kubernetes", "CI/CD", "Terraform"],
     ["AWS", "Go", "Observability", "Python", "Bash"]),
    (re.compile(r"\bios\b", re.I), ["Swift", "iOS"], ["SwiftUI", "Git", "Testing"]),
    (re.compile(r"android", re.I), ["Kotlin", "Android"], ["Java", "Git", "Testing"]),
    (re.compile(r"mobile", re.I), ["React Native", "JavaScript"], ["Swift", "Kotlin", "Flutter"]),
    (re.compile(r"front[- ]?end|ui engineer|web developer", re.I), ["JavaScript", "TypeScript", "React", "HTML", "CSS"],
     ["Next.js", "Testing", "GraphQL", "Tailwind CSS"]),
    (re.compile(r"full[- ]?stack", re.I), ["JavaScript", "React", "Node.js", "SQL", "REST APIs"],
     ["TypeScript", "Docker", "AWS", "PostgreSQL"]),
    (re.compile(r"back[- ]?end|server|api engineer|distributed", re.I), ["SQL", "REST APIs", "Git", "Docker"],
     ["Go", "Python", "Java", "PostgreSQL", "Kubernetes", "AWS", "Distributed Systems", "Redis"]),
    (re.compile(r"compiler|programming language", re.I), ["C++", "Compilers"], ["Rust", "Computer Architecture", "Haskell"]),
    (re.compile(r"software (engineer|developer)|swe|developer|programmer", re.I), ["Git", "Testing", "SQL"],
     ["Python", "Java", "JavaScript", "Docker", "System Design", "REST APIs"]),
]


def _norm_heading(line: str) -> str | None:
    s = line.strip()
    if not s or len(s) > 60:
        return None
    s = re.sub(r"[^a-z' -]", "", s.lower().replace("’", "'")).strip(" -")
    return " ".join(s.split())


def _classify(line: str) -> str | None:
    h = _norm_heading(line)
    if h is None:
        return None
    if h in PREFERRED_HEADINGS or any(h.startswith(p) for p in ("preferred", "nice to have", "bonus")):
        return "preferred"
    if h in REQUIRED_HEADINGS or h.startswith(("minimum", "basic qualif", "required")):
        return "required"
    if h in ROLE_ABOUT:
        return "required"
    if h in IGNORED_HEADINGS or h.startswith("about"):
        return "ignored"
    return None


def template_for(title: str | None):
    if not title:
        return None
    for pattern, req, pref in ROLE_TEMPLATES:
        if pattern.search(title):
            return req, pref
    return None


def keep_coding_only(job: JobRequirements, also_drop: list[str] = ()) -> JobRequirements:
    """Leave out requirements that aren't coding skills, and say which. Names the taxonomy doesn't know are
    kept (the AI has already judged them); `also_drop` adds ones it judged not to be coding."""
    dropped = list(also_drop)

    def coding(name: str) -> bool:
        if is_coding(name) is False:
            dropped.append(name)
            return False
        return True

    job.required_skills = [s for s in job.required_skills if coding(s)]
    job.preferred_skills = [s for s in job.preferred_skills if coding(s)]
    groups = []
    for g in job.required_any:
        g = [s for s in g if coding(s)]
        if len(g) == 1:  # one coding option left: a plain requirement
            if g[0] not in job.required_skills:
                job.required_skills.append(g[0])
        elif g:
            groups.append(g)
    job.required_any = groups
    job.not_analysed = list(dict.fromkeys(job.not_analysed + dropped))
    if dropped:
        job.warnings.append("Not analysed (not coding skills): " + ", ".join(dict.fromkeys(dropped)))
    return job


def parse_job(title: str | None = None, description: str | None = None) -> JobRequirements:
    title = (title or "").strip() or None
    description = (description or "").strip()
    job = JobRequirements(title=title)

    required: dict[str, int] = {}
    preferred: dict[str, int] = {}
    groups: list[list[str]] = []
    years: list[int] = []
    edu_levels: list[int] = []
    structured = False
    section = "required"  # default before any heading: intro text usually describes the role

    student = bool(STUDENT_RE.search(description))
    for line in split_lines(description):
        if (kind := _classify(line)) is not None:
            section, structured = kind, True
            continue
        if section == "ignored" or not line.strip():
            continue
        is_pref = section == "preferred" or bool(PREFERRED_LINE.search(line))
        target = preferred if is_pref else required
        # "Go or Java" / "Python, Go, or Rust": one of the group is enough.
        in_group: set[str] = set()
        if not is_pref and re.search(r"\bor\b", line):
            for chunk in re.split(r";|\band\b|\(|\)", line):
                if re.search(r"\bor\b", chunk) and len(alts := list(extract_skills(chunk))) >= 2:
                    groups.append(alts)
                    in_group.update(alts)
        for skill, n in extract_skills(line).items():
            if skill not in in_group:
                target[skill] = target.get(skill, 0) + n
        if not is_pref:
            if re.search(r"experience|professional|industry|working", line, re.I):
                years += [int(m.group(1)) for m in YEARS_RE.finditer(line) if int(m.group(1)) <= 20]
            for level, pattern in DEGREE_REQ:
                if pattern.search(line):
                    edu_levels.append(level)
                    if not re.search(r"equivalent|or similar|or related experience", line, re.I):
                        job.education_flexible = False
                    break

    # Required wins if a skill shows up in both.
    job.required_skills = sorted(required, key=lambda s: -required[s])
    job.preferred_skills = sorted((s for s in preferred if s not in required), key=lambda s: -preferred[s])
    # A group is moot if one of its members is required on its own anyway.
    for g in groups:
        if not set(g) & set(required) and set(g) not in [set(x) for x in job.required_any]:
            job.required_any.append(g)
    grouped = {s for g in job.required_any for s in g}
    job.preferred_skills = [s for s in job.preferred_skills if s not in grouped]

    if description and not structured:
        job.warnings.append("No section headings found; treating skills as required unless the line says preferred/bonus")

    tmpl = template_for(title)
    if not description:
        if not tmpl:
            job.warnings.append(f"No description and no template matches title {title!r}; add a job description")
        else:
            job.required_skills, job.preferred_skills = list(tmpl[0]), list(tmpl[1])
            job.derived_from = "title_template"
            job.warnings.append("Requirements guessed from a role template; paste the real job description for accuracy")
    elif len(job.required_skills) + len(job.required_any) + len(job.preferred_skills) < 3 and tmpl:
        known = set(job.required_skills) | set(job.preferred_skills)
        job.preferred_skills += [s for s in tmpl[0] + tmpl[1] if s not in known]
        job.derived_from = "description+template"
        job.warnings.append("Description mentions few skills; added template skills as preferred")

    if years:
        job.min_years = float(min(years))
    # The title is the reliable signal; descriptions say things like "you will lead".
    text_for_level = title or description[:300]
    for level, pattern, typical in SENIORITY:
        if pattern.search(text_for_level):
            job.seniority = level
            if job.min_years is None:
                job.min_years = float(typical) if typical else None
            break
    if job.seniority is None and title:
        job.seniority = "mid"
    if edu_levels and not student:
        job.education_level = min(edu_levels)  # "BS/MS/PhD" → BS is the floor (returned, not scored)
    return keep_coding_only(job)
