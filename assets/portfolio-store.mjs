// TickerTone "My Portfolio" storage + validation (pure; usable in browser and Node tests).
// Up to 10 custom symbols, no login. Persisted in localStorage by portfolio-picker.mjs.

export const PORTFOLIO_KEY = "tickertone_my_portfolio";
export const MAX_TICKERS = 10;
export const DEFAULT_PORTFOLIO = ["SPCX"];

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

export function parseStored(raw) {
  if (raw == null || raw === "") return [...DEFAULT_PORTFOLIO];
  try {
    const v = JSON.parse(raw);
    return sanitizePortfolio(Array.isArray(v) ? v : v && v.tickers);
  } catch {
    return [...DEFAULT_PORTFOLIO];
  }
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
