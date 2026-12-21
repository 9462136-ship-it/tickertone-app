// TickerTone one-tap "Listen Live" hero button + Market Switcher pills (staged with the lively refresh).
// Pills: US · Europe · Asia · Crypto · Commodities · FX · My Sample Portfolio.
// Switching fetches live data from the Render proxy (/api/global?region=… or /api/quotes for the
// portfolio), publishes window.__tickertoneMarketSwitch and fires "tickertone:marketswitch";
// live-bridge re-applies the live snapshot so the tape, regime and harmony follow without stopping audio.

import {
  MARKETS, normalizeMarket, marketById, loadMarket, saveMarket, summarizeMarket, buildOverride, endpointFor,
} from "./market-switcher-core.mjs?v=20261221c";
import { marketRegime, marketStats } from "./genre-styles.mjs?v=20261221c";
import { DEFAULT_PROXY_URL, fetchJson } from "./yahoo-live.mjs?v=20261219b";

const POLL_MS = 15000;
let market = "us";
let summary = null;
let timer = null;
let lastError = null;
let fetchSeq = 0;
const summaryCache = {}; // last good live read per market, so a switch is musically instant

function proxyBase() {
  try {
    const q = new URLSearchParams(location.search).get("proxy");
    if (q && /^https:\/\//.test(q)) return q;
    return localStorage.getItem("tickertone_proxy_url") || DEFAULT_PROXY_URL;
  } catch { return DEFAULT_PROXY_URL; }
}

function portfolioState() {
  const p = window.__tickertonePortfolio;
  return { symbols: p && Array.isArray(p.tickers) ? p.tickers : [], customized: !!(p && p.isCustomized) };
}

function investmentsButton() { return document.getElementById("investmentsBtn"); }
function investmentsOn() { return !!(window.__tickertoneInvestments && window.__tickertoneInvestments.mode === "favorites"); }

function publish() {
  const ps = portfolioState();
  const ov = buildOverride(market, summary, { portfolioSymbols: ps.symbols, portfolioCustomized: ps.customized });
  // Each market plays its OWN live regime from its own move; never inherit another session's overnight/sideways.
  if (summary && (Number.isFinite(summary.changePct) || summary.apiRegime)) {
    ov.regime = marketRegime(Number.isFinite(summary.changePct) ? summary.changePct : null, summary.apiRegime);
  }
  ov.pending = !summary;
  if (summary) {
    const st = marketStats(summary.symbols || []);
    ov.dispersion = st.dispersion;
    ov.open = st.open;
  }
  ov.updatedAt = Date.now();
  ov.error = lastError;
  ov.quotes = summary ? summary.symbols : [];
  window.__tickertoneMarketSwitch = ov;
  window.dispatchEvent(new CustomEvent("tickertone:marketswitch", { detail: ov }));
  renderStatus();
}

async function fetchMarket() {
  const seq = ++fetchSeq;
  const ps = portfolioState();
  const url = endpointFor(market, proxyBase(), ps.symbols);
  try {
    const data = await fetchJson(url, { timeoutMs: 9000 });
    if (seq !== fetchSeq) return;
    summary = summarizeMarket(data);
    summaryCache[market] = summary;
    lastError = null;
  } catch (e) {
    if (seq !== fetchSeq) return;
    lastError = String((e && e.message) || e);
  }
  publish();
}

function syncInvestmentsToggle() {
  const want = market === "portfolio";
  if (investmentsOn() !== want) { const b = investmentsButton(); if (b) b.click(); }
}

function syncGlobalMarkets() {
  const g = marketById(market).global;
  if (!g) return;
  const btn = document.querySelector('#ttGlobalMarkets button[data-region="' + g + '"]');
  if (btn && !btn.classList.contains("on")) btn.click();
}

function setMarket(id, { persist = true, sync = true } = {}) {
  market = normalizeMarket(id);
  if (persist) { let s = null; try { s = localStorage; } catch {} saveMarket(s, market); }
  summary = summaryCache[market] || null; // instant: reuse this market's last live read while the fresh one loads
  if (sync) { syncInvestmentsToggle(); syncGlobalMarkets(); }
  renderPills();
  publish();
  fetchMarket();
}

function feedIsLive() {
  const b = document.querySelector('#feedSeg button[data-feed="live"]');
  return !!(b && b.classList.contains("on"));
}
function isPlaying() {
  try { const rt = window.__tickertone; return !!(rt && typeof rt.playing === "function" && rt.playing()); } catch { return false; }
}

function listenLive() {
  if (!feedIsLive()) { const b = document.querySelector('#feedSeg button[data-feed="live"]'); if (b) b.click(); }
  const play = document.getElementById("playBtn");
  if (play && !isPlaying()) play.click();
  fetchMarket();
  renderListen();
}

const CSS = `
.tt-hero { grid-column: 1 / -1; display: grid; gap: 8px; width: 100%; box-sizing: border-box; margin-top: 4px; }
.tt-listen-live { position: relative; display: flex; align-items: center; justify-content: center; gap: 10px; width: 100%; min-height: 58px; padding: 12px 18px; border-radius: 18px; border: 1px solid rgba(255,255,255,0.25); cursor: pointer; font: inherit; font-weight: 700; font-size: 19px; letter-spacing: .01em; color: #06110b; background: linear-gradient(135deg, #5dffb0 0%, #ffe27a 55%, #ff9f5a 100%); box-shadow: 0 10px 30px rgba(93,255,176,0.28), 0 0 0 1px rgba(255,255,255,0.18) inset; touch-action: manipulation; -webkit-tap-highlight-color: transparent; transition: transform .18s cubic-bezier(.34,1.56,.64,1), box-shadow .2s; overflow: hidden; }
.tt-listen-live::after { content: ""; position: absolute; inset: 0; background: linear-gradient(110deg, transparent 30%, rgba(255,255,255,0.45) 50%, transparent 70%); transform: translateX(-120%); animation: ttShine 3.6s ease-in-out infinite; pointer-events: none; }
@keyframes ttShine { 0%, 60% { transform: translateX(-120%); } 100% { transform: translateX(120%); } }
.tt-listen-live:active { transform: scale(0.96); }
.tt-listen-live:focus-visible { outline: 3px solid #fff; outline-offset: 2px; }
.tt-listen-live.is-live { background: linear-gradient(135deg, #34e39a, #7cf7c4); box-shadow: 0 0 0 3px rgba(93,255,176,0.35), 0 10px 30px rgba(52,227,154,0.35); }
.tt-listen-dot { width: 12px; height: 12px; border-radius: 50%; background: #06110b; flex: none; }
.tt-listen-live.is-live .tt-listen-dot { animation: ttPulse 1.2s ease-in-out infinite; }
@keyframes ttPulse { 0%, 100% { transform: scale(1); opacity: 1; } 50% { transform: scale(1.5); opacity: .6; } }
.tt-markets { display: flex; gap: 8px; overflow-x: auto; padding: 4px 2px 6px; scrollbar-width: none; -webkit-overflow-scrolling: touch; max-width: 100%; }
.tt-markets::-webkit-scrollbar { display: none; }
.tt-market-pill { flex: 0 0 auto; min-height: 44px; padding: 8px 16px; border-radius: 999px; border: 1px solid rgba(255,255,255,0.18); background: rgba(255,255,255,0.06); color: #f3eefe; font: inherit; font-weight: 600; font-size: 14.5px; cursor: pointer; touch-action: manipulation; -webkit-tap-highlight-color: transparent; transition: transform .18s cubic-bezier(.34,1.56,.64,1), background .2s, box-shadow .2s; white-space: nowrap; }
.tt-market-pill:active { transform: scale(0.92); }
.tt-market-pill.on { color: #120a1f; background: linear-gradient(135deg, #ffd76a, #ff7ad9); border-color: transparent; box-shadow: 0 6px 18px rgba(255,122,217,0.35); transform: scale(1.04); }
.tt-market-pill:focus-visible { outline: 2px solid #ffe27a; outline-offset: 2px; }
.tt-market-status { margin: 0; font-size: 12.5px; color: #e6defa; min-height: 1.2em; overflow-wrap: anywhere; }
.tt-market-status b { color: #ffe27a; font-weight: 600; }
@media (prefers-reduced-motion: reduce) { .tt-listen-live::after, .tt-listen-live.is-live .tt-listen-dot { animation: none; } }
`;

function injectStyles() {
  if (document.getElementById("tt-market-css")) return;
  const s = document.createElement("style");
  s.id = "tt-market-css";
  s.textContent = CSS;
  document.head.appendChild(s);
}

function mount() {
  const topbar = document.querySelector(".topbar");
  if (!topbar || document.getElementById("ttMarketHero")) return false;
  if (!document.getElementById("feedSeg") || !document.getElementById("investmentsBtn")) return false;
  injectStyles();
  let s = null; try { s = localStorage; } catch {}
  market = loadMarket(s);
  const hero = document.createElement("div");
  hero.className = "tt-hero";
  hero.id = "ttMarketHero";
  hero.innerHTML = `
    <button type="button" class="tt-listen-live" id="ttListenLive" aria-label="Listen Live: start live market music">
      <span class="tt-listen-dot" aria-hidden="true"></span><span class="tt-listen-label">▶ Listen Live</span>
    </button>
    <div class="tt-markets" id="ttMarkets" role="tablist" aria-label="Switch market">
      ${MARKETS.map((m) => `<button type="button" class="tt-market-pill" role="tab" data-market="${m.id}" aria-selected="false">${m.label}</button>`).join("")}
    </div>
    <p class="tt-market-status" id="ttMarketStatus" aria-live="polite"></p>`;
  const genre = document.getElementById("ttGenre");
  if (genre) topbar.insertBefore(hero, genre); else topbar.appendChild(hero);
  hero.querySelector("#ttListenLive").addEventListener("click", listenLive);
  const pillRow = hero.querySelector("#ttMarkets");
  const markEnd = () => pillRow.classList.toggle("tt-at-end", pillRow.scrollLeft + pillRow.clientWidth >= pillRow.scrollWidth - 2);
  pillRow.addEventListener("scroll", markEnd, { passive: true });
  window.addEventListener("resize", markEnd);
  setTimeout(markEnd, 0);
  hero.querySelector("#ttMarkets").addEventListener("click", (ev) => {
    const b = ev.target.closest("button[data-market]");
    if (b) setMarket(b.dataset.market);
  });
  // Keep pills in sync if the visitor uses the older controls.
  document.addEventListener("click", (ev) => {
    const inv = ev.target.closest && ev.target.closest("#investmentsBtn");
    if (inv) setTimeout(() => {
      if (investmentsOn() && market !== "portfolio") setMarket("portfolio", { sync: false });
      else if (!investmentsOn() && market === "portfolio") setMarket("us", { sync: false });
    }, 0);
    const rb = ev.target.closest && ev.target.closest("#ttGlobalMarkets button[data-region]");
    if (rb && ["us", "europe", "asia"].includes(rb.dataset.region) && market !== "portfolio" && rb.dataset.region !== market) {
      setTimeout(() => setMarket(rb.dataset.region, { sync: false }), 0);
    }
  });
  window.addEventListener("tickertone:portfoliochange", () => {
    const pill = document.querySelector('#ttMarkets button[data-market="portfolio"]');
    if (pill) pill.textContent = portfolioState().customized ? "My Portfolio" : "My Sample Portfolio";
    if (market === "portfolio") fetchMarket();
  });
  setMarket(market, { persist: false });
  timer = setInterval(fetchMarket, POLL_MS);
  setInterval(renderListen, 500);
  return true;
}

function renderPills() {
  document.querySelectorAll("#ttMarkets button[data-market]").forEach((b) => {
    const on = b.dataset.market === market;
    b.classList.toggle("on", on);
    b.setAttribute("aria-selected", on ? "true" : "false");
  });
}

function renderStatus() {
  const el = document.getElementById("ttMarketStatus");
  if (!el) return;
  const ov = window.__tickertoneMarketSwitch || {};
  el.replaceChildren("Listening to ");
  const b = document.createElement("b");
  b.textContent = ov.label || marketById(market).label;
  el.appendChild(b);
  if (summary && Number.isFinite(summary.changePct)) {
    const c = summary.changePct;
    el.append(" · live " + (c > 0 ? "+" : "") + c.toFixed(2) + "% · " + ({ bullish: "Bullish", falling: "Falling", sideways: "Sideways", overnight: "Overnight" }[ov.regime] || ""));
  } else if (lastError) {
    el.append(" · live data reconnecting…");
  } else {
    el.append(" · loading live data…");
  }
}

function renderListen() {
  const btn = document.getElementById("ttListenLive");
  if (!btn) return;
  const live = feedIsLive() && isPlaying();
  btn.classList.toggle("is-live", live);
  const lab = btn.querySelector(".tt-listen-label");
  const txt = live ? "Listening Live" : "▶ Listen Live";
  if (lab && lab.textContent !== txt) lab.textContent = txt;
  btn.setAttribute("aria-pressed", live ? "true" : "false");
}

function whenReady() {
  let tries = 0;
  const tick = () => { if (mount() || ++tries > 300) return; setTimeout(tick, 50); };
  tick();
}
if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", whenReady);
  else whenReady();
}
