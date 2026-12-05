"""Turns a fit report into plain-language paragraphs and concrete next steps.

Deterministic templates rather than an LLM, so the same input always reads the
same way and every sentence traces back to evidence. Plain text only (no
markdown) so any client can display it.
"""

import re
from urllib.parse import urlparse

from app.models import Bonus, Evidence, JobRequirements, Narrative, NextStep, Profile, SkillMatch
from app.skills import category

PLATFORM_NAMES = {
    "github": "GitHub", "gitlab": "GitLab", "stackoverflow": "Stack Overflow", "codeforces": "Codeforces",
    "huggingface": "Hugging Face", "kaggle": "Kaggle", "website": "your website", "resume": "your resume",
}

# (title, how, effort). Skill-specific ideas win over category ones.
SKILL_IDEAS = {
    "Web Scraping": ("Build a web scraper",
                     "Scrape a public site you care about (job listings, prices, sports results) with Python and "
                     "BeautifulSoup or Playwright, save the results to a CSV on a schedule, and publish it on GitHub "
                     "with a short README.", "weekend"),
    "Automation (RPA)": ("Automate a task you already know",
                         "Pick a repetitive task you've done by hand, like a weekly report or data entry, and automate "
                         "it with Python or Power Automate. Write up how much time it saves: that's exactly the story "
                         "interviewers want to hear.", "1–2 weeks"),
    "Testing": ("Add automated tests to a project",
                "Add tests to one of your existing projects (pytest for Python) and run them automatically with "
                "GitHub Actions on every push.", "weekend"),
    "AI": ("Build a small AI tool",
           "Use an LLM API or a Hugging Face model to classify, summarise or answer questions about documents, and "
           "publish it as a Hugging Face Space or a GitHub repo.", "1–2 weeks"),
    "Algorithms": ("Practise algorithms regularly",
                   "Solve problems on Codeforces or LeetCode a few times a week and join contests. A rising "
                   "Codeforces rating is public proof of skill.", "ongoing"),
    "SQL": ("Show SQL on real data",
            "Load a public dataset into PostgreSQL or SQLite and publish a repo of analysis queries with a short "
            "write-up of what you found.", "weekend"),
    "Machine Learning": ("Train and publish a model",
                         "Train a model on a Kaggle dataset, publish the notebook, and explain what worked and what "
                         "didn't.", "1–2 weeks"),
    "Docker": ("Containerise a project",
               "Add a Dockerfile to one of your apps so it runs with a single command, and document it in the README.",
               "weekend"),
    "Git": ("Put your work on GitHub",
            "Publish your existing projects on GitHub with clear READMEs, and commit as you work.", "weekend"),
    "Statistics": ("Do a statistical analysis",
                   "Pick a question you care about, answer it with a public dataset using a hypothesis test or a "
                   "regression, and write up the result in plain words in a notebook.", "1–2 weeks"),
    "Tableau": ("Build a dashboard in Tableau",
                "Turn a public dataset into an interactive Tableau Public dashboard that answers one clear question, "
                "and link it from your resume.", "weekend"),
    "Power BI": ("Build a dashboard in Power BI",
                 "Turn a public dataset into a Power BI report that answers one clear question, and share screenshots "
                 "or a public link.", "weekend"),
    "Excel": ("Show your spreadsheet skills",
              "Build a small dashboard from a public dataset in Excel or Google Sheets (pivot tables, lookups, charts) "
              "and share it.", "weekend"),
}
CATEGORY_IDEAS = {
    "language": ("Write a project in {skill}",
                 "Port a small command-line tool you already use to {skill}, add tests, and publish it.", "1–2 weeks"),
    "web": ("Ship a small web app with {skill}",
            "Build and deploy a small app using {skill}. A login, a database and one real feature is enough.",
            "2–4 weeks"),
    "ml": ("Do an ML project with {skill}",
           "Train or fine-tune a small model using {skill}, publish it on Kaggle or Hugging Face, and write up the "
           "results.", "2–4 weeks"),
    "data": ("Build a data project with {skill}",
             "Build an end-to-end pipeline on a public dataset using {skill}, from raw data to a chart or dashboard.",
             "1–2 weeks"),
    "database": ("Use {skill} in a project",
                 "Back one of your apps with {skill}, or build a toy version to learn how it works inside.",
                 "1–2 weeks"),
    "cloud": ("Deploy something on {skill}",
              "Deploy one of your projects on {skill} (it has a free tier) and describe the setup in the README.",
              "weekend"),
    "devops": ("Add {skill} to a project",
               "Use {skill} to build, test and deploy one of your existing projects automatically.", "weekend"),
    "systems": ("Build your own mini {skill} project",
                "Follow a build-your-own-x tutorial in {skill} (a key-value store, a shell, a tiny compiler) and "
                "publish it.", "2–4 weeks"),
    "mobile": ("Publish a small {skill} app",
               "Build a {skill} app with one useful feature and publish it, or share a demo video.", "2–4 weeks"),
    "security": ("Practise {skill} hands-on",
                 "Work through {skill} challenges on TryHackMe or picoCTF and publish write-ups.", "ongoing"),
    "quantum": ("Implement a quantum algorithm",
                "Implement Grover's or Deutsch–Jozsa with {skill} in a notebook that explains each step.", "1–2 weeks"),
    "hardware": ("Build a {skill} project",
                 "Build a small hardware project with {skill}, such as a sensor board or a simple CPU on an FPGA, and "
                 "document it with photos.", "2–4 weeks"),
    "robotics": ("Simulate a robot",
                 "Simulate a robot using {skill} in Gazebo or Webots and document what it does.", "2–4 weeks"),
    "research": ("Reproduce a paper",
                 "Reproduce one key result from a recent paper in your area and publish the code with a short report.",
                 "2–4 weeks"),
    "math": ("Implement {skill} from scratch",
             "Implement a {skill} technique from scratch in a notebook and explain it in plain words.", "1–2 weeks"),
    "practice": ("Use {skill} in a project",
                 "Apply {skill} to one of your existing projects and mention it in the README.", "weekend"),
    "automation": SKILL_IDEAS["Automation (RPA)"],
    "algorithms": SKILL_IDEAS["Algorithms"],
}
DEFAULT_IDEA = ("Build a small project with {skill}",
                "Build a small, finished project that uses {skill} and publish it with a clear README.", "1–2 weeks")


# For skills outside the taxonomy (AI mode can find "Stakeholder Communication", "ETL"...): may not be technical.
OTHER_IDEA = ("Get a concrete example of {skill}",
              "Find a project, internship task, club role or course where you use {skill}, then add a resume bullet "
              "that says what you did and what came of it.", "ongoing")


def idea_for(skill: str) -> tuple[str, str, str]:
    known = category(skill) != "other" or skill in SKILL_IDEAS
    title, how, effort = (SKILL_IDEAS.get(skill) or CATEGORY_IDEAS.get(category(skill))
                          or (DEFAULT_IDEA if known else OTHER_IDEA))
    return title.format(skill=skill), how.format(skill=skill), effort


def join(items: list[str], word: str = "and") -> str:
    items = [i for i in items if i]
    if len(items) <= 1:
        return "".join(items)
    return f"{', '.join(items[:-1])} {word} {items[-1]}"


def plural(n: int, one: str, many: str | None = None) -> str:
    return f"{n} {one if n == 1 else (many or one + 's')}"


def evidence_phrase(e: Evidence) -> str:
    """Evidence → a short phrase a person understands ("your GitHub repo kvstore")."""
    d = e.detail
    if e.kind == "inferred":
        return f"your experience with {e.via}" if e.via else "related skills"
    if e.source in ("github", "gitlab"):
        m = re.search(r"(?:repo|project) (\S+)", d)
        return f"your {PLATFORM_NAMES[e.source]} {'repo' if e.source == 'github' else 'project'} {m.group(1)}" if m \
            else f"your {PLATFORM_NAMES[e.source]} profile"
    if e.source == "resume":
        return {"work": "your work experience", "project": "the projects on your resume",
                "listed": "the skills list on your resume"}.get(e.kind, "your resume")
    if e.source == "website":
        host = d.split(":")[0]
        return f"your website ({host})" if host else "your website"
    if e.source == "stackoverflow":
        m = re.search(r"(\d+) Stack Overflow answers.*score (\d+)", d)
        return f"{m.group(1)} Stack Overflow answers (score {m.group(2)})" if m else "your Stack Overflow activity"
    if e.source == "codeforces":
        return "your Codeforces record" if "rating" in d or "unrated" in d else "your Codeforces solutions"
    if e.source == "huggingface":
        m = re.search(r"Hugging Face (model|Space|dataset) (\S+)", d)
        return f"your Hugging Face {m.group(1)} {m.group(2)}" if m else "your Hugging Face work"
    if e.source == "kaggle":
        m = re.search(r"Kaggle (notebook|dataset) '([^']+)'", d)
        return f"your Kaggle {m.group(1)} “{m.group(2)}”" if m else "your Kaggle work"
    return d


_NAMED = re.compile(r"^(your (?:GitHub|GitLab|Hugging Face|Kaggle) (?:repo|project|model|Space|dataset|notebook)) (.+)$")


def where_shown(m: SkillMatch, limit: int = 2) -> str:
    phrases: list[str] = []
    for e in sorted(m.evidence, key=lambda e: (e.kind in ("inferred", "listed", "mention"), -e.weight)):
        p = evidence_phrase(e)
        if p not in phrases:
            phrases.append(p)
    phrases = phrases[:limit]
    # "your GitHub repo a" + "your GitHub repo b" → "your GitHub repos a and b"
    if len(phrases) == 2 and (m1 := _NAMED.match(phrases[0])) and (m2 := _NAMED.match(phrases[1])) \
            and m1.group(1) == m2.group(1):
        return f"{m1.group(1)}s {m1.group(2)} and {m2.group(2)}"
    return join(phrases)


def source_names(profile: Profile) -> list[str]:
    names = []
    for s in profile.sources:
        kind, _, ident = s.partition(":")
        name = PLATFORM_NAMES.get(kind, kind)
        if kind in ("github", "gitlab", "codeforces", "huggingface", "kaggle"):
            name = f"{name} ({ident})"
        elif kind == "website":
            name = f"your website ({urlparse(ident).netloc or ident})"
        if name not in names:
            names.append(name)
    return names


def build_narrative(
    job: JobRequirements, profile: Profile, overall: int, verdict: str,
    req: list[SkillMatch], pref: list[SkillMatch], best_of: dict[str, str], shown: dict[str, bool],
    components: dict[str, tuple[float, float, str]],  # name -> (score, weight, explanation)
    bonus: Bonus | None = None,
) -> Narrative:
    title = job.title or "this role"
    headline = f"{verdict.capitalize()} for {title}: {overall}/100"

    strong_req = [m for m in req if m.status in ("strong", "moderate") and shown[m.skill]]
    some_req = [m for m in req if m.status != "missing" and m not in strong_req]
    missing_req = [m for m in req if m.status == "missing"]
    listed_only = [m for m in req if m.status != "missing" and not shown[m.skill]]
    missing_pref = [m for m in pref if m.status == "missing"]
    have_pref = [m for m in pref if m.status != "missing"]

    # ---- summary ----
    opening = {
        "strong fit": "You look like a strong candidate for this role.",
        "partial fit": "You meet part of what this role asks for, but there are clear gaps to close.",
        "weak fit": "Right now, your profile shows little of what this role asks for.",
    }[verdict]
    if verdict == "weak fit" and strong_req:
        opening = "Right now, your profile covers only some of what this role asks for, and the gaps are significant."
    s = [opening]
    if req:
        parts = [f"clear evidence for {len(strong_req)}"]
        if some_req:
            parts.append(f"some evidence for {len(some_req)} more")
        if missing_req:
            parts.append(f"nothing yet for {len(missing_req)}")
        s.append(f"The posting lists {plural(len(req), 'required skill')}; we found {join(parts)}.")
    elif pref:
        s.append("The posting doesn't name specific required skills, so the score is based on its nice-to-have "
                 "skills.")
    if bonus and have_pref:
        s.append(f"You show {len(have_pref)} of its {plural(len(pref), 'nice-to-have skill')}, which adds "
                 f"+{bonus.points:g} bonus points.")
    elif bonus:
        s.append(f"None of its {plural(len(pref), 'nice-to-have skill')} show yet; each one you show would add "
                 f"bonus points.")
    elif pref:
        s.append(f"You show {len(have_pref)} of its {plural(len(pref), 'nice-to-have skill')}.")
    if job.not_analysed:
        s.append(f"We only look at coding skills, so we left out {join(job.not_analysed[:6])}.")
    names = source_names(profile)
    if names:
        s.append(f"This is based on {join(names)}.")
    failed = [w.split(" failed:")[0] for w in profile.warnings if " failed:" in w]
    if failed:
        s.append(f"We couldn't read {join(failed)}, so the result may undersell you.")
    summary = " ".join(s)

    # ---- strengths ----
    st = []
    tops = sorted([m for m in req + pref if m.status in ("strong", "moderate") and shown[m.skill]],
                  key=lambda m: (not m.required, -m.strength))
    if tops:
        first = tops[0]
        st.append(f"Your strongest match is {best_of[first.skill]}, which shows up in {where_shown(first)}.")
        for m in tops[1:4]:
            st.append(f"{best_of[m.skill]} is backed by {where_shown(m)}.")
        rest = [best_of[m.skill] for m in tops[4:8]]
        if rest:
            st.append(f"You also show {join(rest)}.")
    strengths = " ".join(st) or ("We couldn't find clear evidence for this role's skills yet. "
                                 "That doesn't mean you don't have them, only that your sources don't show them.")

    # ---- gaps ----
    g = []
    if missing_req:
        names_ = [m.skill for m in missing_req]
        g.append(f"The biggest gap: the posting requires {join(names_)}, and none of your sources show "
                 f"{'it' if len(names_) == 1 else 'these'}.")
    if listed_only:
        names_ = [best_of[m.skill] for m in listed_only]
        g.append(f"{join(names_)} {'appears' if len(names_) == 1 else 'appear'} only in a skills list or a mention, "
                 f"not in a job or project, so an employer has nothing to verify "
                 f"{'it' if len(names_) == 1 else 'them'} against.")
    thin = [best_of[m.skill] for m in req if m.status == "weak" and shown[m.skill]]
    if thin:
        g.append(f"Your evidence for {join(thin)} is thin so far.")
    if missing_pref:
        names_ = [m.skill for m in missing_pref[:5]]
        g.append(f"Nice-to-haves you don't show yet: {join(names_)}. These don't lower your score, but each one "
                 f"you show adds bonus points and makes your application stand out.")
    gaps = " ".join(g) or "We didn't find any significant gaps for this role."

    # ---- next steps ----
    steps: list[NextStep] = []
    for m in missing_req:
        skill = best_of[m.skill]
        t, how, effort = idea_for(skill)
        why = (f"The role needs one of {m.skill}, and your profile doesn't show any of them yet." if " or " in m.skill
               else f"{skill} is a required skill for this role, and your profile doesn't show it yet.")
        steps.append(NextStep(skill=skill, priority="high", title=t, why=why, how=how, effort=effort))
    for m in listed_only:
        skill = best_of[m.skill]
        steps.append(NextStep(
            skill=skill, priority="medium", title=f"Show {skill} in action",
            why=f"You mention {skill}, but nothing shows you using it, and employers can't verify a skill that only "
                f"appears in a list.",
            how=f"Use {skill} in a public project, or add a resume bullet that says where you used {skill} and what "
                f"came of it, with a number if you can.",
            effort="weekend"))
    for m in missing_pref[:2]:
        t, how, effort = idea_for(m.skill)
        steps.append(NextStep(skill=m.skill, priority="stretch", title=t,
                              why=f"{m.skill} is a nice-to-have in this posting: showing it adds bonus points.",
                              how=how, effort=effort))
    steps = steps[:6]

    # ---- how scored ----
    labels = {"skills": "skills", "projects": "projects and real-world evidence"}
    parts = [f"{labels[k]} ({round(w * 100)}%)" for k, (_, w, _) in components.items()]
    if bonus:
        parts[-1] += f", plus up to {bonus.max_points} bonus points for nice-to-have skills (missing ones don't " \
                     f"lower the score)"
    how_scored = (f"The score combines {join(parts)}. Only coding skills are scored: years of experience, degrees "
                  "and non-coding requirements (spoken languages, soft skills, office tools, maths) aren't. "
                  "Skills count more when they appear in real work (code, jobs, projects, answers or contests) than "
                  "when they're only listed.")
    if overall == 49 and any("capped" in w for w in job.warnings):
        how_scored += " The score was capped below 50 because more than half of the required skills are missing."

    return Narrative(headline=headline, summary=summary, strengths=strengths, gaps=gaps,
                     next_steps=steps, how_scored=how_scored)
