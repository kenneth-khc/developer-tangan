from app.job import parse_job
from app.skills import canonical, extract_skills, implied_by


def test_ambiguous_tokens():
    text = "Built REST APIs in Go and C/C++. R&D at AT&T; used R for stats. The rest of the team used React."
    found = extract_skills(text)
    assert {"Go", "C", "C++", "R", "React", "REST APIs"} <= set(found)
    assert found["R"] == 1  # "R&D" and "AT&T" don't count
    assert found["REST APIs"] == 1  # "the rest of" doesn't count; "REST APIs" counted once


def test_no_false_positives():
    found = extract_skills("I react quickly, go to meetings, build consensus, and wrote JavaScript.")
    assert "React" not in found and "Go" not in found and "Distributed Systems" not in found
    assert "Java" not in found  # "JavaScript" must not match "Java"
    assert "C" not in extract_skills("We raised a Series C, got a Grade C, and talk to C-level execs.")


def test_bare_c():
    assert "C" in extract_skills("5+ years writing C for the Linux kernel")


def test_github_language_names():
    assert canonical("C") == "C"
    assert canonical("Jupyter Notebook") == "Jupyter"
    assert canonical("Shell") == "Bash"
    assert canonical("HCL") == "Terraform"
    assert canonical("Brainfuck") is None


def test_implications_decay():
    assert implied_by("Next.js") == {"React": 0.5, "JavaScript": 0.25}
    assert "Quantum Computing" in implied_by("Qiskit")


def test_job_required_vs_preferred(job_text):
    job = parse_job(None, job_text)
    assert {"Go", "Kubernetes", "PostgreSQL", "Kafka", "Distributed Systems", "SQL"} <= set(job.required_skills)
    assert {"Terraform", "AWS", "gRPC", "Rust"} <= set(job.preferred_skills)
    # "About us" and "Benefits" sections are ignored
    assert not {"React", "Flutter", "Python"} & (set(job.required_skills) | set(job.preferred_skills))
    # Go is required on its own, so "Go or Java" doesn't make Java required
    assert "Java" not in job.required_skills and job.required_any == []
    assert job.min_years == 5 and job.seniority == "senior"
    assert job.education_level == 2 and job.education_flexible


def test_job_alternatives_group():
    job = parse_job("Backend Engineer", "Requirements\n- 3+ years experience with Python, Go, or Rust\n- SQL")
    assert job.required_any == [["Python", "Go", "Rust"]]
    assert job.required_skills == ["SQL"]
    assert job.min_years == 3


def test_job_title_only_uses_template():
    job = parse_job("Quantum Software Engineer", None)
    assert job.derived_from == "title_template"
    assert "Quantum Computing" in job.required_skills and "Qiskit" in job.preferred_skills
    assert job.warnings


def test_job_strict_degree_and_seniority_from_title():
    job = parse_job("Research Scientist", "You will lead projects.\nRequirements\n- PhD in Physics\n- Python")
    assert job.education_level == 4 and not job.education_flexible
    assert job.seniority == "mid"  # "you will lead" in the text doesn't make it a lead role


def test_single_line_posting_from_web_form():
    # Line breaks lost when pasted; headings glued to sentences; "a plus" only applies to its own clause.
    d = ("Job Summary  We need a data intern.   Key Responsibilities  Build automation such as RPA and web scraping. "
         "Support UAT and QA for AI projects. Research emerging technologies.  Key Requirements Currently pursuing a "
         "degree in Computer Science. Proficiency in Python; familiarity with Power Automate is a plus. "
         "Nice to have  Excel")
    job = parse_job("Data Intern", d)
    assert {"Python", "Automation (RPA)", "Web Scraping", "Testing", "AI"} <= set(job.required_skills)
    assert job.preferred_skills == [] and job.not_analysed == ["Excel"]  # Excel isn't a coding skill
    assert "Research" not in job.required_skills  # "research emerging technologies" isn't research experience
    assert job.seniority == "intern" and job.education_level is None  # students: enrolment not scored


def test_about_the_job_is_not_ignored():
    job = parse_job(None, "About the job\nBuild services in Go.\nAbout us\nWe love Haskell.")
    assert job.required_skills == ["Go"]


def test_only_coding_skills_are_analysed():
    d = ("Requirements\n- Python and SQL\n- Strong English communication\n- Excel and Power BI dashboards\n"
         "- Statistics background\n- Agile team\nNice to have\n- Docker\n- Tableau or Go")
    job = parse_job("Data Engineer", d)
    assert set(job.required_skills) == {"Python", "SQL"}
    assert job.preferred_skills == ["Docker"] or set(job.preferred_skills) == {"Docker", "Go"}
    assert {"Excel", "Power BI", "Statistics", "Agile", "Tableau"} <= set(job.not_analysed)
    assert any(w.startswith("Not analysed (not coding skills): ") for w in job.warnings)


def test_alternatives_group_keeps_only_its_coding_options():
    job = parse_job("Analyst", "Requirements\n- Python or Excel\n- Go or Rust")
    assert "Python" in job.required_skills and ["Go", "Rust"] in job.required_any
    assert "Excel" in job.not_analysed
