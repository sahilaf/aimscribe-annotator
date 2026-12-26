import { useEffect, useState } from "react";
import { Eye, FolderOpen, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { MonoLabel } from "@/components/bits";
import { api } from "@/state/session";
import { previewHarm } from "@/state/harm";
import { confirm, prompt } from "@/state/dialogs";
import { fmtAgo } from "@/lib/util.js";
import type { HarmStatus, Overview } from "@/lib/api";

/** Admin: link the drawn errors, choose the three doctors, follow their progress. Grades stay hidden until they finish. */
export function HarmTab({ ov }: { ov: Overview }) {
  const [st, setSt] = useState<HarmStatus | null | undefined>(undefined);
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const load = () => api!.harmStatus().then(setSt, (e: Error) => { toast.error(e.message); setSt((x) => x ?? null); });
  useEffect(() => { load(); }, [ov]);

  const change = async (req: { link?: string; remove?: boolean; seat?: string; email?: string }) => {
    setBusy(true);
    try { await api!.setHarm(req); setLink(""); await load(); } catch (e) { toast.error((e as Error).message); }
    setBusy(false);
  };
  const choose = async (seat: string, v: string) => {
    if (v === "__none__") return change({ seat, email: "" });
    if (v !== "__new__") return change({ seat, email: v });
    const email = await prompt("Add a doctor", "Their Google email. They can sign in straight away.", "", { ok: "Add" });
    if (email) change({ seat, email });
  };

  if (st === undefined) return <p className="text-sm text-muted-foreground">Loading…</p>;
  return (
    <div className="grid gap-5">
      <div>
        <MonoLabel>Doctors · harm marking</MonoLabel>
        <h1 className="mt-1 text-[28px] font-semibold tracking-tight">Harm marking</h1>
        <p className="mt-1 max-w-xl text-sm text-muted-foreground">Doctors see what was said beside what the computer wrote, and grade how harmful the mistake could be. Two doctors grade each error, without seeing each other’s grades or which system made it.</p>
      </div>
      {!st ? (
        <form onSubmit={(e) => { e.preventDefault(); if (link.trim()) change({ link: link.trim() }); }} className="rounded-3xl border bg-card p-6 shadow-soft">
          <div className="grid size-11 place-items-center rounded-2xl bg-secondary"><ShieldAlert className="size-5" /></div>
          <h2 className="mt-4 text-lg font-semibold tracking-tight">Link the errors</h2>
          <p className="mt-1 text-sm text-muted-foreground">Paste the link of the Drive folder that holds harm_items.json.</p>
          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            <Input value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://drive.google.com/drive/folders/…" aria-label="Drive folder link" className="h-10 rounded-full px-4" />
            <Button type="submit" className="h-10 px-5" disabled={busy || !link.trim()}>{busy ? "Checking…" : "Link folder"}</Button>
          </div>
        </form>
      ) : (
        <>
          <div className="overflow-hidden rounded-3xl border bg-card shadow-soft">
            {st.seats.map((s, i) => (
              <div key={s.seat} className={`flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4 ${i ? "border-t" : ""}`}>
                <span className="w-20 font-semibold tracking-tight">Doctor {s.seat}</span>
                <Select value={s.email || "__none__"} onValueChange={(v) => choose(s.seat, v)} disabled={busy}>
                  <SelectTrigger className="h-10 w-full rounded-full sm:w-64" aria-label={`Doctor ${s.seat}`}><SelectValue /></SelectTrigger>
                  <SelectContent className="rounded-xl">
                    <SelectItem value="__none__">Choose a person</SelectItem>
                    {ov.users.filter((u) => u.status !== "blocked" && u.role !== "admin").map((u) => <SelectItem key={u.email} value={u.email}>{u.name}</SelectItem>)}
                    {s.email && !ov.users.some((u) => u.email === s.email && u.status !== "blocked" && u.role !== "admin") && <SelectItem value={s.email}>{s.email}</SelectItem>}
                    <SelectItem value="__new__">Add by email…</SelectItem>
                  </SelectContent>
                </Select>
                <div className="min-w-40 flex-1">
                  <div className="h-1.5 overflow-hidden rounded-full bg-secondary"><div className="h-full bg-primary" style={{ width: `${s.total ? (100 * s.graded) / s.total : 0}%` }} /></div>
                  <p className="mt-1.5 font-mono text-[11px] text-muted-foreground">{s.graded}/{s.total} graded{s.updated ? ` · ${fmtAgo(s.updated)}` : ""}</p>
                </div>
                <Button variant="ghost" size="sm" onClick={() => previewHarm(s.seat).catch((e: Error) => toast.error(e.message))}><Eye /> Preview</Button>
              </div>
            ))}
          </div>
          <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <FolderOpen className="size-4" /> {st.errors} errors, from {st.name}
            <Button variant="ghost" size="sm" disabled={busy} onClick={async () => {
              if (await confirm("Unlink this folder?", "The doctors stop seeing the errors. Their grades stay in Drive and come back if you link the folder and choose them again.", "Unlink")) change({ remove: true });
            }}>Unlink</Button>
          </p>
        </>
      )}
    </div>
  );
}
