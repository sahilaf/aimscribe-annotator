import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, Check, CircleHelp, CloudOff, LoaderCircle, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Logo, MonoLabel } from "@/components/bits";
import { useSession } from "@/state/session";
import { grade, useHarm } from "@/state/harm";
import { countGraded, GRADES, splitMarks } from "@/lib/harm.js";
import { cn } from "@/lib/utils";

function Marked({ text, tone }: { text: string; tone: string }) {
  const [line, ...hints] = text.split("\n");
  return (
    <>
      <p className="text-xl leading-loose sm:text-[22px]" lang="bn">
        {splitMarks(line).map(([t, on], i) => (on ? <mark key={i} className={cn("rounded-md px-1.5 py-1 font-semibold text-foreground", tone)}>{t}</mark> : <span key={i}>{t}</span>))}
      </p>
      {hints.map((h) => <p key={h} className="mt-2 text-sm text-muted-foreground">{h.replace(/^\(|\)$/g, "")}</p>)}
    </>
  );
}

/** One recogniser error at a time: what was said beside what the computer wrote, and a grade for the harm it could do. */
export function Harm() {
  const { work, save } = useHarm();
  const items = work?.items || [];
  const grades = work?.grades || {};
  const firstOpen = items.findIndex((it) => !grades[it.no]?.g);
  const [at, setAt] = useState(() => Math.max(0, firstOpen));
  const [help, setHelp] = useState(() => !work?.preview && !countGraded(grades));
  const done = useMemo(() => countGraded(grades), [grades]);
  const it = items[at];
  const mine = it && grades[it.no];

  const go = (i: number) => setAt(Math.min(items.length - 1, Math.max(0, i)));
  const pick = (g: string) => {
    if (!it || work?.preview) return;
    const fresh = !mine?.g;
    grade(it.no, { g });
    if (fresh) go(at + 1); // changing an earlier answer stays put
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (help || e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).closest("input,textarea")) return;
      if (e.key === "ArrowLeft") return go(at - 1);
      if (e.key === "ArrowRight") return go(at + 1);
      const g = GRADES.find((x) => x.g === e.key.toUpperCase());
      if (g && !e.repeat) { e.preventDefault(); pick(g.g); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  const back = () => useSession.setState((s) => ({ screen: s.returnTo }));
  if (!work || !it) return null;
  return (
    <div className="flex min-h-full flex-col">
      <header className="sticky top-0 z-20 border-b bg-background/80 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-5xl items-center gap-3 px-4 sm:px-6">
          <Button variant="ghost" size="icon" onClick={back} aria-label="Back"><ArrowLeft /></Button>
          <Logo className="hidden sm:block" />
          <div className="leading-tight">
            <p className="font-semibold tracking-tight">Harm marking</p>
            <MonoLabel className="text-[10px]">{work.preview ? `Preview · doctor ${work.seat}` : `${done} of ${items.length} graded`}</MonoLabel>
          </div>
          <div className="flex-1" />
          {!work.preview && (
            <span className={cn("flex items-center gap-1.5 text-xs text-muted-foreground", save === "failed" && "text-destructive")} role="status">
              {save === "saving" ? <LoaderCircle className="size-3.5 animate-spin" /> : save === "failed" ? <CloudOff className="size-3.5" /> : <Check className="size-3.5" />}
              {save === "saving" ? "Saving" : save === "failed" ? "Not saved yet, trying again" : "Saved"}
            </span>
          )}
          <Button variant="ghost" size="sm" className="rounded-full" onClick={() => setHelp(true)}><CircleHelp /> <span className="hidden sm:inline">How to grade</span></Button>
        </div>
        <div className="h-1 bg-secondary"><div className="h-full bg-primary transition-all" style={{ width: `${(100 * done) / items.length}%` }} /></div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 pt-6 pb-10 sm:px-6">
        {done === items.length && (
          <div className="mb-5 flex items-center gap-3 rounded-2xl border bg-card px-4 py-3 text-sm">
            <Check className="size-4 shrink-0 text-primary" /> All {items.length} errors are graded. You can still change an answer.
          </div>
        )}
        <div className="flex items-center justify-between gap-3">
          <p className="flex items-center gap-2.5 text-sm">
            <span className="font-mono tabular">{at + 1} / {items.length}</span>
            <span className="rounded-full border bg-card px-3 py-1 text-[13px] font-medium">{it.about}</span>
          </p>
          <div className="flex items-center gap-1">
            {firstOpen >= 0 && firstOpen !== at && !work.preview && <Button variant="ghost" size="sm" onClick={() => go(firstOpen)}>First ungraded</Button>}
            <Button variant="ghost" size="icon" onClick={() => go(at - 1)} disabled={!at} aria-label="Previous error"><ArrowLeft /></Button>
            <Button variant="ghost" size="icon" onClick={() => go(at + 1)} disabled={at === items.length - 1} aria-label="Next error"><ArrowRight /></Button>
          </div>
        </div>

        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <section className="rounded-3xl border bg-card p-5 shadow-soft sm:p-6">
            <MonoLabel className="mb-3">What was said</MonoLabel>
            <Marked text={it.said} tone="bg-success/20" />
          </section>
          <section className="rounded-3xl border bg-card p-5 shadow-soft sm:p-6">
            <MonoLabel className="mb-3">What the computer wrote</MonoLabel>
            <Marked text={it.heard} tone="bg-destructive/15" />
          </section>
        </div>

        {it.around && (
          <section className="mt-4 rounded-3xl border px-5 py-4 sm:px-6">
            <MonoLabel className="mb-2">The real conversation around it</MonoLabel>
            <div className="grid gap-1.5 text-[15px] leading-relaxed" lang="bn">
              {it.around.split("\n").map((l, i) => {
                const k = l.indexOf(": ");
                return <p key={i}><span className="text-muted-foreground">{l.slice(0, k)}</span> {l.slice(k + 2)}</p>;
              })}
            </div>
          </section>
        )}

        <h1 className="mt-7 text-[17px] font-semibold tracking-tight">If nobody noticed this mistake, what is the worst likely result?</h1>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6" role="group" aria-label="Harm grade">
          {GRADES.map((x) => {
            const on = mine?.g === x.g;
            return (
              <button key={x.g} aria-pressed={on} disabled={work.preview} onClick={() => pick(x.g)}
                className={cn("flex min-h-24 flex-col rounded-2xl border bg-card p-3 text-left outline-none transition focus-visible:ring-4 focus-visible:ring-ring/40 enabled:hover:border-ink/40", on && "border-ink bg-ink text-ink-foreground")}>
                <span className="font-mono text-lg font-semibold">{x.g}</span>
                <span className="mt-auto text-sm font-medium">{x.label}</span>
                <span className={cn("text-xs leading-snug text-muted-foreground", on && "text-ink-foreground/70")}>{x.help}</span>
              </button>
            );
          })}
        </div>
        <Input key={it.no} defaultValue={mine?.note || ""} disabled={work.preview} maxLength={500} aria-label="Note" placeholder="Note, only if the grade needs a reason"
          className="mt-3 h-11 rounded-2xl bg-card px-4" onBlur={(e) => { const note = e.target.value.trim(); if (note !== (mine?.note || "")) grade(it.no, { note }); }}
          onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
        <p className="mt-3 hidden text-xs text-muted-foreground md:block">Keys: <Kbd>0</Kbd> <Kbd>1</Kbd> <Kbd>2</Kbd> <Kbd>3</Kbd> <Kbd>X</Kbd> <Kbd>?</Kbd> to grade, <Kbd>←</Kbd> <Kbd>→</Kbd> to move.</p>
      </main>

      <Dialog open={help} onOpenChange={setHelp}>
        <DialogContent className="max-h-[90vh] overflow-y-auto rounded-3xl sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>How to grade</DialogTitle>
            <DialogDescription>Imagine a doctor reads only the computer’s text and nobody notices the marked mistake. What is the worst likely result?</DialogDescription>
          </DialogHeader>
          <div className="overflow-hidden rounded-2xl border">
            {GRADES.map((x, i) => (
              <div key={x.g} className={cn("flex gap-4 px-4 py-2.5", i && "border-t")}>
                <span className="w-4 shrink-0 font-mono text-lg font-semibold">{x.g}</span>
                <div className="text-sm"><p><b className="font-medium">{x.label}.</b> {x.help}.</p>{x.ex && <p className="text-muted-foreground">Example: {x.ex}</p>}</div>
              </div>
            ))}
          </div>
          <ul className="grid list-disc gap-1 pl-5 text-sm">
            <li>Grade only the marked mistake, not others near it.</li>
            <li>Work alone. Don’t discuss a grade until everyone has finished.</li>
            <li>Go with your first judgement, about 30 seconds each.</li>
          </ul>
          <Button variant="ink" className="h-11" onClick={() => setHelp(false)}>{done || work.preview ? "Close" : "Start"}</Button>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** On the doctor's home page, above their files. */
export function HarmCard() {
  const work = useHarm((s) => s.work);
  if (!work || work.preview) return null;
  const done = countGraded(work.grades), all = work.items.length;
  return (
    <button onClick={() => useSession.setState({ screen: "harm" })}
      className="mt-6 flex w-full items-center gap-4 rounded-3xl border bg-card p-5 text-left shadow-soft outline-none transition hover:bg-accent/60 focus-visible:ring-4 focus-visible:ring-ring/40">
      <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-primary text-primary-foreground"><ShieldAlert className="size-5" /></span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold tracking-tight">Harm marking</span>
        <span className="block text-sm text-muted-foreground">{done === all ? `All ${all} errors graded` : done ? `${done} of ${all} errors graded` : `Grade how harmful ${all} computer mistakes are`}</span>
      </span>
      <ArrowRight className="size-4 text-muted-foreground" />
    </button>
  );
}
