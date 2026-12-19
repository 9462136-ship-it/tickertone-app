// TickerTone live Yahoo Finance helpers (pure + small fetch wrapper). No secrets; reads the public Render proxy.
// Used by portfolio-picker.mjs (symbol / company-name autofill) and live-bridge.mjs (global + multi-asset quotes).

export const DEFAULT_PROXY_URL = "https://tickertone-proxy.onrender.com";

// Plain US-listed equities/ETFs (NVDA, BRK.B, SPCX) are served by the Alpaca IEX Live Tape.
// Anything else (indices ^GSPC, futures/commodities GC=F, crypto BTC-USD, FX EURUSD=X, foreign 7203.T)
// needs the Yahoo endpoints.
export function isAlpacaSymbol(sym) {
  const s = String(sym || "").toUpperCase();
  return /^[A-Z]{1,5}(\.[A-Z])?$/.test(s);
}

export function nonAlpacaSymbols(list) {
  return (Array.isArray(list) ? list : []).filter((s) => s && !isAlpacaSymbol(s));
}

export function searchUrl(base, q) {
  return String(base || DEFAULT_PROXY_URL).replace(/\/+$/, "") + "/api/search?q=" + encodeURIComponent(String(q || "").trim());
}
export function globalUrl(base, region = "all") {
  return String(base || DEFAULT_PROXY_URL).replace(/\/+$/, "") + "/api/global?region=" + encodeURIComponent(region);
}
export function quotesUrl(base, symbols) {
  return String(base || DEFAULT_PROXY_URL).replace(/\/+$/, "") + "/api/quotes?symbols=" + encodeURIComponent((symbols || []).join(","));
}

const TYPE_LABEL = { EQUITY: "Equity", ETF: "ETF", INDEX: "Index", FUTURE: "Future", CRYPTOCURRENCY: "Crypto", CURRENCY: "FX", MUTUALFUND: "Fund", OPTION: "Option" };
export function typeLabel(t) {
  const k = String(t || "").toUpperCase();
  return TYPE_LABEL[k] || (k ? k.charAt(0) + k.slice(1).toLowerCase() : "");
}

// Accept a symbol only if the portfolio validator would accept it.
export function normalizeSearchResults(payload, isValid = () => true, limit = 8) {
  const arr = Array.isArray(payload) ? payload : (payload && Array.isArray(payload.results) ? payload.results : (payload && Array.isArray(payload.quotes) ? payload.quotes : []));
  const out = [];
  for (const r of arr) {
    if (!r || typeof r !== "object") continue;
    const symbol = String(r.symbol || "").trim().toUpperCase();
    if (!symbol || !isValid(symbol) || out.some((x) => x.symbol === symbol)) continue;
    out.push({
      symbol,
      name: String(r.name || r.shortname || r.longname || "").replace(/\s+/g, " ").trim(),
      type: typeLabel(r.type || r.quoteType),
      exchange: String(r.exchange || r.exchDisp || "").trim(),
      source: "yahoo",
    });
    if (out.length >= limit) break;
  }
  return out;
}

// Static presets filtered by the typed text: instant fallback while loading / offline.
export function presetMatches(presets, q, limit = 6) {
  const t = String(q || "").trim().toLowerCase();
  if (!t) return [];
  const out = [];
  for (const g of presets || []) {
    for (const [sym, name] of g.items || []) {
      if (sym.toLowerCase().startsWith(t) || String(name).toLowerCase().includes(t)) {
        out.push({ symbol: sym, name, type: g.group.replace(/s$/, ""), exchange: "", source: "preset" });
      }
    }
  }
  return out.slice(0, limit);
}

export function mergeSuggestions(live, fallback, limit = 8) {
  const out = [];
  for (const r of [...(live || []), ...(fallback || [])]) {
    if (!out.some((x) => x.symbol === r.symbol)) out.push(r);
    if (out.length >= limit) break;
  }
  return out;
}

export async function fetchJson(url, { timeoutMs = 6000, signal } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  if (signal) signal.addEventListener("abort", () => ctl.abort(), { once: true });
  try {
    const res = await fetch(url, { signal: ctl.signal, headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// Index quotes from /api/global into a symbol -> quote map.
export function indexQuotes(globalPayload) {
  const map = {};
  const add = (arr) => { for (const q of arr || []) if (q && q.symbol && Number.isFinite(q.price)) map[q.symbol] = q; };
  if (globalPayload) {
    add(globalPayload.symbols);
    for (const r of Object.values(globalPayload.regions || {})) add(r && r.symbols);
  }
  return map;
}

export function quotesToMap(payload) {
  const map = {};
  for (const q of (payload && payload.quotes) || []) if (q && q.symbol && Number.isFinite(q.price)) map[q.symbol] = q;
  return map;
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// Convert a Yahoo quote into desk fields. Daily change drives direction (+-2% ~ full swing),
// 60s velocity adds short-term motion.
export function quoteToDesk(q) {
  if (!q || !Number.isFinite(q.price)) return null;
  const ch = Number.isFinite(q.changePct) ? q.changePct : 0;
  const vel = Number.isFinite(q.velocity60sPct) ? q.velocity60sPct : 0;
  const signal = clamp(ch / 2 + vel * 2, -1, 1);
  const conviction = clamp(0.25 + Math.abs(ch) / 4 + Math.abs(vel) * 3, 0.12, 0.98);
  return { signal, conviction, firing: Math.abs(signal) > 0.35 || Math.abs(vel) > 0.05, price: q.price, changePct: ch, marketState: q.marketState || null };
}

// Overlay Yahoo quotes onto an Alpaca live snapshot.
// - investments ON: each portfolio slot i drives desk i when its ticker has a Yahoo quote and is
//   not a plain US equity (US equities keep their Alpaca desk).
// - investments OFF: the active region's global indices (Follow the Sun) tilt the desks gently.
// Alpaca desks are otherwise left untouched.
export function overlayYahoo(snap, { portfolio = [], investmentsOn = false, quotes = {}, regionSymbols = [], regionKey = "" } = {}) {
  if (!snap || !Array.isArray(snap.desks)) return { snap, applied: [] };
  const desks = snap.desks.map((d) => ({ ...d }));
  const applied = [];
  if (investmentsOn) {
    portfolio.slice(0, desks.length).forEach((sym, i) => {
      if (!sym || isAlpacaSymbol(sym)) return;
      const qd = quoteToDesk(quotes[sym]);
      if (!qd) return;
      desks[i] = { ...desks[i], signal: qd.signal, conviction: qd.conviction, firing: qd.firing, yahoo: { symbol: sym, price: qd.price, changePct: qd.changePct } };
      applied.push({ desk: desks[i].id, slot: i + 1, symbol: sym, price: qd.price, changePct: qd.changePct });
    });
  } else if (regionSymbols.length) {
    const ds = regionSymbols.map((s) => quoteToDesk(quotes[s])).filter(Boolean);
    if (ds.length) {
      const avgSig = ds.reduce((a, d) => a + d.signal, 0) / ds.length;
      const avgConv = ds.reduce((a, d) => a + d.conviction, 0) / ds.length;
      desks.forEach((d, i) => {
        const own = quoteToDesk(quotes[regionSymbols[i % regionSymbols.length]]);
        const sig = clamp(d.signal * 0.6 + (own ? own.signal : avgSig) * 0.4, -1, 1);
        desks[i] = { ...d, signal: sig, conviction: clamp(d.conviction * 0.6 + avgConv * 0.4, 0.12, 0.98), firing: d.firing || Math.abs(sig) > 0.6 };
      });
      applied.push({ region: regionKey, symbols: regionSymbols.filter((s) => quotes[s]) });
    }
  }
  if (!applied.length) return { snap, applied };
  const firing = desks.filter((d) => d.firing && !d.muted);
  const lead = firing.slice().sort((a, b) => b.conviction - a.conviction)[0] || null;
  return { snap: { ...snap, desks, firingCount: firing.length, leadDeskId: lead ? lead.id : snap.leadDeskId ?? null, yahooOverlay: applied }, applied };
}

export function formatPrice(p) {
  if (!Number.isFinite(p)) return "";
  if (p >= 1000) return p.toLocaleString("en-US", { maximumFractionDigits: 0 });
  if (p >= 10) return p.toFixed(2);
  return p.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
}
