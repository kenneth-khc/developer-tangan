# DeveloperTangan — User Flow & Verification Design

*Education track · design reference for the build team · 2026-12-05*

---

## Purpose

This document specifies the end-to-end user flow for DeveloperTangan and the verification engine that makes the word *"verified"* mean something. The product's defensibility does not come from AI gap-analysis — a plain LLM can do that step. It comes from the layer around the LLM: reading a user's **actual** work from the platforms they already use, verifying it against a defined spec, and closing skill gaps only when real evidence is produced. This is the reference for the people building that layer.

---

## Design principles

These are the non-negotiables that shape every decision below.

1. **Verified evidence over self-report.** A resume and a README are *claims*. We work from what can be checked: real repositories, real competition scores, real artifacts. The ingestion-and-verification layer is the product; the AI mapping is a component.

2. **The account and the binding are the product.** Without a bound account, DeveloperTangan is nothing more than a prompt into a public LLM. Account creation and platform binding are therefore required, not optional friction — they are the exact thing that separates us from ChatGPT. The mitigation for signup drop-off is a **pre-bound example journey** (a sample profile users can explore before committing their own OAuth), not a no-account mode that would undercut the value proposition.

3. **Verification is an accepted arms race.** No verification check is bulletproof, and we do not pretend otherwise. We ship the *basics* that defeat the laziest attacks, and harden over time. Stating this openly is a strength, not a weakness.

4. **Check against a defined spec, not a vibe.** Every suggested project ships with explicit, machine-checkable acceptance criteria *at suggestion time*. Verification checks the work against that contract — never a subjective judgement of "is this good." This is what makes our verification better than an LLM opinion.

5. **Evidence strength is a function, not a lookup.** How much a piece of work counts is a function of **verifiability × completeness × documentation** — not platform tier alone. A well-documented Kaggle write-up can outweigh an undocumented GitHub dump.

---

## The user flow

End to end:

1. **Account creation.** The user creates an account, which persists their bindings, journeys, and gap history.

2. **Bind online platforms.** The user connects one or more platform accounts. **At least one must be a platform that shows practical work** (e.g. Kaggle for data competitions). Binding establishes the author identity used later for verification. *(Supported platforms and their schema: see next section.)*

3. **Upload a target job.** The user submits the job description they want to apply for. This is the contract everything downstream maps against.

4. **Surface past work for deep scan.** The system scans the bound platforms and surfaces the user's **past projects**. The user selects which projects they want the system to **deep-scan**, ranked by relevance to the target job.

5. **Deep scan → gap analysis.** The system runs a deep scan on the selected projects and determines the **gaps** between the user's demonstrated skills and the job's requirements.

6. **Suggest gap-closing items, matched to platform type.** The system recommends ways to close each gap, shaped by what the user's bound platforms can actually verify:
   - **GitHub / GitLab** → build a project from scratch (*build-based journey*).
   - **Kaggle** → relevant past / late-submission competitions.
   - **CTFtime** → relevant past / late-submission CTF competitions (only those whose organizers keep submissions open).
   - *Build-based journeys are available for GitHub / GitLab only*, where source code can be obtained and verified.

7. **Start an upskilling journey.** The user begins the suggested project or competition prep. Progress is tracked against the gap it is meant to close.

---

## Platform support & evidence schema

| Platform | Evidence yielded | Build-based journey | How it's verified |
|---|---|---|---|
| **GitHub** | Source code, commit history, project artifacts | ✅ Yes | Clone/pull bound source → fork + commit checks → static analysis → ephemeral-VM criteria check |
| **GitLab** | Source code, commit history, project artifacts | ✅ Yes | As GitHub |
| **Kaggle** | Competition scores, notebooks, write-ups | ❌ No | Read stored (incl. late) submission score; difficulty gauged from scoreboard |
| **CTFtime** | Competition participation, points | ❌ No | Monitor score / solves for competitions with open submissions |
| **itch.io** | Shipped game/app artifact | ❌ No | Verify shipped artifact exists; evidence weighted by completeness |

> **Schema to define before build:** the exact fields stored per bound account (platform, handle, auth token/scope, verified author identity, last-sync timestamp), and the per-platform API/scrape method for pulling evidence. See *Open questions*.

---

## Build-based verification engine (GitHub / GitLab)

This is the core of the product and where the engineering difficulty concentrates.

**The "check in" flow.** During a build-based journey, the user clicks **Check in**. The system then:

1. **Pulls the author-bound source.** Clones/pulls the repository from the user's bound platform (GitHub for the MVP). Only source bound to the user's verified identity is accepted.

2. **Runs author & integrity checks.** Hard-flags **forks**; inspects **commit history and cadence** (real work has a history, a dump has one commit); checks account age and that commits are attributable to the bound identity. *No single check is decisive — these are layered signals.*

3. **Runs static analysis.** Inspects the code for the artifacts the gap requires (e.g. Kubernetes manifests, a Dockerfile, the required libraries, tests, CI config) without executing anything.

4. **Runs the project in an ephemeral, isolated VM.** An agent connects to a throwaway, isolated VM and verifies the project against its **stated acceptance criteria**. Because we control the VM, we can check runtime requirements directly, not just that it compiles.

**Two things that make this defensible:**

- **Isolation is the hard part — budget for it.** We are executing untrusted code from strangers. The risk is not cost (cost implies value); it is **security isolation**: crypto-miners, fork bombs, data exfiltration, network abuse. The VM must be a one-shot throwaway with **no network egress**, hard CPU/memory/time caps, and strong tenant isolation (e.g. microVM/gVisor-class sandboxing). Getting this wrong turns our verifier into someone else's free compute.

- **Criteria are defined up front and must be machine-checkable.** Acceptance criteria are stated *when the project is suggested*, so a check-in verifies against a contract, not an opinion. Criteria must be binary and measurable — "exposes a `/predict` endpoint returning 200", "Dockerfile builds", "test suite passes" — never "is well-architected." Vague criteria drag verification back into subjective judgement.

**Gap closure.** When the stated criteria are hit, the gap closes.

---

## Time-based verification (competitions)

For competition-based items the agent does not run code — it reads results.

- **Kaggle.** Late submissions still store a score, which the agent retrieves. Difficulty and standing are gauged from the **scoreboard** (confirm the late score is retrievable by our agent, not only visible to the user — see *Open questions*).

- **CTFtime.** Whether past submissions remain open depends on the organizer, so we **only ever suggest competitions whose organizers keep submissions open** — turning a platform limitation into a curation rule.

- **Difficulty weighting.** The agent uses the competition scoreboard to gauge how hard the result was, so an equivalent score on a harder competition counts for more.

**Gap closure.** When the competition criteria (e.g. a target score/percentile) are hit, the gap closes.

---

## Evidence-strength model

Evidence is rated **direct / medium / thin** by a function, not a platform lookup:

```
evidence_strength = f(verifiability, completeness, documentation, anti-fork signals)
```

- **Verifiability** — can we confirm the user produced it? (bound author identity, commit history, non-fork, live score)
- **Completeness** — is the artifact finished and functional, or a stub?
- **Documentation** — is the work explained (README, notebook commentary, write-up)?
- **Anti-fork signals** — originality checks that lower the score for copied/forked work.

Consequence: a **documented, reproduced, explained** Kaggle or CTF write-up can score higher than an **undocumented** GitHub repo, regardless of platform tier. This also rewards the behaviour we want — documenting work — which is itself an employability signal.

---

## Anti-gaming stance

State it plainly: **verification is an arms race, and we ship the basics first.** The basics, in priority order:

1. **Fork detection** — kills the laziest attack (fork a polished repo, submit as yours) for near-zero effort. Ship this first.
2. **Commit history & cadence** — distinguishes real work from a one-commit dump.
3. **Author binding** — only source attributable to the bound identity counts.
4. **Account age / provenance** — cheap signal against throwaway accounts.
5. **Gap-specific demonstration** — the work must prove the *specific* missing skill, which copied/generic projects usually don't.

No single check is bulletproof; the layering is the defense, and we harden it over time.

---

## MVP scope vs Phase 2

**MVP (demo-ready, low-risk):**
- Account + bind **GitHub only**.
- Upload JD → deep scan selected repos → gap map.
- Suggest a build project for one gap, with machine-checkable acceptance criteria.
- **Check in** = clone + fork/cadence check + **static analysis** (no code execution).
- Gap closes on static criteria.

**Phase 2 (vision — keep in the narrative, don't bet the 48h build on it):**
- Ephemeral-VM **runtime** verification with full isolation.
- Kaggle / CTFtime **competition monitoring**.
- Additional platforms (GitLab, itch.io, more).

> Framing note: the VM/runtime verification is genuinely impressive *as a vision* and signals technical seriousness — keep it in the pitch narrative. Just don't make the live demo depend on building a secure multi-tenant code-execution sandbox in a weekend.

---

## Resolved questions (researched 2026-12-05)

1. **Kaggle late-score retrieval — ✅ Fully supported, officially.** The Kaggle Public API exposes submission scores directly: `kaggle competitions submissions` returns each submission's status and public/private score, and `kaggle competitions submit --wait` is explicitly designed to block and print the public score "useful in CI" — exactly our agent's use case. Leaderboard data is also retrievable (`kaggle competitions leaderboard`), and Kaggle offers OAuth 2.0 scopes (`competitions.get`, `competitions.submit`) and even an official MCP server. **Caveats:** the user must accept the competition rules before submitting, and late submissions are scored but do **not** appear on the official ranked leaderboard — so we verify *score*, not live *rank*. Difficulty can be inferred by comparing the user's score against the retrievable leaderboard distribution.

2. **CTFtime access — ✅ Public API for metadata/results, but not submissions (by design).** CTFtime has a public REST API (`https://ctftime.org/api/v1/`) exposing events past and upcoming, teams, rankings, and results. Crucially, **CTFtime does not host challenges or accept submissions** — individual organizers run their own platforms. So CTFtime gives us: event discovery, each event's **weight/rating** (a built-in difficulty signal — use this directly), and post-event results/standings. Live scoring during an open competition happens on the *organizer's* platform. This confirms the design rule: only suggest competitions whose organizers keep submissions open, and use CTFtime's API for difficulty (weight) and result verification.

3. **VM isolation tech — ✅ Use Firecracker microVMs (or Kata) for untrusted execution.** Clear 2026 consensus: for arbitrary, multi-tenant, untrusted code, **Firecracker** is the recommended boundary — a real KVM microVM with its own guest kernel (~50k lines of Rust VMM), the same tech AWS Lambda and Fargate use to isolate untrusted tenants, booting in ~125ms. gVisor (user-space syscall-intercepting kernel) is the lighter middle tier — fine for CI/PR-style checks but a weaker boundary. Recommended pattern: **gVisor for the MVP's static/CI-grade checks, Firecracker for Phase 2 runtime execution of strangers' code.** Policy for either: no network egress, hard CPU/memory/time caps, one-shot teardown per check-in.

### Still to design (not researchable — our decisions)

4. **Acceptance-criteria authoring** — how the system turns a gap + a suggested project into binary, machine-checkable pass conditions. *Recommendation:* generate criteria at suggestion time as a small declarative checklist (artifact presence, build success, endpoint/response assertions, test-pass), stored with the journey so the check-in agent evaluates against a fixed contract.
5. **Bound-account schema** — fields and auth scopes per platform binding (platform, handle, OAuth scope, verified author identity, last-sync). GitHub's API gives fork status (`fork: true`) and full commit history for the author/cadence checks out of the box.
6. **Supported-platform list** — lock the v1 set (MVP: GitHub only) and the evidence type each yields.
