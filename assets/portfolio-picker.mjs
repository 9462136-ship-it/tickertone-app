// TickerTone "My Sample Portfolio" / "My Portfolio" custom ticker picker. No login required.
// Sits with the "Listen to your investments" panel, persists up to 10 symbols in localStorage,
// and maps them onto the 10 mixer desk slots while "Listen to your investments" is ON.
import {
  PORTFOLIO_KEY, MAX_TICKERS, DEFAULT_SAMPLE_PORTFOLIO, sampleState, parseStoredState, serializeState,
  clearAll, resetSample, addToState, removeFromState, mapToSlots, PRESETS, assetClass, symbolName,
  portfolioTitle, SAMPLE_SUBTITLE, CUSTOM_SUBTITLE, normalizeSymbol,
} from "./portfolio-store.mjs?v=20261219a";
import {
  DEFAULT_PROXY_URL, searchUrl, fetchJson, normalizeSearchResults, presetMatches, mergeSuggestions, formatPrice,
} from "./yahoo-live.mjs?v=20261219a";

let state = sampleState();
let portfolio = state.tickers;

function load() {
  try { return parseStoredState(localStorage.getItem(PORTFOLIO_KEY)); } catch { return sampleState(); }
}
function save() { try { localStorage.setItem(PORTFOLIO_KEY, serializeState(state)); } catch {} }
function setState(next) { state = next; portfolio = state.tickers; }

function investmentsOn() {
  return !!(window.__tickertoneInvestments && window.__tickertoneInvestments.mode === "favorites");
}

function injectStyles() {
  if (document.getElementById("tt-portfolio-css")) return;
  const s = document.createElement("style");
  s.id = "tt-portfolio-css";
  s.textContent = `
    .tt-portfolio-sub { margin: 0; font-size: 12.5px; line-height: 1.4; color: #b7bec7; }
    .tt-portfolio-actions { display: flex; flex-wrap: wrap; gap: 8px; }
    .tt-portfolio-actions button { flex: 1 1 130px; min-height: 44px; padding: 8px 14px; border-radius: 12px; font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; touch-action: manipulation; -webkit-tap-highlight-color: transparent; }
    .tt-pf-clear { border: 1px solid rgba(227,154,154,0.55); background: rgba(227,154,154,0.12); color: #f1b9b9; }
    .tt-pf-reset { border: 1px solid rgba(224,184,136,0.45); background: rgba(224,184,136,0.08); color: #f0d3ae; }
    .tt-portfolio-actions button:disabled { opacity: .4; cursor: not-allowed; }
    .tt-portfolio-actions button:focus-visible { outline: 2px solid #e0b888; outline-offset: 2px; }
    .tt-portfolio-badge { display: inline-block; margin-left: 6px; padding: 1px 7px; border-radius: 999px; font-size: 10px; letter-spacing: .06em; border: 1px solid rgba(224,184,136,0.4); color: #d9c3a3; vertical-align: middle; }
    .tt-portfolio[data-customized="true"] .tt-portfolio-badge { border-color: rgba(168,224,180,0.5); color: #a8e0b4; }
    .tt-portfolio { width: 100%; margin: -8px 0 18px; display: grid; gap: 8px; margin-top: 4px; padding: 10px; border-radius: 16px; border: 1px solid rgba(224,184,136,0.28); background: rgba(16,20,26,0.6); text-align: left; box-sizing: border-box; }
    .tt-portfolio-head { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; flex-wrap: wrap; }
    .tt-portfolio-title { font-size: 12px; letter-spacing: .08em; text-transform: uppercase; color: #f0d3ae; font-weight: 600; }
    .tt-portfolio-count { font-size: 12px; color: #9aa3ad; }
    .tt-portfolio-chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .tt-portfolio-chip { display: inline-flex; align-items: center; gap: 4px; padding: 4px 4px 4px 10px; border-radius: 999px; background: rgba(224,184,136,0.10); border: 1px solid rgba(224,184,136,0.32); color: #f0d3ae; font-size: 13px; font-weight: 500; }
    .tt-portfolio-chip small { opacity: .65; font-weight: 400; }
    .tt-portfolio-chip button { width: 40px; height: 40px; border-radius: 50%; border: 0; background: rgba(255,255,255,0.06); color: #f0d3ae; font-size: 16px; line-height: 1; cursor: pointer; touch-action: manipulation; }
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
  s.textContent += `@media (max-width: 720px) { .tt-portfolio { margin: 0 0 12px; } }
    .tt-pf-search { position: relative; flex: 1 1 auto; min-width: 0; display: flex; }
    .tt-pf-search input { width: 100%; }
    .tt-pf-suggest { position: absolute; left: 0; right: 0; top: calc(100% + 4px); z-index: 60; margin: 0; padding: 4px; list-style: none; max-height: min(52vh, 380px); overflow-y: auto; -webkit-overflow-scrolling: touch; border-radius: 12px; border: 1px solid rgba(224,184,136,0.45); background: #11151b; box-shadow: 0 10px 28px rgba(0,0,0,0.55); }
    .tt-pf-suggest[hidden] { display: none; }
    .tt-pf-opt { display: grid; grid-template-columns: auto 1fr; gap: 2px 10px; align-items: baseline; min-height: 44px; padding: 8px 10px; border-radius: 9px; cursor: pointer; touch-action: manipulation; -webkit-tap-highlight-color: transparent; color: #e8edf2; }
    .tt-pf-opt + .tt-pf-opt { border-top: 1px solid rgba(255,255,255,0.05); }
    .tt-pf-opt .sym { font-weight: 700; color: #f0d3ae; letter-spacing: .03em; }
    .tt-pf-opt .nm { font-size: 13.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .tt-pf-opt .meta { grid-column: 2; font-size: 11.5px; color: #9aa3ad; }
    .tt-pf-opt.active, .tt-pf-opt:hover { background: rgba(224,184,136,0.16); }
    .tt-pf-opt.inpf { opacity: .55; }
    .tt-pf-note { padding: 6px 10px; font-size: 11.5px; color: #9aa3ad; }`;
  document.head.appendChild(s);
}


// Live prices for chips (from live-bridge Yahoo polling).
let chipQuotes = {};
if (typeof window !== "undefined") {
  window.addEventListener("tickertone:yahooquotes", (ev) => {
    chipQuotes = (ev.detail && ev.detail.quotes) || {};
    if (document.getElementById("ttPfChips")) render(document.getElementById("ttPfMsg")?.textContent || "", document.getElementById("ttPfMsg")?.classList.contains("ok"), true);
  });
}

// ---------------- live Yahoo Finance autofill ----------------
const suggest = { open: false, items: [], active: -1, query: "", seq: 0, timer: null, ctl: null };
const SEARCH_DEBOUNCE_MS = 220;
const searchCache = new Map();

function proxyBase() {
  try {
    const v = (localStorage.getItem("tickertone_proxy_url") || "").trim().replace(/\/+$/, "");
    if (/^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(v) && !/\.invalid$/i.test(v)) return v;
    if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(v)) return v;
  } catch {}
  return DEFAULT_PROXY_URL;
}

function closeSuggest() {
  suggest.open = false; suggest.active = -1;
  if (suggest.timer) { clearTimeout(suggest.timer); suggest.timer = null; }
  const ul = document.getElementById("ttPfSuggest");
  const input = document.getElementById("ttPfInput");
  if (ul) { ul.hidden = true; ul.replaceChildren(); }
  if (input) { input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant"); }
}

function drawSuggest(note) {
  const ul = document.getElementById("ttPfSuggest");
  const input = document.getElementById("ttPfInput");
  if (!ul || !input) return;
  ul.replaceChildren();
  suggest.items.forEach((it, i) => {
    const li = document.createElement("li");
    li.className = "tt-pf-opt" + (i === suggest.active ? " active" : "") + (portfolio.includes(it.symbol) ? " inpf" : "");
    li.id = "ttPfOpt" + i;
    li.setAttribute("role", "option");
    li.setAttribute("aria-selected", i === suggest.active ? "true" : "false");
    li.dataset.idx = String(i);
    const sym = document.createElement("span"); sym.className = "sym"; sym.textContent = it.symbol;
    const nm = document.createElement("span"); nm.className = "nm"; nm.textContent = it.name || "";
    const meta = document.createElement("span"); meta.className = "meta";
    meta.textContent = [it.type, it.exchange].filter(Boolean).join(" · ") + (portfolio.includes(it.symbol) ? " · in portfolio" : "");
    li.append(sym, nm, meta);
    ul.appendChild(li);
  });
  if (note) {
    const n = document.createElement("li");
    n.className = "tt-pf-note";
    n.setAttribute("role", "presentation");
    n.textContent = note;
    ul.appendChild(n);
  }
  const show = suggest.items.length > 0 || !!note;
  ul.hidden = !show;
  suggest.open = show && suggest.items.length > 0;
  input.setAttribute("aria-expanded", suggest.open ? "true" : "false");
  if (suggest.active >= 0) input.setAttribute("aria-activedescendant", "ttPfOpt" + suggest.active);
  else input.removeAttribute("aria-activedescendant");
}

function showFor(query, live, loading) {
  const fallback = presetMatches(PRESETS, query);
  suggest.items = mergeSuggestions(live, fallback);
  suggest.query = query;
  if (suggest.active >= suggest.items.length) suggest.active = -1;
  const note = loading ? "Searching Yahoo Finance…"
    : (!live && suggest.items.length ? "Showing quick picks (live search unavailable)"
    : (!suggest.items.length ? "No matches — try a symbol or company name" : ""));
  drawSuggest(note);
}

async function runSearch(query) {
  const seq = ++suggest.seq;
  if (suggest.ctl) { try { suggest.ctl.abort(); } catch {} }
  suggest.ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
  try {
    const data = await fetchJson(searchUrl(proxyBase(), query), { timeoutMs: 6000, signal: suggest.ctl && suggest.ctl.signal });
    const live = normalizeSearchResults(data, (s) => !!normalizeSymbol(s));
    searchCache.set(query.toLowerCase(), live);
    if (seq !== suggest.seq) return;
    const input = document.getElementById("ttPfInput");
    if (!input || input.value.trim() !== query) return;
    showFor(query, live, false);
  } catch {
    if (seq !== suggest.seq) return;
    const input = document.getElementById("ttPfInput");
    if (!input || input.value.trim() !== query) return;
    showFor(query, null, false);
  }
}

function onInputChange() {
  const input = document.getElementById("ttPfInput");
  const q = (input.value || "").trim();
  if (suggest.timer) { clearTimeout(suggest.timer); suggest.timer = null; }
  suggest.active = -1;
  if (!q) { suggest.seq++; closeSuggest(); return; }
  const cached = searchCache.get(q.toLowerCase());
  showFor(q, cached || null, !cached);
  if (cached) return;
  suggest.timer = setTimeout(() => { suggest.timer = null; runSearch(q); }, SEARCH_DEBOUNCE_MS);
}

function chooseSuggestion(i) {
  const it = suggest.items[i];
  const input = document.getElementById("ttPfInput");
  if (!it || !input) return;
  const sym = it.symbol;
  closeSuggest();
  const res = addToState(state, sym);
  setState(res.state);
  if (res.ok) { save(); input.value = ""; }
  render(res.ok ? "Added " + sym + (it.name ? " (" + it.name + ")" : "") + "." : res.error, res.ok);
}

function setupSuggest(box) {
  const input = box.querySelector("#ttPfInput");
  const ul = box.querySelector("#ttPfSuggest");
  input.addEventListener("input", onInputChange);
  input.addEventListener("focus", () => { if (input.value.trim() && ul.hidden) onInputChange(); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { if (!ul.hidden) { e.preventDefault(); closeSuggest(); } return; }
    if (!suggest.open || !suggest.items.length) return;
    if (e.key === "ArrowDown") { e.preventDefault(); suggest.active = (suggest.active + 1) % suggest.items.length; drawSuggest(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); suggest.active = suggest.active <= 0 ? suggest.items.length - 1 : suggest.active - 1; drawSuggest(); }
    else if (e.key === "Enter" && suggest.active < 0) {
      // Enter with nothing highlighted: an exact typed symbol is added as typed;
      // a company name (or unknown text) picks the top match.
      const typed = normalizeSymbol(input.value);
      if (typed && suggest.items.some((x) => x.symbol === typed)) return;
      if (!typed) { e.preventDefault(); chooseSuggestion(0); }
    }
  });
  // Keep focus in the input so blur doesn't close the list before a tap lands.
  ul.addEventListener("pointerdown", (e) => { if (e.target.closest("li[data-idx]")) e.preventDefault(); });
  ul.addEventListener("mousedown", (e) => { if (e.target.closest("li[data-idx]")) e.preventDefault(); });
  ul.addEventListener("click", (e) => {
    const li = e.target.closest("li[data-idx]");
    if (li) chooseSuggestion(Number(li.dataset.idx));
  });
  input.addEventListener("blur", () => { setTimeout(() => { if (document.activeElement !== input) closeSuggest(); }, 150); });
  document.addEventListener("pointerdown", (e) => { const w = box.querySelector(".tt-pf-search"); if (w && !w.contains(e.target)) closeSuggest(); });
}

function mount() {
  const row = document.querySelector(".topbar");
  if (!row || !document.querySelector(".tt-invest-row") || document.getElementById("ttPortfolio")) return false;
  injectStyles();
  setState(load());
  const box = document.createElement("section");
  box.className = "tt-portfolio";
  box.id = "ttPortfolio";
  box.setAttribute("aria-label", "Portfolio");
  box.innerHTML = `
    <div class="tt-portfolio-head"><span class="tt-portfolio-title" id="ttPfTitle">My Sample Portfolio<span class="tt-portfolio-badge" id="ttPfBadge">Sample</span></span><span class="tt-portfolio-count" id="ttPfCount"></span></div>
    <p class="tt-portfolio-sub" id="ttPfSub"></p>
    <div class="tt-portfolio-chips" id="ttPfChips"></div>
    <div class="tt-portfolio-actions">
      <button type="button" class="tt-pf-clear" id="ttPfClear">Clear all</button>
      <button type="button" class="tt-pf-reset" id="ttPfReset">Reset sample</button>
    </div>
    <form class="tt-portfolio-form" id="ttPfForm" autocomplete="off">
      <div class="tt-pf-search">
        <input id="ttPfInput" name="ticker" maxlength="40" placeholder="Add symbol or name, e.g. Home Depot" aria-label="Add ticker symbol or company name" autocomplete="off" autocapitalize="off" spellcheck="false" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="ttPfSuggest" />
        <ul class="tt-pf-suggest" id="ttPfSuggest" role="listbox" aria-label="Live Yahoo Finance matches" hidden></ul>
      </div>
      <button type="submit" id="ttPfAdd">Add</button>
    </form>
    <div class="tt-pf-presets" id="ttPfPresets" aria-label="Quick-pick presets">
      ${PRESETS.map((g) => `<div class="tt-pf-group"><span class="tt-pf-glabel">${g.group}</span>${g.items.map(([sym, name]) => `<button type="button" class="tt-pf-preset" data-preset="${sym}" title="${name}">${sym}<small>${name}</small></button>`).join("")}</div>`).join("")}
    </div>
    <div class="tt-portfolio-msg" id="ttPfMsg" role="status" aria-live="polite"></div>
    <div class="tt-portfolio-hint">No login needed · saved on this device · up to ${MAX_TICKERS} symbols map to the ten mixer desks while “Listen to your investments” is on.</div>`;
  row.insertAdjacentElement("afterend", box);

  setupSuggest(box);
  box.querySelector("#ttPfForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = box.querySelector("#ttPfInput");
    if (suggest.open && suggest.items.length && suggest.active >= 0) { chooseSuggestion(suggest.active); return; }
    // A typed company name that is not a symbol: use the top live match if it is for this text.
    if (!normalizeSymbol(input.value) && suggest.open && suggest.items.length && suggest.query === input.value.trim()) {
      chooseSuggestion(0); return;
    }
    closeSuggest();
    const res = addToState(state, input.value);
    setState(res.state);
    if (res.ok) { save(); input.value = ""; }
    render(res.ok ? `Added ${res.added}.` : res.error, res.ok);
  });
  box.querySelector("#ttPfPresets").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-preset]");
    if (!b) return;
    const sym = b.dataset.preset;
    if (portfolio.includes(sym)) {
      const res = removeFromState(state, sym);
      setState(res.state); save(); render(`Removed ${sym}.`, true);
      return;
    }
    const res = addToState(state, sym);
    setState(res.state);
    if (res.ok) save();
    render(res.ok ? `Added ${sym}${symbolName(sym) ? " (" + symbolName(sym) + ")" : ""}.` : res.error, res.ok);
  });
  box.querySelector("#ttPfChips").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-remove]");
    if (!b) return;
    const res = removeFromState(state, b.dataset.remove);
    setState(res.state);
    save();
    render(`Removed ${res.removed}.`, true);
  });
  box.querySelector("#ttPfClear").addEventListener("click", () => {
    if (!portfolio.length && state.isCustomized) { render("Already empty — add your own symbols.", true); return; }
    setState(clearAll());
    save();
    render("Cleared — add up to 10 of your own symbols.", true);
  });
  box.querySelector("#ttPfReset").addEventListener("click", () => {
    setState(resetSample());
    save();
    render("Sample portfolio restored.", true);
  });
  window.addEventListener("tickertone:investmentsmode", () => renderSlots());
  render("", true);
  return true;
}

function render(msg, ok, quiet = false) {
  const chips = document.getElementById("ttPfChips");
  const count = document.getElementById("ttPfCount");
  const m = document.getElementById("ttPfMsg");
  const add = document.getElementById("ttPfAdd");
  if (!chips) return;
  chips.replaceChildren();
  if (!portfolio.length) {
    const e = document.createElement("span");
    e.className = "tt-portfolio-empty";
    e.textContent = "Empty — add up to 10 of your own symbols below, or tap Reset sample.";
    chips.appendChild(e);
  }
  portfolio.forEach((t, i) => {
    const c = document.createElement("span");
    c.className = "tt-portfolio-chip";
    c.append(t);
    const sm = document.createElement("small");
    const nm = symbolName(t);
    const q = chipQuotes[t];
    const px = q && Number.isFinite(q.price) ? ` · ${formatPrice(q.price)}${Number.isFinite(q.changePct) ? " " + (q.changePct > 0 ? "+" : "") + q.changePct.toFixed(2) + "%" : ""}` : "";
    sm.textContent = `#${i + 1} · ${assetClass(t)}${nm ? " · " + nm : ""}${px}`;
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
  const custom = !!state.isCustomized;
  const title = document.getElementById("ttPfTitle");
  const badge = document.getElementById("ttPfBadge");
  const sub = document.getElementById("ttPfSub");
  const box = document.getElementById("ttPortfolio");
  if (title && title.firstChild && title.firstChild.nodeType === 3) title.firstChild.nodeValue = portfolioTitle(custom);
  if (badge) badge.textContent = custom ? "Yours" : "Sample";
  if (sub) sub.textContent = custom ? CUSTOM_SUBTITLE : SAMPLE_SUBTITLE;
  if (box) { box.dataset.customized = custom ? "true" : "false"; box.setAttribute("aria-label", portfolioTitle(custom)); }
  const clr = document.getElementById("ttPfClear");
  const rst = document.getElementById("ttPfReset");
  if (clr) clr.disabled = !portfolio.length;
  if (rst) rst.disabled = !custom;
  if (count) count.textContent = `${portfolio.length} / ${MAX_TICKERS}`;
  if (add) add.disabled = portfolio.length >= MAX_TICKERS;
  if (m) { m.textContent = msg || ""; m.classList.toggle("ok", !!ok); }
  window.__tickertonePortfolio = { tickers: [...portfolio], isCustomized: custom, title: portfolioTitle(custom), slots: mapToSlots(portfolio) };
  if (!quiet) window.dispatchEvent(new CustomEvent("tickertone:portfoliochange", { detail: { tickers: [...portfolio], isCustomized: custom } }));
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
