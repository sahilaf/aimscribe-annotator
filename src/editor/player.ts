// Audio for the whole app: "play this range and stop", seeking, and a time feed for the canvases
// (pushed every frame while playing, without React re-renders).
//
// iPhones (Safari, and Chrome, which uses Safari's engine there) need care:
// - Audio is not loaded until it is first played, and until it is loaded a seek is ignored, so the
//   first play would start at 0:00. A seek or play before loading is kept and applied as soon as
//   the length is known; the first play runs muted until then.
// - While the app is in the background the system can drop the loaded audio, leaving the element
//   stuck. On return (or on an error) the element is rebuilt from the same recording.
// - A failed play is reported (onError) instead of doing nothing, and the element is rebuilt so
//   the next tap works.
// (An earlier version routed audio through an always-open AudioContext; phones suspend it in the
// background and play then stayed silent, so plain <audio> is used. Short segments are protected
// by a lead-in instead; see playSeg in state/editor.ts.)
import { useSyncExternalStore, useEffect, useState } from "react";

const hasAudio = typeof Audio !== "undefined";
let url = "";
let stopAt: number | null = null;
let loopFrom: number | null = null;
let pendingSeek: number | null = null; // a seek made before the audio was loaded
let raf = 0;
const timeSubs = new Set<(t: number) => void>();
const stateSubs = new Set<() => void>();
const errorSubs = new Set<(message: string) => void>();
let el: HTMLAudioElement = hasAudio ? make() : (null as unknown as HTMLAudioElement);

function make() {
  const a = new Audio();
  a.preload = "auto";
  a.setAttribute("playsinline", "");
  // Events from an element that has since been replaced are ignored.
  const mine = (f: () => void) => () => { if (a === el) f(); };
  a.addEventListener("play", mine(() => { if (!raf) raf = requestAnimationFrame(frame); notify(); }));
  a.addEventListener("pause", mine(() => { emit(); notify(); }));
  a.addEventListener("timeupdate", mine(checkStop));
  a.addEventListener("seeked", mine(emit));
  a.addEventListener("ratechange", mine(notify));
  a.addEventListener("loadedmetadata", mine(() => {
    if (pendingSeek != null) { setTime(pendingSeek); pendingSeek = null; }
    a.muted = false;
    emit();
  }));
  a.addEventListener("error", mine(() => {
    if (!url) return;
    report(`The audio stopped working (${a.error?.message || `code ${a.error?.code}`}). Tap play again.`);
    rebuild();
  }));
  return a;
}

/** A new element for the same recording, keeping the playhead and speed. */
function rebuild() {
  const t = loaded() ? el.currentTime : pendingSeek ?? 0;
  const rate = el.playbackRate;
  try { el.pause(); el.removeAttribute("src"); el.load(); } catch { /* the old element is dropped anyway */ }
  el = make();
  el.playbackRate = rate;
  if (url) el.src = url;
  pendingSeek = t > 0 ? t : null;
  stopAt = loopFrom = null;
  notify();
}

function notify() { stateSubs.forEach((f) => f()); }
function report(m: string) { errorSubs.forEach((f) => f(m)); }

/** HAVE_METADATA: the length is known and seeks work. */
function loaded() { return el.readyState >= 1; }

function now() { return loaded() ? el.currentTime : pendingSeek ?? el.currentTime; }

function emit() {
  const t = now();
  for (const f of timeSubs) f(t);
}

function setTime(t: number) {
  try { el.currentTime = Math.max(0, t); } catch { /* not seekable yet */ }
}

/** Stop or loop at the end of the range. Runs per frame, and on timeupdate when frames are throttled. */
function checkStop() {
  if (el.paused || stopAt == null || !loaded() || el.muted || el.currentTime < stopAt) return;
  if (loopFrom != null) setTime(loopFrom);
  else {
    el.pause();
    stopAt = null;
  }
}

function frame() {
  checkStop();
  emit();
  raf = el.paused ? 0 : requestAnimationFrame(frame);
}

/** Play from `from` (or from where it is). Called inside the tap, which iPhones require. */
function start(from?: number) {
  if (from != null) {
    if (loaded()) setTime(from);
    else {
      pendingSeek = from;
      el.muted = true; // plays from 0:00 silently until the jump to `from`
    }
  }
  if (!loaded() && url && (el.networkState === HTMLMediaElement.NETWORK_EMPTY || el.error)) el.load();
  return el.play().catch((e: DOMException) => {
    el.muted = false;
    if (e?.name === "AbortError") return; // replaced by a newer play or pause
    report(`Could not play the audio (${e?.name || "error"}${e?.message ? `: ${e.message}` : ""}). Tap play again.`);
    rebuild();
  });
}

// Back from the background: rebuild an element the system broke while the app was away.
if (hasAudio) {
  const check = () => {
    if (document.visibilityState !== "visible" || !url) return;
    if (el.error || el.networkState === HTMLMediaElement.NETWORK_NO_SOURCE) rebuild();
  };
  document.addEventListener("visibilitychange", check);
  window.addEventListener("pageshow", check);
}

export const player = {
  get el() { return el; },
  get time() { return now(); },
  get playing() { return !el.paused; },
  /** Load a recording on a fresh element, with the playhead at `at`. */
  load(src: string, at = 0) {
    url = src;
    const rate = Number(localStorage.getItem("aimscribe:rate") || 1);
    try { el.pause(); el.removeAttribute("src"); el.load(); } catch { /* ignore */ }
    el = make();
    el.playbackRate = rate;
    el.src = src;
    stopAt = loopFrom = null;
    pendingSeek = at > 0 ? at : null;
    notify();
    emit();
  },
  unload() {
    url = "";
    pendingSeek = stopAt = loopFrom = null;
    el.pause();
    el.removeAttribute("src");
    el.load();
  },
  /** Play [from, to) and stop; with loop, start again at `loopStart`. */
  playRange(from: number, to: number, loop = false, loopStart = from) {
    stopAt = to;
    loopFrom = loop ? loopStart : null;
    return start(from);
  },
  playOn() {
    stopAt = loopFrom = null;
    return start(pendingSeek ?? undefined);
  },
  pause() { el.pause(); },
  seek(t: number) {
    stopAt = null;
    if (loaded()) setTime(t);
    else pendingSeek = Math.max(0, t);
    emit();
  },
  seekBy(d: number) { this.seek(now() + d); },
  setLoop(on: boolean, start: number) { loopFrom = on && stopAt != null ? start : null; },
  get stopAt() { return stopAt; },
  setRate(r: number) {
    el.playbackRate = r;
    localStorage.setItem("aimscribe:rate", String(r));
  },
  onTime(f: (t: number) => void) {
    timeSubs.add(f);
    return () => { timeSubs.delete(f); };
  },
  /** Messages for the person when playback fails. */
  onError(f: (message: string) => void) {
    errorSubs.add(f);
    return () => { errorSubs.delete(f); };
  },
};

const subscribeState = (f: () => void) => { stateSubs.add(f); return () => { stateSubs.delete(f); }; };

export const usePlaying = () => useSyncExternalStore(subscribeState, () => !el.paused);
export const useRate = () => useSyncExternalStore(subscribeState, () => el.playbackRate);

/** Current time for text displays, at most `fps` updates a second. */
export function useTime(fps = 12) {
  const [t, setT] = useState(() => (el ? now() : 0));
  useEffect(() => {
    let last = 0;
    return player.onTime((x) => {
      const n = performance.now();
      if (n - last > 1000 / fps || el.paused) {
        last = n;
        setT(x);
      }
    });
  }, [fps]);
  return t;
}
