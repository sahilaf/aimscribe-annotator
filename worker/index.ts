// AIMScribe Annotator backend (Cloudflare Worker). Serves the built site, and under /api:
// sign-in, the annotator's task list, audio and drafts streamed from the owner's Drive, saving
// annotations into the owner's Drive, and the admin dashboard's data and actions.
//
// Access rule, checked on every file request: a person reaches a file only if it is assigned to
// them (to annotate or to review, for transcription or for diarization), or they are an admin.
// Annotators never see another annotator's work on the same file unless they are its reviewer
// (keeps double annotation blind). The two tasks are separate: each has its own output folder
// (corrected/, diarization/) and its own assignments. Files with suggested clinical tags are a third
// kind: admins only, in a folder of their own that the Tags tab links to a set. Harm marking
// and doctor tags have their own rule: a doctor gets only the work of the seat they hold (A, B or C).
import type { Env } from "./env";
import { GoogleDrive, DriveError, type Drive, type Entry } from "./drive";
import { FakeDrive } from "./fake-drive";
import { readSession, makeCookie, clearCookie, verifyGoogleToken, sign, verifySig, type Session } from "./auth";
import { loadState, updateState, getIndex, invalidateIndex, type State, type Role, type Status, type Indexed, type Assignment } from "./state";
import { annotatorTag, attachTags, isPrivate, OUTPUT_DIR, DIAR_DIR, APP_ID, taskOfDir } from "../src/lib/project.js";
import { docProperties, SCHEMA } from "../src/lib/formats.js";
import { HARM_FILE, HARM_SCHEMA, SEATS, itemsFor, mergeGrades, countGraded } from "../src/lib/harm.js";
import { DOCTAGS_SCHEMA, linesOf, mergeTags, countTags } from "../src/lib/doctags.js";
import { folderIdFrom } from "../src/lib/util.js";
import { GMAIL_SCOPE, mailStatus, sendJob, addLog, runDue } from "./mail";
import { mailConfig, checkJob, EMAIL_RE } from "../src/lib/mail.js";

class HttpError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}
const fail = (status: number, code: string, message: string): never => { throw new HttpError(status, code, message); };

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers } });

const FOLDER = "application/vnd.google-apps.folder";
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive";

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    try {
      return await route(req, env, url);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.code, message: e.message }, e.status);
      if (e instanceof DriveError) return json({ error: e.code, message: e.message }, e.status);
      console.error(e);
      return json({ error: "server_error", message: (e as Error).message || "Server error" }, 500);
    }
  },
  /** Every minute (wrangler.jsonc crons): send the progress mails that are due. */
  async scheduled(_ev: ScheduledController, env: Env, ctx: ExecutionContext) {
    if (!driveConnected(env)) return;
    const d = driveFor(env);
    ctx.waitUntil((async () => {
      const { state } = await loadState(d, env, true);
      const sent = await runDue(env, d, adminEmails(env), (state as any).mail?.link || "");
      if (sent.length) console.log("mail", JSON.stringify(sent.map((x) => ({ job: x.job, ok: x.ok, error: x.error }))));
    })().catch((e) => console.error("mail run failed", e)));
  },
} satisfies ExportedHandler<Env>;

const demo = (env: Env) => env.DEMO === "1";
const driveFor = (env: Env): Drive => (demo(env) ? new FakeDrive() : new GoogleDrive(env));
const adminEmails = (env: Env) =>
  (env.ADMIN_EMAILS || (demo(env) ? "admin@demo.test" : "")).split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
const driveConnected = (env: Env) => demo(env) || !!env.DRIVE_REFRESH_TOKEN;

interface Ctx { s: Session; me: string; role: Role; status: Status; isAdmin: boolean; state: State; d: Drive; env: Env }

async function context(req: Request, env: Env, needActive = true): Promise<Ctx> {
  const s = await readSession(env, req);
  if (!s) fail(401, "signed_out", "Please sign in again");
  const d = driveFor(env);
  const { state } = await loadState(d, env);
  const me = s!.email;
  const isAdmin = adminEmails(env).includes(me) || state.users[me]?.role === "admin";
  const u = state.users[me];
  const status: Status = isAdmin ? "active" : u?.status || "pending";
  if (status === "blocked") fail(403, "blocked", "Your access to this project was removed");
  if (needActive && status !== "active") fail(403, "pending", "Waiting for the project lead to give you access");
  return { s: s!, me, role: isAdmin ? "admin" : u?.role || "annotator", status, isAdmin, state, d, env };
}

type Task = "transcript" | "diarization";

/** What a stored file is: work of one of the two tasks, or a copy with suggested tags. */
type Kind = Task | "tags";

function access(c: Ctx, key: string) {
  if (c.isAdmin) return { annotate: true, review: true, diarize: true, diarReview: true };
  const a = c.state.assignments[key] || [];
  const has = (kind: string) => a.some((x) => x.email === c.me && x.kind === kind);
  return { annotate: has("annotate"), review: has("review"), diarize: has("diarize"), diarReview: has("diar_review") };
}

/** May annotate / may review, for one task. */
function can(c: Ctx, key: string, task: Kind) {
  if (task === "tags") return { annotate: false, review: c.isAdmin };
  const a = access(c, key);
  return task === "diarization" ? { annotate: a.diarize, review: a.diarReview } : { annotate: a.annotate, review: a.review };
}
const anyAccess = (a: ReturnType<typeof access>) => a.annotate || a.review || a.diarize || a.diarReview;

const visibleOutputs = (c: Ctx, item: any, task: Task) => {
  const a = can(c, item.key, task);
  const list = (task === "diarization" ? item.diarOutputs : item.outputs) || [];
  return list.filter((o: any) => a.review || (a.annotate && o.annotator === c.me));
};

async function body<T>(req: Request, max = 6e6): Promise<T> {
  const len = +(req.headers.get("content-length") || 0);
  if (len > max) fail(413, "too_large", "Request too large");
  try { return (await req.json()) as T; } catch { return fail(400, "bad_json", "Expected JSON"); }
}

async function route(req: Request, env: Env, url: URL): Promise<Response> {
  const p = url.pathname;
  const m = req.method;
  const secure = url.protocol === "https:";

  if (p === "/api/config" && m === "GET") return json({ clientId: env.GOOGLE_CLIENT_ID, demo: demo(env) });

  // ---------------------------------------------------------------- session
  if (p === "/api/session" && m === "POST") {
    const b = await body<{ accessToken?: string; devEmail?: string; devName?: string }>(req, 1e4);
    let who: { email: string; name: string; picture?: string };
    if (demo(env) && b.devEmail) who = { email: b.devEmail.trim().toLowerCase(), name: b.devName || b.devEmail.split("@")[0] };
    else if (b.accessToken) who = await verifyGoogleToken(env, b.accessToken).catch((e) => fail(401, "google_rejected", e.message));
    else return fail(400, "no_token", "Missing sign-in token");
    return json({ ok: true }, 200, { "Set-Cookie": await makeCookie(env, who, secure) });
  }
  if (p === "/api/logout" && m === "POST") return json({ ok: true }, 200, { "Set-Cookie": clearCookie(secure) });

  if (p === "/api/me" && m === "GET") {
    const s = await readSession(env, req);
    if (!s) return fail(401, "signed_out", "Not signed in");
    const isEnvAdmin = adminEmails(env).includes(s.email);
    const base = { email: s.email, name: s.name, picture: s.picture, demo: demo(env), noAdmin: adminEmails(env).length === 0 };
    if (!driveConnected(env)) {
      return json({ ...base, role: isEnvAdmin ? "admin" : "annotator", status: isEnvAdmin ? "active" : "pending", isAdmin: isEnvAdmin, drive: { connected: false } });
    }
    const d = driveFor(env);
    let { state } = await loadState(d, env);
    const known = state.users[s.email];
    if (!isEnvAdmin && !known) {
      state = await updateState(d, env, (st) => {
        st.users[s.email] ||= { name: s.name, picture: s.picture, role: "annotator", status: "pending", joined: new Date().toISOString() };
      });
    } else if (known && known.name === s.email && s.name && s.name !== s.email) {
      // added by email before they signed in: take their Google name now
      state = await updateState(d, env, (st) => { if (st.users[s.email]) st.users[s.email].name = s.name; });
    }
    const u = state.users[s.email];
    const isAdmin = isEnvAdmin || u?.role === "admin";
    return json({ ...base, role: isAdmin ? "admin" : u.role, status: isAdmin ? "active" : u.status, isAdmin, drive: { connected: true } });
  }

  // ---------------------------------------------------------------- admin: Drive connection (one time)
  if (p === "/api/admin/drive/connect" && m === "GET") {
    const c = await adminOnly(req, env);
    if (demo(env)) return Response.redirect(`${url.origin}/?drive=demo`, 302);
    const data = btoa(JSON.stringify({ e: c.email, x: Date.now() + 10 * 60e3 }));
    const q = new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID, redirect_uri: `${url.origin}/api/admin/drive/callback`, response_type: "code",
      scope: `openid email ${DRIVE_SCOPE} ${GMAIL_SCOPE}`, access_type: "offline", prompt: "consent", login_hint: c.email,
      state: `${data}.${await sign(env, data)}`,
    });
    return Response.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${q}`, 302);
  }
  if (p === "/api/admin/drive/callback" && m === "GET") return driveCallback(req, env, url);

  // ---------------------------------------------------------------- everything below needs Drive
  if (!driveConnected(env)) fail(503, "drive_not_connected", "The project lead has not connected Drive yet");

  // ---------------------------------------------------------------- annotator
  if (p === "/api/tasks" && m === "GET") {
    const c = await context(req, env);
    const idx = await getIndex(c.d, c.state);
    const sets = idx.project.sets.map((set: any) => ({
      ...set,
      items: set.items.filter((it: any) => anyAccess(access(c, it.key)))
        .map(({ tagOutput: _admin, ...it }: any) => ({ ...it, outputs: visibleOutputs(c, it, "transcript"), diarOutputs: visibleOutputs(c, it, "diarization"), access: access(c, it.key) })),
    })).filter((s: any) => s.items.length);
    return json({ sets, count: sets.reduce((n: number, s: any) => n + s.items.length, 0) });
  }

  let fm = p.match(/^\/api\/file\/([\w-]+)\/(media|text|props)$/);
  if (fm && m === "GET") {
    const c = await context(req, env);
    const idx = await getIndex(c.d, c.state);
    await fileAccess(c, idx, fm[1]);
    if (fm[2] === "media") {
      const r = await c.d.media(fm[1], req.headers.get("Range"));
      const h = new Headers({ "Cache-Control": "private, no-store" });
      for (const k of ["content-type", "content-length", "content-range", "accept-ranges"]) { const v = r.headers.get(k); if (v) h.set(k, v); }
      return new Response(r.body, { status: r.status, headers: h });
    }
    if (fm[2] === "text") return new Response(await c.d.text(fm[1]), { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
    const meta = await c.d.meta(fm[1]);
    return json({ properties: meta.properties || {}, modifiedTime: meta.modifiedTime, lastBy: meta.properties?.lastby || meta.lastModifyingUser?.displayName || "", trashed: !!meta.trashed });
  }

  if (p === "/api/find" && m === "GET") {
    const c = await context(req, env);
    const idx = await getIndex(c.d, c.state);
    const folder = url.searchParams.get("folder") || "", name = url.searchParams.get("name") || "";
    const { set, task } = await outputSet(c, idx, folder);
    const { item } = ownTarget(c, idx, set, name, task);
    if (!item) fail(403, "forbidden", "Not your file");
    const hit = (await c.d.findByName(name, folder))[0];
    return json(hit ? { id: hit.id, properties: hit.properties || {} } : null);
  }

  const sm = p.match(/^\/api\/sets\/([\w-]+)\/corrected$/);
  if (sm && m === "POST") {
    const c = await context(req, env);
    const idx = await getIndex(c.d, c.state);
    const set = idx.sets.get(sm[1]) || fail(404, "not_found", "No such set");
    const b = await body<{ task?: Task }>(req, 1e4).catch(() => ({} as { task?: Task }));
    const task: Task = forSet(set, b.task === "diarization" ? "diarization" : "transcript");
    if (!set.items.some((it: any) => can(c, it.key, task).annotate)) fail(403, "forbidden", "No files assigned in this set");
    const ids: string[] = task === "diarization" ? (set.diarFolderIds ||= []) : set.outputFolderIds;
    if (ids.length) return json({ id: ids[0] });
    const dir = task === "diarization" ? DIAR_DIR : OUTPUT_DIR;
    const found = (await c.d.findByName(dir, set.id)).find((e) => e.mimeType === FOLDER);
    const id = found?.id || (await c.d.createFolder(dir, set.id));
    ids.push(id);
    idx.outputFolders.set(id, set);
    return json({ id });
  }

  if (p === "/api/files" && m === "POST") {
    const c = await context(req, env);
    const idx = await getIndex(c.d, c.state);
    const b = await body<{ folderId: string; name: string; content: string; properties: Record<string, string> }>(req);
    const { set, task } = await outputSet(c, idx, b.folderId);
    const { item } = ownTarget(c, idx, set, b.name, task);
    if (!item) fail(403, "forbidden", "This file is not assigned to you");
    const doc = checkDoc(b.content, item, task);
    if ((doc.annotator?.email || "").toLowerCase() !== c.me) fail(403, "forbidden", "You can only create your own annotation");
    const props = { ...docProperties(doc, b.properties?.saveid || ""), lastby: c.me };
    const saved = await c.d.createJson(b.folderId, b.name, b.content, props);
    remember(idx, item, saved, props);
    return json({ id: saved.id, modifiedTime: saved.modifiedTime });
  }

  fm = p.match(/^\/api\/files\/([\w-]+)$/);
  if (fm && m === "PUT") {
    const c = await context(req, env);
    const idx = await getIndex(c.d, c.state);
    const f = await fileAccess(c, idx, fm[1]);
    if (f.kind !== "output") fail(403, "forbidden", "Only annotation files can be changed");
    const b = await body<{ content: string; properties: Record<string, string> }>(req);
    const current = await c.d.meta(fm[1]);
    const owner = (current.properties?.annotator || "").toLowerCase();
    const kind = (f.output?.task || "transcript") as Kind;
    const doc = checkDoc(b.content, f.item, kind === "tags" ? "transcript" : kind);
    if ((doc.annotator?.email || "").toLowerCase() !== owner) fail(403, "forbidden", "An annotation keeps its annotator");
    if (kind === "tags" && !current.properties?.saveid) await keepOriginal(c.d, current);
    const props = { ...docProperties(doc, b.properties?.saveid || ""), lastby: c.me };
    const saved = await c.d.updateJson(fm[1], b.content, props);
    remember(idx, f.item, saved, props, kind);
    return json({ id: saved.id, modifiedTime: saved.modifiedTime });
  }

  // ---------------------------------------------------------------- harm marking
  if (p === "/api/harm" && m === "GET") {
    const c = await context(req, env);
    const look = url.searchParams.get("seat") || "";
    if (look && !c.isAdmin) fail(403, "forbidden", "Admins only");
    const harm = c.state.harm;
    const seat = look || seatOf(c, "harm");
    if (!harm || !seat) return json(null);
    const items = itemsFor(await harmItems(c.d, harm.itemsId), seat);
    if (look) return json({ seat, items, grades: {}, preview: true });
    return json({ seat, items, grades: (await harmGrades(c.d, harm.seats[seat].fileId)).grades, preview: false });
  }
  if (p === "/api/harm" && m === "PUT") {
    const c = await context(req, env);
    const harm = c.state.harm, seat = seatOf(c, "harm");
    if (!harm || !seat) return fail(403, "forbidden", "No harm marking is assigned to you");
    const b = await body<{ changes: Record<string, { g: string; note?: string; at?: string }> }>(req, 2e5);
    const allowed = new Set<number>(itemsFor(await harmItems(c.d, harm.itemsId), seat).map((it: any) => it.no));
    const { fileId } = harm.seats[seat];
    const doc = await harmGrades(c.d, fileId);
    try { doc.grades = mergeGrades(doc.grades, b.changes, allowed); } catch (e) { fail(400, "bad_grade", (e as Error).message); }
    doc.updated = new Date().toISOString();
    await c.d.updateJson(fileId, JSON.stringify(doc, null, 1), { app: "aimscribe-harm" });
    return json({ graded: countGraded(doc.grades) });
  }

  // ---------------------------------------------------------------- doctor tags
  if (p === "/api/doctags" && m === "GET") {
    const c = await context(req, env);
    const look = url.searchParams.get("seat") || "";
    if (look && !c.isAdmin) fail(403, "forbidden", "Admins only");
    const dt = c.state.doctags;
    const seat = look || seatOf(c, "doctags");
    if (!dt || !seat) return json(null);
    const lines = await tagLines(c.d, dt.files);
    const files = dt.files.map((f) => ({ id: f.id, lines: lines[f.id] }));
    const own = dt.seats[seat]; // the admin may look at a doctor's tags, not change them
    const { marks, done } = own ? await doctorTags(c.d, own.fileId) : { marks: {}, done: {} };
    return json({ seat, files, marks, done, preview: !!look });
  }
  if (p === "/api/doctags" && m === "PUT") {
    const c = await context(req, env);
    const dt = c.state.doctags, seat = seatOf(c, "doctags");
    if (!dt || !seat) return fail(403, "forbidden", "No files to tag are assigned to you");
    const b = await body<{ changes: Record<string, unknown> }>(req, 2e5);
    const lines = await tagLines(c.d, dt.files);
    const { fileId } = dt.seats[seat];
    let doc = await doctorTags(c.d, fileId);
    try { doc = mergeTags(doc, b.changes, lines); } catch (e) { fail(400, "bad_tag", (e as Error).message); }
    doc.updated = new Date().toISOString();
    await c.d.updateJson(fileId, JSON.stringify(doc, null, 1), { app: "aimscribe-doctor-tags" });
    return json({ ok: true });
  }

  // ---------------------------------------------------------------- admin
  if (p.startsWith("/api/admin/")) {
    const c = await context(req, env);
    if (!c.isAdmin) fail(403, "forbidden", "Admins only");

    if (p === "/api/admin/overview" && m === "GET") {
      const fresh = url.searchParams.get("fresh") === "1";
      const idx = await getIndex(c.d, c.state, fresh);
      const sets = idx.project.sets.map((set: any) => ({
        ...set, items: set.items.map((it: any) => ({ ...it, assigned: c.state.assignments[it.key] || [] })),
      }));
      const owners = adminEmails(env);
      const users: Record<string, unknown>[] = Object.entries(c.state.users).map(([email, u]) => ({ email, ...u, ...(owners.includes(email) ? { role: "admin", status: "active", owner: true } : {}) }));
      for (const e of owners) if (!c.state.users[e]) users.unshift({ email: e, name: e === c.me ? c.s.name : e, role: "admin", status: "active", joined: "", owner: true });
      let account: { email: string; name: string } | null = null;
      try { account = await c.d.account(); } catch { /* shown as not connected */ }
      return json({ folders: c.state.folders, tags: c.state.tags || {}, users, project: { sets, count: idx.project.count }, drive: { connected: !!account, account }, updated: c.state.updated });
    }

    // ------------------------------------------------------------ progress mails
    if (p === "/api/admin/mail" && m === "GET") {
      // Light on purpose: the dashboard already holds the project, so the Mail tab works out each
      // person's numbers from that. Only sending reads the project again (worker/mail.ts).
      const cfg = mailConfig((c.state as any).mail);
      return json({ mail: cfg, status: await mailStatus(env), link: url.origin, me: c.me });
    }
    if (p === "/api/admin/mail" && m === "POST") {
      const b = await body<{ supervisors?: string[]; jobs?: any[]; scope?: { task: string; sets: string[] } }>(req, 3e5);
      if (b.scope && (!["transcript", "diarization", "both"].includes(b.scope.task) || !Array.isArray(b.scope.sets) || !b.scope.sets.length)) fail(400, "bad_scope", "Choose a task and at least one set");
      if (b.supervisors) {
        b.supervisors = [...new Set(b.supervisors.map((e) => String(e).trim().toLowerCase()).filter(Boolean))];
        const bad = b.supervisors.find((e) => !EMAIL_RE.test(e));
        if (bad) fail(400, "bad_email", `"${bad}" is not an email address`);
      }
      if (b.jobs) {
        if (!Array.isArray(b.jobs) || b.jobs.length > 20) fail(400, "bad_jobs", "Bad mail list");
        for (const j of b.jobs) { const err = checkJob(j); if (err) fail(400, "bad_job", `${j?.name || "Mail"}: ${err}`); }
      }
      await updateState(c.d, env, (st: any) => {
        const cfg = mailConfig(st.mail);
        if (b.supervisors) cfg.supervisors = b.supervisors;
        if (b.scope) cfg.scope = { task: b.scope.task, sets: b.scope.sets.map(String).slice(0, 100) };
        if (b.jobs) {
          cfg.jobs = b.jobs.map((j) => {
            const old = cfg.jobs.find((x: any) => x.id === j.id);
            return {
              id: String(j.id || crypto.randomUUID().slice(0, 8)), name: String(j.name || "Mail").slice(0, 80), audience: j.audience,
              at: j.at ? new Date(j.at).toISOString() : "", repeat: j.repeat || "none", enabled: !!j.enabled,
              exclude: (Array.isArray(j.exclude) ? j.exclude : []).map((e: string) => String(e).toLowerCase()),
              subject: String(j.subject), body: String(j.body), ...(old?.lastSent ? { lastSent: old.lastSent } : {}),
            };
          });
        }
        cfg.link = url.origin;
        st.mail = cfg;
      });
      return json({ ok: true });
    }
    if (p === "/api/admin/mail/send" && m === "POST") {
      const b = await body<{ job: string; test?: boolean; only?: string }>(req, 1e4);
      const status = await mailStatus(env);
      if (!status.ok) fail(409, "mail_off", status.reason === "needs_gmail" ? "Gmail sending is not allowed yet. Reconnect Drive in Settings and tick \"Send email on your behalf\"." : status.reason);
      const { state } = await loadState(c.d, env, true);
      const log = await sendJob(env, c.d, state, adminEmails(env), b.job, { link: url.origin, testTo: b.test ? c.me : undefined, only: b.only });
      await addLog(c.d, env, log);
      const failed = log.filter((x) => !x.ok);
      return json({ sent: log.length - failed.length, failed: failed.length, error: failed[0]?.error || "" });
    }

    if (p === "/api/admin/folders" && m === "POST") {
      const b = await body<{ add?: string; remove?: string; task?: string | null; id?: string }>(req, 1e4);
      const task = b.task === "transcript" || b.task === "diarization" ? b.task : null;
      if (b.add) {
        const id = folderIdFrom(b.add) || fail(400, "bad_link", "That does not look like a Google Drive folder link");
        let f: Entry = await c.d.meta(id).catch(() => fail(404, "not_found", "Folder not found in your Drive"));
        if (f.shortcutDetails?.targetMimeType === FOLDER) f = await c.d.meta(f.shortcutDetails.targetId);
        if (f.mimeType !== FOLDER) fail(400, "not_folder", `"${f.name}" is a file, not a folder`);
        await updateState(c.d, env, (st) => { if (!st.folders.some((x) => x.id === f.id)) st.folders.push({ id: f.id, name: f.name, driveId: f.driveId || null, task }); });
      }
      if (b.remove) await updateState(c.d, env, (st) => { st.folders = st.folders.filter((x) => x.id !== b.remove); });
      if (b.id && !b.add && !b.remove) {
        await updateState(c.d, env, (st) => {
          const f = st.folders.find((x) => x.id === b.id) || fail(404, "not_found", "No such folder");
          f.task = task;
        });
      }
      invalidateIndex();
      return json({ ok: true });
    }

    // ------------------------------------------------------------ files with suggested tags
    if (p === "/api/admin/tags" && m === "POST") {
      const b = await body<{ setId: string; link?: string; remove?: boolean }>(req, 1e4);
      const idx = await getIndex(c.d, c.state);
      const set = idx.sets.get(b.setId) || fail(404, "not_found", "No such set");
      if (b.remove) {
        await updateState(c.d, env, (st) => { delete st.tags?.[set.id]; });
        invalidateIndex();
        return json({ files: 0 });
      }
      const id = folderIdFrom(b.link || "") || fail(400, "bad_link", "That does not look like a Google Drive folder link");
      const f: Entry = await c.d.meta(id).catch(() => fail(404, "not_found", "Folder not found in your Drive"));
      if (f.mimeType !== FOLDER) fail(400, "not_folder", `"${f.name}" is a file, not a folder`);
      const files = attachTags({ items: set.items.map((it: any) => ({ base: it.base })) }, await c.d.children([f.id], f.driveId));
      if (!files) fail(400, "no_tagged_files", `No tagged files (like G01__word-tags.json) for ${set.name.split("/").pop()} in "${f.name}"`);
      await updateState(c.d, env, (st) => { (st.tags ||= {})[set.id] = { id: f.id, name: f.name, driveId: f.driveId || null }; });
      invalidateIndex();
      return json({ files });
    }

    // ------------------------------------------------------------ harm marking: the folder, and who grades
    if (p === "/api/admin/harm" && m === "GET") {
      const harm = c.state.harm;
      if (!harm) return json(null);
      const doc = await harmItems(c.d, harm.itemsId);
      const seats = await Promise.all(SEATS.map(async (seat) => {
        const s = harm.seats[seat];
        const g = s ? await harmGrades(c.d, s.fileId) : null;
        return { seat, email: s?.email || "", total: itemsFor(doc, seat).length, graded: g ? countGraded(g.grades) : 0, updated: g?.updated || "" };
      }));
      return json({ name: harm.name, errors: doc.items.length, seats });
    }
    if (p === "/api/admin/harm" && m === "POST") {
      const b = await body<{ link?: string; remove?: boolean; seat?: string; email?: string }>(req, 1e4);
      if (b.remove) {
        await updateState(c.d, env, (st) => { delete st.harm; });
        return json({ ok: true });
      }
      if (b.link) {
        const id = folderIdFrom(b.link) || fail(400, "bad_link", "That does not look like a Google Drive folder link");
        const f: Entry = await c.d.meta(id).catch(() => fail(404, "not_found", "Folder not found in your Drive"));
        if (f.mimeType !== FOLDER) fail(400, "not_folder", `"${f.name}" is a file, not a folder`);
        const hit = (await c.d.findByName(HARM_FILE, f.id))[0] || fail(400, "no_harm_file", `No ${HARM_FILE} in "${f.name}"`);
        await harmItems(c.d, hit.id);
        await updateState(c.d, env, (st) => { st.harm = { id: f.id, name: f.name, itemsId: hit.id, seats: {} }; });
        return json({ ok: true });
      }
      if (!c.state.harm) fail(400, "no_folder", "Link the folder first");
      await setSeat(c, "harm", b.seat || "", b.email || "");
      return json({ ok: true });
    }

    // ------------------------------------------------------------ doctor tags: the folder, who tags, how far they are
    if (p === "/api/admin/doctags" && m === "GET") {
      const dt = c.state.doctags;
      if (!dt) return json(null);
      const lines = await tagLines(c.d, dt.files);
      const seats = await Promise.all(SEATS.map(async (seat) => {
        const x = dt.seats[seat];
        const w = x ? await doctorTags(c.d, x.fileId) : null;
        return { seat, email: x?.email || "", updated: w?.updated || "", files: dt.files.map((f) => ({ id: f.id, tags: countTags(w?.marks, f.id), done: !!w?.done[f.id] })) };
      }));
      return json({ name: dt.name, files: dt.files.map((f) => ({ id: f.id, lines: lines[f.id].filter((l) => l.words.length).length })), seats });
    }
    if (p === "/api/admin/doctags" && m === "POST") {
      const b = await body<{ link?: string; remove?: boolean; seat?: string; email?: string }>(req, 1e4);
      if (b.remove) {
        await updateState(c.d, env, (st) => { delete st.doctags; });
        return json({ ok: true });
      }
      if (b.link) {
        const id = folderIdFrom(b.link) || fail(400, "bad_link", "That does not look like a Google Drive folder link");
        const f: Entry = await c.d.meta(id).catch(() => fail(404, "not_found", "Folder not found in your Drive"));
        if (f.mimeType !== FOLDER) fail(400, "not_folder", `"${f.name}" is a file, not a folder`);
        const dir = (await c.d.findByName("annotation", f.id)).find((e) => e.mimeType === FOLDER);
        const files = (dir ? await c.d.children([dir.id], f.driveId) : []).filter((e) => /\.json$/i.test(e.name) && !isPrivate(e.name))
          .map((e) => ({ id: e.name.slice(0, -5), fileId: e.id })).sort((x, y) => (x.id < y.id ? -1 : 1));
        if (!files.length) fail(400, "no_files", `No transcripts in "${f.name}/annotation"`);
        if (files.length > 12) fail(400, "too_many", `"${f.name}" has ${files.length} transcripts. This tab is for a few files that every doctor tags.`);
        await tagLines(c.d, files);
        const state = await updateState(c.d, env, (st) => { st.doctags = { id: f.id, name: f.name, files, seats: {} }; });
        // usually the same three doctors as in harm marking
        for (const [seat, x] of Object.entries(state.harm?.seats || {})) await setSeat({ ...c, state }, "doctags", seat, x.email);
        return json({ ok: true });
      }
      if (!c.state.doctags) fail(400, "no_folder", "Link the folder first");
      await setSeat(c, "doctags", b.seat || "", b.email || "");
      return json({ ok: true });
    }

    if (p === "/api/admin/users" && m === "POST") {
      const b = await body<{ email: string; name?: string; role?: Role; status?: Status; remove?: boolean }>(req, 1e4);
      const email = (b.email || "").trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail(400, "bad_email", "Enter a valid email");
      if (adminEmails(env).includes(email) && (b.role || b.status || b.remove)) fail(400, "env_admin", "This person is an admin set in Cloudflare (ADMIN_EMAILS)");
      await updateState(c.d, env, (st) => {
        if (b.remove) {
          delete st.users[email];
          for (const k of Object.keys(st.assignments)) st.assignments[k] = st.assignments[k].filter((a) => a.email !== email);
          return;
        }
        const u = (st.users[email] ||= { name: b.name || email, role: "annotator", status: "active", joined: new Date().toISOString() });
        if (b.role) u.role = b.role;
        if (b.status) u.status = b.status;
        if (b.name) u.name = b.name;
      });
      return json({ ok: true });
    }

    if (p === "/api/admin/assign" && m === "POST") {
      const b = await body<{ keys: string[]; email: string; kind: Assignment["kind"]; action: "add" | "remove" }>(req, 2e5);
      const email = (b.email || "").trim().toLowerCase();
      if (!Array.isArray(b.keys) || !b.keys.length) fail(400, "no_files", "Choose files first");
      if (!["annotate", "review", "diarize", "diar_review"].includes(b.kind)) fail(400, "bad_kind", "Choose annotate or review");
      const reviewKind = b.kind === "review" || b.kind === "diar_review";
      if (b.action === "add") {
        const idx = await getIndex(c.d, c.state);
        const kindTask: Task = b.kind === "diarize" || b.kind === "diar_review" ? "diarization" : "transcript";
        for (const k of b.keys) { const it = idx.items.get(k); if (it) forSet(idx.sets.get(it.setId), kindTask); }
      }
      await updateState(c.d, env, (st) => {
        if (b.action === "add") {
          if (!email.includes("@")) fail(400, "bad_email", "Choose a person");
          const u = (st.users[email] ||= { name: email, role: reviewKind ? "reviewer" : "annotator", status: "active", joined: new Date().toISOString() });
          if (u.status === "pending") u.status = "active"; // assigning work approves the person
          if (reviewKind && u.role === "annotator") u.role = "reviewer";
        }
        for (const k of b.keys) {
          const list = (st.assignments[k] ||= []);
          if (b.action === "add") {
            if (!list.some((a) => a.email === email && a.kind === b.kind)) list.push({ email, kind: b.kind, at: new Date().toISOString(), by: c.me });
          } else {
            st.assignments[k] = list.filter((a) => !(a.kind === b.kind && (email === "*" || a.email === email)));
            if (!st.assignments[k].length) delete st.assignments[k];
          }
        }
      });
      return json({ ok: true });
    }
  }

  return fail(404, "not_found", "No such API route");
}

async function adminOnly(req: Request, env: Env) {
  const s = await readSession(env, req);
  if (!s) fail(401, "signed_out", "Sign in first");
  if (!adminEmails(env).includes(s!.email)) fail(403, "forbidden", "Only an admin listed in ADMIN_EMAILS can connect Drive");
  return s!;
}

type Seated = "harm" | "doctags";
const seatOf = (c: Ctx, job: Seated) => SEATS.find((s) => c.state[job]?.seats[s]?.email === c.me) || "";

/** Give a doctor's seat to someone (or to nobody). Their work has its own file; whoever had this seat before gets theirs back. */
async function setSeat(c: Ctx, job: Seated, seat: string, who: string) {
  const email = who.trim().toLowerCase(), at = c.state[job]!;
  if (!SEATS.includes(seat)) fail(400, "bad_seat", "Choose doctor A, B or C");
  if (email && !EMAIL_RE.test(email)) fail(400, "bad_email", "Choose a person");
  if (email && SEATS.some((s) => s !== seat && at.seats[s]?.email === email)) fail(400, "taken", "One person can only be one doctor: their answers are compared with the others’");
  let fileId = "";
  if (email) {
    const name = `${job === "harm" ? "grades" : "tags"}_${seat}__${annotatorTag(email)}.json`;
    const blank = job === "harm" ? { schema: HARM_SCHEMA, seat, doctor: email, grades: {}, updated: "" } : { schema: DOCTAGS_SCHEMA, seat, doctor: email, marks: {}, done: {}, updated: "" };
    fileId = (await c.d.findByName(name, at.id))[0]?.id || (await c.d.createJson(at.id, name, JSON.stringify(blank), { app: `aimscribe-${job}` })).id;
  }
  await updateState(c.d, c.env, (st) => {
    const now = st[job];
    if (!now) return;
    if (!email) { delete now.seats[seat]; return; }
    now.seats[seat] = { email, fileId };
    const u = (st.users[email] ||= { name: email, role: "annotator", status: "active", joined: new Date().toISOString() });
    if (u.status === "pending") u.status = "active"; // as when files are assigned
  });
}

type Line = { who: string; words: string[] };
const tagText = new Map<string, Line[]>(); // the transcripts to tag never change once chosen
async function tagLines(d: Drive, files: { id: string; fileId: string }[]) {
  await Promise.all(files.filter((f) => !tagText.has(f.fileId)).map(async (f) => {
    const text = await d.text(f.fileId);
    try { tagText.set(f.fileId, linesOf(JSON.parse(text))); } catch { fail(400, "bad_transcript", `${f.id}.json is not a transcript`); }
  }));
  return Object.fromEntries(files.map((f) => [f.id, tagText.get(f.fileId)!])) as Record<string, Line[]>;
}
/** Read before every save: an unreadable file stops the save instead of being replaced. */
async function doctorTags(d: Drive, id: string) {
  return JSON.parse(await d.text(id)) as { marks: Record<string, any[]>; done: Record<string, boolean>; updated: string };
}

let harmDoc: { id: string; doc: any } | null = null; // the errors never change once drawn
async function harmItems(d: Drive, id: string) {
  if (harmDoc?.id === id) return harmDoc.doc;
  let doc: any = null;
  try { doc = JSON.parse(await d.text(id)); } catch (e) { if (e instanceof DriveError) throw e; }
  if (doc?.schema !== HARM_SCHEMA || !Array.isArray(doc.items)) fail(400, "bad_harm_file", `${HARM_FILE} is not a harm marking file`);
  harmDoc = { id, doc };
  return doc;
}
/** Read before every save: an unreadable file stops the save instead of being replaced. */
async function harmGrades(d: Drive, id: string) {
  return JSON.parse(await d.text(id)) as { grades: Record<string, { g: string; note: string; at: string }>; updated: string };
}

/** Which item a file belongs to, and whether this person may open it. */
async function fileAccess(c: Ctx, idx: Indexed, fileId: string) {
  let f = idx.files.get(fileId);
  if (!f) { // an annotation saved a moment ago on another Worker instance, not yet in this index
    const meta = await c.d.meta(fileId).catch(() => null);
    const set = meta && idx.outputFolders.get(meta.parents?.[0] || meta.parent || "");
    const item = set && meta?.properties?.app === APP_ID ? idx.items.get(`${set.id}/${meta.properties.audio}`) : null;
    if (item) f = { item, kind: "output", output: { fileId, annotator: (meta!.properties!.annotator || "").toLowerCase(), task: meta!.properties!.task === "diarization" ? "diarization" : "transcript" } };
  }
  if (!f) return fail(404, "not_found", "File not found in the project");
  if (f.kind === "output") {
    const a = can(c, f.item.key, (f.output.task || "transcript") as Kind);
    const own = (f.output.annotator || "").toLowerCase() === c.me;
    if (!(a.review || (own && a.annotate))) fail(403, "forbidden", "This annotation belongs to someone else");
  } else if (!(f.items || [f.item]).some((it: any) => anyAccess(access(c, it.key)))) fail(403, "forbidden", "This file is not assigned to you");
  return f;
}

/** An output folder of the project (corrected/ or diarization/): its set and which task it holds. */
async function outputSet(c: Ctx, idx: Indexed, folderId: string): Promise<{ set: any; task: Task }> {
  const taskOf = (set: any): Task => ((set.diarFolderIds || []).includes(folderId) ? "diarization" : "transcript");
  const known = idx.outputFolders.get(folderId);
  if (known) return { set: known, task: forSet(known, taskOf(known)) };
  const meta = await c.d.meta(folderId).catch(() => null);
  const task = meta ? (taskOfDir(meta.name) as Task | null) : null;
  const set = task ? idx.sets.get(meta!.parents?.[0] || meta!.parent || "") : null;
  if (!set || !task) return fail(403, "forbidden", "Not a corrected/ or diarization/ folder of the project");
  if (task === "diarization") { set.diarFolderIds ||= []; if (!set.diarFolderIds.includes(folderId)) set.diarFolderIds.push(folderId); }
  idx.outputFolders.set(folderId, set);
  return { set, task: forSet(set, task) };
}

const TASK_NAME: Record<Task, string> = { transcript: "transcription", diarization: "diarization" };
/** A set kept for one task (Settings → set folders) takes no work of the other. */
function forSet(set: any, task: Task): Task {
  if (set.only && set.only !== task) fail(403, "wrong_task", `${set.name.split("/").pop()} is for ${TASK_NAME[set.only as Task]} only`);
  return task;
}

/** For "<ID>__<name>.json": the item, if this person may annotate it in this task and the name is theirs. */
function ownTarget(c: Ctx, idx: Indexed, set: any, name: string, task: Task) {
  const mm = name.match(/^(.+)__([^/]+)\.json$/);
  const item = mm ? idx.items.get(`${set.id}/${mm[1]}`) : null;
  const tag = annotatorTag(c.me);
  const mine = mm && (mm[2] === tag || mm[2].startsWith(`${tag}-`));
  return { item: item && mine && can(c, item.key, task).annotate ? item : null };
}

function checkDoc(content: string, item: any, task: Task) {
  let doc: any;
  try { doc = JSON.parse(content); } catch { fail(400, "bad_json", "Annotation is not valid JSON"); }
  if (doc.schema !== SCHEMA) fail(400, "bad_schema", "Not an annotation file");
  if (doc.audio !== item.base) fail(400, "wrong_file", "Annotation does not match this recording");
  if ((doc.task === "diarization" ? "diarization" : "transcript") !== task) {
    fail(400, "wrong_task", task === "diarization" ? "Only diarization files go in diarization/" : "Diarization files go in diarization/, not corrected/");
  }
  return doc;
}

/** Keep this instance's index in step after a save, so the list and dashboard update at once. */
function remember(idx: Indexed, item: any, saved: Entry, props: Record<string, string>, kind?: Kind) {
  const summary = {
    fileId: saved.id, name: saved.name, folderId: saved.parents?.[0] || "", tag: (saved.name || "").replace(/^.*__|\.json$/g, ""),
    annotator: props.annotator, annotatorName: props.aname, status: props.status, updated: props.updated,
    checked: +props.checked || 0, total: +props.total || 0, duration: +props.dur || 0, speech: +props.speech || 0,
    spent: +props.spent || 0, reviewer: props.reviewer || "", saveid: props.saveid, lastBy: props.lastby,
    task: kind || (props.task === "diarization" ? "diarization" : "transcript"),
  };
  idx.files.set(saved.id, { item, kind: "output", output: summary });
  if (kind === "tags") { item.tagOutput = summary; return; }
  const list = summary.task === "diarization" ? (item.diarOutputs ||= []) : item.outputs;
  const i = list.findIndex((o: any) => o.fileId === saved.id);
  if (i >= 0) list[i] = { ...list[i], ...summary };
  else list.push(summary);
}

/** Before the first review of a tagged file is saved over it, keep the suggestions in before_review/ next to it. */
async function keepOriginal(d: Drive, file: Entry) {
  const parent = file.parents?.[0] || file.parent;
  if (!parent) return;
  const dir = "before_review";
  const folder = (await d.findByName(dir, parent)).find((e) => e.mimeType === FOLDER)?.id || (await d.createFolder(dir, parent));
  if (!(await d.findByName(file.name, folder)).length) await d.createJson(folder, file.name, await d.text(file.id), {});
}

const page = (title: string, html: string) => new Response(
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>${title}</title>
<style>body{font:16px/1.55 system-ui,sans-serif;background:#f5f4f1;color:#1c1b19;margin:0;display:grid;place-items:center;min-height:100vh;padding:20px}
main{max-width:560px;background:#fff;border:1px solid #e6e3de;border-radius:24px;padding:28px}h1{font-size:22px;margin:0 0 8px}
code,textarea{font-family:ui-monospace,monospace}textarea{width:100%;height:110px;border-radius:12px;border:1px solid #ddd;padding:10px;font-size:13px}
ol{padding-left:20px}a{color:#e0571b}.ok{color:#18864b}.err{color:#c93a3a}</style><main>${html}</main>`,
  { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'", "Referrer-Policy": "no-referrer" } });

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

async function driveCallback(req: Request, env: Env, url: URL) {
  const s = await adminOnly(req, env);
  const [data, sig] = (url.searchParams.get("state") || "").split(".");
  let st: { e: string; x: number } | null = null;
  try { st = data && sig && (await verifySig(env, data, sig)) ? JSON.parse(atob(data)) : null; } catch { st = null; }
  if (!st || st.e !== s.email || st.x < Date.now()) return page("Drive", `<h1 class="err">Link expired</h1><p>Start again from the dashboard: Settings → Connect Drive.</p>`);
  if (url.searchParams.get("error")) return page("Drive", `<h1 class="err">Not connected</h1><p>Google said: ${escapeHtml(url.searchParams.get("error") || "")}.</p><p><a href="/">Back to the dashboard</a></p>`);
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code: url.searchParams.get("code") || "", client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET || "",
      redirect_uri: `${url.origin}/api/admin/drive/callback`, grant_type: "authorization_code" }),
  });
  const t = (await res.json().catch(() => ({}))) as { refresh_token?: string; access_token?: string; scope?: string; error_description?: string; error?: string };
  if (!res.ok || !t.refresh_token) {
    return page("Drive", `<h1 class="err">Not connected</h1><p>${escapeHtml(t.error_description || t.error || "Google did not return a Drive key. Try again.")}</p><p><a href="/">Back</a></p>`);
  }
  if (!(t.scope || "").includes(DRIVE_SCOPE)) return page("Drive", `<h1 class="err">Drive box not ticked</h1><p>Start again and tick the Google Drive permission.</p><p><a href="/">Back</a></p>`);
  const who = await verifyGoogleToken(env, t.access_token || "").catch(() => ({ email: "your Google account" }));
  const mailOk = (t.scope || "").includes(GMAIL_SCOPE);
  return page("Drive connected", `<h1 class="ok">Drive connected as ${escapeHtml(who.email)}</h1>
<p>One last step, so the app can keep using your Drive: save this key in Cloudflare.</p>
${mailOk ? "<p>Progress mails can be sent from this account too.</p>" : "<p><b>Progress mails:</b> the \"Send email on your behalf\" box was not ticked, so the Mail tab cannot send. Connect again and tick it if you want mails.</p>"}
<textarea readonly onclick="this.select()">${escapeHtml(t.refresh_token)}</textarea>
<ol><li>Open Cloudflare → <b>Workers &amp; Pages</b> → <b>aimscribe-annotator</b> → <b>Settings</b> → <b>Variables and Secrets</b>.</li>
<li><b>Add</b> → Type <b>Secret</b> → Name <code>DRIVE_REFRESH_TOKEN</code> → paste the key above → <b>Deploy</b>.</li>
<li>Come back to <a href="/">the dashboard</a>. Treat this key like a password: anyone with it and your client secret can open your Drive.</li></ol>`);
}
