import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, CircleHelp, Tags, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Logo, MonoLabel } from "@/components/bits";
import { SaveState } from "@/components/SaveState";
import { useSession } from "@/state/session";
import { setDone, setLine, useDocTags } from "@/state/doctags";
import { confirm } from "@/state/dialogs";
import { addTag, countTags, KINDS } from "@/lib/doctags.js";
import type { TagSpan } from "@/lib/api";
import { cn } from "@/lib/utils";

// one colour for each kind, in words, buttons and the guide
const TONE: Record<string, { bg: string; dot: string }> = {
  medicine: { bg: "bg-blue-500/20", dot: "bg-blue-500" },
  dose: { bg: "bg-violet-500/20", dot: "bg-violet-500" },
  negation: { bg: "bg-red-500/20", dot: "bg-red-500" },
  symptom: { bg: "bg-amber-500/30", dot: "bg-amber-500" },
  disease: { bg: "bg-emerald-500/20", dot: "bg-emerald-500" },
  test: { bg: "bg-cyan-500/25", dot: "bg-cyan-500" },
};
const LABEL = Object.fromEntries(KINDS.map((x) => [x.k, x.label]));
const NONE: TagSpan[] = [];
type Sel = { line: number; a: number; b: number };

function Line({ who, words, spans, sel, onDown, onOver }: {
  who: string; words: string[]; spans: TagSpan[]; sel: Sel | null; onDown: (i: number, mouse: boolean) => void; onOver: (i: number) => void;
}) {
  return (
    <div className="grid gap-x-4 border-t py-2.5 first:border-t-0 sm:grid-cols-[5rem_1fr]">
      <span className="pt-1.5 text-[13px] text-muted-foreground">{who}</span>
      <p className="text-lg leading-[2.1] select-none" lang="bn">
        {words.map((w, i) => {
          const on = spans.filter((s) => s.a <= i && i <= s.b);
          const top = [...on].sort((x, y) => x.b - x.a - (y.b - y.a))[0]; // the shortest tag gives the colour
          const under = on.find((s) => s !== top);
          const ends = spans.filter((s) => s.b === i);
          const picked = !!sel && sel.a <= i && i <= sel.b;
          return (
            <span key={i}>
              <span data-w={i} onPointerDown={(e) => { if (e.pointerType === "mouse" && e.button === 0) { e.preventDefault(); onDown(i, true); } }}
                onPointerEnter={(e) => { if (e.pointerType === "mouse" && e.buttons === 1) onOver(i); }}
                onClick={(e) => { if ((e.nativeEvent as PointerEvent).pointerType !== "mouse") onDown(i, false); }}
                className={cn("relative cursor-pointer rounded px-1 py-1 transition-colors", top ? TONE[top.k].bg : "hover:bg-accent", picked && "bg-ink text-ink-foreground hover:bg-ink")}>
                {w}
                {under && !picked && <span className={cn("absolute inset-x-0 bottom-0 h-0.5", TONE[under.k].dot)} />}
              </span>
              {ends.map((s) => <span key={s.k} className="mx-0.5 align-super font-sans text-[10px] font-medium text-muted-foreground">{LABEL[s.k]}</span>)}{" "}
            </span>
          );
        })}
      </p>
    </div>
  );
}

/** Tag one plain transcript at a time: choose words, then a kind. */
export function DocTagsScreen() {
  const { work, save } = useDocTags();
  const files = work?.files || [];
  const [at, setAt] = useState(() => Math.max(0, files.findIndex((f) => !work?.done[f.id])));
  const [sel, setSel] = useState<Sel | null>(null);
  const anchor = useRef(0);
  const [help, setHelp] = useState(() => !work?.preview && !Object.keys(work?.marks || {}).length);
  const file = files[at];

  const open = (i: number) => { setAt(i); setSel(null); window.scrollTo({ top: 0 }); };
  const spansOf = (line: number) => work?.marks[`${file.id}/${line}`] || NONE;
  const covering = sel ? spansOf(sel.line).filter((s) => s.a <= sel.b && s.b >= sel.a) : NONE;

  const down = (line: number, i: number, mouse: boolean) => {
    if (work?.preview) return;
    // a tap (or a click) on a second word of the same line stretches the choice to it; on the same word, clears it
    if (sel && sel.line === line && sel.a === sel.b) {
      if (sel.a === i) return setSel(null);
      return setSel({ line, a: Math.min(sel.a, i), b: Math.max(sel.a, i) });
    }
    if (mouse) anchor.current = i;
    setSel({ line, a: i, b: i });
  };
  const over = (line: number, i: number) => { if (sel?.line === line) setSel({ line, a: Math.min(anchor.current, i), b: Math.max(anchor.current, i) }); };
  const tag = (k: string) => { if (sel) { setLine(file.id, sel.line, addTag(spansOf(sel.line), k, sel.a, sel.b)); setSel(null); } };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (help || e.ctrlKey || e.metaKey || e.altKey || !sel) return;
      if (e.key === "Escape") return setSel(null);
      const x = KINDS[+e.key - 1];
      if (x && !e.repeat) { e.preventDefault(); tag(x.k); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  if (!work || !file) return null;
  const doneN = files.filter((f) => work.done[f.id]).length;
  const isDone = !!work.done[file.id];
  const finish = async () => {
    if (isDone) return setDone(file.id, false);
    if (!(await confirm(`Finished ${file.id}?`, `${countTags(work.marks, file.id)} tags. Every medicine, dose, negation, symptom, disease and test in this file should be tagged. You can still change it afterwards.`, "Mark as done", "Keep tagging"))) return;
    setDone(file.id, true);
    const next = files.findIndex((f) => f.id !== file.id && !work.done[f.id]);
    if (next >= 0) open(next);
  };

  return (
    <div className="flex min-h-full flex-col">
      <header className="sticky top-0 z-20 border-b bg-background/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-4xl items-center gap-3 px-4 sm:px-6">
          <Button variant="ghost" size="icon" onClick={() => useSession.setState((s) => ({ screen: s.returnTo }))} aria-label="Back"><ArrowLeft /></Button>
          <Logo className="hidden sm:block" />
          <div className="leading-tight">
            <p className="font-semibold tracking-tight">Tagging</p>
            <MonoLabel className="text-[10px]">{work.preview ? `Viewing · doctor ${work.seat}` : `${doneN} of ${files.length} files done`}</MonoLabel>
          </div>
          <div className="flex-1" />
          {!work.preview && <SaveState save={save} />}
          <Button variant="ghost" size="sm" className="rounded-full" onClick={() => setHelp(true)} aria-label="What to tag"><CircleHelp /> <span className="hidden sm:inline">What to tag</span></Button>
        </div>
        <nav className="no-scrollbar mx-auto flex max-w-4xl gap-1.5 overflow-x-auto px-4 pb-3 sm:px-6" aria-label="Files">
          {files.map((f, i) => (
            <button key={f.id} aria-current={i === at} onClick={() => open(i)}
              className={cn("flex h-9 shrink-0 items-center gap-1.5 rounded-full border bg-card px-3.5 text-[13px] outline-none focus-visible:ring-4 focus-visible:ring-ring/40", i === at && "border-ink bg-ink text-ink-foreground")}>
              {work.done[f.id] && <Check className="size-3.5" aria-label="Done" />}{f.id}
              <span className="font-mono text-[11px] opacity-60">{countTags(work.marks, f.id)}</span>
            </button>
          ))}
        </nav>
      </header>

      <main className="mx-auto w-full max-w-4xl flex-1 px-4 pt-5 pb-48 sm:px-6">
        <section className="rounded-3xl border bg-card px-4 py-2 shadow-soft sm:px-6">
          {file.lines.map((l, n) => l.words.length > 0 && (
            <Line key={`${file.id}/${n}`} who={l.who} words={l.words} spans={spansOf(n)} sel={sel?.line === n ? sel : null} onDown={(i, m) => down(n, i, m)} onOver={(i) => over(n, i)} />
          ))}
        </section>
        {!work.preview && (
          <Button variant={isDone ? "outline" : "ink"} className="mt-5 h-12 w-full rounded-2xl" onClick={finish}>
            {isDone ? "Done. Open it again" : <><Check /> Mark {file.id} as done</>}
          </Button>
        )}
      </main>

      {!work.preview && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t bg-background/95 backdrop-blur-md">
          <div className="mx-auto max-w-4xl px-4 py-3 sm:px-6">
            <div className="flex min-h-7 flex-wrap items-center gap-1.5 text-sm">
              {!sel ? <span className="text-muted-foreground">Tap the first word, then the last word. Or drag with the mouse.</span> : (
                <>
                  <span className="max-w-60 truncate font-medium" lang="bn">{file.lines[sel.line].words.slice(sel.a, sel.b + 1).join(" ")}</span>
                  {covering.map((s) => (
                    <button key={`${s.k}${s.a}`} onClick={() => { setLine(file.id, sel.line, spansOf(sel.line).filter((x) => x !== s)); setSel(null); }}
                      className="inline-flex h-7 items-center gap-1 rounded-full border bg-card px-2.5 text-xs outline-none hover:border-destructive hover:text-destructive focus-visible:ring-4 focus-visible:ring-ring/40">
                      <X className="size-3" /> Remove {LABEL[s.k].toLowerCase()}
                    </button>
                  ))}
                  <Button variant="ghost" size="sm" className="ml-auto h-7" onClick={() => setSel(null)}>Clear</Button>
                </>
              )}
            </div>
            <div className="mt-2 grid grid-cols-3 gap-1.5 sm:grid-cols-6" role="group" aria-label="Tag the chosen words">
              {KINDS.map((x, i) => (
                <button key={x.k} disabled={!sel} onClick={() => tag(x.k)}
                  className="flex h-11 items-center justify-center gap-2 rounded-xl border bg-card text-sm font-medium outline-none transition enabled:hover:border-ink/40 disabled:opacity-50 focus-visible:ring-4 focus-visible:ring-ring/40">
                  <span className={cn("size-2.5 rounded-full", TONE[x.k].dot)} />{x.label}<span className="hidden font-mono text-[10px] text-muted-foreground sm:inline">{i + 1}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <Dialog open={help} onOpenChange={setHelp}>
        <DialogContent className="max-h-[90vh] overflow-y-auto rounded-3xl sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>What to tag</DialogTitle>
            <DialogDescription>Read the conversation. Tap the first and last word of a phrase, then choose what it is.</DialogDescription>
          </DialogHeader>
          <div className="overflow-hidden rounded-2xl border">
            {KINDS.map((x, i) => (
              <div key={x.k} className={cn("px-4 py-2.5 text-sm", i && "border-t")}>
                <p><span className={cn("mr-2 inline-block size-2.5 rounded-full", TONE[x.k].dot)} /><b className="font-medium">{x.label}.</b> {x.rule}.</p>
                <p className="mt-1 text-base" lang="bn">{x.ex[0]}<mark className={cn("rounded px-1 text-foreground", TONE[x.k].bg)}>{x.ex[1]}</mark>{x.ex[2]}</p>
              </div>
            ))}
          </div>
          <ul className="grid list-disc gap-1 pl-5 text-sm">
            <li>Tag every one, each time it is said, whoever says it.</li>
            <li>Tags can overlap: in <span lang="bn">জ্বর নাই</span>, tag both words as negation, then <span lang="bn">জ্বর</span> as symptom.</li>
            <li>To remove a tag, tap one of its words and choose Remove.</li>
            <li>Work alone. Don’t discuss the files until everyone has finished.</li>
          </ul>
          <Button variant="ink" className="h-11" onClick={() => setHelp(false)}>{Object.keys(work.marks).length || work.preview ? "Close" : "Start"}</Button>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** On the doctor's home page, beside harm marking. */
export function DocTagsCard() {
  const work = useDocTags((s) => s.work);
  if (!work || work.preview) return null;
  const done = work.files.filter((f) => work.done[f.id]).length, all = work.files.length;
  return (
    <button onClick={() => useSession.setState({ screen: "doctags" })}
      className="mt-4 flex w-full items-center gap-4 rounded-3xl border bg-card p-5 text-left shadow-soft outline-none transition hover:bg-accent/60 focus-visible:ring-4 focus-visible:ring-ring/40">
      <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-ink text-ink-foreground"><Tags className="size-5" /></span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold tracking-tight">Tagging</span>
        <span className="block text-sm text-muted-foreground">{done === all ? `All ${all} files done` : done || Object.keys(work.marks).length ? `${done} of ${all} files done` : `Tag medicines, doses and symptoms in ${all} conversations`}</span>
      </span>
      <ArrowRight className="size-4 text-muted-foreground" />
    </button>
  );
}
