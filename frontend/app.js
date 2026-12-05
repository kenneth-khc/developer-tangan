"use strict";

const $ = (id) => document.getElementById(id);
const escapeHTML = (value) => String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const dateLabel = (date) => new Date(`${date}T12:00:00`).toLocaleDateString("en-MY", { day: "numeric", month: "short", year: "numeric" });
const today = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
const chips = (values) => `<div class="chips">${values.map((value) => `<span class="chip">${escapeHTML(value)}</span>`).join("")}</div>`;
const demoAccounts = new Map();
const events = structuredClone(MOCK.events);
let session = null;
let signup = false;
let assessment = null;
let activeModal = null;
let returnFocus = null;
let toastTimer;
let contributionId = 5;

function toast(message) {
  clearTimeout(toastTimer);
  $("toast").textContent = message;
  $("toast").classList.remove("hidden");
  toastTimer = setTimeout(() => $("toast").classList.add("hidden"), 4000);
}

function showError(id, message) {
  $(id).textContent = message;
  $(id).classList.toggle("hidden", !message);
}

function populateSelect(id, values, firstLabel) {
  $(id).replaceChildren();
  if (firstLabel) $(id).add(new Option(firstLabel, "all"));
  values.forEach((value) => $(id).add(new Option(value, value)));
}

function setTheme(theme, persist = true) {
  const dark = theme === "dark";
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  $("brandLogo").src = dark ? "logo/devtangan_split_dark_white.svg" : "logo/devtangan%20logo%20split%20dark%20.svg";
  $("homeLogo").src = dark ? "logo/devtangan_dark.svg" : "logo/devtangan_light.svg";
  const toggle = $("themeToggle");
  toggle.setAttribute("aria-pressed", String(dark));
  toggle.setAttribute("aria-label", `Switch to ${dark ? "light" : "dark"} mode`);
  toggle.title = `Switch to ${dark ? "light" : "dark"} mode`;
  if (persist) {
    try { localStorage.setItem("devtangan-theme", dark ? "dark" : "light"); } catch {}
  }
}

function route() {
  closeModal();
  const requested = location.hash.slice(1);
  let current = ["home", "analyze", "explore", "community", "contribute", "rewards", "login", "profile"].includes(requested) ? requested : "home";
  // Pages that need an account send you to log in first, then back.
  if (PROTECTED_ROUTES.has(current) && !session) {
    authNext = current;
    current = "login";
    history.replaceState(null, "", `${location.pathname}${location.search}#login`);
  } else if (current === "login" && session) {
    current = authNext || "analyze";
    authNext = null;
    history.replaceState(null, "", `${location.pathname}${location.search}#${current}`);
  }
  document.querySelectorAll(".view").forEach((view) => view.classList.toggle("hidden", view.id !== `view-${current}`));
  document.querySelectorAll("[data-route]").forEach((link) => {
    const active = link.dataset.route === current;
    link.classList.toggle("active", active);
    if (active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  if (current === "explore") renderExplore();
  if (current === "community") renderDirectory();
  if (current === "contribute") renderContributor();
  if (current === "rewards") renderRewards();
  if (current === "login") renderLogin();
  if (current === "profile") renderProfile();
  if (current === "analyze") {
    linkReturn = null;
    renderAnalyze();
  }
  window.scrollTo({ top: 0, behavior: "instant" });
}

function openModal(id) {
  returnFocus = document.activeElement;
  activeModal = $(id);
  activeModal.classList.remove("hidden");
  document.body.style.overflow = "hidden";
  document.querySelector("main").inert = true;
  document.querySelector("header").inert = true;
  document.querySelector("footer").inert = true;
  activeModal.querySelector("input, button, select, textarea").focus();
}

function closeModal() {
  if (!activeModal) return;
  activeModal.classList.add("hidden");
  activeModal = null;
  shop.detail = null;
  document.body.style.overflow = "";
  document.querySelector("main").inert = false;
  document.querySelector("header").inert = false;
  document.querySelector("footer").inert = false;
  if (returnFocus?.isConnected) returnFocus.focus();
}

function showDetail(title, content) {
  $("detailTitle").textContent = title;
  $("detailBody").innerHTML = content;
  openModal("detailModal");
}

// ---- Analyze ---------------------------------------------------------------------------------------------------
// Runs entirely in the browser: a sample analysis adapts one of the canned assessments in data.js to the profiles
// and job you enter (evidence only from platforms you listed, tiers lowered for what's missing).

const RESUME_MAX_BYTES = 5 * 1024 * 1024;
const onHost = (hostname, host) => hostname === host || hostname.endsWith(`.${host}`);
const safeUrl = (url) => (/^https?:\/\//i.test(url || "") ? url : "");
let resumeFile = null;
let analysisRunning = false;

function profileHost(value) {
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}

function recognizeProfile(value) {
  const url = profileHost(value);
  return url ? MOCK.platforms.find((platform) => onHost(url.hostname, platform.host)) || null : null;
}

function retiredProfile(value) {
  const url = profileHost(value);
  return url ? MOCK.retired_platforms.find((platform) => platform.hosts.some((host) => onHost(url.hostname, host))) || null : null;
}

function profileLines() {
  return $("profiles").value.split(/\n/).map((line) => line.trim()).filter(Boolean);
}

function pickResume(file) {
  showError("analysisError", "");
  if (!file) return setResume(null);
  if (!/\.(pdf|txt)$/i.test(file.name)) return showError("analysisError", "Your resume must be a PDF or .txt file.");
  if (file.size > RESUME_MAX_BYTES) return showError("analysisError", "Your resume is over 5 MB. Export a smaller PDF and try again.");
  setResume(file);
}

function setResume(file) {
  resumeFile = file;
  if (!file) $("resume").value = "";
  $("resumeName").textContent = file ? file.name : "";
  $("resumeSize").textContent = file ? `${Math.ceil(file.size / 1024)} KB` : "";
  $("resumeAttached").classList.toggle("hidden", !file);
  $("resumeDrop").classList.toggle("hidden", Boolean(file));
}

// Mirrors STAGES in backend/app/pipeline.py.
const ANALYSIS_STAGES = [
  ["scrape", "Fetching your public profiles…"],
  ["understand", "Reading the job requirements…"],
  ["index", "Indexing your evidence…"],
  ["assess", "Matching evidence to each requirement…"],
  ["projects", "Designing projects for your gaps…"],
  ["resources", "Picking learning resources…"],
  ["jobs", "Finding jobs that fit you today…"]
];
const ANALYSIS_TOPICS = [
  ["ml", /\b(machine learning|ml|ai|data|models?|pandas|python|pytorch|tensorflow|scikit|llms?|nlp)\b/gi],
  ["web", /\b(front[- ]?end|react|vue|angular|css|html|ui|ux|accessib\w*|javascript|typescript|next\.?js)\b/gi],
  ["backend", /\b(back[- ]?end|apis?|rest|node(\.js)?|express|sql|postgres\w*|databases?|microservices?|auth\w*)\b/gi],
  ["security", /\b(security|cyber\w*|soc|siem|incidents?|threats?|pen(etration)?[- ]?test\w*|ctfs?|forensics?|vulnerabilit\w*)\b/gi]
];
const SAMPLE_HANDLE = /\/(aisyah-dev|aisyahr|aisyah)(?=\/|$)/;
const EVIDENCE_SOURCE_KINDS = { GitHub: "repo", GitLab: "repo", Kaggle: "notebook" };
const EVIDENCE_KINDS = { code: "Code", config: "Config", repo: "README", profile: "Profile", notebook: "Notebook", resume: "Resume" };
const CODE_KINDS = new Set(["code", "config"]);
const SENIORITY = {
  entry: { label: "Entry-level role", note: "Close the gaps to move every requirement up a tier." },
  mid: { label: "Mid-level role", note: "Mid-level roles expect real, non-trivial use beyond tutorials." },
  senior: { label: "Senior / specialized role", note: "Senior roles expect production depth and ownership." }
};

function pickAssessment(job, platforms) {
  const scores = ANALYSIS_TOPICS.map(([key, pattern]) => [key, job.match(pattern)?.length ?? 0]);
  if (platforms.includes("CTFtime")) scores.find(([key]) => key === "security")[1] += 2;
  const [best] = scores.reduce((top, entry) => (entry[1] > top[1] ? entry : top));
  return MOCK.assessments[best] || MOCK.assessments.ml;
}

function roleTitle(job, fallback) {
  const first = job.trim().split("\n")[0].trim();
  if (!first || /^https?:\/\//i.test(first)) return fallback;
  const title = first.split(/\s+[—–|-]\s+/)[0].replace(/^(role|position|title):\s*/i, "").trim();
  return title.length >= 3 && title.length <= 80 ? title : fallback;
}

function seniorityOf(job) {
  if (/\b(senior|lead|principal|staff|head of)\b/i.test(job)) return "senior";
  if (/\b(mid[- ]?level|intermediate|[3-5]\+?\s*years)\b/i.test(job)) return "mid";
  return "entry";
}

const lowerFirst = (text) => text.charAt(0).toLowerCase() + text.slice(1);

function sampleNextSteps(tier, requirement) {
  if (tier === 3) return ["Show depth: add measurable results (tests, benchmarks or metrics) that show depth."];
  if (tier === 2) return [`Close the gap: extend your existing work so it fully shows you can ${lowerFirst(requirement)}.`];
  return [
    `Build evidence: ship a small public project where you ${lowerFirst(requirement)}.`,
    "Document it: a README that explains the approach and how to run it."
  ];
}

// Same shape as the backend's AssessmentResult (see CLAUDE.md, "Result contract").
function buildSampleResult({ profiles, job, resume, projects = null }) {
  const urls = profiles.split("\n").map((line) => line.trim()).filter(Boolean).map(profileHost).filter(Boolean);
  const profileFor = new Map();
  for (const url of urls) {
    const platform = MOCK.platforms.find((item) => onHost(url.hostname, item.host));
    if (platform && !profileFor.has(platform.name)) profileFor.set(platform.name, url);
  }
  const warnings = MOCK.retired_platforms.filter((platform) => urls.some((url) => platform.hosts.some((host) => onHost(url.hostname, host)))).map((platform) => platform.message);
  if (resume) warnings.push(`Sample mode doesn't read resumes, so ${resume.name} wasn't used as evidence.`);

  const template = pickAssessment(job, [...profileFor.keys()]);
  const skills = template.skills.map((skill) => {
    const evidence = skill.evidence.flatMap((item) => {
      const profile = profileFor.get(item.source);
      if (!profile) return [];
      // Only the projects you chose to evaluate count (labels start with the repo or notebook name).
      if (projects && MOCK.linked_projects[item.source] && !projects.includes(`${item.source}:${item.label.split(/[/ ]/)[0]}`)) return [];
      const handle = profile.pathname.split("/").filter(Boolean).at(-1);
      const url = handle && SAMPLE_HANDLE.test(item.url) ? item.url.replace(SAMPLE_HANDLE, `/${handle}`) : profile.href;
      return [{ ...item, url, kind: item.kind || EVIDENCE_SOURCE_KINDS[item.source] || "profile" }];
    });
    const missing = skill.evidence.length - evidence.length;
    const tier = Math.max(1, skill.tier - missing);
    const coverage = !missing ? skill.coverage : evidence.length ? `${evidence.length} of ${skill.evidence.length} sources found in your profiles` : "No matching evidence";
    return { ...skill, tier, coverage, evidence, next_steps: skill.next_steps || sampleNextSteps(tier, skill.requirement) };
  });
  return {
    warnings,
    result: {
      ...template,
      title: roleTitle(job, template.title),
      seniority: seniorityOf(job),
      skills,
      jobs: template.jobs.map((item) => ({ ...item, url: "", via: "Sample listing" }))
    }
  };
}

function renderProgress(current) {
  const done = Math.min(current, ANALYSIS_STAGES.length);
  $("loadingText").textContent = ANALYSIS_STAGES[current]?.[1] || "Finishing up…";
  $("loadingCount").textContent = `${done}/${ANALYSIS_STAGES.length}`;
  $("loadingBar").style.width = `${Math.max(4, (done / ANALYSIS_STAGES.length) * 100)}%`;
  $("loadingStages").innerHTML = ANALYSIS_STAGES.map(([key, label], index) => `<li class="${index < current ? "done" : index === current ? "running" : ""}" data-stage="${key}">${escapeHTML(label)}</li>`).join("");
}

async function runAnalysis(input) {
  if (analysisRunning) return;
  analysisRunning = true;
  showError("analysisError", "");
  $("analyzeSubmit").disabled = true;
  $("fillSample").disabled = true;
  $("newSession").disabled = true;
  $("resumeRemove").disabled = true;
  $("results").classList.add("hidden");
  $("loading").classList.remove("hidden");
  for (let stage = 0; stage < ANALYSIS_STAGES.length; stage++) {
    renderProgress(stage);
    await new Promise((resolve) => setTimeout(resolve, 350 + Math.random() * 300));
  }
  const { result, warnings } = buildSampleResult(input);
  renderAssessment(result, warnings, true);
  if (session) saveSession(input, result, warnings);
  $("loading").classList.add("hidden");
  $("analyzeSubmit").disabled = false;
  $("fillSample").disabled = false;
  $("newSession").disabled = false;
  $("resumeRemove").disabled = false;
  analysisRunning = false;
  if (!$("view-analyze").classList.contains("hidden")) $("results").scrollIntoView({ block: "start", behavior: "smooth" });
}

const TIERS = {
  3: { key: "met", label: "Strong evidence", short: "Strong", color: "var(--ok)" },
  2: { key: "partial", label: "Partial evidence", short: "Partial", color: "var(--warn)" },
  1: { key: "missing", label: "Evidence gap", short: "Gaps", color: "var(--bad)" }
};
const JOB_TIERS = { 3: "Ready to apply", 2: "Nearly ready", 1: "Stretch role" };

function tierMarkup(tier) {
  return [1, 2, 3].map((level) => `<span class="bar-seg ${level <= tier ? `on tier-${tier}` : ""}"></span>`).join("");
}

// "<specific missing piece>: <what to build>" → bold lead-in.
function nextStepHTML(step) {
  const match = String(step).match(/^([^:]{3,60}):\s+(.+)$/);
  return `<li>${match ? `<strong>${escapeHTML(match[1])}:</strong> ${escapeHTML(match[2])}` : escapeHTML(step)}</li>`;
}

function evidenceHTML(item) {
  const kind = EVIDENCE_KINDS[item.kind];
  const tag = kind && kind !== item.source ? `${item.source} · ${kind}` : item.source;
  const url = safeUrl(item.url);
  const label = url ? `<a href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(item.label)} ↗</a>` : `<span>${escapeHTML(item.label)}</span>`;
  const snippet = CODE_KINDS.has(item.kind) ? `<pre class="map-snippet code"><code>${escapeHTML(item.snippet)}</code></pre>` : `<p class="map-snippet">${escapeHTML(item.snippet)}</p>`;
  return `<li class="map-row"><div class="map-source"><span class="chip">${escapeHTML(tag)}</span>${label}</div>${snippet}<p class="map-note">${escapeHTML(item.note)}</p></li>`;
}

function renderAssessment(result, warnings = [], sample = false) {
  assessment = result;
  const { skills } = result;
  const total = skills.reduce((sum, skill) => sum + skill.tier, 0);
  const overall = total >= skills.length * 2.5 ? 3 : total >= skills.length * 1.5 ? 2 : 1;
  const counts = [3, 2, 1].map((tier) => skills.filter((skill) => skill.tier === tier).length);
  const level = SENIORITY[result.seniority] || SENIORITY.entry;
  $("sampleNotice").classList.toggle("hidden", !sample);
  $("analysisWarningList").innerHTML = warnings.map((warning) => `<li>${escapeHTML(warning)}</li>`).join("");
  $("analysisWarnings").classList.toggle("hidden", !warnings.length);
  $("tierMarkLabel").textContent = TIERS[overall].label;
  $("tierMark").className = `tier-ring t${overall}`;
  $("tierMark").style.setProperty("--pct", `${(overall / 3) * 100}%`);
  $("tierMark").setAttribute("role", "img");
  $("tierMark").setAttribute("aria-label", `Overall tier: ${TIERS[overall].label}`);
  $("roleLevel").textContent = level.label;
  $("roleTitle").textContent = result.title;
  $("scoreSummary").textContent = `${counts[0]} strong, ${counts[1]} partial and ${counts[2]} gap${counts[2] === 1 ? "" : "s"} across ${skills.length} requirements. ${level.note}`;
  $("tierCounts").innerHTML = [3, 2, 1].map((tier, index) => `<div class="tier-count t${tier}"><strong>${counts[index]}</strong><span>${TIERS[tier].short}</span></div>`).join("");
  $("reqList").innerHTML = skills.map((skill) => {
    const evidence = skill.evidence || [];
    const steps = skill.next_steps || [];
    const rows = evidence.length
      ? evidence.map(evidenceHTML).join("")
      : `<li class="map-empty"><strong>No evidence in the profile.</strong> Build an artifact that directly answers this requirement.</li>`;
    return `<details class="req">
      <summary class="req-head"><span class="req-title"><span class="req-name">${escapeHTML(skill.name)}</span><span class="req-sub">${escapeHTML(skill.coverage)}</span></span><span class="tier-bar inline ${TIERS[skill.tier].key}" role="img" aria-label="Tier ${skill.tier} of 3">${tierMarkup(skill.tier)}</span><span class="badge ${TIERS[skill.tier].key}">${TIERS[skill.tier].label}</span><span class="chevron" aria-hidden="true">⌄</span></summary>
      <div class="req-body">
        <div class="map-req"><span class="map-label">Role requirement</span><p>${escapeHTML(skill.requirement)}</p></div>
        ${steps.length ? `<div class="map-steps"><span class="map-label">${skill.tier === 3 ? "To go further" : "What to address"}</span><ul>${steps.map(nextStepHTML).join("")}</ul></div>` : ""}
        <span class="map-label">Evidence from public profile</span>
        <ol class="map-list">${rows}</ol>
      </div>
    </details>`;
  }).join("");
  $("sub-projects").innerHTML = `<div class="grid">${result.projects.map((project, index) => `<article class="item"><p class="eyebrow">Build your own</p><h3 class="item-title">${escapeHTML(project.title)}</h3><p class="muted small">${escapeHTML(project.description)}</p>${chips(project.tags)}<div class="item-foot"><span class="muted">${escapeHTML(project.duration)}</span><button class="btn small" data-project="${index}">View brief</button></div></article>`).join("")}</div>`;
  renderUpskilling();
  $("jobList").innerHTML = result.jobs.length
    ? result.jobs.map((job, index) => `<article class="item"><span class="badge ${TIERS[job.tier].key}">${JOB_TIERS[job.tier]}</span><h3 class="item-title">${escapeHTML(job.title)}</h3><p class="item-meta">${escapeHTML(job.company)}</p><p class="item-meta">${escapeHTML(job.location)}</p><div class="item-foot"><span class="small">${escapeHTML(job.salary)}</span><button class="btn small" data-job="${index}">Details</button></div></article>`).join("")
    : '<p class="empty">No live job postings right now. See the notes above.</p>';
  $("results").classList.remove("hidden");
}

// Cleaned job text (see clean_description in the backend): blank lines separate blocks, bullets start with "• ".
function formatJobText(text) {
  const blocks = [];
  let bullets = [];
  const lines = String(text || "").split("\n").map((line) => line.trim());
  const flush = () => {
    if (bullets.length) blocks.push(`<ul>${bullets.map((item) => `<li>${escapeHTML(item)}</li>`).join("")}</ul>`);
    bullets = [];
  };
  lines.forEach((line, index) => {
    if (!line) return flush();
    if (line.startsWith("• ")) return void bullets.push(line.slice(2));
    flush();
    const field = line.match(/^([A-Z][\w &/-]{1,24}):\s+(.+)$/);
    const next = lines.slice(index + 1).find(Boolean);
    if (field) blocks.push(`<p><strong>${escapeHTML(field[1])}:</strong> ${escapeHTML(field[2])}</p>`);
    else if (next && line.length <= 48 && !/[.!?,;:]$/.test(line)) blocks.push(`<h5>${escapeHTML(line)}</h5>`);
    else blocks.push(`<p>${escapeHTML(line)}</p>`);
  });
  flush();
  return `<div class="job-text">${blocks.join("")}</div>`;
}

function jobDetailHTML(job) {
  const meta = [job.location, job.schedule, job.remote ? "Remote-friendly" : "", job.posted].filter(Boolean);
  const url = safeUrl(job.url);
  const highlights = (job.highlights || []).map((block) => `<p class="section-label">${escapeHTML(block.title)}</p><ul class="job-highlights">${block.items.map((item) => `<li>${escapeHTML(item)}</li>`).join("")}</ul>`).join("");
  return `<p><span class="badge ${TIERS[job.tier].key}">${JOB_TIERS[job.tier]}</span></p>
    <p class="mt-sm"><strong>${escapeHTML(job.company)}</strong> <span class="muted small">· ${meta.map(escapeHTML).join(" · ")}</span></p>
    ${chips([job.salary, job.via ? `via ${job.via}` : ""].filter(Boolean))}
    ${formatJobText(job.description)}${highlights}
    ${url ? `<p class="detail-link"><a class="btn primary" href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer">View full posting ↗</a></p>` : ""}`;
}

function publicEvents() {
  return events.filter((event) => event.status === "verified" && event.date >= today()).sort((a, b) => a.date.localeCompare(b.date));
}

function eventRows(items) {
  if (!items.length) return '<p class="empty">No matching events. Try another state or niche.</p>';
  return items.map((event) => `<article class="list-row"><div class="left"><p class="item-title">${escapeHTML(event.title)}</p><p class="item-meta">${dateLabel(event.date)} · ${escapeHTML(event.state)} · ${escapeHTML(event.type)}</p>${chips([event.niche, event.price || "Free"])}</div><button class="btn small" data-event="${escapeHTML(event.id)}">Details</button></article>`).join("");
}

function renderUpskilling() {
  if (!assessment) return;
  const state = $("analysisLocation").value;
  const matching = publicEvents().filter((event) => (event.niche === assessment.niche || event.niche === "Cloud / DevOps") && (state === "all" || event.state === state || event.state === "Online"));
  $("sub-events").innerHTML = `<p class="section-label">Events ${state === "all" ? "across Malaysia" : `near ${escapeHTML(state)}`}</p><div class="list">${eventRows(matching)}</div><p class="section-label">Online learning</p><div class="grid">${assessment.resources.map((resource, index) => `<article class="item"><p class="eyebrow">${escapeHTML(resource.type)}</p><h3 class="item-title">${escapeHTML(resource.title)}</h3><p class="muted small">${escapeHTML(resource.description)}</p><div class="item-foot"><span class="muted">${escapeHTML(resource.duration)}</span><button class="btn small" data-resource="${index}">View path</button></div></article>`).join("")}</div>`;
}

let exploreScene;
let exploreSceneLoad;
let exploreGeometry;
let exploreSelected = "all";
let exploreDistrictLevel = false;
let exploreMetric = "gap";

const exploreNicheColors = [0x8b5cf6, 0x22d3ee, 0x3b82f6, 0xf59e0b, 0x10b981, 0xec4899];
const exploreScales = {
  supply: [["Fewer profiles", 0x163b39], ["More profiles", 0x2dd4bf]],
  demand: [["Fewer openings", 0x3f2f10], ["More openings", 0xf5a524]],
  gap: [["Surplus", 0x4f8dff], ["Balanced", 0x3a4e52], ["Shortage", 0xff5a4d]]
};
// Illustrative quarterly history ending at today's figures (MOCK.niches). Each niche grows at its own
// quarterly rate (demand and supply separately), with a small seeded drift per state and district.
const explorePeriods = Array.from({ length: 12 }, (_, index) => {
  const quarter = 2024 * 4 + index; // 2024 Q1 … 2026 Q4
  return `${Math.floor(quarter / 4)} Q${quarter % 4 + 1}`;
});
const exploreGrowth = { // per quarter: [demand, supply]
  "AI / Machine learning": [0.085, 0.06], "Web development": [0.015, 0.025], "Cybersecurity": [0.05, 0.03],
  "Cloud / DevOps": [0.045, 0.035], "Data engineering": [0.05, 0.03], "Game development": [-0.02, 0.01]
};
let explorePeriod = explorePeriods.length - 1;
const exploreHistory = explorePeriods.map((_, period) => new Map(["all", ...MOCK.states].map((state) => [state, MOCK.niches.map((item) => exploreCounts(state, item, period))])));
const exploreRows = new Map(exploreHistory[explorePeriod]); // the period on screen; updated in place

function exploreCounts(state, item, period) {
  const factor = state === "all" ? 1 : [0.32, 0.25, 0.12, 0.08][MOCK.states.indexOf(state)] || 0.02;
  const back = period - (explorePeriods.length - 1); // 0 now, negative in the past
  const [demandGrowth, supplyGrowth] = exploreGrowth[item.name] || [0.03, 0.03];
  const drift = (seed) => state === "all" ? 1 : 1 + (exploreHash(state + item.name + seed) - 0.5) * 0.05 * back;
  return {
    demand: Math.max(0, Math.round(item.demand * factor * (1 + demandGrowth) ** back * drift("d"))),
    supply: Math.max(0, Math.round(item.supply * factor * (state === "Penang" ? 1.15 : 1) * (1 + supplyGrowth) ** back * drift("s")))
  };
}

function setExplorePeriod(period) {
  explorePeriod = period;
  exploreRows.clear();
  for (const [id, rows] of exploreHistory[period]) exploreRows.set(id, rows);
}

function mixExploreColor(from, to, ratio) {
  return [16, 8, 0].reduce((color, shift) => color | Math.round((from >> shift & 255) * (1 - ratio) + (to >> shift & 255) * ratio) << shift, 0);
}

const exploreHex = (color) => `#${color.toString(16).padStart(6, "0")}`;
const exploreSigned = (value) => `${value > 0 ? "+" : ""}${value.toLocaleString()}`;
const exploreMetricValue = (row, metric) => metric === "gap" ? row.demand - row.supply : row[metric];

function exploreComposition(rows, metric) {
  return rows.map((row, index) => {
    const value = exploreMetricValue(row, metric);
    const color = exploreNicheColors[index];
    return { value, color: value < 0 ? mixExploreColor(color, 0x3a4e52, 0.6) : color };
  });
}

function exploreHash(text) {
  let hash = 1779033703 ^ text.length;
  for (let index = 0; index < text.length; index++) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 3432918353);
    hash = hash << 13 | hash >>> 19;
  }
  return ((hash ^ hash >>> 16) >>> 0) / 4294967296;
}

// Illustrative district split (as in map-demo): each district gets a seeded weight per niche and
// measure (drifting a little over time), and counts are shared out by largest remainder so
// districts still sum to their state.
function allocateExploreDistricts(geometry) {
  const split = (count, districts, seed, back) => {
    const weights = districts.map(({ id }) => (0.5 + 0.9 * exploreHash(id + seed)) * Math.max(0.2, 1 + (exploreHash(id + seed + "g") - 0.5) * 0.06 * back));
    const sum = weights.reduce((total, weight) => total + weight, 0);
    const exact = weights.map((weight) => count * weight / sum);
    const shares = exact.map(Math.floor);
    let left = count - shares.reduce((total, share) => total + share, 0);
    for (const index of exact.map((value, index) => index).sort((a, b) => (exact[b] - shares[b]) - (exact[a] - shares[a]))) {
      if (left-- <= 0) break;
      shares[index]++;
    }
    return shares;
  };
  exploreHistory.forEach((rows, period) => {
    const back = period - (explorePeriods.length - 1);
    for (const [state, districts] of geometry.children) {
      const counts = rows.get(state).map(({ supply, demand }, niche) => ({
        supply: split(supply, districts, `${niche}s`, back),
        demand: split(demand, districts, `${niche}d`, back)
      }));
      districts.forEach(({ id }, index) => rows.set(id, counts.map(({ supply, demand }) => ({ supply: supply[index], demand: demand[index] }))));
    }
  });
  setExplorePeriod(explorePeriod);
}

function loadExploreScript(path) {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = path;
    script.onload = resolve;
    script.onerror = () => reject(new Error(`Could not load ${path}`));
    document.head.append(script);
  });
}

function selectExploreRegion(id) {
  if (id === exploreSelected) return;
  exploreSelected = id;
  renderExplore();
}


function renderExploreKey(rows, nicheIndex) {
  const swatch = (color) => `<i aria-hidden="true" style="background:${exploreHex(color)}"></i>`;
  const chip = ([label, color]) => `<span>${swatch(color)}${escapeHTML(label)}</span>`;
  const all = nicheIndex === -1;
  const composition = $("exploreMapComposition");
  composition.classList.toggle("hidden", !all);
  if (!all) {
    $("exploreMapKey").innerHTML = exploreScales[exploreMetric].map(chip).join("");
    return;
  }
  const segments = exploreComposition(rows, exploreMetric);
  const heading = { supply: "Profile mix", demand: "Opening mix", gap: "Gap by niche" }[exploreMetric];
  const gap = exploreMetric === "gap";
  $("exploreMapKey").innerHTML = MOCK.niches.map(({ name }, index) => chip([name, exploreNicheColors[index]])).join("") +
    (gap ? '<span class="muted">Muted colors = surplus. Stack size includes both shortages and surpluses.</span>' : "");
  composition.innerHTML = `<h4>${heading}</h4><div class="explore-map-composition-bar" aria-hidden="true">${segments.map(({ value, color }) => `<span style="flex:${Math.abs(value)};background:${exploreHex(color)}"></span>`).join("")}</div><ul>${segments.map(({ value, color }, index) => `<li><span>${swatch(color)}${escapeHTML(MOCK.niches[index].name)}</span><strong>${gap ? exploreSigned(value) : value.toLocaleString()}</strong></li>`).join("")}</ul>`;
}

// ---- Evidence behind the selected region's numbers ----
// Demand: illustrative sample postings (seeded, sized to the region's openings). Supply: the real
// community events, communities and event submissions listed for the region, plus profile counts.
const exploreJobTitles = {
  "AI / Machine learning": ["Machine Learning Engineer", "Data Scientist", "AI Engineer (LLM apps)", "MLOps Engineer", "Computer Vision Engineer"],
  "Web development": ["Frontend Developer", "Full-stack Developer", "React Developer", "Backend Developer (Node.js)", "Web Developer"],
  "Cybersecurity": ["SOC Analyst", "Security Engineer", "Penetration Tester", "GRC Analyst", "Incident Responder"],
  "Cloud / DevOps": ["DevOps Engineer", "Cloud Engineer (AWS)", "Site Reliability Engineer", "Platform Engineer", "Kubernetes Administrator"],
  "Data engineering": ["Data Engineer", "Analytics Engineer", "ETL Developer", "BI Developer", "Data Platform Engineer"],
  "Game development": ["Unity Developer", "Game Programmer", "Technical Artist", "Gameplay Engineer", "Game QA Tester"]
};
const exploreJobSalary = { "AI / Machine learning": [5000, 11000], "Web development": [3500, 8000], "Cybersecurity": [4500, 10000], "Cloud / DevOps": [5000, 10500], "Data engineering": [4800, 9500], "Game development": [3200, 7000] };
const exploreJobCompanies = ["Rimba Analytics", "Kita Labs", "Tanjung Digital", "Awan Cloudworks", "Pelita Systems", "Seri Data", "Lestari Tech", "Bayu Interactive", "Nusa Security", "Hijau Software", "Merak Studios", "Teras Fintech"];

function exploreSamplePostings(regionId, place, rows, nicheIndex, count) {
  const total = rows.reduce((sum, { demand }) => sum + demand, 0);
  return Array.from({ length: count }, (_, index) => {
    const seed = `${regionId}|${explorePeriod}|${nicheIndex}|${index}`;
    let niche = nicheIndex;
    if (niche < 0) { // pick niches in proportion to their openings
      let roll = exploreHash(seed + "n") * total;
      niche = rows.findIndex(({ demand }) => (roll -= demand) < 0);
      if (niche < 0) niche = 0;
    }
    const name = MOCK.niches[niche].name;
    const titles = exploreJobTitles[name], [low, high] = exploreJobSalary[name];
    const from = Math.round((low + (high - low) * 0.6 * exploreHash(seed + "s")) / 100) * 100;
    const days = 1 + Math.floor(exploreHash(seed + "d") * 20);
    return {
      title: titles[Math.floor(exploreHash(seed + "t") * titles.length)],
      company: exploreJobCompanies[Math.floor(exploreHash(seed + "c") * exploreJobCompanies.length)],
      place, niche: name,
      mode: ["On-site", "Hybrid", "Remote"][Math.floor(exploreHash(seed + "m") * 3)],
      salary: `RM ${from.toLocaleString()}–${(Math.round(from * 1.45 / 100) * 100).toLocaleString()} / month`,
      posted: explorePeriod === explorePeriods.length - 1 ? `${days}d ago` : explorePeriods[explorePeriod]
    };
  });
}

function renderExploreEvidence(rows, nicheIndex) {
  const district = exploreGeometry?.districts.get(exploreSelected);
  const state = district?.state || exploreSelected;
  const place = district ? `${district.name}, ${district.state}` : exploreSelected === "all" ? "Malaysia" : exploreSelected;
  const niche = nicheIndex >= 0 ? MOCK.niches[nicheIndex].name : null;
  const sum = (list, key) => (nicheIndex >= 0 ? [list[nicheIndex]] : list).reduce((total, row) => total + row[key], 0);
  const previous = explorePeriod > 0 ? exploreHistory[explorePeriod - 1].get(exploreSelected) : null;
  const openings = sum(rows, "demand"), profiles = sum(rows, "supply");
  const change = (now, before) => before ? `${now >= before ? "+" : "−"}${Math.abs(Math.round((now - before) / before * 100))}%` : "—";
  const vs = previous ? `vs ${explorePeriods[explorePeriod - 1]}` : "first quarter shown";
  const topNiche = MOCK.niches[rows.reduce((best, row, index) => row.demand > rows[best].demand ? index : best, 0)].name;
  const submissions = previous ? Math.max(0, profiles - sum(previous, "supply")) + Math.round(profiles * 0.06) : Math.round(profiles * 0.1);
  const inRegion = (location) => state === "all" || location === state;
  const fitsNiche = (item) => !niche || item.niche === niche;
  const localEvents = publicEvents().filter((event) => fitsNiche(event) && inRegion(event.state));
  const onlineEvents = state === "all" ? [] : publicEvents().filter((event) => fitsNiche(event) && event.state === "Online");
  // Institutions feeding this region's supply. Profiles are shared out by how many of the shown niches
  // each one teaches (about 70% of profiles list an institution); the counts are illustrative.
  const institutions = MOCK.institutions.filter((item) => inRegion(item.state) && (!niche || item.niches.includes(niche)));
  const weights = institutions.map((item) => (niche ? 1 : item.niches.length) * (0.6 + 0.8 * exploreHash(item.name)));
  const weightSum = weights.reduce((total, weight) => total + weight, 0) || 1;
  const linked = institutions.map((item, index) => ({ ...item, profiles: Math.round(profiles * 0.7 * weights[index] / weightSum) }))
    .sort((a, b) => b.profiles - a.profiles).slice(0, state === "all" ? 6 : 5);
  const eventRow = (event) => `<li><div><strong>${escapeHTML(event.title)}</strong><span>${dateLabel(event.date)} · ${escapeHTML(event.state)} · ${escapeHTML(event.type)} · ${escapeHTML(event.niche)}</span></div><button type="button" class="btn small" data-event="${escapeHTML(event.id)}">Details</button></li>`;
  const shownEvents = localEvents.length ? localEvents.slice(0, 4) : onlineEvents.slice(0, 3);
  const submitted = events.filter((event) => fitsNiche(event) && inRegion(event.state)).length;
  const stat = (value, label, text = false) => `<div><strong${text ? ' class="text"' : ""}>${value}</strong><span>${label}</span></div>`;
  const postings = exploreSamplePostings(exploreSelected, district ? district.name : state === "all" ? "Kuala Lumpur" : state, rows, nicheIndex, Math.min(4, openings));

  const supplyRows = MOCK.niches.map((item, index) => ({ name: item.name, color: exploreNicheColors[index], now: rows[index].supply, added: previous ? rows[index].supply - previous[index].supply : null }))
    .filter((_, index) => nicheIndex < 0 || index === nicheIndex).sort((a, b) => b.now - a.now);
  const maxSupply = Math.max(1, ...supplyRows.map(({ now }) => now));
  $("exploreEvidenceScope").textContent = `${place} · ${niche || "All niches"} · ${explorePeriods[explorePeriod]}`;
  $("exploreMapEvidence").innerHTML = `
    <section>
      <h4>Demand · job openings</h4>
      <div class="explore-map-evidence-stats">${stat(openings.toLocaleString(), "open roles")}${stat(change(openings, previous && sum(previous, "demand")), vs)}${stat(escapeHTML(niche || topNiche), niche ? "niche" : "top hiring niche", true)}</div>
      <p class="section-label">Sample job postings</p>
      ${postings.length ? `<ul>${postings.map((job) => `<li><div><strong>${escapeHTML(job.title)}</strong><span>${escapeHTML(job.company)} · ${escapeHTML(job.place)} · ${job.mode}</span><span>${job.salary} · ${escapeHTML(job.niche)}</span></div><span class="muted small">${job.posted}</span></li>`).join("")}</ul>` : '<p class="muted small">No open roles for this selection.</p>'}
      <p class="muted small">Illustrative postings sized to the region's openings.</p>
    </section>
    <section>
      <h4>Supply · talent and activity</h4>
      <div class="explore-map-evidence-stats">${stat(profiles.toLocaleString(), "profiles")}${stat(submissions.toLocaleString(), "profile submissions this quarter")}${stat(submitted, "event submissions")}</div>
      <p class="section-label">Profiles by niche</p>
      <ul class="explore-evidence-bars">${supplyRows.map(({ name, color, now, added }) => `<li><span class="name"><i style="background:${exploreHex(color)}"></i>${escapeHTML(name)}</span><span class="bar"><span style="width:${now / maxSupply * 100}%;background:${exploreHex(color)}"></span></span><span class="value">${now.toLocaleString()}${added === null ? "" : ` <em>${added >= 0 ? "+" : "−"}${Math.abs(added)}</em>`}</span></li>`).join("")}</ul>
      <p class="muted small">Numbers in italics are the change since ${previous ? explorePeriods[explorePeriod - 1] : "the previous quarter"}.</p>
      <p class="section-label">Events building skills here</p>
      ${shownEvents.length ? `${localEvents.length ? "" : `<p class="muted small">No events listed in ${escapeHTML(state)} yet — online events open to everyone:</p>`}<ul>${shownEvents.map(eventRow).join("")}</ul>${localEvents.length > shownEvents.length ? `<p class="muted small">+${localEvents.length - shownEvents.length} more in the <a href="#community">Community directory</a>.</p>` : ""}` : `<p class="muted small">No upcoming events listed${state === "all" ? "" : ` in ${escapeHTML(state)}`} for this niche.</p>`}
      <p class="section-label">Institutions supplying talent</p>
      ${linked.length ? `<ul>${linked.map((item) => `<li><div><strong>${escapeHTML(item.name)}</strong><span>${escapeHTML(item.type)} · ${escapeHTML(item.state)}</span><span>${item.niches.map(escapeHTML).join(", ")}</span></div><span class="explore-evidence-count"><strong>${item.profiles.toLocaleString()}</strong><span>profiles</span></span></li>`).join("")}</ul><p class="muted small">Profile counts per institution are illustrative.</p>` : `<p class="muted small">No listed institutions in ${escapeHTML(state)} teach this niche — local profiles are self-taught or trained elsewhere.</p>`}
    </section>`;
}

function renderExploreMap() {
  if ($("view-explore").classList.contains("hidden")) return;
  const niche = $("communityFilter").value;
  const nicheIndex = MOCK.niches.findIndex(({ name }) => name === niche);
  const district = exploreGeometry?.districts.get(exploreSelected);
  const rows = exploreRows.get(exploreSelected);
  const { demand, supply } = nicheIndex >= 0 ? rows[nicheIndex] : rows.reduce((total, item) => ({
    demand: total.demand + item.demand, supply: total.supply + item.supply
  }), { demand: 0, supply: 0 });
  $("exploreMapNiche").textContent = `${nicheIndex === -1 ? "All niches" : niche} · ${explorePeriods[explorePeriod]}`;
  $("exploreMapRegion").textContent = district?.name || (exploreSelected === "all" ? "Malaysia" : exploreSelected);
  $("exploreMapSupply").textContent = supply.toLocaleString();
  $("exploreMapDemand").textContent = demand.toLocaleString();
  $("exploreMapGap").textContent = exploreSigned(demand - supply);
  const note = $("exploreMapRegionNote");
  note.textContent = district ? `Illustrative district estimate. Listings cover ${district.state} and online.`
    : exploreGeometry && exploreSelected !== "all" && !exploreGeometry.states.has(exploreSelected) ? "This territory has no separate outline in the reference." : "";
  note.classList.toggle("hidden", !note.textContent);
  renderExploreKey(rows, nicheIndex);
  renderExploreEvidence(rows, nicheIndex);

  if (exploreScene) {
    exploreScene.update(exploreSelected, exploreMetric, nicheIndex);
    $("exploreMapStatus").classList.add("hidden");
    for (const id of ["exploreMapReset", "exploreMapZoomIn", "exploreMapZoomOut"]) $(id).disabled = false;
    if (exploreScene.kind === "2d") {
      $("exploreMapType").textContent = "Malaysia · 2D map";
      $("exploreMapHint").textContent = "Drag to pan, scroll or use + and − to zoom. Select a region to show it on its own.";
    }
  } else if (!exploreSceneLoad) {
    exploreSceneLoad = Promise.all([loadExploreScript("./assets/reference-boundaries.js"), loadExploreScript("./explore-map.js")])
      .then(() => {
        exploreGeometry = prepareExploreGeometry(exploreBoundaryData);
        allocateExploreDistricts(exploreGeometry);
        return createExploreMap($("exploreMapViewport"), $("exploreMapHover"), exploreGeometry, exploreRows, exploreHistory, loadExploreScript, selectExploreRegion, (districts) => {
          exploreDistrictLevel = districts;
        });
      })
      .then((scene) => {
        exploreScene = scene;
        renderExploreMap();
      })
      .catch((error) => {
        exploreScene = undefined;
        console.warn("Explore map startup failed", error);
        $("exploreMapStatus").textContent = "The map could not load. Use the region list to explore the data.";
        $("exploreMapStatus").classList.remove("hidden");
      });
  }
}

function renderExplore() {
  renderExploreMap();
}

// Community directory: events and communities, filtered independently of the map.
function renderDirectory() {
  const state = $("directoryState").value, niche = $("directoryNiche").value;
  const fits = (item, location) => (niche === "all" || item.niche === niche) && (state === "all" || location === state || location === "Online");
  const communities = MOCK.communities.filter((community) => fits(community, community.location));
  const upcoming = publicEvents().filter((event) => fits(event, event.state));
  $("communityList").innerHTML = communities.length ? communities.map((community) => `<article class="list-row"><div class="left"><p class="item-title">${escapeHTML(community.title)}</p><p class="item-meta">${escapeHTML(community.platform)} · ${escapeHTML(community.location)}</p>${chips([community.niche])}</div><button class="btn small" data-community="${MOCK.communities.indexOf(community)}">About</button></article>`).join("") : '<p class="empty">No matching communities. Try another state or niche.</p>';
  $("exploreEvents").innerHTML = eventRows(upcoming);
  $("directoryEventsCount").textContent = `· ${upcoming.length}`;
  $("directoryCommunitiesCount").textContent = `· ${communities.length}`;
}


// ---- Accounts, linked platforms and analysis sessions -----------------------------------------------------------
// Flow: fill in Analyze → log in → link every platform you pasted (on your profile page) → add target jobs and read
// their requirements → pick from your projects, ranked by how well they fit those jobs → run. Each run is saved as a session in the left dock so you can come back to it.

const PROTECTED_ROUTES = new Set(["contribute", "rewards", "profile"]);
const DEMO_EMAIL = "aisyah@example.com";
const HANDLE_PREFIXES = new Set(["u", "user", "users", "profile", "team", "code", "spaces", "datasets", "models"]);
let authNext = null;            // route to return to after logging in
let activeSessionId = null;     // the session open in Analyze
let linkReturn = null;          // { platform, handle, opened } when Analyze sent you to link an account
let linkTarget = null;          // platform being linked in the link dialog
let exampleMode = false;        // "Try an example" data skips the ownership check
let pickedProjects = new Set(); // "GitHub:ml-starter"
let jobAnalysis = null;         // requirements read from the target jobs: { text, jobs, requirements }
let pickerSeededFor = null;     // job text the best-matching projects were last ticked for
let sessionSeq = 1;

const initials = (name) => String(name).split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join("") || "?";
const platformLogo = (platform) => (platform.icon
  ? `<img class="platform-logo" src="assets/platforms/${escapeHTML(platform.icon)}" alt="" loading="lazy">`
  : `<span class="platform-logo badge" aria-hidden="true">${escapeHTML(platform.name.slice(0, 2))}</span>`);
const platformNamed = (name) => MOCK.platforms.find((platform) => platform.name === name);
const isOAuth = (name) => MOCK.oauth_platforms.includes(name);
const tierCounts = (result) => [3, 2, 1].map((tier) => result.skills.filter((skill) => skill.tier === tier).length);
function overallTier(result) {
  const total = result.skills.reduce((sum, skill) => sum + skill.tier, 0);
  return total >= result.skills.length * 2.5 ? 3 : total >= result.skills.length * 1.5 ? 2 : 1;
}
function timeAgo(iso) {
  const minutes = Math.round((Date.now() - new Date(iso)) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${Math.round(minutes / 60)} h ago`;
  const days = Math.round(minutes / 1440);
  return days === 1 ? "yesterday" : `${days} days ago`;
}
const dateTime = (iso) => new Date(iso).toLocaleString("en-MY", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

function profileHandle(url, platform) {
  if (platform.name === "itch.io") {
    const sub = url.hostname.split(".")[0].toLowerCase();
    return sub === "itch" || sub === "www" ? "" : sub;
  }
  const parts = url.pathname.split("/").filter(Boolean);
  while (parts.length > 1 && HANDLE_PREFIXES.has(parts[0].toLowerCase())) parts.shift();
  return (parts[0] || "").replace(/^@/, "").toLowerCase();
}

// What each pasted line needs before it can be analyzed.
function checkProfileLine(line) {
  const retired = retiredProfile(line);
  if (retired) return { line, state: "retired", retired };
  const platform = recognizeProfile(line);
  if (!platform) return { line, state: "unknown" };
  const handle = profileHandle(profileHost(line), platform);
  if (!session) return { line, state: "found", platform, handle };
  const linked = session.linked[platform.name];
  if (exampleMode) return { line, state: "ok", platform, handle, linked, example: true };
  if (!linked) return { line, state: "unlinked", platform, handle };
  if (handle && handle !== linked.handle.toLowerCase()) return { line, state: "mismatch", platform, handle, linked };
  return { line, state: "ok", platform, handle, linked };
}

function linkStatusRow(check) {
  if (check.state === "unknown") return `<li class="ls bad"><span class="ls-main"><strong>Not a supported profile</strong><span class="muted small">${escapeHTML(check.line)}</span></span></li>`;
  if (check.state === "retired") return `<li class="ls warn"><span class="ls-main"><strong>${escapeHTML(check.retired.name)}</strong><span class="muted small">Can't be read. We'll skip it.</span></span></li>`;
  const { platform, handle } = check;
  const who = `<strong>${escapeHTML(platform.name)}</strong><span class="muted small">${handle ? `@${escapeHTML(handle)}` : escapeHTML(check.line)}</span>`;
  const link = (label) => `<button type="button" class="btn small" data-link-platform="${escapeHTML(platform.name)}" data-link-handle="${escapeHTML(handle)}">${label}</button>`;
  if (check.state === "found") return `<li class="ls">${platformLogo(platform)}<span class="ls-main">${who}</span><span class="ls-state muted small">Log in, then link</span></li>`;
  if (check.state === "unlinked") return `<li class="ls bad">${platformLogo(platform)}<span class="ls-main">${who}</span><span class="ls-state">Not linked</span>${link(`Link ${escapeHTML(platform.name)}`)}</li>`;
  if (check.state === "mismatch") return `<li class="ls bad">${platformLogo(platform)}<span class="ls-main">${who}<span class="small">Your linked ${escapeHTML(platform.name)} is @${escapeHTML(check.linked.handle)}. You can only analyze your own profile.</span></span>${link("Change link")}</li>`;
  return `<li class="ls ok">${platformLogo(platform)}<span class="ls-main">${who}</span><span class="ls-state">${check.example ? "Example data" : "✓ Linked"}</span></li>`;
}

// ---- Target jobs → requirements → projects ranked by suitability ----
const MAX_JOBS = 5;
const STOPWORDS = new Set("a an and are as at be but by can for from has have in into is it its of on or our the this to use using we will with you your able about across all also any build building candidate experience good knowledge skills strong team understanding work working job role junior senior intern internship requirements required preferred responsibilities plus years year".split(" "));

function termsOf(text) {
  return new Set(String(text).toLowerCase().split(/[^a-z0-9+#.]+/).map((word) => word.replace(/^\.+|\.+$/g, ""))
    .filter((word) => word.length > 1 && !STOPWORDS.has(word))
    .map((word) => (word.length > 4 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word)));
}

// One job per blank-line-separated block; a block of bare links is one job per link.
function splitJobs(text) {
  return text.split(/\n\s*\n/).map((block) => block.trim()).filter(Boolean).flatMap((block) => {
    const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
    return lines.every((line) => /^https?:\/\/\S+$/i.test(line)) ? lines : [block];
  }).slice(0, MAX_JOBS);
}

function jobLabel(job, fallback) {
  if (/^https?:\/\//i.test(job)) {
    const url = profileHost(job);
    return url ? `${fallback} · ${url.hostname.replace(/^www\./, "")}` : fallback;
  }
  return roleTitle(job, fallback);
}

// Sample mode: requirements come from the demo assessment that best fits each job. The backend's "understand" stage
// (JobUnderstanding) does this with the LLM.
function readJobRequirements(text) {
  const platforms = profileLines().map(recognizeProfile).filter(Boolean).map((platform) => platform.name);
  const jobs = splitJobs(text).map((job) => {
    const template = pickAssessment(job, platforms);
    return { title: jobLabel(job, template.title), template, terms: termsOf(job) };
  });
  const byName = new Map();
  jobs.forEach((job, index) => {
    for (const skill of job.template.skills) {
      const entry = byName.get(skill.name) || { name: skill.name, requirement: skill.requirement, jobs: new Set(), evidence: [], terms: termsOf(`${skill.name} ${skill.requirement}`) };
      entry.jobs.add(index);
      entry.evidence.push(...skill.evidence);
      byName.set(skill.name, entry);
    }
  });
  const requirements = [...byName.values()].sort((a, b) => b.jobs.size - a.jobs.size);
  return { text, jobs, requirements };
}

// How well one of your projects fits the jobs: each requirement it shows counts, weighted by how many jobs ask for it.
// A project already cited as evidence for a requirement is a full match; sharing the requirement's terms is half.
function scoreProject(platformName, item) {
  const projectTerms = termsOf(`${item.name.replace(/[-_]/g, " ")} ${item.description} ${item.language}`);
  const total = jobAnalysis.requirements.reduce((sum, req) => sum + req.jobs.size, 0) || 1;
  const covers = [];
  const related = [];
  let points = 0;
  for (const req of jobAnalysis.requirements) {
    const cited = req.evidence.some((evidence) => evidence.source === platformName && evidence.label.split(/[/ ]/)[0] === item.name);
    const shared = [...req.terms].some((term) => projectTerms.has(term));
    const weight = cited ? 1 : shared ? 0.5 : 0;
    if (!weight) continue;
    points += weight * req.jobs.size;
    (cited ? covers : related).push(req.name);
  }
  const jobTerms = new Set(jobAnalysis.jobs.flatMap((job) => [...job.terms]));
  const mentions = [...projectTerms].filter((term) => jobTerms.has(term)).length;
  const score = Math.min(100, Math.round((points / total) * 100) + Math.min(mentions, 3) * 3);
  return { score, covers, related };
}

function suitability(score) {
  if (score >= 35) return { key: "strong", label: "Strong match" };
  if (score >= 15) return { key: "some", label: "Some match" };
  if (score > 0) return { key: "weak", label: "Weak match" };
  return { key: "none", label: "No match" };
}

function jobsStale() {
  return !jobAnalysis || jobAnalysis.text !== $("job").value.trim();
}

function renderJobRequirements() {
  const stale = jobsStale();
  const hasJobs = Boolean($("job").value.trim());
  $("readJobs").textContent = jobAnalysis && stale ? "Read requirements again" : "Read requirements";
  $("readJobs").disabled = !hasJobs;
  $("readJobsNote").textContent = jobAnalysis && stale && hasJobs ? "Your jobs changed since you last read them." : "";
  $("jobReqs").classList.toggle("hidden", stale);
  if (stale) return;
  const { jobs, requirements } = jobAnalysis;
  $("jobReqsWho").textContent = jobs.length === 1 ? "this job asks" : `these ${jobs.length} jobs ask`;
  $("jobReqsJobs").innerHTML = jobs.length > 1 ? chips(jobs.map((job) => job.title)) : `<p class="muted small">${escapeHTML(jobs[0].title)}</p>`;
  $("jobReqsList").innerHTML = requirements.map((req) => `<li><strong>${escapeHTML(req.name)}</strong><span class="muted small">${escapeHTML(req.requirement)}${jobs.length > 1 ? ` · in ${req.jobs.size} of ${jobs.length} jobs` : ""}</span></li>`).join("");
}

function renderPicker(checks) {
  const groups = [...new Map(checks.filter((check) => check.state === "ok" && MOCK.linked_projects[check.platform.name]).map((check) => [check.platform.name, check])).values()];
  const ready = !jobsStale();
  $("projectPicker").classList.toggle("hidden", !groups.length || !ready);
  const hint = !ready ? "" : !groups.length ? "Link the accounts you pasted and your projects will be ranked here." : "";
  $("pickerHint").textContent = hint;
  $("pickerHint").classList.toggle("hidden", !hint || !profileLines().length);
  if (!groups.length || !ready) return;
  const ranked = groups.flatMap((check) => MOCK.linked_projects[check.platform.name].map((item) => ({ check, item, key: `${check.platform.name}:${item.name}`, ...scoreProject(check.platform.name, item) })))
    .sort((a, b) => b.score - a.score || Number(b.item.pinned) - Number(a.item.pinned) || b.item.stars - a.item.stars);
  // Tick the projects that fit for you, once per set of jobs; your own ticks are kept after that.
  if (pickerSeededFor !== jobAnalysis.text) {
    pickerSeededFor = jobAnalysis.text;
    const matching = ranked.filter((entry) => entry.score >= 15);
    pickedProjects = new Set((matching.length ? matching : ranked.filter((entry) => entry.item.pinned)).map((entry) => entry.key));
  }
  let picked = 0;
  $("pickerGroups").innerHTML = ranked.map(({ check, item, key, score, covers, related }) => {
    if (pickedProjects.has(key)) picked++;
    const fit = suitability(score);
    const handle = check.linked?.handle || check.handle;
    return `<li><label class="pick fit-${fit.key}"><input type="checkbox" data-pick="${escapeHTML(key)}" ${pickedProjects.has(key) ? "checked" : ""} />${platformLogo(check.platform)}<span class="pick-main"><strong>${escapeHTML(item.name)}</strong><span class="fit-badge">${fit.label}</span>${item.pinned ? '<span class="pin">Pinned</span>' : ""}<span class="muted small">${escapeHTML(item.description)}</span>${covers.length ? `<span class="pick-covers small">Shows: ${covers.map(escapeHTML).join(", ")}</span>` : ""}${related.length ? `<span class="pick-covers muted small">Related: ${related.map(escapeHTML).join(", ")}</span>` : ""}</span><span class="pick-meta muted small"><span class="fit-score">${score}%</span>${escapeHTML(check.platform.name)}${handle ? ` @${escapeHTML(handle)}` : ""} · ${escapeHTML(item.language)}${item.stars ? ` · ★ ${item.stars}` : ""}</span></label></li>`;
  }).join("");
  $("pickerCount").textContent = `${picked} of ${ranked.length} selected`;
}

function readJobs() {
  const text = $("job").value.trim();
  if (!text) return false;
  jobAnalysis = readJobRequirements(text);
  renderAnalyzeForm();
  return true;
}

function pickerKeys() {
  return $("projectPicker").classList.contains("hidden") ? null : [...pickedProjects].filter((key) => $("pickerGroups").querySelector(`[data-pick="${CSS.escape(key)}"]`));
}

function renderAnalyzeForm() {
  const lines = profileLines();
  const checks = lines.map(checkProfileLine);
  $("detected").innerHTML = checks.map(linkStatusRow).join("");
  const retired = [...new Map(checks.filter((check) => check.retired).map((check) => [check.retired.name, check.retired])).values()];
  $("profileRetired").innerHTML = retired.map((platform) => escapeHTML(platform.message)).join("<br>");
  $("profileRetired").classList.toggle("hidden", !retired.length);
  renderJobRequirements();
  renderPicker(checks);
  const linkedOk = lines.length > 0 && checks.every((check) => ["ok", "retired"].includes(check.state));
  const jobsRead = !jobsStale();
  const keys = pickerKeys();
  $("stepLink").className = linkedOk ? "done" : lines.length ? "current" : "";
  $("stepJob").className = jobsRead ? "done" : linkedOk || $("job").value.trim() ? "current" : "";
  $("stepPick").className = linkedOk && jobsRead && (!keys || keys.length) ? "done" : linkedOk && jobsRead ? "current" : "";
  renderDockLinks(checks);
}

function renderDockLinks(checks = profileLines().map(checkProfileLine)) {
  const pasted = new Set(checks.filter((check) => check.platform).map((check) => check.platform.name));
  $("linksLabelText").textContent = session ? "Linked accounts" : "Supported platforms";
  $("manageLinks").classList.toggle("hidden", !session);
  const platforms = session ? [...MOCK.platforms].sort((a, b) => Boolean(session.linked[b.name]) - Boolean(session.linked[a.name])) : MOCK.platforms;
  $("dockLinks").innerHTML = platforms.map((platform) => {
    const linked = session?.linked[platform.name];
    const state = linked ? "on" : pasted.has(platform.name) ? (session ? "need" : "on") : "";
    const note = linked ? `@${escapeHTML(linked.handle)}` : session && pasted.has(platform.name) ? "Needs linking" : "";
    return `<li class="${state}">${platformLogo(platform)}<span class="dock-link-name">${escapeHTML(platform.name)}${note ? `<span class="muted">${note}</span>` : ""}</span><span class="dot" aria-hidden="true"></span></li>`;
  }).join("");
}

function renderSessionList() {
  if (!session) {
    $("sessionCount").textContent = "";
    $("sessionList").innerHTML = '<li class="dock-empty">Log in and every analysis you run is saved here, with the projects and job you chose.</li>';
    return;
  }
  const items = [...session.analyses].sort((a, b) => b.updated.localeCompare(a.updated));
  $("sessionCount").textContent = items.length ? `· ${items.length}` : "";
  if (!items.length) {
    $("sessionList").innerHTML = '<li class="dock-empty">No sessions yet. Run an analysis and it\'s saved here.</li>';
    return;
  }
  const bucket = (iso) => {
    const days = (Date.now() - new Date(iso)) / 86400000;
    return days < 1 ? "Today" : days < 7 ? "Previous 7 days" : "Older";
  };
  let last = "";
  $("sessionList").innerHTML = items.map((item) => {
    const group = bucket(item.updated);
    const heading = group !== last ? `<li class="session-group">${group}</li>` : "";
    last = group;
    const [strong, partial, gaps] = tierCounts(item.result);
    return `${heading}<li><button type="button" class="session-item${item.id === activeSessionId ? " active" : ""}" data-session="${item.id}" ${item.id === activeSessionId ? 'aria-current="true"' : ""}>
      <span class="session-dot t${overallTier(item.result)}" aria-hidden="true"></span>
      <span class="session-text"><strong>${escapeHTML(item.name)}</strong><span class="muted small">${timeAgo(item.updated)} · ${item.projects?.length ?? 0} project${item.projects?.length === 1 ? "" : "s"}</span>
      <span class="session-tiers small" aria-label="${strong} strong, ${partial} partial, ${gaps} gaps"><span class="t3">${strong}</span><span class="t2">${partial}</span><span class="t1">${gaps}</span></span></span>
    </button></li>`;
  }).join("");
}

function renderDock() {
  $("dockAvatar").textContent = session ? initials(session.name) : "?";
  $("dockName").textContent = session ? session.name : "Log in";
  $("dockEmail").textContent = session ? session.email : "to save your sessions";
  $("dockProfile").setAttribute("aria-label", session ? `Open your profile, ${session.name}` : "Log in");
  renderSessionList();
  renderDockLinks();
}

function renderSessionHead() {
  const item = session?.analyses.find((entry) => entry.id === activeSessionId);
  $("sessionHead").classList.toggle("hidden", !item);
  if (!item) return;
  if (document.activeElement !== $("sessionName")) $("sessionName").value = item.name;
  const projects = item.projects?.length ?? 0;
  $("sessionMeta").textContent = [`Saved ${dateTime(item.updated)}`, `${projects} project${projects === 1 ? "" : "s"} evaluated`, item.resumeName ? `Resume: ${item.resumeName}` : "", item.example ? "Example data" : ""].filter(Boolean).join(" · ");
}

function renderAnalyze() {
  $("anGate").classList.toggle("hidden", Boolean(session));
  renderDock();
  renderSessionHead();
  renderAnalyzeForm();
}

function clearAnalyzeForm() {
  $("analyzeForm").reset();
  setResume(null);
  pickedProjects = new Set();
  jobAnalysis = null;
  pickerSeededFor = null;
  exampleMode = false;
  showError("analysisError", "");
  $("results").classList.add("hidden");
}

function newSession() {
  activeSessionId = null;
  clearAnalyzeForm();
  renderAnalyze();
}

function loadSession(id) {
  const item = session?.analyses.find((entry) => entry.id === id);
  if (!item) return;
  activeSessionId = id;
  clearAnalyzeForm();
  exampleMode = Boolean(item.example);
  $("profiles").value = item.profiles;
  $("job").value = item.job;
  $("analysisLocation").value = item.location || "all";
  jobAnalysis = readJobRequirements(item.job.trim());
  pickedProjects = new Set(item.projects || []);
  pickerSeededFor = jobAnalysis.text;
  renderAnalyze();
  renderAssessment(item.result, item.warnings, true);
  $("dockBody").classList.remove("open");
}

function saveSession(input, result, warnings) {
  const now = new Date().toISOString();
  let item = session.analyses.find((entry) => entry.id === activeSessionId);
  if (!item) {
    item = { id: `s${sessionSeq++}`, name: result.title, created: now };
    session.analyses.push(item);
  }
  Object.assign(item, { updated: now, profiles: input.profiles, job: input.job, location: input.location, projects: input.projects || [], resumeName: input.resume?.name || "", result, warnings, example: Boolean(input.example) });
  activeSessionId = item.id;
  renderDock();
  renderSessionHead();
}

function seedDemoAnalyses() {
  const seeds = [
    { name: "Frontend Developer Intern", days: 9, location: "Penang", projects: ["GitHub:taskboard"], profiles: "https://github.com/aisyah-dev",
      job: "Frontend Developer Intern — Penang\nRequirements: React, TypeScript, accessible UI, responsive CSS and component testing." },
    { name: "Junior Backend Engineer", days: 3, location: "Kuala Lumpur", projects: ["GitHub:booking-api", "GitHub:taskboard"], profiles: "https://github.com/aisyah-dev",
      job: "Junior Backend Engineer — Kuala Lumpur\nRequirements: Node.js REST APIs, PostgreSQL, authentication, Docker and automated tests." }
  ];
  return seeds.map((seed) => {
    const { result, warnings } = buildSampleResult({ ...seed, resume: null });
    const at = new Date(Date.now() - seed.days * 86400000).toISOString();
    return { id: `s${sessionSeq++}`, name: seed.name, created: at, updated: at, profiles: seed.profiles, job: seed.job, location: seed.location, projects: seed.projects, resumeName: "", result, warnings, example: true };
  });
}

function newAccount(name, email) {
  const account = { name, email, points: 100, contributions: structuredClone(MOCK.contributions), redeemed: [], shares: new Set(), linked: {}, analyses: [], joined: today() };
  if (email.toLowerCase() === DEMO_EMAIL) {
    // The demo account comes with linked accounts and two earlier sessions, so the whole flow can be tried at once.
    const at = today();
    account.linked = { GitHub: { handle: "aisyah-dev", at }, Kaggle: { handle: "aisyahr", at }, "Hugging Face": { handle: "aisyah-dev", at } };
    account.analyses = seedDemoAnalyses();
  }
  return account;
}

// ---- Login page ----
const LOGIN_COPY = {
  analyze: ["Analyze your fit", "Log in to run your analysis", "We kept everything you typed. Next, link the accounts you pasted so we only analyze profiles that are yours."],
  contribute: ["Help the community find its next event", "Contributor login", "Share public tech events in Malaysia. We’ll review each listing before it appears in Explore."],
  rewards: ["Rewards shop", "Log in to see your rewards", "Spend the points you earn from verified event contributions on tech event tickets."],
  profile: ["Welcome to DeveloperTangan", "Log in", "One account for analyzing your fit, saving your sessions and contributing events."]
};

function renderLogin() {
  const [eyebrow, title, intro] = LOGIN_COPY[authNext] || LOGIN_COPY.profile;
  $("authEyebrow").textContent = eyebrow;
  $("authTitle").textContent = signup ? "Create your account" : title;
  $("authIntro").textContent = intro;
  $("authGuide").classList.toggle("hidden", authNext !== "contribute");
}

// ---- Profile page and linking ----
function renderProfile() {
  if (!session) return;
  $("profileAvatar").textContent = initials(session.name);
  $("profileName").textContent = session.name;
  $("profileEmail").textContent = session.email;
  const linkedCount = Object.keys(session.linked).length;
  const verified = session.contributions.filter((item) => item.status === "verified").length;
  $("profileStats").innerHTML = [
    ["Linked accounts", `${linkedCount}<span class="muted"> / ${MOCK.platforms.length}</span>`, ""],
    ["Saved analyses", String(session.analyses.length), "#analyze"],
    ["Contributor points", String(session.points), "#contribute"],
    ["Verified events", String(verified), "#contribute"]
  ].map(([label, value, href]) => `<${href ? `a href="${href}"` : "div"} class="card profile-stat"><strong>${value}</strong><span class="muted small">${label}</span></${href ? "a" : "div"}>`).join("");
  $("linkedList").innerHTML = [...MOCK.platforms].sort((a, b) => Boolean(session.linked[b.name]) - Boolean(session.linked[a.name])).map((platform) => {
    const linked = session.linked[platform.name];
    const method = isOAuth(platform.name) ? "Sign in with " + platform.name : "Profile code";
    const wanted = linkReturn?.platform === platform.name && !linked;
    return `<li class="linked-row${linked ? " on" : ""}${wanted ? " wanted" : ""}">${platformLogo(platform)}
      <span class="linked-main"><strong>${escapeHTML(platform.name)}</strong><span class="muted small">${linked ? `@${escapeHTML(linked.handle)} · linked ${escapeHTML(dateLabel(linked.at))}` : method}</span></span>
      ${linked ? `<span class="chip ok">✓ Linked</span><button type="button" class="btn small ghost" data-unlink="${escapeHTML(platform.name)}">Unlink</button>` : `<button type="button" class="btn small${wanted ? " primary" : ""}" data-link-platform="${escapeHTML(platform.name)}">Link</button>`}
    </li>`;
  }).join("");
  const items = [...session.analyses].sort((a, b) => b.updated.localeCompare(a.updated));
  $("profileSessions").innerHTML = items.length
    ? items.map((item) => `<li><button type="button" class="session-item" data-session="${item.id}"><span class="session-dot t${overallTier(item.result)}" aria-hidden="true"></span><span class="session-text"><strong>${escapeHTML(item.name)}</strong><span class="muted small">${timeAgo(item.updated)} · ${escapeHTML(TIERS[overallTier(item.result)].label)}</span></span></button></li>`).join("")
    : '<li class="dock-empty">No analyses yet. <a href="#analyze">Run your first one →</a></li>';

  $("profileReturn").classList.toggle("hidden", !linkReturn);
  if (linkReturn) {
    const done = Boolean(session.linked[linkReturn.platform]);
    $("profileReturnTitle").textContent = done ? `${linkReturn.platform} is linked` : `Link ${linkReturn.platform} to continue your analysis`;
    $("profileReturnText").textContent = done ? "Your analysis is waiting with everything you typed." : `You pasted a ${linkReturn.platform} profile${linkReturn.handle ? ` (@${linkReturn.handle})` : ""}. Link the account below to prove it's yours.`;
    $("profileReturn").classList.toggle("done", done);
    if (!done && !linkReturn.opened) {
      linkReturn.opened = true;
      openLink(linkReturn.platform, linkReturn.handle);
    }
  }
}

function startLink(platformName, handle) {
  if (!session) {
    authNext = "analyze";
    location.hash = "login";
    return;
  }
  if (location.hash === "#profile") return openLink(platformName, handle);
  linkReturn = { platform: platformName, handle, opened: false };
  location.hash = "profile";
}

function openLink(platformName, handle = "") {
  const platform = platformNamed(platformName);
  if (!platform) return;
  linkTarget = platformName;
  const oauth = isOAuth(platformName);
  const code = `DT-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  $("linkTitle").textContent = `Link ${platformName}`;
  $("linkBody").innerHTML = oauth
    ? `<div class="link-explain">${platformLogo(platform)}<div><strong>Sign in with ${escapeHTML(platformName)}</strong><p class="muted small">You'll approve read-only access on ${escapeHTML(platformName)}: your public profile and projects. We never see your password and can't post or change anything.</p></div></div>`
    : `<div class="link-explain">${platformLogo(platform)}<div><strong>Verify with a profile code</strong><p class="muted small">${escapeHTML(platformName)} has no sign-in for other apps. Put this code in your public ${escapeHTML(platformName)} bio, then press Verify. You can remove it afterwards.</p><p class="link-code"><span class="code">${code}</span><button type="button" class="btn small" data-copy="${code}">Copy</button></p></div></div>`;
  $("linkHandleLabel").textContent = `Your ${platformName} username`;
  $("linkHandle").value = handle;
  $("linkHint").textContent = oauth ? "Demo: no real sign-in happens, the username is taken as given." : "Demo: the code isn't really checked.";
  $("linkSubmit").textContent = oauth ? `Continue to ${platformName}` : "Verify";
  $("linkSubmit").disabled = false;
  showError("linkError", "");
  openModal("linkModal");
  $("linkHandle").focus();
}

function unlinkPlatform(platformName) {
  delete session.linked[platformName];
  toast(`${platformName} unlinked.`);
  renderProfile();
  renderAnalyzeForm();
}

function renderAccountUI() {
  $("accountLink").textContent = session ? initials(session.name) : "Log in";
  $("accountLink").classList.toggle("signed-in", Boolean(session));
  $("accountLink").href = session ? "#profile" : "#login";
  $("accountLink").setAttribute("aria-label", session ? `Your profile, ${session.name}` : "Log in");
  $("accountLink").title = session ? `${session.name} · Profile` : "Log in";
  $("qualityRewardsLink").classList.toggle("hidden", !session);
  renderDock();
  $("anGate").classList.toggle("hidden", Boolean(session));
}

function logout() {
  closeModal();
  session = null;
  contribFilter = "all";
  activeSessionId = null;
  linkReturn = null;
  clearAnalyzeForm();
  renderAccountUI();
  renderAnalyze();
  if (PROTECTED_ROUTES.has(location.hash.slice(1))) location.hash = "home";
  toast("Logged out.");
}

$("linkForm").addEventListener("submit", (event) => {
  event.preventDefault();
  let handle = $("linkHandle").value.trim().replace(/^@/, "");
  const platform = platformNamed(linkTarget);
  const asUrl = /[/.]/.test(handle) && recognizeProfile(handle) ? profileHost(handle) : null;
  if (asUrl) handle = profileHandle(asUrl, platform);
  if (!/^[\w.-]{1,39}$/.test(handle)) return showError("linkError", "Enter just your username, e.g. aisyah-dev.");
  const name = linkTarget;
  $("linkSubmit").disabled = true;
  $("linkSubmit").textContent = isOAuth(name) ? `Waiting for ${name}…` : "Checking your profile…";
  setTimeout(() => {
    if (!session || linkTarget !== name) return;
    session.linked[name] = { handle, at: today() };
    closeModal();
    toast(`${name} linked as @${handle}.`);
    renderProfile();
    renderAnalyzeForm();
    if (linkReturn?.platform === name) $("profileReturnBtn").focus();
  }, 900);
});
$("dockProfile").addEventListener("click", () => {
  if (!session) authNext = "analyze";
  location.hash = session ? "profile" : "login";
});
$("newSession").addEventListener("click", () => {
  newSession();
  $("profiles").focus();
});
$("dockToggle").addEventListener("click", () => {
  const open = $("dockBody").classList.toggle("open");
  $("dockToggle").setAttribute("aria-expanded", String(open));
  $("dockToggle").querySelector("span").textContent = open ? "−" : "+";
});
$("sessionName").addEventListener("input", () => {
  const item = session?.analyses.find((entry) => entry.id === activeSessionId);
  if (!item) return;
  item.name = $("sessionName").value.trim() || item.result.title;
  renderSessionList();
});
$("deleteSession").addEventListener("click", () => {
  const item = session?.analyses.find((entry) => entry.id === activeSessionId);
  if (!item || !window.confirm(`Delete "${item.name}"? This can't be undone.`)) return;
  session.analyses = session.analyses.filter((entry) => entry !== item);
  newSession();
  toast("Session deleted.");
});
$("pickerGroups").addEventListener("change", (event) => {
  const key = event.target.dataset.pick;
  if (!key) return;
  if (event.target.checked) pickedProjects.add(key);
  else pickedProjects.delete(key);
  renderAnalyzeForm();
});
$("job").addEventListener("input", renderAnalyzeForm);
$("readJobs").addEventListener("click", () => {
  if (readJobs()) ($("projectPicker").classList.contains("hidden") ? $("jobReqs") : $("projectPicker")).scrollIntoView({ block: "nearest", behavior: "smooth" });
});
$("profileEdit").addEventListener("click", openAccountModal);
$("profileLogout").addEventListener("click", logout);

function login(name, email, { navigate = true } = {}) {
  const key = email.toLowerCase();
  if (!demoAccounts.has(key)) demoAccounts.set(key, newAccount(name, email));
  session = demoAccounts.get(key);
  $("authForm").reset();
  renderAccountUI();
  renderContributor();
  toast(`Signed in as ${session.name}.`);
  if (!navigate) return;
  const next = authNext || "analyze";
  authNext = null;
  location.hash = next;
}

// Levels by verified events, like map-guide programmes: each level needs more verified events than the last.
const CONTRIBUTOR_LEVELS = [
  { min: 0, name: "Newcomer" },
  { min: 1, name: "Event Scout" },
  { min: 3, name: "Community Reporter" },
  { min: 6, name: "Community Builder" },
  { min: 10, name: "Community Champion" }
];
const STATUS_LABELS = { submitted: "Waiting for review", reviewing: "Being checked", verified: "Verified", rejected: "Rejected" };
const CONTRIB_TABS = [["all", "All"], ["pending", "Waiting"], ["verified", "Verified"], ["rejected", "Rejected"]];
const POINTS_PER_EVENT = 50;
let contribFilter = "all";

function contributionRow(item) {
  const pending = ["submitted", "reviewing"].includes(item.status);
  const points = item.status === "verified" ? `+${POINTS_PER_EVENT}` : pending ? `up to ${POINTS_PER_EVENT}` : "0";
  const reason = item.status === "rejected" ? `<p class="cx-reason">${escapeHTML(item.note.replace(/\s*No points awarded\.?$/, ""))}</p>` : "";
  return `<div class="cx-row ${item.status}" role="row">
    <div class="cx-main" role="cell"><p class="cx-title">${escapeHTML(item.title)}</p><p class="cx-sub">${escapeHTML(item.type || "Event")} · ${escapeHTML(item.niche)} · ${escapeHTML(item.state)}</p>${reason}</div>
    <div class="cx-date" role="cell">${dateLabel(item.date)}</div>
    <div class="cx-status" role="cell"><span class="cx-dot" aria-hidden="true"></span>${STATUS_LABELS[item.status]}${pending ? `<button type="button" class="cx-demo" data-review="${escapeHTML(item.id)}" title="Demo only: moves this event to the next review step">Simulate review</button>` : ""}</div>
    <div class="cx-pts${pending ? " pending" : ""}" role="cell" aria-label="${item.status === "verified" ? `${POINTS_PER_EVENT} points earned` : pending ? `Up to ${POINTS_PER_EVENT} points once verified` : "No points"}">${points}</div>
  </div>`;
}

// Three stops on the level track: the level before yours, yours and the next one (shifted at the ends).
function levelTrackHTML(verified, levelIndex) {
  const start = Math.max(0, Math.min(levelIndex - 1, CONTRIBUTOR_LEVELS.length - 3));
  const stops = CONTRIBUTOR_LEVELS.slice(start, start + 3);
  const position = levelIndex - start;
  const current = CONTRIBUTOR_LEVELS[levelIndex];
  const next = CONTRIBUTOR_LEVELS[levelIndex + 1];
  const toward = next && position < 2 ? (verified - current.min) / (next.min - current.min) : 0;
  const fill = next ? Math.min(100, (position + toward) * 50) : 100;
  return `<li class="cx-track-line" aria-hidden="true"><span style="width:${fill}%"></span></li>${stops.map((level, index) => {
    const state = index < position ? "done" : index === position ? "current" : "";
    return `<li class="cx-stop ${state}"${state === "current" ? ' aria-current="step"' : ""}><span class="cx-node" aria-hidden="true"></span><span class="cx-stop-name">${escapeHTML(level.name)}</span></li>`;
  }).join("")}`;
}

function renderContributor() {
  $("authView").classList.toggle("hidden", Boolean(session));
  $("dashView").classList.toggle("hidden", !session);
  if (!session) return;
  $("qualityRewardsLink").classList.remove("hidden");
  const groups = {
    all: session.contributions,
    pending: session.contributions.filter((item) => ["submitted", "reviewing"].includes(item.status)),
    verified: session.contributions.filter((item) => item.status === "verified"),
    rejected: session.contributions.filter((item) => item.status === "rejected")
  };
  const verified = groups.verified.length;
  const levelIndex = CONTRIBUTOR_LEVELS.findLastIndex((level) => verified >= level.min);
  const level = CONTRIBUTOR_LEVELS[levelIndex];
  const nextLevel = CONTRIBUTOR_LEVELS[levelIndex + 1];
  const affordable = MOCK.rewards.filter((reward) => reward.cost <= session.points && !session.redeemed.some((item) => item.id === reward.id)).length;
  const cheapest = MOCK.rewards.filter((reward) => !session.redeemed.some((item) => item.id === reward.id)).sort((x, y) => x.cost - y.cost)[0];

  $("dashName").textContent = `${session.name}, ${level.name}`;
  $("statPoints").textContent = session.points.toLocaleString();
  const toGo = nextLevel ? nextLevel.min - verified : 0;
  const levelText = nextLevel
    ? `<strong>${toGo === 1 ? "One more verified event" : `${toGo} more verified events`}</strong> and you’re a ${escapeHTML(nextLevel.name)}.`
    : "<strong>You’ve reached the top level.</strong> Thank you for keeping the community informed.";
  const rewardText = affordable
    ? ` <a href="#rewards">${affordable} ${affordable === 1 ? "ticket is" : "tickets are"} ready to redeem</a>.`
    : cheapest ? ` ${cheapest.cost - session.points} more points for your first <a href="#rewards">event ticket</a>.` : "";
  $("dashLevel").innerHTML = levelText + rewardText;
  $("levelTrack").innerHTML = levelTrackHTML(verified, levelIndex);

  $("contribFilters").innerHTML = CONTRIB_TABS.map(([key, label]) => `<button type="button" role="tab" data-contrib-filter="${key}" aria-selected="${contribFilter === key}">${label}<span>${groups[key].length}</span></button>`).join("");
  const shown = groups[contribFilter];
  $("contribList").innerHTML = shown.map(contributionRow).join("") || (session.contributions.length
    ? `<p class="cx-empty">No ${contribFilter === "pending" ? "events waiting for review" : `${contribFilter} events`}.</p>`
    : '<div class="cx-empty"><p><strong>You haven’t sent in any events yet.</strong></p><p class="muted small">Add an upcoming tech event to earn your first 50 points.</p><button class="btn primary small" data-open-contribute>Add an event</button></div>');
}

// Rewards shop: tech event tickets in a featured carousel, a filterable card grid and a filter sidebar, like an online item shop.
const REWARD_ICONS = {
  coffee: '<path d="M5 9h11v5a5 5 0 0 1-5 5H10a5 5 0 0 1-5-5z"/><path d="M16 10h1.5a2.5 2.5 0 0 1 0 5H16M8 3.5c-.6.8-.6 1.7 0 2.5M11.5 3.5c-.6.8-.6 1.7 0 2.5"/>',
  cup: '<path d="M6 8h12l-1.4 12H7.4z"/><path d="M5 8h14M12 8l2-5h3"/><circle cx="10" cy="16.5" r=".9"/><circle cx="13.5" cy="15" r=".9"/><circle cx="12" cy="18" r=".9"/>',
  bowl: '<path d="M3 11h18a9 9 0 0 1-18 0z"/><path d="M8 7c0-1 1-1.5 1-2.5M12 7c0-1 1-1.5 1-2.5M16 7c0-1 1-1.5 1-2.5"/>',
  book: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H20M9 8h7M9 11.5h5"/>',
  medal: '<circle cx="12" cy="15" r="6"/><path d="m8 3 2.5 6M16 3l-2.5 6"/><path d="m12 12 .9 1.9 2.1.3-1.5 1.5.4 2.1-1.9-1-1.9 1 .4-2.1-1.5-1.5 2.1-.3z"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
  cloud: '<path d="M7 18a4.5 4.5 0 0 1-.6-9A6 6 0 0 1 18 9.5a4.3 4.3 0 0 1-.5 8.5z"/>',
  cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
  chat: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9.5h8M8 12.5h5"/>',
  ticket: '<path d="M3 8a2 2 0 0 0 0 4v0a2 2 0 0 1 0 4v2h18v-2a2 2 0 0 1 0-4 2 2 0 0 0 0-4V6H3z"/><path d="M14 6v12" stroke-dasharray="2 2"/>',
  gamepad: '<path d="M7 8h10a5 5 0 0 1 4.6 7l-.6 1.6a2.4 2.4 0 0 1-4 .7L15 15H9l-2 2.3a2.4 2.4 0 0 1-4-.7L2.4 15A5 5 0 0 1 7 8z"/><path d="M7.5 10.5v3M6 12h3"/><circle cx="16" cy="11" r=".9"/><circle cx="18" cy="13" r=".9"/>',
  people: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20a6 6 0 0 1 12 0"/><circle cx="17" cy="9" r="2.5"/><path d="M15.5 14.5A5 5 0 0 1 21 19.5"/>',
  sticker: '<path d="M20 12V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h6z"/><path d="M20 12h-5a3 3 0 0 0-3 3v5"/><circle cx="9" cy="9.5" r="1"/><path d="M8 14c1.5 1.3 3.5 1.3 5 0"/>',
  shirt: '<path d="M8 3h8l5 4-2.5 3.5L16 9v12H8V9l-2.5 1.5L3 7z"/><path d="M9.5 3a2.5 2.5 0 0 0 5 0"/>',
  code: '<path d="m8 7-5 5 5 5M16 7l5 5-5 5M13.5 4l-3 16"/>',
  keyboard: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M6 14h.01M18 14h.01M9 14h6"/>',
};
const rewardIcon = (key, cls = "") => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${REWARD_ICONS[key] || REWARD_ICONS.star}</svg>`;
const COIN_SVG = '<svg class="coin" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="m12 6.8 1.6 3.3 3.6.5-2.6 2.5.6 3.6-3.2-1.7-3.2 1.7.6-3.6-2.6-2.5 3.6-.5z"/></svg>';
const shop = { brands: new Set(), periods: new Set(), states: new Set(), show: new Set(), query: "", sort: "recommended", hero: 0, filtersHidden: null, detail: null };

const isRedeemed = (reward) => session.redeemed.some((item) => item.id === reward.id);
const eventDate = (reward, options = { day: "numeric", month: "short", year: "numeric" }) => new Date(`${reward.date}T00:00:00`).toLocaleDateString("en-MY", options);
const periodKey = (reward) => reward.date.slice(0, 7);
const periodLabel = (key) => new Date(`${key}-01T00:00:00`).toLocaleDateString("en-MY", { month: "short", year: "numeric" });
const uniqueSorted = (values) => [...new Set(values)].sort();

function shopFilterCount() {
  return shop.brands.size + shop.periods.size + shop.states.size + shop.show.size;
}

function filteredRewards() {
  const query = shop.query.trim().toLowerCase();
  const shown = MOCK.rewards.filter((reward) => {
    if (shop.brands.size && !shop.brands.has(reward.organizer)) return false;
    if (shop.periods.size && !shop.periods.has(periodKey(reward))) return false;
    if (shop.states.size && !shop.states.has(reward.state)) return false;
    if (shop.show.has("afford") && (isRedeemed(reward) || reward.cost > session.points)) return false;
    if (shop.show.has("owned") && !isRedeemed(reward)) return false;
    return !query || `${reward.title} ${reward.organizer} ${reward.state}`.toLowerCase().includes(query);
  });
  // Recommended: tickets you can redeem now first, then those you are closest to, then those you already own; soonest first within each.
  const rank = (reward) => (isRedeemed(reward) ? 2 : reward.cost <= session.points ? 0 : 1);
  const sorters = {
    recommended: (a, b) => rank(a) - rank(b) || a.date.localeCompare(b.date),
    soonest: (a, b) => a.date.localeCompare(b.date),
    low: (a, b) => a.cost - b.cost,
    high: (a, b) => b.cost - a.cost,
    az: (a, b) => a.title.localeCompare(b.title),
  };
  return shown.sort(sorters[shop.sort] || sorters.recommended);
}

function rewardPrice(reward) {
  if (isRedeemed(reward)) return '<span class="shop-price owned">Ticket redeemed</span>';
  const short = reward.cost - session.points;
  return `<span class="shop-price${short > 0 ? " locked" : ""}">${COIN_SVG}${reward.cost}${short > 0 ? `<small>${short} more needed</small>` : ""}</span>`;
}

const PIN_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>';
const CAL_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>';

function rewardCard(reward) {
  const [day, month] = [eventDate(reward, { day: "numeric" }), eventDate(reward, { month: "short" })];
  return `<button type="button" class="shop-card" style="--h:${reward.hue}" data-reward-open="${escapeHTML(reward.id)}">
    <span class="shop-art" aria-hidden="true">${rewardIcon(reward.icon, "shop-art-icon")}</span>
    <span class="shop-date" aria-hidden="true"><strong>${escapeHTML(day)}</strong>${escapeHTML(month)}</span>
    ${isRedeemed(reward) ? '<span class="shop-tags"><span class="shop-tag owned">✓ Owned</span></span>' : ""}
    <span class="shop-card-body"><span class="shop-card-type">${escapeHTML(reward.organizer)}</span><strong>${escapeHTML(reward.title)}</strong>
      <span class="shop-meta">${CAL_SVG}${escapeHTML(eventDate(reward))}</span><span class="shop-meta">${PIN_SVG}${escapeHTML(reward.state)}</span>${rewardPrice(reward)}</span>
  </button>`;
}

function renderShopHero() {
  const featured = MOCK.rewards.filter((reward) => reward.featured);
  if (!featured.length) return void ($("shopHero").hidden = true);
  shop.hero = (shop.hero + featured.length) % featured.length;
  const reward = featured[shop.hero];
  const multi = featured.length > 1;
  $("shopHero").style.setProperty("--h", reward.hue);
  $("shopHero").innerHTML = `
    <div class="shop-hero-copy" aria-live="polite">
      <span class="shop-hero-kicker">Featured · ${escapeHTML(reward.organizer)}</span>
      <h3>${escapeHTML(reward.title)}</h3>
      <p>${escapeHTML(eventDate(reward, { weekday: "short", day: "numeric", month: "short", year: "numeric" }))} · ${escapeHTML(reward.state)}</p>
      <button type="button" class="btn shop-hero-cta" data-reward-open="${escapeHTML(reward.id)}">${COIN_SVG}${reward.cost} pts · Get ticket</button>
    </div>
    <span class="shop-hero-art" aria-hidden="true">${rewardIcon(reward.icon)}</span>
    ${multi ? `<button type="button" class="shop-hero-nav prev" data-hero="-1" aria-label="Previous featured event"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg></button>
    <button type="button" class="shop-hero-nav next" data-hero="1" aria-label="Next featured event"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg></button>
    <span class="shop-hero-dots">${featured.map((item, index) => `<button type="button" data-hero-go="${index}" aria-label="Show ${escapeHTML(item.title)}" ${index === shop.hero ? 'aria-current="true"' : ""}></button>`).join("")}</span>` : ""}`;
}

function renderShopFilters() {
  const count = (test) => MOCK.rewards.filter(test).length;
  $("filterBrands").innerHTML = uniqueSorted(MOCK.rewards.map((reward) => reward.organizer)).map((brand) =>
    `<label class="shop-check"><input type="checkbox" data-brand="${escapeHTML(brand)}" ${shop.brands.has(brand) ? "checked" : ""} /> <span>${escapeHTML(brand)}</span><span class="shop-check-count">${count((reward) => reward.organizer === brand)}</span></label>`).join("");
  $("filterPeriods").innerHTML = uniqueSorted(MOCK.rewards.map(periodKey)).map((key) =>
    `<button type="button" class="shop-chip" data-period="${key}" aria-pressed="${shop.periods.has(key)}">${CAL_SVG}${escapeHTML(periodLabel(key))}</button>`).join("");
  const states = MOCK.states.filter((state) => MOCK.rewards.some((reward) => reward.state === state));
  $("filterStates").innerHTML = states.map((state) =>
    `<button type="button" class="shop-chip" data-state-chip="${escapeHTML(state)}" aria-pressed="${shop.states.has(state)}">${PIN_SVG}${escapeHTML(state)}</button>`).join("");
  document.querySelectorAll("#shopFilters [data-show]").forEach((input) => { input.checked = shop.show.has(input.dataset.show); });
}

function renderShopGrid() {
  const shown = filteredRewards();
  const active = shopFilterCount();
  $("rewardCount").textContent = `${shown.length} of ${MOCK.rewards.length} event tickets`;
  $("clearFilters").hidden = !active && !shop.query;
  $("toggleFiltersText").textContent = `${shop.filtersHidden ? "Show" : "Hide"} filters${active ? ` (${active})` : ""}`;
  $("rewardGallery").innerHTML = shown.map(rewardCard).join("") || `<div class="shop-empty"><p><strong>No event tickets match.</strong></p><p class="muted small">Try another state, period or organiser.</p><button type="button" class="btn small" data-clear-shop>Clear all filters</button></div>`;
}

function renderRewards() {
  if (!session) {
    location.hash = "contribute";
    return;
  }
  if (shop.filtersHidden === null) shop.filtersHidden = window.matchMedia("(max-width: 900px)").matches;
  $("qualityRewardsLink").classList.remove("hidden");
  $("rewardPoints").textContent = session.points.toLocaleString();
  $("shopLayout").classList.toggle("filters-hidden", shop.filtersHidden);
  $("toggleFilters").setAttribute("aria-expanded", String(!shop.filtersHidden));
  $("rewardSort").value = shop.sort;
  renderShopHero();
  renderShopFilters();
  renderShopGrid();
}

function showRewardDetail(id) {
  const reward = MOCK.rewards.find((entry) => entry.id === id);
  if (!reward) return;
  shop.detail = reward.id;
  const owned = session.redeemed.find((item) => item.id === reward.id);
  const short = reward.cost - session.points;
  const action = owned
    ? `<div class="shop-code"><span class="muted small">Ticket code</span><span class="code">${escapeHTML(owned.code)}</span><button type="button" class="btn small" data-copy="${escapeHTML(owned.code)}">Copy</button></div>`
    : `<button type="button" class="btn primary shop-redeem" data-reward="${escapeHTML(reward.id)}" ${short > 0 ? "disabled" : ""}>${short > 0 ? `${short} more points needed` : `Get ticket for ${reward.cost} points`}</button>`;
  $("detailTitle").textContent = reward.title;
  $("detailBody").innerHTML = `
    <div class="shop-detail-art" style="--h:${reward.hue}" aria-hidden="true">${rewardIcon(reward.icon)}</div>
    <p class="muted small shop-detail-meta">${escapeHTML(reward.organizer)}</p>
    <p class="shop-detail-when"><span class="shop-meta">${CAL_SVG}${escapeHTML(eventDate(reward, { weekday: "long", day: "numeric", month: "long", year: "numeric" }))}</span><span class="shop-meta">${PIN_SVG}${escapeHTML(reward.state)}</span></p>
    <p>${escapeHTML(reward.description || "")}</p>
    <div class="shop-detail-foot"><span class="shop-price">${COIN_SVG}${reward.cost} points</span><span class="muted small">You have ${session.points}</span></div>
    ${action}`;
  if (activeModal !== $("detailModal")) openModal("detailModal");
}

$("rewardSearch").addEventListener("input", (event) => { shop.query = event.target.value; renderShopGrid(); });
$("rewardSort").addEventListener("change", (event) => { shop.sort = event.target.value; renderShopGrid(); });
$("toggleFilters").addEventListener("click", () => {
  shop.filtersHidden = !shop.filtersHidden;
  $("shopLayout").classList.toggle("filters-hidden", shop.filtersHidden);
  $("toggleFilters").setAttribute("aria-expanded", String(!shop.filtersHidden));
  renderShopGrid();
});
const toggleIn = (set, key) => (set.has(key) ? set.delete(key) : set.add(key));
$("shopFilters").addEventListener("change", (event) => {
  const { brand, show } = event.target.dataset;
  if (brand) toggleIn(shop.brands, brand);
  else if (show) toggleIn(shop.show, show);
  else return;
  renderShopGrid();
});
$("shopFilters").addEventListener("click", (event) => {
  const chip = event.target.closest("button");
  if (!chip) return;
  if (chip.dataset.period) toggleIn(shop.periods, chip.dataset.period);
  else if (chip.dataset.stateChip) toggleIn(shop.states, chip.dataset.stateChip);
  else if (chip.id === "clearFilters") return clearShopFilters();
  else return;
  renderShopFilters();
  renderShopGrid();
});
$("shopHero").addEventListener("click", (event) => {
  const nav = event.target.closest("[data-hero], [data-hero-go]");
  if (!nav) return;
  shop.hero = nav.dataset.heroGo !== undefined ? Number(nav.dataset.heroGo) : shop.hero + Number(nav.dataset.hero);
  renderShopHero();
  $("shopHero").querySelector(nav.dataset.heroGo !== undefined ? `[data-hero-go="${shop.hero}"]` : `[data-hero="${nav.dataset.hero}"]`)?.focus();
});

function clearShopFilters() {
  [shop.brands, shop.periods, shop.states, shop.show].forEach((set) => set.clear());
  shop.query = "";
  $("rewardSearch").value = "";
  renderShopFilters();
  renderShopGrid();
}

function reviewContribution(id) {
  const item = session.contributions.find((contribution) => contribution.id === id);
  if (!item || !["submitted", "reviewing"].includes(item.status)) return;
  if (item.status === "submitted") {
    item.status = "reviewing";
    item.note = "Validation started. Complete the review again to finish.";
    toast("Your event is being checked.");
  } else {
    const duplicate = events.some((event) => (item.link && item.link === event.link) || (item.title.toLowerCase() === event.title.toLowerCase() && item.date === event.date));
    if (duplicate || item.date < today()) {
      item.status = "rejected";
      item.note = duplicate ? "This event is already in the public feed. No points awarded." : "The event date has passed. No points awarded.";
      toast("Event rejected. See the reason in the list.");
    } else {
      item.status = "verified";
      item.note = "Validation complete. Published to the public feed. +50 points awarded.";
      session.points += 50;
      events.push({ ...item, price: "Free", description: item.notes || "A community-submitted event." });
      toast("Verified. +50 points; event added to Explore.");
    }
  }
  renderContributor();
  renderExplore();
  renderUpskilling();
}

// ---- Landing page sticker field (ported from ui-preview's StickerField) ----
// The pattern is drawn sticker by sticker in the layout of the original repeating pattern, so the stickers that come
// within STICKER_MARGIN of the logo's artwork can slide straight outward, just far enough; every other sticker stays
// where the pattern puts it. Positions are in the pattern tile's units (1440 × 810), top-left corner.
const STICKER_TILE = { width: 1440, height: 810 };
const STICKER_TILE_PX = 998; // one repeat of the pattern on screen, in css px
const STICKER_MARGIN = 24; // stickers closer than this to the logo are pushed until they're this far from it
const STICKER_GAP = 8; // gap kept between a nudged sticker and its neighbours
const STICKERS = [
  [65.8, 60.8, 215.8, 114.2], [291.7, 200.8, 225, 113.3], [375.8, 411.7, 175.8, 125], [653.3, 284.2, 134.2, 135.8],
  [969.2, 212.5, 134.2, 119.2], [139.2, 587.5, 141.7, 113.3], [827.5, 53.3, 134.2, 119.2], [1200, 39.2, 108.3, 136.7],
  [553.3, 50.8, 134.2, 166.7], [535.8, 515.8, 133.3, 154.2], [80.8, 335, 158.3, 156.7], [1188.3, 320.8, 145.8, 164.2],
  [840, 430, 220.8, 130], [1143.3, 588.3, 146.7, 127.5], [792.5, 615.8, 119.2, 130],
].map(([x, y, w, h], i) => ({ x, y, w, h, src: `logo/stickers/sticker-${i + 1}.webp` }));
// Where the artwork sits inside the logo SVG (681 × 440.3): the rest of the image is empty space.
const LOGO_ARTWORK = { left: 200 / 681, top: 77 / 440.3, width: 433 / 681, height: 343 / 440.3 };

// A stable 0–1 number per sticker, so each one keeps its own rhythm across layouts.
function seeded(key, salt) {
  let hash = 2166136261 ^ salt;
  for (const char of key) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return ((hash >>> 0) % 10000) / 10000;
}

const boxesOverlap = (a, b, pad = 0) => a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;

function logoArtworkRect() {
  const box = $("homeLogo").getBoundingClientRect();
  if (!box.width) return null;
  return {
    left: box.left + box.width * LOGO_ARTWORK.left,
    top: box.top + box.height * LOGO_ARTWORK.top,
    width: box.width * LOGO_ARTWORK.width,
    height: box.height * LOGO_ARTWORK.height,
  };
}

function arrangeStickers(bounds, tileWidth, avoid) {
  const scale = tileWidth / STICKER_TILE.width;
  const tileW = STICKER_TILE.width * scale;
  const tileH = STICKER_TILE.height * scale;
  // every sticker of every tile that reaches into the field, as a repeating background would draw them
  const all = [];
  for (let ty = 0; ty * tileH < bounds.height; ty++)
    for (let tx = 0; tx * tileW < bounds.width; tx++)
      STICKERS.forEach((s, i) => {
        const box = { x: tx * tileW + s.x * scale, y: ty * tileH + s.y * scale, w: s.w * scale, h: s.h * scale };
        if (box.x < bounds.width && box.y < bounds.height) all.push({ ...box, src: s.src, key: `${tx}-${ty}-${i}` });
      });
  if (!avoid) return all;

  const zone = {
    x: avoid.left - bounds.left - STICKER_MARGIN,
    y: avoid.top - bounds.top - STICKER_MARGIN,
    w: avoid.width + STICKER_MARGIN * 2,
    h: avoid.height + STICKER_MARGIN * 2,
  };
  const centre = { x: zone.x + zone.w / 2, y: zone.y + zone.h / 2 };
  // a nudged sticker may not stick out of the field any further than it already did (no sliding under the header)
  const inside = (b, from) =>
    b.x >= Math.min(0, from.x) && b.y >= Math.min(0, from.y) &&
    b.x + b.w <= Math.max(bounds.width, from.x + from.w) && b.y + b.h <= Math.max(bounds.height, from.y + from.h);
  const kept = all.filter((s) => !boxesOverlap(s, zone));
  for (const s of all.filter((s) => boxesOverlap(s, zone))) {
    // push along the line from the logo's centre through the sticker's centre; if a neighbour is in the way, tilt
    // the direction a little at a time
    const away = Math.atan2(s.y + s.h / 2 - centre.y, s.x + s.w / 2 - centre.x);
    let spot = null;
    for (const tilt of [0, 0.25, -0.25, 0.5, -0.5, 0.8, -0.8]) {
      for (let distance = 4; !spot && distance <= 400; distance += 4) {
        const candidate = { ...s, x: s.x + Math.cos(away + tilt) * distance, y: s.y + Math.sin(away + tilt) * distance };
        if (!boxesOverlap(candidate, zone) && inside(candidate, s) && !kept.some((k) => boxesOverlap(candidate, k, STICKER_GAP))) spot = candidate;
      }
      if (spot) break;
    }
    if (spot) kept.push(spot); // nowhere to go (very narrow screens): leave it out rather than crowd the logo
  }
  return kept;
}

// Each sticker field: its element, its tile width on screen and, optionally, a box (viewport coordinates) to keep clear.
const STICKER_FIELDS = [
  { id: "stickerField", tileWidth: STICKER_TILE_PX, avoid: logoArtworkRect },
  // the other pages: the same pattern at 80% tile size, so the stickers sit closer together
  { id: "analyzeStickers", tileWidth: 798 },
  { id: "exploreStickers", tileWidth: 798 },
  { id: "communityStickers", tileWidth: 798 },
  { id: "loginStickers", tileWidth: 798 },
  { id: "contributeStickers", tileWidth: 798 },
  { id: "rewardsStickers", tileWidth: 798 },
];

function renderStickerField(spec) {
  cancelAnimationFrame(spec.frame);
  spec.frame = requestAnimationFrame(() => {
    const field = $(spec.id);
    const bounds = field.getBoundingClientRect();
    if (!bounds.width) return; // its page is hidden
    field.replaceChildren(...arrangeStickers(bounds, spec.tileWidth, spec.avoid?.() ?? null).map((s) => {
      const img = new Image();
      img.src = s.src;
      img.alt = "";
      img.draggable = false;
      img.decoding = "async";
      Object.assign(img.style, {
        left: `${s.x}px`, top: `${s.y}px`, width: `${s.w}px`, height: `${s.h}px`,
        // swell: 3.5–6.5 s per breath; fade: 5–9 s. Both start partway through, so no two stickers move together
        animationDuration: `${3.5 + seeded(s.key, 1) * 3}s, ${5 + seeded(s.key, 3) * 4}s`,
        animationDelay: `${-seeded(s.key, 2) * 6.5}s, ${-seeded(s.key, 4) * 9}s`,
      });
      return img;
    }));
  });
}

function initStickerFields() {
  const renderAll = () => STICKER_FIELDS.forEach(renderStickerField);
  // re-measure whenever a field changes size (including its page being shown); the landing field also once the logo
  // has loaded and finished fading in
  STICKER_FIELDS.forEach((spec) => new ResizeObserver(() => renderStickerField(spec)).observe($(spec.id)));
  $("homeLogo").addEventListener("load", () => renderStickerField(STICKER_FIELDS[0]));
  document.querySelector(".home-brandmark").addEventListener("animationend", () => renderStickerField(STICKER_FIELDS[0]));
  window.addEventListener("resize", renderAll);
}

populateSelect("analysisLocation", [...MOCK.states, "Online"], "Anywhere in Malaysia");
populateSelect("communityFilter", MOCK.niches.map((niche) => niche.name), "All niches");
populateSelect("cNiche", MOCK.niches.map((niche) => niche.name));
populateSelect("cType", MOCK.types);
populateSelect("cState", [...MOCK.states, "Online"]);
$("cDate").min = today();
let savedTheme = "light";
try { savedTheme = localStorage.getItem("devtangan-theme") || "light"; } catch {}
setTheme(savedTheme === "dark" ? "dark" : "light", false);
$("themeToggle").addEventListener("click", () => {
  setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
});
renderAccountUI();
route();
window.addEventListener("hashchange", route);
initStickerFields();

$("profiles").addEventListener("input", () => {
  showError("analysisError", "");
  exampleMode = false;
  renderAnalyzeForm();
});
// Try an example: signs you in to the demo account if needed (linked accounts + two earlier sessions), then runs
// a new session on the sample profiles and job.
$("fillSample").addEventListener("click", () => {
  if (analysisRunning) return;
  if (!session) login("Aisyah Rahman", DEMO_EMAIL, { navigate: false });
  newSession();
  exampleMode = true;
  $("profiles").value = MOCK.sample.profiles;
  $("job").value = MOCK.sample.job;
  readJobs();
  runAnalysis({ profiles: MOCK.sample.profiles, job: MOCK.sample.job, resume: null, location: $("analysisLocation").value, projects: pickerKeys(), example: true });
});
$("resume").addEventListener("change", () => pickResume($("resume").files[0]));
$("resumeDrop").addEventListener("click", () => $("resume").click());
$("resumeDrop").addEventListener("dragover", (event) => {
  event.preventDefault();
  $("resumeDrop").classList.add("dragging");
});
$("resumeDrop").addEventListener("dragleave", () => $("resumeDrop").classList.remove("dragging"));
$("resumeDrop").addEventListener("drop", (event) => {
  event.preventDefault();
  $("resumeDrop").classList.remove("dragging");
  pickResume(event.dataTransfer.files[0]);
});
$("resumeRemove").addEventListener("click", () => {
  setResume(null);
  $("resumeDrop").focus();
});
$("analysisLocation").addEventListener("change", renderUpskilling);
$("analyzeForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const lines = profileLines();
  if (!lines.length) return showError("analysisError", "Paste at least one profile link.");
  if (!session) {
    // Keep what was typed (the form stays as it is) and come back here after logging in.
    authNext = "analyze";
    location.hash = "login";
    toast("Log in to run your analysis. We kept what you typed.");
    return;
  }
  const checks = lines.map(checkProfileLine);
  if (checks.some((check) => check.state === "unknown")) {
    return showError("analysisError", "Enter a supported profile URL on each line. The left panel lists the supported platforms.");
  }
  const unlinked = checks.find((check) => check.state === "unlinked");
  if (unlinked) return showError("analysisError", `Link your ${unlinked.platform.name} account before analyzing it: press "Link ${unlinked.platform.name}" next to the profile.`);
  const mismatch = checks.find((check) => check.state === "mismatch");
  if (mismatch) return showError("analysisError", `${mismatch.line} isn't your linked ${mismatch.platform.name} account (@${mismatch.linked.handle}). You can only analyze profiles you own.`);
  if (!$("job").value.trim()) return showError("analysisError", "Add at least one target job: a posting link, its description, or the role you want.");
  if (jobsStale()) {
    // Show the requirements and the ranked projects first, so you choose what gets evaluated.
    readJobs();
    $("projectPicker").classList.contains("hidden") ? $("jobReqs").scrollIntoView({ block: "nearest", behavior: "smooth" }) : $("projectPicker").scrollIntoView({ block: "nearest", behavior: "smooth" });
    if (!$("projectPicker").classList.contains("hidden")) return showError("analysisError", "We ranked your projects for these jobs. Check which ones to evaluate, then press Analyze my fit again.");
  }
  const projects = pickerKeys();
  if (projects && !projects.length) return showError("analysisError", "Pick at least one project to evaluate.");
  runAnalysis({ profiles: $("profiles").value, job: $("job").value, resume: resumeFile, location: $("analysisLocation").value, projects, example: exampleMode });
});

$("communityFilter").addEventListener("change", renderExplore);
populateSelect("directoryState", MOCK.states, "All states");
populateSelect("directoryNiche", MOCK.niches.map((niche) => niche.name), "All niches");
for (const id of ["directoryState", "directoryNiche"]) $(id).addEventListener("change", renderDirectory);
renderDirectory();
$("exploreMapModes").addEventListener("click", (event) => {
  const button = event.target.closest("[data-metric]");
  if (!button || button.dataset.metric === exploreMetric) return;
  exploreMetric = button.dataset.metric;
  for (const item of $("exploreMapModes").querySelectorAll("button")) {
    item.setAttribute("aria-pressed", String(item === button));
  }
  renderExploreMap();
});
// Full screen takes the whole map card (toolbar, map, key and filters) so every control stays available.
// Uses the Fullscreen API where available, otherwise (e.g. iPhone) a fixed overlay.
const exploreCard = () => $("exploreMapViewport").closest(".explore-map");
const exploreNativeFullscreen = () => (document.fullscreenElement || document.webkitFullscreenElement) === exploreCard();
function exploreFullscreenActive() {
  return exploreNativeFullscreen() || exploreCard().classList.contains("is-expanded");
}
function setExploreFullscreen(on) {
  const card = exploreCard();
  const request = card.requestFullscreen || card.webkitRequestFullscreen;
  if (on) {
    if (request) Promise.resolve(request.call(card)).catch(() => card.classList.add("is-expanded")).finally(syncExploreFullscreen);
    else card.classList.add("is-expanded");
  } else {
    card.classList.remove("is-expanded");
    if (exploreNativeFullscreen()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  }
  syncExploreFullscreen();
}
function syncExploreFullscreen() {
  const on = exploreFullscreenActive(), button = $("exploreMapFullscreen"), card = exploreCard();
  card.classList.toggle("is-fullscreen", on);
  button.setAttribute("aria-pressed", String(on));
  button.setAttribute("aria-label", on ? "Exit full screen" : "Enter full screen");
  button.title = on ? "Exit full screen" : "Full screen";
  button.querySelector("span").textContent = on ? "Exit" : "Full screen";
  document.documentElement.classList.toggle("explore-map-locked", card.classList.contains("is-expanded"));
}
$("exploreMapFullscreen").addEventListener("click", () => setExploreFullscreen(!exploreFullscreenActive()));
for (const name of ["fullscreenchange", "webkitfullscreenchange"]) document.addEventListener(name, syncExploreFullscreen);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && exploreCard().classList.contains("is-expanded")) setExploreFullscreen(false);
});

// Timeline: dragging the slider swaps in that quarter's figures; play steps through the quarters.
let explorePlayTimer = null, exploreTimeFrame = 0;
function showExplorePeriod(period) {
  setExplorePeriod(period);
  const slider = $("exploreMapPeriod");
  slider.value = String(period);
  slider.setAttribute("aria-valuetext", explorePeriods[period]);
  $("exploreMapPeriodLabel").textContent = explorePeriods[period];
  cancelAnimationFrame(exploreTimeFrame);
  exploreTimeFrame = requestAnimationFrame(renderExplore); // coalesce rapid slider input
}
function stopExplorePlay() {
  clearInterval(explorePlayTimer);
  explorePlayTimer = null;
  $("exploreMapPlay").setAttribute("aria-pressed", "false");
  $("exploreMapPlay").setAttribute("aria-label", "Play timeline");
}
$("exploreMapPeriod").max = String(explorePeriods.length - 1);
$("exploreMapPeriod").addEventListener("input", (event) => {
  stopExplorePlay();
  showExplorePeriod(Number(event.target.value));
});
$("exploreMapPlay").addEventListener("click", () => {
  if (explorePlayTimer) return stopExplorePlay();
  if (explorePeriod === explorePeriods.length - 1) showExplorePeriod(0);
  $("exploreMapPlay").setAttribute("aria-pressed", "true");
  $("exploreMapPlay").setAttribute("aria-label", "Pause timeline");
  explorePlayTimer = setInterval(() => {
    if (explorePeriod >= explorePeriods.length - 1) return stopExplorePlay();
    showExplorePeriod(explorePeriod + 1);
  }, 900);
});

$("exploreMapReset").addEventListener("click", () => exploreScene.reset());
$("exploreMapZoomIn").addEventListener("click", () => exploreScene.zoom(1));
$("exploreMapZoomOut").addEventListener("click", () => exploreScene.zoom(-1));
$("demoLogin").addEventListener("click", () => login("Aisyah Rahman", "aisyah@example.com"));
$("authSwitch").addEventListener("click", (event) => {
  event.preventDefault();
  signup = !signup;
  $("nameField").classList.toggle("hidden", !signup);
  $("authName").required = signup;
  renderLogin();
  $("authSubmit").textContent = signup ? "Create account" : "Log in";
  $("authSwitchText").textContent = signup ? "Already have an account?" : "New here?";
  $("authSwitch").textContent = signup ? "Log in" : "Create an account";
});
$("authForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const name = signup ? $("authName").value.trim() : $("authEmail").value.split("@")[0];
  if (!name) return toast("Enter a display name.");
  login(name, $("authEmail").value.trim());
});
$("openContribute").addEventListener("click", () => {
  $("contribForm").reset();
  showError("contribError", "");
  $("cDate").min = today();
  openModal("contribModal");
});
$("contribForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const url = new URL($("cLink").value);
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return showError("contribError", "Use a public HTTP or HTTPS event link without embedded credentials.");
  const title = $("cTitle").value.trim();
  if (!title) return showError("contribError", "Enter an event name.");
  url.hash = "";
  session.contributions.unshift({
    id: `contrib-${contributionId++}`, title, link: url.href,
    niche: $("cNiche").value, type: $("cType").value,
    date: $("cDate").value, state: $("cState").value,
    notes: $("cNotes").value.trim(), status: "submitted",
    note: "Submitted for validation. Not visible in Explore until verified."
  });
  closeModal();
  renderContributor();
  toast("Event sent in. Follow its review below.");
});
function openAccountModal() {
  $("accName").value = session.name;
  $("accEmail").value = session.email;
  $("accPass").value = "";
  openModal("accountModal");
}
$("accountForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const name = $("accName").value.trim();
  const email = $("accEmail").value.trim();
  if (!name) return toast("Enter a display name.");
  const existing = demoAccounts.get(email.toLowerCase());
  if (existing && existing !== session) return toast("That email belongs to another account.");
  demoAccounts.delete(session.email.toLowerCase());
  session.name = name;
  session.email = email;
  demoAccounts.set(email.toLowerCase(), session);
  const passwordChanged = Boolean($("accPass").value);
  $("accPass").value = "";
  closeModal();
  renderContributor();
  renderAccountUI();
  if (location.hash === "#profile") renderProfile();
  toast(passwordChanged ? "Profile saved. Password updated." : "Profile saved.");
});
$("logoutBtn").addEventListener("click", logout);

document.addEventListener("click", async (event) => {
  const button = event.target.closest("button");
  if (button?.hasAttribute("data-close") || event.target === activeModal) return closeModal();
  if (!button) return;
  if (button.dataset.session) {
    loadSession(button.dataset.session);
    if (location.hash !== "#analyze") location.hash = "analyze";
    return;
  }
  if (button.dataset.linkPlatform) return startLink(button.dataset.linkPlatform, button.dataset.linkHandle || "");
  if (button.dataset.unlink && session) return unlinkPlatform(button.dataset.unlink);
  const { sub, project, resource, job, community, niche, review, reward, share, copy } = button.dataset;
  if (button.dataset.contribFilter) {
    contribFilter = button.dataset.contribFilter;
    renderContributor();
    return;
  }
  if (button.hasAttribute("data-open-contribute")) return $("openContribute").click();
  const eventId = button.dataset.event;
  if (sub) {
    document.querySelectorAll(".subtab").forEach((tab) => {
      const active = tab.dataset.sub === sub;
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-pressed", active);
    });
    document.querySelectorAll(".sub").forEach((panel) => panel.classList.toggle("hidden", panel.id !== `sub-${sub}`));
  }
  if (project !== undefined) {
    const item = assessment.projects[Number(project)];
    showDetail(item.title, `<p class="muted">${escapeHTML(item.description)}</p>${chips(item.tags)}<ol class="detail-steps numbered">${item.steps.map((step) => `<li>${escapeHTML(step)}</li>`).join("")}</ol>${item.proof ? `<div class="proof"><span class="map-label">What this proves</span><p>${escapeHTML(item.proof)}</p></div>` : ""}<p class="muted small">Deliverable: a public repository, a reproducible demo and a short write-up. Estimated effort: ${escapeHTML(item.duration)}.</p>`);
  }
  if (resource !== undefined) {
    const item = assessment.resources[Number(resource)];
    showDetail(item.title, `<p class="eyebrow">${escapeHTML(item.type)}</p><p>${escapeHTML(item.description)}</p><p class="muted small field-hint">${escapeHTML(item.duration)}</p>`);
  }
  if (job !== undefined) {
    const item = assessment.jobs[Number(job)];
    showDetail(item.title, jobDetailHTML(item));
  }
  if (community !== undefined) {
    const item = MOCK.communities[Number(community)];
    showDetail(item.title, `<p>${escapeHTML(item.description)}</p>${chips([item.niche, item.location, item.platform])}`);
  }
  if (eventId) {
    const item = events.find((entry) => entry.id === eventId);
    showDetail(item.title, `<p class="eyebrow">${escapeHTML(item.type)}</p><p class="muted small field-hint">${dateLabel(item.date)} · ${escapeHTML(item.state)}</p>${chips([item.niche, item.price || "Free"])}<p class="mt">${escapeHTML(item.description)}</p>`);
  }
  if (niche) {
    $("communityFilter").value = niche;
    renderExplore();
    $("communityFilter").focus();
  }
  if (review && session) reviewContribution(review);
  if (button.dataset.rewardOpen && session) return showRewardDetail(button.dataset.rewardOpen);
  if (button.hasAttribute("data-clear-shop")) return clearShopFilters();
  if (reward && session) {
    const item = MOCK.rewards.find((entry) => entry.id === reward);
    if (session.points < item.cost || session.redeemed.some((entry) => entry.id === item.id)) return;
    session.points -= item.cost;
    session.redeemed.push({ ...item, code: `DT-${item.id.toUpperCase()}-${String(session.redeemed.length + 1).padStart(3, "0")}` });
    renderContributor();
    if (location.hash === "#rewards") renderRewards();
    if (shop.detail === item.id && activeModal === $("detailModal")) showRewardDetail(item.id);
    toast(`Ticket for ${item.title} redeemed. Your code is ready.`);
  }
  if (share && session) {
    const key = `${today()}:${share}`;
    if (session.shares.has(key)) return;
    session.shares.add(key);
    session.points += 10;
    renderContributor();
    toast(`+10 points for sharing on ${share}.`);
  }
  if (copy) {
    try {
      await navigator.clipboard.writeText(copy);
      toast("Copied.");
    } catch {
      toast(`Copy this code manually: ${copy}`);
    }
  }
});

document.addEventListener("keydown", (event) => {
  if (!activeModal) return;
  if (event.key === "Escape") closeModal();
  if (event.key === "Tab") {
    const focusable = [...activeModal.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]')];
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
});
