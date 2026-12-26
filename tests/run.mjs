// Tests for the pure modules. Run from the repo root:  npm test (in annotator/)
import assert from "node:assert/strict";
import { attachTags, buildProject, annotatorTag, FOLDER, itemStatus, forTask, myTasks, newerDraft } from "../src/lib/project.js";
import { parseTranscript, newDoc, checkDoc, docToSRT, docToRTTM, renderMarked, stripMarks, docProperties, speakerList, CLINICAL_TAGS, tagsIn, removeTag } from "../src/lib/formats.js";
import { parseWav, wavPeaks, synthWav, wavClip } from "../src/lib/audio.js";
import { toBangla, isPhoneticChar } from "../src/lib/phonetic.js";
import { defaultMail, buildReport, reportFromOverview, recipientsOf, renderMail, isDue, nextAt, fmtWhen, toLocalInput, fromLocalInput, checkJob } from "../src/lib/mail.js";
import { naturalCompare } from "../src/lib/util.js";
import { linesOf, addTag, mergeTags, countTags } from "../src/lib/doctags.js";
import { itemsFor, mergeGrades, countGraded, splitMarks } from "../src/lib/harm.js";
import { workloadByPerson, myWorkload, shareDone, timeLeft } from "../src/lib/workload.js";

let n = 0;
const test = (name, fn) => { fn(); n++; console.log("ok", name); };
const user = { email: "a@b", name: "A" };
const audio = { base: "G01", name: "G01.wav", fileId: "1" };

test("folder layout -> sets, sources ranked, private and raw files ignored", () => {
  const roots = [{ id: "r", name: "work" }];
  const F = (id, name, parent) => ({ id, name, mimeType: FOLDER, parent });
  const f = (id, name, parent, extra = {}) => ({ id, name, mimeType: "x", parent, ...extra });
  const p = buildProject([
    F("ts", "test_set", "r"), F("a", "audio16k", "ts"), F("ann", "annotation", "ts"), F("dr", "drafts_scribe", "ts"), F("c", "corrected", "ts"),
    f("1", "G01.wav", "a", { size: "1000" }), f("2", "G02.wav", "a"),
    f("3", "G01.json", "dr"), f("4", "G01_raw.json", "dr"), f("5", "G01.srt", "dr"), f("6", "G01.json", "ann"), f("7", "G01.txt", "dr"),
    f("8", "PRIVATE_id_map.json", "ts"),
    f("9", "G01__rahim.json", "c", { properties: { app: "aimscribe-annotator", audio: "G01", annotator: "rahim@x.com", status: "done" } }),
    F("flat", "phone_calls", "r"), f("10", "call_1.m4a", "flat"), f("11", "call_1_draft.txt", "flat"),
  ], roots);
  assert.equal(p.sets.length, 2);
  const ts = p.sets.find((s) => s.name === "work/test_set");
  assert.deepEqual(ts.items.map((i) => i.base), ["G01", "G02"]);
  const g1 = ts.items[0];
  assert.deepEqual(g1.sources.map((s) => s.label), ["annotation/G01.json", "drafts_scribe/G01.json", "drafts_scribe/G01.srt", "drafts_scribe/G01.txt"]);
  assert.equal(g1.outputs.length, 1);
  assert.equal(g1.outputs[0].status, "done");
  assert.equal(itemStatus(g1), "done");
  assert.equal(itemStatus(ts.items[1]), "todo");
  assert.deepEqual(ts.outputFolderIds, ["c"]);
  const flat = p.sets.find((s) => s.name === "work/phone_calls");
  assert.equal(flat.items[0].sources[0].name, "call_1_draft.txt");
});

test("diarization/ outputs are kept apart from corrected/ and shown per task", () => {
  const F = (id, name, parent) => ({ id, name, mimeType: FOLDER, parent });
  const f = (id, name, parent, extra = {}) => ({ id, name, mimeType: "x", parent, ...extra });
  const p = buildProject([
    F("ts", "test_set", "r"), F("a", "audio16k", "ts"), F("c", "corrected", "ts"), F("d", "diarization", "ts"),
    f("1", "G01.wav", "a"),
    f("2", "G01__rahim.json", "c", { properties: { app: "aimscribe-annotator", audio: "G01", annotator: "rahim@x", status: "done" } }),
    f("3", "G01__karim.json", "d", { properties: { app: "aimscribe-annotator", audio: "G01", annotator: "karim@x", status: "in_progress", task: "diarization" } }),
  ], [{ id: "r", name: "work" }]);
  const set = p.sets[0], it = set.items[0];
  assert.deepEqual([set.outputFolderIds, set.diarFolderIds], [["c"], ["d"]]);
  assert.deepEqual([it.outputs.map((o) => o.annotator), it.diarOutputs.map((o) => o.annotator)], [["rahim@x"], ["karim@x"]]);
  it.access = { annotate: false, review: false, diarize: true, diarReview: false };
  it.assigned = [{ email: "rahim@x", kind: "annotate" }, { email: "karim@x", kind: "diarize" }];
  const d = forTask(p, "diarization", true), tr = forTask(p, "transcript", true);
  assert.equal(d.sets[0].items[0].outputs[0].annotator, "karim@x");
  assert.deepEqual(d.sets[0].outputFolderIds, ["d"]);
  assert.deepEqual(d.sets[0].items[0].access, { annotate: true, review: false });
  assert.deepEqual(d.sets[0].items[0].assigned, [{ email: "karim@x", kind: "annotate" }]);
  assert.equal(tr.sets.length, 0); // no transcription work for this person
  assert.deepEqual(myTasks(p), ["diarization"]);
  assert.equal(itemStatus(d.sets[0].items[0]), "in_progress");
});

test("a folder kept for one task: diarization_set only under Diarization, the sets only under Transcription", () => {
  const F = (id, name, parent) => ({ id, name, mimeType: FOLDER, parent });
  const f = (id, name, parent, extra = {}) => ({ id, name, mimeType: "x", parent, ...extra });
  const roots = [{ id: "ts", name: "test_set", task: "transcript" }, { id: "ds", name: "diarization_set", task: "diarization" }, { id: "old", name: "old_set" }];
  // diarization_set/audio16k/G01.wav is a shortcut: the store hands it over with the target's id ("1")
  const p = buildProject([
    F("ta", "audio16k", "ts"), f("1", "G01.wav", "ta"), F("tc", "corrected", "ts"),
    F("da", "audio16k", "ds"), f("1", "G01.wav", "da"), F("dd", "diarization", "ds"),
    f("9", "G01__karim.json", "dd", { properties: { app: "aimscribe-annotator", audio: "G01", annotator: "karim@x", task: "diarization" } }),
    F("oa", "audio16k", "old"), f("5", "D01.wav", "oa"),
  ], roots);
  const only = Object.fromEntries(p.sets.map((s) => [s.name, s.only]));
  assert.deepEqual(only, { diarization_set: "diarization", old_set: null, test_set: "transcript" });
  assert.deepEqual(forTask(p, "diarization").sets.map((s) => s.name), ["diarization_set", "old_set"]);
  assert.deepEqual(forTask(p, "transcript").sets.map((s) => s.name), ["old_set", "test_set"]);
  assert.equal(forTask(p, "diarization").sets[0].items[0].outputs[0].annotator, "karim@x");
  // a leftover diarize assignment on a transcription-only set does not show the Diarization tab
  const ts = p.sets.find((s) => s.name === "test_set");
  ts.items[0].access = { annotate: false, review: false, diarize: true, diarReview: false };
  for (const s of p.sets) if (s !== ts) for (const it of s.items) it.access = { annotate: false, review: false, diarize: false, diarReview: false };
  assert.deepEqual(myTasks(p), []);
});

test("diarization doc: hint text without marks, task field, own checks, RTTM", () => {
  const doc = newDoc({ audio, sourceLabel: "x", user, task: "diarization", segments: [
    { start: 0, end: 2, speaker: "S1", text: 'আমার <font color="#ff4d4d">জ্বর</font>' },
    { start: 1.5, end: 3, speaker: "S2", text: "হ্যাঁ" },
    { start: 2.5, end: 4, speaker: "S2", text: "আর" },
    { start: 5, end: 6, speaker: "?", text: '<font color="#ff4d4d">[missed speech?]</font>' },
  ] });
  assert.equal(doc.task, "diarization");
  assert.equal(doc.segments[0].text, "আমার জ্বর");
  assert.equal(doc.segments[3].text, "");
  const errs = checkDoc(doc).filter((x) => x.level === "error").map((x) => x.i);
  assert.deepEqual(errs, [2, 3]); // S2 overlaps themself; ? unassigned. S1 and S2 overlapping is fine
  assert.ok(!checkDoc(doc).some((x) => /Latin|empty|30 s/.test(x.msg)));
  assert.equal(docProperties(doc, "s").task, "diarization");
  assert.equal(docProperties(newDoc({ audio, sourceLabel: "x", user, segments: [] }), "s").task, undefined);
  assert.equal(docToRTTM(doc).split(String.fromCharCode(10))[0], "SPEAKER G01 1 0.000 2.000 <NA> <NA> S1 <NA> <NA>");
  assert.equal(docToRTTM(doc).trim().split(String.fromCharCode(10)).length, 3); // "?" left out
});

test("newer draft: a re-run pre-clean after the annotation was started is offered", () => {
  const p = buildProject([
    { id: "ts", name: "test_set", mimeType: FOLDER, parent: "r" }, { id: "a", name: "audio16k", mimeType: FOLDER, parent: "ts" },
    { id: "ann", name: "annotation", mimeType: FOLDER, parent: "ts" }, { id: "dr", name: "drafts_scribe", mimeType: FOLDER, parent: "ts" },
    { id: "1", name: "G01.wav", mimeType: "x", parent: "a" },
    { id: "2", name: "G01.json", mimeType: "x", parent: "ann", modifiedTime: "2026-12-05T07:00:00Z" },
    { id: "3", name: "G01.json", mimeType: "x", parent: "dr", modifiedTime: "2026-11-20T00:00:00Z" },
  ], [{ id: "r", name: "work" }]);
  const it = p.sets[0].items[0];
  assert.equal(newerDraft(it, "2026-11-28T19:03:00Z")?.label, "annotation/G01.json"); // started before the re-run
  assert.equal(newerDraft(it, "2026-12-05T07:00:30Z"), null); // started after it (within a minute counts as the same)
  assert.equal(newerDraft(it, ""), null);
});

test("annotator tag", () => {
  assert.equal(annotatorTag("Rahim.Uddin+x@gmail.com"), "rahim.uddin-x");
});

test("pre-clean JSON keeps marks as draft, clean text editable", () => {
  const r = parseTranscript(JSON.stringify({ segments: [{ start: 1, end: 2, speaker: "S1", text: 'a <font color="#3399ff">প্রেসার</font>', overlap: true }] }), "G01.json");
  assert.equal(r.segments[0].text, "a প্রেসার");
  assert.ok(r.segments[0].draft.includes("<font"));
  assert.equal(r.segments[0].overlap, true);
});

test("Scribe turns: low-logprob words become red marks; speaker_0 -> S1", () => {
  const r = parseTranscript(JSON.stringify({ turns: [{ start: 0, end: 1, speaker: "speaker_0", text: "ক খ",
    words: [{ text: "ক", type: "word", logprob: -0.1 }, { text: " ", type: "spacing" }, { text: "খ", type: "word", logprob: -2 }] }] }), "x.json");
  assert.equal(r.segments[0].speaker, "S1");
  assert.equal(r.segments[0].draft, 'ক <font color="#ff4d4d">খ</font>');
  assert.equal(r.segments[0].text, "ক খ");
});

test("Scribe turns without spacing tokens keep a space between words", () => {
  const r = parseTranscript(JSON.stringify({ turns: [{ start: 0, end: 1, speaker: "S1", text: "ক খ গ",
    words: [{ text: "ক", type: "word", logprob: -0.1 }, { text: "খ", type: "word", logprob: -2 }, { text: "গ।", type: "word", logprob: -0.1 }] }] }), "x.json");
  assert.equal(r.segments[0].draft, 'ক <font color="#ff4d4d">খ</font> গ।');
  assert.equal(r.segments[0].text, "ক খ গ।");
});

test("SRT with [S2] [overlap] and a leading [অস্পষ্ট] tag", () => {
  const srt = "1\n00:00:01,500 --> 00:00:03,000\n[S2] [overlap] হ্যাঁ\n\n2\n00:01:00,000 --> 00:01:02,250\n[অস্পষ্ট] কথা\n";
  const r = parseTranscript(srt, "a.srt").segments;
  assert.deepEqual([r[0].start, r[0].end, r[0].speaker, r[0].overlap, r[0].text], [1.5, 3, "S2", true, "হ্যাঁ"]);
  assert.deepEqual([r[1].start, r[1].speaker, r[1].text], [60, "S1", "[অস্পষ্ট] কথা"]);
});

test("VTT voice tags", () => {
  const r = parseTranscript("WEBVTT\n\n00:01.000 --> 00:02.500 align:start\n<v S2>জি</v>\n", "a.vtt").segments;
  assert.deepEqual([r[0].start, r[0].end, r[0].speaker, r[0].text], [1, 2.5, "S2", "জি"]);
});

test("timed TXT from the Colab scripts, and untimed plain text", () => {
  const r = parseTranscript("[00:12 - 00:15] [S1]: জ্বর কত?\n[00:16 - 00:20] [S2]: একশো তিন\n", "a.txt").segments;
  assert.deepEqual([r[1].start, r[1].end, r[1].speaker, r[1].text], [16, 20, "S2", "একশো তিন"]);
  const u = parseTranscript("শুধু লেখা\nআরেক লাইন", "b.txt").segments;
  assert.equal(u.length, 1);
  assert.equal(u[0].untimed, true);
});

test("checks catch Latin, digits, missed speech, unassigned speaker, long and empty segments", () => {
  const doc = newDoc({ audio, sourceLabel: "x", user, speakers: {},
    segments: [
      { start: 0, end: 2, speaker: "S1", text: "Metformin খাই" },
      { start: 2, end: 3, speaker: "S1", text: "১৭০" },
      { start: 3, end: 4, speaker: "?", text: "[missed speech?]" },
      { start: 4, end: 40, speaker: "S2", text: "অনেক কথা" },
      { start: 41, end: 42, speaker: "S2", text: "" },
      { start: 43, end: 44, speaker: "S1", text: "<ওষুধ=Napa>নাপা</ওষুধ> খাবেন" },
      { start: 45, end: 46, speaker: "S1", text: "<ওষুধ=Napa>Napa</ওষুধ>" },
    ] });
  const by = (i) => checkDoc(doc).filter((x) => x.i === i && x.level === "error").map((x) => x.msg).join(" | ");
  assert.match(by(0), /Latin/);
  assert.match(by(1), /digits/);
  assert.match(by(2), /speaker/);
  assert.match(by(2), /missed/);
  assert.match(by(3), /30 s/);
  assert.match(by(4), /empty/);
  assert.equal(by(5), "");
  assert.match(by(6), /Bangla script inside the tag/);
});

test("clinical tags: nested is fine; crossed, empty, unclosed, stray and misspelt are errors", () => {
  const errors = (text) => checkDoc({ segments: [{ start: 0, end: 5, speaker: "S1", text, checked: true }] }).map((x) => x.msg);
  assert.deepEqual(CLINICAL_TAGS.map((t) => t.name), ["ডোজ", "নেগেশন", "লক্ষণ", "রোগ", "টেস্ট"]); // the names clinical_score.py reads
  assert.equal(new Set(CLINICAL_TAGS.map((t) => t.key)).size, CLINICAL_TAGS.length);
  for (const good of [
    "<ওষুধ=Napa Extra>নাপা এক্সট্রা</ওষুধ> <ডোজ>পাঁচশো এমজি দিনে দুইবার</ডোজ>",
    "<নেগেশন><লক্ষণ>জ্বর</লক্ষণ> নেই</নেগেশন>, <লক্ষণ>কাশি</লক্ষণ> আছে",
    "<নেগেশন><নাম>রহিম</নাম> <ওষুধ=Napa>নাপা</ওষুধ> খায় না</নেগেশন>",
    "<টেস্ট>সিবিসি</টেস্ট> করাবেন [অস্পষ্ট]",
    "<নেগেশন><রোগ>ডায়াবেটিস</রোগ> নাই</নেগেশন>, <রোগ>প্রেসার</রোগ> আছে",
  ]) assert.deepEqual(errors(good), [], good);
  for (const [bad, want] of [
    ["<ডোজ>দুইবার", /<ডোজ> is not closed/],
    ["দুইবার</ডোজ>", /<\/ডোজ> has no opening tag/],
    ["<নেগেশন>জ্বর <লক্ষণ>নেই</নেগেশন> কাশি</লক্ষণ>", /cross/],
    ["<টেস্ট> </টেস্ট> করাবেন", /no words/],
    ["<ডোয>দুইবার</ডোয>", /unknown tag/],
    ["<ডোজ দুইবার</ডোজ>", /unknown tag/],
    ["<ডোজ=দুই>দুইবার</ডোজ>", /unknown tag/],
    ["<ওষুধ>নাপা</ওষুধ>", /drug-list name/],
    ["<ওষুধ= >নাপা</ওষুধ>", /drug-list name/],
    ["<নাম>রহিম", /<নাম> is not closed/],
  ]) assert.match(errors(bad).join(" | "), want, bad);
});

test("clinical tags show as chips, and diarization hints drop them", () => {
  const text = "<নেগেশন><লক্ষণ>জ্বর</লক্ষণ> নেই</নেগেশন>";
  const html = renderMarked(text);
  assert.equal(html.match(/<span class="tg" data-tag="[^"]+">/g).length, 4);
  assert.equal(html.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">"), text, "same characters, so a click lands right");
  const d = newDoc({ audio, sourceLabel: "x", user, speakers: {}, task: "diarization", segments: [{ start: 0, end: 1, speaker: "S1", text }] });
  assert.equal(d.segments[0].text, "জ্বর নেই");
});

test("tags of a segment: listed in order, one removed without its words", () => {
  const text = "<নেগেশন><লক্ষণ>জ্বর</লক্ষণ> নেই</নেগেশন> <ওষুধ=Napa Extra>নাপা</ওষুধ> <ডোজ>খোলা";
  assert.deepEqual(tagsIn(text).map((t) => [t.name, t.value, t.words]), [["নেগেশন", "", "জ্বর নেই"], ["লক্ষণ", "", "জ্বর"], ["ওষুধ", "Napa Extra", "নাপা"]]);
  assert.equal(removeTag(text, 0), "<লক্ষণ>জ্বর</লক্ষণ> নেই <ওষুধ=Napa Extra>নাপা</ওষুধ> <ডোজ>খোলা");
  assert.equal(removeTag(text, 1), "<নেগেশন>জ্বর নেই</নেগেশন> <ওষুধ=Napa Extra>নাপা</ওষুধ> <ডোজ>খোলা");
  assert.equal(removeTag(text, 9), text);
  assert.deepEqual(tagsIn("কিছু নেই"), []);
});

test("tagged copies go on their recording, never among the annotations", () => {
  const p = buildProject([
    { id: "c", name: "corrected", mimeType: FOLDER, parent: "s" }, { id: "1", name: "G01.wav", mimeType: "x", parent: "s" },
    { id: "2", name: "G01__rahim.json", mimeType: "x", parent: "c", properties: { status: "done" } },
  ], [{ id: "s", name: "benchmark_v1" }]);
  const f = (id, name, modifiedTime, properties) => ({ id, name, mimeType: "x", parent: "t", modifiedTime, properties });
  const n = attachTags(p.sets[0], [f("3", "G01__word-tags.json", "2026-12-25T01:00:00Z"), f("4", "G99__word-tags.json", "2026-12-25T01:00:00Z"),
    f("5", "G01__rahim.json", "2026-12-25T02:00:00Z"), { id: "6", name: "before_review", mimeType: FOLDER, parent: "t" }]);
  const it = p.sets[0].items[0];
  assert.equal(n, 1);
  assert.equal(it.tagOutput.fileId, "3");
  assert.equal(it.tagOutput.status, "in_progress");
  assert.deepEqual(it.outputs.map((o) => o.fileId), ["2"]);
  assert.equal(itemStatus(it), "done", "the tagged copy does not change the recording's status");
});

test("timing-only start keeps times, drops text and draft", () => {
  const doc = newDoc({ audio, sourceLabel: "x", user, speakers: {}, mode: "timing",
    segments: [{ start: 0, end: 1, speaker: "S1", text: "লেখা", draft: "লেখা" }] });
  assert.equal(doc.segments[0].text, "");
  assert.equal(doc.segments[0].draft, "");
});

test("SRT export matches import_corrected.py format; properties stay short", () => {
  const doc = newDoc({ audio, sourceLabel: "x", user, speakers: {},
    segments: [{ start: 61.5, end: 63, speaker: "S2", text: "জি", overlap: true }] });
  assert.equal(docToSRT(doc), "1\n00:01:01,500 --> 00:01:03,000\n[S2] [overlap] জি\n");
  for (const [k, v] of Object.entries(docProperties(doc, "abc"))) assert.ok(new TextEncoder().encode(k + v).length <= 124, k);
  doc.annotator = { email: "x".repeat(200) + "@y.com", name: "সাহিল আল ফারিব ".repeat(10) }; // Bangla is 3 bytes a letter
  for (const [k, v] of Object.entries(docProperties(doc, "abc"))) assert.ok(new TextEncoder().encode(k + v).length <= 124, k);
});

test("renderMarked escapes everything except known marks", () => {
  const html = renderMarked('<script>x</script> <font color="#ff4d4d">a</font> <ওষুধ=Napa>নাপা</ওষুধ>');
  assert.ok(!html.includes("<script>"));
  assert.ok(html.includes('<span class="mk-red">a</span>'));
  assert.ok(html.includes('<span class="tg" data-tag="ওষুধ">&lt;ওষুধ=Napa&gt;</span>'));
  assert.equal(stripMarks('<font color="#fff">x</font>'), "x");
});

test("speaker order: first speech, background and unassigned last", () => {
  assert.deepEqual(speakerList([{ start: 5, speaker: "S2" }, { start: 1, speaker: "?" }, { start: 2, speaker: "পটভূমি" }, { start: 3, speaker: "S1" }]), ["S1", "S2", "পটভূমি", "?"]);
});

test("WAV header and peaks", () => {
  const buf = synthWav([{ start: 0.5, end: 1, speaker: "S1" }], 2);
  const info = parseWav(buf);
  assert.deepEqual([info.sampleRate, info.channels, info.bits, info.dataOffset], [16000, 1, 16, 44]);
  const p = wavPeaks(buf, info, 100);
  assert.equal(p.peaks.length, 200);
  assert.equal(p.duration, 2);
  assert.ok(Math.max(...p.peaks.slice(50, 100)) > p.peaks[10] * 5, "speech louder than room noise");
});

// Clips: every play on a phone is a small WAV cut from the recording (editor/player.ts).
{
  const buf = synthWav([{ start: 0.5, end: 1.5, speaker: "S1" }], 3);
  const info = parseWav(buf);
  const c = wavClip({ buf, info }, 0.5, 1.0);
  const clip = await c.blob.arrayBuffer();
  const ci = parseWav(clip);
  assert.deepEqual([ci.sampleRate, ci.channels, ci.bits, ci.format, ci.dataOffset], [16000, 1, 16, 1, 44], "clip header");
  assert.equal(ci.dataLength, 8000 * 2, "0.5 s at 16 kHz, 16-bit");
  assert.deepEqual([c.start, c.end], [0.5, 1.0], "exact times");
  const orig = new Int16Array(buf, info.dataOffset + 8000 * 2, 8000), got = new Int16Array(clip, 44, 8000);
  assert.ok(orig.every((x, i) => x === got[i]), "same samples as the recording");
  assert.equal(wavClip({ buf, info }, 2.9, 9).end, 3, "clipped to the end of the recording");
  n++;
  console.log("ok WAV clips: valid header, exact samples, clamped to the recording");
}

test("phonetic Bangla typing: common words, clusters only where Bangla has them", () => {
  const cases = {
    ami: "আমি", amar: "আমার", tumi: "তুমি", "kemon": "কেমন", achen: "আছেন", bangladesh: "বাংলাদেশ", bangali: "বাঙালি",
    jwor: "জ্বর", matha: "মাথা", byotha: "ব্যথা", ekdin: "একদিন", korte: "করতে", dorkar: "দরকার", sordi: "সর্দি",
    porzonto: "পর্যন্ত", porIkkha: "পরীক্ষা", bacca: "বাচ্চা", Daktar: "ডাক্তার", ThanDa: "ঠান্ডা", hoyeche: "হয়েছে",
    diye: "দিয়ে", OShudh: "ওষুধ", somosya: "সমস্যা", prothom: "প্রথম", awaj: "আওয়াজ",
    "ko`i": "কই", koi: "কৈ", "ca^d": "চাঁদ", "du:kho": "দুঃখ", rrth: "র্থ", "500": "৫০০", Ami: "আমি", x: "এক্স",
  };
  // the examples shown in the Bangla typing guide (editor/BanglaGuide.tsx)
  Object.assign(cases, {
    "matha byotha": "মাথা ব্যথা", kashi: "কাশি", bomi: "বমি", "patla paykhana": "পাতলা পায়খানা", rokto: "রক্ত",
    presar: "প্রেসার", DayabeTis: "ডায়াবেটিস", "dine tinbar": "দিনে তিনবার", "khabar porer": "খাবার পরের", "sat din": "সাত দিন",
    peT: "পেট", bhalO: "ভালো", "kemon achen": "কেমন আছেন", somosza: "সমস্যা", dhorrmo: "ধর্ম", bangla: "বাংলা",
    ko: "ক", kO: "কো", kI: "কী", krri: "কৃ", "t``": "ৎ",
  });
  for (const [latin, bn] of Object.entries(cases)) assert.equal(toBangla(latin), bn, latin);
  assert.equal(isPhoneticChar("k"), true);
  assert.equal(isPhoneticChar(" "), false);
  assert.equal(isPhoneticChar("।"), false);
});

test("workload: assigned hours split into done, under way and left", () => {
  const H = 3600 * 32000 + 44; // one hour of 16 kHz mono 16-bit audio, as a file size
  const out = (annotator, status, checked = 0, total = 10, extra = {}) => ({ annotator, status, checked, total, spent: 0, speech: 0, ...extra });
  const item = (base, outputs, assigned, access) => ({ base, audio: { size: H }, outputs, assigned, access });
  const project = { sets: [{ items: [
    item("A", [out("ann@x", "done")], [{ email: "ann@x", kind: "annotate" }, { email: "rev@x", kind: "review" }]),
    item("B", [out("ann@x", "in_progress", 5)], [{ email: "ann@x", kind: "annotate" }]),
    item("C", [], [{ email: "ann@x", kind: "annotate" }]),
    item("D", [out("bob@x", "reviewed")], [{ email: "bob@x", kind: "annotate" }, { email: "rev@x", kind: "review" }]),
  ] }] };
  const by = workloadByPerson(project);
  const a = by.get("ann@x").annotate;
  assert.deepEqual([a.files, a.sec / 3600, a.doneSec / 3600, a.leftSec / 3600], [3, 3, 1.5, 1.5]);
  assert.deepEqual([a.doneFiles, a.startedFiles, a.leftFiles, a.startedSec / 3600], [1, 1, 2, 0.5]);
  const r = by.get("rev@x").review;
  assert.deepEqual([r.files, r.doneSec / 3600, r.leftSec / 3600], [2, 1, 1], "a review is done once the file is reviewed");
  assert.equal(by.get("bob@x").annotate.leftSec, 0);
  assert.equal(shareDone(out("x", "returned", 9, 10)), 0.9, "returned work counts what is still ticked");
  // the annotator's own view comes from access, not assignments
  const mine = myWorkload({ sets: [{ items: [
    item("A", [out("ann@x", "done", 10, 10, { spent: 7200, speech: 1800 })], undefined, { annotate: true, review: false }),
    item("B", [out("ann@x", "in_progress", 5)], undefined, { annotate: true, review: false }),
    item("Z", [out("bob@x", "done")], undefined, { annotate: false, review: true }),
    item("Q", [], undefined, undefined),
  ] }] }, "ann@x");
  assert.deepEqual([mine.annotate.files, mine.annotate.leftSec / 3600, mine.review.files, mine.review.leftSec / 3600], [2, 0.5, 1, 1]);
  assert.deepEqual([mine.spentDone, mine.speechDone], [7200, 1800]);
  // 0.5 h audio left, half of it speech, 4 h work per speech hour -> 1 h
  assert.equal(timeLeft(mine), 3600);
  assert.equal(timeLeft({ ...mine, speechDone: 100 }), null, "no estimate before 5 min of speech");
});

test("progress mails: recipients, text, schedule", () => {
  const H = 3600 * 32000 + 44;
  const item = (key, outputs, assigned) => ({ key, base: key, audio: { size: H }, outputs, transcriptOutputs: outputs, diarOutputs: [], assigned, sources: [] });
  const project = { sets: [{ id: "s", name: "test_set", items: [
    item("s/A", [{ annotator: "ann@x", status: "done", checked: 10, total: 10, spent: 0, speech: 0 }], [{ email: "ann@x", kind: "annotate" }]),
    item("s/B", [], [{ email: "ann@x", kind: "annotate" }, { email: "gone@x", kind: "annotate" }]),
    item("s/C", [], []),
  ] }] };
  const users = { "ann@x": { name: "Ann Rahman", status: "active" }, "gone@x": { name: "Gone", status: "blocked" } };
  const report = buildReport(project, users, ["boss@x"], "2026-12-15T06:01:00.000Z");
  const mail = { ...defaultMail(), supervisors: ["sir@x"] };
  assert.ok(mail.jobs.every((j) => !j.enabled && j.repeat === "none"), "nothing sends or repeats until the admin allows it");
  const [toAnn, toAdmins, toSup] = mail.jobs.map((j) => ({ ...j, enabled: true }));
  assert.deepEqual(recipientsOf(toAnn, report, mail).map((r) => r.email), ["ann@x"], "blocked people get nothing");
  assert.deepEqual(recipientsOf({ ...toAnn, exclude: ["ann@x"] }, report, mail), []);
  assert.deepEqual(recipientsOf(toAdmins, report, mail).map((r) => r.email), ["boss@x"]);
  assert.deepEqual(recipientsOf(toSup, report, mail).map((r) => r.email), ["sir@x"]);
  const m = renderMail(toAnn, { email: "ann@x", name: "Ann Rahman" }, report, { link: "https://app.test", supervisorAt: toSup.at });
  assert.equal(m.subject, "Your AIMScribe progress: 15 Dec 2026");
  assert.ok(m.text.startsWith("Dear Ann Rahman,"));
  assert.ok(/Left\s+1\.0 h, 1 file$/m.test(m.text), m.text);
  assert.ok(m.text.includes("On 15 Dec 2026, 12:01 pm a summary"));
  assert.ok(m.html.includes("<table") && m.html.includes('href="https://app.test"'));
  const s = renderMail(toSup, { email: "sir@x", name: "" }, report, {});
  assert.ok(s.text.includes("Transcription · test_set  1 of 3 (33%)"), s.text);
  assert.ok(s.text.includes("Ann Rahman"));
  assert.ok(!renderMail({ ...toAnn, body: "Hi <b>{{name}}</b>" }, { email: "x@x", name: "<script>" }, report).html.includes("<script>"), "escaped");
  // the mails cover transcription in benchmark_v1 unless the admin chooses otherwise
  const two = { sets: [
    { id: "b", name: "benchmark_v1", items: [item("b/G01", [], [{ email: "ann@x", kind: "annotate" }, { email: "ruma@x", kind: "diarize" }])] },
    { id: "t", name: "train_set", items: [item("t/T001", [], [{ email: "tom@x", kind: "annotate" }])] },
  ] };
  const r2 = buildReport(two, users, [], "2026-12-15T06:01:00.000Z");
  assert.deepEqual(r2.scope, { task: "transcript", sets: ["b"] });
  assert.deepEqual(r2.tasks.map((t) => t.label), ["Transcription · benchmark_v1"]);
  assert.deepEqual(recipientsOf(toAnn, r2, mail).map((r) => r.email), ["ann@x"], "no diarization or train_set people");
  const r3 = buildReport(two, users, [], undefined, { task: "both", sets: ["b", "t"] });
  assert.deepEqual(recipientsOf(toAnn, r3, mail).map((r) => r.email).sort(), ["ann@x", "ruma@x", "tom@x"]);
  // the Mail tab's copy, made from the admin overview, matches what the server sends from
  const ov = { project: two, users: [{ email: "boss@x", name: "Boss", role: "admin", status: "active" }, { email: "ann@x", name: "Ann Rahman", role: "annotator", status: "active" }] };
  assert.deepEqual(reportFromOverview(ov, null, "t"), buildReport(two, { "boss@x": { name: "Boss", status: "active" }, "ann@x": { name: "Ann Rahman", status: "active" } }, ["boss@x"], "t", null));
  // times are Bangladesh time
  assert.equal(fmtWhen("2026-12-15T06:01:00.000Z"), "15 Dec 2026, 12:01 pm");
  assert.equal(toLocalInput("2026-12-15T06:01:00.000Z"), "2026-12-15T12:01");
  assert.equal(fromLocalInput("2026-12-15T12:01"), "2026-12-15T06:01:00.000Z");
  const at = Date.parse(toAnn.at);
  assert.equal(isDue(mail.jobs[0], at + 1000), false, "default mails are off");
  assert.equal(isDue(toAnn, at - 1000), false);
  assert.equal(isDue(toAnn, at + 1000), true);
  assert.equal(isDue({ ...toAnn, lastSent: toAnn.at }, at + 1000), false, "sent once");
  assert.equal(isDue({ ...toAnn, enabled: false }, at + 1000), false);
  assert.equal(nextAt(toAnn, at + 1000), toAnn.at);
  assert.equal(nextAt({ ...toAnn, repeat: "daily" }, at + 3 * 864e5 + 5), "2026-12-19T06:01:00.000Z", "skips missed days");
  assert.equal(checkJob({ ...toAnn, subject: " " }), "Add a subject");
  assert.equal(checkJob(toAnn), "");
});

test("natural sort: same order as Intl numeric, and fast", () => {
  const col = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  const names = ["T10", "T2", "t1", "T001", "G05", "G5a", "G05__nadia", "G05__karim-2", "benchmark_v1", "benchmark_v1/clips",
    "train_set", "Test_Set", "a", "", "x9y10", "x9y9", "Nadia Islam", "karim ahmed", "S1", "S12", "S3", "dev_set", "2026-12-15", "2026-1-5"];
  const sign = (x) => Math.sign(x);
  for (const a of names) for (const b of names) assert.equal(sign(naturalCompare(a, b)), sign(col.compare(a, b)), `${a} vs ${b}`);
  const many = Array.from({ length: 3000 }, (_, i) => `T${(i * 7919) % 3000}`);
  const t = performance.now(); many.sort(naturalCompare);
  assert.ok(performance.now() - t < 20, `sorting 3000 names took ${(performance.now() - t).toFixed(1)} ms`);
});

test("harm marking: own errors only, valid grades only", () => {
  const doc = { items: [{ no: 1, seats: "AB", said: "x" }, { no: 2, seats: "BC", said: "y" }] };
  assert.deepEqual(itemsFor(doc, "A"), [{ no: 1, said: "x" }]);
  const own = new Set([1]);
  const g = mergeGrades({}, { 1: { g: "3", note: "n", at: "t" } }, own);
  assert.equal(countGraded(g), 1);
  assert.throws(() => mergeGrades(g, { 2: { g: "1" } }, own));
  assert.throws(() => mergeGrades(g, { 1: { g: "9" } }, own));
  assert.deepEqual(mergeGrades(g, { 1: { g: "", note: "" } }, own), {});
  assert.deepEqual(splitMarks("ক 【খ】 গ"), [["ক ", false], ["খ", true], [" গ", false]]);
});

test("doctor tags: words, overlaps, only real lines", () => {
  const doc = { speakers: { S1: { role: "রোগী" } }, segments: [{ speaker: "S1", text: "<নাম>করিম মিয়া</নাম> জ্বর নাই" }, { speaker: "S1", text: "" }] };
  const files = { G1: linesOf(doc) };
  assert.deepEqual(files.G1, [{ who: "রোগী", words: ["[নাম]", "জ্বর", "নাই"] }, { who: "রোগী", words: [] }]);
  const spans = addTag(addTag([], "symptom", 1, 1), "negation", 1, 2);
  assert.deepEqual(spans.map((s) => s.k), ["negation", "symptom"]);
  assert.deepEqual(addTag(spans, "symptom", 0, 1).filter((s) => s.k === "symptom"), [{ k: "symptom", a: 0, b: 1 }]);
  const w = mergeTags({ marks: {}, done: {} }, { "G1/0": spans, "G1/done": true }, files);
  assert.equal(w.marks["G1/0"][0].w, "জ্বর নাই");
  assert.equal(countTags(w.marks, "G1"), 2);
  assert.ok(w.done.G1);
  assert.deepEqual(mergeTags(w, { "G1/0": [], "G1/done": false }, files), { marks: {}, done: {} });
  for (const bad of [{ "G2/0": [] }, { "G1/9": [] }, { "G1/0": [{ k: "dose", a: 0, b: 3 }] }, { "G1/0": [{ k: "x", a: 0, b: 0 }] }]) assert.throws(() => mergeTags(w, bad, files));
});

console.log(`\n${n} tests passed`);
