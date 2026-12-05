"use strict";

// Talks to the FastAPI backend (same origin, served by `uv run uvicorn app.main:app` from backend/).
// Boot order: this script loads the static app data into the global `DATA`, then injects app.js,
// which (like explore-map.js) reads `DATA` synchronously at load time.

const API = {
  base: "/api",

  async request(path, options = {}) {
    const response = await fetch(`${this.base}${path}`, options);
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const detail = Array.isArray(body.detail) ? body.detail.map((item) => item.msg).join("; ") : body.detail;
      throw new Error(detail || `Request failed (HTTP ${response.status})`);
    }
    return body;
  },	

  getStatic() {
    return this.request("/static");
  },

  // Live postings behind the Explore map. status: ready | refreshing | empty | disabled.
  getMarket() {
    return this.request("/market");
  },

  startAnalysis(formData) {
    return this.request("/analyze", { method: "POST", body: formData });
  },

  // Polls until the analysis finishes. onProgress receives every status payload (stage, stages, warnings).
  async pollAnalysis(id, onProgress, intervalMs = 1500) {
    for (;;) {
      const status = await this.request(`/analyze/${encodeURIComponent(id)}`);
      onProgress?.(status);
      if (status.status === "done") return status;
      if (status.status === "error") {
        const error = new Error(status.error || "The analysis failed.");
        error.warnings = status.warnings || [];
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  }
};

let DATA = null;

(async () => {
  try {
    DATA = await API.getStatic();
  } catch (error) {
    document.querySelector("main")?.insertAdjacentHTML(
      "afterbegin",
      `<div class="card backend-down" role="alert"><strong>The backend isn't reachable.</strong> Start it from <code>backend/</code> with <code>uv run uvicorn app.main:app --reload</code>, then open <a href="http://localhost:8000">localhost:8000</a>.</div>`
    );
    return;
  }
  const script = document.createElement("script");
  script.src = "app.js";
  document.body.append(script);
})();
