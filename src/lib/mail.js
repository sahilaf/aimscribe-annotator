// Progress mails: who gets what, and what it says. Shared by the Worker (which sends them on a
// schedule) and the admin's Mail tab (which shows each person's mail before it goes), so the
// preview is exactly what is sent.
//
// A mail job has an audience (annotators, admins or supervisors), a time, an optional repeat, and
// a subject and body the admin can edit. The body is plain text with {{placeholders}}; the
// progress blocks become tables in the HTML part and aligned lines in the text part.
import { forTask } from "./project.js";
import { workloadByPerson, timeLeft } from "./workload.js";
import { fmtHours, naturalCompare } from "./util.js";

/** Bangladesh time has no daylight saving: always UTC+6. */
export const TZ_OFFSET_MIN = 6 * 60;
export const TZ_NAME = "Bangladesh time";

/** "15 Dec 2026, 12:01 pm" in Bangladesh time. */
export function fmtWhen(iso, withYear = true) {
  if (!iso) return "";
  const d = new Date(new Date(iso).getTime() + TZ_OFFSET_MIN * 60e3);
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()];
  const h = d.getUTCHours(), m = String(d.getUTCMinutes()).padStart(2, "0");
  const t = `${h % 12 || 12}:${m} ${h < 12 ? "am" : "pm"}`;
  return `${d.getUTCDate()} ${mon}${withYear ? ` ${d.getUTCFullYear()}` : ""}, ${t}`;
}
/** ISO time <-> the value of an <input type="datetime-local">, read as Bangladesh time. */
export const toLocalInput = (iso) => new Date(new Date(iso).getTime() + TZ_OFFSET_MIN * 60e3).toISOString().slice(0, 16);
export const fromLocalInput = (v) => new Date(Date.parse(`${v}:00Z`) - TZ_OFFSET_MIN * 60e3).toISOString();

export const AUDIENCES = {
  annotators: "Every annotator with work",
  admins: "Admins",
  supervisors: "Supervisors",
};

export const PLACEHOLDERS = [
  ["{{name}}", "the person's name"],
  ["{{my_progress}}", "their own work: done and left (annotators)"],
  ["{{team_progress}}", "everyone's work, one row per person"],
  ["{{project_progress}}", "files finished and audio left, for what the mails cover"],
  ["{{supervisor_time}}", "when the supervisor summary goes"],
  ["{{date}}", "today's date"],
  ["{{link}}", "link to the app"],
];

const SUPERVISOR_JOB = "supervisor";

/**
 * The mails asked for on 14 Dec 2026. Every mail starts switched off and sends once: nothing goes
 * out until the admin turns it on in the Mail tab.
 */
export function defaultMail() {
  const at = "2026-12-15T06:01:00.000Z"; // 15 Dec 2026, 12:01 pm Bangladesh time
  return {
    supervisors: [],
    scope: null, // what the mails count; null = transcription in benchmark_v1 (resolveScope)
    jobs: [
      {
        id: "annotators", name: "Progress to each annotator", audience: "annotators", at, repeat: "none", enabled: false, exclude: [],
        subject: "Your AIMScribe progress: {{date}}",
        body: `Dear {{name}},

Here is where your annotation work stands today.

{{my_progress}}

Please try to finish what is left. On {{supervisor_time}} a summary of everyone's progress goes to our supervisor, Mamun sir.

You can continue here: {{link}}

Thank you,
AIMScribe team`,
      },
      {
        id: "admins", name: "Team progress to admins", audience: "admins", at, repeat: "none", enabled: false, exclude: [],
        subject: "AIMScribe team progress: {{date}}",
        body: `Hello {{name}},

Here is the progress of every annotator.

{{team_progress}}

{{project_progress}}

On {{supervisor_time}} a summary with all of this goes to our supervisor, Mamun sir.

{{link}}`,
      },
      {
        id: SUPERVISOR_JOB, name: "Summary to supervisor", audience: "supervisors", at, repeat: "none", enabled: false, exclude: [],
        subject: "AIMScribe annotation summary: {{date}}",
        body: `Dear Sir,

Here is the summary of the annotation work on AIMScribe.

{{project_progress}}

{{team_progress}}

Regards,
AIMScribe team`,
      },
    ],
    log: [],
    link: "",
  };
}

/** The saved settings, with any default job that was never saved filled in. */
export function mailConfig(saved) {
  const d = defaultMail();
  if (!saved) return d;
  return { supervisors: saved.supervisors || [], scope: saved.scope || null, jobs: Array.isArray(saved.jobs) ? saved.jobs : d.jobs, log: saved.log || [], link: saved.link || "" };
}

// ---------------------------------------------------------------- the numbers

const TASKS = [["transcript", "Transcription"], ["diarization", "Diarization"]];
const FINISHED = new Set(["done", "reviewed"]);

/**
 * Everything the mails say, from a project whose items carry `assigned` (the admin overview).
 * users: email -> { name }
 */
// ---------------------------------------------------------------- what the mails cover

/** The set the mails cover unless the admin chooses otherwise. */
export const DEFAULT_SET = "benchmark_v1";
const isDefaultSet = (s) => String(s.name || "").split("/").includes(DEFAULT_SET);

/**
 * Which task and which sets the mails count: { task: "transcript" | "diarization" | "both", sets: [set ids] }.
 * Unsaved: transcription in benchmark_v1 (every set when there is no benchmark_v1).
 */
export function resolveScope(scope, sets) {
  const task = ["transcript", "diarization", "both"].includes(scope?.task) ? scope.task : "transcript";
  const known = new Set(sets.map((s) => s.id));
  let ids = Array.isArray(scope?.sets) ? scope.sets.filter((id) => known.has(id)) : null;
  if (!ids || !ids.length) ids = sets.filter(isDefaultSet).map((s) => s.id);
  if (!ids.length) ids = sets.map((s) => s.id);
  return { task, sets: ids };
}

export function buildReport(project, users, admins = [], at = new Date().toISOString(), scopeIn = null) {
  const nameOf = (e) => users[e]?.name && users[e].name !== e ? users[e].name : e;
  const allSets = (project?.sets || []).map((s) => ({ id: s.id, name: s.name, only: s.only || null }));
  const scope = resolveScope(scopeIn, allSets);
  const inScope = { ...project, sets: (project?.sets || []).filter((s) => scope.sets.includes(s.id)) };
  const tasks = [];
  for (const [task, taskLabel] of TASKS) {
    if (scope.task !== "both" && scope.task !== task) continue;
    const setNames = allSets.filter((s) => scope.sets.includes(s.id) && (!s.only || s.only === task)).map((s) => s.name.split("/").pop()).join(", ");
    const label = `${taskLabel} · ${setNames}`;
    const p = forTask(inScope, task);
    const by = workloadByPerson(p);
    const people = [...by.entries()].filter(([, w]) => w.annotate.files || w.review.files).map(([email, w]) => ({
      email, name: nameOf(email), annotate: w.annotate, review: w.review, timeLeft: timeLeft(w),
    })).sort((a, b) => b.annotate.leftSec - a.annotate.leftSec || naturalCompare(a.name, b.name));
    let files = 0, finished = 0, sec = 0, leftSec = 0;
    for (const s of p.sets) for (const it of s.items) {
      files++;
      const audio = Math.max(0, ...(it.outputs || []).map((o) => o.duration || 0), it.audio?.size > 44 ? (it.audio.size - 44) / 32000 : 0);
      sec += audio;
      if ((it.outputs || []).some((o) => FINISHED.has(o.status))) finished++;
      else leftSec += audio;
    }
    if (files) tasks.push({ task, label, people, files, finished, sec, leftSec });
  }
  return { at, tasks, admins, scope, allSets, users: Object.fromEntries(Object.entries(users).map(([e, u]) => [e, { name: nameOf(e), status: u.status }])) };
}

/** The same report from the admin overview the dashboard already has (users as a list, owners marked admin). */
export function reportFromOverview(ov, scope, at) {
  const users = {};
  for (const u of ov?.users || []) users[u.email] = { name: u.name, status: u.status };
  const admins = (ov?.users || []).filter((u) => u.role === "admin" && u.status !== "blocked").map((u) => u.email);
  return buildReport(ov?.project, users, admins, at, scope);
}

/** Who a job goes to, before the admin's exclusions. */
export function audienceOf(job, report, mail) {
  if (job.audience === "supervisors") return (mail.supervisors || []).map((email) => ({ email, name: "" }));
  if (job.audience === "admins") return report.admins.map((email) => ({ email, name: report.users[email]?.name || email }));
  const seen = new Map();
  for (const t of report.tasks) for (const p of t.people) {
    if (report.users[p.email]?.status === "blocked") continue;
    if (!p.annotate.files && !p.review.files) continue;
    seen.set(p.email, { email: p.email, name: p.name });
  }
  return [...seen.values()].sort((a, b) => naturalCompare(a.name, b.name));
}

export const recipientsOf = (job, report, mail) => audienceOf(job, report, mail).filter((r) => !(job.exclude || []).includes(r.email));

// ---------------------------------------------------------------- rendering

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : "–");
const H = (s) => fmtHours(s);
const files = (n) => `${n} file${n === 1 ? "" : "s"}`;

const TH = 'style="text-align:left;padding:6px 10px;border-bottom:1px solid #e6e3de;font-size:12px;color:#6b6760;font-weight:600"';
const TD = 'style="padding:6px 10px;border-bottom:1px solid #f0eee9;font-size:14px"';
const table = (head, rows) =>
  `<table cellspacing="0" cellpadding="0" style="border-collapse:collapse;margin:4px 0 8px"><tr>${head.map((h) => `<th ${TH}>${esc(h)}</th>`).join("")}</tr>${
    rows.map((r) => `<tr>${r.map((c) => `<td ${TD}>${esc(c)}</td>`).join("")}</tr>`).join("")}</table>`;
const textTable = (head, rows) => {
  const all = [head, ...rows];
  const w = head.map((_, i) => Math.max(...all.map((r) => String(r[i]).length)));
  return all.map((r) => r.map((c, i) => String(c).padEnd(w[i])).join("  ").trimEnd()).join("\n");
};
const block = (title, head, rows) => ({
  html: `<p style="margin:14px 0 4px;font-weight:600">${esc(title)}</p>${table(head, rows)}`,
  text: `${title}\n${textTable(head, rows)}`,
});
const join = (parts) => ({ html: parts.map((p) => p.html).join(""), text: parts.map((p) => p.text).join("\n\n") });

function myProgress(report, email) {
  const parts = [];
  for (const t of report.tasks) {
    const me = t.people.find((p) => p.email === email);
    if (!me) continue;
    const rows = [];
    const a = me.annotate, r = me.review;
    if (a.files) {
      rows.push(["Assigned", `${H(a.sec)} of audio, ${files(a.files)}`]);
      rows.push(["Done", `${H(a.doneSec)} (${pct(a.doneSec, a.sec)}), ${files(a.doneFiles)} finished`]);
      rows.push(["Left", `${H(a.leftSec)}, ${files(a.leftFiles)}${a.startedFiles ? ` (${a.startedFiles} started)` : ""}`]);
      if (me.timeLeft != null && a.leftSec > 0) rows.push(["Time needed", `about ${H(me.timeLeft)} at your pace so far`]);
    }
    if (r.files) rows.push(["To review", `${H(r.leftSec)}, ${r.leftFiles} of ${files(r.files)}`]);
    parts.push(block(t.label, ["", ""], rows));
  }
  return parts.length ? join(parts) : { html: "<p>No work is assigned to you right now.</p>", text: "No work is assigned to you right now." };
}

function teamProgress(report) {
  const parts = report.tasks.filter((t) => t.people.length).map((t) => block(`${t.label}: by person`,
    ["Person", "Assigned", "Done", "Left", "Files left", "Done %"],
    t.people.filter((p) => p.annotate.files).map((p) => [p.name, H(p.annotate.sec), H(p.annotate.doneSec), H(p.annotate.leftSec), `${p.annotate.leftFiles} of ${p.annotate.files}`, pct(p.annotate.doneSec, p.annotate.sec)])));
  return parts.length ? join(parts) : { html: "<p>No work is assigned yet.</p>", text: "No work is assigned yet." };
}

function projectProgress(report) {
  return block("Overall", ["Work", "Files finished", "Audio left", "Audio total"],
    report.tasks.map((t) => [t.label, `${t.finished} of ${t.files} (${pct(t.finished, t.files)})`, H(t.leftSec), H(t.sec)]));
}

/**
 * The mail one recipient gets: { subject, text, html }.
 * ctx: { link, supervisorAt } (supervisorAt = the supervisor job's time).
 */
export function renderMail(job, recipient, report, ctx = {}) {
  const first = recipient.name && recipient.name !== recipient.email ? recipient.name : "";
  const simple = {
    name: first || (job.audience === "supervisors" ? "Sir" : recipient.email.split("@")[0]),
    date: fmtWhen(report.at).replace(/, .*$/, ""),
    supervisor_time: ctx.supervisorAt ? fmtWhen(ctx.supervisorAt) : "the agreed date",
    link: ctx.link || "",
  };
  const blocks = {
    my_progress: () => myProgress(report, recipient.email),
    team_progress: () => teamProgress(report),
    project_progress: () => projectProgress(report),
  };
  const fill = (s, html) => s.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k) => (k in simple ? (html ? esc(simple[k]) : simple[k]) : m));
  const subject = fill(job.subject || "", false).replace(/\s+/g, " ").trim();
  const html = [], text = [];
  for (const para of (job.body || "").replace(/\r/g, "").split(/\n{2,}/)) {
    const only = para.trim().match(/^\{\{\s*(\w+)\s*\}\}$/);
    if (only && blocks[only[1]]) { const b = blocks[only[1]](); html.push(b.html); text.push(b.text); continue; }
    // a block inside a sentence: put it on its own after the words
    const lines = fill(para, false);
    const inner = Object.keys(blocks).filter((k) => new RegExp(`\\{\\{\\s*${k}\\s*\\}\\}`).test(para));
    const clean = (s) => s.replace(/\{\{\s*(my_progress|team_progress|project_progress)\s*\}\}/g, "").trim();
    if (clean(lines)) {
      text.push(clean(lines));
      html.push(`<p style="margin:0 0 12px">${clean(fill(para, true)).split("\n").map((l) => l.replace(/(https?:\/\/\S+)/g, '<a href="$1" style="color:#e0571b">$1</a>')).join("<br>")}</p>`);
    }
    for (const k of inner) { const b = blocks[k](); html.push(b.html); text.push(b.text); }
  }
  return {
    subject,
    text: text.join("\n\n") + "\n",
    html: `<div style="font:15px/1.55 -apple-system,Segoe UI,Roboto,'Noto Sans Bengali',sans-serif;color:#1c1b19;max-width:640px">${html.join("")}</div>`,
  };
}

// ---------------------------------------------------------------- schedule

const DAY = 864e5;
/** Is this job due now? */
export const isDue = (job, now = Date.now()) => job.enabled && !!job.at && Date.parse(job.at) <= now && !(job.lastSent && Date.parse(job.lastSent) >= Date.parse(job.at));

/** After sending: the next time for a repeating job (skipping missed ones), or the same time. */
export function nextAt(job, now = Date.now()) {
  const step = job.repeat === "daily" ? DAY : job.repeat === "weekly" ? 7 * DAY : 0;
  if (!step) return job.at;
  let t = Date.parse(job.at);
  do { t += step; } while (t <= now);
  return new Date(t).toISOString();
}

/** Check a job the admin saves. Returns an error message or "". */
export function checkJob(job) {
  if (!job || typeof job !== "object") return "Bad mail";
  if (!AUDIENCES[job.audience]) return "Choose who the mail goes to";
  if (!job.subject?.trim()) return "Add a subject";
  if (!job.body?.trim()) return "Add the mail text";
  if (job.subject.length > 300 || job.body.length > 20000) return "The mail is too long";
  if (job.at && isNaN(Date.parse(job.at))) return "Choose a valid time";
  if (!["none", "daily", "weekly"].includes(job.repeat || "none")) return "Choose how often";
  return "";
}

export const EMAIL_RE = /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/;
export { SUPERVISOR_JOB };
