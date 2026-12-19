// TickerTone harmonic progression engine (Circle of Fifths / functional harmony).
// Pure music-theory module: no Web Audio dependency, so it can be unit tested in Node.
// Tonic is D (pitch class 2), matching the engine's original D-centered beds.

export const TONIC_PC = 2;
const NOTE_NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];

// Chord qualities: semitone offsets from the chord root.
export const QUALITIES = {
  maj: { iv: [0, 4, 7], suffix: "", family: "consonant" },
  maj7: { iv: [0, 4, 7, 11], suffix: "maj7", family: "consonant" },
  maj9: { iv: [0, 4, 7, 11, 14], suffix: "maj9", family: "consonant" },
  add9: { iv: [0, 2, 4, 7], suffix: "add9", family: "consonant" },
  "6": { iv: [0, 4, 7, 9], suffix: "6", family: "consonant" },
  min: { iv: [0, 3, 7], suffix: "m", family: "minor" },
  min7: { iv: [0, 3, 7, 10], suffix: "m7", family: "minor" },
  min9: { iv: [0, 3, 7, 10, 14], suffix: "m9", family: "minor" },
  minMaj7: { iv: [0, 3, 7, 11], suffix: "m(maj7)", family: "dissonant" },
  sus4: { iv: [0, 5, 7], suffix: "sus4", family: "open" },
  "9sus4": { iv: [0, 2, 5, 7, 10], suffix: "9sus4", family: "open" },
  "13sus4": { iv: [0, 5, 7, 10, 14, 21], suffix: "13sus4", family: "open" },
  m7b5: { iv: [0, 3, 6, 10], suffix: "m7b5", family: "dissonant" },
  dim7: { iv: [0, 3, 6, 9], suffix: "dim7", family: "dissonant" },
  "7b9": { iv: [0, 4, 7, 10, 13], suffix: "7b9", family: "dissonant" },
  "7alt": { iv: [0, 4, 8, 10, 13, 15], suffix: "7alt", family: "dissonant" },
  maj7sharp5: { iv: [0, 4, 8, 11], suffix: "maj7#5", family: "dissonant" },
};

// root = semitones above the tonic D.
const C = (roman, root, quality) => ({ roman, root, quality });

export const PROGRESSIONS = {
  // Positive / uptrend / breakout: uplifting, ascending/descending Circle-of-Fifths motion.
  positive: [
    {
      name: "I–V–vi–IV (pop circle)",
      chords: [C("Imaj9", 0, "maj9"), C("V", 7, "maj"), C("vi7", 9, "min7"), C("IVmaj7", 5, "maj7")],
    },
    {
      name: "I–IV–V–I (ascending-fifths cadence)",
      chords: [C("Imaj7", 0, "maj7"), C("IVmaj9", 5, "maj9"), C("Vadd9", 7, "add9"), C("I6", 0, "6")],
    },
    {
      name: "iii–vi–ii–Vsus–V (Circle-of-Fifths turnaround resolving to I)",
      chords: [C("iii7", 4, "min7"), C("vi7", 9, "min7"), C("ii9", 2, "min9"), C("V7sus4", 7, "9sus4"), C("Vadd9", 7, "add9")],
    },
  ],
  // Sideways / calm / overnight: gentle open modal-jazz 4-bar loops that keep breathing.
  calm: [
    {
      name: "Imaj7–IVmaj7–ii9–V13sus4",
      chords: [C("Imaj7", 0, "maj7"), C("IVmaj7", 5, "maj7"), C("ii9", 2, "min9"), C("V13sus4", 7, "13sus4")],
    },
    {
      name: "Imaj9–vi7–IVmaj7–Vsus4",
      chords: [C("Imaj9", 0, "maj9"), C("vi7", 9, "min7"), C("IVmaj7", 5, "maj7"), C("Vsus4", 7, "9sus4")],
    },
  ],
  // Negative / downtrend / selloff: darker minor, diminished, Neapolitan and altered tension,
  // still moving forward bar by bar (descending-fifths / Phrygian motion).
  negative: [
    {
      name: "i–ii°7–V7b9–bVI (descending fifths)",
      chords: [C("i", 0, "min"), C("ii°7", 2, "dim7"), C("V7b9", 7, "7b9"), C("bVI", 8, "maj")],
    },
    {
      name: "i–bVI–bII–V7alt (Neapolitan)",
      chords: [C("i(maj7)", 0, "minMaj7"), C("bVImaj7", 8, "maj7"), C("bII", 1, "maj"), C("V7alt", 7, "7alt")],
    },
    {
      name: "i–iv–bII–V (Phrygian descent)",
      chords: [C("i", 0, "min"), C("iv7", 5, "min7"), C("bII", 1, "maj"), C("V7b9", 7, "7b9")],
    },
  ],
};

export function familyForRegime(regime) {
  if (regime === "bullish") return "positive";
  if (regime === "falling") return "negative";
  return "calm"; // sideways + overnight
}

export function chordInfo(c) {
  const q = QUALITIES[c.quality];
  const rootPc = (TONIC_PC + c.root) % 12;
  return {
    roman: c.roman,
    root: c.root,
    quality: c.quality,
    family: q.family,
    rootPc,
    name: NOTE_NAMES[rootPc] + q.suffix,
    pcs: q.iv.map((i) => (rootPc + i) % 12),
    intervals: q.iv.slice(),
  };
}

const mod12 = (n) => ((n % 12) + 12) % 12;

function candidates(pcs, lo, hi) {
  const out = [];
  for (let m = lo; m <= hi; m++) if (pcs.includes(mod12(m))) out.push(m);
  return out;
}

// Nearest-note voice leading: common tones stay put, other voices move by the
// smallest possible step. Returns a sorted voicing of `count` notes.
export function voiceLead(prev, pcs, count, lo, hi) {
  const pool = candidates(pcs, lo, hi);
  if (!prev || !prev.length) {
    // Open initial voicing: spread chord tones upward from the lower third of the range.
    const out = [];
    let start = lo + Math.floor((hi - lo) * 0.15);
    for (let i = 0; i < count; i++) {
      let best = pool.find((m) => m >= start && !out.includes(m));
      if (best === undefined) best = pool.find((m) => !out.includes(m)) ?? pool[0];
      out.push(best);
      start = best + 3;
    }
    return out.sort((a, b) => a - b);
  }
  const src = prev.slice().sort((a, b) => a - b);
  while (src.length < count) src.push(src[src.length - 1] + 12 <= hi ? src[src.length - 1] + 12 : src[src.length - 1]);
  src.length = count;
  // Minimum-cost assignment (small n) of previous voices to candidate notes.
  let best = null;
  let bestCost = Infinity;
  const n = src.length;
  const perm = (chosen, usedIdx, cost) => {
    if (cost >= bestCost) return;
    if (chosen.length === n) {
      bestCost = cost;
      best = chosen.slice();
      return;
    }
    const p = src[chosen.length];
    for (let j = 0; j < pool.length; j++) {
      const dup = usedIdx.includes(j) ? 5 : 0;
      chosen.push(pool[j]);
      usedIdx.push(j);
      perm(chosen, usedIdx, cost + Math.abs(pool[j] - p) + dup);
      chosen.pop();
      usedIdx.pop();
    }
  };
  if (pool.length ** n <= 2e6) perm([], [], 0);
  if (!best) {
    best = [];
    const used = new Set();
    for (const p of src) {
      let b = pool[0];
      let bs = Infinity;
      for (const m of pool) {
        const sc = Math.abs(m - p) + (used.has(m) ? 12 : 0);
        if (sc < bs) { bs = sc; b = m; }
      }
      used.add(b);
      best.push(b);
    }
  }
  const out = best;
  // Guarantee audible harmonic motion: the chord root should sound in the voicing when
  // the root changed, and the voicing must not be identical to the previous one.
  const rootPc = pcs[0];
  const hasRoot = out.some((m) => mod12(m) === rootPc);
  const same = out.slice().sort((a, b) => a - b).join() === src.slice().sort((a, b) => a - b).join();
  if (!hasRoot || same) {
    let choice = null;
    for (let vi = 0; vi < out.length; vi++) {
      for (const m of pool) {
        if (mod12(m) !== rootPc) continue;
        if (out.includes(m) && out[vi] !== m) continue;
        const trial = out.slice();
        trial[vi] = m;
        if (trial.slice().sort((a, b) => a - b).join() === src.slice().sort((a, b) => a - b).join()) continue;
        // don't drop the chord's 3rd if this voice is the only one carrying it
        const third = pcs[1];
        if (mod12(out[vi]) === third && out.filter((x) => mod12(x) === third).length === 1) continue;
        const cost = Math.abs(m - out[vi]);
        if (!choice || cost < choice.cost) choice = { vi, m, cost };
      }
    }
    if (choice) out[choice.vi] = choice.m;
  }
  return out.sort((a, b) => a - b);
}

function nearestInPool(target, pcs, lo, hi) {
  const pool = candidates(pcs, lo, hi);
  let best = pool[0];
  for (const m of pool) if (Math.abs(m - target) < Math.abs(best - target)) best = m;
  return best;
}

export class HarmonyConductor {
  constructor() {
    this.family = null;
    this.pendingRegime = null;
    this.regime = null;
    this.bar = -1; // global bar counter since start
    this.familyBar = 0; // bars elapsed within the current family
    this.chord = null;
    this.progressionIndex = 0;
    this.voices = {}; // lane -> midi[]
    this.bass = null;
    this.history = []; // { bar, family, progression, roman, name, root, quality, voices, bass }
    this.transitions = []; // { bar, from, to, pivot }
  }

  // Queue a regime; the harmonic family only changes at the next bar boundary.
  setRegime(regime) {
    this.pendingRegime = regime;
  }

  currentProgression() {
    const list = PROGRESSIONS[this.family];
    return list[this.progressionIndex % list.length];
  }

  // Advance to the next bar. Returns the new harmonic state.
  nextBar() {
    this.bar += 1;
    const wanted = familyForRegime(this.pendingRegime ?? this.regime ?? "sideways");
    let pivot = false;
    if (this.family === null) {
      this.family = wanted;
      this.familyBar = 0;
      this.progressionIndex = 0;
    } else if (wanted !== this.family) {
      this.transitions.push({ bar: this.bar, from: this.family, to: wanted });
      this.family = wanted;
      this.familyBar = 0;
      this.progressionIndex = 0;
      pivot = true; // voice leading carries common tones across the pivot
    } else {
      this.familyBar += 1;
    }
    this.regime = this.pendingRegime ?? this.regime ?? "sideways";

    const list = PROGRESSIONS[this.family];
    // Pick progression by counting completed progressions in this family.
    let remaining = this.familyBar;
    let idx = 0;
    while (remaining >= list[idx % list.length].chords.length) {
      remaining -= list[idx % list.length].chords.length;
      idx += 1;
    }
    this.progressionIndex = idx % list.length;
    const prog = list[this.progressionIndex];
    const chord = chordInfo(prog.chords[remaining % prog.chords.length]);
    this.chord = chord;
    this.positionInProgression = remaining % prog.chords.length;

    // Voice-led lanes (MIDI ranges chosen to match each desk/bed register).
    const v = this.voices;
    v.pad = voiceLead(v.pad, chord.pcs, 5, 50, 74);
    v.rates = voiceLead(v.rates, chord.pcs, 3, 26, 52);
    v.biotech = voiceLead(v.biotech, chord.pcs, 3, 67, 84);
    v.breadth = voiceLead(v.breadth, chord.pcs, 3, 55, 72);
    v.piano = voiceLead(v.piano, chord.pcs, 4, 60, 79);
    v.strings = voiceLead(v.strings, chord.pcs, 3, 55, 74);
    v.sidewaysDrone = [nearestInPool(this.voices.sidewaysDrone?.[0] ?? 30, [chord.rootPc], 26, 38)];
    v.overnightDrone = [nearestInPool(this.voices.overnightDrone?.[0] ?? 38, [chord.rootPc], 33, 45)];
    v.fallingSub = [nearestInPool(this.voices.fallingSub?.[0] ?? 26, [chord.rootPc], 21, 33)];
    v.fallingPad = voiceLead(v.fallingPad, chord.pcs, 4, 38, 56);
    v.horn = voiceLead(v.horn, chord.pcs, 2, 43, 57);

    // Bass: chord root in the low register, moving minimally bar to bar.
    const bassRoot = nearestInPool(this.bass ?? 38, [chord.rootPc], 31, 43);
    this.bass = bassRoot;

    // Melodic palette: chord tones (relative to tonic D) across two octaves for arps/harp/guitar.
    const tones = [];
    for (let oct = 0; oct <= 2; oct++) for (const iv of chord.intervals) {
      const off = chord.root + iv + 12 * oct;
      if (off <= 28 && !tones.includes(off)) tones.push(off);
    }
    tones.sort((a, b) => a - b);
    this.melody = tones;
    // Scale for passing notes: keep chord tones plus diatonic neighbours is unnecessary; melody uses chord tones.

    const entry = {
      bar: this.bar,
      regime: this.regime,
      family: this.family,
      progression: prog.name,
      position: this.positionInProgression,
      roman: chord.roman,
      name: chord.name,
      root: chord.root,
      rootPc: chord.rootPc,
      quality: chord.quality,
      qualityFamily: chord.family,
      pivot,
      bass: bassRoot,
      piano: v.piano.slice(),
      pad: v.pad.slice(),
    };
    this.history.push(entry);
    if (this.history.length > 256) this.history.shift();
    return entry;
  }

  // Walking bass pattern within the bar: root, 5th/chord tone, chord tone, approach.
  bassNote(beat) {
    const root = this.bass ?? 38;
    const pcs = this.chord ? this.chord.pcs : [TONIC_PC];
    if (beat % 4 === 0) return root;
    const up = candidates(pcs, root + 1, root + 12);
    if (beat % 4 === 1) return up[Math.min(1, up.length - 1)] ?? root + 7;
    if (beat % 4 === 2) return up[Math.min(2, up.length - 1)] ?? root + 12;
    return up[up.length - 1] ?? root + 10;
  }

  melodyOffset(i) {
    const m = this.melody && this.melody.length ? this.melody : [0, 4, 7];
    return m[((i % m.length) + m.length) % m.length];
  }
}
