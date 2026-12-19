// TickerTone "Watch Intro" button + modal player for the 1400s candlestick intro video.
// The video never loads or plays until the visitor taps the button (preload="none", no autoplay).

const VIDEO_SRC = "/assets/tickertone-intro.mp4";
const POSTER_SRC = "/assets/tickertone-intro-poster.jpg";

const CSS = `
.topbar .transport.tt-intro-transport { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.tt-intro-btn {
  border: 1px solid rgba(212, 165, 116, 0.55);
  background: linear-gradient(180deg, #1f2530, #161b23);
  color: var(--gold-2, #e8d3b0);
  border-radius: 999px;
  padding: 10px 16px;
  min-width: 0;
  font: inherit;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  touch-action: manipulation;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}
.tt-intro-btn:hover, .tt-intro-btn:focus-visible { border-color: var(--gold, #d4a574); }
.tt-intro-btn .tt-intro-ico { color: var(--gold, #d4a574); font-size: 0.85em; }
/* Phones (<=720px): transport is a 3-column grid, so fill the column. */
@media (max-width: 720px) {
  .tt-intro-btn { width: 100%; min-height: 48px; padding: 10px 8px; }
}
/* Tablets: transport is a wrapping flex row; keep the button beside Mute / Stop. */
@media (min-width: 721px) and (pointer: coarse) {
  .tt-intro-btn { min-height: 44px; }
}
@media (max-width: 600px) {
  .topbar .tt-intro-btn { min-height: 44px; padding: 8px 6px; font-size: 14px; }
}
@media (max-width: 360px) {
  .topbar .tt-intro-btn { font-size: 13px; gap: 4px; }
  .topbar .play, .topbar .stop { font-size: 14px; }
}

.tt-intro-overlay {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: calc(12px + env(safe-area-inset-top)) calc(12px + env(safe-area-inset-right)) calc(12px + env(safe-area-inset-bottom)) calc(12px + env(safe-area-inset-left));
  background: rgba(5, 6, 8, 0.82);
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
  box-sizing: border-box;
}
.tt-intro-overlay[hidden] { display: none; }
.tt-intro-dialog {
  position: relative;
  width: min(960px, 100%);
  max-height: 100%;
  display: flex;
  flex-direction: column;
  background: #0f1217;
  border: 1px solid rgba(212, 165, 116, 0.6);
  border-radius: 16px;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.6), 0 0 0 1px rgba(232, 211, 176, 0.08) inset;
  overflow: hidden;
  color: #ece7de;
}
.tt-intro-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px 10px 16px;
}
.tt-intro-title {
  margin: 0;
  font-family: "Cormorant Garamond", Georgia, serif;
  font-weight: 600;
  font-size: 22px;
  color: var(--gold-2, #e8d3b0);
  letter-spacing: 0.01em;
}
.tt-intro-close {
  flex: 0 0 auto;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  border: 1px solid rgba(212, 165, 116, 0.5);
  background: #1b212b;
  color: var(--gold-2, #e8d3b0);
  font-size: 26px;
  line-height: 1;
  cursor: pointer;
  touch-action: manipulation;
}
.tt-intro-close:hover, .tt-intro-close:focus-visible { border-color: var(--gold, #d4a574); }
.tt-intro-video {
  display: block;
  width: 100%;
  aspect-ratio: 16 / 9;
  max-height: calc(100vh - 120px);
  background: #000;
  object-fit: contain;
}
body.tt-intro-open { overflow: hidden; }
`;

function injectStyles() {
  if (document.getElementById("tt-intro-style")) return;
  const s = document.createElement("style");
  s.id = "tt-intro-style";
  s.textContent = CSS;
  document.head.appendChild(s);
}

let overlay = null;
let video = null;
let lastFocus = null;
let pausedEngineForIntro = false;

function enginePlaying() {
  const rt = window.__tickertone;
  try { return !!(rt && rt.engine && typeof rt.playing === "function" && rt.playing()); } catch { return false; }
}

// Silence TickerTone's live audio while the intro is open, using the app's own Mute / Stop control
// so its button state stays in sync. Restored with Play when the modal closes.
function silenceAppAudio() {
  pausedEngineForIntro = false;
  if (!enginePlaying()) return;
  const stop = document.getElementById("stopBtn");
  if (stop) { stop.click(); pausedEngineForIntro = !enginePlaying(); }
  if (enginePlaying()) {
    try { window.__tickertone.engine.setMuted(true); pausedEngineForIntro = true; } catch {}
  }
}

function restoreAppAudio() {
  if (!pausedEngineForIntro) return;
  pausedEngineForIntro = false;
  const play = document.getElementById("playBtn");
  if (play) play.click();
}

function buildModal() {
  if (overlay) return;
  overlay = document.createElement("div");
  overlay.className = "tt-intro-overlay";
  overlay.id = "ttIntroOverlay";
  overlay.hidden = true;
  overlay.innerHTML = `
    <div class="tt-intro-dialog" role="dialog" aria-modal="true" aria-labelledby="ttIntroTitle">
      <div class="tt-intro-head">
        <h2 class="tt-intro-title" id="ttIntroTitle">TickerTone Intro &middot; From 1400s Candlesticks</h2>
        <button type="button" class="tt-intro-close" id="ttIntroClose" aria-label="Close intro video">&times;</button>
      </div>
      <video class="tt-intro-video" id="ttIntroVideo" controls playsinline webkit-playsinline preload="none" poster="${POSTER_SRC}">
        <source src="${VIDEO_SRC}" type="video/mp4" />
        Your browser does not support embedded video. <a href="${VIDEO_SRC}">Download the intro</a>.
      </video>
    </div>`;
  document.body.appendChild(overlay);
  video = overlay.querySelector("#ttIntroVideo");
  overlay.addEventListener("click", (e) => { if (e.target === overlay) closeIntro(); });
  overlay.querySelector("#ttIntroClose").addEventListener("click", closeIntro);
}

export function openIntro() {
  buildModal();
  if (!overlay.hidden) return;
  lastFocus = document.activeElement;
  silenceAppAudio();
  overlay.hidden = false;
  document.body.classList.add("tt-intro-open");
  overlay.querySelector("#ttIntroClose").focus({ preventScroll: true });
}

export function closeIntro() {
  if (!overlay || overlay.hidden) return;
  try { video.pause(); } catch {}
  overlay.hidden = true;
  document.body.classList.remove("tt-intro-open");
  restoreAppAudio();
  const back = lastFocus && document.contains(lastFocus) ? lastFocus : document.getElementById("ttIntroBtn");
  if (back && typeof back.focus === "function") back.focus({ preventScroll: true });
}

function placeButton() {
  const stop = document.getElementById("stopBtn");
  if (!stop) return false;
  const transport = stop.closest(".transport") || stop.parentElement;
  if (!transport) return false;
  transport.classList.add("tt-intro-transport");
  if (!document.getElementById("ttIntroBtn")) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = "ttIntroBtn";
    btn.className = "tt-intro-btn";
    btn.setAttribute("aria-haspopup", "dialog");
    btn.setAttribute("aria-label", "Watch the Intro video");
    btn.innerHTML = `<span class="tt-intro-ico" aria-hidden="true">&#9654;</span><span>Watch Intro</span>`;
    btn.addEventListener("click", openIntro);
    stop.insertAdjacentElement("afterend", btn);
  }
  return true;
}

function init() {
  injectStyles();
  if (!placeButton()) {
    const mo = new MutationObserver(() => { if (placeButton()) mo.disconnect(); });
    mo.observe(document.body, { childList: true, subtree: true });
  }
  document.addEventListener("keydown", (e) => {
    if (!overlay || overlay.hidden) return;
    if (e.key === "Escape") { e.preventDefault(); closeIntro(); return; }
    // Keep app shortcuts (Space toggles Play / Mute) from restarting audio under the video.
    if (e.code === "Space") e.stopPropagation();
  }, true);
  window.__tickertoneIntro = { open: openIntro, close: closeIntro, isOpen: () => !!overlay && !overlay.hidden };
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
else init();
