// TickerTone Genre / Style dropdown + live genre arrangement engine + Market character engine.
// - Native <select> in the sticky player header next to Play / Mute-Stop (mobile thumb reach).
// - Selection persisted in localStorage ("auto" on first visit).
// - Style chains are spliced in front of the speakers; switching crossfades with equal-power
//   curves (~1.3 s) while playback continues.
// - 2026-12-21 rebuild: each style ducks the original engine bed (dryLevel) and plays a full
//   multi-part arrangement (keys / pads / strings, bass, drums, accents) at musical loudness,
//   locked to the Circle-of-Fifths bar harmony (tickertone:harmony events), through a gentle
//   bus compressor + output limiter. No noise beds are added.
// - Market Switcher: each market gets its own key centre (engine oscillators transposed),
//   tempo and signature accent, driven by that market's own live move / dispersion.

import {
  GENRES, CROSSFADE_SECONDS, normalizeGenre, normalizeRegime, resolveStyle, activeStyleText,
  loadGenre, saveGenre, volatilityOf, styleParams, arrangementPlan, crossfadeCurves, crossfadePlan,
  marketAudioProfile, marketStats, marketRegime,
} from "./genre-styles.mjs?v=20261221c";
import { cuePlan } from "./volume-surge-core.mjs?v=20261221c";

// ---------------- oscillator registry (for per-market key transposition) ----------------
const pitched = new Set();
const NativeOscStart = typeof OscillatorNode !== "undefined" ? OscillatorNode.prototype.start : null;
if (NativeOscStart && !OscillatorNode.prototype.__ttOscTracked) {
  OscillatorNode.prototype.start = function (...args) {
    try { pitched.add(this); this.addEventListener("ended", () => pitched.delete(this)); } catch {}
    return NativeOscStart.apply(this, args);
  };
  OscillatorNode.prototype.__ttOscTracked = true;
}

// ---------------- destination feed tracking ----------------
const feeders = new WeakMap();
const outs = new WeakMap();
const NativeConnect = typeof AudioNode !== "undefined" ? AudioNode.prototype.connect : null;
const NativeDisconnect = typeof AudioNode !== "undefined" ? AudioNode.prototype.disconnect : null;
function remember(src, dest) {
  if (!outs.has(src)) outs.set(src, new Set());
  outs.get(src).add(dest);
}
function forget(src, dest) {
  const set = outs.get(src);
  if (!set) return;
  if (dest) set.delete(dest); else set.clear();
}
if (NativeConnect && !AudioNode.prototype.__ttGenreTracked) {
  AudioNode.prototype.connect = function (dest, ...rest) {
    const r = NativeConnect.call(this, dest, ...rest);
    try {
      if (dest && rest.length === 0 && typeof AudioNode !== "undefined" && dest instanceof AudioNode) {
        remember(this, dest);
        if (typeof AudioDestinationNode !== "undefined" && dest instanceof AudioDestinationNode) {
          if (!feeders.has(dest)) feeders.set(dest, new Set());
          feeders.get(dest).add(this);
        }
      }
    } catch {}
    return r;
  };
  AudioNode.prototype.disconnect = function (...args) {
    const r = NativeDisconnect.apply(this, args);
    try {
      const dest = args.length ? args[0] : null;
      forget(this, dest instanceof AudioNode ? dest : null);
      if (!args.length) {
        for (const set of allDestSets) set.delete(this);
      } else if (dest && feeders.has(dest)) {
        feeders.get(dest).delete(this);
      }
    } catch {}
    return r;
  };
  AudioNode.prototype.__ttGenreTracked = true;
}
const allDestSets = [];

// ---------------- state ----------------
let genre = "auto";
let regime = "sideways";
let volatility = 0.2;
let stage = null;
let engineRef = null;
let activeStyle = null;
let lastPlan = null;
let soloDucked = false;
let layerSilenced = false;
let keyShift = 0;
let marketProfile = null;
let baseBpm = null;

const midiHz = (m) => 440 * Math.pow(2, (m - 69) / 12);

function ramp(p, v, t, tc = 0.35) {
  try { p.setTargetAtTime(v, t, tc); } catch { p.value = v; }
}

function makeDriveCurve(amount) {
  const n = 1024, c = new Float32Array(n);
  const k = 1 + amount * 12;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    c[i] = Math.tanh(k * x) / Math.tanh(k);
  }
  return c;
}

function makeImpulse(ctx, seconds, decay) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
  }
  return buf;
}

let noiseBuf = null;
function noise(ctx) {
  if (noiseBuf && noiseBuf.sampleRate === ctx.sampleRate) return noiseBuf;
  const len = Math.floor(ctx.sampleRate * 1.0);
  noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return noiseBuf;
}

function buildStage(engine) {
  const ctx = engine.ctx;
  const dest = ctx.destination;
  const input = ctx.createGain();
  const mix = ctx.createGain();
  const glue = ctx.createDynamicsCompressor();
  glue.threshold.value = -16; glue.knee.value = 18; glue.ratio.value = 2.5; glue.attack.value = 0.01; glue.release.value = 0.25;
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -1.5; limiter.knee.value = 0; limiter.ratio.value = 20; limiter.attack.value = 0.002; limiter.release.value = 0.12;
  // Final safety ceiling: transparent below -1 dBFS, smoothly capped at 0.97 (never clips).
  const ceiling = ctx.createWaveShaper();
  {
    const n = 4096, c = new Float32Array(n), th = 0.89, top = 0.97;
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1, a = Math.abs(x);
      const y = a <= th ? a : th + (top - th) * Math.tanh((a - th) / (top - th));
      c[i] = Math.sign(x) * y;
    }
    ceiling.curve = c;
    ceiling.oversample = "2x";
  }
  mix.connect(glue); glue.connect(limiter); limiter.connect(ceiling); ceiling.connect(dest);
  const chains = {};
  for (const id of ["ambient", "lofi", "jazz", "synthwave", "cinematic", "acoustic", "auto_bright", "auto_mellow", "auto_dark", "auto_nocturnal"]) {
    chains[id] = buildChain(ctx, input, mix, id);
  }
  const marketBus = ctx.createGain(); marketBus.gain.value = 1;
  const marketTone = ctx.createBiquadFilter(); marketTone.type = "lowpass"; marketTone.frequency.value = 7000;
  marketBus.connect(marketTone); marketTone.connect(mix);
  if (!feeders.has(dest)) feeders.set(dest, new Set());
  allDestSets.push(feeders.get(dest));
  // Passive output meter (no audible effect) used to confirm the output never clips.
  const meter = ctx.createAnalyser();
  meter.fftSize = 2048;
  ceiling.connect(meter);
  const s = { ctx, dest, input, mix, glue, limiter, meter, chains, marketBus, engine, current: null, previous: null, fadeUntil: 0, spliced: [], outNodes: [ceiling] };
  spliceStage(s);
  return s;
}

function buildChain(ctx, input, mix, id) {
  const dry = ctx.createGain(); dry.gain.value = 1;
  const hp = ctx.createBiquadFilter(); hp.type = "highpass";
  const low = ctx.createBiquadFilter(); low.type = "lowshelf"; low.frequency.value = 180;
  const mid = ctx.createBiquadFilter(); mid.type = "peaking"; mid.Q.value = 0.9;
  const high = ctx.createBiquadFilter(); high.type = "highshelf"; high.frequency.value = 3800;
  const shaper = ctx.createWaveShaper();
  const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.Q.value = 0.6;
  const level = ctx.createGain(); level.gain.value = 1;
  const fade = ctx.createGain(); fade.gain.value = 0;
  input.connect(dry); dry.connect(hp); hp.connect(low); low.connect(mid); mid.connect(high); high.connect(shaper);
  shaper.connect(lp); lp.connect(level);

  const chDelay = ctx.createDelay(0.1);
  const chLfo = ctx.createOscillator(); chLfo.frequency.value = 0.35 + Math.random() * 0.2;
  const chDepth = ctx.createGain(); chDepth.gain.value = 0.0025;
  chLfo.connect(chDepth); chDepth.connect(chDelay.delayTime); chLfo.start();
  const chWet = ctx.createGain(); chWet.gain.value = 0;
  lp.connect(chDelay); chDelay.connect(chWet); chWet.connect(level);

  const dl = ctx.createDelay(1.5);
  const dlLp = ctx.createBiquadFilter(); dlLp.type = "lowpass"; dlLp.frequency.value = 2600;
  const dlFb = ctx.createGain(); dlFb.gain.value = 0;
  const dlWet = ctx.createGain(); dlWet.gain.value = 0;
  lp.connect(dl); dl.connect(dlLp); dlLp.connect(dlFb); dlFb.connect(dl); dlLp.connect(dlWet); dlWet.connect(level);

  const layer = ctx.createGain(); layer.gain.value = 1;
  const arrTone = ctx.createBiquadFilter(); arrTone.type = "lowpass"; arrTone.frequency.value = 9000;
  layer.connect(arrTone); arrTone.connect(level);

  const big = id.includes("cinematic") || id.includes("ambient") || id === "auto_nocturnal" || id === "auto_dark";
  const verb = ctx.createConvolver();
  verb.buffer = makeImpulse(ctx, big ? 3.2 : 1.6, 2.4);
  const verbWet = ctx.createGain(); verbWet.gain.value = 0.2;
  arrTone.connect(verb); verb.connect(verbWet); verbWet.connect(level);
  const echo = ctx.createDelay(2.0); echo.delayTime.value = 0.4;
  const echoFb = ctx.createGain(); echoFb.gain.value = 0.3;
  const echoLp = ctx.createBiquadFilter(); echoLp.type = "lowpass"; echoLp.frequency.value = 3500;
  const echoWet = ctx.createGain(); echoWet.gain.value = 0;
  arrTone.connect(echo); echo.connect(echoLp); echoLp.connect(echoFb); echoFb.connect(echo); echoLp.connect(echoWet); echoWet.connect(level);

  level.connect(fade);
  fade.connect(mix);
  return { id, dry, hp, low, mid, high, shaper, lp, level, fade, chDelay, chWet, dl, dlFb, dlWet, layer, arrTone, verbWet, echo, echoWet, drive: -1 };
}

function spliceStage(s) {
  const set = feeders.get(s.dest) || new Set();
  let changed = false;
  for (const node of [...set]) {
    if (s.outNodes.includes(node)) continue;
    try { NativeDisconnect.call(node, s.dest); } catch {}
    set.delete(node);
    NativeConnect.call(node, s.input);
    s.spliced.push(node);
    changed = true;
  }
  for (const o of s.outNodes) {
    if (!set.has(o)) { NativeConnect.call(o, s.dest); set.add(o); changed = true; }
  }
  return changed;
}

function dedupeAnalyser(s) {
  const an = s.engine && s.engine.analyser;
  if (!an) return;
  const set = outs.get(an);
  if (!set || !set.has(s.input)) return;
  const others = [...set].filter((n) => n !== s.input && !(typeof ChannelSplitterNode !== "undefined" && n instanceof ChannelSplitterNode) && !(typeof AudioDestinationNode !== "undefined" && n instanceof AudioDestinationNode));
  if (!others.length) return;
  try { NativeDisconnect.call(an, s.input); } catch {}
  set.delete(s.input);
  s.spliced = s.spliced.filter((n) => n !== an);
}

function applyParams(chain, p) {
  const t = chain.hp.context.currentTime;
  ramp(chain.dry.gain, p.dryLevel, t, 0.45);
  ramp(chain.hp.frequency, p.highpassHz, t, 0.4);
  ramp(chain.low.gain, p.lowDb, t, 0.4);
  ramp(chain.mid.frequency, p.midHz, t, 0.4);
  ramp(chain.mid.gain, p.midDb, t, 0.4);
  ramp(chain.high.gain, p.highDb, t, 0.4);
  ramp(chain.lp.frequency, p.lowpassHz, t, 0.4);
  ramp(chain.level.gain, p.level, t, 0.4);
  ramp(chain.chDelay.delayTime, p.chorusMs / 1000, t, 0.4);
  ramp(chain.chWet.gain, p.chorusWet, t, 0.4);
  if (p.delayMs) ramp(chain.dl.delayTime, p.delayMs / 1000, t, 0.4);
  ramp(chain.dlFb.gain, p.delayFeedback, t, 0.4);
  ramp(chain.dlWet.gain, p.echoWet, t, 0.4);
  const d = Math.round(p.drive * 100) / 100;
  if (d !== chain.drive) {
    chain.shaper.curve = d > 0.001 ? makeDriveCurve(d) : null;
    chain.drive = d;
  }
  const plan = arrangementPlan(chain.id, p.regime, p.volatility);
  ramp(chain.verbWet.gain, plan.space.reverb, t, 0.5);
  ramp(chain.echoWet.gain, plan.space.delay, t, 0.5);
  ramp(chain.arrTone.frequency, plan.space.toneHz * (plan.brightness || 1), t, 0.5);
}

function refreshParams() {
  if (!stage) return;
  for (const c of Object.values(stage.chains)) {
    const r = c.id.startsWith("auto_") ? autoRegimeOf(c.id) : regime;
    applyParams(c, styleParams(c.id, r, volatility, { solo: soloDucked }));
  }
}
function autoRegimeOf(id) {
  return { auto_bright: "bullish", auto_mellow: "sideways", auto_dark: "falling", auto_nocturnal: "overnight" }[id] || "sideways";
}

function switchStyle(next, immediate = false) {
  if (!stage || !next || next === stage.current) return false;
  const t = stage.ctx.currentTime;
  const dur = immediate ? 0.05 : CROSSFADE_SECONDS;
  const { out, inn } = crossfadeCurves(64);
  const prev = stage.current ? stage.chains[stage.current] : null;
  const to = stage.chains[next];
  for (const c of Object.values(stage.chains)) {
    if (c === prev || c === to) continue;
    try { c.fade.gain.cancelScheduledValues(t); c.fade.gain.setTargetAtTime(0, t, 0.15); } catch {}
  }
  if (prev) {
    const startLevel = Math.max(0, Math.min(1, prev.fade.gain.value));
    const curve = Float32Array.from(out, (v) => v * startLevel);
    try { prev.fade.gain.cancelScheduledValues(t); prev.fade.gain.setValueCurveAtTime(curve, t, dur); }
    catch { prev.fade.gain.setTargetAtTime(0, t, dur / 3); }
  }
  const fromLevel = Math.max(0, Math.min(1, to.fade.gain.value));
  const inCurve = Float32Array.from(inn, (v) => fromLevel + (1 - fromLevel) * v);
  try { to.fade.gain.cancelScheduledValues(t); to.fade.gain.setValueCurveAtTime(inCurve, t, dur); }
  catch { to.fade.gain.setTargetAtTime(1, t, dur / 3); }
  lastPlan = crossfadePlan(stage.current, next, dur);
  stage.previous = stage.current;
  stage.current = next;
  stage.fadeUntil = t + dur;
  activeStyle = next;
  if (!immediate && lastHarmony) scheduleStyle(next, lastHarmony, true);
  publish();
  return true;
}

function readEngineState() {
  const rt = typeof window !== "undefined" ? window.__tickertone : null;
  const engine = rt && rt.engine;
  if (!engine) return null;
  const snap = engine.snapshot;
  if (snap) {
    regime = normalizeRegime(snap.regime);
    volatility = volatilityOf(snap);
  }
  return engine;
}

let hookedEngine = null;
function hookEngine(engine) {
  if (!engine || hookedEngine === engine || typeof engine.applySnapshot !== "function") return;
  hookedEngine = engine;
  const orig = engine.applySnapshot.bind(engine);
  engine.applySnapshot = (snap) => {
    const r = orig(snap);
    try { applyMarketTempo(engine); applyKeyShift(engine.ctx); } catch {}
    return r;
  };
}

function ensureStage() {
  const engine = readEngineState();
  if (!engine || !engine.ctx) return false;
  hookEngine(engine);
  if (!stage || engineRef !== engine) {
    engineRef = engine;
    stage = buildStage(engine);
    activeStyle = null;
    refreshParams();
    switchStyle(resolveStyle(genre, regime), true);
  }
  return true;
}

function anyDeskSolo() {
  const rt = window.__tickertone;
  try {
    if (rt && rt.sim && rt.sim.mixer) { for (const m of rt.sim.mixer.values()) if (m.solo) return true; }
    const snap = rt && rt.engine && rt.engine.snapshot;
    if (snap && Array.isArray(snap.desks) && snap.desks.some((d) => d.solo)) return true;
  } catch {}
  return false;
}

// ---------------- market character: key centre + tempo ----------------
function applyKeyShift(ctx) {
  if (!ctx) return;
  const t = ctx.currentTime;
  for (const o of pitched) {
    try {
      if (o.context !== ctx) continue;
      const f = o.frequency.value;
      if (!(f >= 25)) continue;
      if (o.__ttKey === keyShift) continue;
      o.__ttKey = keyShift;
      o.detune.setTargetAtTime(keyShift * 100, t, 0.25);
    } catch {}
  }
}

// Tempo = the engine's own market-driven tempo (its targetBpm, derived from the selected
// market's live volatility once live-bridge blends it in) x the market's character multiplier.
function engineBaseBpm(engine) {
  if (Number.isFinite(engine.targetBpm)) return engine.targetBpm;
  if (baseBpm === null) baseBpm = engine.bpm;
  return baseBpm;
}
function marketTempoTarget(engine) {
  return Math.max(48, Math.min(138, engineBaseBpm(engine) * marketProfile.tempoMul));
}
function applyMarketTempo(engine) {
  if (!marketProfile || !engine || !Number.isFinite(engine.bpm)) return;
  const target = marketTempoTarget(engine);
  engine.bpm = engine.bpm + (target - engine.bpm) * 0.35;
  baseBpm = engineBaseBpm(engine);
}

function readMarket() {
  const ov = typeof window !== "undefined" ? window.__tickertoneMarketSwitch : null;
  if (!ov || !ov.market) return null;
  const st = marketStats(ov.quotes || []);
  const ch = Number.isFinite(ov.changePct) ? ov.changePct : st.avg;
  if (!Number.isFinite(ch)) return marketAudioProfile(ov.market, {});
  return marketAudioProfile(ov.market, { changePct: ch, dispersion: st.dispersion, regime: marketRegime(ch, null) });
}

let lastMarketKey = null;
function syncMarket(force = false) {
  const p = readMarket();
  if (!p) return;
  const key = [p.market, p.regime, p.tempoMul.toFixed(3), p.keyShift].join("|");
  if (!force && key === lastMarketKey) return;
  const marketChanged = !marketProfile || marketProfile.market !== p.market;
  marketProfile = p;
  lastMarketKey = key;
  keyShift = p.keyShift;
  const engine = stage && stage.engine;
  if (engine) {
    applyKeyShift(engine.ctx);
    if (marketChanged && Number.isFinite(engine.bpm)) {
      engine.bpm = marketTempoTarget(engine); // immediate tempo shift on market switch
    }
  }
  if (marketChanged && lastHarmony && stage && stage.engine.playing && !stage.engine.muted) {
    scheduleMarketAccent(lastHarmony, true);
  }
}
if (typeof window !== "undefined") {
  window.addEventListener("tickertone:marketswitch", () => setTimeout(() => syncMarket(), 0));
}

// ---------------- voices ----------------
function chordTones(detail) {
  const tones = (detail && Array.isArray(detail.piano) && detail.piano.length ? detail.piano : detail && detail.pad) || [62, 65, 69];
  return tones.map((m) => Math.round(m));
}

const pc = (m) => ((Math.round(m) % 12) + 12) % 12;

// Extend a chord voicing upward with a 7th / 9th for jazzy colours.
function extendChord(tones, ext, quality) {
  const t = [...new Set(tones)].sort((a, b) => a - b);
  if (ext === "triad" || t.length >= 5) return t;
  const q = String(quality || "");
  const root = t[0];
  const has = (semi) => t.some((m) => pc(m) === pc(root + semi));
  const minorThird = has(3) && !has(4);
  const addAbove = (semi) => {
    if (has(semi)) return;
    const top = t[t.length - 1];
    for (let m = top + 1; m <= top + 12; m++) if (pc(m) === pc(root + semi)) { t.push(m); return; }
  };
  if (t.length < 4) addAbove(/7b9|7alt|dim/.test(q) ? 10 : minorThird ? 10 : /maj|6|add9/.test(q) || !/7|9|13|sus/.test(q) ? 11 : 10);
  if (ext === "ninth") addAbove(/b9/.test(q) ? 13 : 14);
  return t.sort((a, b) => a - b);
}

function env(ctx, dest, t, peak, attack, decayTo, release) {
  const g = ctx.createGain();
  const p = Math.max(0.0002, peak);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(p, t + Math.max(0.002, attack));
  g.gain.exponentialRampToValueAtTime(Math.max(0.0001, p * decayTo), t + attack + release * 0.45);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + release);
  g.connect(dest);
  return g;
}

function osc(ctx, type, midi, t, stop, detuneCents = 0) {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.value = midiHz(midi);
  if (detuneCents) o.detune.value = detuneCents;
  o.start(t); o.stop(stop);
  return o;
}

function note(ctx, dest, midi, t, dur, peak, voice, opts = {}) {
  const f = midiHz(midi);
  const stop = t + dur + 0.6;
  const bright = opts.brightness || 1;
  if (voice === "pad") {
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass";
    lp.frequency.setValueAtTime(500 * bright, t);
    lp.frequency.linearRampToValueAtTime(2200 * bright, t + dur * 0.6);
    lp.frequency.linearRampToValueAtTime(900 * bright, t + dur + 0.4);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + Math.min(1.6, dur * 0.45));
    g.gain.setValueAtTime(peak, t + dur * 0.8);
    g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.5);
    lp.connect(g); g.connect(dest);
    for (const d of [-9, 0, 8]) osc(ctx, "sawtooth", midi, t, stop, d).connect(lp);
    const sub = osc(ctx, "triangle", midi - 12, t, stop); const sg = ctx.createGain(); sg.gain.value = 0.5; sub.connect(sg); sg.connect(lp);
    return;
  }
  if (voice === "strings") {
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass";
    lp.frequency.setValueAtTime(350 * bright, t);
    lp.frequency.linearRampToValueAtTime(2600 * bright, t + Math.min(1.8, dur * 0.6));
    const g = ctx.createGain();
    const atk = Math.min(1.4, Math.max(0.5, dur * 0.35));
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + atk);
    g.gain.setValueAtTime(peak * 0.9, t + dur * 0.85);
    g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.6);
    const vib = ctx.createOscillator(); vib.frequency.value = 5.2; const vd = ctx.createGain(); vd.gain.value = 6;
    vib.connect(vd); vib.start(t); vib.stop(stop);
    lp.connect(g); g.connect(dest);
    for (const d of [-11, -4, 5, 12]) { const o = osc(ctx, "sawtooth", midi, t, stop, d); vd.connect(o.detune); o.connect(lp); }
    return;
  }
  if (voice === "rhodes") {
    const g = env(ctx, dest, t, peak, 0.006, 0.35, dur);
    const o = osc(ctx, "sine", midi, t, stop);
    const mod = ctx.createOscillator(); mod.type = "sine"; mod.frequency.value = f * (opts.bell ? 7 : 2);
    const md = ctx.createGain();
    md.gain.setValueAtTime(f * (opts.bell ? 0.35 : 1.1), t);
    md.gain.exponentialRampToValueAtTime(f * 0.04, t + 0.6);
    mod.connect(md); md.connect(o.frequency); mod.start(t); mod.stop(stop);
    if (opts.wobble) {
      const lfo = ctx.createOscillator(); lfo.frequency.value = 0.8 + Math.random() * 0.3;
      const lg = ctx.createGain(); lg.gain.value = 9;
      lfo.connect(lg); lg.connect(o.detune); lfo.start(t); lfo.stop(stop);
    }
    o.connect(g);
    const tine = osc(ctx, "sine", midi + 24, t, t + 0.25); const tg = env(ctx, dest, t, peak * 0.12, 0.002, 0.1, 0.2); tine.connect(tg);
    return;
  }
  if (voice === "saw" || voice === "stab") {
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.Q.value = voice === "stab" ? 4 : 2;
    if (voice === "saw") { lp.frequency.value = 3200 * bright; }
    else { lp.frequency.setValueAtTime(4200 * bright, t); lp.frequency.exponentialRampToValueAtTime(900, t + 0.35); }
    const g = voice === "stab" ? env(ctx, dest, t, peak, 0.01, 0.5, dur) : env(ctx, dest, t, peak, 0.004, 0.35, dur);
    lp.connect(g);
    for (const d of [-7, 7]) osc(ctx, "sawtooth", midi, t, stop, d).connect(lp);
    return;
  }
  if (voice === "sub") {
    const g = env(ctx, dest, t, peak, 0.02, 0.8, dur);
    osc(ctx, "sine", midi, t, stop).connect(g);
    const h = osc(ctx, "triangle", midi + 12, t, stop); const hg = ctx.createGain(); hg.gain.value = 0.18; h.connect(hg); hg.connect(g);
    return;
  }
  if (voice === "upright") {
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.setValueAtTime(900, t); lp.frequency.exponentialRampToValueAtTime(300, t + 0.4);
    const g = env(ctx, dest, t, peak, 0.012, 0.45, dur);
    lp.connect(g);
    osc(ctx, "triangle", midi, t, stop).connect(lp);
    const s = osc(ctx, "sine", midi, t, stop); const sg = ctx.createGain(); sg.gain.value = 0.6; s.connect(sg); sg.connect(lp);
    return;
  }
  if (voice === "synthbass") {
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.Q.value = 6;
    lp.frequency.setValueAtTime(1800 * bright, t); lp.frequency.exponentialRampToValueAtTime(320, t + Math.max(0.08, dur * 0.8));
    const g = env(ctx, dest, t, peak, 0.004, 0.7, dur);
    lp.connect(g);
    osc(ctx, "sawtooth", midi, t, stop).connect(lp);
    const sq = osc(ctx, "square", midi - 12, t, stop); const qg = ctx.createGain(); qg.gain.value = 0.35; sq.connect(qg); qg.connect(lp);
    return;
  }
  if (voice === "acousticbass") {
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 700;
    const g = env(ctx, dest, t, peak, 0.008, 0.4, dur);
    lp.connect(g);
    osc(ctx, "triangle", midi, t, stop).connect(lp);
    return;
  }
  if (voice === "brass") {
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass";
    lp.frequency.setValueAtTime(300, t); lp.frequency.linearRampToValueAtTime(1800 * bright, t + Math.min(0.9, dur * 0.5));
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(peak, t + Math.min(0.8, dur * 0.4));
    g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.4);
    lp.connect(g); g.connect(dest);
    osc(ctx, "sawtooth", midi, t, stop, -5).connect(lp); osc(ctx, "sawtooth", midi, t, stop, 6).connect(lp);
    return;
  }
  karplus(ctx, dest, midi, t, dur, peak, voice === "guitar" ? 0.996 : 0.985, voice === "guitar" ? 0.5 : 0.3);
}

const ksCache = new Map();
function karplus(ctx, dest, midi, t, dur, peak, fb, damp) {
  const f = midiHz(midi);
  const key = Math.round(midi) + ":" + fb + ":" + damp;
  let buf = ksCache.get(key);
  if (!buf) {
    const len = Math.floor(ctx.sampleRate * Math.min(2.2, Math.max(0.6, dur + 0.8)));
    buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    const N = Math.max(2, Math.round(ctx.sampleRate / f));
    for (let i = 0; i < N; i++) d[i] = Math.random() * 2 - 1;
    for (let i = N; i < len; i++) d[i] = fb * ((1 - damp) * d[i - N] + damp * (i - N + 1 < i ? d[i - N + 1] : d[i - N]));
    ksCache.set(key, buf);
    if (ksCache.size > 200) ksCache.clear();
  }
  const src = ctx.createBufferSource(); src.buffer = buf;
  const body = ctx.createBiquadFilter(); body.type = "peaking"; body.frequency.value = 220; body.Q.value = 1; body.gain.value = 3;
  const g = ctx.createGain();
  g.gain.setValueAtTime(peak, t);
  g.gain.setTargetAtTime(0.0001, t + dur, 0.15);
  src.connect(body); body.connect(g); g.connect(dest);
  src.start(t); src.stop(t + dur + 0.8);
}

// ---------------- drums (short percussive hits, never looping noise beds) ----------------
function noiseHit(ctx, dest, t, peak, dur, filterType, freq, q = 1) {
  const src = ctx.createBufferSource(); src.buffer = noise(ctx);
  const flt = ctx.createBiquadFilter(); flt.type = filterType; flt.frequency.value = freq; flt.Q.value = q;
  const g = ctx.createGain();
  g.gain.setValueAtTime(Math.max(0.0002, peak), t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(flt); flt.connect(g); g.connect(dest);
  src.start(t, Math.random() * 0.5); src.stop(t + dur + 0.02);
}
function toneHit(ctx, dest, t, peak, dur, f0, f1, type = "sine") {
  const o = ctx.createOscillator(); o.type = type;
  o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur * 0.8);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(dest); o.start(t); o.stop(t + dur + 0.02);
}
const DRUMS = {
  kick: (ctx, d, t, v, st) => { toneHit(ctx, d, t, 0.55 * v, st === "synthwave" ? 0.28 : 0.32, st === "synthwave" ? 170 : 130, 42); },
  rim: (ctx, d, t, v) => { toneHit(ctx, d, t, 0.22 * v, 0.06, 820, 600, "triangle"); noiseHit(ctx, d, t, 0.12 * v, 0.04, "bandpass", 1800, 2); },
  snare: (ctx, d, t, v, st) => {
    if (st === "synthwave") {
      const src = ctx.createBufferSource(); src.buffer = noise(ctx);
      const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 1900; bp.Q.value = 0.7;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.32 * v, t); g.gain.setValueAtTime(0.26 * v, t + 0.2); g.gain.linearRampToValueAtTime(0.0001, t + 0.23);
      src.connect(bp); bp.connect(g); g.connect(d); src.start(t); src.stop(t + 0.25);
      toneHit(ctx, d, t, 0.25 * v, 0.12, 210, 160, "triangle");
    } else { noiseHit(ctx, d, t, 0.25 * v, 0.16, "bandpass", 1800, 0.8); toneHit(ctx, d, t, 0.2 * v, 0.1, 190, 150, "triangle"); }
  },
  hat: (ctx, d, t, v, st, hit) => noiseHit(ctx, d, t, (hit === "g" ? 0.05 : 0.11) * v, hit === "g" ? 0.03 : 0.05, "highpass", st === "synthwave" ? 8000 : 7000),
  ride: (ctx, d, t, v, st, hit) => { noiseHit(ctx, d, t, (hit === "X" ? 0.12 : 0.07) * v, hit === "X" ? 0.45 : 0.25, "bandpass", 6500, 1.2); toneHit(ctx, d, t, 0.03 * v, 0.3, 5200, 5100, "square"); },
  brush: (ctx, d, t, v) => noiseHit(ctx, d, t, 0.07 * v, 0.18, "bandpass", 3500, 0.6),
  cajon: (ctx, d, t, v, st, hit) => { if (hit === "X") { toneHit(ctx, d, t, 0.4 * v, 0.22, 110, 60); noiseHit(ctx, d, t, 0.08 * v, 0.05, "lowpass", 900); } else { noiseHit(ctx, d, t, 0.16 * v, 0.07, "bandpass", 1400, 1.5); toneHit(ctx, d, t, 0.1 * v, 0.08, 240, 180, "triangle"); } },
  shaker: (ctx, d, t, v, st, hit) => noiseHit(ctx, d, t, (hit === "g" ? 0.035 : 0.08) * v, 0.06, "highpass", 6500),
};

// ---------------- arrangement scheduling ----------------
let lastHarmony = null;
const stats = { bars: 0, scheduled: {}, marketAccents: 0, immediate: 0 };

function swingTime(step, stepDur, swing) {
  return step * stepDur + (step % 2 === 1 ? swing * stepDur : 0);
}

function scheduleStyle(styleId, detail, immediate = false) {
  const chain = stage.chains[styleId];
  if (!chain) return;
  const engine = stage.engine;
  if (!engine.playing || engine.muted) return;
  const r = styleId.startsWith("auto_") ? autoRegimeOf(styleId) : normalizeRegime(detail.regime || regime);
  const plan = arrangementPlan(styleId, r, volatility);
  const ctx = stage.ctx;
  const now = ctx.currentTime;
  const barStart = Number.isFinite(detail.audioTime) ? detail.audioTime : now;
  const bar = Math.max(1.2, Math.min(8, detail.barSeconds || 3.5));
  const stepDur = bar / 16;
  let fromStep = 0;
  const t0 = Math.max(barStart, now + 0.01);
  if (immediate) {
    const elapsed = now + 0.03 - barStart;
    if (elapsed > bar) return;
    fromStep = Math.max(0, Math.ceil(elapsed / stepDur));
    stats.immediate++;
  }

  const tones = extendChord(chordTones(detail), plan.harmonyExt, detail.quality).map((m) => m);
  let bassMidi = Math.round(Number.isFinite(detail.bass) ? detail.bass : 38);
  while (bassMidi < 26) bassMidi += 12;
  const lowBass = bassMidi - 12 >= 24 ? bassMidi - 12 : bassMidi;
  const dest = chain.layer;
  const P = plan.parts;
  const bright = plan.brightness;
  const beat = bar / 4;
  const at = (s) => t0 + swingTime(s, stepDur, plan.swing);
  const live = (s) => s >= fromStep && at(s) >= now + 0.005;
  const heldStart = immediate ? Math.max(now + 0.02, barStart) : t0;
  const heldDur = Math.max(0.8, bar - (heldStart - barStart));
  let count = 0;
  const fired = () => { count++; };

  if (P.pad) {
    tones.forEach((m) => note(ctx, dest, m, heldStart, heldDur, P.pad.level / Math.sqrt(tones.length), "pad", { brightness: bright }));
    fired();
  }
  if (P.shimmer) {
    note(ctx, dest, tones[tones.length - 1] + 12, heldStart + heldDur * 0.25, heldDur * 0.7, P.shimmer.level, "pad", { brightness: 1.3 });
    fired();
  }
  if (P.sub) {
    note(ctx, dest, lowBass, heldStart, heldDur * 0.95, P.sub.level, "sub");
    fired();
  }
  if (P.strings) {
    const voicing = [];
    tones.forEach((m) => { voicing.push(m - 12, m); });
    voicing.push(lowBass);
    voicing.forEach((m, i) => note(ctx, dest, m, heldStart + i * 0.03, heldDur, P.strings.level / Math.sqrt(voicing.length) * 1.3, "strings", { brightness: bright }));
    fired();
  }
  if (P.brass) {
    [lowBass, lowBass + 7].forEach((m) => note(ctx, dest, m, heldStart, heldDur * 0.8, P.brass.level, "brass", { brightness: bright }));
    fired();
  }
  if (P.timpani) {
    [0, ...(plan.regime === "bullish" ? [8] : [])].filter(live).forEach((s) => {
      toneHit(ctx, dest, at(s), P.timpani.level * (s === 0 ? 1 : 0.7), 1.1, midiHz(lowBass) * 1.5, midiHz(lowBass));
      fired();
    });
  }
  if (P.pulse) {
    for (let s = 0; s < 16; s += 2) if (live(s)) { note(ctx, dest, lowBass, at(s), stepDur * 1.4, P.pulse.level * (s % 4 === 0 ? 1 : 0.7), "synthbass", { brightness: 0.6 }); fired(); }
  }
  if (P.keys) {
    P.keys.hits.forEach(([s, w], i) => {
      if (!live(s)) return;
      if (i > 0 && plan.density < 0.5 && i % 2 === 1) return;
      const dur = stepDur * (plan.family === "jazz" ? 2.2 : 5);
      const vt = plan.family === "jazz" && tones.length > 3 ? tones.slice(1) : tones;
      vt.forEach((m) => note(ctx, dest, m, at(s), dur, P.keys.level / Math.sqrt(vt.length) * 1.5 * w, "rhodes", { wobble: plan.wobble }));
      fired();
    });
  }
  if (P.stab) {
    P.stab.hits.forEach(([s, w]) => {
      if (!live(s)) return;
      tones.forEach((m) => note(ctx, dest, m, at(s), stepDur * 3, P.stab.level / Math.sqrt(tones.length) * 1.4 * w, "stab", { brightness: bright }));
      fired();
    });
  }
  if (P.arp) {
    const seq = [...tones, tones[0] + 12, ...tones.slice(1).reverse()];
    const stride = plan.regime === "overnight" ? 4 : plan.regime === "falling" ? 2 : 1;
    for (let s = 0; s < 16; s += stride) {
      const m = seq[(s / stride) % seq.length | 0] + 12;
      if (!live(s)) continue;
      note(ctx, dest, m, at(s), stepDur * 1.6, P.arp.level * (s % 4 === 0 ? 1.1 : 0.9), "saw", { brightness: bright });
      fired();
    }
  }
  if (P.guitar) {
    const order = [0, 2, 1, 3, 2, 1, 3, 2];
    let k = 0;
    for (let s = 0; s < 16; s += 2) {
      const idx = order[k % order.length]; k++;
      if (!live(s)) continue;
      if (plan.regime === "overnight" && s % 4 !== 0) continue;
      let m;
      if (s === 0 || s === 8) m = s === 0 ? bassMidi + 12 : bassMidi + 19;
      else m = tones[idx % tones.length] + 12;
      note(ctx, dest, m, at(s), stepDur * 3.5, P.guitar.level * (s % 4 === 0 ? 1.05 : 0.85), "guitar");
      fired();
    }
  }
  if (P.bass) {
    const B = P.bass;
    const pcs = tones.map((m) => pc(m));
    const beats = plan.regime === "overnight" && B.pattern !== "walk" ? [0, 2] : [0, 1, 2, 3];
    beats.forEach((bt) => {
      const s = bt * 4;
      if (!live(s) && !(B.pattern === "octave")) return;
      if (B.pattern === "walk") {
        let m = bassMidi;
        if (bt === 3) m = bassMidi + 11;
        else if (bt !== 0) {
          const target = bassMidi + (bt === 1 ? 4 : 7);
          m = target;
          for (let c = bassMidi + 1; c <= bassMidi + 12; c++) if (pcs.includes(pc(c)) && Math.abs(c - target) < Math.abs(m - target)) m = c;
        }
        note(ctx, dest, m, at(s), beat * 0.95, B.level, "upright");
      } else if (B.pattern === "octave") {
        for (let e = 0; e < 2; e++) {
          const ss = s + e * 2;
          if (!live(ss)) continue;
          note(ctx, dest, bassMidi + ((bt * 2 + e) % 2 === 1 ? 12 : 0), at(ss), stepDur * 1.6, B.level * 0.9, "synthbass", { brightness: bright });
        }
      } else if (B.pattern === "rootfifth") {
        note(ctx, dest, bt % 2 === 0 ? bassMidi : bassMidi + 7, at(s), beat * 0.9, B.level, "acousticbass");
      } else {
        if (bt === 1 && plan.regime !== "bullish") return;
        const m = bt === 0 || bt === 1 ? bassMidi : bt === 2 ? bassMidi + 7 : bassMidi + (pcs.includes(pc(bassMidi + 10)) ? 10 : 12);
        note(ctx, dest, m, at(s) + (bt === 3 ? stepDur : 0), beat * (bt === 1 ? 0.5 : 0.9), B.level * (bt === 1 ? 0.7 : 1), "sub");
      }
      fired();
    });
  }
  for (const [kind, pat] of Object.entries(plan.drums)) {
    const fn = DRUMS[kind];
    if (!fn) continue;
    pat.forEach((hit, s) => {
      if (hit === "." || !live(s)) return;
      fn(ctx, dest, at(s), plan.drumLevel * (hit === "X" ? 1.1 : 1), plan.family, hit);
      fired();
    });
  }
  stats.scheduled[styleId] = (stats.scheduled[styleId] || 0) + count;
}

// ---------------- market signature accents ----------------
const PENTA = [0, 2, 4, 7, 9];
function scheduleMarketAccent(detail, immediate = false) {
  if (!stage || !marketProfile) return;
  const engine = stage.engine;
  if (!engine.playing || engine.muted || soloDucked) return;
  const ctx = stage.ctx;
  const now = ctx.currentTime;
  const barStart = Number.isFinite(detail.audioTime) ? detail.audioTime : now;
  const bar = Math.max(1.2, Math.min(8, detail.barSeconds || 3.5));
  const stepDur = bar / 16;
  const dest = stage.marketBus;

  const tones = chordTones(detail).map((m) => m);
  let bassMidi = Math.round(Number.isFinite(detail.bass) ? detail.bass : 38);
  while (bassMidi < 26) bassMidi += 12;
  const lvl = marketProfile.accentLevel * (0.8 + 0.4 * marketProfile.energy);
  const elapsed = now + 0.03 - barStart;
  if (immediate && elapsed > bar) return;
  const fromStep = immediate ? Math.max(0, Math.ceil(elapsed / stepDur)) : 0;
  const t0 = Math.max(barStart, now + 0.005);
  const at = (s) => t0 + s * stepDur;
  const live = (s) => s >= fromStep;
  const top = tones[tones.length - 1] + 12;
  const a = marketProfile.accent;
  const reg = marketProfile.regime;
  if (a === "pulse") {
    for (let s = 2; s < 16; s += 4) if (live(s)) { toneHit(ctx, dest, at(s), lvl * 0.8, 0.07, 1800, 1200, "square"); noiseHit(ctx, dest, at(s), lvl * 0.35, 0.03, "highpass", 6000); }
  } else if (a === "bell") {
    [0, 8].forEach((s, i) => { if (!live(s)) return; const m = i ? tones[1 % tones.length] + 24 : top + 12; bell(ctx, dest, m, at(s), lvl, [1, 2.76, 5.4], 2.2); });
  } else if (a === "koto") {
    const rootPc = pc(tones[0]);
    [0, 3, 6, 10, 12].forEach((s, i) => {
      if (!live(s)) return;
      if (reg === "overnight" && i % 2) return;
      const deg = PENTA[(i * 2 + (reg === "falling" ? 1 : 0)) % PENTA.length];
      let m = top + 12; while (pc(m) !== (rootPc + deg) % 12) m++;
      karplus(ctx, dest, m, at(s), stepDur * 3, lvl * 1.3, 0.992, 0.2);
    });
  } else if (a === "shimmer") {
    for (let s = 0; s < 16; s += reg === "overnight" ? 4 : 2) if (live(s)) {
      const m = tones[s % tones.length] + 24;
      const o = ctx.createOscillator(); o.type = "square"; o.frequency.value = midiHz(m);
      const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 1200;
      const g = env(ctx, dest, at(s), lvl * 0.35, 0.003, 0.2, stepDur * 1.2);
      o.connect(hp); hp.connect(g); o.start(at(s)); o.stop(at(s) + stepDur * 1.5);
    }
  } else if (a === "brass") {
    const s = Math.min(15, fromStep);
    note(ctx, dest, bassMidi, at(s), bar * 0.7, lvl * 1.2, "brass", { brightness: 0.8 });
    note(ctx, dest, bassMidi + 7, at(s), bar * 0.7, lvl * 0.8, "brass", { brightness: 0.8 });
  } else if (a === "marimba") {
    [0, 3, 6, 10, 12].forEach((s, i) => { if (!live(s)) return; marimba(ctx, dest, tones[i % tones.length] + 12, at(s), lvl * 1.2); });
    [4, 12].forEach((s) => { if (live(s)) noiseHit(ctx, dest, at(s), lvl * 0.5, 0.05, "bandpass", 2500, 3); });
  } else if (a === "portfolio") {
    const s = Math.min(15, fromStep);
    tones.forEach((m) => note(ctx, dest, m + 12, at(s), bar * 0.6, lvl / Math.sqrt(tones.length) * 1.2, "rhodes", { bell: true }));
    const sparks = Math.min(6, 1 + Math.round((marketProfile.dispersion || 0) * 2));
    for (let i = 0; i < sparks; i++) { const ss = Math.round((i + 0.5) * 16 / sparks) % 16; if (live(ss)) bell(ctx, dest, top + 12 + (i % 2) * 7, at(ss), lvl * 0.35, [1, 3.01], 0.9); }
  }
  stats.marketAccents++;
}

function bell(ctx, dest, midi, t, peak, ratios, dur) {
  ratios.forEach((r, i) => {
    const o = ctx.createOscillator(); o.type = "sine"; o.frequency.value = midiHz(midi) * r;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak / (i + 1)), t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur / (1 + i * 0.5));
    o.connect(g); g.connect(dest); o.start(t); o.stop(t + dur + 0.1);
  });
}
function marimba(ctx, dest, midi, t, peak) {
  const o = ctx.createOscillator(); o.type = "sine"; o.frequency.value = midiHz(midi);
  const g = env(ctx, dest, t, peak, 0.002, 0.2, 0.45);
  o.connect(g); o.start(t); o.stop(t + 0.6);
  const h = ctx.createOscillator(); h.type = "sine"; h.frequency.value = midiHz(midi) * 4;
  const hg = env(ctx, dest, t, peak * 0.25, 0.001, 0.1, 0.08);
  h.connect(hg); h.start(t); h.stop(t + 0.12);
}

if (typeof window !== "undefined") {
  window.addEventListener("tickertone:harmony", (ev) => {
    lastHarmony = ev.detail || null;
    if (!lastHarmony || !ensureStage()) return;
    stats.bars++;
    syncMarket();
    const targets = new Set([stage.current]);
    if (stage.previous && stage.ctx.currentTime < stage.fadeUntil) targets.add(stage.previous);
    for (const id of targets) if (id) scheduleStyle(id, lastHarmony);
    scheduleMarketAccent(lastHarmony);
  });
}
// ---------------- volume surge directional cue ----------------
// Plays through stage.mix -> glue compressor -> limiter -> ceiling, so it can never clip.
const surgeCueLog = [];
// Peak of the final output (after limiter + ceiling) since the last call.
// Passive spectrum tap for the Live Sound Stage visualizer: stage.mix -> analyser (never routed
// onward, so it has no audible effect). Created lazily on first request.
function getMixAnalyser() {
  if (!stage) { try { ensureStage(); } catch {} }
  if (!stage) return null;
  if (!stage.eqTap) {
    const an = stage.ctx.createAnalyser();
    an.fftSize = 2048;
    an.smoothingTimeConstant = 0.7;
    an.minDecibels = -92;
    an.maxDecibels = -12;
    stage.mix.connect(an);
    stage.eqTap = an;
  }
  return stage.eqTap;
}

function outputPeak() {
  if (!stage || !stage.meter) return null;
  const buf = new Float32Array(stage.meter.fftSize);
  stage.meter.getFloatTimeDomainData(buf);
  let p = 0;
  for (const v of buf) p = Math.max(p, Math.abs(v));
  return p;
}

function playSurgeCue(direction, meta = {}) {
  try {
    if (direction !== "up" && direction !== "down") return { played: false, reason: "direction" };
    if (!ensureStage() || !stage) return { played: false, reason: "no_audio" };
    const ctx = stage.ctx;
    const engine = stage.engine;
    if (ctx.state !== "running") return { played: false, reason: "suspended" };
    if (!engine.playing || engine.muted) return { played: false, reason: "not_listening" };
    const chord = chordTones(lastHarmony);
    const plan = cuePlan(direction, { chord, keyShift });
    if (!stage.surgeBus) {
      const bus = ctx.createGain();
      bus.gain.value = 0.9;
      bus.connect(stage.mix);
      stage.surgeBus = bus;
    }
    const t0 = ctx.currentTime + 0.03;
    for (const n of plan.notes) {
      const t = t0 + n.at;
      const o = ctx.createOscillator();
      o.type = n.type;
      o.frequency.value = n.freq;
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = n.cutoff;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(n.peak, t + (direction === "down" ? 0.03 : 0.008));
      g.gain.exponentialRampToValueAtTime(0.0001, t + n.dur);
      o.connect(lp); lp.connect(g); g.connect(stage.surgeBus);
      if (direction === "up") {
        // bell-like shimmer partial
        const h = ctx.createOscillator();
        h.type = "sine";
        h.frequency.value = n.freq * 2.76;
        const hg = ctx.createGain();
        hg.gain.setValueAtTime(0.0001, t);
        hg.gain.exponentialRampToValueAtTime(n.peak * 0.18, t + 0.006);
        hg.gain.exponentialRampToValueAtTime(0.0001, t + n.dur * 0.5);
        h.connect(hg); hg.connect(stage.surgeBus);
        h.start(t); h.stop(t + n.dur * 0.5 + 0.05);
      }
      o.start(t); o.stop(t + n.dur + 0.05);
    }
    const entry = { direction, symbol: meta.symbol || null, ratio: meta.ratio ?? null, at: Date.now(), freqs: plan.notes.map((n) => +n.freq.toFixed(1)) };
    surgeCueLog.push(entry);
    if (surgeCueLog.length > 50) surgeCueLog.shift();
    if (typeof window !== "undefined") {
      window.__tickertoneSurgeCues = surgeCueLog.slice();
      window.dispatchEvent(new CustomEvent("tickertone:surgecue", { detail: entry }));
    }
    return { played: true, ...entry };
  } catch (e) {
    return { played: false, reason: String((e && e.message) || e) };
  }
}

// ---------------- UI ----------------
const CSS = `
.tt-genre { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 4px 10px; width: 100%; box-sizing: border-box; margin-top: 2px; }
.tt-genre-label { font-size: 12px; letter-spacing: .06em; text-transform: uppercase; color: #c9b391; white-space: nowrap; }
.tt-genre-select { width: 100%; min-width: 0; min-height: 44px !important; height: 44px; box-sizing: border-box; padding: 8px 36px 8px 12px; border-radius: 12px; border: 1px solid rgba(212,165,116,0.55); background-color: #161b23; color: #f0e6d6; font: inherit; font-size: 16px; cursor: pointer; touch-action: manipulation; -webkit-tap-highlight-color: transparent; appearance: none; -webkit-appearance: none;
  background-image: linear-gradient(45deg, transparent 50%, #d4a574 50%), linear-gradient(135deg, #d4a574 50%, transparent 50%); background-position: calc(100% - 20px) 50%, calc(100% - 14px) 50%; background-size: 6px 6px, 6px 6px; background-repeat: no-repeat; }
.tt-genre-select:focus-visible { outline: 2px solid #e0b888; outline-offset: 2px; }
.tt-genre-select option { background: #161b23; color: #f0e6d6; }
.tt-genre-active { grid-column: 1 / -1; margin: 0; font-size: 12.5px; color: #e8d3b0; min-width: 0; overflow-wrap: anywhere; }
@media (max-width: 600px) { .tt-genre-select { min-height: 44px; font-size: 16px; } .tt-genre-label { font-size: 11px; } }
@media (min-width: 721px) { .tt-genre { max-width: 520px; margin-left: auto; } }
`;

function injectStyles() {
  if (document.getElementById("tt-genre-css")) return;
  const s = document.createElement("style");
  s.id = "tt-genre-css";
  s.textContent = CSS;
  document.head.appendChild(s);
}

function mount() {
  const topbar = document.querySelector(".topbar");
  if (!topbar || document.getElementById("ttGenre")) return false;
  injectStyles();
  let stored = null;
  try { stored = window.localStorage; } catch {}
  genre = loadGenre(stored);
  const box = document.createElement("div");
  box.className = "tt-genre";
  box.id = "ttGenre";
  const label = document.createElement("label");
  label.className = "tt-genre-label";
  label.htmlFor = "ttGenreSelect";
  label.id = "ttGenreLabel";
  label.textContent = "Genre / Style";
  const sel = document.createElement("select");
  sel.id = "ttGenreSelect";
  sel.className = "tt-genre-select";
  sel.setAttribute("aria-describedby", "ttGenreActive");
  for (const g of GENRES) {
    const o = document.createElement("option");
    o.value = g.id;
    o.textContent = g.id === "ambient" ? "Ambient / Default" : g.label;
    sel.appendChild(o);
  }
  sel.value = genre;
  const active = document.createElement("p");
  active.className = "tt-genre-active";
  active.id = "ttGenreActive";
  active.setAttribute("aria-live", "polite");
  box.append(label, sel, active);
  topbar.appendChild(box);
  sel.addEventListener("change", () => setGenre(sel.value));
  renderActive();
  return true;
}

function setGenre(v) {
  let stored = null;
  try { stored = window.localStorage; } catch {}
  genre = saveGenre(stored, v);
  const sel = document.getElementById("ttGenreSelect");
  if (sel && sel.value !== genre) sel.value = genre;
  readEngineState();
  if (stage) switchStyle(resolveStyle(genre, regime));
  renderActive();
  publish();
}

function renderActive() {
  const el = document.getElementById("ttGenreActive");
  if (el) el.textContent = activeStyleText(genre, regime);
}

function publish() {
  if (typeof window === "undefined") return;
  window.__tickertoneGenre = {
    genre,
    label: GENRES.find((g) => g.id === genre).label,
    regime,
    volatility: +volatility.toFixed(3),
    activeStyle: activeStyle || resolveStyle(genre, regime),
    activeText: activeStyleText(genre, regime),
    engineAttached: !!stage,
    audioState: stage ? stage.ctx.state : null,
    lastCrossfade: lastPlan,
    splicedInputs: stage ? stage.spliced.length : 0,
    dryLevel: stage && stage.current ? +stage.chains[stage.current].dry.gain.value.toFixed(3) : null,
    soloActive: soloDucked,
    harmonyBars: stats.bars,
    scheduled: { ...stats.scheduled },
    immediateStarts: stats.immediate,
    marketAccents: stats.marketAccents,
    market: marketProfile ? { ...marketProfile } : null,
    keyShift,
    bpm: stage && Number.isFinite(stage.engine.bpm) ? +stage.engine.bpm.toFixed(2) : null,
  };
}

let lastRegime = null, lastVol = null;
function tick() {
  if (!document.getElementById("ttGenre")) mount();
  const engine = readEngineState();
  if (engine) {
    ensureStage();
    if (stage) {
      spliceStage(stage);
      dedupeAnalyser(stage);
      syncMarket();
      applyKeyShift(stage.ctx);
      const want = resolveStyle(genre, regime);
      if (want !== stage.current) switchStyle(want);
      if (regime !== lastRegime || lastVol === null || Math.abs(volatility - lastVol) > 0.03) {
        refreshParams();
        lastRegime = regime;
        lastVol = volatility;
      }
      const silent = !engine.playing || engine.muted;
      if (silent !== layerSilenced) {
        layerSilenced = silent;
        const t = stage.ctx.currentTime;
        for (const c of Object.values(stage.chains)) ramp(c.layer.gain, silent || soloDucked ? 0 : 1, t, 0.12);
        ramp(stage.marketBus.gain, silent || soloDucked ? 0 : 1, t, 0.12);
      }
      const solo = anyDeskSolo();
      if (solo !== soloDucked) {
        soloDucked = solo;
        const t = stage.ctx.currentTime;
        for (const c of Object.values(stage.chains)) ramp(c.layer.gain, solo || layerSilenced ? 0 : 1, t, 0.15);
        ramp(stage.marketBus.gain, solo || layerSilenced ? 0 : 1, t, 0.15);
        refreshParams(); // restore the engine bed to full level while a desk is soloed
      }
    }
  }
  renderActive();
  publish();
  if (document.body && document.body.dataset.ttRegime !== regime) document.body.dataset.ttRegime = regime;
}

function whenReady() {
  let tries = 0;
  const start = () => {
    if (mount() || ++tries > 200) {
      tick();
      setInterval(tick, 250);
      // Attach right after Play creates the engine.
      document.addEventListener("click", (e) => {
        if (e.target.closest && e.target.closest("#playBtn")) setTimeout(tick, 60);
      });
      return;
    }
    setTimeout(start, 50);
  };
  start();
}
if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", whenReady);
  else whenReady();
}

export { setGenre, playSurgeCue, outputPeak, getMixAnalyser };
