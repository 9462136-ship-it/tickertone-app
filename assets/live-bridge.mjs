import { sanitizeProxyUrl } from "./global-markets-core.mjs?v=20261219b";
import {
  globalUrl, quotesUrl, fetchJson, indexQuotes, quotesToMap, isAlpacaSymbol, overlayYahoo,
} from "./yahoo-live.mjs?v=20261219b";

// TickerTone Live-vs-Simulated Frontend Bridge
// Zero secrets in browser code. Connects to the separately hosted tickertone-proxy
// via WebSocket (/ws) with automatic SSE (/events) and Simulated fallback.
// Configure proxy URL via ?proxy=https://your-proxy-host or localStorage("tickertone_proxy_url").

const STORAGE_URL_KEY = "tickertone_proxy_url";
const STORAGE_MODE_KEY = "tickertone_feed_mode";
const DEFAULT_PROXY_URL = "https://tickertone-proxy.onrender.com";

function clearStoredProxy() {
  try { localStorage.removeItem(STORAGE_URL_KEY); } catch {}
}

function resolveProxyUrl() {
  const params = new URLSearchParams(window.location.search);
  const fromQuery = params.get("proxy");
  if (fromQuery) {
    const q = sanitizeProxyUrl(fromQuery);
    if (!q.replaced) {
      try { localStorage.setItem(STORAGE_URL_KEY, q.url); } catch {}
      return q.url;
    }
    // Bad ?proxy= value: ignore it and drop any stale stored URL too.
    clearStoredProxy();
    return DEFAULT_PROXY_URL;
  }
  try {
    const saved = localStorage.getItem(STORAGE_URL_KEY);
    if (saved !== null) {
      const r = sanitizeProxyUrl(saved);
      if (r.replaced || !saved.trim()) {
        // Stale/malformed/.invalid value (e.g. https://tickertone-proxy.invalid): reset to the Render proxy.
        try { localStorage.setItem(STORAGE_URL_KEY, DEFAULT_PROXY_URL); } catch {}
        return DEFAULT_PROXY_URL;
      }
      return r.url;
    }
  } catch {}
  return DEFAULT_PROXY_URL;
}

function toWsUrl(httpUrl) {
  return httpUrl.replace(/^http:/i, "ws:").replace(/^https:/i, "wss:") + "/ws";
}

function injectStyles() {
  if (document.getElementById("tt-live-bridge-css")) return;
  const style = document.createElement("style");
  style.id = "tt-live-bridge-css";
  style.textContent = `
    .tt-feed-row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between; margin-bottom: 12px; padding-bottom: 12px; border-bottom: 1px solid rgba(255,255,255,0.08); }
    .tt-feed-badge { font-size: 11px; letter-spacing: 0.04em; text-transform: uppercase; padding: 4px 9px; border-radius: 999px; background: rgba(255,255,255,0.07); color: #cfd6de; border: 1px solid rgba(255,255,255,0.12); }
    .tt-feed-badge.live { background: rgba(126, 200, 227, 0.16); color: #9de1f7; border-color: rgba(126, 200, 227, 0.45); }
    .tt-feed-badge.warn { background: rgba(224, 195, 106, 0.16); color: #f0d78a; border-color: rgba(224, 195, 106, 0.45); }
    .tt-proxy-input { width: 100%; margin-top: 6px; padding: 6px 8px; border-radius: 6px; border: 1px solid rgba(255,255,255,0.14); background: rgba(16,20,26,0.85); color: #e8edf2; font-size: 12px; }
  `;
  document.head.appendChild(style);
}

export function mountLiveToggle() {
  injectStyles();
  const controls = document.querySelector(".controls");
  if (!controls || document.getElementById("feedSeg")) return;

  let proxyUrl = resolveProxyUrl();
  // Default to Live whenever a proxy URL is available, unless the visitor
  // explicitly chose Simulated (saved "sim" or ?mode=sim).
  let savedMode = null;
  try { savedMode = localStorage.getItem(STORAGE_MODE_KEY); } catch {}
  const modeParam = new URLSearchParams(window.location.search).get("mode");
  let feedMode = proxyUrl ? "live" : "sim";
  if (savedMode === "sim") feedMode = "sim";
  if (savedMode === "live" && proxyUrl) feedMode = "live";
  if (modeParam === "sim") feedMode = "sim";
  if (modeParam === "live" && proxyUrl) feedMode = "live";

  let ws = null;
  let sse = null;
  let reconnectTimer = null;
  let liveConnected = false;

  const wrapper = document.createElement("div");
  wrapper.className = "tt-feed-row";
  wrapper.innerHTML = `
    <div style="flex:1; min-width: 180px;">
      <p class="label">Market feed</p>
      <div class="seg" id="feedSeg">
        <button type="button" data-feed="sim" class="on">Simulated</button>
        <button type="button" data-feed="live">Live Tape</button>
      </div>
    </div>
    <span class="tt-feed-badge" id="feedBadge">Simulated</span>
    <input class="tt-proxy-input" id="proxyUrlInput" type="url" placeholder="Proxy URL (e.g. https://tickertone-proxy.onrender.com)" value="${proxyUrl}" aria-label="Live proxy URL" />
  `;
  controls.prepend(wrapper);

  const badge = wrapper.querySelector("#feedBadge");
  const seg = wrapper.querySelector("#feedSeg");
  const urlInput = wrapper.querySelector("#proxyUrlInput");

  function syncHeader() {
    const eyebrow = document.querySelector(".eyebrow");
    if (!eyebrow) return;
    let text;
    if (feedMode !== "live") text = "Market-music sonification · simulated tape";
    else {
      const b = (badge?.textContent || "").toLowerCase();
      if (b.startsWith("live")) text = "Market-music sonification · live tape";
      else if (b.startsWith("standby")) text = "Market-music sonification · live tape · standby";
      else if (b.startsWith("fallback")) text = "Market-music sonification · simulated tape";
      else text = "Market-music sonification · live tape · connecting";
    }
    if (eyebrow.textContent !== text) eyebrow.textContent = text;
    eyebrow.dataset.feed = feedMode;
    syncTapeCopy();
  }

  // Status line (#eventLine) and footer copy: say "live tape" while the Live Tape feed is
  // selected and not in fallback; restore the app's own "simulated tape" wording otherwise.
  const originals = new WeakMap();
  function liveCopyActive() {
    if (feedMode !== "live") return false;
    return !(badge?.textContent || "").toLowerCase().startsWith("fallback");
  }
  function toLiveCopy(t) {
    return t
      .replace(/Listening room open\. Simulated tape is driving the ensemble\./, "Listening room open. Live Alpaca tape is driving the ensemble.")
      .replace(/Simulated regular-session tape\./, "Live tape (Alpaca).")
      .replace(/simulated tape only/, "live Alpaca tape")
      .replace(/[Ss]imulated tape/g, (m) => (m[0] === "S" ? "Live tape" : "live tape"));
  }
  function syncTapeCopy() {
    const live = liveCopyActive();
    for (const el of [document.getElementById("eventLine"), document.querySelector("footer.foot")]) {
      if (!el) continue;
      const cur = el.textContent || "";
      if (live) {
        const next = toLiveCopy(cur);
        if (next !== cur) {
          if (!originals.has(el) || !/simulated/i.test(cur)) originals.set(el, cur);
          el.textContent = next;
        }
      } else if (/live tape|live alpaca tape/i.test(cur)) {
        // Left Live mode: put the simulated wording back where we replaced it.
        el.textContent = cur
          .replace(/Listening room open\. Live Alpaca tape is driving the ensemble\./, "Listening room open. Simulated tape is driving the ensemble.")
          .replace(/Live tape \(Alpaca\)\./, "Simulated regular-session tape.")
          .replace(/live Alpaca tape/, "simulated tape only")
          .replace(/[Ll]ive tape/g, (m) => (m[0] === "L" ? "Simulated tape" : "simulated tape"));
      }
    }
  }
  let copyObserver = null;
  function watchTapeCopy() {
    if (copyObserver || typeof MutationObserver === "undefined") return;
    const targets = [document.getElementById("eventLine"), document.querySelector("footer.foot")].filter(Boolean);
    if (!targets.length) { setTimeout(watchTapeCopy, 200); return; }
    copyObserver = new MutationObserver(() => syncTapeCopy());
    for (const t of targets) copyObserver.observe(t, { childList: true, characterData: true, subtree: true });
    syncTapeCopy();
  }

  function setBadge(text, cls = "") {
    if (badge) {
      badge.textContent = text;
      badge.className = "tt-feed-badge" + (cls ? " " + cls : "");
    }
    syncHeader();
  }

  function markFeed(mode) {
    seg?.querySelectorAll("button").forEach((btn) => {
      btn.classList.toggle("on", btn.dataset.feed === mode);
    });
  }

  function getRuntime() {
    return window.__tickertone || null;
  }

  // The app only publishes window.__tickertone once Play has created the engine, so live
  // snapshots can arrive before that. Track the latest one, reflect its state on the badge
  // right away, and replay it into the runtime as soon as Play publishes it.
  let lastRawSnap = null;
  let replayTimer = null;
  function scheduleReplay() {
    if (replayTimer) return;
    replayTimer = setInterval(() => {
      const rt = getRuntime();
      if (feedMode !== "live" || !lastRawSnap) { clearInterval(replayTimer); replayTimer = null; return; }
      if (rt && rt.sim) {
        clearInterval(replayTimer); replayTimer = null;
        applyLiveSnapshot(lastRawSnap, true);
      }
    }, 250);
  }

  // ---- Yahoo Finance overlay: global indices / commodities / FX / 24-7 crypto ----
  // Alpaca IEX stays the primary Live Tape for US stocks; Yahoo quotes are layered on for
  // non-Alpaca portfolio symbols (investments ON) or the followed region's indices (OFF).
  let yahooQuotes = {};
  let yahooTimer = null;
  let yahooLastAt = 0;
  let yahooError = null;
  const YAHOO_POLL_MS = 15000;

  function investmentsOn() {
    return !!(window.__tickertoneInvestments && window.__tickertoneInvestments.mode === "favorites");
  }
  function portfolioTickers() {
    const p = window.__tickertonePortfolio;
    return p && Array.isArray(p.tickers) ? p.tickers : [];
  }
  function marketSwitch() {
    const m = window.__tickertoneMarketSwitch;
    return m && m.market ? m : null;
  }
  function regionInfo() {
    const ms = marketSwitch();
    if (ms && !ms.portfolio) {
      const syms = (ms.symbols || []).filter(Boolean);
      if (syms.length) return { key: "switch_" + ms.market, symbols: syms };
    }
    const g = window.__tickertoneGlobalMarkets;
    if (!g) return { key: "", symbols: [] };
    let syms = (g.markets || []).map((m) => m.symbol);
    if (!syms.length) syms = ["BTC-USD", "ETH-USD", "ES=F"]; // weekend / overnight: futures + 24/7 crypto
    const key = g.region || g.session || "";
    // US pre-market / regular session: Alpaca IEX drives the tape untouched.
    if (key === "us_pre" || key === "us_regular") return { key, symbols: [] };
    return { key, symbols: syms };
  }

  async function pollYahoo() {
    if (feedMode !== "live") return;
    try {
      const g = await fetchJson(globalUrl(proxyUrl, "all"), { timeoutMs: 8000 });
      const map = indexQuotes(g);
      const extra = portfolioTickers().filter((t) => t && !map[t]);
      if (extra.length) {
        try { Object.assign(map, quotesToMap(await fetchJson(quotesUrl(proxyUrl, extra.slice(0, 10)), { timeoutMs: 8000 }))); } catch {}
      }
      yahooQuotes = map;
      yahooLastAt = Date.now();
      yahooError = null;
      window.__tickertoneYahooQuotes = { quotes: { ...map }, updatedAt: yahooLastAt, global: g };
      window.dispatchEvent(new CustomEvent("tickertone:yahooquotes", { detail: window.__tickertoneYahooQuotes }));
      if (lastRawSnap) applyLiveSnapshot(lastRawSnap, true);
    } catch (e) {
      yahooError = String(e && e.message || e);
    }
  }
  function startYahoo() {
    stopYahoo();
    pollYahoo();
    yahooTimer = setInterval(pollYahoo, YAHOO_POLL_MS);
  }
  function stopYahoo() {
    if (yahooTimer) { clearInterval(yahooTimer); yahooTimer = null; }
  }
  window.addEventListener("tickertone:portfoliochange", () => { if (feedMode === "live") pollYahoo(); });
  window.addEventListener("tickertone:investmentsmode", () => { if (lastRawSnap && feedMode === "live") applyLiveSnapshot(lastRawSnap, true); });
  window.addEventListener("tickertone:regionchange", () => { if (lastRawSnap && feedMode === "live") applyLiveSnapshot(lastRawSnap, true); });
  window.addEventListener("tickertone:marketswitch", () => { if (lastRawSnap && feedMode === "live") applyLiveSnapshot(lastRawSnap, true); });

  function applyLiveSnapshot(alpacaSnap, replay = false) {
    if (!replay) lastRawSnap = alpacaSnap;
    const on = investmentsOn();
    const reg = regionInfo();
    const ov = overlayYahoo(alpacaSnap, { portfolio: portfolioTickers(), investmentsOn: on, quotes: yahooQuotes, regionSymbols: reg.symbols, regionKey: reg.key });
    let rawSnap = ov.snap;
    const msNow = marketSwitch();
    // While a newly selected market's first live read is still loading, keep the current regime
    // instead of briefly forcing "sideways".
    if (msNow && msNow.pending && rawSnap) {
      const keep = (getRuntime() && getRuntime().engine && getRuntime().engine.snapshot && getRuntime().engine.snapshot.regime) || rawSnap.regime;
      rawSnap = { ...rawSnap, regime: keep, marketSwitch: msNow.market };
    } else
    if (msNow && msNow.regime && rawSnap && ["bullish", "sideways", "falling", "overnight"].includes(msNow.regime) && !investmentsOn() === !msNow.portfolio) {
      rawSnap = { ...rawSnap, regime: msNow.regime, marketSwitch: msNow.market };
    } else if (msNow && msNow.regime && rawSnap && msNow.portfolio && ["bullish", "sideways", "falling", "overnight"].includes(msNow.regime)) {
      rawSnap = { ...rawSnap, regime: msNow.regime, marketSwitch: msNow.market };
    }
    if (msNow && rawSnap && !msNow.pending && Number.isFinite(msNow.changePct)) {
      const disp = Number.isFinite(msNow.dispersion) ? msNow.dispersion : Math.abs(msNow.changePct) * 0.5;
      const motion = Math.min(1, Math.abs(msNow.changePct) / 2.5) * 0.6 + Math.min(1, disp / 2) * 0.4;
      const baseAtr = Number.isFinite(rawSnap.atr) ? rawSnap.atr : 1.15;
      const baseVix = Number.isFinite(rawSnap.vix) ? rawSnap.vix : 15.4;
      rawSnap = { ...rawSnap, atr: baseAtr * 0.45 + (0.7 + motion * 2.8) * 0.55, vix: baseVix * 0.45 + (12 + motion * 22) * 0.55, marketChangePct: msNow.changePct };
    }
    window.__tickertoneYahooOverlay = { applied: ov.applied, investmentsOn: on, region: reg.key, quotesAt: yahooLastAt, error: yahooError };
    const rt = getRuntime();
    if (!rt || !rt.sim) {
      const src0 = rawSnap.source && rawSnap.source !== "unconfigured" ? rawSnap.source : "proxy";
      setBadge(rawSnap.live ? `Live · ${src0}` : `Standby · ${src0}`, rawSnap.live ? "live" : "warn");
      scheduleReplay();
      return;
    }

    // Merge user's local mixer state (mute/solo/fader) onto live server desks
    const localDesks = rt.sim.mixer;
    let anySolo = false;
    if (localDesks) {
      for (const m of localDesks.values()) {
        if (m.solo) { anySolo = true; break; }
      }
    }
    const mergedDesks = (rawSnap.desks || []).map((d) => {
      const m = localDesks?.get(d.id) || { muted: false, solo: false, fader: 0.82 };
      const audible = m.solo || (!m.muted && !anySolo);
      return {
        ...d,
        muted: m.muted,
        solo: m.solo,
        fader: m.fader,
        level: audible ? d.conviction * m.fader : 0,
      };
    });
    const firing = mergedDesks.filter((d) => d.firing && !d.muted);
    const lead = firing.slice().sort((a, b) => b.conviction - a.conviction)[0] || null;
    const snap = {
      ...rawSnap,
      desks: mergedDesks,
      firingCount: firing.length,
      leadDeskId: lead ? lead.id : null,
    };

    // Push into simulator listeners so both Web Audio engine & UI readouts update identically
    rt.sim.paused = true;
    rt.sim.ttLiveSnap = snap; // paused sim ticks re-emit the live snapshot instead of the simulated one
    for (const listener of rt.sim.listeners) {
      try { listener(snap); } catch {}
    }
    const src = rawSnap.source && rawSnap.source !== "unconfigured" ? rawSnap.source : "proxy";
    setBadge(rawSnap.live ? `Live · ${src}` : `Standby · ${src}`, rawSnap.live ? "live" : "warn");
  }

  function disconnectLive() {
    stopYahoo();
    liveConnected = false;
    lastRawSnap = null;
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    { const rt0 = getRuntime(); if (rt0 && rt0.sim) rt0.sim.ttLiveSnap = null; }
    if (ws) { try { ws.close(); } catch {} ws = null; }
    if (sse) { try { sse.close(); } catch {} sse = null; }
    const rt = getRuntime();
    if (rt?.sim) rt.sim.paused = false;
  }

  function fallbackToSim(reason) {
    disconnectLive();
    feedMode = "sim";
    markFeed("sim");
    setBadge(`Fallback: Sim`, "warn");
    const rt = getRuntime();
    if (rt?.sim) {
      rt.sim.paused = false;
      rt.sim.lastEvent = `Live proxy unavailable (${reason}) — running simulated tape`;
    }
  }

  function connectSse(baseUrl) {
    try {
      sse = new EventSource(baseUrl + "/events");
      sse.onmessage = (ev) => {
        liveConnected = true;
        try { applyLiveSnapshot(JSON.parse(ev.data)); } catch {}
      };
      sse.onerror = () => {
        if (!liveConnected) fallbackToSim("unreachable");
      };
    } catch {
      fallbackToSim("SSE failed");
    }
  }

  function connectLive() {
    disconnectLive();
    const typed = (urlInput?.value || proxyUrl || "").trim();
    const checked = sanitizeProxyUrl(typed);
    proxyUrl = checked.url;
    if (urlInput && urlInput.value.trim().replace(/\/+$/, "") !== proxyUrl) urlInput.value = proxyUrl;
    try { localStorage.setItem(STORAGE_URL_KEY, proxyUrl); } catch {}
    setBadge("Connecting...", "warn");
    startYahoo();

    try {
      ws = new WebSocket(toWsUrl(proxyUrl));
      const openTimeout = setTimeout(() => {
        if (!liveConnected && ws) {
          try { ws.close(); } catch {}
          connectSse(proxyUrl);
        }
      }, 4000);

      ws.onmessage = (ev) => {
        clearTimeout(openTimeout);
        liveConnected = true;
        try { applyLiveSnapshot(JSON.parse(ev.data)); } catch {}
      };
      ws.onerror = () => {
        clearTimeout(openTimeout);
        if (!liveConnected) connectSse(proxyUrl);
      };
      ws.onclose = () => {
        clearTimeout(openTimeout);
        if (feedMode === "live" && liveConnected) {
          liveConnected = false;
          setBadge("Reconnecting...", "warn");
          reconnectTimer = setTimeout(connectLive, 3000);
        }
      };
    } catch {
      connectSse(proxyUrl);
    }
  }

  seg?.addEventListener("click", (ev) => {
    const btn = ev.target.closest("button");
    const next = btn?.dataset.feed;
    if (!next) return;
    feedMode = next;
    try { localStorage.setItem(STORAGE_MODE_KEY, next); } catch {}
    markFeed(next);
    if (next === "live") {
      connectLive();
    } else {
      disconnectLive();
      setBadge("Simulated");
    }
  });

  urlInput?.addEventListener("change", () => {
    proxyUrl = sanitizeProxyUrl(urlInput.value).url;
    urlInput.value = proxyUrl;
    try { localStorage.setItem(STORAGE_URL_KEY, proxyUrl); } catch {}
    if (feedMode === "live") connectLive();
  });

  markFeed(feedMode);
  watchTapeCopy();
  if (urlInput) urlInput.value = proxyUrl;
  if (feedMode === "live") connectLive();
  else setBadge("Simulated");
  syncHeader();
  // If Live never produces data (proxy hung), don't leave the badge on CONNECTING forever.
  if (feedMode === "live") {
    setTimeout(() => {
      if (feedMode === "live" && !liveConnected && /connecting/i.test(badge?.textContent || "")) {
        fallbackToSim("no response");
      }
    }, 15000);
  }
}

// Auto-mount once TickerTone renders its control panel
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => setTimeout(mountLiveToggle, 50));
} else {
  setTimeout(mountLiveToggle, 50);
}
