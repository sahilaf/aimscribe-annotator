import { useMemo, useState } from "react";
import { ChevronRight, FolderOpen, Search, Tags } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { MonoLabel, StatusPad } from "@/components/bits";
import { api, useSession, selectSet } from "@/state/session";
import { openTagged } from "@/state/editor";
import { confirm } from "@/state/dialogs";
import { fmtAgo } from "@/lib/util.js";
import type { Overview } from "@/lib/api";
import type { Output } from "@/editor/types";

type F = "all" | "todo" | "in_progress" | "reviewed";
const LABEL: Record<F, string> = { all: "All", todo: "Not opened", in_progress: "In progress", reviewed: "Accepted" };
/** The tagger writes every file as in_progress; it has a saveid only once someone saved it here. */
const stateOf = (o: Output): F => (o.status === "reviewed" ? "reviewed" : o.saveid ? "in_progress" : "todo");

/** Admin: check the transcripts with suggested clinical tags, one recording at a time. */
export function TagsTab({ ov, refresh }: { ov: Overview; refresh: () => Promise<void> }) {
  const setId = useSession((s) => s.setId);
  const [filter, setFilter] = useState<F>("all");
  const [q, setQ] = useState("");
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const sets = ov.project.sets.filter((s) => s.only !== "diarization");
  // the chosen set, else the first one that has tagged files
  const set = sets.find((s) => s.id === setId && (ov.tags[s.id] || !Object.keys(ov.tags).length)) || sets.find((s) => ov.tags[s.id]) || sets[0];
  const [picked, setPicked] = useState("");
  const shown = sets.find((s) => s.id === picked) || set;
  const folder = shown && ov.tags[shown.id];

  const files = useMemo(() => (shown?.items || []).filter((it) => it.tagOutput), [shown]);
  const counts = useMemo(() => {
    const c: Record<F, number> = { all: files.length, todo: 0, in_progress: 0, reviewed: 0 };
    for (const it of files) c[stateOf(it.tagOutput!)]++;
    return c;
  }, [files]);

  if (!shown) return <p className="text-muted-foreground">No transcription sets yet. Add folders in Settings.</p>;

  const change = async (req: { link?: string; remove?: boolean }) => {
    setBusy(true);
    try {
      const { files: n } = await api!.tags({ setId: shown.id, ...req });
      if (req.link) toast.success(`${n} tagged file${n === 1 ? "" : "s"} found`);
      setLink("");
      await refresh();
    } catch (e) { toast.error((e as Error).message); }
    setBusy(false);
  };

  const items = files.filter((it) => (filter === "all" || stateOf(it.tagOutput!) === filter) && it.base.toLowerCase().includes(q.trim().toLowerCase()));

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <MonoLabel>Review · clinical tags</MonoLabel>
          <h1 className="mt-1 text-[28px] font-semibold tracking-tight">Tags</h1>
          <p className="mt-1 max-w-xl text-sm text-muted-foreground">Corrected transcripts with suggested tags. Your changes are saved to the tagged copy; the annotator’s file stays as it is.</p>
        </div>
        {sets.length > 1 && (
          <Select value={shown.id} onValueChange={(id) => { setPicked(id); selectSet(id); setFilter("all"); }}>
            <SelectTrigger className="h-10 min-w-48 rounded-full bg-card" aria-label="Set"><SelectValue /></SelectTrigger>
            <SelectContent className="rounded-xl">
              {sets.map((s) => <SelectItem key={s.id} value={s.id}>{s.name.split("/").pop()}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
      </div>

      {!folder ? (
        <form onSubmit={(e) => { e.preventDefault(); if (link.trim()) change({ link: link.trim() }); }} className="rounded-3xl border bg-card p-6 shadow-soft">
          <div className="grid size-11 place-items-center rounded-2xl bg-secondary"><Tags className="size-5" /></div>
          <h2 className="mt-4 text-lg font-semibold tracking-tight">Link the tagged files of {shown.name.split("/").pop()}</h2>
          <p className="mt-1 text-sm text-muted-foreground">Paste the link of the Drive folder that holds files like G01__word-tags.json.</p>
          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            <Input value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://drive.google.com/drive/folders/…" aria-label="Drive folder link" className="h-10 rounded-full px-4" />
            <Button type="submit" className="h-10 px-5" disabled={busy || !link.trim()}>{busy ? "Checking…" : "Link folder"}</Button>
          </div>
        </form>
      ) : (
        <>
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
            <ToggleGroup type="single" spacing={1.5} value={filter} onValueChange={(v) => v && setFilter(v as F)} className="no-scrollbar -mx-4 w-auto justify-start overflow-x-auto px-4 lg:mx-0 lg:px-0">
              {(Object.keys(LABEL) as F[]).map((k) => (
                <ToggleGroupItem key={k} value={k} className="h-9 shrink-0 rounded-full border bg-card px-3.5 text-[13px] data-[state=on]:border-ink data-[state=on]:bg-ink data-[state=on]:text-ink-foreground">
                  {LABEL[k]} <span className="font-mono text-[11px] opacity-60">{counts[k]}</span>
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <div className="relative lg:ml-auto lg:w-52">
              <Search className="absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a file" className="h-10 rounded-full pl-10" />
            </div>
          </div>

          <div className="overflow-hidden rounded-3xl border bg-card shadow-soft">
            {items.map((it, i) => {
              const o = it.tagOutput!, st = stateOf(o);
              return (
                <button key={it.key} onClick={() => openTagged(it)}
                  className={`group flex w-full items-center gap-4 px-4 py-3 text-left transition-colors hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-none sm:px-5 ${i ? "border-t" : ""}`}>
                  <StatusPad status={st} progress={o.total ? o.checked / o.total : 0} className="size-8 rounded-lg" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold tracking-tight">{it.base}</span>
                    <span className="block truncate font-mono text-[11px] text-muted-foreground">
                      {st === "todo" ? "suggested tags, not checked" : `${o.checked}/${o.total} segments checked · ${fmtAgo(o.updated)}`}
                    </span>
                  </span>
                  <span className="font-mono text-[11px] text-muted-foreground">{LABEL[st]}</span>
                  <ChevronRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                </button>
              );
            })}
            {!items.length && <p className="px-6 py-10 text-center text-sm text-muted-foreground">{files.length ? "No files with this filter." : "No tagged files in the linked folder any more."}</p>}
          </div>

          <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <FolderOpen className="size-4" /> Linked folder: {folder.name}
            <Button variant="ghost" size="sm" disabled={busy} onClick={async () => {
              if (await confirm("Unlink this folder?", "The files stay in Drive with everything saved in them. You can link this or another folder afterwards.", "Unlink")) change({ remove: true });
            }}>Unlink</Button>
          </p>
        </>
      )}
    </div>
  );
}
