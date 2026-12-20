// TickerTone Genre / Style dropdown + live genre engine (staged locally — not deployed).
// - Native <select> in the sticky player header next to Play / Mute-Stop (mobile thumb reach,
//   OS picker never clips on small viewports).
// - Selection persisted in localStorage ("auto" on first visit).
// - Style chains are spliced in front of the speakers; switching crossfades with equal-power
//   curves while playback continues. Each chain recolours the mix and adds a quiet
//   accompaniment locked to the Circle-of-Fifths bar harmony (tickertone:harmony events).

import {
  GENRES, CROSSFADE_SECONDS, normalizeGenre, normalizeRegime, resolveStyle, activeStyleText,
  loadGenre, saveGenre, volatilityOf, styleParams, layerPlan, crossfadeCurves, crossfadePlan,
} from "./genre-styles.mjs?v=20261220b";

// ---------------- destination feed tracking ----------------
// Other modules (regional timbre) splice themselves between the engine analyser and the
// speakers. Tracking connections into each AudioDestinationNode lets the genre stage sit last
// in the chain no matter which module spliced first, and re-splice if something reconnects.
const feeders = new WeakMap(); // destination -> Set(nodes)
const outs = new WeakMap(); // node -> Set(targets) for plain node-to-node connections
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
        for (const set of feeders && allDestSets) set.delete(this);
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

function buildStage(engine) {
  const ctx = engine.ctx;
  const dest = ctx.destination;
  const input = ctx.createGain();
  const chains = {};
  for (const id of ["ambient", "lofi", "jazz", "synthwave", "cinematic", "acoustic", "auto_bright", "auto_mellow", "auto_dark", "auto_nocturnal"]) {
    chains[id] = buildChain(ctx, input, id);
  }
  if (!feeders.has(dest)) feeders.set(dest, new Set());
  allDestSets.push(feeders.get(dest));
  const s = { ctx, dest, input, chains, engine, current: null, previous: null, fadeUntil: 0, spliced: [] };
  spliceStage(s);
  return s;
}

function buildChain(ctx, input, id) {
  const hp = ctx.createBiquadFilter(); hp.type = "highpass";
  const low = ctx.createBiquadFilter(); low.type = "lowshelf"; low.frequency.value = 180;
  const mid = ctx.createBiquadFilter(); mid.type = "peaking"; mid.Q.value = 0.9;
  const high = ctx.createBiquadFilter(); high.type = "highshelf"; high.frequency.value = 3800;
  const shaper = ctx.createWaveShaper();
  const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.Q.value = 0.6;
  const level = ctx.createGain(); level.gain.value = 1;
  const fade = ctx.createGain(); fade.gain.value = 0;
  input.connect(hp); hp.connect(low); low.connect(mid); mid.connect(high); high.connect(shaper);
  shaper.connect(lp); lp.connect(level);

  // Chorus (modulated short delay), blended in parallel.
  const chDelay = ctx.createDelay(0.1);
  const chLfo = ctx.createOscillator(); chLfo.frequency.value = 0.35 + Math.random() * 0.2;
  const chDepth = ctx.createGain(); chDepth.gain.value = 0.0025;
  chLfo.connect(chDepth); chDepth.connect(chDelay.delayTime); chLfo.start();
  const chWet = ctx.createGain(); chWet.gain.value = 0;
  lp.connect(chDelay); chDelay.connect(chWet); chWet.connect(level);

  // Echo (filtered feedback delay).
  const dl = ctx.createDelay(1.5);
  const dlLp = ctx.createBiquadFilter(); dlLp.type = "lowpass"; dlLp.frequency.value = 2600;
  const dlFb = ctx.createGain(); dlFb.gain.value = 0;
  const dlWet = ctx.createGain(); dlWet.gain.value = 0;
  lp.connect(dl); dl.connect(dlLp); dlLp.connect(dlFb); dlFb.connect(dl); dlLp.connect(dlWet); dlWet.connect(level);

  // Accompaniment layer for this style (kept separate so Solo can duck it).
  const layer = ctx.createGain(); layer.gain.value = 1;
  layer.connect(lp);

  level.connect(fade);
  return { id, hp, low, mid, high, shaper, lp, level, fade, chDelay, chWet, dl, dlFb, dlWet, layer, drive: -1 };
}

// Put the stage between every other node feeding the speakers and the speakers.
function spliceStage(s) {
  const set = feeders.get(s.dest) || new Set();
  const outs = Object.values(s.chains).map((c) => c.fade);
  let changed = false;
  for (const node of [...set]) {
    if (outs.includes(node)) continue;
    try { NativeDisconnect.call(node, s.dest); } catch {}
    set.delete(node);
    NativeConnect.call(node, s.input);
    s.spliced.push(node);
    changed = true;
  }
  for (const o of outs) {
    if (!set.has(o)) { NativeConnect.call(o, s.dest); set.add(o); changed = true; }
  }
  return changed;
}

// If a later splice (regional timbre) re-taps the analyser while the analyser still feeds the
// genre stage directly, drop the direct tap so the signal is not heard twice.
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
}

function refreshParams() {
  if (!stage) return;
  for (const c of Object.values(stage.chains)) {
    const r = c.id.startsWith("auto_") ? autoRegimeOf(c.id) : regime;
    applyParams(c, styleParams(c.id, r, volatility));
  }
}
function autoRegimeOf(id) {
  return { auto_bright: "bullish", auto_mellow: "sideways", auto_dark: "falling", auto_nocturnal: "overnight" }[id] || "sideways";
}

// Equal-power crossfade from the current style chain to the next; playback is never stopped.
function switchStyle(next, immediate = false) {
  if (!stage || !next || next === stage.current) return false;
  const t = stage.ctx.currentTime;
  const dur = immediate ? 0.05 : CROSSFADE_SECONDS;
  const { out, inn } = crossfadeCurves(64);
  const prev = stage.current ? stage.chains[stage.current] : null;
  const to = stage.chains[next];
  // Retire any chain that was still fading out from an earlier rapid switch.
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

function ensureStage() {
  const engine = readEngineState();
  if (!engine || !engine.ctx) return false;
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

// ---------------- accompaniment layer ----------------
let lastHarmony = null;
function chordTones(detail) {
  const tones = (detail && Array.isArray(detail.piano) && detail.piano.length ? detail.piano : detail && detail.pad) || [62, 65, 69];
  return tones.map((m) => Math.round(m));
}

function env(ctx, dest, t, peak, attack, decay, release) {
  const g = ctx.createGain();
  const p = Math.max(0.0002, peak);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(p, t + attack);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0001, p * decay), t + attack + release * 0.45);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + release);
  g.connect(dest);
  return g;
}

function note(ctx, dest, midi, t, dur, peak, voice) {
  const f = midiHz(midi);
  const stop = t + dur + 0.1;
  const osc = ctx.createOscillator();
  let g;
  if (voice === "pad" || voice === "strings") {
    osc.type = voice === "strings" ? "sawtooth" : "triangle";
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass";
    lp.frequency.value = voice === "strings" ? 1800 : 1200;
    g = env(ctx, dest, t, peak, Math.min(0.9, dur * 0.35), 0.8, dur);
    osc.connect(lp); lp.connect(g);
    if (voice === "strings") {
      const o2 = ctx.createOscillator(); o2.type = "sawtooth"; o2.frequency.value = f * 1.006;
      o2.connect(lp); o2.start(t); o2.stop(stop);
    }
  } else if (voice === "epiano") {
    osc.type = "sine";
    g = env(ctx, dest, t, peak, 0.008, 0.35, dur);
    const mod = ctx.createOscillator(); mod.type = "sine"; mod.frequency.value = f * 2;
    const md = ctx.createGain();
    md.gain.setValueAtTime(f * 0.9, t);
    md.gain.exponentialRampToValueAtTime(f * 0.05, t + 0.5);
    mod.connect(md); md.connect(osc.frequency);
    mod.start(t); mod.stop(stop);
    osc.connect(g);
  } else if (voice === "saw") {
    osc.type = "sawtooth";
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 2400;
    g = env(ctx, dest, t, peak, 0.006, 0.3, dur);
    osc.connect(lp); lp.connect(g);
  } else if (voice === "bass") {
    osc.type = "triangle";
    g = env(ctx, dest, t, peak, 0.01, 0.4, dur);
    osc.connect(g);
  } else { // pluck
    osc.type = "triangle";
    g = env(ctx, dest, t, peak, 0.004, 0.18, dur);
    osc.connect(g);
  }
  osc.frequency.value = f;
  osc.start(t); osc.stop(stop);
}

function rideTick(ctx, dest, t, peak) {
  const len = Math.floor(ctx.sampleRate * 0.08);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.018));
  const src = ctx.createBufferSource(); src.buffer = buf;
  const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 6200; bp.Q.value = 1.4;
  const g = ctx.createGain(); g.gain.value = peak;
  src.connect(bp); bp.connect(g); g.connect(dest);
  src.start(t);
}

function scheduleLayer(styleId, detail) {
  const chain = stage.chains[styleId];
  if (!chain) return;
  const engine = stage.engine;
  if (!engine.playing || engine.muted) return;
  const r = styleId.startsWith("auto_") ? autoRegimeOf(styleId) : normalizeRegime(detail.regime || regime);
  const plan = layerPlan(styleId, r, volatility);
  const ctx = stage.ctx;
  const now = ctx.currentTime;
  const t0 = Math.max(detail.audioTime || now, now + 0.01);
  const bar = Math.max(1.2, Math.min(8, detail.barSeconds || 3.5));
  const step = bar / 16;
  const tones = chordTones(detail);
  const bassMidi = Math.round(Number.isFinite(detail.bass) ? detail.bass : 38) + (plan.octave < 0 ? 0 : 0);
  const dest = chain.layer;
  const oct = plan.octave;
  plan.steps.forEach((s, i) => {
    const t = t0 + s.step * step;
    if (s.kind === "chord") {
      const dur = s.step === 0 && plan.steps.length <= 2 ? bar * 0.95 : step * 5;
      tones.forEach((m) => note(ctx, dest, m + oct, t, dur, plan.level / Math.max(1, tones.length) * 1.4, plan.voice));
    } else if (s.kind === "arp") {
      const m = tones[i % tones.length] + 12;
      note(ctx, dest, m, t, step * 1.8, plan.level, plan.voice);
    } else if (s.kind === "root") {
      note(ctx, dest, bassMidi + 12, t, step * 3, plan.level, plan.voice);
    } else {
      const idx = Number(s.kind.slice(1)) || 0;
      note(ctx, dest, tones[idx % tones.length], t, step * 2.4, plan.level, plan.voice);
    }
  });
  plan.bass.forEach((b, i) => {
    const m = i % 2 === 0 ? bassMidi : bassMidi + 7;
    note(ctx, dest, m, t0 + b * step, step * 3.2, plan.level * 0.9, "bass");
  });
  plan.ride.forEach((b, i) => rideTick(ctx, dest, t0 + b * step, plan.rideLevel * (i % 2 ? 0.6 : 1)));
}

if (typeof window !== "undefined") {
  window.addEventListener("tickertone:harmony", (ev) => {
    lastHarmony = ev.detail || null;
    if (!lastHarmony || !ensureStage()) return;
    const targets = new Set([stage.current]);
    if (stage.previous && stage.ctx.currentTime < stage.fadeUntil) targets.add(stage.previous);
    for (const id of targets) if (id) scheduleLayer(id, lastHarmony);
  });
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
      }
      const solo = anyDeskSolo();
      if (solo !== soloDucked) {
        soloDucked = solo;
        const t = stage.ctx.currentTime;
        for (const c of Object.values(stage.chains)) ramp(c.layer.gain, solo || layerSilenced ? 0 : 1, t, 0.15);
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

export { setGenre };
