// Local testing only (DEMO=1 in .dev.vars): an in-memory "Drive" with two made-up sets and
// synthetic audio, so the whole admin → annotator → dashboard flow can be tried without Google.
import type { Drive, Entry } from "./drive";
import { DriveError } from "./drive";
import { DEMO_DATA } from "../src/lib/demo.js";
import { newDoc, parseTranscript } from "../src/lib/formats.js";
import { synthWav } from "../src/lib/audio.js";

const FOLDER = "application/vnd.google-apps.folder";
const SHORTCUT = "application/vnd.google-apps.shortcut";
interface Node { entry: Entry; text?: string; audio?: { segs: unknown[]; dur: number }; bytes?: ArrayBuffer }

const files = new Map<string, Node>();
let seq = 0;
const now = () => new Date().toISOString();
const owner = { displayName: "Drive owner (demo)", emailAddress: "owner@demo.test" };

function add(id: string, name: string, parent: string, extra: Partial<Node> = {}, mimeType = "application/json") {
  files.set(id, { entry: { id, name, mimeType, parent, parents: [parent], modifiedTime: now(), lastModifyingUser: owner }, ...extra });
}

function seed() {
  if (files.size) return;
  const { TEXTS, AUDIO } = DEMO_DATA;
  const srt = TEXTS["d-D03"];
  const drafts = [
    { text: TEXTS["d-D01"], ext: "json", audio: AUDIO["w-D01"], pre: TEXTS["a-D01"] },
    { text: TEXTS["d-D02"], ext: "json", audio: AUDIO["w-D02"] },
    { text: srt, ext: "srt", audio: AUDIO["w-D03"] },
  ];
  for (const [set, prefix, n] of [["test_set", "G", 4], ["train_set", "T", 9]] as const) {
    const sid = `demo-${set}`;
    add(sid, set, "root", {}, FOLDER);
    add(`${sid}-audio`, "audio16k", sid, {}, FOLDER);
    add(`${sid}-drafts`, "drafts_scribe", sid, {}, FOLDER);
    add(`${sid}-private`, "PRIVATE_id_map.json", sid, { text: "{}" });
    for (let i = 1; i <= n; i++) {
      const base = prefix === "G" ? `G${String(i).padStart(2, "0")}` : `T${String(i).padStart(3, "0")}`;
      const d = drafts[(i - 1) % drafts.length];
      const size = String(44 + Math.round(d.audio.dur * 32000));
      add(`${sid}-w-${base}`, `${base}.wav`, `${sid}-audio`, { audio: d.audio }, "audio/wav");
      files.get(`${sid}-w-${base}`)!.entry.size = size;
      if (i === n) continue; // the last file has no draft: it opens blank
      add(`${sid}-d-${base}`, `${base}.${d.ext}`, `${sid}-drafts`, { text: d.text });
      if (d.pre && prefix === "G") {
        if (!files.has(`${sid}-ann`)) add(`${sid}-ann`, "annotation", sid, {}, FOLDER);
        add(`${sid}-a-${base}`, `${base}.json`, `${sid}-ann`, { text: d.pre });
      }
    }
  }
  // tagged copies of G01 and G02 (scripts/annotation/word_tags.py), in a folder outside the set:
  // link it in the Tags tab with its id, demo-word-tags
  add("demo-word-tags", "tagged", "root", {}, FOLDER);
  const say = ["<লক্ষণ>কাশি</লক্ষণ> আছে, <নেগেশন><লক্ষণ>জ্বর</লক্ষণ> নেই</নেগেশন>", "<ওষুধ=Napa>নাপা</ওষুধ> <ডোজ>দিনে দুইবার</ডোজ> খাবেন", "একটা <টেস্ট>এক্সরে</টেস্ট> করাবেন, <রোগ>নিউমোনিয়া</রোগ> কিনা দেখি"];
  for (const [base, d] of [["G01", drafts[0]], ["G02", drafts[1]]] as const) {
    const p = parseTranscript(d.text, "x.json") as { segments: { text: string }[]; speakers: object };
    const plain = (t: string) => t.replace(/<[^>]*>/g, "");
    const segments = p.segments.map((s, i) => (say[i] ? { ...s, text: say[i], draft: plain(say[i]) } : s));
    const doc = newDoc({ audio: { base, name: `${base}.wav`, fileId: `demo-test_set-w-${base}` }, sourceLabel: "suggested tags", segments,
      speakers: p.speakers, user: { email: "", name: "Word-list tags (not checked)" } } as any);
    add(`demo-word-tags-${base}`, `${base}__word-tags.json`, "demo-word-tags", { text: JSON.stringify(doc) });
  }
  // harm marking: link it in the Harm tab with its id, demo-harm-marking
  add("demo-harm-marking", "harm_marking", "root", {}, FOLDER);
  const bad = [["Yes / no", "জ্বর আছে, কাশি 【নাই】", "জ্বর আছে, কাশি\n(the marked words are missing here)"], ["Dose", "সকালে 【এক】 চামচ খাবেন", "সকালে 【দেড়】 চামচ খাবেন"],
    ["Medicine", "【নাপা】 খাবেন রাতে", "【না পা】 খাবেন রাতে"], ["Added speech", "ঠিক আছে আসেন\n(nobody said the marked words)", "ঠিক আছে 【ওষুধ বন্ধ করেন】 আসেন"], ["Missed speech", "【তিন দিন ধরে বমি হচ্ছে】", "(nothing written)"]];
  add("demo-harm-items", "harm_items.json", "demo-harm-marking", { text: JSON.stringify({ schema: "aimscribe-harm/1", items: Array.from({ length: 12 }, (_, i) => {
    const [about, said, heard] = bad[i % bad.length];
    return { no: i + 1, seats: ["AB", "BC", "AC"][i % 3], about, said, heard, around: `ডাক্তার: কী সমস্যা?\nরোগী: ${said.split("\n")[0].replace(/[【】]/g, "")}\nডাক্তার: আচ্ছা।` };
  }) }) });
  // doctor tags: link it in the Doctor tags tab with its id, demo-doctor-tags
  add("demo-doctor-tags", "doctor_tags", "root", {}, FOLDER);
  add("demo-doctor-tags-ann", "annotation", "demo-doctor-tags", {}, FOLDER);
  const lines = ["কী সমস্যা?", "<নাম>করিম</নাম> মাথা ব্যথা আর বমি হয়, জ্বর নাই", "ডায়াবেটিস আছে?", "না", "নাপা একটা করে দিনে দুইবার খাবেন তিন দিন", "", "একটা সিবিসি করাবেন"];
  for (const base of ["G01", "G02"]) add(`demo-doctor-tags-${base}`, `${base}.json`, "demo-doctor-tags-ann", { text: JSON.stringify({ speakers: { S1: { role: "ডাক্তার" }, S2: { role: "রোগী" } },
    segments: Array.from({ length: 28 }, (_, i) => ({ start: i * 4, end: i * 4 + 3, speaker: i % 2 ? "S2" : "S1", text: lines[i % 7] })) }) });
  // diarization_set, as on the real Drive: shortcuts to every recording above, copies of their drafts,
  // and its own diarization/ output folder (created on first save)
  const ds = "demo-diarization_set";
  add(ds, "diarization_set", "root", {}, FOLDER);
  const sub: Record<string, string> = {};
  for (const n of [...files.values()]) {
    const e = n.entry, dir = files.get(e.parent!)?.entry.name;
    if (e.mimeType === FOLDER || !["audio16k", "annotation", "drafts_scribe"].includes(dir!)) continue;
    const to = (sub[dir!] ||= `${ds}-${dir}`);
    if (!files.has(to)) add(to, dir!, ds, {}, FOLDER);
    if (dir === "audio16k") {
      add(`${ds}-s-${e.id}`, e.name, to, {}, SHORTCUT);
      files.get(`${ds}-s-${e.id}`)!.entry.shortcutDetails = { targetId: e.id, targetMimeType: e.mimeType };
    } else add(`${ds}-c-${e.id}`, e.name, to, { text: n.text });
  }
}

export const DEMO_FOLDERS = [
  { id: "demo-test_set", name: "test_set", task: "transcript" as const },
  { id: "demo-train_set", name: "train_set", task: "transcript" as const },
  { id: "demo-diarization_set", name: "diarization_set", task: "diarization" as const },
];

export class FakeDrive implements Drive {
  constructor() { seed(); }

  async account() { return { email: owner.emailAddress, name: owner.displayName }; }

  async meta(fileId: string) {
    const n = files.get(fileId);
    if (!n) throw new DriveError("not_found", "Not found", 404);
    return { ...n.entry };
  }

  async children(ids: string[]) {
    return [...files.values()].filter((n) => ids.includes(n.entry.parent!) && !n.entry.trashed).map((n) => ({ ...n.entry }));
  }

  async findByName(name: string, parentId: string | null) {
    return [...files.values()].filter((n) => n.entry.name === name && (n.entry.parent === (parentId || "root"))).map((n) => ({ ...n.entry }));
  }

  async media(fileId: string, range?: string | null) {
    const n = files.get(fileId);
    if (!n) throw new DriveError("not_found", "Not found", 404);
    if (n.audio && !n.bytes) n.bytes = synthWav(n.audio.segs, n.audio.dur) as ArrayBuffer;
    const body: ArrayBuffer = n.bytes || new TextEncoder().encode(n.text || "").buffer as ArrayBuffer;
    const type = n.audio ? "audio/wav" : "application/json";
    const m = range?.match(/bytes=(\d+)-(\d*)/);
    if (m) {
      const a = +m[1], b = m[2] ? Math.min(+m[2], body.byteLength - 1) : body.byteLength - 1;
      return new Response(body.slice(a, b + 1), { status: 206, headers: { "Content-Type": type, "Content-Range": `bytes ${a}-${b}/${body.byteLength}`, "Content-Length": String(b - a + 1), "Accept-Ranges": "bytes" } });
    }
    return new Response(body, { headers: { "Content-Type": type, "Content-Length": String(body.byteLength), "Accept-Ranges": "bytes" } });
  }

  async text(fileId: string) {
    const n = files.get(fileId);
    if (!n) throw new DriveError("not_found", "Not found", 404);
    return n.text || "";
  }

  async createFolder(name: string, parentId: string) {
    const id = `demo-new-${++seq}`;
    add(id, name, parentId, {}, FOLDER);
    return id;
  }

  async createJson(parentId: string, name: string, content: string, properties: Record<string, string | null>) {
    const id = `demo-new-${++seq}`;
    add(id, name, parentId, { text: content });
    files.get(id)!.entry.properties = Object.fromEntries(Object.entries(properties).filter(([, v]) => v)) as Record<string, string>;
    return { ...files.get(id)!.entry };
  }

  async updateJson(fileId: string, content: string, properties: Record<string, string | null>) {
    const n = files.get(fileId);
    if (!n) throw new DriveError("not_found", "Not found", 404);
    n.text = content;
    const props = { ...(n.entry.properties || {}) };
    for (const [k, v] of Object.entries(properties)) { if (v == null || v === "") delete props[k]; else props[k] = v; }
    n.entry.properties = props;
    n.entry.modifiedTime = now();
    return { ...n.entry };
  }
}
