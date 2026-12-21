// TickerTone Live Sound Stage (3D graphic EQ) - pure helpers, unit-testable in Node.
// No DOM / Web Audio here: band mapping, smoothing, desk<->zone model, dynamic tag
// selection with damping + hysteresis, and anti-overlap tag layout.

export const F_MIN = 30;
export const F_MAX = 16000;
export const MOBILE_MAX_WIDTH = 767; // "< 768px" counts as mobile
export const VIEWS = ["3d", "ribbons", "bars"];
export const VIEW_KEY = "tickertone_sound_stage_view";
export const COLLAPSE_KEY = "tickertone_sound_stage_collapsed";

// Five frequency zones, grounded in the engine's ten desks and their registers.
export const ZONES = [
  { id: "sub", name: "Sub · Deep Bass", hz: "30–120 Hz", f0: 30, f1: 120, color: "#c4b5a0", desks: ["rates", "labor"] },
  { id: "low", name: "Low-Mid", hz: "120–500 Hz", f0: 120, f1: 500, color: "#d4a574", desks: ["energy", "macro"] },
  { id: "mid", name: "Mid · Harmony", hz: "500 Hz–2 kHz", f0: 500, f1: 2000, color: "#e8dcc8", desks: ["earnings", "breadth"] },
  { id: "high", name: "High-Mid · Lead", hz: "2–6 kHz", f0: 2000, f1: 6000, color: "#7ec8e3", desks: ["tech", "smallcap"] },
  { id: "air", name: "Air · Shimmer", hz: "6–16 kHz", f0: 6000, f1: 16000, color: "#b7a6e0", desks: ["orderflow", "biotech"] },
];

// Desk names / instruments mirror the engine's desk table (index bundle).
export const DESKS = {
  rates:     { name: "Rates & Fed", short: "Rates", full: "Rates, Credit & Fed Policy", instrument: "Organ pedals · cello drone", color: "#c4b5a0" },
  labor:     { name: "Labor Data", short: "Labor", full: "Labor & Economic Data", instrument: "Walking bass pulse", color: "#b08968" },
  energy:    { name: "Energy & Commodities", short: "Energy", full: "Energy, Weather & Commodities", instrument: "French horn · low brass", color: "#d4a574" },
  macro:     { name: "Macro & News", short: "Macro", full: "Macro & Breaking News", instrument: "Timpani roll · gong stinger", color: "#e0c36a" },
  earnings:  { name: "Earnings & Guidance", short: "Earnings", full: "Earnings & Guidance", instrument: "Grand piano chords", color: "#e8dcc8" },
  breadth:   { name: "Sector Breadth", short: "Breadth", full: "Sector Rotation & Market Breadth", instrument: "String ensemble swell", color: "#d7a0a8" },
  tech:      { name: "Tech & AI Momentum", short: "Tech & AI", full: "Tech & AI Momentum", instrument: "Synth lead · Quadra arp", color: "#7ec8e3" },
  smallcap:  { name: "Small-Cap & Space", short: "Small-Cap", full: "Small-Cap, Space & Thematic Growth", instrument: "Plucked guitar · harmonics", color: "#8fbf9f" },
  orderflow: { name: "Order Flow Tape", short: "Order Flow", full: "Order Flow, Level 2 & Options Tape", instrument: "Hi-hat · shaker ticks", color: "#9ad0c2" },
  biotech:   { name: "Biotech Catalysts", short: "Biotech", full: "Biotech & Healthcare Catalysts", instrument: "Harp · glass marimba", color: "#b7a6e0" },
};
export const DESK_IDS = Object.keys(DESKS);

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function isMobileWidth(width) {
  return Number(width) <= MOBILE_MAX_WIDTH;
}

export function defaultView(width) {
  return isMobileWidth(width) ? "bars" : "3d";
}

export function normalizeView(v) {
  return VIEWS.includes(v) ? v : null;
}

// Resolve the view: a saved explicit choice wins, otherwise the viewport default.
export function resolveView(saved, width) {
  return normalizeView(saved) || defaultView(width);
}

export function barCount(width, view) {
  if (isMobileWidth(width)) return view === "bars" ? 28 : 32;
  return 48;
}

// 0..1 log-frequency position.
export function freqToX(f) {
  return clamp(Math.log(clamp(f, F_MIN, F_MAX) / F_MIN) / Math.log(F_MAX / F_MIN), 0, 1);
}
export function xToFreq(x) {
  return F_MIN * Math.pow(F_MAX / F_MIN, clamp(x, 0, 1));
}

export function zoneIndexForFreq(f) {
  for (let i = 0; i < ZONES.length; i++) if (f < ZONES[i].f1) return i;
  return ZONES.length - 1;
}
export function zoneIndexForX(x) {
  return zoneIndexForFreq(xToFreq(x));
}
export function zoneOfDesk(deskId) {
  return ZONES.findIndex((z) => z.desks.includes(deskId));
}

// Log-spaced band edges (Hz) for n bars.
export function logBands(n, fMin = F_MIN, fMax = F_MAX) {
  const out = [];
  for (let i = 0; i <= n; i++) out.push(fMin * Math.pow(fMax / fMin, i / n));
  return out;
}

// Map a byte FFT (AnalyserNode.getByteFrequencyData) onto n log bands, 0..1.
// Each band takes the max bin in its range (peak-hold look), with slight tilt compensation.
export function fftToBands(fft, sampleRate, n, { tilt = 0.22, floor = 0.04 } = {}) {
  const bins = fft.length;
  const hzPerBin = sampleRate / 2 / bins;
  const edges = logBands(n);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let a = Math.floor(edges[i] / hzPerBin), b = Math.ceil(edges[i + 1] / hzPerBin);
    a = clamp(a, 0, bins - 1); b = clamp(Math.max(b, a + 1), 1, bins);
    let m = 0;
    for (let k = a; k < b; k++) if (fft[k] > m) m = fft[k];
    let v = m / 255;
    v = v <= floor ? 0 : (v - floor) / (1 - floor);
    v *= 1 + tilt * (i / Math.max(1, n - 1));
    out[i] = clamp(v, 0, 1);
  }
  return out;
}

// Temporal smoothing with fast attack and slower release (frame-rate independent via dt seconds).
export function smoothBands(prev, next, dt, { attack = 0.035, release = 0.16 } = {}) {
  const out = prev && prev.length === next.length ? prev : new Float32Array(next.length);
  for (let i = 0; i < next.length; i++) {
    const tau = next[i] > out[i] ? attack : release;
    const k = 1 - Math.exp(-Math.max(0, dt) / tau);
    out[i] = out[i] + (next[i] - out[i]) * k;
  }
  return out;
}

// Spatial smoothing across neighbouring bars (3-tap) for a glossy, less jagged silhouette.
export function spatialSmooth(arr, amount = 0.5) {
  const n = arr.length, out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const l = arr[Math.max(0, i - 1)], r = arr[Math.min(n - 1, i + 1)];
    out[i] = arr[i] * (1 - amount) + ((l + r) / 2) * amount;
  }
  return out;
}

// Average level of the bands inside a zone.
export function zoneEnergy(bands, zoneIdx) {
  const n = bands.length; let s = 0, c = 0;
  for (let i = 0; i < n; i++) {
    if (zoneIndexForX((i + 0.5) / n) === zoneIdx) { s += bands[i]; c++; }
  }
  return c ? s / c : 0;
}

// ---------------------------------------------------------------------------
// Dynamic tags: each of the 5 tags follows the loudest desk in its zone.
// Damping smooths desk levels; hysteresis + minimum dwell stop jittery flip-flops.
// ---------------------------------------------------------------------------
export class TagTracker {
  constructor({ margin = 0.12, dwellMs = 1400, tau = 0.45 } = {}) {
    this.margin = margin;
    this.dwellMs = dwellMs;
    this.tau = tau;
    this.level = {};
    for (const id of DESK_IDS) this.level[id] = 0;
    this.current = ZONES.map((z) => z.desks[0]);
    this.since = ZONES.map(() => -Infinity);
  }
  update(levels, dt, nowMs) {
    const k = 1 - Math.exp(-Math.max(0, dt) / this.tau);
    for (const id of DESK_IDS) {
      const v = clamp(Number(levels && levels[id]) || 0, 0, 1);
      this.level[id] += (v - this.level[id]) * k;
    }
    return ZONES.map((z, zi) => {
      const cur = this.current[zi];
      let best = cur;
      for (const d of z.desks) if (this.level[d] > this.level[best]) best = d;
      if (best !== cur) {
        const louder = this.level[best] > this.level[cur] * (1 + this.margin) + 0.004;
        const dwelled = nowMs - this.since[zi] >= this.dwellMs;
        if (louder && dwelled) { this.current[zi] = best; this.since[zi] = nowMs; }
      }
      return { zone: zi, desk: this.current[zi], level: this.level[this.current[zi]] };
    });
  }
}

// Which tag belongs to the loudest desk overall (for highlight). Returns zone index or -1.
export function loudestTag(tags) {
  let bi = -1, bv = 0.01;
  tags.forEach((t, i) => { if (t.level > bv) { bv = t.level; bi = i; } });
  return bi;
}

// ---------------------------------------------------------------------------
// Anti-overlap tag layout.
// tags: [{ anchorX, anchorY, w, h }] in px. Returns [{ x, y, leaderX }] top-left positions.
// Desktop: two staggered rows near the top. Mobile: a staircase (one row per tag).
// Horizontal overlaps within a row are pushed apart, then clamped inside the canvas.
// Positions are eased toward the target by the caller (see easeTo) for smooth motion.
// ---------------------------------------------------------------------------
export function layoutTags(tags, { width, height, mobile = false, gap = 8, top = 8 } = {}) {
  const n = tags.length;
  const rowH = Math.max(...tags.map((t) => t.h), 0);
  const rows = mobile ? tags.map((_, i) => i) : tags.map((_, i) => i % 2);
  const rowStep = mobile ? rowH + 6 : rowH + 12;
  const out = tags.map((t, i) => {
    const w = Math.min(t.w, width - 2 * gap);
    let x = t.anchorX - w / 2;
    x = clamp(x, gap, Math.max(gap, width - w - gap));
    return { x, y: top + rows[i] * rowStep, w, h: t.h, row: rows[i] };
  });
  // separate within each row, left to right, then right to left to respect bounds
  const byRow = {};
  out.forEach((o, i) => { (byRow[o.row] ||= []).push(i); });
  for (const idxs of Object.values(byRow)) {
    idxs.sort((a, b) => out[a].x - out[b].x);
    for (let k = 1; k < idxs.length; k++) {
      const p = out[idxs[k - 1]], c = out[idxs[k]];
      if (c.x < p.x + p.w + gap) c.x = p.x + p.w + gap;
    }
    for (let k = idxs.length - 1; k >= 0; k--) {
      const c = out[idxs[k]];
      const limit = k === idxs.length - 1 ? width - gap - c.w : out[idxs[k + 1]].x - gap - c.w;
      if (c.x > limit) c.x = Math.max(gap, limit);
    }
    for (let k = 1; k < idxs.length; k++) {
      const p = out[idxs[k - 1]], c = out[idxs[k]];
      if (c.x < p.x + p.w + gap) c.x = p.x + p.w + gap;
    }
  }
  out.forEach((o, i) => { o.leaderX = clamp(tags[i].anchorX, o.x + 12, o.x + o.w - 12); });
  return out;
}

export function rectsOverlap(a, b, pad = 0) {
  return a.x < b.x + b.w + pad && a.x + a.w + pad > b.x && a.y < b.y + b.h + pad && a.y + a.h + pad > b.y;
}

export function easeTo(cur, target, dt, tau = 0.18) {
  if (!Number.isFinite(cur)) return target;
  const k = 1 - Math.exp(-Math.max(0, dt) / tau);
  const v = cur + (target - cur) * k;
  return Math.abs(target - v) < 0.05 ? target : v;
}

// Should the animation loop run?
export function shouldAnimate({ open, collapsed, playing, hidden }) {
  return !!open && !collapsed && !!playing && !hidden;
}

// Frame skipping for reduced motion / low frame rates: draw every Nth frame.
export function frameInterval(reducedMotion) {
  return reducedMotion ? 1000 / 12 : 0;
}
