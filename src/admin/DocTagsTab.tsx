import { useEffect, useState } from "react";
import { Check, Eye, FolderOpen, Tags } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MonoLabel } from "@/components/bits";
import { api } from "@/state/session";
import { previewDocTags } from "@/state/doctags";
import { confirm } from "@/state/dialogs";
import { fmtAgo } from "@/lib/util.js";
import { cn } from "@/lib/utils";
import type { DocTagsStatus, Overview } from "@/lib/api";
import { SeatSelect } from "./SeatSelect";

const n = (x: number) => `${x} tag${x === 1 ? "" : "s"}`;

/** Admin: the few files all three doctors tag from scratch, who they are, and how far each is in each file. */
export function DocTagsTab({ ov }: { ov: Overview }) {
  const [st, setSt] = useState<DocTagsStatus | null | undefined>(undefined);
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const load = () => api!.doctagsStatus().then(setSt, (e: Error) => { toast.error(e.message); setSt((x) => x ?? null); });
  useEffect(() => { load(); }, [ov]);
  const change = async (req: { link?: string; remove?: boolean; seat?: string; email?: string }) => {
    setBusy(true);
    try { await api!.setDoctags(req); setLink(""); await load(); } catch (e) { toast.error((e as Error).message); }
    setBusy(false);
  };

  if (st === undefined) return <p className="text-sm text-muted-foreground">Loading…</p>;
  return (
    <div className="grid gap-5">
      <div>
        <MonoLabel>Doctors · tagging from scratch</MonoLabel>
        <h1 className="mt-1 text-[28px] font-semibold tracking-tight">Doctor tags</h1>
        <p className="mt-1 max-w-xl text-sm text-muted-foreground">All three doctors tag the same files from the plain transcript. They see no suggested tags and not each other’s, so their answers can be compared.</p>
      </div>
      {!st ? (
        <form onSubmit={(e) => { e.preventDefault(); if (link.trim()) change({ link: link.trim() }); }} className="rounded-3xl border bg-card p-6 shadow-soft">
          <div className="grid size-11 place-items-center rounded-2xl bg-secondary"><Tags className="size-5" /></div>
          <h2 className="mt-4 text-lg font-semibold tracking-tight">Link the files to tag</h2>
          <p className="mt-1 text-sm text-muted-foreground">Paste the link of the doctor_tags folder in Drive. The doctors chosen in Harm are filled in for you.</p>
          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            <Input value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://drive.google.com/drive/folders/…" aria-label="Drive folder link" className="h-10 rounded-full px-4" />
            <Button type="submit" className="h-10 px-5" disabled={busy || !link.trim()}>{busy ? "Checking…" : "Link folder"}</Button>
          </div>
        </form>
      ) : (
        <>
          <div className="overflow-hidden rounded-3xl border bg-card shadow-soft">
            {st.seats.map((s, i) => (
              <div key={s.seat} className={cn("px-5 py-4", i && "border-t")}>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
                  <span className="w-20 font-semibold tracking-tight">Doctor {s.seat}</span>
                  <SeatSelect ov={ov} seat={s.seat} email={s.email} disabled={busy} onChange={(email) => change({ seat: s.seat, email })} />
                  <p className="flex-1 font-mono text-[11px] text-muted-foreground">{s.files.filter((f) => f.done).length}/{s.files.length} files done{s.updated ? ` · ${fmtAgo(s.updated)}` : ""}</p>
                  <Button variant="ghost" size="sm" onClick={() => previewDocTags(s.seat).catch((e: Error) => toast.error(e.message))}><Eye /> View</Button>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
                  {s.files.map((f) => (
                    <div key={f.id} className={cn("rounded-xl border px-3 py-2", f.done && "border-ink bg-ink text-ink-foreground", !f.done && !f.tags && "bg-secondary/50")}>
                      <p className="flex items-center justify-between text-sm font-medium">{f.id}{f.done && <Check className="size-3.5" />}</p>
                      <p className={cn("text-xs text-muted-foreground", f.done && "text-ink-foreground/70")}>{f.done ? `Done, ${n(f.tags)}` : f.tags ? `${n(f.tags)} so far` : "Not started"}</p>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <FolderOpen className="size-4" /> {st.files.length} files, from {st.name}
            <Button variant="ghost" size="sm" disabled={busy} onClick={async () => {
              if (await confirm("Unlink this folder?", "The doctors stop seeing the files. Their tags stay in Drive and come back if you link the folder and choose them again.", "Unlink")) change({ remove: true });
            }}>Unlink</Button>
          </p>
        </>
      )}
    </div>
  );
}
