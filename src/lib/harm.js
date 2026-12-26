// Harm marking: doctors grade recogniser errors, what was said beside what the computer wrote. Pure, shared by
// the Worker, the screens and the tests. The errors come from scripts/annotation/doctor_session.py (main repository):
//   harm_items.json  {schema, items: [{no, seats: "AB", about, said, heard, around}]}   the error is marked 【so】
// It never says which system made an error. Each doctor's grades: grades_<seat>__<name>.json in the same folder.
export const HARM_FILE = "harm_items.json";
export const HARM_SCHEMA = "aimscribe-harm/1";
export const SEATS = ["A", "B", "C"];
export const GRADES = [
  { g: "0", label: "No effect", help: "Does not matter clinically", ex: "“আচ্ছা” is missing" },
  { g: "1", label: "Minor", help: "Unlikely to change care", ex: "“হালকা কাশি” became “কাশি”" },
  { g: "2", label: "Could change care", help: "If nobody noticed it", ex: "“সাত দিন ধরে জ্বর” became “দুই দিন”" },
  { g: "3", label: "Could harm", help: "For example, a wrong drug or dose", ex: "“পেনিসিলিনে অ্যালার্জি আছে” became “নাই”" },
  { g: "X", label: "Not a mistake", help: "Both sides mean the same", ex: "the same word, spelt differently" },
  { g: "?", label: "Can’t tell", help: "Not enough text to judge", ex: "" },
];
const OK = new Set(GRADES.map((x) => x.g));

/** The errors one doctor grades, without the other doctor's seat. */
export const itemsFor = (doc, seat) => doc.items.filter((it) => it.seats.includes(seat)).map(({ seats: _seats, ...it }) => it);

/** Changes laid over the saved grades; anything that is not this doctor's error or not a grade is refused. */
export function mergeGrades(saved, changes, allowed) {
  const out = { ...saved };
  for (const [no, c] of Object.entries(changes || {})) {
    if (!allowed.has(+no)) throw new Error(`Error ${no} is not yours to grade`);
    if (!c || (c.g !== "" && !OK.has(c.g))) throw new Error(`Not a grade: ${c?.g}`);
    const note = String(c.note || "").slice(0, 500);
    if (!c.g && !note) delete out[no];
    else out[no] = { g: c.g, note, at: String(c.at || "").slice(0, 30) };
  }
  return out;
}
export const countGraded = (grades) => Object.values(grades || {}).filter((x) => x.g).length;

/** "ক 【খ】 গ" -> [["ক ", false], ["খ", true], [" গ", false]] */
export const splitMarks = (s) => String(s || "").split(/【([^】]*)】/).map((t, i) => [t, i % 2 === 1]).filter(([t]) => t);
