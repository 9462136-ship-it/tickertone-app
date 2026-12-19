// TickerTone Global Markets Listening + "Follow the Sun" (local, staged — not deployed).
// Pure session/timbre logic is exported for Node tests; DOM wiring only runs in a browser.
//
// Adds a regional market selector (Follow the Sun · Asia · Europe · US) and gives each
// region a subtle timbre by inserting a coloration chain between the engine's final
// analyser and the audio destination. The engine itself (138 BPM cap, four regimes,
// compressor/limiter) is untouched, and the chain works the same for Simulated and Live tape.
//
// Other scripts can read window.__tickertoneGlobalMarkets and listen for
// "tickertone:regionchange" ({ selection, session, region, timbre, feed }).

export const DEFAULT_PROXY_URL = "https://tickertone-proxy.onrender.com";
export const SELECTION_KEY = "tickertone_market_region";

export const SESSIONS = {
  asia: {
    id: "asia",
    region: "asia",
    name: "Asia",
    markets: [
      { name: "Tokyo", symbol: "^N225" },
      { name: "Hong Kong", symbol: "^HSI" },
      { name: "Shanghai", symbol: "000001.SS" },
    ],
  },
  europe: {
    id: "europe",
    region: "europe",
    name: "Europe",
    markets: [
      { name: "London", symbol: "^FTSE" },
      { name: "Frankfurt", symbol: "^GDAXI" },
      { name: "Euro Stoxx", symbol: "^STOXX50E" },
    ],
  },
  us_premarket: {
    id: "us_premarket",
    region: "us_pre",
    name: "US Pre-Market",
    markets: [
      { name: "S&P 500", symbol: "^GSPC" },
      { name: "Nasdaq", symbol: "^IXIC" },
      { name: "Dow", symbol: "^DJI" },
    ],
  },
  us_regular: {
    id: "us_regular",
    region: "us_regular",
    name: "US Regular",
    markets: [
      { name: "S&P 500", symbol: "^GSPC" },
      { name: "Nasdaq", symbol: "^IXIC" },
      { name: "Dow", symbol: "^DJI" },
    ],
  },
  us_after_hours: {
    id: "us_after_hours",
    region: "after_hours",
    name: "After-Hours",
    markets: [
      { name: "S&P 500", symbol: "^GSPC" },
      { name: "Nasdaq", symbol: "^IXIC" },
    ],
  },
  overnight: {
    id: "overnight",
    region: "overnight",
    name: "Overnight",
    markets: [{ name: "US futures", symbol: "ES=F" }],
  },
  weekend: {
    id: "weekend",
    region: "overnight",
    name: "Weekend · markets closed",
    markets: [],
  },
};

export const SELECTIONS = ["follow_sun", "asia", "europe", "us"];

// Subtle regional timbre. Gains are small on purpose so the core TickerTone sound stays intact.
export const TIMBRES = {
  asia: {
    id: "asia",
    label: "Crystalline · pentatonic bell shimmer",
    highpassHz: 70,
    low: { type: "lowshelf", freq: 220, gainDb: -2.5 },
    mid: { type: "peaking", freq: 2600, q: 0.9, gainDb: 1.0 },
    high: { type: "highshelf", freq: 5200, gainDb: 4.5 },
    shimmer: { delayMs: 190, feedback: 0.28, wet: 0.16, highpassHz: 2400 },
    bell: { partials: [1, 2.0, 2.99, 4.02], gains: [0.05, 0.03, 0.02, 0.012], scale: [0, 2, 4, 7, 9] },
    pulse: null,
  },
  europe: {
    id: "europe",
    label: "Warm · resonant chamber pad",
    highpassHz: 35,
    low: { type: "lowshelf", freq: 260, gainDb: 2.5 },
    mid: { type: "peaking", freq: 850, q: 1.1, gainDb: 3.0 },
    high: { type: "highshelf", freq: 6000, gainDb: -3.5 },
    shimmer: { delayMs: 90, feedback: 0.18, wet: 0.1, highpassHz: 300 },
    bell: null,
    pulse: null,
  },
  us_pre: {
    id: "us_pre",
    label: "Crisp · anticipatory pulse",
    highpassHz: 90,
    low: { type: "lowshelf", freq: 180, gainDb: -1.5 },
    mid: { type: "peaking", freq: 3200, q: 1.0, gainDb: 2.5 },
    high: { type: "highshelf", freq: 7500, gainDb: 1.5 },
    shimmer: null,
    bell: null,
    pulse: { bpm: 92, level: 0.035, bandHz: 3800 },
  },
  us_regular: {
    id: "us_regular",
    label: "Full-spectrum TickerTone",
    highpassHz: 20,
    low: { type: "lowshelf", freq: 200, gainDb: 0 },
    mid: { type: "peaking", freq: 1000, q: 1.0, gainDb: 0 },
    high: { type: "highshelf", freq: 6000, gainDb: 0 },
    shimmer: null,
    bell: null,
    pulse: null,
  },
  after_hours: {
    id: "after_hours",
    label: "Dimmed · after-hours glow",
    highpassHz: 30,
    low: { type: "lowshelf", freq: 200, gainDb: 1.0 },
    mid: { type: "peaking", freq: 1200, q: 0.8, gainDb: 0 },
    high: { type: "highshelf", freq: 5000, gainDb: -2.5 },
    shimmer: null,
    bell: null,
    pulse: null,
  },
  overnight: {
    id: "overnight",
    label: "Soft · overnight drift",
    highpassHz: 30,
    low: { type: "lowshelf", freq: 200, gainDb: 1.5 },
    mid: { type: "peaking", freq: 1200, q: 0.8, gainDb: -0.5 },
    high: { type: "highshelf", freq: 4500, gainDb: -4.0 },
    shimmer: null,
    bell: null,
    pulse: null,
  },
};

export function timbreForRegion(region) {
  return TIMBRES[region] || TIMBRES.us_regular;
}

// ---------- time helpers (DST-aware via Intl) ----------
const fmtCache = new Map();
function partsIn(date, tz) {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz, hourCycle: "h23", weekday: "short",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    });
    fmtCache.set(tz, f);
  }
  const p = {};
  for (const x of f.formatToParts(date)) p[x.type] = x.value;
  const wd = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[p.weekday];
  return { weekday: wd, minutes: (Number(p.hour) % 24) * 60 + Number(p.minute), ymd: p.year + "-" + p.month + "-" + p.day };
}

function inWindow(local, startMin, endMin, allowDays) {
  return allowDays.includes(local.weekday) && local.minutes >= startMin && local.minutes < endMin;
}

const MON_FRI = [1, 2, 3, 4, 5];

// Exchange hours in each market's own local time (lunch breaks ignored for "session active").
export function activeExchanges(date = new Date()) {
  const tk = partsIn(date, "Asia/Tokyo");
  const hk = partsIn(date, "Asia/Hong_Kong");
  const sh = partsIn(date, "Asia/Shanghai");
  const ld = partsIn(date, "Europe/London");
  const ff = partsIn(date, "Europe/Berlin");
  const ny = partsIn(date, "America/New_York");
  return {
    tokyo: inWindow(tk, 9 * 60, 15 * 60 + 30, MON_FRI),
    hongKong: inWindow(hk, 9 * 60 + 30, 16 * 60, MON_FRI),
    shanghai: inWindow(sh, 9 * 60 + 30, 15 * 60, MON_FRI),
    london: inWindow(ld, 8 * 60, 16 * 60 + 30, MON_FRI),
    frankfurt: inWindow(ff, 9 * 60, 17 * 60 + 30, MON_FRI),
    euroStoxx: inWindow(ff, 9 * 60, 17 * 60 + 30, MON_FRI),
    usPremarket: inWindow(ny, 4 * 60, 9 * 60 + 30, MON_FRI),
    usRegular: inWindow(ny, 9 * 60 + 30, 16 * 60, MON_FRI),
    usAfterHours: inWindow(ny, 16 * 60, 20 * 60, MON_FRI),
  };
}

// Follow the Sun: US Regular > US Pre-Market > Europe > Asia > US After-Hours > Overnight/Weekend.
// Later sessions in the day take over when they open, which produces the cascade
// Asia → Europe → US Pre-Market → US Regular → After-Hours → Overnight → Asia.
export function followTheSunSession(date = new Date()) {
  const a = activeExchanges(date);
  if (a.usRegular) return "us_regular";
  if (a.usPremarket) return "us_premarket";
  if (a.london || a.frankfurt || a.euroStoxx) return "europe";
  if (a.tokyo || a.hongKong || a.shanghai) return "asia";
  if (a.usAfterHours) return "us_after_hours";
  const ny = partsIn(date, "America/New_York");
  const weekendish = ny.weekday === 6 || (ny.weekday === 5 && ny.minutes >= 20 * 60) || (ny.weekday === 0 && ny.minutes < 17 * 60);
  return weekendish ? "weekend" : "overnight";
}

// US session state regardless of selection (for the Pre-Market vs Regular indicator).
export function usSessionState(date = new Date()) {
  const a = activeExchanges(date);
  if (a.usRegular) return "us_regular";
  if (a.usPremarket) return "us_premarket";
  if (a.usAfterHours) return "us_after_hours";
  return "closed";
}

export function normalizeSelection(sel) {
  return SELECTIONS.includes(sel) ? sel : "follow_sun";
}

// Resolve what the listener hears for a selection at a given time.
export function resolveListening(selection, date = new Date()) {
  const sel = normalizeSelection(selection);
  const sun = followTheSunSession(date);
  let session;
  if (sel === "follow_sun") session = sun;
  else if (sel === "asia") session = "asia";
  else if (sel === "europe") session = "europe";
  else {
    // US: follow the US clock — pre-market timbre during 4:00–9:30 AM ET on weekdays, otherwise regular.
    session = usSessionState(date) === "us_premarket" ? "us_premarket" : "us_regular";
  }
  const s = SESSIONS[session];
  return { selection: sel, session, region: s.region, sessionName: s.name, markets: s.markets, sunSession: sun, timbre: timbreForRegion(s.region) };
}

function etLabel(date) {
  return new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" }).format(date) + " ET";
}

// Next handoff: scan forward in 5-minute steps (up to 4 days) for a Follow-the-Sun change.
export function nextHandoff(date = new Date()) {
  const cur = followTheSunSession(date);
  const step = 5 * 60 * 1000;
  let t = Math.ceil(date.getTime() / step) * step;
  for (let i = 0; i < (4 * 24 * 60) / 5; i++, t += step) {
    const d = new Date(t);
    const s = followTheSunSession(d);
    if (s !== cur) return { at: d, session: s, name: SESSIONS[s].name, label: etLabel(d) };
  }
  return null;
}

export function formatEt(date = new Date()) {
  return etLabel(date);
}

// ---------- proxy URL sanitizing (shared with live-bridge) ----------
export function sanitizeProxyUrl(raw, fallback = DEFAULT_PROXY_URL) {
  if (typeof raw !== "string") return { url: fallback, replaced: raw != null && raw !== "" , reason: "not a string" };
  let s = raw.trim().replace(/\/+$/, "");
  if (!s) return { url: fallback, replaced: false, reason: "empty" };
  if (/\.invalid(?=$|[/:?#])/i.test(s) || /\.invalid$/i.test(s)) return { url: fallback, replaced: true, reason: ".invalid host" };
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = "https://" + s;
  let u;
  try { u = new URL(s); } catch { return { url: fallback, replaced: true, reason: "malformed" }; }
  const proto = u.protocol.toLowerCase();
  if (!["https:", "http:", "wss:", "ws:"].includes(proto)) return { url: fallback, replaced: true, reason: "bad protocol" };
  const host = u.hostname.toLowerCase();
  if (!host || host.endsWith(".invalid") || /\s/.test(host)) return { url: fallback, replaced: true, reason: "bad host" };
  const local = host === "localhost" || host === "127.0.0.1" || host === "[::1]";
  if ((proto === "http:" || proto === "ws:") && !local) return { url: fallback, replaced: true, reason: "insecure" };
  if (!local && !host.includes(".")) return { url: fallback, replaced: true, reason: "bad host" };
  const scheme = proto === "wss:" ? "https:" : proto === "ws:" ? "http:" : proto;
  const path = u.pathname.replace(/\/+$/, "");
  return { url: scheme + "//" + u.host + path, replaced: false, reason: "" };
}
