// TickerTone genre / style profiles (pure data + math, no Web Audio / DOM, unit-testable in Node).
// A "style" is a coloration of the existing market-driven mix plus a small harmony-locked
// accompaniment layer. Every style still follows the live regime (bullish / sideways /
// falling / overnight) and volatility; the Circle-of-Fifths harmony itself is untouched.

export const GENRE_KEY = "tickertone_genre";
export const DEFAULT_GENRE = "auto";
export const CROSSFADE_SECONDS = 1.8;
export const REGIMES = ["bullish", "sideways", "falling", "overnight"];

export const GENRES = [
  { id: "auto", label: "Auto (Market-Driven)" },
  { id: "ambient", label: "Ambient" },
  { id: "lofi", label: "Lo-Fi Chill" },
  { id: "jazz", label: "Jazz Lounge" },
  { id: "synthwave", label: "Synthwave" },
  { id: "cinematic", label: "Cinematic / Orchestral" },
  { id: "acoustic", label: "Acoustic" },
];
export const GENRE_IDS = GENRES.map((g) => g.id);

export const REGIME_LABELS = {
  bullish: "Bullish Momentum",
  sideways: "Choppy Sideways",
  falling: "Falling Market",
  overnight: "Overnight / Pre-Market",
};

// Auto (Market-Driven): which feel the live regime engages.
export const AUTO_FEELS = {
  bullish: { id: "auto_bright", label: "Bright / Driving" },
  sideways: { id: "auto_mellow", label: "Neutral / Mellow" },
  falling: { id: "auto_dark", label: "Darker / Tense" },
  overnight: { id: "auto_nocturnal", label: "Calm / Nocturnal" },
};

export function normalizeGenre(v) {
  const s = String(v ?? "").trim().toLowerCase();
  return GENRE_IDS.includes(s) ? s : DEFAULT_GENRE;
}

export function normalizeRegime(r) {
  return REGIMES.includes(r) ? r : "sideways";
}

export function genreLabel(id) {
  const g = GENRES.find((x) => x.id === normalizeGenre(id));
  return g.label;
}

export function autoFeelForRegime(regime) {
  return AUTO_FEELS[normalizeRegime(regime)];
}

// Which audio style chain is engaged for a dropdown selection + live regime.
export function resolveStyle(genre, regime) {
  const g = normalizeGenre(genre);
  return g === "auto" ? autoFeelForRegime(regime).id : g;
}

// Human-readable "active style" line for the player UI.
export function activeStyleText(genre, regime) {
  const g = normalizeGenre(genre);
  const r = normalizeRegime(regime);
  if (g === "auto") return "Auto (Market-Driven) · now: " + AUTO_FEELS[r].label + " · " + REGIME_LABELS[r];
  return genreLabel(g) + " · reacting to " + REGIME_LABELS[r];
}

export function loadGenre(storage) {
  try { return normalizeGenre(storage && storage.getItem(GENRE_KEY)); } catch { return DEFAULT_GENRE; }
}

export function saveGenre(storage, genre) {
  const g = normalizeGenre(genre);
  try { storage && storage.setItem(GENRE_KEY, g); } catch {}
  return g;
}

// Volatility 0..1 from the snapshot (ATR + VIX), same scaling family as the engine's brightness.
export function volatilityOf(snap) {
  if (!snap) return 0.2;
  const atr = Number.isFinite(snap.atr) ? snap.atr : 1.15;
  const vix = Number.isFinite(snap.vix) ? snap.vix : 15.4;
  const a = Math.min(1, Math.max(0, (atr - 0.6) / 3.2));
  const b = Math.min(1, Math.max(0, (vix - 12) / 28));
  return Math.min(1, Math.max(0, a * 0.6 + b * 0.4));
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const lerp = (a, b, t) => a + (b - a) * t;

// Base coloration per style (regime-neutral). cutoff in Hz, shelf/peak gains in dB.
const BASE = {
  ambient:    { hp: 30,  lp: 6500, lowDb: 0.5,  midF: 900,  midDb: -0.5, highDb: -1.5, drive: 0,    chorus: 0.10, chorusMs: 18, delayMs: 380, delayFb: 0.25, echo: 0.10, level: 1.0 },
  lofi:       { hp: 90,  lp: 3200, lowDb: 2.0,  midF: 700,  midDb: 1.5,  highDb: -4.0, drive: 0.35, chorus: 0.22, chorusMs: 24, delayMs: 0,   delayFb: 0,    echo: 0,    level: 0.98 },
  jazz:       { hp: 45,  lp: 5200, lowDb: 1.0,  midF: 1200, midDb: 1.0,  highDb: -2.0, drive: 0.08, chorus: 0.06, chorusMs: 14, delayMs: 0,   delayFb: 0,    echo: 0,    level: 1.0 },
  synthwave:  { hp: 35,  lp: 9500, lowDb: 2.5,  midF: 2000, midDb: 0.5,  highDb: 2.5,  drive: 0.18, chorus: 0.28, chorusMs: 12, delayMs: 330, delayFb: 0.38, echo: 0.24, level: 1.0 },
  cinematic:  { hp: 28,  lp: 7200, lowDb: 3.0,  midF: 500,  midDb: -1.0, highDb: 0.5,  drive: 0,    chorus: 0.08, chorusMs: 30, delayMs: 520, delayFb: 0.42, echo: 0.26, level: 1.0 },
  acoustic:   { hp: 60,  lp: 7800, lowDb: -1.0, midF: 1600, midDb: 1.5,  highDb: 0.5,  drive: 0,    chorus: 0,    chorusMs: 10, delayMs: 140, delayFb: 0.12, echo: 0.06, level: 1.0 },
  auto_bright:    { hp: 30, lp: 9000, lowDb: 1.0, midF: 1800, midDb: 0.5,  highDb: 2.0,  drive: 0.06, chorus: 0.10, chorusMs: 12, delayMs: 300, delayFb: 0.25, echo: 0.10, level: 1.0 },
  auto_mellow:    { hp: 35, lp: 5600, lowDb: 0.5, midF: 900,  midDb: 0,    highDb: -1.0, drive: 0,    chorus: 0.08, chorusMs: 18, delayMs: 360, delayFb: 0.2,  echo: 0.08, level: 1.0 },
  auto_dark:      { hp: 25, lp: 3000, lowDb: 2.5, midF: 420,  midDb: 1.5,  highDb: -4.0, drive: 0.22, chorus: 0.05, chorusMs: 20, delayMs: 420, delayFb: 0.3,  echo: 0.12, level: 1.0 },
  auto_nocturnal: { hp: 30, lp: 3600, lowDb: 1.0, midF: 600,  midDb: -0.5, highDb: -3.5, drive: 0,    chorus: 0.12, chorusMs: 26, delayMs: 600, delayFb: 0.35, echo: 0.16, level: 0.96 },
};
export const STYLE_IDS = Object.keys(BASE);

// Regime colouring applied on top of every style so each genre still reacts to direction.
const REGIME_COLOR = {
  bullish:   { lpMul: 1.30, highAdd: 1.5,  lowAdd: 0,    levelMul: 1.00 },
  sideways:  { lpMul: 1.00, highAdd: 0,    lowAdd: 0,    levelMul: 1.00 },
  falling:   { lpMul: 0.68, highAdd: -2.5, lowAdd: 1.5,  levelMul: 0.98 },
  overnight: { lpMul: 0.74, highAdd: -2.0, lowAdd: 0.5,  levelMul: 0.94 },
};

// Accompaniment layer per style: instrument voice, rhythmic pattern, level.
// Patterns are 16th-note steps within a bar; each step lists chord-tone indices (into the
// current bar's voice-led chord) or "arp"/"bass"/"root".
const LAYERS = {
  ambient:    { voice: "pad",    steps: { 0: "chord" },                                  level: 0.030 },
  lofi:       { voice: "epiano", steps: { 0: "chord", 6: "chord", 10: "chord" },         level: 0.034 },
  jazz:       { voice: "epiano", steps: { 0: "chord", 7: "chord", 10: "chord" }, bass: [0, 4, 8, 12], ride: [0, 3, 4, 7, 8, 11, 12, 15], level: 0.034 },
  synthwave:  { voice: "saw",    steps: { 0: "arp", 2: "arp", 4: "arp", 6: "arp", 8: "arp", 10: "arp", 12: "arp", 14: "arp" }, level: 0.026 },
  cinematic:  { voice: "strings", steps: { 0: "chord" },                                 level: 0.036 },
  acoustic:   { voice: "pluck",  steps: { 0: "root", 2: "t0", 4: "t1", 6: "t2", 8: "t0", 10: "t1", 12: "t2", 14: "t1" }, level: 0.040 },
  auto_bright:    { voice: "saw",    steps: { 0: "arp", 2: "arp", 4: "arp", 6: "arp", 8: "arp", 10: "arp", 12: "arp", 14: "arp" }, level: 0.022 },
  auto_mellow:    { voice: "epiano", steps: { 0: "chord", 8: "chord" },                 level: 0.024 },
  auto_dark:      { voice: "strings", steps: { 0: "chord" },                            level: 0.030 },
  auto_nocturnal: { voice: "pad",    steps: { 0: "chord" },                             level: 0.022 },
};

const REGIME_LAYER = {
  bullish:   { density: 1.0,  levelMul: 1.15, octave: 0 },
  sideways:  { density: 0.7,  levelMul: 0.9,  octave: 0 },
  falling:   { density: 0.6,  levelMul: 0.95, octave: -12 },
  overnight: { density: 0.4,  levelMul: 0.7,  octave: 0 },
};

export const LAYER_MAX_LEVEL = 0.06; // hard cap: accompaniment never dominates, never adds a noise bed

// Full parameter set for one style chain under a regime and volatility.
export function styleParams(styleId, regime, volatility = 0.2) {
  const id = STYLE_IDS.includes(styleId) ? styleId : "auto_mellow";
  const r = normalizeRegime(regime);
  const vol = clamp(Number.isFinite(volatility) ? volatility : 0.2, 0, 1);
  const b = BASE[id];
  const c = REGIME_COLOR[r];
  // Volatility opens the filter and adds a little presence; calm markets sit darker.
  const lp = clamp(b.lp * c.lpMul * lerp(0.82, 1.22, vol), 900, 16000);
  return {
    style: id,
    regime: r,
    volatility: vol,
    highpassHz: b.hp,
    lowpassHz: lp,
    lowDb: clamp(b.lowDb + c.lowAdd, -12, 6),
    midHz: b.midF,
    midDb: b.midDb,
    highDb: clamp(b.highDb + c.highAdd + lerp(-0.5, 1.0, vol), -12, 6),
    drive: clamp(b.drive + (r === "falling" ? 0.08 : 0) + vol * 0.05, 0, 0.6),
    chorusWet: b.chorus,
    chorusMs: b.chorusMs,
    delayMs: b.delayMs,
    delayFeedback: b.delayFb,
    echoWet: b.delayMs ? b.echo * lerp(0.85, 1.15, vol) : 0,
    level: b.level * c.levelMul,
  };
}

// Accompaniment plan for one bar: which steps play, at what level, with regime density.
export function layerPlan(styleId, regime, volatility = 0.2) {
  const id = STYLE_IDS.includes(styleId) ? styleId : "auto_mellow";
  const r = normalizeRegime(regime);
  const vol = clamp(Number.isFinite(volatility) ? volatility : 0.2, 0, 1);
  const L = LAYERS[id];
  const rc = REGIME_LAYER[r];
  const steps = [];
  const keys = Object.keys(L.steps).map(Number).sort((a, b) => a - b);
  keys.forEach((k, i) => {
    // Thin out patterns in calmer regimes but always keep the downbeat.
    if (i > 0 && ((i * 7) % 10) / 10 >= rc.density + vol * 0.3) return;
    steps.push({ step: k, kind: L.steps[k] });
  });
  const bass = L.bass && r !== "overnight" ? L.bass.slice() : L.bass ? [0, 8] : [];
  const ride = L.ride && (r === "bullish" || r === "sideways" || vol > 0.5) ? L.ride.slice() : L.ride ? L.ride.filter((s) => s % 4 === 0) : [];
  const level = Math.min(LAYER_MAX_LEVEL, L.level * rc.levelMul * lerp(0.85, 1.25, vol));
  return { style: id, regime: r, voice: L.voice, steps, bass, ride, octave: rc.octave, level, rideLevel: level * 0.22 };
}

// Equal-power crossfade curves (no clicks, constant perceived loudness through the fade).
export function crossfadeCurves(n = 64) {
  const out = new Float32Array(n), inn = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = i / (n - 1);
    out[i] = Math.cos((x * Math.PI) / 2);
    inn[i] = Math.sin((x * Math.PI) / 2);
  }
  out[0] = 1; out[n - 1] = 0; inn[0] = 0; inn[n - 1] = 1;
  return { out, inn };
}

// Declarative crossfade plan between two style chains.
export function crossfadePlan(fromStyle, toStyle, duration = CROSSFADE_SECONDS) {
  return {
    from: fromStyle ?? null,
    to: toStyle,
    duration,
    curve: "equal-power",
    stopsPlayback: false,
    retriggersTransport: false,
  };
}
