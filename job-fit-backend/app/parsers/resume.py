"""Resume parser: PDF / DOCX / TXT → sections → skills, experience, projects, education.

Where a skill appears matters: used in a job ("experience") is stronger evidence
than listed in a "skills" section.
"""

import io
import re
from datetime import date

from app.models import Experience, Project, SourceProfile
from app.parsers import ParserError, add_evidence
from app.skills import extract_skills

SECTION_HEADINGS = {
    "experience": {
        "experience", "work experience", "professional experience", "employment", "employment history",
        "work history", "relevant experience", "internships", "internship experience", "industry experience",
    },
    "projects": {"projects", "personal projects", "selected projects", "academic projects", "side projects", "open source"},
    "skills": {"skills", "technical skills", "technologies", "tools", "core competencies", "skills and tools",
               "languages and tools", "tech stack", "skills and technologies"},
    "education": {"education", "academic background", "education and training"},
    "research": {"publications", "research", "research experience", "papers", "selected publications"},
    "summary": {"summary", "profile", "about", "about me", "objective", "professional summary"},
    "other": {"certifications", "awards", "honors", "activities", "leadership", "volunteering", "interests",
              "honors and awards", "extracurriculars", "languages", "references", "referees", "personal details",
              "personal information", "hobbies", "additional information"},
}
_HEADING_LOOKUP = {h: sec for sec, hs in SECTION_HEADINGS.items() for h in hs}

# Evidence weight by section.
SECTION_KIND = {"experience": "work", "research": "project", "projects": "project"}  # others: "listed"
SECTION_WEIGHT = {
    "experience": 0.9, "research": 0.8, "projects": 0.8, "skills": 0.5,
    "summary": 0.4, "education": 0.4, "other": 0.3, "header": 0.3,
}

MONTHS = {m: i for i, m in enumerate(["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], 1)}
_MONTH = r"(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?"
_DAY = r"(?:\d{1,2}(?:st|nd|rd|th)?\s+)?"  # "1st April 2025", "30 Apr 2026"
_DATE = rf"(?:{_DAY}{_MONTH}\s*'?\d{{4}}|\d{{1,2}}/\d{{4}}|\d{{4}})"
RANGE_RE = re.compile(rf"({_DATE})\s*(?:-|–|—|to|until)\s*({_DATE}|present|current|now|today|ongoing)", re.IGNORECASE)
BULLET_RE = re.compile(r"^\s*(?:[-•*▪●◦‣·]|\d+[.)])\s+")

# (level, full-word pattern, abbreviation pattern). Abbreviations ("MS", "BA") are only
# trusted inside the education section: elsewhere "MS Office" or "200 ms" would match.
DEGREES = [
    (4, re.compile(r"\b(ph\.?\s?d|doctorate|doctor of philosophy)\b", re.I), re.compile(r"\b(PhD|Ph\.D|DPhil)\b")),
    (3, re.compile(r"\b(master'?s|master of)\b", re.I),
        re.compile(r"(?<![\w.])(M\.?[Ss]\.?(?:[Cc]\.?)?|MSC|M\.?Eng|MBA|M\.A\.)(?![\w])")),
    (2, re.compile(r"\b(bachelor'?s|bachelor of|undergraduate degree)\b", re.I),
        re.compile(r"(?<![\w.])(B\.?[Ss]\.?(?:[Cc]\.?)?|BSC|B\.?A\.?|B\.?Eng|B\.?Tech)(?![\w])")),
    (1, re.compile(r"\b(associate'?s? (degree|of)|diploma in|advanced diploma)\b", re.I),
        re.compile(r"(?<![\w.])(A\.A\.S?)(?![\w])")),
]


# ---------- text extraction ----------

def extract_text(data: bytes, filename: str) -> str:
    name = filename.lower()
    if name.endswith(".pdf") or data[:5] == b"%PDF-":
        from pypdf import PdfReader

        try:
            reader = PdfReader(io.BytesIO(data))
            return "\n".join(page.extract_text() or "" for page in reader.pages)
        except Exception as e:  # pypdf raises many types on malformed files
            raise ParserError(f"Could not read PDF: {e}", 422) from e
    if name.endswith(".docx"):
        from docx import Document

        try:
            doc = Document(io.BytesIO(data))
        except Exception as e:
            raise ParserError(f"Could not read DOCX: {e}", 422) from e
        lines = [p.text for p in doc.paragraphs]
        for table in doc.tables:
            for row in table.rows:
                lines.append(" | ".join(c.text for c in row.cells))
        return "\n".join(lines)
    if name.endswith((".txt", ".md")) or not name:
        return data.decode("utf-8", errors="replace")
    raise ParserError(f"Unsupported resume format: {filename} (use PDF, DOCX or TXT)", 415)


# ---------- sections ----------

def _heading(line: str) -> str | None:
    s = line.strip()
    if not s or len(s) > 40 or BULLET_RE.match(s):
        return None
    norm = re.sub(r"[^a-z ]", "", s.lower().replace("&", " and "))
    norm = " ".join(norm.split())
    return _HEADING_LOOKUP.get(norm)


def split_sections(text: str) -> dict[str, list[str]]:
    sections: dict[str, list[str]] = {"header": []}
    current = "header"
    for line in text.splitlines():
        if sec := _heading(line):
            current = sec
            sections.setdefault(sec, [])
            continue
        if line.strip():
            sections.setdefault(current, []).append(line.rstrip())
    return sections


# ---------- dates & experience ----------

def _parse_date(s: str, is_end: bool, today: date) -> float:
    s = s.strip().lower().rstrip(".")
    if s in ("present", "current", "now", "today", "ongoing"):
        return today.year + (today.month - 1) / 12
    if m := re.match(r"(\d{1,2})/(\d{4})", s):
        month, year = int(m.group(1)), int(m.group(2))
    elif m := re.match(rf"{_DAY}({_MONTH})\s*'?(\d{{4}})", s):
        month, year = MONTHS[m.group(1)[:3]], int(m.group(2))
    else:
        # Year only: assume Jan for a start, mid-year for an end.
        month, year = (6 if is_end else 1), int(s[:4])
    t = year + (month - 1) / 12
    return t + (1 / 12 if is_end else 0)  # end month is inclusive


def _fmt(t: float, raw: str) -> str:
    if raw.strip().lower() in ("present", "current", "now", "today", "ongoing"):
        return "present"
    year = int(t)
    month = round((t - year) * 12) + 1
    if month > 12:
        year, month = year + 1, month - 12
    return f"{year}-{month:02d}"


def merge_years(intervals: list[tuple[float, float]]) -> float:
    """Total years covered, counting overlapping jobs once."""
    total, cur_s, cur_e = 0.0, None, None
    for s, e in sorted(intervals):
        if cur_e is None or s > cur_e:
            if cur_e is not None:
                total += cur_e - cur_s
            cur_s, cur_e = s, e
        else:
            cur_e = max(cur_e, e)
    if cur_e is not None:
        total += cur_e - cur_s
    return round(total, 1)


def experience_spans(lines: list[str]) -> list[tuple[int, int, int, str]]:
    """Each job: (first line, its date line, end line exclusive, header). A job starts at each line with a
    date range, or at the title line just above it; its description runs until the next job."""
    starts = [i for i, l in enumerate(lines) if RANGE_RE.search(l)]
    spans = []
    for n, i in enumerate(starts):
        header, top = lines[i].strip(), i
        # Title/company often sits on the line just above the dates.
        if i > 0 and (n == 0 or starts[n - 1] < i - 1) and not BULLET_RE.match(lines[i - 1]):
            header, top = f"{lines[i - 1].strip()} | {header}", i - 1
        body_end = starts[n + 1] - 1 if n + 1 < len(starts) else len(lines)
        spans.append((top, i, max(body_end, i + 1), header))
    return spans


def parse_experience(lines: list[str], today: date) -> tuple[list[Experience], list[tuple[float, float]]]:
    """An entry starts at each line containing a date range; description runs until the next one."""
    entries, intervals = [], []
    for _, i, body_end, header in experience_spans(lines):
        m = RANGE_RE.search(lines[i])
        start, end = _parse_date(m.group(1), False, today), _parse_date(m.group(2), True, today)
        if not (1960 < start <= end <= today.year + 1):
            continue
        body = "\n".join(lines[i:body_end])
        entries.append(
            Experience(
                header=header[:200],
                start=_fmt(start, m.group(1)),
                end=_fmt(end - 1 / 12, m.group(2)),
                years=round(end - start, 1),
                skills=sorted(extract_skills(body)),
            )
        )
        intervals.append((start, end))
    return entries, intervals


# ---------- projects ----------

def parse_projects(lines: list[str]) -> list[Project]:
    """A non-bullet line starts a project; following bullets describe it."""
    projects: list[Project] = []
    title, body = None, []

    def flush():
        if title:
            text = title + "\n" + "\n".join(body)
            projects.append(
                Project(name=title[:120], source="resume", description=" ".join(body)[:400] or None,
                        skills=sorted(extract_skills(text)))
            )

    for line in lines:
        if BULLET_RE.match(line) or (title and line.startswith((" ", "\t"))):
            body.append(BULLET_RE.sub("", line).strip())
        else:
            flush()
            title, body = line.strip(), []
    flush()
    return projects


# ---------- where a skill shows ----------

SECTION_TITLES = {"experience": "Experience", "projects": "Projects", "skills": "Skills", "education": "Education",
                  "research": "Research", "summary": "Summary", "other": "Other", "header": "Top of resume"}


def line_locations(section: str, lines: list[str]) -> list[str]:
    """For each line of a section, where it is for a person: "Resume › Experience › Data Analyst | Acme"."""
    base = f"Resume › {SECTION_TITLES.get(section, section.title())}"
    place: list[str | None] = [None] * len(lines)
    if section == "experience":
        for top, _, end, header in experience_spans(lines):
            for k in range(top, end):
                place[k] = header
    elif section in ("projects", "research"):
        title = None
        for k, line in enumerate(lines):  # same rule as parse_projects: a non-bullet line starts a project
            if not (BULLET_RE.match(line) or (title and line.startswith((" ", "\t")))):
                title = line.strip()
            place[k] = title
    return [f"{base} › {p[:120]}" if p else base for p in place]


def clean_line(line: str) -> str:
    return " ".join(BULLET_RE.sub("", line).split())


def skill_references(section: str, lines: list[str]) -> dict[str, tuple[str, str]]:
    """skill → (location, quote) for the first line of the section that mentions it."""
    refs: dict[str, tuple[str, str]] = {}
    for line, loc in zip(lines, line_locations(section, lines)):
        for skill in extract_skills(line):
            refs.setdefault(skill, (loc, clean_line(line)))
    return refs


# ---------- main ----------

def parse_resume_text(text: str, identifier: str = "resume", today: date | None = None) -> SourceProfile:
    today = today or date.today()
    out = SourceProfile(source="resume", identifier=identifier)
    if len(text.strip()) < 50:
        raise ParserError("Resume has almost no extractable text (scanned image PDF?)", 422)

    sections = split_sections(text)
    out.raw_sections = sections
    found = [s for s in sections if s != "header"]
    if not found:
        out.warnings.append("No section headings recognised; treating the whole resume as one block")

    # Skills: one evidence per (skill, section), strongest sections first.
    for sec, lines in sections.items():
        refs = skill_references(sec, lines)
        for skill, n in extract_skills("\n".join(lines)).items():
            w = SECTION_WEIGHT.get(sec, 0.3) * (1.15 if n >= 3 else 1.0)
            detail = f"resume {sec} section" + (f" ({n} mentions)" if n > 1 else "")
            # A skill split across two lines has no single line to quote: point at the section.
            location, quote = refs.get(skill, (f"Resume › {SECTION_TITLES.get(sec, sec.title())}", None))
            add_evidence(out.skills, skill, "resume", SECTION_KIND.get(sec, "listed"), detail, w,
                         location=location, quote=quote)

    exp_lines = sections.get("experience", [])
    if not exp_lines and not found:
        exp_lines = sections["header"]  # unstructured resume: look for dates anywhere
    out.experience, intervals = parse_experience(exp_lines, today)
    if intervals:
        out.total_years_experience = merge_years(intervals)
    elif "experience" in sections:
        out.warnings.append("Experience section found but no date ranges could be parsed")

    out.projects = parse_projects(sections.get("projects", []))[:15]

    edu_lines = sections.get("education")
    edu_text = "\n".join(edu_lines) if edu_lines else text
    for level, full, abbr in DEGREES:
        if full.search(edu_text) or (edu_lines and abbr.search(edu_text)):
            out.education_level = level
            break

    out.stats = {"sections": ", ".join(found) or "none", "chars": len(text)}
    return out


def parse_resume(data: bytes, filename: str) -> SourceProfile:
    if len(data) > 5_000_000:
        raise ParserError("Resume file too large (max 5 MB)", 413)
    return parse_resume_text(extract_text(data, filename), identifier=filename or "resume")
