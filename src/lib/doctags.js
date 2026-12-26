// Doctor tags: three doctors each tag the same few plain transcripts, without seeing any suggestion or each other.
// Pure, shared by the Worker, the screens and the tests. The transcripts are annotation/<ID>.json in the linked folder
// (scripts/annotation/doctor_session.py tags, main repository). One file per doctor: tags_<seat>__<name>.json
//   {marks: {"G03/12": [{k: "dose", a: 2, b: 4, w: "..."}]}, done: {"G03": true}}
// a and b are the first and last word of segment 12, counted from 0 in words(text).
export const DOCTAGS_SCHEMA = "aimscribe-doctor-tags/1";
export const KINDS = [
  { k: "medicine", label: "Medicine", rule: "The name only, brand or generic", ex: ["", "নাপা", " খাবেন"] },
  { k: "dose", label: "Dose", rule: "How much or how often: the whole phrase. Not how many days, ages or test results", ex: ["নাপা ", "একটা করে দিনে দুইবার", ""] },
  { k: "negation", label: "Negation", rule: "The “no” together with what it denies. Not a “না” that only means “right?”", ex: ["", "জ্বর নাই", ", কাশি আছে"] },
  { k: "symptom", label: "Symptom", rule: "What the patient feels, present or denied. One tag for each", ex: ["", "মাথা ব্যথা", " আর বমি হয়"] },
  { k: "disease", label: "Disease", rule: "A named illness, the patient’s or the family’s", ex: ["", "ডায়াবেটিস", " আছে"] },
  { k: "test", label: "Test", rule: "The name of a lab test or scan, without its result", ex: ["", "সিবিসি", " করাবেন"] },
];
const KNOWN = new Set(KINDS.map((x) => x.k));

/** The words a doctor sees and tags. A tagged name counts as one word, [নাম]. */
export const words = (text) => String(text || "").replace(/<নাম>.*?<\/নাম>/g, " [নাম] ").replace(/<[^>]*>/g, "").split(/\s+/).filter(Boolean);

/** An annotation file as lines to tag. Empty lines stay, so a line's number is its segment's number. */
export const linesOf = (doc) => doc.segments.map((s) => ({ who: doc.speakers?.[s.speaker]?.role || s.speaker || "", words: words(s.text) }));

/** Tag words a..b as k. Tags of the same kind it touches are replaced; other kinds may overlap (জ্বর inside জ্বর নাই). */
export const addTag = (spans, k, a, b) =>
  [...(spans || []).filter((s) => s.k !== k || s.b < a || s.a > b), { k, a, b }].sort((x, y) => x.a - y.a || y.b - x.b);

/** Changes ("G03/12": tags of that line, "G03/done": true) laid over a doctor's saved work. files: {id: lines}. */
export function mergeTags(saved, changes, files) {
  const marks = { ...saved.marks }, done = { ...saved.done };
  for (const [key, v] of Object.entries(changes || {})) {
    const i = key.lastIndexOf("/"), id = key.slice(0, i), n = key.slice(i + 1);
    if (!Object.hasOwn(files, id)) throw new Error(`Not a file to tag: ${id}`);
    if (n === "done") { if (v) done[id] = true; else delete done[id]; continue; }
    const line = /^\d+$/.test(n) ? files[id][+n] : null;
    if (!line || !Array.isArray(v)) throw new Error(`Not a line to tag: ${key}`);
    const spans = v.map(({ k, a, b }) => {
      if (!KNOWN.has(k) || !Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < a || b >= line.words.length) throw new Error(`Not a tag: ${key}`);
      return { k, a, b, w: line.words.slice(a, b + 1).join(" ") };
    });
    if (spans.length) marks[key] = spans; else delete marks[key];
  }
  return { ...saved, marks, done };
}

/** Tags in one file. */
export const countTags = (marks, id) => Object.entries(marks || {}).reduce((n, [k, v]) => n + (k.startsWith(`${id}/`) ? v.length : 0), 0);
