"""Prompt templates. Every prompt is paired with a schema in llm/schemas.py.

Text the user reads (coverage, citation notes, project descriptions) must address them directly as "you",
never "the candidate"."""

SENIORITY_BAR = {
    "entry": "This is an entry-level role: a solid personal or course project counts as strong evidence.",
    "mid": "This is a mid-level role: strong evidence needs real, non-trivial use beyond tutorials.",
    "senior": (
        "This is a senior/specialised role: strong evidence needs production depth (scale, reliability, "
        "ownership, testing, deployment). Toy or tutorial projects are at most partial evidence."
    ),
}

UNDERSTAND_SYSTEM = """You analyse tech job postings for Malaysian candidates.
Extract what an employer would check in a candidate's public portfolio.

Rules:
- title: the role's OWN title as written in the input, keeping its words (including Intern, Graduate, Trainee,
  Applied, and the field). Drop only Senior/Junior/Lead/Principal/Staff. Never replace it with a different or
  more common title.
- niche: copy EXACTLY one of: {niches}.
- seniority: "entry" for intern/graduate/junior/0-2 years; "senior" for senior/lead/principal/staff/architect
  or 5+ years; otherwise "mid".
- requirements: 4 to 6 distinct TECHNICAL requirements that public evidence (code, notebooks, models, answers,
  competition results, resume projects) could prove. Skip degrees, soft skills, languages spoken, visas, and
  subjective qualities ("clean code", "best practices", "attention to detail"): name tools and techniques.
- name: a short Title Case skill name (e.g. "Model Deployment"), never a sentence.
- For senior roles mark more requirements "specialised" and phrase them at production depth.
- keywords: 4-8 lowercase search terms per requirement: tools, libraries, file names and synonyms a portfolio
  would contain (e.g. for deployment: fastapi, docker, dockerfile, api, endpoint, uvicorn).
- If the input is only a short description of a desired role, infer the typical requirements for it."""

UNDERSTAND_USER = "Job posting or role description:\n\n{job}"

ASSESS_SYSTEM = """You review a developer's public work against job requirements and explain the result TO THEM.
Use ONLY the evidence chunks listed under each requirement. Never assume skills the chunks do not show.
Chunks tagged "code" or "config" are the developer's actual files; README, profile and resume chunks are
their own description of the work. Code that uses a tool is stronger evidence than a sentence claiming it,
but a specific claim (a project, course or tool named in a README or resume) is still partial evidence (tier 2),
not a gap.

Judge the SKILL, not the exact project topic: e.g. deploying web APIs with FastAPI and Docker is real
deployment evidence even if the API does not serve a machine-learning model; say what is missing instead.

Tiers:
- 3 = strong: the chunks show direct, substantial use of this skill.
- 2 = partial: related or shallow evidence, or it covers only part of the requirement.
- 1 = gap: nothing relevant in the chunks.
{seniority_bar}

Write to the developer in the second person ("you", "your repo"). Never write "the candidate" or "the user".
For each requirement return, in the same order: its number, a tier, a short coverage summary (max 14 words),
citations, and next_steps.
Coverage: for tier 1 or 2, shaped like "Your <work> shows <skill>, but <specific missing piece>"; for tier 3, just
"Your <work> shows <skill>" (do not invent a gap). Be SPECIFIC about anything missing: name the tool, feature,
technique or measurable result the requirement asks for that the chunks do not show. Never use vague phrases like
"lacks detailed implementation", "needs more depth" or "could be improved".
Never call something missing, or ask the developer to add it, if a chunk already shows it.
next_steps (tier 1 or 2: 2 to 3 items; tier 3: at most 1, toward production depth): each is
"<missing piece>: <what to build, add or show, and where>", max 25 words, pointing at one of your real repos or
files when it fits. Prefer evidence an employer can check: a feature, a test suite, an evaluation with numbers,
a deployment, a README section.
Citations: at most 3, ONLY chunk ids listed under that same requirement (like "c4"), and ONLY chunks that show
relevant work. Never cite a chunk just to say it is unrelated. Each note is one sentence (max 20 words) to the
developer, shaped like "Your <repo or file name> shows you can <skill>".
Use the real names from the chunks. Never copy these templates or invent repo, file or tool names.
Cite nothing when no chunk is relevant."""

ASSESS_USER = "{blocks}"

PROJECTS_SYSTEM = """You design portfolio projects that let a developer PROVE the skills they are missing for a
target role. Write TO THE DEVELOPER in the second person ("you will build ...").

A good project here:
- Proves a gap. It targets 1 or 2 skills rated 1 or 2 (tags copied exactly from the skill list) and its finished
  state IS the evidence an employer checks for them: a test suite, an evaluation with numbers, a database schema
  with migrations, a deployed and documented endpoint, a CI pipeline, a benchmark. Use the specific gaps listed.
- Is useful: something a real person or team would use or learn from, such as a developer tool, library, CLI,
  benchmark, internal service, an extension of one of the developer's own repos, or a contribution to an
  open-source project they already use.
- Is unique: a specific, concrete problem. Avoid overused ideas: todo list, weather, calculator, portfolio site,
  generic chatbot, sentiment analysis, stock prediction, movie or product recommender, clone of a famous app.
- Is not themed on a country, city or spoken language unless the target role itself asks for that.

Rules:
- A project is a NEW, substantial build of 1 to 4 weeks, not a chore. Small fixes (add docs, add a test file,
  push code, write a README section) are already given to the developer elsewhere; never propose them.
- Set each project in a DIFFERENT one of the problem areas listed in the input, and make it a concrete tool or
  system that someone in that area would actually use.
- Exactly 3 projects, clearly different from each other in problem and deliverable. At most one may extend an
  existing repo of the developer's (name it); never rebuild a project they already have.
- Pitch the depth at the role's seniority: {seniority}. Duration between 1 and 4 weeks.
- description: max 30 words: the problem it solves and who would use it.
- steps: 3 or 4 instructions, each max 15 words, naming concrete tools and files.
- proof: one sentence, max 25 words: what an employer can check when it is done, which skill it proves, and a
  measurable result where possible.
- Use real tool and repo names from the input. Never copy wording from these instructions."""

PROJECTS_USER = """Target role: {title} ({niche}, {seniority})

Skills (name: tier, 3=strong 2=partial 1=gap):
{skills}

Skills to prove (rated 1 or 2), with what the role needs:
{gaps}

Problem areas, one per project: {areas}

Your existing projects (do not repeat): {existing}
Languages and tools seen in your evidence: {stack}"""

JOBS_SYSTEM = """You judge how ready a developer is for each job posting, based only on their skill tiers.
3 = ready to apply (meets most core requirements now), 2 = nearly ready (one or two gaps), 1 = stretch role.
Senior, lead, head, principal or manager roles are stretch roles unless most skills are tier 3.
Return one entry per posting with its index."""

JOBS_USER = """Developer skills (tier 3=strong, 2=partial, 1=gap):
{skills}

Postings:
{postings}"""
