// TickerTone volume surge badges + directional audio cues.
// Reads per-ticker volumeSurge from the Render proxy (/snapshot for Alpaca IEX US symbols,
// /api/global + the live-bridge Yahoo quote map for global / portfolio symbols), paints a
// pulsing badge on portfolio chips, desk ticker tags and market tape boxes, and asks the
// genre player to sound a rising chime (up) or low drop (down) on each new surge.

import { collectSurges, activeSurges, SurgeCueGate, badgeText, badgeClass } from "./volume-surge-core.mjs?v=20261221b";
import { playSurgeCue, outputPeak } from "./genre-player.mjs?v=20261221b";

const DEFAULT_PROXY_URL = "https://tickertone-proxy.onrender.com";
const POLL_MS = 15000;

function proxyBase() {
  try {
    const q = new URLSearchParams(location.search).get("proxy");
    if (q && /^https?:\/\//i.test(q)) return q.replace(/\/+$/, "");
  } catch {}
  try {
    const s = localStorage.getItem("tickertone_proxy_url");
    if (s && /^https?:\/\//i.test(s)) return s.replace(/\/+$/, "");
  } catch {}
  return DEFAULT_PROXY_URL;
}

const CSS = `
.tt-surge-badge { display: inline-flex; align-items: center; gap: 3px; margin-left: 6px; padding: 1px 7px; border-radius: 999px; font: 700 11px/1.5 Outfit, system-ui, sans-serif; letter-spacing: .03em; white-space: nowrap; vertical-align: middle; animation: ttSurgePulse 1.6s ease-in-out infinite; }
.tt-surge-badge.up { color: #04140c; background: #34d399; box-shadow: 0 0 0 1px rgba(52,211,153,.7), 0 0 10px rgba(52,211,153,.75); }
.tt-surge-badge.down { color: #1a0505; background: #fb7185; box-shadow: 0 0 0 1px rgba(251,113,133,.7), 0 0 10px rgba(251,113,133,.75); }
.tt-surge-badge.flat { color: #1a1405; background: #fbbf24; box-shadow: 0 0 8px rgba(251,191,36,.7); }
.tt-surge-host.up { outline: 1px solid rgba(52,211,153,.55); outline-offset: 1px; }
.tt-surge-host.down { outline: 1px solid rgba(251,113,133,.55); outline-offset: 1px; }
@keyframes ttSurgePulse { 0%, 100% { transform: scale(1); filter: brightness(1); } 50% { transform: scale(1.06); filter: brightness(1.18); } }
@media (prefers-reduced-motion: reduce) { .tt-surge-badge { animation: none; } }
#ttSurgeStrip { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin: 6px 0 0; font: 500 12px Outfit, system-ui, sans-serif; color: #c9b391; }
#ttSurgeStrip[hidden] { display: none; }
#ttSurgeStrip .tt-surge-sym { font-weight: 700; color: #f0e6d6; }
`;

function injectCss() {
  if (document.getElementById("tt-surge-css")) return;
  const s = document.createElement("style");
  s.id = "tt-surge-css";
  s.textContent = CSS;
  document.head.appendChild(s);
}

const gate = new SurgeCueGate();
const cueResults = [];
function trackPeak(s, entry) {
  let peak = 0, n = 0;
  const iv = setInterval(() => {
    try { const p = outputPeak(); if (p != null) peak = Math.max(peak, p); } catch {}
    if (++n >= 24) {
      clearInterval(iv);
      entry.outputPeak = +peak.toFixed(4);
      publish();
    }
  }, 50);
}
let surges = new Map();
let snapshot = null;
let globalData = null;
let rendering = false;
let mockQuotes = null;

async function getJson(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 9000);
  try {
    const res = await fetch(url, { signal: ctrl.signal, cache: "no-store" });
    if (!res.ok) throw new Error("http " + res.status);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

function yahooMap() {
  if (mockQuotes) return mockQuotes;
  const y = window.__tickertoneYahooQuotes;
  return y && y.quotes ? { quotes: Object.values(y.quotes) } : null;
}

function recompute() {
  surges = collectSurges({ snapshot, global: globalData, quotes: yahooMap() });
  render();
  const fire = gate.evaluate(surges, Date.now());
  for (const s of fire) {
    let result = null;
    try { result = playSurgeCue(s.direction, { symbol: s.symbol, ratio: s.ratio }); } catch {}
    if (result && result.played) trackPeak(s, result);
    cueResults.push({ symbol: s.symbol, direction: s.direction, ratio: s.ratio, at: Date.now(), result });
    if (cueResults.length > 50) cueResults.shift();
  }
  publish();
  scheduleDeferred();
}

// A surge held back by the global spacing gap is retried shortly after, without waiting for the next poll.
let deferredTimer = null;
function scheduleDeferred() {
  if (deferredTimer) return;
  const pending = [...surges.entries()].some(([sym, s]) => s.active && gate.wasActive.get(sym) === false);
  if (!pending) return;
  deferredTimer = setTimeout(() => { deferredTimer = null; recompute(); }, GLOBAL_GAP_RETRY_MS);
}
const GLOBAL_GAP_RETRY_MS = 2800;

async function poll() {
  if (mockQuotes || mockActive) return;
  const base = proxyBase();
  const [snap, glob] = await Promise.allSettled([getJson(base + "/snapshot"), getJson(base + "/api/global?region=all")]);
  if (snap.status === "fulfilled") snapshot = snap.value;
  if (glob.status === "fulfilled") globalData = glob.value;
  recompute();
}
let mockActive = false;

// ---------------- badges ----------------
function setBadge(host, surge, symbol) {
  if (!host) return;
  let b = [...host.children].find((c) => c.classList && c.classList.contains("tt-surge-badge"));
  if (!surge || !surge.active) {
    if (b) b.remove();
    host.classList.remove("tt-surge-host", "up", "down");
    return;
  }
  if (!b) {
    b = document.createElement("span");
    b.setAttribute("role", "status");
    host.appendChild(b);
  }
  const cls = badgeClass(surge);
  if (b.className !== cls) b.className = cls;
  if (symbol) b.dataset.symbol = symbol;
  const txt = badgeText(surge);
  if (b.textContent !== txt) b.textContent = txt;
  b.title = (symbol ? symbol + " " : "") + "volume surge: " + surge.ratio.toFixed(1) + "x the 20-minute average";
  host.classList.add("tt-surge-host");
  host.classList.toggle("up", surge.direction === "up");
  host.classList.toggle("down", surge.direction === "down");
}

function symbolFromText(text) {
  const m = String(text || "").toUpperCase().match(/[A-Z0-9^][A-Z0-9^=.\-]{0,19}/);
  return m ? m[0] : null;
}

function renderStrip() {
  let strip = document.getElementById("ttSurgeStrip");
  const active = activeSurges(surges).sort((a, b) => b.ratio - a.ratio);
  if (!strip) {
    const anchor = document.getElementById("ttMarketStatus") || document.querySelector(".tt-hero");
    if (!anchor) return;
    strip = document.createElement("div");
    strip.id = "ttSurgeStrip";
    strip.setAttribute("aria-live", "polite");
    anchor.after(strip);
  }
  // Only touch the DOM when the content changes (the MutationObserver re-renders on DOM changes).
  const sig = active.slice(0, 8).map((s) => s.symbol + badgeText(s) + s.direction).join("|");
  if (strip.dataset.sig === sig) return;
  strip.dataset.sig = sig;
  strip.replaceChildren();
  if (!active.length) { strip.hidden = true; return; }
  strip.hidden = false;
  const lab = document.createElement("span");
  lab.textContent = "Volume surges:";
  strip.appendChild(lab);
  for (const s of active.slice(0, 8)) {
    const item = document.createElement("span");
    const sym = document.createElement("span");
    sym.className = "tt-surge-sym";
    sym.textContent = s.symbol;
    item.appendChild(sym);
    const b = document.createElement("span");
    b.className = badgeClass(s);
    b.textContent = badgeText(s);
    item.appendChild(b);
    strip.appendChild(item);
  }
}

function render() {
  if (rendering || typeof document === "undefined") return;
  rendering = true;
  try {
    injectCss();
    // Portfolio ticker chips: first text node is the symbol.
    document.querySelectorAll("#ttPfChips .tt-portfolio-chip").forEach((chip) => {
      const sym = symbolFromText(chip.firstChild && chip.firstChild.nodeType === 3 ? chip.firstChild.nodeValue : chip.textContent);
      setBadge(chip, sym ? surges.get(sym) : null, sym);
    });
    // Desk cards: investments slot ticker tag, or the desk's own strongest surge.
    const desks = snapshot && Array.isArray(snapshot.desks) ? snapshot.desks : [];
    document.querySelectorAll("#deskStrip .desk").forEach((desk, i) => {
      const tag = desk.querySelector(".tt-slot-ticker");
      let surge = null, sym = null, host = desk;
      if (tag && tag.textContent.includes("\u266a")) {
        sym = symbolFromText(tag.textContent.replace("\u266a", ""));
        surge = sym ? surges.get(sym) : null;
        host = tag;
      } else {
        const idEl = desk.querySelector("[data-desk]");
        const id = desk.dataset.desk || (idEl && idEl.dataset.desk);
        const d = (id && desks.find((x) => x.id === id)) || desks[i];
        if (d && d.volumeSurge && d.volumeSurge.active) { surge = { ...d.volumeSurge }; sym = d.volumeSurge.symbol; }
        host = desk.querySelector("header") || desk;
      }
      setBadge(host, surge && surge.active ? surge : null, sym);
    });
    // Market tape boxes (global markets card): the <small> starts with the symbol.
    document.querySelectorAll(".tt-gm-mkt").forEach((box) => {
      const sm = box.querySelector("small");
      const sym = symbolFromText((sm ? sm.textContent : box.textContent).split("\u00b7")[0]);
      setBadge(box, sym ? surges.get(sym) : null, sym);
    });
    renderStrip();
  } finally {
    rendering = false;
  }
}

function publish() {
  window.__tickertoneVolumeSurge = {
    surges: activeSurges(surges),
    tracked: surges.size,
    cues: cueResults.slice(),
    updatedAt: Date.now(),
  };
}

// Test / demo hook: inject surge payloads without the network (used by headless QA).
function applyMock(payload) {
  mockActive = !!payload;
  snapshot = payload && payload.snapshot ? payload.snapshot : null;
  globalData = payload && payload.global ? payload.global : null;
  mockQuotes = payload && payload.quotes ? payload.quotes : null;
  recompute();
}

function start() {
  injectCss();
  window.__tickertoneSurge = { applyMock, refresh: poll, render, gate };
  window.addEventListener("tickertone:yahooquotes", () => { if (!mockActive) recompute(); });
  const mo = new MutationObserver(() => { if (!rendering) render(); });
  mo.observe(document.body, { childList: true, subtree: true });
  poll().catch(() => {});
  setInterval(() => poll().catch(() => {}), POLL_MS);
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
}
