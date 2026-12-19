// TickerTone "My Portfolio" custom ticker picker (local, staged — not deployed). No login required.
// Sits with the "Listen to your investments" panel, persists up to 10 symbols in localStorage,
// and maps them onto the 10 mixer desk slots while "Listen to your investments" is ON.
import {
  PORTFOLIO_KEY, MAX_TICKERS, DEFAULT_PORTFOLIO, parseStored, addTicker, removeTicker, mapToSlots, PRESETS, assetClass, symbolName,
} from "./portfolio-store.mjs";

let portfolio = [...DEFAULT_PORTFOLIO];

function load() {
  try { return parseStored(localStorage.getItem(PORTFOLIO_KEY)); } catch { return [...DEFAULT_PORTFOLIO]; }
}
function save() { try { localStorage.setItem(PORTFOLIO_KEY, JSON.stringify(portfolio)); } catch {} }

function investmentsOn() {
  return !!(window.__tickertoneInvestments && window.__tickertoneInvestments.mode === "favorites");
}

function injectStyles() {
  if (document.getElementById("tt-portfolio-css")) return;
  const s = document.createElement("style");
  s.id = "tt-portfolio-css";
  s.textContent = `
    .tt-portfolio { width: 100%; margin: -8px 0 18px; display: grid; gap: 8px; margin-top: 4px; padding: 10px; border-radius: 16px; border: 1px solid rgba(224,184,136,0.28); background: rgba(16,20,26,0.6); text-align: left; box-sizing: border-box; }
    .tt-portfolio-head { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; flex-wrap: wrap; }
    .tt-portfolio-title { font-size: 12px; letter-spacing: .08em; text-transform: uppercase; color: #f0d3ae; font-weight: 600; }
    .tt-portfolio-count { font-size: 12px; color: #9aa3ad; }
    .tt-portfolio-chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .tt-portfolio-chip { display: inline-flex; align-items: center; gap: 4px; padding: 4px 4px 4px 10px; border-radius: 999px; background: rgba(224,184,136,0.10); border: 1px solid rgba(224,184,136,0.32); color: #f0d3ae; font-size: 13px; font-weight: 500; }
    .tt-portfolio-chip small { opacity: .65; font-weight: 400; }
    .tt-portfolio-chip button { width: 32px; height: 32px; border-radius: 50%; border: 0; background: rgba(255,255,255,0.06); color: #f0d3ae; font-size: 16px; line-height: 1; cursor: pointer; touch-action: manipulation; }
    .tt-portfolio-chip button:hover { background: rgba(227,154,154,0.25); }
    .tt-portfolio-empty { font-size: 12.5px; color: #9aa3ad; }
    .tt-portfolio-form { display: flex; gap: 8px; }
    .tt-portfolio-form input { flex: 1 1 auto; min-width: 0; min-height: 44px; padding: 8px 12px; border-radius: 12px; border: 1px solid rgba(255,255,255,0.16); background: rgba(11,13,16,0.9); color: #e8edf2; font: inherit; font-size: 16px; text-transform: uppercase; }
    .tt-portfolio-form button { flex: none; min-height: 44px; min-width: 72px; padding: 8px 16px; border-radius: 12px; border: 1px solid rgba(224,184,136,0.55); background: rgba(224,184,136,0.14); color: #f0d3ae; font: inherit; font-weight: 600; cursor: pointer; touch-action: manipulation; }
    .tt-portfolio-form button:disabled { opacity: .45; cursor: not-allowed; }
    .tt-portfolio-msg { min-height: 1.2em; font-size: 12px; color: #e3b29a; }
    .tt-portfolio-msg.ok { color: #a8e0b4; }
    .tt-pf-presets { display: grid; gap: 6px; }
    .tt-pf-group { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
    .tt-pf-glabel { flex: 0 0 92px; font-size: 11px; letter-spacing: .06em; text-transform: uppercase; color: #9aa3ad; }
    .tt-pf-preset { display: inline-flex; align-items: baseline; gap: 5px; min-height: 36px; padding: 6px 11px; border-radius: 999px; border: 1px solid rgba(255,255,255,0.14); background: rgba(255,255,255,0.04); color: #cfd6de; font: inherit; font-size: 12.5px; cursor: pointer; touch-action: manipulation; }
    .tt-pf-preset small { opacity: .65; font-size: 11px; }
    .tt-pf-preset.on { background: rgba(224,184,136,0.20); border-color: rgba(224,184,136,0.65); color: #f0d3ae; }
    .tt-pf-preset:focus-visible { outline: 2px solid #e0b888; outline-offset: 2px; }
    @media (max-width: 520px) { .tt-pf-glabel { flex-basis: 100%; } .tt-pf-preset { min-height: 40px; } }
    .tt-portfolio-hint { font-size: 11.5px; color: #8d96a0; }
    .desk .tt-slot-ticker { display: inline-flex; align-self: flex-start; margin-top: 6px; padding: 3px 9px; border-radius: 999px; background: rgba(224,195,106,0.16); color: #f0d78a; border: 1px solid rgba(224,195,106,0.45); font-size: 12px; font-weight: 600; letter-spacing: .04em; }
    .desk.tt-slot-empty { opacity: .72; }
  `;
  s.textContent += "@media (max-width: 720px) { .tt-portfolio { margin: 0 0 12px; } }";
  document.head.appendChild(s);
}

function mount() {
  const row = document.querySelector(".topbar");
  if (!row || !document.querySelector(".tt-invest-row") || document.getElementById("ttPortfolio")) return false;
  injectStyles();
  portfolio = load();
  const box = document.createElement("section");
  box.className = "tt-portfolio";
  box.id = "ttPortfolio";
  box.setAttribute("aria-label", "My Portfolio");
  box.innerHTML = `
    <div class="tt-portfolio-head"><span class="tt-portfolio-title">My Portfolio</span><span class="tt-portfolio-count" id="ttPfCount"></span></div>
    <div class="tt-portfolio-chips" id="ttPfChips"></div>
    <form class="tt-portfolio-form" id="ttPfForm" autocomplete="off">
      <input id="ttPfInput" name="ticker" maxlength="14" placeholder="Add symbol: NVDA, ^N225, ES=F, GC=F, BTC-USD, EURUSD=X" aria-label="Add ticker symbol" autocapitalize="characters" spellcheck="false" />
      <button type="submit" id="ttPfAdd">Add</button>
    </form>
    <div class="tt-pf-presets" id="ttPfPresets" aria-label="Quick-pick presets">
      ${PRESETS.map((g) => `<div class="tt-pf-group"><span class="tt-pf-glabel">${g.group}</span>${g.items.map(([sym, name]) => `<button type="button" class="tt-pf-preset" data-preset="${sym}" title="${name}">${sym}<small>${name}</small></button>`).join("")}</div>`).join("")}
    </div>
    <div class="tt-portfolio-msg" id="ttPfMsg" role="status" aria-live="polite"></div>
    <div class="tt-portfolio-hint">No login needed · saved on this device · up to ${MAX_TICKERS} symbols map to the ten mixer desks while “Listen to your investments” is on.</div>`;
  row.insertAdjacentElement("afterend", box);

  box.querySelector("#ttPfForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = box.querySelector("#ttPfInput");
    const res = addTicker(portfolio, input.value);
    portfolio = res.list;
    if (res.ok) { save(); input.value = ""; }
    render(res.ok ? `Added ${res.added}.` : res.error, res.ok);
  });
  box.querySelector("#ttPfPresets").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-preset]");
    if (!b) return;
    const sym = b.dataset.preset;
    if (portfolio.includes(sym)) {
      const res = removeTicker(portfolio, sym);
      portfolio = res.list; save(); render(`Removed ${sym}.`, true);
      return;
    }
    const res = addTicker(portfolio, sym);
    portfolio = res.list;
    if (res.ok) save();
    render(res.ok ? `Added ${sym}${symbolName(sym) ? " (" + symbolName(sym) + ")" : ""}.` : res.error, res.ok);
  });
  box.querySelector("#ttPfChips").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-remove]");
    if (!b) return;
    const res = removeTicker(portfolio, b.dataset.remove);
    portfolio = res.list;
    save();
    render(`Removed ${res.removed}.`, true);
  });
  window.addEventListener("tickertone:investmentsmode", () => renderSlots());
  render("", true);
  return true;
}

function render(msg, ok) {
  const chips = document.getElementById("ttPfChips");
  const count = document.getElementById("ttPfCount");
  const m = document.getElementById("ttPfMsg");
  const add = document.getElementById("ttPfAdd");
  if (!chips) return;
  chips.replaceChildren();
  if (!portfolio.length) {
    const e = document.createElement("span");
    e.className = "tt-portfolio-empty";
    e.textContent = "No tickers yet — add up to 10.";
    chips.appendChild(e);
  }
  portfolio.forEach((t, i) => {
    const c = document.createElement("span");
    c.className = "tt-portfolio-chip";
    c.append(t);
    const sm = document.createElement("small");
    const nm = symbolName(t);
    sm.textContent = `#${i + 1} · ${assetClass(t)}${nm ? " · " + nm : ""}`;
    c.appendChild(sm);
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.remove = t;
    b.setAttribute("aria-label", "Remove " + t);
    b.textContent = "×";
    c.appendChild(b);
    chips.appendChild(c);
  });
  document.querySelectorAll("#ttPfPresets button[data-preset]").forEach((b) => {
    const on = portfolio.includes(b.dataset.preset);
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", on ? "true" : "false");
  });
  if (count) count.textContent = `${portfolio.length} / ${MAX_TICKERS}`;
  if (add) add.disabled = portfolio.length >= MAX_TICKERS;
  if (m) { m.textContent = msg || ""; m.classList.toggle("ok", !!ok); }
  window.__tickertonePortfolio = { tickers: [...portfolio], slots: mapToSlots(portfolio) };
  window.dispatchEvent(new CustomEvent("tickertone:portfoliochange", { detail: { tickers: [...portfolio] } }));
  renderSlots();
}

function renderSlots() {
  const desks = [...document.querySelectorAll("#deskStrip .desk")];
  if (!desks.length) return;
  const on = investmentsOn();
  const slots = mapToSlots(portfolio, desks.length);
  desks.forEach((d, i) => {
    let tag = d.querySelector(".tt-slot-ticker");
    if (!on) { if (tag) tag.remove(); d.classList.remove("tt-slot-empty"); return; }
    if (!tag) {
      tag = document.createElement("span");
      tag.className = "tt-slot-ticker";
      const head = d.querySelector("header") || d;
      head.after(tag);
    }
    const t = slots[i] && slots[i].ticker;
    tag.textContent = t ? `♪ ${t}` : "— open slot";
    d.classList.toggle("tt-slot-empty", !t);
  });
}

function whenReady() {
  let tries = 0;
  const tick = () => {
    if (mount() || ++tries > 200) return;
    setTimeout(tick, 50);
  };
  tick();
}
if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", whenReady);
  else whenReady();
}
