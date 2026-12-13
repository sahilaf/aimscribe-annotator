// Assigned work per person, in hours of audio: how much is done, how much is under way and what
// is left. Works on a project already narrowed to one task (forTask), so "annotate" means
// transcribing or diarizing and "review" means checking someone else's work.
//
// A file in progress counts by the share of its segments ticked, so the bar moves while someone
// works through a long recording.

/** Audio length of a recording in seconds: 16 kHz mono 16-bit WAV, else an annotation's own value. */
export const audioSec = (it) =>
  Math.max(0, ...(it.outputs || []).map((o) => o.duration || 0), it.audio?.size > 44 ? (it.audio.size - 44) / 32000 : 0);

const FINISHED = new Set(["done", "reviewed"]);

/** Share of a file's annotation that is finished: 1 when done, ticked/total while in progress. */
export function shareDone(o) {
  if (!o) return 0;
  if (FINISHED.has(o.status)) return 1;
  return o.total ? Math.min(1, o.checked / o.total) : 0;
}

const empty = () => ({ files: 0, sec: 0, doneSec: 0, startedSec: 0, leftSec: 0, doneFiles: 0, startedFiles: 0, leftFiles: 0 });

function add(w, sec, share, started) {
  w.files++;
  w.sec += sec;
  w.doneSec += sec * share;
  w.leftSec += sec * (1 - share);
  if (share >= 1) w.doneFiles++;
  else {
    w.leftFiles++;
    if (started) { w.startedFiles++; w.startedSec += sec * share; }
  }
}

/** Admin: everyone's assigned work, from the assignments on each file. email -> { annotate, review, pace } */
export function workloadByPerson(project) {
  const by = new Map();
  const get = (email) => {
    if (!by.has(email)) by.set(email, { annotate: empty(), review: empty(), spentDone: 0, speechDone: 0, audioDone: 0 });
    return by.get(email);
  };
  for (const set of project?.sets || []) for (const it of set.items) {
    const sec = audioSec(it);
    for (const a of it.assigned || []) {
      const w = get(a.email);
      if (a.kind === "annotate") {
        const own = it.outputs.find((o) => o.annotator === a.email);
        add(w.annotate, sec, shareDone(own), !!own);
        if (own && FINISHED.has(own.status)) { w.spentDone += own.spent || 0; w.speechDone += own.speech || 0; w.audioDone += sec; }
      } else {
        const reviewed = it.outputs.some((o) => o.status === "reviewed");
        add(w.review, sec, reviewed ? 1 : 0, false);
      }
    }
  }
  return by;
}

/** One person's own work, from what the backend says they may do with each file. */
export function myWorkload(project, me) {
  const w = { annotate: empty(), review: empty(), spentDone: 0, speechDone: 0, audioDone: 0 };
  for (const set of project?.sets || []) for (const it of set.items) {
    if (!it.access) continue; // admins see every file; only assigned work counts here
    const sec = audioSec(it);
    const own = it.outputs.find((o) => o.annotator === me);
    if (it.access.annotate) add(w.annotate, sec, shareDone(own), !!own);
    else if (it.access.review) add(w.review, sec, it.outputs.some((o) => o.status === "reviewed") ? 1 : 0, false);
    if (own && FINISHED.has(own.status)) { w.spentDone += own.spent || 0; w.speechDone += own.speech || 0; w.audioDone += sec; }
  }
  return w;
}

/**
 * Working time still needed for `leftSec` of audio at this person's own pace (time spent per hour
 * of speech, and the share of their audio that was speech). Null until they have finished enough
 * (5 minutes of speech) to say.
 */
export function timeLeft(w, leftSec = w.annotate.leftSec) {
  if (w.speechDone < 300 || !w.audioDone) return null;
  return leftSec * Math.min(1, w.speechDone / w.audioDone) * (w.spentDone / w.speechDone);
}
