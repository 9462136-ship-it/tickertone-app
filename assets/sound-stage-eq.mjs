// TickerTone Live Sound Stage: real-time 3D graphic EQ that opens under the Listen Live hero.
// - Master spectrum: passive AnalyserNode tap on stage.mix (exposed by genre-player as getMixAnalyser()).
// - Desk activity: engine.getDeskLevel(id) for the ten desks; drives tag brightness.
// - Volume surges: "tickertone:surgecue" events flash the Air tag green (up) or rose (down).
// - Desktop defaults to 3D Ribbon + Bars; phones (<768px) default to flat Bars with a 1-tap 3D switch.

import { getMixAnalyser } from "./genre-player.mjs?v=20261221c";
import {
  ZONES, DESKS, DESK_IDS, VIEW_KEY, COLLAPSE_KEY, clamp, isMobileWidth, defaultView, resolveView,
  normalizeView, barCount, freqToX, zoneIndexForX, fftToBands, smoothBands, spatialSmooth,
  TagTracker, loudestTag, layoutTags, easeTo, shouldAnimate, frameInterval,
} from "./sound-stage-eq-core.mjs?v=20261221c";

const CSS = [
".tt-stage-eq { grid-column: 1 / -1; width: 100%; box-sizing: border-box; border-radius: 18px; overflow: hidden;",
"  background: linear-gradient(160deg, rgba(255,255,255,0.07), rgba(255,255,255,0.02) 40%, rgba(124,92,255,0.08)), rgba(16,11,32,0.66);",
"  -webkit-backdrop-filter: blur(14px) saturate(1.3); backdrop-filter: blur(14px) saturate(1.3);",
"  border: 0 solid rgba(255,255,255,0.14); box-shadow: 0 18px 50px rgba(0,0,0,.45), 0 0 28px rgba(255,196,92,.10);",
"  max-height: 0; opacity: 0; transform: translateY(-8px); margin-top: 0;",
"  transition: max-height .55s cubic-bezier(.22,1,.36,1), opacity .4s ease, transform .5s cubic-bezier(.22,1,.36,1), margin-top .4s ease; }",
".tt-stage-eq.is-open { max-height: 900px; opacity: 1; transform: none; margin-top: 10px; border-width: 1px; }",
".tt-stage-eq * { box-sizing: border-box; }",
".tt-seq-head { display: flex; align-items: center; gap: 10px; padding: 12px 14px 8px; flex-wrap: wrap; }",
".tt-seq-title { font: 600 22px/1.1 'Cormorant Garamond', Georgia, serif; color: #fff4d6; }",
".tt-seq-live { display: inline-flex; align-items: center; gap: 5px; padding: 2px 9px; border-radius: 999px; font: 700 11.5px/1.5 Outfit, system-ui, sans-serif; color: #04140c; background: #34d399; box-shadow: 0 0 10px rgba(52,211,153,.7); }",
".tt-seq-sub { font: 400 12.5px Outfit, system-ui, sans-serif; color: #b9b0d6; }",
".tt-seq-seg { margin-left: auto; display: inline-flex; gap: 3px; padding: 3px; border-radius: 12px; background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.12); }",
".tt-seq-seg button { min-height: 34px; padding: 5px 11px; border-radius: 9px; border: 0; background: transparent; color: #f4efff; font: 600 12.5px Outfit, system-ui, sans-serif; cursor: pointer; touch-action: manipulation; }",
".tt-seq-seg button.on { background: linear-gradient(135deg, #ffd76a, #ff7ad9); color: #140a1e; box-shadow: 0 4px 14px rgba(255,196,92,.35); }",
".tt-seq-collapse { width: 36px; height: 36px; border-radius: 10px; display: grid; place-items: center; background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.18); color: #f4efff; font-size: 15px; cursor: pointer; transition: transform .2s; }",
".tt-seq-body { padding: 0 14px 12px; }",
".tt-stage-eq.is-collapsed .tt-seq-body { display: none; }",
".tt-stage-eq.is-collapsed .tt-seq-collapse { transform: rotate(180deg); }",
".tt-seq-canvas { display: block; width: 100%; height: 380px; border-radius: 14px; background: #080512; touch-action: pan-y; }",
".tt-seq-legend { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 8px; margin-top: 10px; }",
".tt-seq-lg { display: flex; align-items: center; gap: 8px; padding: 6px 9px; border-radius: 12px; background: rgba(255,255,255,.04); border: 1px solid rgba(255,255,255,.1); min-width: 0; }",
".tt-seq-lg i { width: 11px; height: 11px; border-radius: 4px; flex: none; }",
".tt-seq-lg b { display: block; font: 600 12.5px Outfit, system-ui, sans-serif; color: #f4efff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }",
".tt-seq-lg small { display: block; font: 400 11px Outfit, system-ui, sans-serif; color: #b9b0d6; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }",
".tt-seq-foot { display: flex; justify-content: space-between; gap: 10px; margin-top: 8px; font: 400 11.5px Outfit, system-ui, sans-serif; color: #b9b0d6; flex-wrap: wrap; }",
"@media (max-width: 767px) {",
"  .tt-seq-head { padding: 10px 10px 6px; gap: 8px; }",
"  .tt-seq-title { font-size: 19px; }",
"  .tt-seq-sub { display: none; }",
"  .tt-seq-seg button { min-height: 40px; padding: 6px 10px; font-size: 12.5px; }",
"  .tt-seq-collapse { width: 40px; height: 40px; }",
"  .tt-seq-body { padding: 0 10px 10px; }",
"  .tt-seq-canvas { height: 340px; }",
"  .tt-seq-legend { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }",
"  .tt-seq-lg:last-child { grid-column: 1 / -1; }",
"}",
"@media (prefers-reduced-motion: reduce) { .tt-stage-eq { transition: none; } }",
].join("\n");

const state = {
  root: null, canvas: null, ctx: null, open: false, collapsed: false, view: null, savedView: null,
  analyser: null, fft: null, bands: null, history: [], lastHist: 0,
  tracker: new TagTracker(), tags: [], tagPos: [], tagInfo: null,
  raf: 0, lastT: 0, lastDraw: 0, frames: 0, surge: null, reduced: false, visible: true, cssW: 0, cssH: 0, dpr: 1,
  peaks: null,
};

function storage() { try { return window.localStorage; } catch { return null; } }
function readLS(k) { const s = storage(); try { return s ? s.getItem(k) : null; } catch { return null; } }
function writeLS(k, v) { const s = storage(); try { if (s) s.setItem(k, v); } catch {} }

function enginePlaying() {
  try { const rt = window.__tickertone; return !!(rt && typeof rt.playing === "function" && rt.playing()); } catch { return false; }
}
function listenLiveActive() {
  const btn = document.getElementById("ttListenLive");
  if (btn) return btn.classList.contains("is-live");
  return enginePlaying();
}
function mobile() { return isMobileWidth(window.innerWidth); }

function injectCSS() {
  if (document.getElementById("tt-seq-css")) return;
  const s = document.createElement("style"); s.id = "tt-seq-css"; s.textContent = CSS; document.head.appendChild(s);
}

const VIEW_LABELS = { desktop: { "3d": "3D Ribbon + Bars", ribbons: "Ribbons", bars: "Bars" }, mobile: { "3d": "3D", ribbons: "Ribbons", bars: "Bars" } };

function legendHTML() {
  return ZONES.map((z) => '<div class="tt-seq-lg" data-zone="' + z.id + '"><i style="background:' + z.color + ';box-shadow:0 0 10px ' + z.color + '"></i><div><b>' +
    z.desks.map((d) => DESKS[d].short).join(" · ") + "</b><small>" + z.name + " · " + z.hz + "</small></div></div>").join("");
}

function build() {
  const hero = document.getElementById("ttMarketHero");
  if (!hero) return false;
  if (document.getElementById("ttSoundStage")) return true;
  injectCSS();
  const el = document.createElement("section");
  el.className = "tt-stage-eq";
  el.id = "ttSoundStage";
  el.setAttribute("aria-label", "Live Sound Stage: 3D graphic equalizer");
  el.setAttribute("aria-hidden", "true");
  el.innerHTML =
    '<div class="tt-seq-head">' +
      '<span class="tt-seq-title">Live Sound Stage</span>' +
      '<span class="tt-seq-live">● LIVE</span>' +
      '<span class="tt-seq-sub">Each tag follows the loudest desk in its range · height follows the real audio</span>' +
      '<div class="tt-seq-seg" role="group" aria-label="Sound Stage view">' +
        '<button type="button" data-view="3d"></button><button type="button" data-view="ribbons"></button><button type="button" data-view="bars"></button>' +
      "</div>" +
      '<button type="button" class="tt-seq-collapse" aria-expanded="true" aria-label="Collapse Live Sound Stage" title="Collapse / expand">⌄</button>' +
    "</div>" +
    '<div class="tt-seq-body">' +
      '<canvas class="tt-seq-canvas" aria-label="Live sound stage visualizer"></canvas>' +
      '<div class="tt-seq-legend">' + legendHTML() + "</div>" +
      '<div class="tt-seq-foot"><span>Frequency → 30 Hz ············ 16 kHz (log)</span><span>Tags follow the loudest desk · surges flash green ▲ / rose ▼</span></div>' +
    "</div>";
  // The hero lives inside the topbar grid, so place the stage after the whole topbar
  // (full width, directly below the Listen Live bar / market pills).
  const topbar = hero.closest(".topbar") || hero;
  topbar.insertAdjacentElement("afterend", el);
  state.root = el;
  state.canvas = el.querySelector("canvas");
  state.ctx = state.canvas.getContext("2d");
  state.savedView = normalizeView(readLS(VIEW_KEY));
  state.collapsed = readLS(COLLAPSE_KEY) === "1";
  try { state.reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch {}
  el.querySelector(".tt-seq-seg").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-view]"); if (!b) return;
    state.view = b.dataset.view; state.savedView = state.view; writeLS(VIEW_KEY, state.view);
    state.history = []; state.bands = null; state.peaks = null;
    renderControls(); drawOnce();
  });
  el.querySelector(".tt-seq-collapse").addEventListener("click", () => {
    state.collapsed = !state.collapsed; writeLS(COLLAPSE_KEY, state.collapsed ? "1" : "0");
    renderControls(); syncLoop(); if (!state.collapsed) setTimeout(drawOnce, 30);
  });
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => { resize(); drawOnce(); }).observe(state.canvas);
  window.addEventListener("resize", () => { renderControls(); resize(); drawOnce(); });
  renderControls();
  return true;
}

function renderControls() {
  const el = state.root; if (!el) return;
  if (!state.view) state.view = resolveView(state.savedView, window.innerWidth);
  const labels = mobile() ? VIEW_LABELS.mobile : VIEW_LABELS.desktop;
  el.querySelectorAll(".tt-seq-seg button").forEach((b) => {
    b.textContent = labels[b.dataset.view];
    b.classList.toggle("on", b.dataset.view === state.view);
    b.setAttribute("aria-pressed", b.dataset.view === state.view ? "true" : "false");
  });
  el.classList.toggle("is-collapsed", state.collapsed);
  const c = el.querySelector(".tt-seq-collapse");
  c.setAttribute("aria-expanded", state.collapsed ? "false" : "true");
  c.setAttribute("aria-label", state.collapsed ? "Expand Live Sound Stage" : "Collapse Live Sound Stage");
  el.dataset.view = state.view;
}

function resize() {
  const cv = state.canvas; if (!cv) return;
  const w = Math.max(1, Math.round(cv.clientWidth)), h = Math.max(1, Math.round(cv.clientHeight));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (w === state.cssW && h === state.cssH && dpr === state.dpr) return;
  state.cssW = w; state.cssH = h; state.dpr = dpr;
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
}

// ---------------- audio ----------------
function ensureAnalyser() {
  if (state.analyser) return state.analyser;
  try {
    const a = typeof getMixAnalyser === "function" ? getMixAnalyser() : null;
    if (a) { state.analyser = a; state.fft = new Uint8Array(a.frequencyBinCount); }
  } catch {}
  return state.analyser;
}

function readDesks() {
  const rt = window.__tickertone; const eng = rt && rt.engine;
  const out = {};
  for (const id of DESK_IDS) {
    let v = 0;
    try { if (eng && typeof eng.getDeskLevel === "function") v = eng.getDeskLevel(id) || 0; } catch {}
    out[id] = v;
  }
  const mx = Math.max(...Object.values(out), 1e-6);
  for (const id of DESK_IDS) out[id] = clamp(out[id] / Math.max(mx, 0.02), 0, 1) * clamp(mx / 0.05, 0, 1);
  return out;
}

if (typeof window !== "undefined") {
  window.addEventListener("tickertone:surgecue", (e) => {
    const d = e && e.detail; if (!d) return;
    state.surge = { direction: d.direction === "down" ? "down" : "up", symbol: d.symbol || null, until: performance.now() + 2600 };
  });
}

// ---------------- drawing helpers ----------------
function hexA(h, a) { const n = parseInt(h.slice(1), 16); return "rgba(" + ((n >> 16) & 255) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + a + ")"; }

function projector(W, H, mob, view) {
  const flat = view === "bars";
  const hz = H * (mob ? 0.2 : 0.18);
  const frontY = H * 0.88;
  const zNear = 1, zFar = mob ? 3.6 : 4.2;
  const spread = W * (mob ? 0.455 : 0.44);
  const amp = H * (mob ? 0.36 : 0.42);
  return (x, y, z) => {
    if (flat) {
      const L = W * 0.03, R = W * 0.97;
      return [L + x * (R - L), frontY - y * (frontY - H * 0.32), 1];
    }
    const inv = (1 / z - 1 / zFar) / (1 / zNear - 1 / zFar);
    const s = 0.42 + 0.58 * inv;
    const base = hz + (frontY - hz) * inv;
    return [W / 2 + (x - 0.5) * 2 * spread * s, base - y * amp * s, s];
  };
}

function resample(bands, x) {
  const n = bands.length; const p = clamp(x, 0, 1) * (n - 1); const i = Math.floor(p), f = p - i;
  return bands[i] * (1 - f) + bands[Math.min(n - 1, i + 1)] * f;
}

function drawTags(ctx, W, H, mob, proj, bands, tagInfo, dt, now) {
  const fs1 = mob ? 12.5 : 14, fs2 = mob ? 10.5 : 11.5;
  const surgeOn = state.surge && now < state.surge.until;
  const loud = loudestTag(tagInfo);
  const metas = tagInfo.map((t, zi) => {
    const d = DESKS[t.desk] || DESKS[ZONES[zi].desks[0]];
    const title = mob ? d.short : d.name;
    const sub = mob ? "" : d.instrument;
    ctx.font = "600 " + fs1 + "px Outfit, system-ui, sans-serif"; const w1 = ctx.measureText(title).width;
    ctx.font = fs2 + "px Outfit, system-ui, sans-serif"; const w2 = sub ? ctx.measureText(sub).width : 0;
    const surgeTag = zi === 4 && surgeOn;
    const extra = surgeTag ? (mob ? 16 : 64) : 0;
    return { title, sub, w: Math.max(w1, w2) + (mob ? 30 : 38) + extra, h: sub ? 44 : (mob ? 28 : 32), color: surgeTag ? (state.surge.direction === "down" ? "#fb7185" : "#34d399") : ZONES[zi].color, surgeTag };
  });
  const anchors = tagInfo.map((_, zi) => {
    let best = null;
    for (let i = 0; i <= 80; i++) {
      const x = i / 80; if (zoneIndexForX(x) !== zi) continue;
      const v = resample(bands, x); if (!best || v > best.v) best = { x, v };
    }
    if (!best) { const z = ZONES[zi]; best = { x: freqToX(Math.sqrt(z.f0 * z.f1)), v: 0.1 }; }
    return proj(best.x, Math.max(best.v, 0.04), 1);
  });
  const laid = layoutTags(metas.map((m, i) => ({ anchorX: anchors[i][0], anchorY: anchors[i][1], w: m.w, h: m.h })), { width: W, height: H, mobile: mob, gap: mob ? 6 : 8, top: mob ? 6 : 10 });
  laid.forEach((p, i) => {
    const prev = state.tagPos[i] || {};
    state.tagPos[i] = { x: easeTo(prev.x, p.x, dt, 0.22), y: p.y, w: p.w, h: p.h, leaderX: easeTo(prev.leaderX, p.leaderX, dt, 0.22) };
  });
  const placed = [];
  laid.forEach((p, i) => {
    const m = metas[i], q = state.tagPos[i], a = anchors[i];
    const lvl = clamp(tagInfo[i].level || 0, 0, 1);
    // leader + anchor dot
    ctx.strokeStyle = hexA(m.color, 0.55 + 0.35 * lvl); ctx.lineWidth = mob ? 1.2 : 1.5;
    ctx.beginPath(); ctx.moveTo(q.leaderX, q.y + q.h); ctx.lineTo(a[0], a[1] - 5); ctx.stroke();
    ctx.beginPath(); ctx.arc(a[0], a[1] - 3, (mob ? 3.5 : 4.5) + 2 * lvl, 0, Math.PI * 2);
    ctx.fillStyle = m.color; ctx.shadowColor = m.color; ctx.shadowBlur = 8 + 14 * lvl; ctx.fill(); ctx.shadowBlur = 0;
    ctx.strokeStyle = "rgba(255,255,255,.9)"; ctx.lineWidth = 1.2; ctx.stroke();
    // pill
    const x = q.x, y = q.y;
    const hot = i === loud || m.surgeTag;
    ctx.beginPath(); ctx.roundRect(x, y, q.w, q.h, Math.min(12, q.h / 2));
    const pg = ctx.createLinearGradient(x, y, x, y + q.h); pg.addColorStop(0, "rgba(30,22,54,0.94)"); pg.addColorStop(1, "rgba(14,10,28,0.94)");
    ctx.fillStyle = pg;
    ctx.shadowColor = hexA(m.color, hot ? 0.85 : 0.4); ctx.shadowBlur = hot ? 20 : 10; ctx.fill(); ctx.shadowBlur = 0;
    ctx.strokeStyle = hexA(m.color, hot ? 1 : 0.7); ctx.lineWidth = hot ? 2 : 1.3; ctx.stroke();
    ctx.globalAlpha = 0.6 + 0.4 * lvl;
    ctx.beginPath(); ctx.arc(x + (mob ? 11 : 13), y + q.h / 2, mob ? 4 : 4.5, 0, Math.PI * 2); ctx.fillStyle = m.color; ctx.fill();
    ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
    const tx = x + (mob ? 20 : 24);
    if (m.sub) {
      ctx.font = "600 " + fs1 + "px Outfit, system-ui, sans-serif"; ctx.fillStyle = "#fff8ea"; ctx.fillText(m.title, tx, y + q.h * 0.45);
      ctx.font = fs2 + "px Outfit, system-ui, sans-serif"; ctx.fillStyle = "#cfc4ee"; ctx.fillText(m.sub, tx, y + q.h * 0.8);
    } else {
      ctx.font = "600 " + fs1 + "px Outfit, system-ui, sans-serif"; ctx.fillStyle = "#fff8ea"; ctx.fillText(m.title, tx, y + q.h / 2 + fs1 * 0.36);
    }
    if (m.surgeTag) {
      const arrow = state.surge.direction === "down" ? "▼" : "▲";
      const label = mob ? arrow : (state.surge.symbol ? state.surge.symbol + " " : "Surge ") + arrow;
      ctx.font = "700 " + fs1 + "px Outfit, system-ui, sans-serif"; ctx.fillStyle = m.color;
      ctx.fillText(label, x + q.w - ctx.measureText(label).width - 9, y + q.h / 2 + fs1 * 0.36);
    }
    ctx.globalAlpha = 1;
    placed.push({ x, y, w: q.w, h: q.h, zone: i, desk: tagInfo[i].desk, title: m.title, surge: !!m.surgeTag });
  });
  state.tags = placed;
}

function draw(dt, now) {
  const cv = state.canvas, ctx = state.ctx; if (!cv || !ctx) return;
  resize();
  const W = state.cssW, H = state.cssH; if (W < 2 || H < 2) return;
  const mob = mobile();
  const view = state.view || resolveView(state.savedView, window.innerWidth);
  ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  const bg = ctx.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, "#0d0920"); bg.addColorStop(1, "#06040d");
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  const gl = ctx.createRadialGradient(W * 0.5, H * 0.95, 10, W * 0.5, H * 0.95, W * 0.6); gl.addColorStop(0, "rgba(255,184,77,0.13)"); gl.addColorStop(1, "rgba(255,184,77,0)");
  ctx.fillStyle = gl; ctx.fillRect(0, 0, W, H);

  const bands = state.bands || new Float32Array(barCount(window.innerWidth, view));
  const proj = projector(W, H, mob, view);
  const zNear = 1, zFar = mob ? 3.6 : 4.2;
  const dz = mob ? 0.22 : 0.26, zBarBack = zNear + dz;
  const show3D = view !== "bars";
  const showBars = view !== "ribbons";

  if (show3D) {
    ctx.lineWidth = 1;
    for (let i = 0; i <= 20; i++) { const x = i / 20; const a = proj(x, 0, zNear), b = proj(x, 0, zFar);
      ctx.strokeStyle = "rgba(255,255,255," + (i % 5 === 0 ? 0.13 : 0.06) + ")"; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); }
    for (let d = 0; d < 10; d++) { const z = zNear + (zFar - zNear) * (d / 9); const a = proj(0, 0, z), b = proj(1, 0, z);
      ctx.strokeStyle = "rgba(255,255,255," + 0.1 * a[2] + ")"; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); }

    const hist = state.history;
    const N = mob ? 96 : 180;
    const maxSlices = mob ? 7 : 11;
    for (let k = hist.length - 1; k >= 0; k--) {
      const hb = hist[k];
      const z = zBarBack + 0.12 + k * ((zFar - zBarBack - 0.12) / Math.max(1, maxSlices - 1));
      if (z > zFar) continue;
      const fade = 1 - 0.8 * (k / Math.max(1, maxSlices - 1));
      const pts = []; for (let i = 0; i <= N; i++) { const x = i / N; pts.push([x, resample(hb, x)]); }
      const base = proj(0, 0, z)[1];
      ctx.beginPath(); ctx.moveTo(proj(0, 0, z)[0], base);
      for (const [x, v] of pts) { const p = proj(x, v * 0.92, z); ctx.lineTo(p[0], p[1]); }
      ctx.lineTo(proj(1, 0, z)[0], base); ctx.closePath();
      const L = proj(0, 0, z)[0], R = proj(1, 0, z)[0];
      const hg = ctx.createLinearGradient(L, 0, R, 0);
      for (let zi = 0; zi < ZONES.length; zi++) hg.addColorStop(clamp((freqToX(ZONES[zi].f0) + freqToX(ZONES[zi].f1)) / 2, 0, 1), hexA(ZONES[zi].color, 0.34 * fade + 0.04));
      ctx.fillStyle = hg; ctx.fill();
      ctx.save(); ctx.clip();
      const top = proj(0, 0, zFar)[1];
      const vg = ctx.createLinearGradient(0, top + (base - top) * 0.25, 0, base); vg.addColorStop(0, "rgba(8,5,16,0)"); vg.addColorStop(1, "rgba(8,5,16,0.85)");
      ctx.fillStyle = vg; ctx.fillRect(L, 0, R - L, H); ctx.restore();
      for (let i = 0; i < N; i++) {
        const [x0, v0] = pts[i], [x1, v1] = pts[i + 1]; const col = ZONES[zoneIndexForX((x0 + x1) / 2)].color;
        const p0 = proj(x0, v0 * 0.92, z), p1 = proj(x1, v1 * 0.92, z);
        ctx.beginPath(); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]);
        ctx.strokeStyle = hexA(col, (k === 0 ? 0.85 : 0.55) * fade); ctx.lineWidth = (k === 0 ? 2.4 : 1.5) * p0[2]; ctx.stroke();
      }
    }
  }

  const NB = bands.length;
  if (showBars) {
    for (let b = 0; b < NB; b++) {
      const x0 = (b + 0.14) / NB, x1 = (b + 0.86) / NB, xm = (x0 + x1) / 2;
      const v = Math.max(0.015, bands[b]); const col = ZONES[zoneIndexForX(xm)].color;
      if (!show3D) {
        const a = proj(x0, 0, 1), c = proj(x1, v, 1);
        const g = ctx.createLinearGradient(0, c[1], 0, a[1]); g.addColorStop(0, hexA(col, 0.98)); g.addColorStop(1, hexA(col, 0.28));
        ctx.fillStyle = g; ctx.beginPath(); ctx.roundRect(a[0], c[1], Math.max(1, c[0] - a[0]), a[1] - c[1], Math.min(4, (c[0] - a[0]) / 2)); ctx.fill();
        ctx.fillStyle = "rgba(255,255,255,0.75)"; ctx.fillRect(a[0], c[1], Math.max(1, c[0] - a[0]), 2);
        continue;
      }
      const f = [proj(x0, 0, zNear), proj(x1, 0, zNear), proj(x1, v, zNear), proj(x0, v, zNear)];
      const t = [proj(x0, 0, zBarBack), proj(x1, 0, zBarBack), proj(x1, v, zBarBack), proj(x0, v, zBarBack)];
      ctx.fillStyle = hexA(col, 0.3); ctx.beginPath(); ctx.moveTo(f[1][0], f[1][1]); ctx.lineTo(t[1][0], t[1][1]); ctx.lineTo(t[2][0], t[2][1]); ctx.lineTo(f[2][0], f[2][1]); ctx.closePath(); ctx.fill();
      const tg = ctx.createLinearGradient(t[3][0], t[3][1], f[3][0], f[3][1]); tg.addColorStop(0, hexA(col, 0.55)); tg.addColorStop(1, "#ffffff");
      ctx.fillStyle = tg; ctx.globalAlpha = 0.9; ctx.beginPath(); ctx.moveTo(f[3][0], f[3][1]); ctx.lineTo(f[2][0], f[2][1]); ctx.lineTo(t[2][0], t[2][1]); ctx.lineTo(t[3][0], t[3][1]); ctx.closePath(); ctx.fill(); ctx.globalAlpha = 1;
      const g = ctx.createLinearGradient(0, f[3][1], 0, f[0][1]); g.addColorStop(0, hexA(col, 0.95)); g.addColorStop(0.55, hexA(col, 0.62)); g.addColorStop(1, hexA(col, 0.22));
      ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(f[0][0], f[0][1]); ctx.lineTo(f[1][0], f[1][1]); ctx.lineTo(f[2][0], f[2][1]); ctx.lineTo(f[3][0], f[3][1]); ctx.closePath(); ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.16)"; ctx.fillRect(f[0][0] + 1.5, f[3][1] + 3, Math.max(1, (f[1][0] - f[0][0]) * 0.18), Math.max(0, f[0][1] - f[3][1] - 4));
    }
    if (!state.peaks || state.peaks.length !== NB) state.peaks = new Float32Array(NB);
    for (let b = 0; b < NB; b++) {
      state.peaks[b] = Math.max(bands[b], state.peaks[b] - dt * 0.35);
      const x0 = (b + 0.14) / NB, x1 = (b + 0.86) / NB;
      const p = proj(x0, state.peaks[b] + 0.02, zNear), q = proj(x1, state.peaks[b] + 0.02, zNear);
      ctx.strokeStyle = "rgba(255,255,255,0.55)"; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke();
    }
  }

  if (show3D) {
    const N = mob ? 96 : 180;
    for (let i = 0; i < N; i++) {
      const x0 = i / N, x1 = (i + 1) / N; const col = ZONES[zoneIndexForX((x0 + x1) / 2)].color;
      const zz = showBars ? zNear : zNear + 0.05;
      const p0 = proj(x0, resample(bands, x0) + 0.012, zz), p1 = proj(x1, resample(bands, x1) + 0.012, zz);
      ctx.beginPath(); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]);
      ctx.strokeStyle = hexA(col, 0.95); ctx.lineWidth = mob ? 3.2 : 4.2; ctx.lineCap = "round";
      ctx.shadowColor = col; ctx.shadowBlur = 18; ctx.stroke(); ctx.shadowBlur = 0;
      ctx.strokeStyle = "rgba(255,255,255,0.7)"; ctx.lineWidth = mob ? 1.2 : 1.5; ctx.stroke();
    }
  }

  const ticks = mob ? [[30, "30"], [120, "120"], [500, "500"], [2000, "2k"], [6000, "6k"], [16000, "16k"]] : [[30, "30 Hz"], [120, "120"], [500, "500"], [2000, "2 kHz"], [6000, "6 kHz"], [16000, "16 kHz"]];
  ctx.font = (mob ? 10.5 : 12) + "px Outfit, system-ui, sans-serif"; ctx.fillStyle = "rgba(207,196,238,0.85)"; ctx.textAlign = "center";
  for (const [f, l] of ticks) { const p = proj(freqToX(f), 0, zNear); ctx.fillText(l, p[0], Math.min(H - 5, p[1] + (mob ? 15 : 18))); }

  const tagInfo = state.tagInfo || ZONES.map((z, zi) => ({ zone: zi, desk: z.desks[0], level: 0 }));
  drawTags(ctx, W, H, mob, proj, bands, tagInfo, dt, now);
  state.frames++;
}

function drawOnce() { if (state.open && !state.collapsed) { try { draw(0.016, performance.now()); } catch (e) { console.warn("sound stage draw", e); } } }

// ---------------- loop ----------------
function active() {
  return shouldAnimate({ open: state.open, collapsed: state.collapsed, playing: enginePlaying(), hidden: document.hidden }) && state.visible;
}

function frame(t) {
  state.raf = 0;
  if (!active()) { if (state.open && !state.collapsed && !document.hidden) drawOnce(); return; }
  const dt = Math.min(0.1, state.lastT ? (t - state.lastT) / 1000 : 0.016); state.lastT = t;
  const minGap = frameInterval(state.reduced);
  if (!minGap || t - state.lastDraw >= minGap) {
    state.lastDraw = t;
    const view = state.view || resolveView(state.savedView, window.innerWidth);
    const NB = barCount(window.innerWidth, view);
    const an = ensureAnalyser();
    let target = new Float32Array(NB);
    if (an) { an.getByteFrequencyData(state.fft); target = fftToBands(state.fft, an.context.sampleRate, NB); }
    if (!state.bands || state.bands.length !== NB) state.bands = new Float32Array(NB);
    state.bands = smoothBands(state.bands, spatialSmooth(target, 0.35), dt);
    if (t - state.lastHist > 110) { state.lastHist = t; state.history.unshift(Float32Array.from(state.bands)); if (state.history.length > (mobile() ? 7 : 11)) state.history.pop(); }
    state.tagInfo = state.tracker.update(readDesks(), dt, t);
    try { draw(dt, t); } catch (e) { console.warn("sound stage draw", e); }
  }
  state.raf = requestAnimationFrame(frame);
}

function syncLoop() {
  if (active()) { if (!state.raf) { state.lastT = 0; state.raf = requestAnimationFrame(frame); } }
  else if (state.raf) { cancelAnimationFrame(state.raf); state.raf = 0; }
}

function setOpen(open) {
  if (!state.root || open === state.open) return;
  state.open = open;
  state.root.classList.toggle("is-open", open);
  state.root.setAttribute("aria-hidden", open ? "false" : "true");
  if (open) { resize(); renderControls(); setTimeout(drawOnce, 60); }
  syncLoop();
}

function poll() {
  if (!state.root && !build()) return;
  setOpen(listenLiveActive());
  syncLoop();
}

function publishDebug() {
  window.__tickertoneSoundStage = {
    get open() { return state.open; },
    get collapsed() { return state.collapsed; },
    get view() { return state.view; },
    get defaultView() { return defaultView(window.innerWidth); },
    get frames() { return state.frames; },
    get running() { return !!state.raf; },
    get analyserTapped() { return !!state.analyser; },
    get bars() { return state.bands ? state.bands.length : 0; },
    get tags() { return state.tags.map((t) => ({ ...t })); },
    get bandMax() { return state.bands ? Math.max(...state.bands) : 0; },
  };
}

function start() {
  let tries = 0;
  const tick = () => { if (build() || ++tries > 400) { poll(); setInterval(poll, 400); publishDebug(); return; } setTimeout(tick, 50); };
  tick();
  document.addEventListener("visibilitychange", () => { syncLoop(); if (!document.hidden) drawOnce(); });
  document.addEventListener("click", () => setTimeout(poll, 80));
  if (typeof IntersectionObserver !== "undefined") {
    const io = new IntersectionObserver((es) => { for (const e of es) state.visible = e.isIntersecting; syncLoop(); }, { threshold: 0.01 });
    const wait = setInterval(() => { if (state.root) { io.observe(state.root); clearInterval(wait); } }, 200);
  }
}
if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
}
