// TickerTone portfolio storage + validation (pure; usable in browser and Node tests).
// New visitors start on the untouched "My Sample Portfolio"; once they add, remove, or clear
// anything it becomes "My Portfolio". Up to 10 symbols, no login.
// Persisted in localStorage by portfolio-picker.mjs as { tickers, isCustomized }.

export const PORTFOLIO_KEY = "tickertone_my_portfolio";
export const MAX_TICKERS = 10;
export const DEFAULT_SAMPLE_PORTFOLIO = ["NVDA", "SPCX", "BAC", "TSLA", "ORCL", "QCOM", "IONQ", "CCL", "BB", "MU"];
// The previous 5-symbol starter set; visitors who never edited it move to the new starter set.
const PREVIOUS_SAMPLE = ["SPCX", "NVDA", "^GSPC", "GC=F", "BTC-USD"];
export const DEFAULT_PORTFOLIO = DEFAULT_SAMPLE_PORTFOLIO; // backward-compatible alias
// What the previous build seeded for first-time visitors (never written unless edited).
const LEGACY_SEED = ["SPCX"];

export const SAMPLE_SUBTITLE = "Try listening to this sample mix — or clear it and add up to 10 of your own stocks, indices, futures, commodities, crypto, or FX.";
export const CUSTOM_SUBTITLE = "Your picks, saved on this device. Add up to 10 stocks, indices, futures, commodities, crypto, or FX — or tap Reset sample to bring the sample mix back.";
export function portfolioTitle(isCustomized) { return isCustomized ? "My Portfolio" : "My Sample Portfolio"; }

export const PRESETS = [
  { group: "Stocks", items: [["SPCX", "SpaceX"], ["NVDA", "Nvidia"]] },
  { group: "Indices", items: [["^GSPC", "S&P 500"], ["^N225", "Nikkei"], ["^FTSE", "FTSE 100"], ["^GDAXI", "DAX"]] },
  { group: "Futures", items: [["ES=F", "S&P fut"], ["NQ=F", "Nasdaq fut"]] },
  { group: "Commodities", items: [["GC=F", "Gold"], ["SI=F", "Silver"], ["CL=F", "Crude"]] },
  { group: "Crypto", items: [["BTC-USD", "Bitcoin"], ["ETH-USD", "Ether"]] },
  { group: "FX", items: [["EURUSD=X", "EUR/USD"], ["USDJPY=X", "USD/JPY"]] },
];

const NAMES = Object.fromEntries(PRESETS.flatMap((g) => g.items));
export function assetClass(sym) {
  const s = String(sym || "");
  if (s.startsWith("^")) return "Index";
  if (/=X$/.test(s) || /^[A-Z]{3}\/[A-Z]{3}$/.test(s)) return "FX";
  if (/=F$/.test(s)) return ["GC=F", "SI=F", "CL=F", "HG=F", "NG=F", "PL=F", "ZC=F", "ZW=F", "ZS=F"].includes(s) ? "Commodity" : "Future";
  if (/^[A-Z0-9]{2,6}-USD$/.test(s)) return "Crypto";
  return "Stock";
}
export function symbolName(sym) { return NAMES[sym] || ""; } // matches the existing investments-toggle seed

// Stocks (NVDA), class shares (BRK.B), indices (^GSPC), futures (ES=F), crypto (BTC-USD).
// Allows ^ . - / = for equities, indices (^GSPC), futures/commodities (ES=F, GC=F), crypto (BTC-USD), FX (EURUSD=X, EUR/USD).
const SYMBOL_RE = /^(\^[A-Z0-9][A-Z0-9.\-]{0,12}|[A-Z0-9][A-Z0-9.\-\/]{0,12}(=[A-Z])?)$/;

export function normalizeSymbol(raw) {
  if (typeof raw !== "string") return null;
  const s = raw.trim().toUpperCase().replace(/\s+/g, "");
  if (!s || s.length > 14) return null;
  return SYMBOL_RE.test(s) ? s : null;
}

export function sanitizePortfolio(list, { fallbackToSeed = true } = {}) {
  const out = [];
  if (Array.isArray(list)) {
    for (const x of list) {
      const s = normalizeSymbol(x);
      if (s && !out.includes(s) && out.length < MAX_TICKERS) out.push(s);
    }
  }
  if (!out.length && fallbackToSeed) return [...DEFAULT_PORTFOLIO];
  return out;
}

export function sampleState() { return { tickers: [...DEFAULT_SAMPLE_PORTFOLIO], isCustomized: false }; }

function sameList(a, b) { return a.length === b.length && a.every((x, i) => x === b[i]); }

// Resolve stored localStorage text into { tickers, isCustomized }.
// - nothing stored / unreadable  -> untouched sample
// - legacy plain array (older builds): treated as customized unless it is exactly the old
//   ["SPCX"] seed or the sample itself; an empty legacy array stays empty (customized)
// - { tickers, isCustomized: true } -> kept as-is, including [] (never re-seeded)
export function parseStoredState(raw) {
  if (raw == null || raw === "") return sampleState();
  let v;
  try { v = JSON.parse(raw); } catch { return sampleState(); }
  if (Array.isArray(v)) {
    const t = sanitizePortfolio(v, { fallbackToSeed: false });
    if (sameList(t, LEGACY_SEED) || sameList(t, PREVIOUS_SAMPLE) || sameList(t, DEFAULT_SAMPLE_PORTFOLIO)) return sampleState();
    return { tickers: t, isCustomized: true };
  }
  if (v && typeof v === "object" && Array.isArray(v.tickers)) {
    if (v.isCustomized === false) return sampleState();
    return { tickers: sanitizePortfolio(v.tickers, { fallbackToSeed: false }), isCustomized: true };
  }
  return sampleState();
}

export function parseStored(raw) { return parseStoredState(raw).tickers; }

export function serializeState(state) {
  const st = state && state.isCustomized
    ? { tickers: sanitizePortfolio(state.tickers, { fallbackToSeed: false }), isCustomized: true }
    : sampleState();
  return JSON.stringify(st);
}

// Pure transitions used by the picker UI.
export function clearAll() { return { tickers: [], isCustomized: true }; }
export function resetSample() { return sampleState(); }
export function addToState(state, raw) {
  const res = addTicker(state ? state.tickers : [], raw);
  const was = !!(state && state.isCustomized);
  return { ...res, state: { tickers: res.list, isCustomized: res.ok ? true : was } };
}
export function removeFromState(state, raw) {
  const res = removeTicker(state ? state.tickers : [], raw);
  const was = !!(state && state.isCustomized);
  return { ...res, state: { tickers: res.list, isCustomized: res.ok ? true : was } };
}

export function addTicker(list, raw) {
  const cur = sanitizePortfolio(list, { fallbackToSeed: false });
  const s = normalizeSymbol(raw);
  if (!s) return { ok: false, list: cur, error: "Enter a valid symbol, e.g. NVDA, ^GSPC, ES=F, GC=F, BTC-USD or EURUSD=X." };
  if (cur.includes(s)) return { ok: false, list: cur, error: `${s} is already in your portfolio.` };
  if (cur.length >= MAX_TICKERS) return { ok: false, list: cur, error: `Portfolio is full (${MAX_TICKERS} max). Remove one to add ${s}.` };
  return { ok: true, list: [...cur, s], added: s };
}

export function removeTicker(list, raw) {
  const cur = sanitizePortfolio(list, { fallbackToSeed: false });
  const s = normalizeSymbol(raw) || String(raw || "").toUpperCase();
  return { ok: cur.includes(s), list: cur.filter((t) => t !== s), removed: s };
}

// Map portfolio tickers onto the 10 mixer desk slots (desk index 0..9).
export function mapToSlots(list, slotCount = MAX_TICKERS) {
  const cur = sanitizePortfolio(list, { fallbackToSeed: false });
  return Array.from({ length: slotCount }, (_, i) => ({ slot: i + 1, ticker: cur[i] || null }));
}
