// TickerTone Global Markets UI + regional timbre engine (local, staged — not deployed).
import {
  SELECTIONS, SELECTION_KEY, SESSIONS, resolveListening, nextHandoff, usSessionState,
  activeExchanges, formatEt, normalizeSelection, DEFAULT_PROXY_URL,
} from "./global-markets-core.mjs?v=20261219b";
import { formatPrice } from "./yahoo-live.mjs?v=20261219b";

const LABELS = {
  follow_sun: "Follow the Sun",
  asia: "Asia",
  europe: "Europe",
  us: "US Pre / Regular",
};

let selection = "follow_sun";
let current = null;
let chain = null;

function loadSelection() {
  const p = new URLSearchParams(location.search).get("region");
  if (p && SELECTIONS.includes(p)) return p;
  try { return normalizeSelection(localStorage.getItem(SELECTION_KEY)); } catch { return "follow_sun"; }
}

// ---------------- regional timbre chain ----------------
function buildChain(engine) {
  const ctx = engine.ctx;
  const analyser = engine.analyser;
  if (!ctx || !analyser) return null;
  const input = ctx.createGain();
  const hp = ctx.createBiquadFilter(); hp.type = "highpass";
  const low = ctx.createBiquadFilter();
  const mid = ctx.createBiquadFilter();
  const high = ctx.createBiquadFilter();
  const out = ctx.createGain();
  input.connect(hp); hp.connect(low); low.connect(mid); mid.connect(high); high.connect(out);

  const sendHp = ctx.createBiquadFilter(); sendHp.type = "highpass";
  const delay = ctx.createDelay(1.0);
  const fb = ctx.createGain(); fb.gain.value = 0;
  const wet = ctx.createGain(); wet.gain.value = 0;
  input.connect(sendHp); sendHp.connect(delay); delay.connect(fb); fb.connect(delay); delay.connect(wet); wet.connect(out);

  // Splice: analyser -> destination becomes analyser -> chain -> destination.
  try { analyser.disconnect(ctx.destination); } catch { return null; }
  analyser.connect(input);
  out.connect(ctx.destination);

  return { ctx, input, hp, low, mid, high, out, sendHp, delay, fb, wet, bells: [], pulse: null, region: null };
}

function ramp(param, value, t, tc = 0.8) {
  try { param.setTargetAtTime(value, t, tc); } catch { param.value = value; }
}

function stopExtras(c) {
  const t = c.ctx.currentTime;
  for (const b of c.bells) { try { b.gain.gain.setTargetAtTime(0, t, 0.5); b.osc.stop(t + 3); b.lfo.stop(t + 3); } catch {} }
  c.bells = [];
  if (c.pulse) {
    try { c.pulse.gain.gain.setTargetAtTime(0, t, 0.3); c.pulse.src.stop(t + 2); } catch {}
    c.pulse = null;
  }
}

function startBells(c, bell) {
  // Very quiet bell-tinted partials on a pentatonic set, slowly drifting.
  const base = 523.25; // C5
  bell.scale.forEach((semi, i) => {
    const f0 = base * Math.pow(2, semi / 12) * (i % 2 ? 2 : 1);
    bell.partials.forEach((ratio, k) => {
      const osc = c.ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.value = f0 * ratio;
      const g = c.ctx.createGain();
      g.gain.value = 0;
      const lfo = c.ctx.createOscillator();
      lfo.frequency.value = 0.03 + 0.017 * i + 0.011 * k;
      const lfoDepth = c.ctx.createGain();
      lfoDepth.gain.value = bell.gains[k] * 0.5;
      lfo.connect(lfoDepth); lfoDepth.connect(g.gain);
      osc.connect(g); g.connect(c.high);
      g.gain.setTargetAtTime(extrasDucked ? 0 : bell.gains[k] / bell.scale.length, c.ctx.currentTime, 2.0);
      osc.start(); lfo.start();
      c.bells.push({ osc, gain: g, lfo, level: (extrasDucked ? 0 : bell.gains[k] / bell.scale.length) });
    });
  });
}

function startPulse(c, pulse) {
  // Subtle filtered-noise tick pattern, tempo fixed well under the 138 BPM cap.
  const ctx = c.ctx;
  const beat = Math.round(ctx.sampleRate * 60 / pulse.bpm);
  const len = beat * 4;
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let b = 0; b < 4; b++) {
    const start = b * beat;
    const amp = b === 0 ? 1 : 0.6;
    for (let i = 0; i < ctx.sampleRate * 0.03 && start + i < len; i++) {
      d[start + i] += (Math.random() * 2 - 1) * amp * Math.exp(-i / (ctx.sampleRate * 0.006));
    }
  }
  const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
  const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = pulse.bandHz; bp.Q.value = 1.2;
  const g = ctx.createGain(); g.gain.value = 0;
  src.connect(bp); bp.connect(g); g.connect(c.out);
  g.gain.setTargetAtTime(extrasDucked ? 0 : pulse.level, ctx.currentTime, 1.0);
  src.start();
  c.pulse = { src, gain: g, level: pulse.level };
}

function applyTimbre(timbre) {
  const engine = window.__tickertone && window.__tickertone.engine;
  if (!engine) return false;
  if (!chain) chain = buildChain(engine);
  if (!chain) return false;
  if (chain.region === timbre.id) return true;
  const c = chain, t = c.ctx.currentTime;
  ramp(c.hp.frequency, timbre.highpassHz, t);
  c.low.type = timbre.low.type; ramp(c.low.frequency, timbre.low.freq, t); ramp(c.low.gain, timbre.low.gainDb, t);
  c.mid.type = timbre.mid.type; ramp(c.mid.frequency, timbre.mid.freq, t); c.mid.Q.value = timbre.mid.q; ramp(c.mid.gain, timbre.mid.gainDb, t);
  c.high.type = timbre.high.type; ramp(c.high.frequency, timbre.high.freq, t); ramp(c.high.gain, timbre.high.gainDb, t);
  if (timbre.shimmer) {
    ramp(c.sendHp.frequency, timbre.shimmer.highpassHz, t);
    ramp(c.delay.delayTime, timbre.shimmer.delayMs / 1000, t);
    ramp(c.fb.gain, timbre.shimmer.feedback, t);
    ramp(c.wet.gain, timbre.shimmer.wet, t);
  } else {
    ramp(c.wet.gain, 0, t);
  }
  stopExtras(c);
  if (timbre.bell) startBells(c, timbre.bell);
  if (timbre.pulse) startPulse(c, timbre.pulse);
  c.region = timbre.id;
  extrasDucked = null;
  syncExtrasToSolo();
  return true;
}

// Regional bells / pulse are injected after the desk mixer, so they must follow desk Solo:
// while any desk is soloed they duck to silence, and they return when solo is released.
let extrasDucked = null;
function anyDeskSolo() {
  const rt = window.__tickertone;
  try {
    if (rt && rt.sim && rt.sim.mixer) { for (const m of rt.sim.mixer.values()) if (m.solo) return true; }
    const snap = rt && rt.engine && rt.engine.snapshot;
    if (snap && Array.isArray(snap.desks) && snap.desks.some((d) => d.solo)) return true;
  } catch {}
  return false;
}
function syncExtrasToSolo() {
  if (!chain) return;
  const solo = anyDeskSolo();
  if (solo === extrasDucked) return;
  extrasDucked = solo;
  const c = chain, t = c.ctx.currentTime, k = solo ? 0 : 1;
  for (const b of c.bells) { try { b.gain.gain.setTargetAtTime(k * (b.level ?? 0), t, 0.15); } catch {} }
  if (c.pulse) { try { c.pulse.gain.gain.setTargetAtTime(k * c.pulse.level, t, 0.15); } catch {} }
}

// ---------------- UI ----------------
function injectStyles() {
  if (document.getElementById("tt-global-css")) return;
  const s = document.createElement("style");
  s.id = "tt-global-css";
  s.textContent = `
    .tt-gm { margin: 0 0 14px; padding-bottom: 12px; border-bottom: 1px solid rgba(255,255,255,0.08); }
    .tt-gm .label { margin-bottom: 6px; }
    .tt-gm-seg { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
    .tt-gm-seg button { min-height: 46px; padding: 10px 12px; border-radius: 14px; border: 1px solid rgba(255,255,255,0.12); background: rgba(255,255,255,0.04); color: #cfd6de; font: inherit; font-size: 14px; cursor: pointer; touch-action: manipulation; -webkit-tap-highlight-color: transparent; }
    .tt-gm-seg button.sun { grid-column: 1 / -1; border-color: rgba(224,184,136,0.45); color: #f0d3ae; font-weight: 600; }
    .tt-gm-seg button:focus-visible { outline: 2px solid #e0b888; outline-offset: 2px; }
    .tt-gm-seg button.on { background: linear-gradient(180deg,#e8c496,#c4925c); color: #1a120c; border-color: transparent; font-weight: 600; box-shadow: 0 0 0 3px #d4a57433; }
    .tt-gm-status { margin-top: 10px; display: grid; gap: 6px; font-size: 12.5px; color: #cfd6de; }
    .tt-gm-now { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
    .tt-gm-session { padding: 4px 10px; border-radius: 999px; background: rgba(224,195,106,0.16); color: #f0d78a; border: 1px solid rgba(224,195,106,0.45); font-weight: 600; letter-spacing: .03em; }
    .tt-gm-us { padding: 4px 10px; border-radius: 999px; background: rgba(126,200,227,0.14); color: #9de1f7; border: 1px solid rgba(126,200,227,0.4); }
    .tt-gm-mkts { display: flex; flex-wrap: wrap; gap: 6px; }
    .tt-gm-mkt { padding: 3px 8px; border-radius: 999px; background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.12); font-size: 11.5px; }
    .tt-gm-mkt.open { border-color: rgba(143,209,158,0.55); color: #a8e0b4; }
    .tt-gm-mkt small { opacity: .7; margin-left: 4px; }
    .tt-gm-mkt.up small { color: #a8e0b4; opacity: .95; }
    .tt-gm-mkt.down small { color: #f1b9b9; opacity: .95; }
    .tt-gm-timbre, .tt-gm-next { color: #9aa3ad; }
    .tt-gm-timbre b { color: #e8d3b0; font-weight: 500; }
    @media (min-width: 520px) { .tt-gm-seg { grid-template-columns: repeat(4, minmax(0, 1fr)); } .tt-gm-seg button.sun { grid-column: auto; } }
  `;
  document.head.appendChild(s);
}

function mount() {
  const controls = document.querySelector(".controls");
  if (!controls || document.getElementById("ttGlobalMarkets")) return false;
  injectStyles();
  selection = loadSelection();
  const box = document.createElement("div");
  box.className = "tt-gm";
  box.id = "ttGlobalMarkets";
  box.innerHTML = `
    <p class="label" id="ttGmLabel">Global markets</p>
    <div class="tt-gm-seg" role="group" aria-labelledby="ttGmLabel">
      ${SELECTIONS.map((s) => `<button type="button" data-region="${s}" class="${s === "follow_sun" ? "sun" : ""}" aria-pressed="false">${s === "follow_sun" ? "☀ " : ""}${LABELS[s]}</button>`).join("")}
    </div>
    <div class="tt-gm-status" aria-live="polite">
      <div class="tt-gm-now"><span class="tt-gm-session" id="ttGmSession"></span><span class="tt-gm-us" id="ttGmUs"></span></div>
      <div class="tt-gm-mkts" id="ttGmMkts"></div>
      <div class="tt-gm-timbre" id="ttGmTimbre"></div>
      <div class="tt-gm-next" id="ttGmNext"></div>
    </div>`;
  const feedRow = controls.querySelector(".tt-feed-row");
  if (feedRow) feedRow.after(box); else controls.prepend(box);

  box.querySelector(".tt-gm-seg").addEventListener("click", (ev) => {
    const b = ev.target.closest("button[data-region]");
    if (!b) return;
    selection = normalizeSelection(b.dataset.region);
    try { localStorage.setItem(SELECTION_KEY, selection); } catch {}
    update(true);
  });
  update(false);
  setInterval(() => update(false), 30000);
  return true;
}

let yahooQuotes = {};
window.addEventListener("tickertone:yahooquotes", (ev) => {
  yahooQuotes = (ev.detail && ev.detail.quotes) || {};
  if (document.getElementById("ttGmMkts")) update(false);
});

// US index chips: /api/global carries ^GSPC but not the Nasdaq (^IXIC) or Dow (^DJI) cash indices,
// and before the 9:30 AM ET cash open those indices are not trading anyway. Fetch the cash indices
// plus Nasdaq-100 (NQ=F) and Dow (YM=F) futures directly, and show the futures for Nasdaq / Dow
// outside the regular session (or whenever the cash index has no live quote). S&P 500 is unchanged.
const US_EXTRA_SYMBOLS = ["^IXIC", "^DJI", "NQ=F", "YM=F"];
const US_FUTURES = { "^IXIC": "NQ=F", "^DJI": "YM=F" };
let usExtraQuotes = {};
function usProxyUrl() {
  try {
    const q = new URLSearchParams(location.search).get("proxy");
    const raw = q || localStorage.getItem("tickertone_proxy_url");
    if (raw && /^https?:\/\//i.test(raw.trim())) return raw.trim().replace(/\/+$/, "");
  } catch {}
  return DEFAULT_PROXY_URL;
}
async function pollUsExtras() {
  if (typeof fetch !== "function") return;
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 8000) : null;
  try {
    const res = await fetch(usProxyUrl() + "/api/quotes?symbols=" + encodeURIComponent(US_EXTRA_SYMBOLS.join(",")), ctrl ? { signal: ctrl.signal } : {});
    if (!res.ok) return;
    const data = await res.json();
    const next = { ...usExtraQuotes };
    for (const q of (data && data.quotes) || []) if (q && q.symbol && Number.isFinite(q.price)) next[q.symbol] = q;
    usExtraQuotes = next;
    if (document.getElementById("ttGmMkts")) update(false);
  } catch {
    // Keep the last good futures quotes; the next poll retries.
  } finally {
    if (timer) clearTimeout(timer);
  }
}
function mergedQuotes() {
  return { ...usExtraQuotes, ...yahooQuotes, ...usExtraQuotes };
}
// Returns { symbol, quote, futures } to display for a market chip.
function displayQuoteFor(m, now) {
  const all = mergedQuotes();
  const fut = US_FUTURES[m.symbol];
  const cash = all[m.symbol];
  const hasCash = cash && Number.isFinite(cash.price);
  if (fut) {
    const fq = all[fut];
    const hasFut = fq && Number.isFinite(fq.price);
    if (hasFut && (usSessionState(now) !== "us_regular" || !hasCash)) return { symbol: fut, quote: fq, futures: true };
  }
  return { symbol: m.symbol, quote: cash, futures: false };
}
if (typeof window !== "undefined") {
  pollUsExtras();
  setInterval(pollUsExtras, 30000);
}

function feedLabel() {
  const on = document.querySelector("#feedSeg button.on");
  return on ? (on.dataset.feed === "live" ? "live" : "sim") : "unknown";
}

function update(announce) {
  const now = new Date();
  const r = resolveListening(selection, now);
  const prevRegion = current && current.region;
  current = r;
  document.querySelectorAll("#ttGlobalMarkets button[data-region]").forEach((b) => {
    const on = b.dataset.region === selection;
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", on ? "true" : "false");
  });
  const sess = document.getElementById("ttGmSession");
  if (sess) sess.textContent = (selection === "follow_sun" ? "Following the sun · " : "Listening to · ") + r.sessionName;
  const us = document.getElementById("ttGmUs");
  if (us) {
    const st = usSessionState(now);
    const txt = { us_regular: "US Regular · 9:30 AM–4:00 PM ET", us_premarket: "US Pre-Market · 4:00–9:30 AM ET", us_after_hours: "US After-Hours · 4:00–8:00 PM ET", closed: "US closed now" }[st];
    us.textContent = txt + " · " + formatEt(now);
  }
  const mk = document.getElementById("ttGmMkts");
  if (mk) {
    const a = activeExchanges(now);
    const openMap = { "^N225": a.tokyo, "^HSI": a.hongKong, "000001.SS": a.shanghai, "^FTSE": a.london, "^GDAXI": a.frankfurt, "^STOXX50E": a.euroStoxx, "^GSPC": a.usRegular, "^IXIC": a.usRegular, "^DJI": a.usRegular };
    mk.replaceChildren();
    // Weekend / overnight sessions list no exchanges; show US futures + 24/7 crypto live instead.
    const shown = r.markets.length ? r.markets : [{ name: "US futures", symbol: "ES=F" }, { name: "Bitcoin", symbol: "BTC-USD" }, { name: "Ether", symbol: "ETH-USD" }];
    for (const m of shown) {
      const s = document.createElement("span");
      const open = !!openMap[m.symbol];
      s.className = "tt-gm-mkt" + (open ? " open" : "");
      s.textContent = m.name;
      const sm = document.createElement("small");
      const d = displayQuoteFor(m, now);
      const q = d.quote;
      let txt = d.symbol + (d.futures ? " · futures" : open ? " · open" : "");
      if (q && Number.isFinite(q.price)) {
        const ch = Number.isFinite(q.changePct) ? q.changePct : null;
        txt += " · " + formatPrice(q.price) + (ch === null ? "" : " " + (ch > 0 ? "+" : "") + ch.toFixed(2) + "%");
        s.classList.add(ch === null || ch === 0 ? "flat" : ch > 0 ? "up" : "down");
        s.title = (d.futures ? m.name + " futures · " : "") + (q.name || m.name) + " · Yahoo Finance" + (q.marketState ? " · " + q.marketState : "");
      }
      sm.textContent = txt;
      s.appendChild(sm);
      mk.appendChild(s);
    }
  }
  const tb = document.getElementById("ttGmTimbre");
  if (tb) {
    tb.replaceChildren("Timbre: ");
    const b = document.createElement("b");
    b.textContent = r.timbre.label;
    tb.appendChild(b);
  }
  const nx = document.getElementById("ttGmNext");
  if (nx) {
    const h = nextHandoff(now);
    nx.textContent = h ? `Next handoff: ${h.name} at ${h.label}` : "";
    if (selection !== "follow_sun" && h) nx.textContent += " (Follow the Sun)";
  }
  const applied = applyTimbre(r.timbre);
  const feed = feedLabel();
  const detail = { selection, session: r.session, region: r.region, sessionName: r.sessionName, markets: r.markets, timbre: r.timbre.id, timbreApplied: applied, sunSession: r.sunSession, feed };
  window.__tickertoneGlobalMarkets = detail;
  if (announce || prevRegion !== r.region) window.dispatchEvent(new CustomEvent("tickertone:regionchange", { detail }));
  syncToMarketSwitch();
}

// Keep this card in step with the top Market Switcher, including markets this card has no
// button for (Crypto, Commodities, FX, My Sample Portfolio). Display only: no regionchange
// event is fired, so the live tape routing owned by the switcher is untouched.
const SWITCH_LABELS = { us: "US", europe: "Europe", asia: "Asia", crypto: "Crypto", commodities: "Commodities", fx: "FX", portfolio: "My Sample Portfolio" };
let switchQuoteMap = {};
let chipsOverridden = false;
function syncToMarketSwitch() {
  const ms = typeof window !== "undefined" ? window.__tickertoneMarketSwitch : null;
  if (!ms || !ms.market || !document.getElementById("ttGlobalMarkets")) return;
  const m = ms.market;
  const label = m === "portfolio" ? (ms.label || SWITCH_LABELS.portfolio) : (SWITCH_LABELS[m] || ms.label || m);
  const hasButton = ["us", "europe", "asia"].includes(m);
  document.querySelectorAll("#ttGlobalMarkets button[data-region]").forEach((b) => {
    const on = hasButton ? b.dataset.region === m : false;
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", on ? "true" : "false");
  });
  const sess = document.getElementById("ttGmSession");
  if (sess) sess.textContent = "Listening to · " + label;
  for (const q of ms.quotes || []) if (q && q.symbol) switchQuoteMap[q.symbol] = q;
  const mk = document.getElementById("ttGmMkts");
  if (hasButton && chipsOverridden) {
    // Returning from Crypto / Commodities / FX / Portfolio: rebuild the card's own market chips.
    chipsOverridden = false;
    update(false);
    return;
  }
  if (mk && !hasButton) {
    chipsOverridden = true;
    mk.replaceChildren();
    const list = (ms.quotes && ms.quotes.length ? ms.quotes : (ms.symbols || []).map((sym) => ({ symbol: sym, ...(switchQuoteMap[sym] || {}) })));
    for (const q of list.slice(0, 10)) {
      const s = document.createElement("span");
      const open = String(q.marketState || "").toLowerCase() === "open";
      s.className = "tt-gm-mkt" + (open ? " open" : "");
      s.textContent = q.name && q.name !== q.symbol ? q.name.trim() : q.symbol;
      const sm = document.createElement("small");
      let txt = q.symbol + (open ? " · open" : "");
      if (Number.isFinite(q.price)) {
        const ch = Number.isFinite(q.changePct) ? q.changePct : null;
        txt += " · " + formatPrice(q.price) + (ch === null ? "" : " " + (ch > 0 ? "+" : "") + ch.toFixed(2) + "%");
        s.classList.add(ch === null || ch === 0 ? "flat" : ch > 0 ? "up" : "down");
      }
      sm.textContent = txt;
      s.appendChild(sm);
      mk.appendChild(s);
    }
  }
  const nx = document.getElementById("ttGmNext");
  if (nx && !hasButton) nx.textContent = "Switched from the Market Switcher at the top";
  window.__tickertoneGlobalMarkets = { ...window.__tickertoneGlobalMarkets, marketSwitch: m, displayLabel: label };
}
if (typeof window !== "undefined") {
  window.addEventListener("tickertone:marketswitch", () => {
    const ms = window.__tickertoneMarketSwitch;
    if (ms && ["us", "europe", "asia"].includes(ms.market) && selection !== ms.market) {
      // Mirror the regional choice so the card's own state matches too.
      selection = ms.market;
      try { localStorage.setItem(SELECTION_KEY, selection); } catch {}
      update(false);
      return;
    }
    syncToMarketSwitch();
  });
}

setInterval(syncExtrasToSolo, 120);

function whenReady() {
  let tries = 0;
  const tick = () => {
    if (mount()) {
      update(false);
      document.addEventListener("click", (e) => { if (e.target.closest && e.target.closest("#feedSeg")) setTimeout(() => update(false), 50); });
      // The engine (and its analyser) only exists after Play; splice the timbre chain in then.
      document.addEventListener("click", (e) => {
        if (e.target.closest && e.target.closest("#playBtn")) {
          let n = 0;
          const wait = () => {
            if (window.__tickertone && window.__tickertone.engine) { if (current) { if (chain) chain.region = null; applyTimbre(current.timbre); } return; }
            if (++n < 40) setTimeout(wait, 100);
          };
          setTimeout(wait, 100);
        }
      });
      return;
    }
    if (++tries > 200) return;
    setTimeout(tick, 50);
  };
  tick();
}
if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", whenReady);
  else whenReady();
}
