// Bangla typing on an English keyboard, inside the transcript text box. While it is on, the word
// being typed is kept in Latin letters and shown converted (lib/phonetic.js) after every key, the way
// Avro and Ridmik phonetic work: "jwor" shows জ, জ্ব, জ্বর as you type. A space, punctuation, a click
// or an arrow key ends the word. Backspace inside the word removes the last Latin letter.
// Off by default; the choice is remembered on this device. Phone keyboards that compose words
// themselves (Gboard, Ridmik) are left alone.
import { useSyncExternalStore } from "react";
import { toBangla, isPhoneticChar, toBanglaDigit } from "@/lib/phonetic.js";

const KEY = "aimscribe:bangla";
let on = typeof localStorage !== "undefined" && localStorage.getItem(KEY) === "1";
const subs = new Set<() => void>();

export function setBangla(v: boolean) {
  on = v;
  localStorage.setItem(KEY, v ? "1" : "0");
  word = null;
  subs.forEach((f) => f());
}
export const toggleBangla = () => setBangla(!on);
export const useBangla = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => on);

// The word being typed: where it starts, the Latin typed so far and the Bangla shown for it.
let word: { el: HTMLTextAreaElement; start: number; latin: string; shown: string } | null = null;

const isTarget = (t: EventTarget | null): t is HTMLTextAreaElement =>
  t instanceof HTMLTextAreaElement && t.classList.contains("transcript-text");

/** The caret is still at the end of the word we are building, and the text there is unchanged. */
function stillTyping(el: HTMLTextAreaElement) {
  if (!word || word.el !== el) return false;
  const end = word.start + word.shown.length;
  return el.selectionStart === end && el.selectionEnd === end && el.value.slice(word.start, end) === word.shown;
}

/** Replace [a, b) with text, caret after it, and let React see the change. */
function put(el: HTMLTextAreaElement, a: number, b: number, text: string) {
  el.setRangeText(text, a, b, "end");
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  const v = el.value, at = el.selectionStart;
  setter.call(el, "");
  setter.call(el, v);
  el.setSelectionRange(at, at);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function onBeforeInput(e: InputEvent) {
  if (!on || !isTarget(e.target)) return;
  const el = e.target;
  if (e.isComposing || e.inputType === "insertCompositionText") { word = null; return; }

  if (e.inputType === "deleteContentBackward" && word?.latin && stillTyping(el)) {
    e.preventDefault();
    const latin = word.latin.slice(0, -1), shown = toBangla(latin);
    put(el, word.start, word.start + word.shown.length, shown);
    word = latin ? { ...word, latin, shown } : null;
    return;
  }
  if (e.inputType !== "insertText" || !e.data || e.data.length !== 1) { word = null; return; }

  const ch = e.data;
  if (isPhoneticChar(ch)) {
    e.preventDefault();
    if (!stillTyping(el)) word = { el, start: el.selectionStart, latin: "", shown: el.value.slice(el.selectionStart, el.selectionEnd) };
    const latin = word!.latin + ch, shown = toBangla(latin);
    put(el, word!.start, word!.start + word!.shown.length, shown);
    word = { el, start: word!.start, latin, shown };
    return;
  }
  word = null;
  const before = el.value.slice(0, el.selectionStart);
  // digits as Bangla digits; a full stop is a দাঁড়ি, except inside a number (১.৫)
  const out = /\d/.test(ch) ? toBanglaDigit(ch) : ch === "." && !/[\d০-৯]$/.test(before) ? "।" : null;
  if (out) {
    e.preventDefault();
    put(el, el.selectionStart, el.selectionEnd, out);
  }
}

// a click or a caret key ends the word, so typing later starts a new one
const endWord = () => { word = null; };

if (typeof document !== "undefined") {
  document.addEventListener("beforeinput", onBeforeInput as EventListener, true);
  document.addEventListener("mousedown", endWord, true);
  document.addEventListener("keydown", (e) => { if (/^(Arrow|Home|End|Page|Tab|Enter|Escape)/.test(e.key)) endWord(); }, true);
}
