// TickerTone volume surge: pure helpers (parsing, cooldown, badge text, cue planning).
// No DOM or audio here so it can be unit-tested in Node.

export const SURGE_THRESHOLD = 2.5;
export const CUE_COOLDOWN_MS = 60_000;
export const GLOBAL_CUE_GAP_MS = 2_500;

// Normalize a proxy volumeSurge object. Returns null when absent/invalid.
export function parseSurge(raw) {
  if (!raw || typeof raw !== "object") return null;
  const ratio = Number(raw.ratio);
  const direction = raw.direction === "up" || raw.direction === "down" ? raw.direction : "flat";
  const active = raw.active === true && Number.isFinite(ratio) && ratio >= SURGE_THRESHOLD && !raw.stale;
  return {
    ratio: Number.isFinite(ratio) ? ratio : null,
    active,
    direction,
    vol1m: Number.isFinite(Number(raw.vol1m)) ? Number(raw.vol1m) : null,
    avgVol20m: Number.isFinite(Number(raw.avgVol20m)) ? Number(raw.avgVol20m) : null,
    ts: typeof raw.ts === "string" ? raw.ts : null,
  };
}

// Merge surges from /snapshot (tickers[] + surges[]), /api/global (symbols + regions.*.symbols)
// and /api/quotes (quotes[]) into a Map symbol -> parsed surge. Later sources override earlier.
export function collectSurges({ snapshot, global, quotes } = {}) {
  const out = new Map();
  const put = (sym, vs) => {
    const s = parseSurge(vs);
    if (!sym || !s) return;
    out.set(String(sym).toUpperCase(), s);
  };
  if (snapshot && Array.isArray(snapshot.tickers)) for (const t of snapshot.tickers) if (t) put(t.symbol, t.volumeSurge);
  if (snapshot && Array.isArray(snapshot.surges)) for (const s of snapshot.surges) if (s) put(s.symbol, { ...s, active: s.active !== false });
  const addQuotes = (arr) => { if (Array.isArray(arr)) for (const q of arr) if (q) put(q.symbol, q.volumeSurge); };
  if (global) {
    addQuotes(global.symbols);
    if (global.regions && typeof global.regions === "object") for (const r of Object.values(global.regions)) if (r) addQuotes(r.symbols);
  }
  if (quotes) addQuotes(Array.isArray(quotes) ? quotes : quotes.quotes);
  return out;
}

export function activeSurges(map) {
  return [...map.entries()].filter(([, s]) => s.active).map(([symbol, s]) => ({ symbol, ...s }));
}

// Per-ticker cooldown: a cue fires when a surge becomes active and that ticker hasn't
// sounded within cooldownMs. Tracks active state so a continuing surge doesn't re-fire
// until it has subsided and returned (and the cooldown has passed).
export class SurgeCueGate {
  constructor({ cooldownMs = CUE_COOLDOWN_MS, globalGapMs = GLOBAL_CUE_GAP_MS } = {}) {
    this.cooldownMs = cooldownMs;
    this.globalGapMs = globalGapMs;
    this.lastFired = new Map();
    this.wasActive = new Map();
    this.lastGlobal = -Infinity;
  }

  // Returns the list of surges that should sound now.
  evaluate(map, now = Date.now()) {
    const fire = [];
    for (const [symbol, s] of map.entries()) {
      const prev = this.wasActive.get(symbol) === true;
      this.wasActive.set(symbol, s.active);
      if (!s.active || prev) continue; // only on the transition into a surge
      if (s.direction !== "up" && s.direction !== "down") continue;
      const last = this.lastFired.has(symbol) ? this.lastFired.get(symbol) : -Infinity;
      if (now - last < this.cooldownMs) continue;
      if (now - this.lastGlobal < this.globalGapMs) { this.wasActive.set(symbol, false); continue; } // retry on next pass
      this.lastFired.set(symbol, now);
      this.lastGlobal = now;
      fire.push({ symbol, ...s });
    }
    // Forget tickers that disappeared so they can fire again later.
    for (const k of [...this.wasActive.keys()]) if (!map.has(k)) this.wasActive.delete(k);
    return fire;
  }
}

export function badgeText(surge) {
  if (!surge || !surge.active || !Number.isFinite(surge.ratio)) return "";
  const arrow = surge.direction === "down" ? "▼" : surge.direction === "up" ? "▲" : "◆";
  return arrow + " " + surge.ratio.toFixed(1) + "x VOL";
}

export function badgeClass(surge) {
  const dir = surge && surge.direction === "down" ? "down" : surge && surge.direction === "up" ? "up" : "flat";
  return "tt-surge-badge " + dir;
}

const midiHz = (m) => 440 * Math.pow(2, (m - 69) / 12);

// Plan a directional cue harmonized to the current chord.
// chord: MIDI notes of the current harmony (any octave). keyShift: market semitone shift.
// up   -> bright rising 3-note chime on chord tones (root, 3rd, 5th/octave) around C6.
// down -> low muted downward two-tone (5th -> root) around C3.
export function cuePlan(direction, { chord = [60, 64, 67], keyShift = 0 } = {}) {
  const pcs = [...new Set((chord && chord.length ? chord : [60, 64, 67]).map((m) => ((Math.round(m) % 12) + 12) % 12))];
  const rootPc = pcs[0];
  // chord tones ordered upward from the root
  const ordered = pcs.map((p) => (p - rootPc + 12) % 12).sort((a, b) => a - b);
  const shift = Number.isFinite(keyShift) ? keyShift : 0;
  if (direction === "down") {
    const base = 48 + rootPc + shift; // around C3
    const fifth = base + (ordered.find((x) => x >= 6 && x <= 8) ?? 7);
    return {
      direction: "down",
      notes: [
        { freq: midiHz(fifth), at: 0, dur: 0.42, peak: 0.16, type: "triangle", cutoff: 700 },
        { freq: midiHz(base), at: 0.26, dur: 0.75, peak: 0.2, type: "sine", cutoff: 480 },
      ],
      length: 1.05,
    };
  }
  const base = 84 + rootPc + shift; // around C6
  const third = ordered.find((x) => x === 3 || x === 4) ?? 4;
  const fifth = ordered.find((x) => x >= 6 && x <= 8) ?? 7;
  return {
    direction: "up",
    notes: [
      { freq: midiHz(base), at: 0, dur: 0.5, peak: 0.13, type: "sine", cutoff: 6000 },
      { freq: midiHz(base + third), at: 0.11, dur: 0.5, peak: 0.13, type: "sine", cutoff: 6000 },
      { freq: midiHz(base + fifth + (fifth < third ? 12 : 0)), at: 0.22, dur: 0.8, peak: 0.15, type: "triangle", cutoff: 7000 },
    ],
    length: 1.05,
  };
}
