// Portfolio integration: the investments ticker list follows the no-login Sample / Your Portfolio picker
// (assets/portfolio-store.mjs, localStorage "tickertone_my_portfolio"); defaults to the sample mix.
import { parseStored as ttParsePortfolio, parseStoredState as ttParsePortfolioState, PORTFOLIO_KEY as TT_PORTFOLIO_KEY } from "./portfolio-store.mjs?v=20261219b";

// TickerTone "Listen to your investments" top-of-page toggle (local, staged — not deployed).
// Mirrors the pure logic in tickertone-regime-agent/investments-toggle.mjs.
// Toggles the audio-routing regime between Broad Market and Your Investments (anonymous local portfolio,
// 10 seeded Robinhood stocks). Does not touch the Simulated / Live Tape feed choice:
// ?mode=sim / ?mode=live are preserved; the investments mode then goes in ?audioMode=.
// Other scripts can read window.__tickertoneInvestments and listen for the
// "tickertone:investmentsmode" event ({ mode, userId, routeQuery, routeOptions }).

const BROAD_MARKET = "broad_market";
const FAVORITES = "favorites";
const USER_ID = "local";
let TICKERS = ttParsePortfolio(null);
let PF_CUSTOM = false;
function loadPortfolioState() {
  let raw = null;
  try { raw = localStorage.getItem(TT_PORTFOLIO_KEY); } catch {}
  const st = ttParsePortfolioState(raw);
  TICKERS = st.tickers;
  PF_CUSTOM = st.isCustomized;
}
loadPortfolioState();
const STORAGE_KEY = "tickertone_investments_mode";
const FEED_MODES = new Set(["sim", "live"]);

// Old tabs/bookmarks may carry a personal userId from earlier builds. Rewrite any non-local
// userId to the anonymous local id right away so no personal name stays in the address bar.
function scrubLegacyUserId() {
  try {
    const url = new URL(window.location.href);
    const p = url.searchParams;
    if (p.has("userId") && p.get("userId") !== USER_ID) {
      p.set("userId", USER_ID);
      window.history.replaceState(window.history.state, "", url.pathname + (p.toString() ? "?" + p.toString() : "") + url.hash);
    }
  } catch {}
}
if (typeof window !== "undefined") scrubLegacyUserId();

function resolveInitialMode() {
  const p = new URLSearchParams(window.location.search);
  const audioMode = p.get("audioMode");
  if (audioMode === FAVORITES || audioMode === BROAD_MARKET) return audioMode;
  const mode = p.get("mode");
  if (mode === FAVORITES || mode === BROAD_MARKET) return mode;
  if (p.get("userId") === USER_ID) return FAVORITES;
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === FAVORITES || saved === BROAD_MARKET) return saved;
  } catch {}
  return BROAD_MARKET;
}

function applyModeToUrl(mode) {
  const url = new URL(window.location.href);
  const p = url.searchParams;
  const currentMode = p.get("mode");
  if (currentMode !== null && FEED_MODES.has(currentMode)) {
    p.set("audioMode", mode);
  } else {
    p.set("mode", mode);
    p.delete("audioMode");
  }
  if (mode === FAVORITES) p.set("userId", USER_ID);
  else if (p.get("userId") === USER_ID) p.delete("userId");
  try { window.history.replaceState(window.history.state, "", url.pathname + (p.toString() ? "?" + p.toString() : "") + url.hash); } catch {}
}

function routeQueryForMode(mode) {
  return mode === FAVORITES ? "mode=favorites&userId=" + USER_ID : "mode=broad_market";
}

function injectStyles() {
  if (document.getElementById("tt-invest-css")) return;
  const style = document.createElement("style");
  style.id = "tt-invest-css";
  style.textContent = `
    .tt-invest-row { grid-column: 1 / -1; display: flex; flex-direction: column; gap: 8px; align-items: stretch; margin-top: 2px; }
    .tt-invest-btn { display: flex; align-items: center; justify-content: center; gap: 10px; width: 100%; min-height: 52px; padding: 12px 18px; border-radius: 999px; border: 1px solid rgba(224,184,136,0.55); background: rgba(224,184,136,0.08); color: #f0d3ae; font: inherit; font-weight: 600; font-size: 16px; letter-spacing: 0.01em; cursor: pointer; touch-action: manipulation; transition: background .18s, box-shadow .18s, color .18s; }
    .tt-invest-btn:hover { background: rgba(224,184,136,0.16); }
    .tt-invest-btn:focus-visible { outline: 2px solid #e0b888; outline-offset: 2px; }
    .tt-invest-btn[aria-pressed="true"] { background: linear-gradient(180deg,#e8c496,#c4925c); color: #1a120c; border-color: transparent; box-shadow: 0 0 0 4px #d4a5743d, 0 6px 22px #c4925c40; }
    .tt-invest-dot { width: 10px; height: 10px; border-radius: 50%; background: #6b7280; flex: none; }
    .tt-invest-btn[aria-pressed="true"] .tt-invest-dot { background: #1a120c; box-shadow: 0 0 0 3px #1a120c33; }
    .tt-invest-state { font-size: 11px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; padding: 3px 8px; border-radius: 999px; border: 1px solid currentColor; opacity: .85; }
    .tt-invest-pill { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; justify-content: center; font-size: 12px; color: #cfd6de; }
    .tt-invest-pill .tt-mode { padding: 4px 10px; border-radius: 999px; background: rgba(255,255,255,0.07); border: 1px solid rgba(255,255,255,0.12); letter-spacing: .03em; }
    .tt-invest-pill.on .tt-mode { background: rgba(224,195,106,0.16); color: #f0d78a; border-color: rgba(224,195,106,0.45); }
    .tt-invest-pill .tt-tick { padding: 3px 8px; border-radius: 999px; background: rgba(224,184,136,0.10); border: 1px solid rgba(224,184,136,0.30); color: #f0d3ae; font-weight: 500; font-size: 11px; }
    @media (min-width: 760px) { .tt-invest-btn { font-size: 17px; } }
  `;
  document.head.appendChild(style);
}

export function mountInvestmentsToggle() {
  const topbar = document.querySelector(".topbar");
  if (!topbar || document.getElementById("investmentsBtn")) return null;
  injectStyles();

  let mode = resolveInitialMode();

  const row = document.createElement("div");
  row.className = "tt-invest-row";
  row.innerHTML = `
    <button type="button" class="tt-invest-btn" id="investmentsBtn" aria-pressed="false" aria-describedby="investmentsPill">
      <span class="tt-invest-dot" aria-hidden="true"></span>
      <span>Listen to your investments</span>
      <span class="tt-invest-state" id="investmentsState">Off</span>
    </button>
    <div class="tt-invest-pill" id="investmentsPill" role="status" aria-live="polite"></div>
  `;
  const transport = topbar.querySelector(".transport");
  if (transport) transport.appendChild(row); else topbar.appendChild(row);

  const btn = row.querySelector("#investmentsBtn");
  const stateTag = row.querySelector("#investmentsState");
  const pill = row.querySelector("#investmentsPill");

  function render(announce) {
    const on = mode === FAVORITES;
    btn.setAttribute("aria-pressed", on ? "true" : "false");
    btn.classList.toggle("active", on);
    stateTag.textContent = on ? "On" : "Off";
    pill.classList.toggle("on", on);
    pill.replaceChildren();
    const m = document.createElement("span");
    m.className = "tt-mode";
    const pfName = PF_CUSTOM ? "My Portfolio" : "My Sample Portfolio";
    const pfCount = TICKERS.length === 0 ? "empty" : TICKERS.length + (TICKERS.length === 1 ? " ticker" : " tickers");
    m.textContent = on ? "Mode: " + pfName + " (" + pfCount + ")" : "Mode: Broad Market";
    pill.appendChild(m);
    if (on) {
      for (const t of TICKERS) {
        const s = document.createElement("span");
        s.className = "tt-tick";
        s.textContent = t;
        pill.appendChild(s);
      }
    }
    const detail = {
      mode,
      userId: on ? USER_ID : null,
      tickers: on ? [...TICKERS] : [],
      routeQuery: routeQueryForMode(mode),
      routeOptions: on ? { userId: USER_ID } : {},
    };
    window.__tickertoneInvestments = detail;
    if (announce) window.dispatchEvent(new CustomEvent("tickertone:investmentsmode", { detail }));
  }

  function setMode(next, { persist = true } = {}) {
    mode = next === FAVORITES ? FAVORITES : BROAD_MARKET;
    if (persist) { try { localStorage.setItem(STORAGE_KEY, mode); } catch {} }
    applyModeToUrl(mode);
    render(true);
  }

  btn.addEventListener("click", () => setMode(mode === FAVORITES ? BROAD_MARKET : FAVORITES));
  window.addEventListener("tickertone:portfoliochange", (ev) => {
    const t = ev.detail && Array.isArray(ev.detail.tickers) ? ev.detail.tickers : [];
    // An intentionally cleared portfolio stays empty (no silent re-seed).
    TICKERS = [...t];
    if (ev.detail && typeof ev.detail.isCustomized === "boolean") PF_CUSTOM = ev.detail.isCustomized;
    render(false);
  });

  // Reflect a URL-selected mode into the address bar without overriding saved preference on load.
  if (mode === FAVORITES) applyModeToUrl(mode);
  render(false);
  return { setMode, get mode() { return mode; } };
}

function whenReady() {
  // The app renders .topbar from its module bundle; wait for it.
  let tries = 0;
  const tick = () => {
    if (mountInvestmentsToggle() || ++tries > 100) return;
    setTimeout(tick, 50);
  };
  tick();
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", whenReady);
else whenReady();
