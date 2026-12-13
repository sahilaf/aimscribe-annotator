// Progress mails: who gets what and when, with every person's mail shown before it goes.
// The Worker sends due mails every minute from the owner's Gmail (worker/mail.ts).
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CalendarClock, CheckCircle2, Copy, Mail, Plus, RotateCcw, Send, Trash2, X, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { MonoLabel } from "@/components/bits";
import { api, useSession } from "@/state/session";
import { confirm } from "@/state/dialogs";
import { fmtAgo, uid } from "@/lib/util.js";
import { cn } from "@/lib/utils";
import type { MailData, MailJob, MailScope } from "@/lib/api";
import {
  AUDIENCES, PLACEHOLDERS, TZ_NAME, SUPERVISOR_JOB, EMAIL_RE,
  audienceOf, renderMail, reportFromOverview, fmtWhen, toLocalInput, fromLocalInput, checkJob,
} from "@/lib/mail.js";

const REPEAT = { none: "Once", daily: "Every day", weekly: "Every week" } as const;

export function MailTab() {
  const [data, setData] = useState<MailData | null>(null);
  const [error, setError] = useState("");
  const load = async () => {
    try { setData(await api!.mail()); setError(""); } catch (e) { setError((e as Error).message); }
  };
  useEffect(() => { load(); }, []);
  // Each person's numbers come from the project the dashboard already loaded (refresh button in the
  // header), so the tab opens without walking Drive again. Sending works them out afresh.
  const { overview } = useSession();
  const view = useMemo<View | null>(() => (data && overview
    ? { ...data, report: reportFromOverview(overview, data.mail.scope), sender: overview.drive.account?.email || "" } : null), [data, overview]);

  if (error && !data) return <p className="rounded-2xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">{error}</p>;
  if (!view) return <div className="grid gap-4">{[0, 1, 2].map((i) => <div key={i} className="h-40 animate-pulse rounded-3xl bg-card" />)}</div>;
  return <MailEditor data={view} reload={load} />;
}

type View = MailData & { report: any; sender: string };

function MailEditor({ data, reload }: { data: View; reload: () => Promise<void> }) {
  const [jobs, setJobs] = useState<MailJob[]>(data.mail.jobs);
  const [sel, setSel] = useState(data.mail.jobs[0]?.id || "");
  const [busy, setBusy] = useState(false);
  useEffect(() => { setJobs(data.mail.jobs); }, [data]);
  const dirty = JSON.stringify(jobs) !== JSON.stringify(data.mail.jobs);
  const job = jobs.find((j) => j.id === sel) || jobs[0];
  const patch = (p: Partial<MailJob>) => setJobs((js) => js.map((j) => (j.id === job.id ? { ...j, ...p } : j)));
  const supervisorAt = jobs.find((j) => j.id === SUPERVISOR_JOB)?.at;
  const mailCfg = { ...data.mail, jobs };

  /** Tomorrow, 12:01 pm Bangladesh time: a sensible first time for a new mail. */
  const tomorrowNoon = () => fromLocalInput(`${toLocalInput(new Date(Date.now() + 864e5).toISOString()).slice(0, 10)}T12:01`);
  const addJob = (from?: MailJob) => {
    const j: MailJob = from
      ? { ...from, id: uid(), name: `${from.name} (copy)`, exclude: [...from.exclude], enabled: false, lastSent: undefined }
      : { id: uid(), name: "New mail", audience: "annotators", at: tomorrowNoon(), repeat: "none", enabled: false, exclude: [],
          subject: "AIMScribe progress: {{date}}", body: "Dear {{name}},\n\n{{my_progress}}\n\nThank you,\nAIMScribe team" };
    if (jobs.length >= 20) { toast.error("Up to 20 mails"); return; }
    setJobs((js) => [...js, j]);
    setSel(j.id);
  };
  const removeJob = async () => {
    const saved = data.mail.jobs.some((j) => j.id === job.id);
    const others = jobs.filter((j) => j.id !== job.id);
    const otherEdits = JSON.stringify(others) !== JSON.stringify(data.mail.jobs.filter((j) => j.id !== job.id));
    if (saved && !(await confirm(`Delete "${job.name}"?`, `It will not be sent. Mails already sent stay in the log.${otherEdits ? " Your unsaved changes to the other mails are saved too." : ""}`, "Delete", "Cancel", true))) return;
    const next = jobs.filter((j) => j.id !== job.id);
    setSel(next[0]?.id || "");
    if (!saved) { setJobs(next); return; }
    const bad = next.map((j) => [j.name, checkJob(j)]).find(([, e]) => e);
    if (bad) { toast.error(`${bad[0]}: ${bad[1]}`); setSel(job.id); return; }
    setBusy(true);
    try { await api!.saveMail({ jobs: next }); await reload(); toast.success("Deleted"); }
    catch (e) { toast.error((e as Error).message); }
    finally { setBusy(false); }
  };
  /** Turning a mail on is the admin's permission to send it: say exactly what will go, and when. */
  const allowSend = async (on: boolean) => {
    if (!on) { patch({ enabled: false }); return; }
    const n = audienceOf(job, data.report, mailCfg).filter((r: any) => !job.exclude.includes(r.email)).length;
    const when = job.at && Date.parse(job.at) <= Date.now() ? "within a minute of saving (its time has passed)" : `on ${fmtWhen(job.at)} (${TZ_NAME})`;
    const repeat = job.repeat === "none" ? "once" : `${REPEAT[job.repeat].toLowerCase()} after that, until you turn it off`;
    const ok = await confirm(`Allow "${job.name}" to send?`,
      `It goes to ${n} ${n === 1 ? "person" : "people"} ${when}, ${repeat}. Click Save changes to schedule it.`, "Allow");
    if (ok) patch({ enabled: true });
  };
  const save = async () => {
    const bad = jobs.map((j) => [j.name, checkJob(j)]).find(([, e]) => e);
    if (bad) { toast.error(`${bad[0]}: ${bad[1]}`); return false; }
    setBusy(true);
    try { await api!.saveMail({ jobs }); await reload(); toast.success("Saved"); return true; }
    catch (e) { toast.error((e as Error).message); return false; }
    finally { setBusy(false); }
  };
  const send = async (test: boolean) => {
    if (dirty && !(await save())) return;
    const n = audienceOf(job, data.report, mailCfg).filter((r: any) => !job.exclude.includes(r.email)).length;
    if (!test && !(await confirm(`Send "${job.name}" now?`, `${n} ${n === 1 ? "person gets" : "people get"} this mail now. The scheduled send still happens at its time.`, "Send now"))) return;
    setBusy(true);
    try {
      const r = await api!.sendMail({ job: job.id, test, only: test ? preview : undefined });
      if (r.failed) toast.error(`${r.sent} sent, ${r.failed} failed: ${r.error}`);
      else toast.success(test ? `Test sent to ${data.me}` : `Sent to ${r.sent} ${r.sent === 1 ? "person" : "people"}`);
      await reload();
    } catch (e) { toast.error((e as Error).message); }
    finally { setBusy(false); }
  };

  const people = useMemo(() => (job ? audienceOf(job, data.report, mailCfg) : []), [job, data.report, mailCfg.supervisors]); // eslint-disable-line react-hooks/exhaustive-deps
  const [preview, setPreview] = useState("");
  useEffect(() => { if (job && !people.some((p: any) => p.email === preview)) setPreview(people.find((p: any) => !job.exclude.includes(p.email))?.email || people[0]?.email || ""); }, [people, preview, job]);
  const who = people.find((p: any) => p.email === preview);
  const rendered = useMemo(() => (job && who ? renderMail(job, who, data.report, { link: data.link, supervisorAt }) : null), [job, who, data, supervisorAt]);

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <MonoLabel>Project</MonoLabel>
          <h1 className="mt-1 text-[28px] font-semibold tracking-tight">Progress mails</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Sent from {data.sender ? <span className="font-mono text-foreground">{data.sender}</span> : "the Drive account"} at the time you set, in {TZ_NAME}. Numbers are worked out when the mail goes.
          </p>
        </div>
      </div>

      <SendStatus data={data} />
      <Supervisors data={data} reload={reload} />
      <Scope data={data} reload={reload} />

      <div className="grid gap-3 md:grid-cols-3">
        {jobs.map((j) => {
          const n = audienceOf(j, data.report, { ...mailCfg }).filter((r: any) => !j.exclude.includes(r.email)).length;
          const sent = j.lastSent && Date.parse(j.lastSent) >= Date.parse(j.at);
          const unsaved = !data.mail.jobs.some((x) => x.id === j.id);
          return (
            <button key={j.id} onClick={() => setSel(j.id)}
              className={cn("rounded-3xl border bg-card p-4 text-left shadow-soft transition-colors hover:border-primary/50", j.id === job?.id && "border-primary ring-2 ring-primary/20")}>
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium">{j.name}</span>
                <span className={cn("shrink-0 rounded-full px-2 py-0.5 font-mono text-[10px]", !j.enabled ? "bg-secondary text-muted-foreground" : sent ? "bg-success/15 text-success" : "bg-primary/15 text-primary")}>
                  {unsaved ? "not saved" : !j.enabled ? "off: won't send" : sent ? "sent" : "scheduled"}
                </span>
              </div>
              <p className="mt-1 text-[13px] text-muted-foreground">{AUDIENCES[j.audience]} · {n} {n === 1 ? "person" : "people"}</p>
              <p className="mt-2 flex items-center gap-1.5 font-mono text-xs"><CalendarClock className="size-3.5 text-muted-foreground" />
                {sent && j.repeat === "none" ? `sent ${fmtWhen(j.lastSent)}` : `${fmtWhen(j.at)}${j.repeat !== "none" ? ` · ${REPEAT[j.repeat].toLowerCase()}` : ""}`}</p>
            </button>
          );
        })}
        <button onClick={() => addJob()}
          className="grid min-h-28 place-items-center rounded-3xl border border-dashed p-4 text-sm text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground">
          <span className="flex items-center gap-2"><Plus className="size-4" /> New scheduled mail</span>
        </button>
      </div>

      {job && <section className="rounded-3xl border bg-card p-5 shadow-soft sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <MonoLabel className="text-[10px]">Edit mail</MonoLabel>
            <Input value={job.name} onChange={(e) => patch({ name: e.target.value })} className="mt-1 h-9 max-w-sm border-transparent px-0 text-lg font-semibold shadow-none focus-visible:border-input focus-visible:px-3" />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="mr-2 flex items-center gap-2 text-sm"><Switch checked={job.enabled} onCheckedChange={allowSend} /> Send at its time</label>
            <Button variant="ghost" size="sm" onClick={() => addJob(job)} title="Make a copy of this mail"><Copy /> Copy</Button>
            <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" disabled={busy} onClick={removeJob}><Trash2 /> Delete</Button>
          </div>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_1fr]">
          <Field label={`When (${TZ_NAME})`}>
            <Input type="datetime-local" value={job.at ? toLocalInput(job.at) : ""} onChange={(e) => e.target.value && patch({ at: fromLocalInput(e.target.value) })} />
          </Field>
          <Field label="Repeat">
            <Select value={job.repeat} onValueChange={(v) => patch({ repeat: v as MailJob["repeat"] })}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{Object.entries(REPEAT).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Goes to">
            <Select value={job.audience} onValueChange={(v) => patch({ audience: v as MailJob["audience"] })}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{Object.entries(AUDIENCES).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
        </div>
        {job.at && Date.parse(job.at) < Date.now() && !(job.lastSent && Date.parse(job.lastSent) >= Date.parse(job.at)) && job.enabled && (
          <p className="mt-2 flex items-center gap-1.5 text-[13px] text-warning"><AlertTriangle className="size-4" /> This time has passed: the mail goes within a minute of saving.</p>
        )}

        <div className="mt-5 grid gap-6 lg:grid-cols-2">
          <div className="grid content-start gap-3">
            <Field label="Subject"><Input value={job.subject} onChange={(e) => patch({ subject: e.target.value })} /></Field>
            <Field label="Mail text">
              <BodyEditor value={job.body} onChange={(body) => patch({ body })} />
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button variant="ink" disabled={!dirty || busy} onClick={save}>Save changes</Button>
              <Button variant="ghost" disabled={!dirty || busy} onClick={() => setJobs(data.mail.jobs)}><RotateCcw /> Undo changes</Button>
              <div className="flex-1" />
              <Button variant="outline" disabled={busy || !who || !data.status.ok} onClick={() => send(true)} title={`Sends ${who?.email || "this person"}'s mail to you`}><Mail /> Test to me</Button>
              <Button variant="outline" disabled={busy || !people.length || !data.status.ok} onClick={() => send(false)}><Send /> Send now</Button>
            </div>
          </div>

          <div className="grid content-start gap-3">
            <Field label={`Recipients · ${people.filter((p: any) => !job.exclude.includes(p.email)).length} of ${people.length}`}>
              <div className="max-h-44 overflow-y-auto rounded-2xl border">
                {people.map((p: any) => {
                  const on = !job.exclude.includes(p.email);
                  return (
                    <div key={p.email} className={cn("flex items-center gap-3 border-b px-3 py-2 last:border-0", p.email === preview && "bg-secondary/70")}>
                      <Switch checked={on} onCheckedChange={(v) => patch({ exclude: v ? job.exclude.filter((e) => e !== p.email) : [...job.exclude, p.email] })} aria-label={`Send to ${p.email}`} />
                      <button className="min-w-0 flex-1 text-left" onClick={() => setPreview(p.email)}>
                        <span className={cn("block truncate text-sm", !on && "text-muted-foreground line-through")}>{p.name || p.email}</span>
                        {p.name && <span className="block truncate font-mono text-[11px] text-muted-foreground">{p.email}</span>}
                      </button>
                      <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setPreview(p.email)}>Preview</Button>
                    </div>
                  );
                })}
                {!people.length && (
                  <p className="px-3 py-4 text-sm text-muted-foreground">
                    {job.audience === "supervisors" ? "Add your supervisor's email above." : job.audience === "admins" ? "No admins found." : "Nobody has work assigned yet."}
                  </p>
                )}
              </div>
            </Field>
            {rendered && who && (
              <div className="overflow-hidden rounded-2xl border bg-white text-[#1c1b19]">
                <div className="border-b bg-secondary/50 px-4 py-2.5 text-[13px] text-foreground">
                  <p className="truncate"><span className="text-muted-foreground">To </span>{who.name ? `${who.name} <${who.email}>` : who.email}</p>
                  <p className="truncate font-medium">{rendered.subject}</p>
                </div>
                <MailPreview html={rendered.html} />
              </div>
            )}
          </div>
        </div>
      </section>}

      <Log data={data} jobs={jobs} />
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="grid gap-1.5"><MonoLabel className="text-[10px]">{label}</MonoLabel>{children}</label>;
}

/** The mail text, with buttons that put a placeholder where the cursor is. */
function BodyEditor({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const insert = (ph: string) => {
    const el = ref.current;
    const at = el ? el.selectionStart : value.length;
    const end = el ? el.selectionEnd : value.length;
    const block = /progress/.test(ph);
    const text = block ? `\n\n${ph}\n\n` : ph;
    onChange((value.slice(0, at) + text + value.slice(end)).replace(/\n{3,}/g, "\n\n"));
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at + text.length, at + text.length); });
  };
  return (
    <div className="grid gap-2">
      <Textarea ref={ref} value={value} onChange={(e) => onChange(e.target.value)} rows={16} className="min-h-72 font-mono text-[13px] leading-relaxed" />
      <div className="flex flex-wrap gap-1.5">
        {(PLACEHOLDERS as [string, string][]).map(([ph, hint]) => (
          <button key={ph} type="button" onClick={() => insert(ph)} title={hint}
            className="rounded-full border bg-secondary/60 px-2.5 py-1 font-mono text-[11px] hover:border-primary/50 hover:bg-primary/10">{ph}</button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">Blank lines start a new paragraph. The progress blocks become tables in the mail.</p>
    </div>
  );
}

/** The mail as the recipient sees it, kept apart from the app's styles. */
function MailPreview({ html }: { html: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [h, setH] = useState(300);
  return (
    <iframe ref={ref} title="Mail preview" sandbox="allow-same-origin" className="block w-full bg-white" style={{ height: h }}
      srcDoc={`<!doctype html><html><head><meta charset="utf-8"><style>body{margin:16px}</style></head><body>${html}</body></html>`}
      onLoad={() => { const d = ref.current?.contentDocument; if (d) setH(Math.min(900, d.documentElement.scrollHeight + 4)); }} />
  );
}

function SendStatus({ data }: { data: View }) {
  if (data.status.ok) {
    return data.status.reason ? <p className="rounded-2xl bg-secondary/60 px-4 py-3 text-sm text-muted-foreground">{data.status.reason}</p> : null;
  }
  const gmail = data.status.reason === "needs_gmail";
  return (
    <section className="rounded-3xl border border-warning/40 bg-warning/5 p-5 sm:p-6">
      <p className="flex items-center gap-2 font-medium"><AlertTriangle className="size-5 text-warning" /> Mails cannot be sent yet</p>
      {gmail ? (
        <ol className="mt-3 grid list-decimal gap-1.5 pl-5 text-sm leading-relaxed text-muted-foreground">
          <li>In Google Cloud Console, open this app's project → <b>APIs &amp; Services</b> → <b>Library</b> → <b>Gmail API</b> → <b>Enable</b>.</li>
          <li>Here, <b>Settings</b> → <b>Reconnect Drive</b>. On Google's page tick <b>Send email on your behalf</b> as well as Drive.</li>
          <li>Paste the new key into Cloudflare as <code className="font-mono">DRIVE_REFRESH_TOKEN</code>, as before, and deploy.</li>
        </ol>
      ) : <p className="mt-2 text-sm text-muted-foreground">{data.status.reason}</p>}
      <p className="mt-3 text-sm text-muted-foreground">Until then you can still edit the mails and see every preview. A mail that comes due while sending is off is logged as failed and not retried.</p>
    </section>
  );
}

const TASK_LABEL = { transcript: "Transcription", diarization: "Diarization", both: "Both tasks" } as const;

/** What the mails count: one task (or both) in the chosen sets. Saved at once; previews follow. */
function Scope({ data, reload }: { data: View; reload: () => Promise<void> }) {
  const scope: MailScope = data.report.scope;
  const sets: { id: string; name: string; only: string | null }[] = data.report.allSets || [];
  const [busy, setBusy] = useState(false);
  const save = async (next: MailScope) => {
    if (!next.sets.length) { toast.error("Keep at least one set"); return; }
    setBusy(true);
    try { await api!.saveMail({ scope: next }); await reload(); } catch (e) { toast.error((e as Error).message); }
    finally { setBusy(false); }
  };
  const fits = (s: { only: string | null }) => scope.task === "both" || !s.only || s.only === scope.task;
  return (
    <section className="rounded-3xl border bg-card p-5 shadow-soft sm:p-6">
      <p className="font-medium">What the mails cover</p>
      <p className="mt-1 text-sm text-muted-foreground">
        Only this work is counted in every mail, and only people with work in it get the annotator mail.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Select value={scope.task} disabled={busy} onValueChange={(v) => save({ ...scope, task: v as MailScope["task"] })}>
          <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
          <SelectContent>{Object.entries(TASK_LABEL).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
        </Select>
        <span className="text-sm text-muted-foreground">in</span>
        {sets.map((s) => {
          const on = scope.sets.includes(s.id);
          return (
            <button key={s.id} disabled={busy || !fits(s)} title={fits(s) ? "" : `${s.name} has no ${TASK_LABEL[scope.task as "transcript"].toLowerCase()} work`}
              onClick={() => save({ ...scope, sets: on ? scope.sets.filter((x) => x !== s.id) : [...scope.sets, s.id] })}
              className={cn("rounded-full border px-3 py-1 font-mono text-xs transition-colors disabled:opacity-40",
                on ? "border-primary bg-primary/10 text-foreground" : "bg-secondary/60 text-muted-foreground hover:border-primary/50")}>
              {on && <CheckCircle2 className="mr-1 inline size-3 text-primary" />}{s.name}
            </button>
          );
        })}
      </div>
    </section>
  );
}

function Supervisors({ data, reload }: { data: View; reload: () => Promise<void> }) {
  const [email, setEmail] = useState("");
  const list = data.mail.supervisors;
  const save = async (next: string[]) => {
    try { await api!.saveMail({ supervisors: next }); await reload(); return true; } catch (e) { toast.error((e as Error).message); return false; }
  };
  const add = async () => {
    const e = email.trim().toLowerCase();
    if (!EMAIL_RE.test(e)) { toast.error("Enter an email address"); return; }
    if (await save([...list, e])) { setEmail(""); toast.success("Supervisor added"); }
  };
  return (
    <section className="rounded-3xl border bg-card p-5 shadow-soft sm:p-6">
      <p className="font-medium">Supervisors</p>
      <p className="mt-1 text-sm text-muted-foreground">They get the summary mail. They don't need an account in the app.</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {list.map((e) => (
          <span key={e} className="flex items-center gap-1 rounded-full border bg-secondary/60 py-1 pr-1 pl-3 font-mono text-xs">
            {e}
            <button className="grid size-5 place-items-center rounded-full hover:bg-destructive/15 hover:text-destructive" aria-label={`Remove ${e}`}
              onClick={async () => { if (await confirm("Remove this supervisor?", `${e} will no longer get the summary mail.`, "Remove")) save(list.filter((x) => x !== e)); }}>
              <X className="size-3" />
            </button>
          </span>
        ))}
        {!list.length && <span className="text-sm text-warning">No supervisor yet: the summary mail has nobody to go to.</span>}
      </div>
      <form className="mt-3 flex max-w-md gap-2" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <Input type="email" placeholder="supervisor@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
        <Button type="submit" variant="outline"><Plus /> Add</Button>
      </form>
    </section>
  );
}

function Log({ data, jobs }: { data: View; jobs: MailJob[] }) {
  const name = (id: string) => jobs.find((j) => j.id === id)?.name || id;
  const log = data.mail.log.slice(0, 30);
  return (
    <section className="rounded-3xl border bg-card p-5 shadow-soft sm:p-6">
      <MonoLabel className="text-[10px]">Activity</MonoLabel>
      <h2 className="mt-1 text-lg font-semibold tracking-tight">Sent mails</h2>
      <div className="mt-3 grid">
        {log.map((l, i) => (
          <div key={i} className="flex items-start gap-3 border-b py-2.5 text-sm last:border-0">
            {l.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" /> : <XCircle className="mt-0.5 size-4 shrink-0 text-destructive" />}
            <div className="min-w-0 flex-1">
              <p className="truncate">{l.to || name(l.job)} <span className="text-muted-foreground">· {name(l.job)}{l.test ? " · test" : ""}</span></p>
              {l.error ? <p className="text-[13px] text-destructive">{l.error}</p> : <p className="truncate text-[13px] text-muted-foreground">{l.subject}</p>}
            </div>
            <span className="shrink-0 font-mono text-[11px] text-muted-foreground" title={fmtWhen(l.at)}>{fmtAgo(l.at)}</span>
          </div>
        ))}
        {!log.length && <p className="py-2 text-sm text-muted-foreground">Nothing sent yet.</p>}
      </div>
    </section>
  );
}
