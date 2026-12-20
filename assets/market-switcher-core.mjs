// TickerTone Market Switcher + Listen Live (pure helpers, unit-testable in Node).

export const MARKET_KEY = "tickertone_market";
export const DEFAULT_MARKET = "us";

export const MARKETS = [
  { id: "us", label: "US", region: "us", global: "us" },
  { id: "europe", label: "Europe", region: "europe", global: "europe" },
  { id: "asia", label: "Asia", region: "asia", global: "asia" },
  { id: "crypto", label: "Crypto", region: "crypto", global: null },
  { id: "commodities", label: "Commodities", region: "commodities", global: null },
  { id: "fx", label: "FX", region: "fx", global: null },
  { id: "portfolio", label: "My Sample Portfolio", region: null, global: null },
];
export const MARKET_IDS = MARKETS.map((m) => m.id);

export function normalizeMarket(v) {
  const s = String(v ?? "").trim().toLowerCase();
  return MARKET_IDS.includes(s) ? s : DEFAULT_MARKET;
}

export function marketById(id) {
  return MARKETS.find((m) => m.id === normalizeMarket(id));
}

export function loadMarket(storage) {
  try { return normalizeMarket(storage && storage.getItem(MARKET_KEY)); } catch { return DEFAULT_MARKET; }
}
export function saveMarket(storage, id) {
  const m = normalizeMarket(id);
  try { storage && storage.setItem(MARKET_KEY, m); } catch {}
  return m;
}

// Map the proxy's /api/global regime words to the engine's musical regimes.
export function musicalRegime(apiRegime, { closed = false, overnightSession = false } = {}) {
  const r = String(apiRegime || "").toLowerCase();
  if (overnightSession && (r === "static" || r === "flat" || r === "")) return "overnight";
  if (r === "up" || r === "bullish" || r === "risk_on") return "bullish";
  if (r === "down" || r === "falling" || r === "risk_off") return "falling";
  if (closed && overnightSession) return "overnight";
  return "sideways";
}

// Summarise a /api/global payload (or a /api/quotes payload for the portfolio) into one market read.
export function summarizeMarket(payload) {
  const list = payload && Array.isArray(payload.symbols) ? payload.symbols
    : payload && Array.isArray(payload.quotes) ? payload.quotes
    : Array.isArray(payload) ? payload : [];
  const quotes = list.filter((q) => q && Number.isFinite(Number(q.changePct)));
  let changePct = payload && Number.isFinite(Number(payload.changePct)) ? Number(payload.changePct) : null;
  if (changePct === null && quotes.length) changePct = quotes.reduce((a, q) => a + Number(q.changePct), 0) / quotes.length;
  let apiRegime = payload && payload.regime ? String(payload.regime) : null;
  if (!apiRegime && changePct !== null) apiRegime = changePct > 0.15 ? "up" : changePct < -0.15 ? "down" : "static";
  const open = list.some((q) => q && String(q.marketState || "").toLowerCase() === "open");
  return {
    changePct,
    apiRegime,
    open,
    symbols: list.map((q) => ({ symbol: q.symbol, name: q.name || q.symbol, price: Number(q.price), changePct: Number(q.changePct), marketState: q.marketState })),
  };
}

// Build the override consumed by live-bridge: which symbols drive the tape and which regime to play.
export function buildOverride(marketId, summary, { portfolioSymbols = [], portfolioCustomized = false } = {}) {
  const m = marketById(marketId);
  if (m.id === "portfolio") {
    const syms = (summary && summary.symbols ? summary.symbols : []).map((s) => s.symbol).filter(Boolean);
    return {
      market: "portfolio",
      label: portfolioCustomized ? "My Portfolio" : "My Sample Portfolio",
      portfolio: true,
      symbols: syms.length ? syms : portfolioSymbols.slice(),
      regime: musicalRegime(summary && summary.apiRegime),
      changePct: summary ? summary.changePct : null,
    };
  }
  return {
    market: m.id,
    label: m.label,
    portfolio: false,
    symbols: (summary && summary.symbols ? summary.symbols : []).map((s) => s.symbol).filter(Boolean),
    regime: musicalRegime(summary && summary.apiRegime),
    changePct: summary ? summary.changePct : null,
  };
}

export function endpointFor(marketId, base, portfolioSymbols = []) {
  const root = String(base || "https://tickertone-proxy.onrender.com").replace(/\/+$/, "");
  const m = marketById(marketId);
  if (m.id === "portfolio") return root + "/api/quotes?symbols=" + encodeURIComponent(portfolioSymbols.slice(0, 10).join(","));
  return root + "/api/global?region=" + encodeURIComponent(m.region);
}
