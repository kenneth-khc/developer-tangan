// @ts-nocheck
// The Explore map scene, ported from the old prototype's explore-map.js with as few changes as possible:
// - the helpers it used to read as globals from the old prototype's app.js come from ./helpers;
// - three.js 0.128 (the version the old prototype shipped) is imported lazily instead of loaded by <script>;
// - each map returns destroy(), so React can unmount it.
// The scene appends its canvas/SVG, labels and HUD to `viewport` and owns it: give it an element React doesn't render into.
import { escapeHTML, exploreComposition, exploreConfig, exploreFormat, exploreHex, exploreMetricValue, exploreNicheColors, exploreRow, exploreScales, exploreStacked, mixExploreColor } from "./helpers"

const exploreStateNames = {
  JHR: "Johor", KDH: "Kedah", KTN: "Kelantan", KUL: "Kuala Lumpur", MLK: "Melaka", NSN: "Negeri Sembilan",
  PHG: "Pahang", PNG: "Penang", PRK: "Perak", PLS: "Perlis", SBH: "Sabah", SWK: "Sarawak", SEL: "Selangor", TRG: "Terengganu"
};
const exploreZoom = (value) => Math.max(0.7, Math.min(32, value));
const exploreZoomStep = 1.5;

export function prepareExploreGeometry({ states: source, districts: detail }) {
  const states = new Map(), districts = new Map(), children = new Map();
  for (const [code, geometry] of Object.entries(source.states)) {
    const name = exploreStateNames[code];
    states.set(name, { ...geometry, id: name, name, state: name });
    const entries = detail.states[code].districts.map((district) => ({ ...district, state: name }));
    children.set(name, entries);
    for (const district of entries) districts.set(district.id, district);
  }
  return { width: source.w, height: source.h, states, districts, children };
}

function createExploreLayer({ states, districts }, rows, onLevel, history = [rows]) {
  let detail = false;
  let selected = "all", metric = "gap", niche = -1;
  return {
    setFilters(id, mode, index) {
      selected = id;
      metric = mode;
      niche = index;
    },
    setDetail(next) {
      if (next === detail) return false;
      detail = next;
      onLevel(detail);
      return true;
    },
    setZoom(zoom) {
      return this.setDetail(detail ? zoom > 2.55 : zoom >= 3.18);
    },
    get detail() { return detail; },
    get filters() { return { selected, metric, niche }; },
    get focus() { return districts.get(selected) || states.get(selected); },
    models() {
      const selectedDistrict = districts.get(selected);
      const scope = selectedDistrict && !detail ? selectedDistrict.state : selected;
      const source = detail ? districts : states;
      const all = exploreStacked(niche, metric);
      // Normalise against the regions actually on screen, so an isolated state isn't flattened by KL.
      const regions = [...source.values()].filter((region) => scope === "all" || region.id === scope || (detail && region.state === scope)).map((region) => {
        const counts = rows.get(region.id);
        const segments = all ? exploreComposition(counts, metric).filter(({ value }) => value !== 0) : [];
        const value = all ? segments.reduce((total, item) => total + Math.abs(item.value), 0) : exploreMetricValue(exploreRow(counts, niche), metric);
        return { region, segments, value };
      });
      // Scale against the peak of the visible regions across every period, so the time slider shows
      // real growth instead of re-normalising each quarter.
      const size = (counts) => all ? exploreComposition(counts, metric).reduce((total, item) => total + Math.abs(item.value), 0) : Math.abs(exploreMetricValue(exploreRow(counts, niche), metric));
      const max = Math.max(1, ...regions.map(({ region }) => Math.max(...history.map((period) => size(period.get(region.id))))));
      return regions.map((entry) => {
        const { region, value } = entry;
        const active = region.id === scope;
        const strength = Math.abs(value) / max;
        const scale = exploreScales[metric];
        const color = all ? 0x405772 : metric === "gap"
          ? mixExploreColor(scale[1][1], scale[value < 0 ? 0 : 2][1], Math.max(0.06, strength))
          : mixExploreColor(scale[0][1], scale[1][1], Math.max(0.12, strength));
        return { ...entry, active, strength, color };
      });
    }
  };
}

function bindExplorePicking(surface, hover, pick, onSelect, describe) {
  const down = new Set();
  let press;
  const clearHover = () => hover.classList.add("hidden");
  const showHover = (region, event) => {
    if (!describe) {
      hover.textContent = region?.name || "";
      return;
    }
    if (!region) return;
    hover.innerHTML = describe(region);
    const frame = hover.parentElement.getBoundingClientRect();
    const box = hover.getBoundingClientRect();
    let x = event.clientX - frame.left + 14, y = event.clientY - frame.top + 14;
    if (x + box.width > frame.width - 8) x = Math.max(8, event.clientX - frame.left - box.width - 14);
    if (y + box.height > frame.height - 8) y = Math.max(8, frame.height - box.height - 8);
    hover.style.left = `${x}px`;
    hover.style.top = `${y}px`;
  };
  surface.addEventListener("pointerdown", (event) => {
    down.add(event.pointerId);
    press = down.size === 1 && event.isPrimary && event.button === 0 ? { id: event.pointerId, x: event.clientX, y: event.clientY } : null;
    surface.style.cursor = "";
    clearHover();
  });
  surface.addEventListener("pointermove", (event) => {
    if (down.size) {
      if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) >= 6) press = null;
      return;
    }
    if (event.pointerType === "touch") return;
    const region = pick(event);
    hover.classList.toggle("hidden", !region);
    showHover(region, event);
    surface.style.cursor = region ? "pointer" : "";
  });
  surface.addEventListener("pointerup", (event) => {
    if (press?.id === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) < 6) {
      onSelect(pick(event)?.id || "all");
    }
    down.delete(event.pointerId);
    press = null;
  });
  for (const name of ["pointercancel", "lostpointercapture", "pointerleave"]) surface.addEventListener(name, (event) => {
    down.delete(event.pointerId);
    if (press?.id === event.pointerId) press = null;
    clearHover();
  });
}

function createExploreLabels(viewport, onSelect, flat = false) {
  const labels = new Map();
  return (models, project, width, height, zoom, detail) => {
    const font = Math.max(9, Math.min(15, 10 + Math.log2(zoom) * 2));
    const candidates = models.map((model) => {
      const [x, y] = project(model);
      return { model, x, y, distance: (x - width / 2) ** 2 + (y - height / 2) ** 2 };
    }).sort((a, b) => Number(b.model.active) - Number(a.model.active) || a.distance - b.distance);
    const boxes = [];
    const visible = new Set();
    for (const { model, x, y } of candidates) {
      if (detail && boxes.length >= 14) break;
      const { region, active, segments, strength } = model;
      const text = region.id === "Kuala Lumpur" && width < 520 ? "KL" : region.name;
      const halfWidth = Math.max(13, text.length * font * 0.29 + 8);
      const left = x - halfWidth, right = x + halfWidth, top = y - font - 14, bottom = y + (flat && segments.length ? 9 : 0);
      if (left < 2 || right > width - 2 || top < 2 || bottom > height - 2) continue;
      if (boxes.some((box) => left < box.right + 2 && right > box.left - 2 && top < box.bottom + 2 && bottom > box.top - 2)) continue;
      boxes.push({ left, right, top, bottom });
      visible.add(region.id);
      if (!labels.has(region.id)) {
        const label = document.createElement("button");
        label.type = "button";
        label.className = "explore-map-label";
        label.tabIndex = -1;
        label.setAttribute("aria-label", region.name);
        label.addEventListener("click", () => onSelect(region.id));
        viewport.append(label);
        let chart;
        if (flat) {
          chart = document.createElement("span");
          chart.className = "explore-map-mini-chart";
          chart.setAttribute("aria-hidden", "true");
          viewport.append(chart);
        }
        labels.set(region.id, { label, chart });
      }
      const entry = labels.get(region.id);
      const { label, chart } = entry;
      label.hidden = false;
      if (label.textContent !== text) label.textContent = text;
      label.style.left = `${x}px`;
      label.style.top = `${y}px`;
      label.style.fontSize = `${font}px`;
      label.setAttribute("aria-pressed", String(active));
      if (chart) {
        chart.classList.toggle("hidden", !segments.length);
        chart.style.left = `${x}px`;
        chart.style.top = `${y}px`;
        chart.style.width = `${14 + 32 * strength}px`;
        if (entry.segments !== segments) {
          entry.segments = segments;
          chart.replaceChildren(...segments.map(({ value, color }) => {
            const segment = document.createElement("span");
            segment.style.flex = Math.abs(value);
            segment.style.background = exploreHex(color);
            return segment;
          }));
        }
      }
    }
    for (const [id, { label, chart }] of labels) {
      if (visible.has(id)) continue;
      label.hidden = true;
      chart?.classList.add("hidden");
    }
  };
}

export async function createExploreMap(viewport, hover, geometry, rows, history, onSelect, onLevel) {
  const canvas = document.createElement("canvas");
  const options = { alpha: true, antialias: true };
  let renderer, THREE;
  try {
    const context = canvas.getContext("webgl2", options) || canvas.getContext("webgl", options);
    if (context) {
      const [three, { OrbitControls }] = await Promise.all([import("three"), import("three/examples/jsm/controls/OrbitControls.js")]);
      THREE = { ...three, OrbitControls };
      renderer = new THREE.WebGLRenderer({ ...options, canvas, context });
    }
  } catch (error) {
    console.warn("Explore 3D renderer could not start", error);
  }
  const layer = createExploreLayer(geometry, rows, onLevel, history);
  return renderer ? create3DExploreMap(viewport, hover, geometry, layer, onSelect, THREE, renderer, rows)
    : createFlatExploreMap(viewport, hover, geometry, layer, onSelect);
}

// 3D scene modelled on map-demo/map.html: a sea plane and land plate with state/district borders,
// each region extruded from its real outline (stacked by niche, largest on top), sprite labels,
// a perspective orbit camera, and states/districts switching with camera distance.
const explore3D = {
  span: 100, maxHeight: 22, maxDistrictHeight: 9, loneHeight: 6, fixedHeight: 4.2, baseY: 0.66, switchIn: 38, switchOut: 54,
  minDistance: 24, maxDistance: 320, home: [0, 105, 138], target: [0, 2, 0],
  colors: { bg: 0x0b1618, sea: 0x0c1d21, land: 0x163034, border: 0x6f8c8c, surface: "#12272a", line: "#234247", ink: "#eaf4f3" }
};

function exploreRings(path, convert) {
  const rings = [];
  for (const part of path.split("M")) {
    const ring = [];
    for (const coordinate of part.replace(/Z\s*$/, "").split("L")) {
      const [x, y] = convert(...coordinate.split(",").map(Number));
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const last = ring.at(-1);
      if (!last || last[0] !== x || last[1] !== y) ring.push([x, y]);
    }
    if (ring.length > 1 && ring.at(-1)[0] === ring[0][0] && ring.at(-1)[1] === ring[0][1]) ring.pop();
    if (ring.length >= 3) rings.push(ring);
  }
  return rings;
}

function exploreUnitPrism(THREE, rings) {
  const shapes = [];
  for (const ring of rings) {
    const points = ring.map(([x, y]) => new THREE.Vector2(x, y));
    const area = THREE.ShapeUtils.area(points);
    // The reference writes each polygon's exterior before its oppositely wound holes.
    if (area < -1e-9 || !shapes.length) shapes.push(new THREE.Shape(points));
    else if (area > 1e-9) shapes.at(-1).holes.push(new THREE.Path(points));
  }
  const geometry = new THREE.ExtrudeGeometry(shapes, { depth: 1, bevelEnabled: false });
  geometry.rotateX(-Math.PI / 2);
  return geometry.index ? geometry.toNonIndexed() : geometry;
}

function exploreBorders(THREE, ringSets, y, opacity) {
  const edges = [];
  for (const rings of ringSets) for (const ring of rings) for (let index = 0; index < ring.length; index++) {
    const [ax, ay] = ring[index], [bx, by] = ring[(index + 1) % ring.length];
    edges.push(ax, y, -ay, bx, y, -by);
  }
  const geometry = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(edges, 3));
  return new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: explore3D.colors.border, transparent: true, opacity }));
}

// Stacks clones of unit prisms ({ geometry, y, height, color }) into one vertex-coloured geometry.
function exploreMergePrisms(THREE, parts) {
  const count = parts.reduce((total, { geometry }) => total + geometry.attributes.position.count, 0);
  const position = new Float32Array(count * 3), normal = new Float32Array(count * 3), colors = new Float32Array(count * 3);
  const color = new THREE.Color();
  let offset = 0;
  for (const { geometry, y, height, color: hex } of parts) {
    const source = geometry.attributes.position.array;
    normal.set(geometry.attributes.normal.array, offset);
    color.setHex(hex);
    for (let index = 0; index < source.length; index += 3) {
      position[offset + index] = source[index];
      position[offset + index + 1] = y + source[index + 1] * height;
      position[offset + index + 2] = source[index + 2];
      colors[offset + index] = color.r;
      colors[offset + index + 1] = color.g;
      colors[offset + index + 2] = color.b;
    }
    offset += source.length;
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute("position", new THREE.BufferAttribute(position, 3));
  merged.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
  merged.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  merged.computeBoundingSphere();
  return merged;
}

function exploreLabelSprite(THREE, text, font) {
  const size = 46, pad = 12;
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  context.font = `700 ${size}px ${font}`;
  canvas.width = Math.ceil(context.measureText(text).width + pad * 2);
  canvas.height = size + pad * 2;
  const round = (x, y, w, h, r) => {
    context.beginPath();
    context.moveTo(x + r, y);
    context.arcTo(x + w, y, x + w, y + h, r);
    context.arcTo(x + w, y + h, x, y + h, r);
    context.arcTo(x, y + h, x, y, r);
    context.arcTo(x, y, x + w, y, r);
    context.closePath();
  };
  context.font = `700 ${size}px ${font}`;
  context.fillStyle = explore3D.colors.surface;
  round(0, 0, canvas.width, canvas.height, 16);
  context.fill();
  context.strokeStyle = explore3D.colors.line;
  context.lineWidth = 3;
  round(1.5, 1.5, canvas.width - 3, canvas.height - 3, 15);
  context.stroke();
  context.fillStyle = explore3D.colors.ink;
  context.textBaseline = "middle";
  context.fillText(text, pad, canvas.height / 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 2;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true }));
  sprite.userData.aspect = canvas.width / canvas.height;
  return sprite;
}

function describeExploreRegion(region, rows, { metric, niche }) {
  const counts = rows.get(region.id);
  const place = region.state && region.state !== region.name ? `${region.name}, ${region.state}` : region.name;
  const label = exploreConfig.labels[metric];
  const format = (value) => exploreFormat(value, metric);
  let body;
  if (!exploreStacked(niche, metric)) {
    const value = exploreMetricValue(exploreRow(counts, niche), metric);
    const color = metric === "gap" ? exploreScales.gap[value < 0 ? 0 : 2][1] : exploreScales[metric][1][1];
    body = `<span class="explore-map-tip-value" style="color:${exploreHex(color)}">${format(value)}</span><span class="explore-map-tip-note">${label} · ${escapeHTML(niche < 0 ? "all niches" : exploreConfig.niches[niche])}</span>`;
  } else {
    const parts = counts.map((row, index) => ({ name: exploreConfig.niches[index], value: exploreMetricValue(row, metric), color: exploreNicheColors[index] }))
      .sort((a, b) => b.value - a.value);
    const total = parts.reduce((sum, { value }) => sum + Math.abs(value), 0) || 1;
    const bar = metric === "gap" ? "" : `<span class="explore-map-tip-bar">${parts.map(({ value, color }) => `<span style="width:${(value / total * 100).toFixed(2)}%;background:${exploreHex(color)}"></span>`).join("")}</span>`;
    body = bar + parts.map(({ name, value, color }) => {
      const shown = metric === "gap" ? `<b style="color:${exploreHex(exploreScales.gap[value < 0 ? 0 : 2][1])}">${format(value)}</b>` : `<b>${Math.round(value / total * 100)}%</b>`;
      return `<span class="explore-map-tip-row"><i style="background:${exploreHex(color)}"></i><span>${escapeHTML(name)}</span>${shown}</span>`;
    }).join("");
  }
  return `<strong>${escapeHTML(place)}</strong><span class="explore-map-tip-sub">${label}${exploreStacked(niche, metric) ? " composition" : ""}</span>${body}`;
}

function create3DExploreMap(viewport, hover, geometry, layer, onSelect, THREE, renderer, rows) {
  const { colors } = explore3D;
  const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(colors.bg, 1);
  const canvas = renderer.domElement;
  canvas.setAttribute("aria-hidden", "true");
  viewport.prepend(canvas);
  const hud = document.createElement("div");
  hud.className = "explore-map-hud";
  hud.setAttribute("aria-hidden", "true");
  viewport.append(hud);
  hover.classList.add("explore-map-tip");

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 3000);
  const home = new THREE.Vector3(...explore3D.home), homeTarget = new THREE.Vector3(...explore3D.target);
  camera.position.copy(home);
  const controls = new THREE.OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.enablePan = true;
  controls.screenSpacePanning = true;
  controls.panSpeed = 0.9;
  controls.minDistance = explore3D.minDistance;
  controls.maxDistance = explore3D.maxDistance;
  controls.maxPolarAngle = Math.PI * 0.49;
  controls.target.copy(homeTarget);

  scene.add(new THREE.AmbientLight(0xffffff, 0.82));
  const key = new THREE.DirectionalLight(0xffffff, 0.7);
  key.position.set(45, 120, 60);
  const fill = new THREE.DirectionalLight(0xffffff, 0.22);
  fill.position.set(-60, 50, -50);
  scene.add(key, fill);
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), new THREE.MeshBasicMaterial({ color: colors.sea }));
  sea.rotation.x = -Math.PI / 2;
  sea.position.y = -0.25;
  scene.add(sea);

  const factor = explore3D.span / geometry.width;
  const convert = (x, y) => [(x - geometry.width / 2) * factor, (geometry.height / 2 - y) * factor];
  const rings = new Map(), prisms = new Map();
  for (const region of [...geometry.states.values(), ...geometry.districts.values()]) rings.set(region.id, exploreRings(region.path, convert));
  const prism = (id) => prisms.get(id) || prisms.set(id, exploreUnitPrism(THREE, rings.get(id))).get(id);

  const landMaterial = new THREE.MeshStandardMaterial({ color: colors.land, roughness: 0.95, metalness: 0 });
  for (const { id } of geometry.states.values()) {
    const land = new THREE.Mesh(prism(id), landMaterial);
    land.scale.y = 0.55;
    scene.add(land);
  }
  const stateBorders = exploreBorders(THREE, [...geometry.states.keys()].map((id) => rings.get(id)), 0.6, 0.9);
  const districtBorders = exploreBorders(THREE, [...geometry.districts.keys()].map((id) => rings.get(id)), 0.62, 0.5);
  districtBorders.visible = false;
  scene.add(stateBorders, districtBorders);

  const columns = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.05 }));
  const pickMaterial = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
  const pickGroup = new THREE.Group(), labelGroup = new THREE.Group();
  scene.add(columns, pickGroup, labelGroup);
  const pickMeshes = new Map(), sprites = new Map();
  const font = getComputedStyle(viewport).fontFamily || "sans-serif";
  let models = [], tops = new Map(), tween = null, lastLabels = null, lastSelected = "all";

  function refresh() {
    models = layer.models();
    const all = exploreStacked(layer.filters.niche, layer.filters.metric);
    const parts = [];
    tops = new Map();
    pickGroup.clear();
    for (const model of models) {
      const { region, segments, strength, color } = model;
      const geometry = prism(region.id);
      let y = explore3D.baseY;
      if (all) {
        // A lone isolated region has nothing to compare against, so give it a modest fixed height.
        const total = models.length === 1 ? explore3D.loneHeight : (layer.detail ? explore3D.maxDistrictHeight : explore3D.maxHeight) * strength;
        for (const segment of [...segments].sort((a, b) => Math.abs(a.value) - Math.abs(b.value))) {
          const height = Math.max(total * Math.abs(segment.value) / (model.value || 1), 0.0001);
          parts.push({ geometry, y, height, color: segment.color });
          y += height;
        }
        y = Math.max(y, explore3D.baseY + 0.4);
      } else {
        parts.push({ geometry, y, height: explore3D.fixedHeight, color });
        y += explore3D.fixedHeight;
      }
      tops.set(region.id, y);
      if (!pickMeshes.has(region.id)) {
        const mesh = new THREE.Mesh(geometry, pickMaterial);
        mesh.position.y = explore3D.baseY;
        mesh.userData.region = region;
        pickMeshes.set(region.id, mesh);
      }
      const pick = pickMeshes.get(region.id);
      pick.scale.y = Math.max(y - explore3D.baseY, 2.5);
      pickGroup.add(pick);
    }
    columns.geometry.dispose();
    columns.geometry = parts.length ? exploreMergePrisms(THREE, parts) : new THREE.BufferGeometry();
    districtBorders.visible = layer.detail;
    hover.classList.add("hidden");
    renderHud();
    updateLabels();
  }

  function updateLabels() {
    labelGroup.clear();
    const target = controls.target;
    const distance = camera.position.distanceTo(target);
    // Selected region first, then nearest the view centre; overlapping ones are hidden in sizeLabels().
    let ranked = models.map((model) => {
      const [x, y] = convert(model.region.cx, model.region.cy);
      return { model, d2: (x - target.x) ** 2 + (-y - target.z) ** 2 };
    }).sort((a, b) => Number(b.model.active) - Number(a.model.active) || a.d2 - b.d2);
    if (layer.detail) {
      const radius = Math.max(12, Math.min(46, distance * 0.55));
      ranked = ranked.filter(({ model, d2 }) => model.active || d2 <= radius * radius).slice(0, 24);
    }
    const chosen = ranked.map(({ model }) => model);
    const lift = layer.detail ? 0.9 : 1.5;
    for (const { region } of chosen) {
      if (!sprites.has(region.id)) sprites.set(region.id, exploreLabelSprite(THREE, region.name, font));
      const sprite = sprites.get(region.id);
      const [x, y] = convert(region.cx, region.cy);
      sprite.userData.base = new THREE.Vector3(x, tops.get(region.id) + lift, -y);
      sprite.position.copy(sprite.userData.base);
      labelGroup.add(sprite);
    }
    lastLabels = { distance, target: target.clone() };
  }

  // Labels are sized in screen pixels: as large as possible (up to the max) while none overlap, shrinking
  // to a readable minimum. A label that would collide is nudged up/down to a free slot; only if no slot
  // is free at the minimum size is it hidden. Earlier children have priority (selected, then central).
  const labelSizes = () => layer.detail ? { max: 13, min: 8.5 } : { max: 14, min: 8.5 };
  const labelUp = new THREE.Vector3();
  function sizeLabels() {
    const width = viewport.clientWidth, height = viewport.clientHeight;
    if (!height) return;
    const perPixel = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / height;
    const points = labelGroup.children.map((sprite) => {
      const point = sprite.userData.base.clone().project(camera);
      return { sprite, x: (point.x + 1) * width / 2, y: (1 - point.y) * height / 2, front: point.z < 1, distance: sprite.userData.base.distanceTo(camera.position) };
    });
    const hits = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    const place = (font) => {
      const placed = [], shifts = [];
      let ok = true;
      for (const { sprite, x, y, front } of points) {
        if (!front) { shifts.push(null); continue; }
        const halfW = font * 1.6 * sprite.userData.aspect / 2 + 2, halfH = font * 0.8 + 2.5;
        let found = null;
        for (const step of [0, -1, 1, -2, 2, -3, 3]) {
          const dy = step * (halfH * 2 + 1);
          const box = { left: x - halfW, right: x + halfW, top: y + dy - halfH, bottom: y + dy + halfH };
          if (!placed.some((other) => hits(box, other))) { found = { box, dy }; break; }
        }
        if (found) placed.push(found.box); else ok = false;
        shifts.push(found && found.dy);
      }
      return { ok, shifts };
    };
    const { max, min } = labelSizes();
    let font = max, result = place(font);
    while (!result.ok && font > min) {
      font = Math.max(min, font - 0.5);
      result = place(font);
    }
    labelUp.set(0, 1, 0).applyQuaternion(camera.quaternion);
    points.forEach(({ sprite, distance }, index) => {
      const dy = result.shifts[index];
      sprite.visible = dy !== null;
      const worldPerPixel = distance * perPixel;
      sprite.position.copy(sprite.userData.base).addScaledVector(labelUp, -(dy || 0) * worldPerPixel);
      sprite.scale.set(worldPerPixel * font * 1.6 * sprite.userData.aspect, worldPerPixel * font * 1.6, 1);
    });
  }

  function renderHud() {
    const { selected, metric, niche } = layer.filters;
    const measure = exploreConfig.labels[metric];
    const encoding = !exploreStacked(niche, metric) ? "color = value" : metric === "gap" ? "height = total gap · color = niche" : "height = total · color = niche";
    hud.innerHTML = `<b>${measure}</b> · ${escapeHTML(niche < 0 ? "all niches" : exploreConfig.niches[niche])}<br><span>${encoding}${selected === "all" ? "" : " · isolated"}</span>`;
  }

  function flyTo(position, target) {
    if (reduceMotion) {
      controls.target.copy(target);
      camera.position.copy(position);
      tween = null;
      return;
    }
    tween = { start: performance.now(), duration: 650, fromTarget: controls.target.clone(), toTarget: target, fromCamera: camera.position.clone(), toCamera: position };
  }

  function flyToRegion(region) {
    const [x, y] = convert(region.cx, region.cy);
    const target = new THREE.Vector3(x, 2, -y);
    const direction = camera.position.clone().sub(controls.target).normalize();
    flyTo(target.clone().add(direction.multiplyScalar(geometry.districts.has(region.id) ? 28 : 44)), target);
  }

  let framed = false;
  function resize() {
    const width = viewport.clientWidth, height = viewport.clientHeight;
    if (!width || !height) return;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    // Keep the demo's viewing angle, but pull in so the country fills this (shorter) viewport.
    const atHome = !tween && camera.position.distanceTo(home) < 0.5 && controls.target.distanceTo(homeTarget) < 0.5;
    const fit = explore3D.span / 0.8 / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect);
    home.copy(homeTarget).add(new THREE.Vector3(...explore3D.home).sub(homeTarget).setLength(Math.max(explore3D.switchOut + 16, Math.min(fit, 172))));
    // First frame, or the view hasn't been moved (e.g. entering full screen): re-frame to the new size.
    if (!framed || atHome) {
      framed = true;
      camera.position.copy(home);
    }
  }

  let stopped = false;
  function frame() {
    if (stopped) return;
    requestAnimationFrame(frame);
    if (!viewport.offsetWidth) return; // hidden view (offsetParent is null in full screen, so not used)
    if (tween) {
      let progress = Math.min(1, (performance.now() - tween.start) / tween.duration);
      progress = progress < 0.5 ? 2 * progress * progress : 1 - (-2 * progress + 2) ** 2 / 2;
      controls.target.lerpVectors(tween.fromTarget, tween.toTarget, progress);
      camera.position.lerpVectors(tween.fromCamera, tween.toCamera, progress);
      if (progress >= 1) tween = null;
    }
    controls.update();
    const distance = camera.position.distanceTo(controls.target);
    if (layer.setDetail(layer.detail ? distance <= explore3D.switchOut : distance < explore3D.switchIn)) refresh();
    else if (!lastLabels || Math.abs(distance - lastLabels.distance) > 1.5 || controls.target.distanceTo(lastLabels.target) > 1.5) updateLabels();
    sizeLabels();
    renderer.render(scene, camera);
  }

  const ray = new THREE.Raycaster(), cursor = new THREE.Vector2();
  bindExplorePicking(canvas, hover, (event) => {
    const box = canvas.getBoundingClientRect();
    cursor.set((event.clientX - box.left) / box.width * 2 - 1, 1 - (event.clientY - box.top) / box.height * 2);
    ray.setFromCamera(cursor, camera);
    return ray.intersectObjects(pickGroup.children, false)[0]?.object.userData.region;
  }, onSelect, (region) => describeExploreRegion(region, rows, layer.filters));
  const observer = new ResizeObserver(resize);
  observer.observe(viewport);
  resize();
  requestAnimationFrame(frame);

  return {
    kind: "3d",
    update(selected, metric, niche) {
      layer.setFilters(selected, metric, niche);
      refresh();
      resize();
      if (selected !== lastSelected && layer.focus) flyToRegion(layer.focus);
      lastSelected = selected;
    },
    zoom(direction) {
      const target = controls.target.clone();
      if (direction > 0 && !layer.detail && layer.focus) {
        const [x, y] = convert(layer.focus.cx, layer.focus.cy);
        target.set(x, 2, -y);
      }
      const offset = camera.position.clone().sub(controls.target);
      const distance = Math.max(explore3D.minDistance, Math.min(explore3D.maxDistance, offset.length() / exploreZoomStep ** direction));
      flyTo(target.clone().add(offset.setLength(distance)), target);
    },
    reset() {
      flyTo(home.clone(), homeTarget.clone());
    },
    destroy() {
      stopped = true;
      observer.disconnect();
      controls.dispose();
      for (const sprite of sprites.values()) {
        sprite.material.map.dispose();
        sprite.material.dispose();
      }
      for (const geometry of prisms.values()) geometry.dispose();
      columns.geometry.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    }
  };
}

function createFlatExploreMap(viewport, hover, geometry, layer, onSelect) {
  const namespace = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(namespace, "svg");
  svg.setAttribute("aria-hidden", "true");
  viewport.prepend(svg);
  const labels = createExploreLabels(viewport, onSelect, true);
  const paths = new Map();
  let models = [], regions = new Map();
  let zoom = 1, centerX = geometry.width / 2, centerY = geometry.height / 2;
  let width, height, unit;

  function refresh() {
    models = layer.models();
    regions = new Map();
    const children = [];
    for (const { region, active, color } of models) {
      regions.set(region.id, region);
      if (!paths.has(region.id)) {
        const path = document.createElementNS(namespace, "path");
        path.setAttribute("d", region.path);
        path.setAttribute("fill-rule", "evenodd");
        path.dataset.region = region.id;
        paths.set(region.id, path);
      }
      const path = paths.get(region.id);
      path.setAttribute("fill", exploreHex(color));
      path.dataset.selected = String(active);
      children.push(path);
    }
    svg.replaceChildren(...children);
    hover.classList.add("hidden");
  }

  function draw() {
    width = viewport.clientWidth;
    height = viewport.clientHeight;
    if (!width || !height) return;
    if (layer.setZoom(zoom)) refresh();
    unit = Math.max(geometry.width / width, geometry.height / height) / zoom;
    const x = centerX - width * unit / 2, y = centerY - height * unit / 2;
    svg.setAttribute("viewBox", `${x} ${y} ${width * unit} ${height * unit}`);
    labels(models, ({ region }) => [(region.cx - x) / unit, (region.cy - y) / unit], width, height, zoom, layer.detail);
  }

  bindExplorePicking(svg, hover, (event) => regions.get(document.elementFromPoint(event.clientX, event.clientY)?.dataset.region), onSelect);
  const pointers = new Map();
  const position = ({ clientX, clientY }) => ({ x: clientX, y: clientY });
  function gesture() {
    const [a, b] = pointers.values();
    return b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, span: Math.hypot(a.x - b.x, a.y - b.y) } : a;
  }
  function move(from, to, nextZoom) {
    const box = svg.getBoundingClientRect();
    const x = box.left + width / 2, y = box.top + height / 2;
    const nextUnit = unit * zoom / nextZoom;
    centerX += (from.x - x) * unit - (to.x - x) * nextUnit;
    centerY += (from.y - y) * unit - (to.y - y) * nextUnit;
    zoom = nextZoom;
    draw();
  }
  svg.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    pointers.set(event.pointerId, position(event));
    svg.setPointerCapture(event.pointerId);
  });
  svg.addEventListener("pointermove", (event) => {
    if (!pointers.has(event.pointerId)) return;
    const previous = gesture();
    pointers.set(event.pointerId, position(event));
    const next = gesture();
    const nextZoom = previous.span ? exploreZoom(zoom * next.span / previous.span) : zoom;
    move(previous, next, nextZoom);
  });
  for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) svg.addEventListener(name, (event) => pointers.delete(event.pointerId));
  svg.addEventListener("wheel", (event) => {
    event.preventDefault();
    const point = position(event);
    move(point, point, exploreZoom(zoom * 1.12 ** -Math.sign(event.deltaY)));
  }, { passive: false });
  const observer = new ResizeObserver(draw);
  observer.observe(viewport);

  return {
    kind: "2d",
    update(selected, metric, niche) {
      layer.setFilters(selected, metric, niche);
      refresh();
      draw();
    },
    zoom(direction) {
      if (direction > 0 && !layer.detail && layer.focus) {
        centerX = layer.focus.cx;
        centerY = layer.focus.cy;
      }
      zoom = exploreZoom(zoom * exploreZoomStep ** direction);
      draw();
    },
    reset() {
      centerX = geometry.width / 2;
      centerY = geometry.height / 2;
      zoom = 1;
      draw();
    },
    destroy() {
      observer.disconnect();
    }
  };
}
