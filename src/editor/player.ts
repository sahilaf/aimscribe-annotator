// Audio for the whole app: "play this range and stop", play on, seeking, and a time feed for the
// canvases (pushed every frame while playing, without React re-renders).
//
// WAV recordings (all of ours) never seek. Every play cuts the range it needs from the recording in
// memory into a small WAV clip (wavClip) and plays that from 0:00 on a fresh <audio>. iPhones
// (Safari, and Chrome, which uses Safari's engine there) cannot reliably seek inside audio held in
// memory: a jump was ignored and playback started at 0:00 or ran on. A clip also starts and ends
// exactly where asked. Playing on uses clips of up to CHUNK seconds that follow each other.
//
// Other formats fall back to one element holding the whole recording, with seeks.
//
// History: an always-open AudioContext route was removed (phones suspend it in the background and
// play stayed silent). Short segments are protected by a lead-in; see playSeg in state/editor.ts.
import { useSyncExternalStore, useEffect, useState } from "react";
import { wavClip } from "@/lib/audio.js";

export interface Pcm {
  buf: ArrayBuffer;
  info: { format: number; channels: number; sampleRate: number; bits: number; dataOffset: number; dataLength: number };
}

const hasAudio = typeof Audio !== "undefined";
const CHUNK = 600; // seconds per clip when playing on

let pcm: Pcm | null = null; // WAV: the sound data every clip is cut from
let length = 0; // recording length in seconds (WAV)
let full = ""; // whole-recording URL (other formats only)
let clipUrl = "";
let offset = 0; // recording time at the clip's 0:00
let clipEnd = 0; // recording time where the clip ends
let onClip = false; // a clip is playing; the time comes from it
let position = 0; // the playhead otherwise
let mode: "range" | "on" | null = null;
let rangeTo = 0;
let loopFrom: number | null = null;
let stopAt: number | null = null; // other formats: where a range stops
let pendingSeek: number | null = null; // other formats: a seek before the audio was loaded
let rate = hasAudio ? Number(localStorage.getItem("aimscribe:rate") || 1) : 1;
let raf = 0;
const timeSubs = new Set<(t: number) => void>();
const stateSubs = new Set<() => void>();
const errorSubs = new Set<(message: string) => void>();
let el: HTMLAudioElement = hasAudio ? make() : (null as unknown as HTMLAudioElement);

function make() {
  const a = new Audio();
  a.preload = "auto";
  a.setAttribute("playsinline", "");
  // Loading a source resets playbackRate to defaultPlaybackRate, and every play loads a new clip:
  // set both, and again once the clip has loaded (some browsers reset it late).
  a.defaultPlaybackRate = a.playbackRate = rate;
  a.addEventListener("loadedmetadata", () => { if (a.playbackRate !== rate) a.playbackRate = rate; });
  // Events from an element that has since been replaced are ignored.
  const mine = (f: () => void) => () => { if (a === el) f(); };
  a.addEventListener("play", mine(() => { if (!raf) raf = requestAnimationFrame(frame); notify(); }));
  a.addEventListener("pause", mine(() => {
    if (pcm && onClip) { position = Math.min(clipEnd, offset + (a.currentTime || 0)); onClip = false; }
    emit();
    notify();
  }));
  a.addEventListener("ended", mine(onEnded));
  a.addEventListener("timeupdate", mine(checkStop));
  a.addEventListener("seeked", mine(emit));
  a.addEventListener("loadedmetadata", mine(() => {
    if (!pcm && pendingSeek != null) { setTime(pendingSeek); pendingSeek = null; }
    a.muted = false;
    emit();
  }));
  a.addEventListener("error", mine(() => {
    if (!pcm && !full) return;
    report(`The audio stopped working (${a.error?.message || `code ${a.error?.code}`}). Tap play again.`);
    onClip = false;
    if (!pcm) rebuild();
  }));
  return a;
}

/** A fresh element (the old one is stopped and released). */
function fresh() {
  const old = el;
  el = make();
  try { old.pause(); old.removeAttribute("src"); old.load(); } catch { /* being dropped */ }
  notify();
}

function rebuild() { // other formats: same recording, same place
  const t = now();
  fresh();
  if (full) el.src = full;
  pendingSeek = t > 0 ? t : null;
  stopAt = null;
}

function notify() { stateSubs.forEach((f) => f()); }
function report(m: string) { errorSubs.forEach((f) => f(m)); }
function loaded() { return el.readyState >= 1; }
function len() { return pcm ? length : el.duration || Infinity; }
const clamp = (t: number) => Math.max(0, Math.min(len(), t));

function now() {
  if (pcm) return onClip ? Math.min(clipEnd, offset + (el.currentTime || 0)) : position;
  return loaded() ? el.currentTime : pendingSeek ?? el.currentTime;
}

function emit() {
  const t = now();
  for (const f of timeSubs) f(t);
}

function setTime(t: number) {
  try { el.currentTime = Math.max(0, t); } catch { /* not seekable yet */ }
}

/** Other formats: stop or loop at the end of the range. */
function checkStop() {
  if (pcm || el.paused || stopAt == null || !loaded() || el.muted || el.currentTime < stopAt) return;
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

function played(p: Promise<void>) {
  const a = el;
  return p.catch((e: DOMException) => {
    // A play cut short by a newer tap (a new clip, a pause) must not touch the clip now playing.
    if (a !== el || e?.name === "AbortError") return;
    a.muted = false;
    onClip = false;
    report(`Could not play the audio (${e?.name || "error"}${e?.message ? `: ${e.message}` : ""}). Tap play again.`);
    if (!pcm) rebuild();
  });
}

/**
 * Cut [from, to) into a clip and play it. A tap gets a fresh element; a clip that follows on from
 * the last one (loop, playing on) reuses it, because iPhones only let an element they have seen
 * started by a tap play again without one.
 */
function playClip(from: number, to: number, reuse = false) {
  const c = wavClip(pcm!, clamp(from), clamp(Math.max(to, from + 0.05)));
  const url = URL.createObjectURL(c.blob);
  if (!reuse) fresh();
  const old = clipUrl;
  clipUrl = url;
  offset = c.start;
  clipEnd = c.end;
  onClip = true;
  el.src = url;
  el.defaultPlaybackRate = el.playbackRate = rate;
  if (old) setTimeout(() => URL.revokeObjectURL(old), 1000);
  emit();
  return played(el.play());
}

function onEnded() {
  if (!pcm) return;
  if (mode === "range" && loopFrom != null) return void playClip(loopFrom, rangeTo, true);
  if (mode === "on" && clipEnd < length - 0.05) return void playClip(clipEnd, Math.min(length, clipEnd + CHUNK), true);
  position = clipEnd;
  onClip = false;
  mode = null;
  emit();
  notify();
}

// Other formats: rebuild an element the system broke while the app was in the background.
if (hasAudio) {
  const check = () => {
    if (document.visibilityState !== "visible" || pcm || !full) return;
    if (el.error || el.networkState === HTMLMediaElement.NETWORK_NO_SOURCE) rebuild();
  };
  document.addEventListener("visibilitychange", check);
  window.addEventListener("pageshow", check);
}

export const player = {
  get el() { return el; },
  get time() { return now(); },
  get playing() { return !el.paused; },
  /** Load a recording with the playhead at `at`. WAV: pass its sound data (pcm) so plays are clips. */
  load(src: string, at = 0, data: Pcm | null = null) {
    if (clipUrl) URL.revokeObjectURL(clipUrl);
    clipUrl = "";
    pcm = data;
    full = data ? "" : src;
    length = data ? Math.floor(data.info.dataLength / (data.info.channels * data.info.bits / 8)) / data.info.sampleRate : 0;
    fresh();
    onClip = false;
    mode = null;
    loopFrom = stopAt = null;
    position = at > 0 ? at : 0;
    pendingSeek = !data && at > 0 ? at : null;
    if (!data && src) el.src = src;
    emit();
  },
  unload() {
    el.pause();
    if (clipUrl) URL.revokeObjectURL(clipUrl);
    clipUrl = full = "";
    pcm = null;
    onClip = false;
    position = 0;
    pendingSeek = stopAt = loopFrom = null;
    fresh();
  },
  /** Play [from, to) and stop; with loop, start again at `loopStart`. Called inside the tap. */
  playRange(from: number, to: number, loop = false, loopStart = from) {
    loopFrom = loop ? loopStart : null;
    if (pcm) {
      mode = "range";
      rangeTo = to;
      return playClip(from, to);
    }
    stopAt = to;
    if (loaded()) setTime(from);
    else { pendingSeek = from; el.muted = true; } // plays silently from 0:00 until the jump
    return played(el.play());
  },
  /** Play on from the playhead. */
  playOn() {
    loopFrom = null;
    if (pcm) {
      mode = "on";
      const from = now() >= length - 0.05 ? 0 : now();
      return playClip(from, Math.min(length, from + CHUNK));
    }
    stopAt = null;
    return played(el.play());
  },
  pause() { el.pause(); },
  /** Move the playhead. While playing, carry on from the new place. */
  seek(t: number) {
    t = clamp(t);
    if (pcm) {
      if (onClip && !el.paused) {
        mode = "on";
        loopFrom = null;
        return void playClip(t, Math.min(length, t + CHUNK));
      }
      position = t;
      onClip = false;
      return emit();
    }
    stopAt = null;
    if (loaded()) setTime(t);
    else pendingSeek = t;
    emit();
  },
  seekBy(d: number) { this.seek(now() + d); },
  setLoop(on: boolean, start: number) {
    if (pcm) loopFrom = on && mode === "range" ? start : null;
    else loopFrom = on && stopAt != null ? start : null;
  },
  get stopAt() { return pcm ? (mode === "range" ? rangeTo : null) : stopAt; },
  setRate(r: number) {
    if (!(r > 0)) return;
    rate = r;
    el.defaultPlaybackRate = el.playbackRate = r;
    localStorage.setItem("aimscribe:rate", String(r));
    notify(); // the speed menu shows the new value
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
export const useRate = () => useSyncExternalStore(subscribeState, () => rate);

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

