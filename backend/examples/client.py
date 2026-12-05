"""Minimal client for the Profile ↔ Job Fit API, using only the Python standard library.

Usage:
  python examples/client.py --title "Data Analyst Intern" --description job.txt \
      --github octocat --resume cv.pdf [--website https://example.dev] [--ai] [--url http://127.0.0.1:8000] [--key KEY]

As a library:
  from examples.client import analyze
  report = analyze("Data Analyst Intern", open("job.txt").read(), resume_path="cv.pdf", github="octocat")
"""

import argparse
import base64
import json
import os
import sys
import textwrap
import urllib.error
import urllib.request


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str, details=None):
        super().__init__(f"{status} {code}: {message}")
        self.status, self.code, self.message, self.details = status, code, message, details


def analyze(
    job_title: str,
    job_description: str,
    *,
    resume_path: str | None = None,
    resume_text: str | None = None,
    github: str | None = None,
    websites: list[str] | None = None,
    profiles: dict[str, str] | None = None,
    mode: str = "rules",
    base_url: str = os.getenv("FIT_API_URL", "http://127.0.0.1:8000"),
    api_key: str | None = os.getenv("FIT_API_KEY"),
    timeout: float = 240,
) -> dict:
    """Call POST /v1/analyze/json and return the FitReport as a dict. Raises ApiError on failure.

    `profiles` takes any of: gitlab_username, stackoverflow_user, codeforces_handle,
    huggingface_username, kaggle_username (a username or a profile link each).
    mode="ai" lets the server's AI model read the job, judge the evidence and suggest projects (if set up).
    """
    payload: dict = {"job": {"title": job_title, "description": job_description},
                     "github_username": github, "website_urls": websites or [], "mode": mode, **(profiles or {})}
    if resume_path:
        with open(resume_path, "rb") as f:
            payload["resume"] = {"filename": os.path.basename(resume_path),
                                 "content_base64": base64.b64encode(f.read()).decode()}
    elif resume_text:
        payload["resume"] = {"text": resume_text}

    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["X-API-Key"] = api_key
    req = urllib.request.Request(f"{base_url.rstrip('/')}/v1/analyze/json",
                                 data=json.dumps(payload).encode(), headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        try:
            err = json.load(e)["error"]
        except (ValueError, KeyError):
            raise ApiError(e.code, "http_error", e.reason) from e
        raise ApiError(e.code, err["code"], err["message"], err.get("details")) from e


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--title", required=True, help="Job title")
    p.add_argument("--description", required=True, help="Path to a text file with the job posting")
    p.add_argument("--resume", help="Path to resume (PDF, DOCX or TXT)")
    p.add_argument("--github", help="GitHub username")
    p.add_argument("--gitlab", help="GitLab username or link")
    p.add_argument("--stackoverflow", help="Stack Overflow profile link or user ID")
    p.add_argument("--codeforces", help="Codeforces handle or link")
    p.add_argument("--huggingface", help="Hugging Face username or link")
    p.add_argument("--kaggle", help="Kaggle username or link")
    p.add_argument("--website", action="append", default=[], help="Website URL (repeatable)")
    p.add_argument("--url", default=os.getenv("FIT_API_URL", "http://127.0.0.1:8000"), help="API base URL")
    p.add_argument("--key", default=os.getenv("FIT_API_KEY"), help="API key, if the server requires one")
    p.add_argument("--ai", action="store_true", help="AI mode: the server's AI model reads the job and suggests projects")
    p.add_argument("--json", action="store_true", help="Print the full JSON report")
    a = p.parse_args()

    with open(a.description, encoding="utf-8") as f:
        description = f.read()
    try:
        profiles = {k: v for k, v in {"gitlab_username": a.gitlab, "stackoverflow_user": a.stackoverflow,
                                      "codeforces_handle": a.codeforces, "huggingface_username": a.huggingface,
                                      "kaggle_username": a.kaggle}.items() if v}
        r = analyze(a.title, description, resume_path=a.resume, github=a.github, websites=a.website,
                    profiles=profiles, mode="ai" if a.ai else "rules", base_url=a.url, api_key=a.key)
    except ApiError as e:
        print(f"Error: {e}", file=sys.stderr)
        if e.details:
            print(json.dumps(e.details, indent=2), file=sys.stderr)
        sys.exit(1)

    if a.json:
        print(json.dumps(r, indent=2))
        return
    n = r["narrative"]
    wrap = lambda t: textwrap.fill(t, 100)  # noqa: E731
    print(n["headline"], "\n")
    for heading, text in (("Summary", n["summary"]), ("What's working", n["strengths"]),
                          ("What's holding you back", n["gaps"])):
        print(f"{heading}\n{wrap(text)}\n")
    if n["next_steps"]:
        print("Next steps")
        for i, s in enumerate(n["next_steps"], 1):
            print(f"{i}. {s['title']}  [{s['priority']}, {s['effort']}]")
            print(textwrap.indent(wrap(f"Why: {s['why']}") + "\n" + wrap(f"How: {s['how']}"), "   "))
    if r.get("project_ideas"):
        print("\nProjects to build for this job")
        for i in r["project_ideas"]:
            print(f"- [{i['difficulty']}, {i['effort']}] {i['title']}")
            print(textwrap.indent(wrap(i["why"]), "    "))
            if i.get("builds_on"):
                print(f"    Builds on your project {i['builds_on']}.")
            for n, step in enumerate(i["steps"], 1):
                print(f"    {n}. {step}")
            for t in i["tutorials"]:
                print(f"    Guide: {t['title']} ({'/'.join(t['languages'])}) {t['url']}")
    a_ = r.get("analysis", {})
    if a_.get("usage"):
        u = a_["usage"]
        used = ", ".join(sorted(set(u["providers"].values())))
        print(f"\nAI: {used}; {u['calls']} calls, {u['input_tokens']} input / {u['output_tokens']} output tokens")
    warnings = a_.get("warnings", []) + r["profile"]["warnings"] + r["job"]["warnings"]
    if warnings:
        print("\nWarnings:\n" + "\n".join(f"  ! {w}" for w in warnings))


if __name__ == "__main__":
    main()
