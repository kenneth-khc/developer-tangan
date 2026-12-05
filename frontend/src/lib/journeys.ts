// Journeys: a plan item you've started, checked in until every acceptance criterion passes (which raises the gaps it
// targets). Check-ins are simulated as in the old prototype: each one finds about another third of the criteria met.
import type { Tier } from "@/lib/api"
import { checkinFailureReason, impactOf, slug, type PlanItem, type ResultSkill } from "@/lib/demo"
import { getState, secretVault, toast, update, type Account, type Journey } from "@/lib/store"
import { confirmAction } from "@/components/confirm"

export const sessionJourneys = (session: Account | null, sessionId: string | null) =>
  (session?.journeys || []).filter((journey) => journey.sessionId === sessionId)

/** Tiers added to each skill by passed journeys. */
export function journeyGains(journeys: Journey[]) {
  const gains = new Map<string, number>()
  for (const journey of journeys.filter((entry) => entry.status === "closed")) {
    for (const name of journey.skills) gains.set(name, (gains.get(name) || 0) + impactOf(journey, name))
  }
  return gains
}
export const effectiveTier = (skill: ResultSkill, gains: Map<string, number>) => Math.min(3, skill.tier + (gains.get(skill.name) || 0)) as Tier

export function journeyProgress(journey: Journey) {
  const total = journey.criteria.length || 1
  const done = journey.checked.length
  return { total, done, pct: Math.round((done / total) * 100) }
}
export function journeyForSkill(journeys: Journey[], name: string) {
  const list = journeys.filter((journey) => journey.skills.includes(name))
  return list.find((journey) => journey.status === "closed") || list[0]
}

export function submissionUrlFor(session: Account | null, item: { platform: string; title: string }) {
  const handle = session?.linked?.GitHub?.handle || session?.linked?.GitLab?.handle || "your-handle"
  const host = item.platform === "GitLab" ? "gitlab.com" : "github.com"
  return `https://${host}/${handle}/${slug(item.title)}-submission`
}

// Run on every check-in before the criteria: the anti-gaming basics, in priority order.
export function integrityChecks(session: Account | null, journey: Journey) {
  const handle = session?.linked?.[journey.platform]?.handle || "your-handle"
  if (journey.kind !== "build") return [{ label: "Result read from your bound account", detail: `${journey.platform} @${handle}, not a screenshot or self-report` }]
  return [
    { label: "Not a fork", detail: "Forked repositories can't count as your work" },
    { label: "Commit history", detail: "14 commits over 23 days, not a one-commit upload" },
    { label: "Author binding", detail: `Commits are attributable to @${handle}` },
    { label: "Account provenance", detail: `@${handle} is older than 90 days` },
  ]
}

export function startJourney(item: PlanItem, sessionId: string, skills: ResultSkill[]) {
  const { session } = getState()
  if (!session) return null
  const targeted = item.skills.map((name) => skills.find((skill) => skill.name === name)).filter((skill): skill is ResultSkill => !!skill)
  const skill = targeted.sort((a, b) => a.tier - b.tier)[0] || { name: item.skills[0] }
  const journey: Journey = {
    id: `j${Date.now()}`,
    sessionId,
    key: item.key,
    kind: item.kind,
    platform: item.platform,
    title: item.title,
    skill: skill.name,
    skills: [...item.skills],
    criteria: item.criteria.length ? [...item.criteria] : [{ text: "The work is bound to your account", check: "static" }],
    impact: { ...item.impact },
    score: item.score || null,
    history: [],
    diff: item.diff || "",
    submissionUrl: item.kind === "build" ? submissionUrlFor(session, item) : "",
    checked: [],
    failed: [],
    status: "active",
    started: new Date().toISOString(),
  }
  update((s) => void s.session!.journeys.push(journey))
  toast(`Journey started. It closes ${item.skills.join(" and ")}.`)
  return journey.id
}

export async function cancelJourney(id: string) {
  const journey = getState().session?.journeys.find((entry) => entry.id === id)
  if (!journey || journey.checking) return false
  const reopen = journey.status === "closed" ? " The closed gap will reopen." : ""
  const ok = await confirmAction({
    title: `Cancel “${journey.title}”?`,
    description: `Its progress will be lost.${reopen}`,
    confirmLabel: "Cancel journey",
    cancelLabel: "Keep it",
    destructive: true,
  })
  if (!ok || !getState().session?.journeys.includes(journey)) return false
  secretVault.delete(`journey:${id}`)
  update((s) => void (s.session!.journeys = s.session!.journeys.filter((entry) => entry !== journey)))
  toast("Journey cancelled.")
  return true
}

function checkinPreamble(session: Account | null, journey: Journey, resultMet: boolean) {
  const handle = session?.linked?.[journey.platform]?.handle || "your-handle"
  if (journey.kind === "build") {
    const repoPath = (journey.submissionUrl || submissionUrlFor(session, journey)).replace(/^https?:\/\/[^/]+\//, "")
    const runtime = journey.criteria.some((criterion) => criterion.check === "runtime")
    return [
      `$ developer-tangan check-in --repo ${repoPath}`,
      `→ cloned ${repoPath} from ${journey.platform} (read-only)`,
      "→ fork check: not a fork",
      "→ commit history: 14 commits over 23 days",
      `→ author binding: commits attributable to @${handle}`,
      `→ account provenance: @${handle} is older than 90 days`,
      "→ static analysis: reading files, routes, tests and CI config (no code is run)",
      ...(runtime ? ["→ runtime checks: the isolated VM is Phase 2; these results are simulated"] : []),
    ]
  }
  if (journey.platform === "Kaggle") {
    const target = journey.score?.target ?? 0.43
    const top = journey.score?.top ?? 40
    const score = (target * (resultMet ? 1.026 : 0.74)).toFixed(4)
    const place = resultMet ? top - 3 : top + 22
    return [
      "$ developer-tangan check-in --platform Kaggle",
      `$ kaggle competitions submissions --user ${handle}`,
      "→ reading the stored result from your bound account",
      "→ late submission 4821331 · status: complete (late entries get no leaderboard rank)",
      `→ public score ${score} · target ${target.toFixed(3)} · about the top ${place}% of the final leaderboard`,
    ]
  }
  return [
    "$ developer-tangan check-in --platform CTFtime",
    `$ ctftime results --team ${handle}`,
    "→ reading the event results from your bound account",
    `→ event 2814 · team result found · solves ${resultMet ? "3/5" : "0/5"} · event weight 42.7`,
  ]
}

const STEP_MS = 380
/** Check-ins are incremental: met criteria stay met while they keep passing; each reports what's new. */
export function runCheckIn(id: string) {
  const { session } = getState()
  const journey = session?.journeys.find((entry) => entry.id === id)
  if (!journey || journey.status === "closed" || journey.checking) return
  const criteria = journey.criteria
  const before = new Set(journey.checked)
  const round = journey.history.length + 1
  const target = Math.min(criteria.length, Math.max(before.size + 1, Math.ceil((criteria.length * round) / 3)))
  const newly = new Set(criteria.map((_, index) => index).filter((index) => !before.has(index)).slice(0, target - before.size))
  const met = (index: number) => before.has(index) || newly.has(index)
  const resultIndex = criteria.findIndex((criterion) => criterion.check === "result" && /score|solved/i.test(criterion.text))
  const injected = [...(secretVault.get(`journey:${id}`)?.keys() ?? [])]
  const reasons: (string | null)[] = criteria.map(() => null)

  update(() => {
    journey.checking = true
    journey.liveRows = {}
    journey.liveLog = [
      ...checkinPreamble(session, journey, resultIndex < 0 || met(resultIndex)),
      ...(injected.length ? [`→ secrets: ${injected.join(", ")} injected into the sandbox as environment variables (values never logged)`] : []),
      `→ check-in ${round}: ${before.size} of ${criteria.length} criteria met so far`,
    ]
  })
  criteria.forEach((criterion, index) => {
    setTimeout(() => {
      const ok = met(index)
      const simulated = ok && criterion.check === "runtime"
      const reason = ok ? "" : checkinFailureReason(criterion)
      if (reason) reasons[index] = reason
      const mark = !ok ? "· NOT YET" : newly.has(index) ? (simulated ? "◇ SIM NEW" : "✓ NEW    ") : simulated ? "◇ SIM    " : "✓ STILL  "
      update(() => {
        journey.liveRows![index] = { ok, simulated, newly: newly.has(index), reason }
        journey.liveLog!.push(`${mark} [${criterion.check}] ${criterion.text}${reason ? ` — ${reason}` : ""}`)
      })
    }, STEP_MS * (index + 1))
  })
  setTimeout(() => {
    const checked = criteria.map((_, index) => index).filter(met)
    const passed = checked.length === criteria.length
    update(() => {
      journey.checked = checked
      journey.failed = criteria.map((_, index) => index).filter((index) => !met(index))
      journey.status = passed ? "closed" : "active"
      journey.closedAt = passed ? new Date().toISOString() : null
      journey.history.push({ at: new Date().toISOString(), passed: checked.length, total: criteria.length, newly: newly.size })
      journey.lastCheck = {
        passed,
        at: new Date().toISOString(),
        newly: [...newly],
        reasons,
        log: [
          ...(journey.liveLog || []),
          passed ? "→ all criteria met: journey passed" : `→ ${checked.length}/${criteria.length} met (+${newly.size}); check in again after your next push`,
          ...(injected.length ? ["→ sandbox destroyed; the injected secrets went with it"] : []),
        ],
      }
      journey.checking = false
      delete journey.liveLog
      delete journey.liveRows
    })
    toast(passed ? `Journey passed: ${journey.skills.join(", ")} moved up.` : `Check-in ${round}: ${checked.length}/${criteria.length} criteria met (+${newly.size}).`)
  }, STEP_MS * (criteria.length + 1) + 250)
}

/** The repository a build journey checks: one you own on the bound platform. It is only ever read. */
export function setJourneyRepo(id: string, value: string) {
  const { session } = getState()
  const journey = session?.journeys.find((entry) => entry.id === id)
  if (!journey) return false
  const handle = session?.linked?.[journey.platform]?.handle
  const host = journey.platform === "GitLab" ? "gitlab.com" : "github.com"
  let url: URL | null = null
  try {
    url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`)
  } catch {
    url = null
  }
  const [owner, name] = url ? url.pathname.split("/").filter(Boolean) : []
  if (!url || !(url.hostname === host || url.hostname.endsWith(`.${host}`)) || !name) {
    toast(`Enter a ${journey.platform} repository link, e.g. https://${host}/${handle || "you"}/my-project`)
    return false
  }
  if (handle && owner.toLowerCase() !== handle.toLowerCase()) {
    toast(`That repo belongs to @${owner}. Only repos owned by your bound account (@${handle}) can close a gap.`)
    return false
  }
  update(() => void (journey.submissionUrl = `https://${host}/${owner}/${name}`))
  toast("Repository saved for this journey.")
  return true
}

export function downloadProvisioningScript(journey: Journey) {
  const blob = new Blob([provisioningScript(journey)], { type: "text/x-shellscript" })
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = `${slug(journey.title)}-provision.sh`
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  toast("Provisioning script downloaded.")
}

function provisioningScript(journey: Journey) {
  const repoUrl = journey.submissionUrl || submissionUrlFor(getState().session, journey)
  const criteria = journey.criteria.map((criterion, index) => `#   ${index + 1}. [${criterion.check}] ${criterion.text}`).join("\n")
  // only the names: a downloaded file must never contain a secret's value
  const secrets = [...(secretVault.get(`journey:${journey.id}`)?.keys() ?? [])]
  const secretsDoc = secrets.length
    ? `#\n# Secrets\n# -------\n# The check-in injects these as environment variables. Their values are not in\n# this file: export them in your shell before running it.\n${secrets.map((name) => `#   ${name}`).join("\n")}\n`
    : ""
  const secretsCheck = secrets.length
    ? `\n# Secrets come from your environment, never from this file.\n${secrets.map((name) => `: "\${${name}:?export ${name} before running this script}"`).join("\n")}\n`
    : ""
  const dockerEnv = secrets.map((name) => `-e ${name} `).join("")
  return `#!/usr/bin/env bash
# =============================================================================
# DeveloperTangan — check-in provisioning script
# =============================================================================
# Journey:         ${journey.title}
# Gap(s):          ${journey.skills.join(", ")}
# Platform:        ${journey.platform}
# Submission repo: ${repoUrl}
# Generated:       ${new Date().toISOString()}
# Run with:        bash <this-file>
#
# This script is for inspecting the environment locally. The real check-in
# uses a one-shot VM with no network egress after provisioning.
#
# What this script does
# ---------------------
# 1. Creates a throwaway working directory (your repository is never modified).
# 2. Clones the submission repository bound to your account.
# 3. Detects Node.js or Python and installs the project's dependencies.
# 4. Builds and starts the service when a Dockerfile is present.
# 5. Waits for the documented health endpoint so you can run checks by hand.
#
# What it does NOT do
# -------------------
# - It does not run the acceptance checks; those run in the isolated check-in.
# - It does not push, commit or modify your submission repository.
# - It does not bypass the check-in: the same criteria are still verified.
#
# Safety
# ------
# Run this in a disposable VM or container, never on your laptop. The real
# check-in runs with no network egress after provisioning, hard CPU/memory/time
# caps and a one-shot teardown. Never run untrusted code without those limits.
#
# Requires: git, bash, and either Node.js or Python. Docker and curl are used
# when the project provides a Dockerfile and a /health endpoint.
#
# Acceptance criteria this environment must support
# -------------------------------------------------
${criteria}
${secretsDoc}# =============================================================================
set -euo pipefail
${secretsCheck}
# The repository you chose for this journey. The checker only reads it.
REPO_URL="${repoUrl}"

# Everything happens outside the repository so your checkout stays clean.
# The workdir is kept on purpose so you can inspect the installed environment.
WORKDIR="$(mktemp -d -t devtangan-checkin-XXXXXX)"
PORT="8000"

# 1. Clone the bound submission repository.
echo "==> Cloning $REPO_URL"
git clone --depth=50 "$REPO_URL" "$WORKDIR/repo"
cd "$WORKDIR/repo"

# 2. Install dependencies. The project may be Node.js or Python.
if [ -f package.json ]; then
  echo "==> Installing Node.js dependencies"
  if [ -f pnpm-lock.yaml ]; then
    corepack enable
    pnpm install --frozen-lockfile
  elif [ -f yarn.lock ]; then
    yarn install --immutable
  else
    npm ci 2>/dev/null || npm install
  fi
elif [ -f requirements.txt ]; then
  echo "==> Installing Python dependencies"
  python3 -m venv "$WORKDIR/venv"
  . "$WORKDIR/venv/bin/activate"
  pip install --upgrade pip
  pip install -r requirements.txt
elif [ -f pyproject.toml ]; then
  echo "==> Installing the Python project"
  python3 -m venv "$WORKDIR/venv"
  . "$WORKDIR/venv/bin/activate"
  pip install --upgrade pip
  pip install .
else
  echo "==> No dependency manifest found; continuing with the repository as-is"
fi

# 3. Build and start the service when a Dockerfile is present.
if [ -f Dockerfile ]; then
  echo "==> Building the container"
  docker build -t devtangan-checkin .
  # Adjust 8000 if the container listens on another port.
  echo "==> Starting the service on port $PORT"
  docker run -d --name devtangan-checkin ${dockerEnv}-p "$PORT":8000 devtangan-checkin
else
  echo "==> No Dockerfile found; start the service manually if the project has one"
fi

# 4. Wait for the health endpoint used by the acceptance criteria.
if [ -f Dockerfile ]; then
  echo "==> Waiting for http://127.0.0.1:$PORT/health"
  for attempt in $(seq 1 30); do
    if curl --fail --silent "http://127.0.0.1:$PORT/health" >/dev/null; then
      echo "Service is healthy."
      break
    fi
    sleep 1
  done
fi

# 5. Hand over to the checks.
echo "==> Environment ready."
echo "Repository: $WORKDIR/repo"
echo "Stop the container with: docker rm -f devtangan-checkin"
echo "Remove the workdir with: rm -rf \\"$WORKDIR\\""
echo "Run the acceptance checks from the repository, or use the DeveloperTangan check-in."
`
}
