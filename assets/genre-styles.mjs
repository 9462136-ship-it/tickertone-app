// TickerTone genre / style profiles + market character profiles (pure data + math, no Web Audio / DOM).
// 2026-12-21 rebuild: each style is now a full multi-part arrangement (keys/pads, bass, drums,
// lead accents) that plays at musical loudness while the original engine bed is ducked per style.
// Every style still follows the live Circle-of-Fifths bar harmony, regime and volatility.
// Market switching adds a per-market key centre, tempo and signature accent (see MARKETS_AUDIO).

export const GENRE_KEY = "tickertone_genre";
export const DEFAULT_GENRE = "auto";
export const CROSSFADE_SECONDS = 1.3; // ~1.0-1.5 s equal-power crossfade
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

// Colouration applied to the (ducked) engine bed per style. cutoff in Hz, shelf/peak gains in dB.
const BASE = {
  ambient:    { hp: 30,  lp: 6500, lowDb: 0.5,  midF: 900,  midDb: -0.5, highDb: -1.5, drive: 0,    chorus: 0.10, chorusMs: 18, delayMs: 380, delayFb: 0.25, echo: 0.10 },
  lofi:       { hp: 90,  lp: 3200, lowDb: 2.0,  midF: 700,  midDb: 1.5,  highDb: -4.0, drive: 0.35, chorus: 0.22, chorusMs: 24, delayMs: 0,   delayFb: 0,    echo: 0 },
  jazz:       { hp: 45,  lp: 5200, lowDb: 1.0,  midF: 1200, midDb: 1.0,  highDb: -2.0, drive: 0.08, chorus: 0.06, chorusMs: 14, delayMs: 0,   delayFb: 0,    echo: 0 },
  synthwave:  { hp: 35,  lp: 9500, lowDb: 2.5,  midF: 2000, midDb: 0.5,  highDb: 2.5,  drive: 0.18, chorus: 0.28, chorusMs: 12, delayMs: 330, delayFb: 0.38, echo: 0.24 },
  cinematic:  { hp: 28,  lp: 7200, lowDb: 3.0,  midF: 500,  midDb: -1.0, highDb: 0.5,  drive: 0,    chorus: 0.08, chorusMs: 30, delayMs: 520, delayFb: 0.42, echo: 0.26 },
  acoustic:   { hp: 60,  lp: 7800, lowDb: -1.0, midF: 1600, midDb: 1.5,  highDb: 0.5,  drive: 0,    chorus: 0,    chorusMs: 10, delayMs: 140, delayFb: 0.12, echo: 0.06 },
  auto_bright:    { hp: 30, lp: 9000, lowDb: 1.0, midF: 1800, midDb: 0.5,  highDb: 2.0,  drive: 0.06, chorus: 0.10, chorusMs: 12, delayMs: 300, delayFb: 0.25, echo: 0.10 },
  auto_mellow:    { hp: 35, lp: 5600, lowDb: 0.5, midF: 900,  midDb: 0,    highDb: -1.0, drive: 0,    chorus: 0.08, chorusMs: 18, delayMs: 360, delayFb: 0.2,  echo: 0.08 },
  auto_dark:      { hp: 25, lp: 3000, lowDb: 2.5, midF: 420,  midDb: 1.5,  highDb: -4.0, drive: 0.22, chorus: 0.05, chorusMs: 20, delayMs: 420, delayFb: 0.3,  echo: 0.12 },
  auto_nocturnal: { hp: 30, lp: 3600, lowDb: 1.0, midF: 600,  midDb: -0.5, highDb: -3.5, drive: 0,    chorus: 0.12, chorusMs: 26, delayMs: 600, delayFb: 0.35, echo: 0.16 },
};
export const STYLE_IDS = Object.keys(BASE);

// How much of the original engine bed stays under each style's arrangement.
// Full arrangements sit at 0.15-0.30 so the genre itself carries the music.
export const DRY_LEVELS = {
  ambient: 0.40,
  lofi: 0.20,
  jazz: 0.18,
  synthwave: 0.16,
  cinematic: 0.22,
  acoustic: 0.18,
  auto_bright: 0.22,
  auto_mellow: 0.26,
  auto_dark: 0.22,
  auto_nocturnal: 0.42,
};

// Regime colouring applied on top of every style so each genre still reacts to direction.
const REGIME_COLOR = {
  bullish:   { lpMul: 1.30, highAdd: 1.5,  lowAdd: 0,    levelMul: 1.00 },
  sideways:  { lpMul: 1.00, highAdd: 0,    lowAdd: 0,    levelMul: 1.00 },
  falling:   { lpMul: 0.68, highAdd: -2.5, lowAdd: 1.5,  levelMul: 0.98 },
  overnight: { lpMul: 0.74, highAdd: -2.0, lowAdd: 0.5,  levelMul: 0.94 },
};

// ---------------------------------------------------------------- arrangements
// Steps are 16th notes in a 4/4 bar. Drum patterns use "x" (hit), "X" (accent), "g" (ghost), "." (rest).
// Harmonic parts are described by role; the player voices them from the live bar chord.
const P = (s) => s.replace(/\s+/g, "").split("");

export const ARRANGEMENTS = {
  ambient: {
    family: "ambient", swing: 0, harmonyExt: "ninth",
    parts: { pad: { voice: "pad", level: 0.16 }, shimmer: { level: 0.05 }, sub: { level: 0.10 } },
    drums: {},
    space: { reverb: 0.55, delay: 0.28, delayBeats: 1.5, toneHz: 5200 },
  },
  lofi: {
    family: "lofi", swing: 0.2, harmonyExt: "ninth", wobble: true,
    parts: { keys: { voice: "rhodes", level: 0.17, hits: [[0, 1], [6, 0.7], [10, 0.85]] }, bass: { voice: "sub", level: 0.2, pattern: "lofi" } },
    drums: { kick: P("X.....x. ..x....."), rim: P("....X... ....X..."), hat: P("x.g.x.g. x.g.x.g.") },
    space: { reverb: 0.16, delay: 0.06, delayBeats: 0.75, toneHz: 3200 },
  },
  jazz: {
    family: "jazz", swing: 0.33, harmonyExt: "seventh",
    parts: { keys: { voice: "rhodes", level: 0.15, hits: [[0, 0.8], [7, 0.9], [10, 0.75], [14, 0.6]] }, bass: { voice: "upright", level: 0.24, pattern: "walk" } },
    drums: { ride: P("X..x.Xx. X..x.Xx."), brush: P("..g...g. ..g...g."), hat: P("....x... ....x...") },
    space: { reverb: 0.2, delay: 0, delayBeats: 1, toneHz: 6000 },
  },
  synthwave: {
    family: "synthwave", swing: 0, harmonyExt: "triad",
    parts: { arp: { voice: "saw", level: 0.11, rate: 1 }, bass: { voice: "synthbass", level: 0.2, pattern: "octave" }, stab: { voice: "stab", level: 0.1, hits: [[4, 0.9], [12, 1]] } },
    drums: { kick: P("X...x... X...x..."), snare: P("....X... ....X..."), hat: P("..x...x. ..x...x.") },
    space: { reverb: 0.26, delay: 0.2, delayBeats: 0.75, toneHz: 7000 },
  },
  cinematic: {
    family: "cinematic", swing: 0, harmonyExt: "triad",
    parts: { strings: { voice: "strings", level: 0.15 }, timpani: { level: 0.26 }, brass: { level: 0.1 } },
    drums: {},
    space: { reverb: 0.6, delay: 0.08, delayBeats: 2, toneHz: 4500 },
  },
  acoustic: {
    family: "acoustic", swing: 0.06, harmonyExt: "triad",
    parts: { guitar: { voice: "guitar", level: 0.17 }, bass: { voice: "acousticbass", level: 0.2, pattern: "rootfifth" } },
    drums: { cajon: P("X....... ..x....."), shaker: P("x.g.x.g. x.g.x.g.") },
    space: { reverb: 0.18, delay: 0, delayBeats: 1, toneHz: 8000 },
  },
  // Auto feels: genuinely different styles per regime.
  auto_bright: { // bright driving synth / arpeggio groove
    family: "synthwave", swing: 0, harmonyExt: "triad", bright: true,
    parts: { arp: { voice: "saw", level: 0.1, rate: 1 }, bass: { voice: "synthbass", level: 0.18, pattern: "octave" }, stab: { voice: "stab", level: 0.08, hits: [[0, 0.8], [10, 0.8]] } },
    drums: { kick: P("X...x... X...x..."), snare: P("....X... ....X..."), hat: P("x.x.x.x. x.x.x.x.") },
    space: { reverb: 0.2, delay: 0.16, delayBeats: 0.75, toneHz: 8000 },
  },
  auto_mellow: { // mellow lo-fi / electric-piano groove
    family: "lofi", swing: 0.18, harmonyExt: "ninth", wobble: true,
    parts: { keys: { voice: "rhodes", level: 0.16, hits: [[0, 1], [8, 0.8], [11, 0.6]] }, bass: { voice: "sub", level: 0.18, pattern: "lofi" } },
    drums: { kick: P("X....... ..x....."), rim: P("....X... ....X..."), hat: P("x.g.x.g. x.g.x.g.") },
    space: { reverb: 0.16, delay: 0.05, delayBeats: 0.75, toneHz: 3200 },
  },
  auto_dark: { // dark tense cinematic strings / low pulse
    family: "cinematic", swing: 0, harmonyExt: "triad", dark: true,
    parts: { strings: { voice: "strings", level: 0.15 }, timpani: { level: 0.24 }, brass: { level: 0.11 }, pulse: { level: 0.12 } },
    drums: {},
    space: { reverb: 0.55, delay: 0.06, delayBeats: 2, toneHz: 3600 },
  },
  auto_nocturnal: { // calm nocturnal ambient pads
    family: "ambient", swing: 0, harmonyExt: "ninth", nocturnal: true,
    parts: { pad: { voice: "pad", level: 0.15 }, shimmer: { level: 0.035 }, sub: { level: 0.08 } },
    drums: {},
    space: { reverb: 0.6, delay: 0.3, delayBeats: 1.5, toneHz: 3800 },
  },
};

// Regime reaction inside a manually chosen genre: density / energy of the arrangement.
const REGIME_ARR = {
  bullish:   { density: 1.0,  energy: 1.08, drums: 1.0,  bright: 1.2 },
  sideways:  { density: 0.8,  energy: 0.95, drums: 0.85, bright: 1.0 },
  falling:   { density: 0.65, energy: 0.92, drums: 0.7,  bright: 0.72 },
  overnight: { density: 0.45, energy: 0.75, drums: 0.4,  bright: 0.7 },
};

export const LAYER_MAX_LEVEL = 0.30; // per-voice peak ceiling for the arrangement (output is limiter-protected)
export const OUTPUT_CEILING_DB = -1.0;

// Legacy-compatible accompaniment plan (kept for UI/tests): describes the style's harmonic part.
export function layerPlan(styleId, regime, volatility = 0.2) {
  const id = STYLE_IDS.includes(styleId) ? styleId : "auto_mellow";
  const r = normalizeRegime(regime);
  const vol = clamp(Number.isFinite(volatility) ? volatility : 0.2, 0, 1);
  const A = ARRANGEMENTS[id];
  const rc = REGIME_ARR[r];
  const main = A.parts.keys || A.parts.pad || A.parts.strings || A.parts.arp || A.parts.guitar;
  const voice = main.voice;
  let steps;
  if (A.parts.keys) steps = A.parts.keys.hits.map(([s]) => ({ step: s, kind: "chord" }));
  else if (A.parts.arp) steps = [0, 2, 4, 6, 8, 10, 12, 14].map((s) => ({ step: s, kind: "arp" }));
  else if (A.parts.guitar) steps = [0, 2, 4, 6, 8, 10, 12, 14].map((s, i) => ({ step: s, kind: i === 0 ? "root" : "t" + (i % 3) }));
  else steps = [{ step: 0, kind: "chord" }];
  if (rc.density < 0.5 && steps.length > 2) steps = steps.filter((_, i) => i % 2 === 0);
  const bass = A.parts.bass ? (r === "overnight" ? [0, 8] : [0, 4, 8, 12]) : [];
  const ride = A.drums.ride ? A.drums.ride.map((v, i) => (v !== "." ? i : -1)).filter((i) => i >= 0) : [];
  const level = Math.min(LAYER_MAX_LEVEL, main.level * rc.energy * lerp(0.9, 1.15, vol));
  return { style: id, regime: r, voice, steps, bass, ride, octave: r === "falling" && A.family === "cinematic" ? -12 : 0, level, rideLevel: level * 0.3 };
}

// Full arrangement plan for one bar of a style under a regime + volatility.
export function arrangementPlan(styleId, regime, volatility = 0.2) {
  const id = STYLE_IDS.includes(styleId) ? styleId : "auto_mellow";
  const r = normalizeRegime(regime);
  const vol = clamp(Number.isFinite(volatility) ? volatility : 0.2, 0, 1);
  const A = ARRANGEMENTS[id];
  const rc = REGIME_ARR[r];
  const energy = rc.energy * lerp(0.92, 1.12, vol);
  const parts = {};
  for (const [k, v] of Object.entries(A.parts)) parts[k] = { ...v, level: Math.min(LAYER_MAX_LEVEL, v.level * energy) };
  // Density: thin secondary hits / hats in calm regimes; overnight drops most percussion.
  const drums = {};
  for (const [k, pat] of Object.entries(A.drums)) {
    drums[k] = pat.map((v, i) => {
      if (v === ".") return ".";
      if (r === "overnight" && i % 4 !== 0) return ".";
      if (r === "falling" && (k === "hat" || k === "shaker") && i % 4 !== 0 && i % 2 === 0) return ".";
      if (r === "sideways" && v === "g" && vol < 0.15) return ".";
      return v;
    });
  }
  const drumLevel = rc.drums * lerp(0.9, 1.1, vol);
  // Auto feels are tied to their regime; manual genres follow the live regime.
  return {
    style: id, family: A.family, regime: r, volatility: vol, swing: A.swing, wobble: !!A.wobble,
    harmonyExt: A.harmonyExt, parts, drums, drumLevel,
    brightness: rc.bright * lerp(0.9, 1.15, vol),
    space: A.space, dryLevel: DRY_LEVELS[id],
    density: rc.density,
  };
}

// Full parameter set for one style chain under a regime and volatility.
export function styleParams(styleId, regime, volatility = 0.2, { solo = false } = {}) {
  const id = STYLE_IDS.includes(styleId) ? styleId : "auto_mellow";
  const r = normalizeRegime(regime);
  const vol = clamp(Number.isFinite(volatility) ? volatility : 0.2, 0, 1);
  const b = BASE[id];
  const c = REGIME_COLOR[r];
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
    level: c.levelMul,
    // Engine bed level: ducked under full arrangements, restored to 1.0 while a desk is soloed.
    dryLevel: solo ? 1.0 : DRY_LEVELS[id],
  };
}

// ---------------------------------------------------------------- market character
// Per-market musical identity: key centre (semitones from the engine's D), tempo multiplier,
// and a signature accent voice. Live % move / volatility further bend tempo and colour.
export const MARKETS_AUDIO = {
  us:          { label: "US", keyShift: 0,   keyName: "D",  tempoMul: 1.00, accent: "pulse",   accentLevel: 0.075, scale: "major" },
  europe:      { label: "Europe", keyShift: 3,   keyName: "F",  tempoMul: 0.92, accent: "bell",    accentLevel: 0.07,  scale: "major" },
  asia:        { label: "Asia", keyShift: -2,  keyName: "C",  tempoMul: 0.96, accent: "koto",    accentLevel: 0.085, scale: "pentatonic" },
  crypto:      { label: "Crypto", keyShift: 6,   keyName: "Ab", tempoMul: 1.12, accent: "shimmer", accentLevel: 0.06,  scale: "minor" },
  commodities: { label: "Commodities", keyShift: -4,  keyName: "Bb", tempoMul: 0.88, accent: "brass",   accentLevel: 0.08,  scale: "major" },
  fx:          { label: "FX", keyShift: 5,   keyName: "G",  tempoMul: 1.05, accent: "marimba", accentLevel: 0.085, scale: "major" },
  portfolio:   { label: "My Sample Portfolio", keyShift: 2,   keyName: "E",  tempoMul: 1.00, accent: "portfolio", accentLevel: 0.075, scale: "major" },
};
export const MARKET_AUDIO_IDS = Object.keys(MARKETS_AUDIO);

// Summarise a market's own live quotes: average move, dispersion (breadth/volatility), open state.
export function marketStats(quotes) {
  const list = (Array.isArray(quotes) ? quotes : []).filter((q) => q && Number.isFinite(Number(q.changePct)));
  if (!list.length) return { count: 0, avg: null, dispersion: null, open: null, advancers: 0, decliners: 0 };
  const xs = list.map((q) => Number(q.changePct));
  const avg = xs.reduce((a, b) => a + b, 0) / xs.length;
  const dispersion = Math.sqrt(xs.reduce((a, b) => a + (b - avg) ** 2, 0) / xs.length);
  const states = list.map((q) => String(q.marketState || "").toLowerCase());
  return {
    count: xs.length, avg, dispersion,
    open: states.some((s) => s === "open" || s === "regular"),
    advancers: xs.filter((x) => x > 0.05).length,
    decliners: xs.filter((x) => x < -0.05).length,
  };
}

// Each market's OWN musical regime from its own live move (never forced to overnight just
// because another session is closed; a closed market keeps the regime of its last session move).
export function marketRegime(changePct, apiRegime) {
  const r = String(apiRegime || "").toLowerCase();
  if (Number.isFinite(changePct)) {
    if (changePct >= 0.15) return "bullish";
    if (changePct <= -0.15) return "falling";
    if (r === "up" || r === "bullish") return "bullish";
    if (r === "down" || r === "falling") return "falling";
    return "sideways";
  }
  if (r === "up" || r === "bullish" || r === "risk_on") return "bullish";
  if (r === "down" || r === "falling" || r === "risk_off") return "falling";
  return "sideways";
}

// Market-driven engine modifiers: tempo, intensity, volatility proxies.
export function marketAudioProfile(marketId, { changePct = null, dispersion = null, regime = null } = {}) {
  const id = MARKET_AUDIO_IDS.includes(marketId) ? marketId : "us";
  const m = MARKETS_AUDIO[id];
  const ch = Number.isFinite(changePct) ? changePct : 0;
  const disp = Number.isFinite(dispersion) ? dispersion : Math.abs(ch) * 0.5;
  const reg = regime || marketRegime(changePct);
  // Bigger moves and wider dispersion push tempo/energy up; quiet markets relax.
  const motion = clamp(Math.abs(ch) / 2.5, 0, 1) * 0.6 + clamp(disp / 2, 0, 1) * 0.4;
  let tempoMul = m.tempoMul * lerp(0.94, 1.14, motion);
  if (reg === "falling") tempoMul *= 0.97;
  if (reg === "overnight") tempoMul *= 0.9;
  // Portfolio: dispersion of the user's tickers drives extra energy.
  if (id === "portfolio") tempoMul *= lerp(0.98, 1.08, clamp(disp / 2.5, 0, 1));
  return {
    market: id, label: m.label, keyShift: m.keyShift, keyName: m.keyName, accent: m.accent,
    accentLevel: m.accentLevel, scale: m.scale, regime: reg, changePct: ch, dispersion: disp,
    tempoMul: clamp(tempoMul, 0.75, 1.3),
    energy: clamp(0.35 + motion * 0.65 + (reg === "bullish" ? 0.1 : 0), 0, 1),
    brightness: clamp(0.5 + ch / 3, 0.1, 1),
  };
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
