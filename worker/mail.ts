// Progress mails, sent through the owner's Gmail (the same Google account that holds the Drive).
// The Worker checks every minute (cron in wrangler.jsonc) whether a mail job is due. Mail jobs,
// supervisors and a short send log live in the app's state file in Drive, like everything else.
//
// Sending needs the gmail.send permission on the owner's Google key: the admin reconnects Drive
// once (Settings) and ticks "Send email on your behalf". Without it the Mail tab says so and
// nothing is sent.
import type { Env } from "./env";
import type { Drive } from "./drive";
import { ownerToken } from "./drive";
import { loadState, updateState, getIndex, type State } from "./state";
import { mailConfig, buildReport, recipientsOf, renderMail, isDue, nextAt, SUPERVISOR_JOB } from "../src/lib/mail.js";

export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.send";
const LOG_MAX = 200;

export interface LogEntry { at: string; job: string; to: string; subject: string; ok: boolean; error?: string; test?: boolean }

/** The project, with each file's assignments, and the numbers every mail is made from. */
export async function reportFor(d: Drive, state: State, admins: string[]) {
  const idx = await getIndex(d, state.folders);
  const project = { ...idx.project, sets: idx.project.sets.map((s: any) => ({ ...s, items: s.items.map((it: any) => ({ ...it, assigned: state.assignments[it.key] || [] })) })) };
  const users: Record<string, { name: string; status?: string }> = {};
  for (const [e, u] of Object.entries(state.users)) users[e] = { name: u.name, status: u.status };
  const allAdmins = [...new Set([...admins, ...Object.entries(state.users).filter(([, u]) => u.role === "admin" && u.status !== "blocked").map(([e]) => e)])];
  return buildReport(project, users, allAdmins, new Date().toISOString(), mailConfig((state as any).mail).scope);
}

/** Can mail be sent now? { ok, reason, from } */
export async function mailStatus(env: Env): Promise<{ ok: boolean; reason: string }> {
  if (env.DEMO === "1") return { ok: true, reason: "Demo: mails are written to the log, not sent" };
  try {
    const { scope } = await ownerToken(env);
    if (!scope.split(" ").includes(GMAIL_SCOPE)) return { ok: false, reason: "needs_gmail" };
    return { ok: true, reason: "" };
  } catch (e) { return { ok: false, reason: (e as Error).message }; }
}

// ---------------------------------------------------------------- MIME and Gmail

const b64 = (s: string) => { const bytes = new TextEncoder().encode(s); let bin = ""; for (const b of bytes) bin += String.fromCharCode(b); return btoa(bin); };
const b64url = (s: string) => b64(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const wrap = (s: string) => s.replace(/.{1,76}/g, "$&\r\n");
const header = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);

export function mime(m: { from: string; fromName: string; to: string; subject: string; text: string; html: string }) {
  const boundary = `aims_${crypto.randomUUID()}`;
  return [
    `From: ${header(m.fromName)} <${m.from}>`,
    `To: ${m.to}`,
    `Subject: ${header(m.subject)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrap(b64(m.text)),
    `--${boundary}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrap(b64(`<!doctype html><html><body>${m.html}</body></html>`)),
    `--${boundary}--`,
    "",
  ].join("\r\n");
}

async function sendOne(env: Env, from: string, to: string, mail: { subject: string; text: string; html: string }) {
  if (env.DEMO === "1") return; // local testing: logged only
  const { token } = await ownerToken(env);
  const raw = b64url(mime({ from, fromName: "AIMScribe", to, ...mail }));
  const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ raw }),
  });
  if (!res.ok) {
    const b = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new Error(b.error?.message || `Gmail said ${res.status}`);
  }
}

// ---------------------------------------------------------------- sending a job

interface SendOpts { only?: string; testTo?: string; link: string }

/** Send one job to its recipients (or one recipient's mail to `testTo` as a test). Returns the log entries. */
export async function sendJob(env: Env, d: Drive, state: State, admins: string[], jobId: string, o: SendOpts): Promise<LogEntry[]> {
  const cfg = mailConfig((state as any).mail);
  const job = cfg.jobs.find((j: any) => j.id === jobId);
  if (!job) throw new Error("No such mail");
  const report = await reportFor(d, state, admins);
  const supervisorAt = cfg.jobs.find((j: any) => j.id === SUPERVISOR_JOB)?.at;
  let list = recipientsOf(job, report, cfg);
  if (o.only) list = list.filter((r: any) => r.email === o.only);
  if (!list.length) throw new Error(job.audience === "supervisors" ? "Add your supervisor's email first" : "Nobody to send this to");
  const from = env.DEMO === "1" ? "owner@demo.test" : (await d.account()).email;
  const log: LogEntry[] = [];
  for (const r of list) {
    const m = renderMail(job, r, report, { link: o.link, supervisorAt });
    const to = o.testTo || r.email;
    const subject = o.testTo ? `[Test for ${r.email}] ${m.subject}` : m.subject;
    try { await sendOne(env, from, to, { ...m, subject }); log.push({ at: new Date().toISOString(), job: job.id, to, subject, ok: true, ...(o.testTo ? { test: true } : {}) }); }
    catch (e) { log.push({ at: new Date().toISOString(), job: job.id, to, subject, ok: false, error: (e as Error).message, ...(o.testTo ? { test: true } : {}) }); }
  }
  return log;
}

export async function addLog(d: Drive, env: Env, entries: LogEntry[], change?: (mail: any) => void) {
  await updateState(d, env, (st: any) => {
    const cfg = mailConfig(st.mail);
    change?.(cfg);
    cfg.log = [...entries, ...(cfg.log || [])].slice(0, LOG_MAX);
    st.mail = cfg;
  });
}

/** Cron: send every job that is due. A job is marked sent before sending, so it never goes twice. */
export async function runDue(env: Env, d: Drive, admins: string[], link: string, now = Date.now()) {
  const { state } = await loadState(d, env, true);
  const cfg = mailConfig((state as any).mail);
  const due = cfg.jobs.filter((j: any) => isDue(j, now));
  if (!due.length) return [];
  const status = await mailStatus(env);
  const stamp = new Date(now).toISOString();
  // claim the jobs first: a second run in the same minute then finds nothing due
  const fresh = await updateState(d, env, (st: any) => {
    const c = mailConfig(st.mail);
    for (const j of c.jobs) if (due.some((x: any) => x.id === j.id) && isDue(j, now)) { j.lastSent = stamp; j.at = nextAt(j, now); }
    st.mail = c;
  });
  const out: LogEntry[] = [];
  for (const j of due) {
    if (!status.ok) { out.push({ at: stamp, job: j.id, to: "", subject: j.name, ok: false, error: status.reason === "needs_gmail" ? "Gmail sending is not allowed yet: reconnect Drive in Settings" : status.reason }); continue; }
    try { out.push(...(await sendJob(env, d, fresh, admins, j.id, { link }))); }
    catch (e) { out.push({ at: stamp, job: j.id, to: "", subject: j.name, ok: false, error: (e as Error).message }); }
  }
  await addLog(d, env, out);
  return out;
}
