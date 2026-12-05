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
let jobSupplyLoaded = false;
let jobSupplyByState = new Map();
let jobSupplyNational = null;
let jobSupplyDate = null;

async function loadJobSupply() {
  if (jobSupplyLoaded) return;
  jobSupplyLoaded = true;
  try {
    const response = await fetch("/api/supply");
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || "Could not load public labour data.");
    const stateAlias = { "Pulau Pinang": "Penang", "W.P. Kuala Lumpur": "Kuala Lumpur", "W.P. Labuan": "Labuan", "W.P. Putrajaya": "Putrajaya" };
    jobSupplyByState = new Map(data.rows.map((row) => [stateAlias[row.state] || row.state, row]));
    jobSupplyNational = data.national;
    jobSupplyDate = data.date;
    renderExploreMap();
  } catch (error) {
    jobSupplyLoaded = false;
    $("exploreMapUnemployed").textContent = "Unavailable";
    $("exploreMapUnemploymentRate").textContent = "—";
    $("exploreMapRegionNote").textContent = `${error.message} DOSM data could not be loaded.`;
    $("exploreMapRegionNote").classList.remove("hidden");
  }
}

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

function route() {
  closeModal();
  const requested = location.hash.slice(1);
  const current = ["analyze", "explore", "contribute"].includes(requested) ? requested : "analyze";
  document.querySelectorAll(".view").forEach((view) => view.classList.toggle("hidden", view.id !== `view-${current}`));
  document.querySelectorAll("[data-route]").forEach((link) => {
    const active = link.dataset.route === current;
    link.classList.toggle("active", active);
    if (active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  if (current === "explore") { renderExplore(); renderDirectory(); }
  if (current === "contribute") renderContributor();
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

function recognizeProfile(value) {
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return null;
    return MOCK.platforms.find((platform) => url.hostname === platform.host || url.hostname.endsWith(`.${platform.host}`)) || null;
  } catch {
    return null;
  }
}

function profileLines() {
  return $("profiles").value.split(/\n/).map((line) => line.trim()).filter(Boolean);
}

function renderPlatforms() {
  const detected = [...new Set(profileLines().map(recognizeProfile).filter(Boolean).map((platform) => platform.name))];
  $("platformsList").innerHTML = MOCK.platforms.map((platform) => `<li class="${detected.includes(platform.name) ? "on" : ""}"><span>${escapeHTML(platform.name)}</span><span class="dot" aria-hidden="true"></span></li>`).join("");
  $("detected").innerHTML = detected.map((name) => `<span class="chip ok">${escapeHTML(name)} · recognized</span>`).join("");
  const unsupported = profileLines().filter((line) => !recognizeProfile(line)).length;
  if (unsupported) $("detected").insertAdjacentHTML("beforeend", `<span class="chip bad">${unsupported} unrecognized ${unsupported === 1 ? "link" : "links"}</span>`);
}

function pickAssessment(text) {
  if (/machine learning|\bml\b|\bai\b|data scien|artificial intelligence|model|pandas/i.test(text)) return MOCK.assessments.ml;
  if (/cyber|security|\bsoc\b|\bsiem\b|blue.team|ctf/i.test(text)) return MOCK.assessments.security;
  if (/frontend|front.end|react|\bui\b|\bcss\b|accessibility/i.test(text)) return MOCK.assessments.web;
  return MOCK.assessments.backend;
}

const TIERS = {
  3: { key: "met", label: "Strong evidence" },
  2: { key: "partial", label: "Partial evidence" },
  1: { key: "missing", label: "Evidence gap" }
};
const JOB_TIERS = { 3: "Ready to apply", 2: "Nearly ready", 1: "Stretch role" };

function tierMarkup(tier) {
  return [1, 2, 3].map((level) => `<span class="bar-seg ${level <= tier ? `on tier-${tier}` : ""}"></span>`).join("");
}

function renderAssessment(recipe, senior) {
  assessment = recipe;
  const skills = recipe.skills.map((skill) => ({ ...skill, tier: senior ? Math.max(1, skill.tier - 1) : skill.tier }));
  const total = skills.reduce((sum, skill) => sum + skill.tier, 0);
  const overall = total >= skills.length * 2.5 ? 3 : total >= skills.length * 1.5 ? 2 : 1;
  const counts = [3, 2, 1].map((tier) => skills.filter((skill) => skill.tier === tier).length);
  $("tierMarkLabel").textContent = TIERS[overall].label;
  $("tierMark").className = `tier-mark t${overall}`;
  $("tierMark").setAttribute("role", "img");
  $("tierMark").setAttribute("aria-label", `Overall tier: ${TIERS[overall].label}`);
  $("roleLevel").textContent = senior ? "Senior / specialized role" : "Entry-level role";
  $("roleTitle").textContent = `${senior ? "Senior " : "Junior "}${recipe.title}`;
  $("scoreSummary").textContent = `${counts[0]} strong, ${counts[1]} partial and ${counts[2]} gap${counts[2] === 1 ? "" : "s"} across ${skills.length} requirements. ${senior ? "Senior roles expect production depth and ownership." : "Close the gaps to move every requirement up a tier."}`;
  $("reqList").innerHTML = skills.map((skill) => {
    const evidence = skill.evidence || [];
    const rows = evidence.length
      ? evidence.map((item) => `<li class="map-row"><div class="map-source"><span class="chip">${escapeHTML(item.source)}</span><a href="${escapeHTML(item.url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(item.label)}</a></div><p class="map-snippet">${escapeHTML(item.snippet)}</p><p class="map-note">${escapeHTML(item.note)}</p></li>`).join("")
      : `<li class="map-empty"><strong>No evidence in the profile.</strong> Build an artifact that directly answers this requirement.</li>`;
    return `<details class="req">
      <summary class="req-head"><span class="req-name">${escapeHTML(skill.name)}</span><span class="req-sub">${escapeHTML(skill.coverage)}</span><span class="badge ${TIERS[skill.tier].key}">${TIERS[skill.tier].label}</span><span class="chevron" aria-hidden="true">⌄</span></summary>
      <div class="req-body">
        <div class="tier-bar ${TIERS[skill.tier].key}" role="img" aria-label="Tier ${skill.tier} of 3">${tierMarkup(skill.tier)}</div>
        <div class="map-req"><span class="map-label">Role requirement</span><p>${escapeHTML(skill.requirement)}</p></div>
        <span class="map-label">Evidence from public profile</span>
        <ol class="map-list">${rows}</ol>
      </div>
    </details>`;
  }).join("");
  $("sub-projects").innerHTML = `<div class="grid">${recipe.projects.map((project, index) => `<article class="item"><p class="eyebrow">Build your own</p><h3 class="item-title">${escapeHTML(project.title)}</h3><p class="muted small">${escapeHTML(project.description)}</p>${chips(project.tags)}<div class="item-foot"><span class="muted">${escapeHTML(project.duration)}</span><button class="btn small" data-project="${index}">View brief</button></div></article>`).join("")}</div>`;
  renderUpskilling();
  $("jobList").innerHTML = recipe.jobs.map((job, index) => `<article class="item"><span class="badge ${TIERS[job.tier].key}">${JOB_TIERS[job.tier]}</span><h3 class="item-title">${escapeHTML(job.title)}</h3><p class="item-meta">${escapeHTML(job.company)}</p><p class="item-meta">${escapeHTML(job.location)}</p><div class="item-foot"><span class="small">${escapeHTML(job.salary)}</span><button class="btn small" data-job="${index}">Details</button></div></article>`).join("");
  $("results").classList.remove("hidden");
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
      ${shownEvents.length ? `${localEvents.length ? "" : `<p class="muted small">No events listed in ${escapeHTML(state)} yet — online events open to everyone:</p>`}<ul>${shownEvents.map(eventRow).join("")}</ul>${localEvents.length > shownEvents.length ? `<p class="muted small">+${localEvents.length - shownEvents.length} more in the community directory below.</p>` : ""}` : `<p class="muted small">No upcoming events listed${state === "all" ? "" : ` in ${escapeHTML(state)}`} for this niche.</p>`}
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
  const labourState = district?.state || (exploreSelected === "all" ? null : exploreSelected);
  const labourRow = labourState ? jobSupplyByState.get(labourState) : jobSupplyNational;
  $("exploreMapUnemployed").textContent = labourRow ? `${Number(labourRow.unemployed_thousands).toFixed(1)}k` : jobSupplyLoaded ? "Unavailable" : "Loading…";
  $("exploreMapUnemploymentRate").textContent = labourRow?.unemployment_rate != null ? `${Number(labourRow.unemployment_rate).toFixed(1)}%` : "—";
  note.textContent = district ? `DOSM labour statistics are only available for ${district.state}, not by district. Map demo estimates for other figures are illustrative.`
    : exploreGeometry && exploreSelected !== "all" && !exploreGeometry.states.has(exploreSelected) ? "This territory has no separate outline in the reference." : "";
  if (jobSupplyDate && labourRow) {
    const month = Number(jobSupplyDate.slice(5, 7));
    const period = `${jobSupplyDate.slice(0, 4)} Q${Math.floor((month - 1) / 3) + 1}`;
    const sourceNote = `DOSM labour estimate for ${period}.`;
    note.textContent = `${note.textContent ? `${note.textContent} ` : ""}${sourceNote} Other map demo estimates are illustrative.`;
  }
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
  if (!jobSupplyLoaded && !jobSupplyDate) loadJobSupply();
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


function login(name, email) {
  const key = email.toLowerCase();
  if (!demoAccounts.has(key)) demoAccounts.set(key, { name, email, points: 100, contributions: structuredClone(MOCK.contributions), redeemed: [], shares: new Set() });
  session = demoAccounts.get(key);
  $("authForm").reset();
  renderContributor();
  toast("Signed in as a contributor.");
}

function renderContributor() {
  $("authView").classList.toggle("hidden", Boolean(session));
  $("dashView").classList.toggle("hidden", !session);
  if (!session) return;
  const verified = session.contributions.filter((item) => item.status === "verified").length;
  const pending = session.contributions.filter((item) => ["submitted", "reviewing"].includes(item.status)).length;
  $("dashName").textContent = session.name;
  $("statPoints").textContent = session.points;
  $("statVerified").textContent = verified;
  $("statPending").textContent = pending;
  $("statBadge").textContent = session.redeemed.some((item) => item.id === "badge") ? "Builder" : verified >= 5 ? "Trusted" : verified >= 2 ? "Rising" : "New";
  $("contribList").innerHTML = session.contributions.map((item) => {
    const statuses = ["submitted", "reviewing", "verified"];
    const index = statuses.indexOf(item.status);
    const steps = statuses.map((status, stepIndex) => `<span class="step ${item.status === "rejected" ? (stepIndex === 2 ? "fail" : "done") : stepIndex < index || item.status === "verified" ? "done" : stepIndex === index ? "current" : ""}">${item.status === "rejected" && stepIndex === 2 ? "Rejected" : status[0].toUpperCase() + status.slice(1)}</span>`).join("");
    return `<article class="list-row contribution-row"><div class="left"><p class="item-title">${escapeHTML(item.title)}</p><p class="item-meta">${escapeHTML(item.niche)} · ${escapeHTML(item.state)} · ${dateLabel(item.date)}</p><div class="steps" aria-label="Validation progress">${steps}</div><p class="muted small field-hint">${escapeHTML(item.note)}</p>${item.notes ? `<p class="small field-hint">Your notes: ${escapeHTML(item.notes)}</p>` : ""}</div><div class="contribution-actions"><span class="badge ${item.status}">${item.status[0].toUpperCase() + item.status.slice(1)}</span>${["submitted", "reviewing"].includes(item.status) ? `<button class="btn small" data-review="${escapeHTML(item.id)}">Complete review</button>` : ""}</div></article>`;
  }).join("");
  $("rewardList").innerHTML = MOCK.rewards.map((reward) => {
    const redeemed = session.redeemed.some((item) => item.id === reward.id);
    return `<div class="list-row"><div class="left"><p class="item-title">${escapeHTML(reward.title)}</p><p class="item-meta">${escapeHTML(reward.partner)}</p><p class="small field-hint">${reward.cost} points</p></div><button class="btn small" data-reward="${reward.id}" ${redeemed || session.points < reward.cost ? "disabled" : ""}>${redeemed ? "Redeemed" : "Redeem"}</button></div>`;
  }).join("");
  $("shareRow").innerHTML = ["LinkedIn", "Facebook", "X"].map((platform) => {
    const shared = session.shares.has(`${today()}:${platform}`);
    return `<button class="btn small" data-share="${platform}" ${shared ? "disabled" : ""}>${platform} · ${shared ? "Claimed" : "+10"}</button>`;
  }).join("");
  const vouchers = session.redeemed.filter((item) => item.type === "voucher");
  $("voucherList").innerHTML = vouchers.length ? vouchers.map((voucher) => `<div class="list-row"><div class="left"><p class="small">${escapeHTML(voucher.title)}</p><span class="code">${escapeHTML(voucher.code)}</span></div><button class="btn small" data-copy="${escapeHTML(voucher.code)}">Copy</button></div>`).join("") : '<p class="empty">No vouchers yet. Redeem a reward to see it here.</p>';
}

function reviewContribution(id) {
  const item = session.contributions.find((contribution) => contribution.id === id);
  if (!item || !["submitted", "reviewing"].includes(item.status)) return;
  if (item.status === "submitted") {
    item.status = "reviewing";
    item.note = "Validation started. Complete the review again to finish.";
    toast("Contribution moved to review. No points awarded yet.");
  } else {
    const duplicate = events.some((event) => (item.link && item.link === event.link) || (item.title.toLowerCase() === event.title.toLowerCase() && item.date === event.date));
    if (duplicate || item.date < today()) {
      item.status = "rejected";
      item.note = duplicate ? "This event is already in the public feed. No points awarded." : "The event date has passed. No points awarded.";
      toast("Contribution rejected.");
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

populateSelect("analysisLocation", [...MOCK.states, "Online"], "Anywhere in Malaysia");
populateSelect("communityFilter", MOCK.niches.map((niche) => niche.name), "All niches");
populateSelect("cNiche", MOCK.niches.map((niche) => niche.name));
populateSelect("cType", MOCK.types);
populateSelect("cState", [...MOCK.states, "Online"]);
$("cDate").min = today();
renderPlatforms();
route();
window.addEventListener("hashchange", route);

$("platformsToggle").addEventListener("click", () => {
  const open = $("platforms").classList.toggle("open");
  $("platformsToggle").setAttribute("aria-expanded", open);
  $("platformsToggle").querySelector("span").textContent = open ? "−" : "+";
});
$("profiles").addEventListener("input", () => {
  showError("analysisError", "");
  renderPlatforms();
});
$("fillSample").addEventListener("click", () => {
  $("profiles").value = MOCK.sample.profiles;
  $("job").value = MOCK.sample.job;
  showError("analysisError", "");
  renderPlatforms();
});
$("analysisLocation").addEventListener("change", renderUpskilling);
$("analyzeForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!profileLines().length || profileLines().some((line) => !recognizeProfile(line))) {
    showError("analysisError", "Enter a supported public profile URL on each line. Open Supported platforms to see the list.");
    return;
  }
  if (!$("job").value.trim()) {
    showError("analysisError", "Add a target job or a short description of the role.");
    return;
  }
  showError("analysisError", "");
  const recipe = pickAssessment($("job").value);
  const senior = /senior|\bsr\.?\b|lead|principal|staff|speciali[sz]ed|architect|production.scale/i.test($("job").value);
  const submit = $("analyzeForm").querySelector('[type="submit"]');
  submit.disabled = true;
  $("fillSample").disabled = true;
  $("results").classList.add("hidden");
  $("loading").classList.remove("hidden");
  $("loading").setAttribute("role", "status");
  $("loadingText").textContent = "Matching evidence from your profiles…";
  await new Promise((resolve) => setTimeout(resolve, 900));
  renderAssessment(recipe, senior);
  $("loading").classList.add("hidden");
  submit.disabled = false;
  $("fillSample").disabled = false;
  if (!$("view-analyze").classList.contains("hidden")) $("results").scrollIntoView({ block: "start", behavior: "smooth" });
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
  $("authTitle").textContent = signup ? "Become a contributor" : "Contributor login";
  $("authSubmit").textContent = signup ? "Create account" : "Log in";
  $("authSwitchText").textContent = signup ? "Already a contributor?" : "New here?";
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
$("fillContributionSample").addEventListener("click", () => {
  $("cLink").value = "https://example.com/events/web-accessibility-workshop";
  $("cTitle").value = "Web Accessibility Workshop";
  $("cNiche").value = "Web development";
  $("cType").value = "Workshop";
  $("cDate").value = today();
  $("cDate").stepUp(7);
  $("cState").value = "Online";
  $("cNotes").value = "A hands-on session on keyboard navigation and accessible forms.";
  showError("contribError", "");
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
  toast("Contribution submitted. Follow its progress from your dashboard.");
});
$("openAccount").addEventListener("click", () => {
  $("accName").value = session.name;
  $("accEmail").value = session.email;
  $("accPass").value = "";
  openModal("accountModal");
});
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
  toast(passwordChanged ? "Profile saved. Password updated." : "Profile saved.");
});
$("logoutBtn").addEventListener("click", () => {
  closeModal();
  session = null;
  renderContributor();
  $("demoLogin").focus();
  toast("Logged out.");
});

document.addEventListener("click", async (event) => {
  const button = event.target.closest("button");
  if (button?.hasAttribute("data-close") || event.target === activeModal) return closeModal();
  if (!button) return;
  const { sub, project, resource, job, community, niche, review, reward, share, copy } = button.dataset;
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
    showDetail(item.title, `<p class="muted">${escapeHTML(item.description)}</p>${chips(item.tags)}<ol class="detail-steps">${item.steps.map((step) => `<li>${escapeHTML(step)}</li>`).join("")}</ol><p class="muted small">Deliverable: a public repository, a reproducible demo and a short write-up. Estimated effort: ${escapeHTML(item.duration)}.</p>`);
  }
  if (resource !== undefined) {
    const item = assessment.resources[Number(resource)];
    showDetail(item.title, `<p class="eyebrow">${escapeHTML(item.type)}</p><p>${escapeHTML(item.description)}</p><p class="muted small field-hint">${escapeHTML(item.duration)}</p>`);
  }
  if (job !== undefined) {
    const item = assessment.jobs[Number(job)];
    showDetail(item.title, `<p>${escapeHTML(item.company)}</p><p class="muted small field-hint">${escapeHTML(item.location)} · ${escapeHTML(item.salary)}</p><p class="mt">${escapeHTML(item.description)}</p>`);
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
  if (reward && session) {
    const item = MOCK.rewards.find((entry) => entry.id === reward);
    if (session.points < item.cost || session.redeemed.some((entry) => entry.id === item.id)) return;
    session.points -= item.cost;
    session.redeemed.push({ ...item, code: `DT-${item.id.toUpperCase()}-${String(session.redeemed.length + 1).padStart(3, "0")}` });
    renderContributor();
    toast(item.type === "badge" ? "Community Builder badge unlocked." : "Voucher unlocked.");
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
      toast("Voucher code copied.");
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
