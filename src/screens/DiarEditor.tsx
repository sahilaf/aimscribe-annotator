// Diarization: who speaks when. The same recording and saving as the transcript editor, but the
// screen is built around speaker lanes: big timeline, one lane per person, drag a turn to another
// lane (or press 1–9) to change its speaker, drag its ends to fix the timing. The draft words are
// shown only as a hint of who is talking; nothing is typed here. Saved to {set}/diarization/.
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft, BookOpen, Check, CircleAlert, Cloud, Download, FileJson, Keyboard, Merge, MoreHorizontal, Play, Plus, Redo2, RotateCcw,
  Scissors, Trash2, Undo2, Users, X, CircleCheck, AudioLines,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Responsive } from "@/components/Responsive";
import { openGuide } from "@/components/Guide";
import { Timeline, LAYOUT_DIAR, LAYOUT_DIAR_COMPACT, NEW_LANE, timelineHeight, overlapRanges } from "@/editor/timeline";
import { useTimelineView, useLanes } from "@/editor/TimelineView";
import { TransportRow, PillPlayer } from "@/editor/PlayerBar";
import { SpeakersPanel } from "@/editor/Inspector";
import { ChecksDialog, RestartDialog, useIssues } from "@/editor/Panels";
import { speakerColor } from "@/editor/colors";
import { player } from "@/editor/player";
import {
  useEditor, activeSeg, closeEditor, undo, redo, togglePlay, replay, checkAndNext, step, boundaryHere, split, nudge,
  setSpeaker, saveRemote, removeActive, mergeNextSame, speakerByNumber, addAtPlayhead, setActive, tapTimeline, moveBoundary,
  renumberSpeakers, playSeg, insertAfter,
} from "@/state/editor";
import { download, currentDoc, SaveStatus, ChecksButton, PrimaryAction, ReviewBanner, NewerDraftBanner } from "./Editor";
import { docToRTTM, BACKGROUND, UNSURE } from "@/lib/formats.js";
import { fmtTime } from "@/lib/util.js";
import { useDesktop, useDark } from "@/hooks/use-media";
import { cn } from "@/lib/utils";
import type { Seg } from "@/editor/types";

const isReal = (sp: string) => sp !== BACKGROUND && sp !== UNSURE && sp !== NEW_LANE;
const label = (sp: string) => (sp === UNSURE ? "Unassigned" : sp === BACKGROUND ? "পটভূমি (background)" : sp);

/** Lanes for diarization: every speaker, then an empty lane to drop a turn on for a new speaker. */
function useDiarLanes() {
  const lanes = useLanes();
  return useMemo(() => [...lanes, NEW_LANE], [lanes]);
}

function newSpeakerName(lanes: string[]) {
  const real = lanes.filter(isReal);
  let k = real.length + 1;
  while (real.includes(`S${k}`)) k++;
  return `S${k}`;
}

// ---------------------------------------------------------------- timeline

function DiarTimeline({ compact = false }: { compact?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const tl = useRef<Timeline | null>(null);
  const L = compact ? LAYOUT_DIAR_COMPACT : LAYOUT_DIAR;
  const segs = useEditor((s) => s.segs);
  const activeId = useEditor((s) => s.activeId);
  const peaks = useEditor((s) => s.peaks);
  const duration = useEditor((s) => s.duration);
  const scrollTick = useEditor((s) => s.scrollTick);
  const lanes = useDiarLanes();
  const lanesRef = useRef(lanes);
  lanesRef.current = lanes;
  const dark = useDark();

  useEffect(() => {
    const t = new Timeline(ref.current!, {
      onTap: tapTimeline,
      onBoundary: (id, which, time, done) => moveBoundary(id, which, time, done),
      onView: () => useTimelineView.setState({ zoom: t.zoomLevel }),
      onLane: (id, lane) => {
        const ls = lanesRef.current;
        const target = ls[lane] === NEW_LANE ? newSpeakerName(ls) : ls[lane];
        if (target) { setSpeaker(id, target); setActive(id); }
      },
    }, L);
    tl.current = t;
    useTimelineView.setState({ tl: t });
    const off = player.onTime((x) => t.setTime(x, player.playing));
    return () => { off(); t.destroy(); useTimelineView.setState({ tl: null }); };
  }, [L]);

  useEffect(() => { tl.current?.setAudio(peaks, duration); }, [peaks, duration]);
  useEffect(() => { tl.current?.setSegments(segs, lanes, activeId); }, [segs, lanes, activeId]);
  useEffect(() => { tl.current?.showSegment(activeSeg()); }, [activeId, scrollTick]);
  useEffect(() => { tl.current?.draw(); }, [dark]);

  return <canvas ref={ref} style={{ height: timelineHeight(L, lanes.length) }} className="block w-full touch-none select-none" />;
}

function DiarLaneLabels({ compact = false }: { compact?: boolean }) {
  const lanes = useDiarLanes();
  const roles = useEditor((s) => s.doc?.speakers) || {};
  const segs = useEditor((s) => s.segs);
  const dark = useDark();
  const L = compact ? LAYOUT_DIAR_COMPACT : LAYOUT_DIAR;
  const talk = useMemo(() => {
    const t: Record<string, number> = {};
    for (const s of segs) t[s.speaker] = (t[s.speaker] || 0) + Math.max(0, s.end - s.start);
    return t;
  }, [segs]);
  const real = lanes.filter(isReal);
  return (
    <div className={cn("shrink-0 border-r", compact ? "w-24 pr-2" : "w-52 pr-3")} style={{ height: timelineHeight(L, lanes.length) }}>
      <div className="flex items-end pb-2 pl-3" style={{ height: L.mini + L.ruler + L.wave + L.pad }}>
        <span className="font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground">Speakers</span>
      </div>
      {lanes.map((sp) => (
        <div key={sp} className="flex items-center gap-2 pl-3" style={{ height: L.lane + L.gap }}>
          {sp === NEW_LANE ? (
            <span className="flex items-center gap-1.5 text-[12px] text-muted-foreground"><Plus className="size-3.5" />{compact ? "New" : "Drop here: new speaker"}</span>
          ) : (
            <>
              <i className="size-2.5 shrink-0 rounded-full" style={{ background: speakerColor(sp, lanes, dark).dot }} />
              <div className="min-w-0 flex-1 leading-tight">
                <p className="truncate text-[13px] font-medium">{sp === UNSURE ? "Unassigned" : sp === BACKGROUND ? "পটভূমি" : sp}
                  {!compact && roles[sp]?.role && <span className="ml-1.5 font-normal text-muted-foreground">{roles[sp].role}</span>}</p>
                {!compact && <p className="font-mono text-[10px] text-muted-foreground tabular">{fmtTime(talk[sp] || 0, 0)}</p>}
              </div>
              {!compact && (isReal(sp) ? <Kbd>{real.indexOf(sp) + 1}</Kbd> : sp === BACKGROUND ? <Kbd>0</Kbd> : null)}
            </>
          )}
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- the selected turn

function Btn({ tip, keys, children, ...p }: React.ComponentProps<typeof Button> & { tip: string; keys?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild><Button {...p}>{children}</Button></TooltipTrigger>
      <TooltipContent className="flex items-center gap-2">{tip}{keys && <span className="font-mono text-[10px] opacity-60">{keys}</span>}</TooltipContent>
    </Tooltip>
  );
}

function EdgeRow({ seg, which }: { seg: Seg; which: "start" | "end" }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="w-10 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">{which}</span>
      <span className="w-24 font-mono text-[15px] tabular">{fmtTime(seg[which], 2)}</span>
      <div className="flex flex-1 justify-end gap-1">
        <Btn tip="Earlier by 0.1 s" keys={which === "end" ? "," : "⇧ ,"} variant="outline" size="sm" className="h-8 px-2.5 font-mono text-xs" onClick={() => nudge(which, -0.1)}>−0.1</Btn>
        <Btn tip="Later by 0.1 s" keys={which === "end" ? "." : "⇧ ."} variant="outline" size="sm" className="h-8 px-2.5 font-mono text-xs" onClick={() => nudge(which, 0.1)}>+0.1</Btn>
        <Btn tip={`Move the ${which} to the playhead`} keys={which === "start" ? "[" : "]"} variant="outline" size="sm" className="h-8" onClick={() => boundaryHere(which)}>
          {which === "start" ? "[" : "]"} <span className="hidden sm:inline">Playhead</span>
        </Btn>
      </div>
    </div>
  );
}

function TurnCard() {
  const seg = useEditor((s) => s.segs.find((x) => x.id === s.activeId));
  const segs = useEditor((s) => s.segs);
  const lanes = useDiarLanes();
  const roles = useEditor((s) => s.doc?.speakers) || {};
  const dark = useDark();
  const index = seg ? segs.indexOf(seg) : -1;
  const overlaps = useMemo(() => {
    if (!seg) return [];
    const m: Record<string, number> = {};
    for (const o of segs) {
      if (o === seg || o.speaker === seg.speaker || !isReal(o.speaker)) continue;
      const d = Math.min(o.end, seg.end) - Math.max(o.start, seg.start);
      if (d > 0.05) m[o.speaker] = (m[o.speaker] || 0) + d;
    }
    return Object.entries(m);
  }, [seg, segs]);

  if (!seg) return <p className="p-6 text-sm text-muted-foreground">Tap a turn on the timeline, or press → to start.</p>;
  const real = lanes.filter(isReal);
  const fresh = newSpeakerName(lanes);
  return (
    <div className="grid min-w-0 gap-5 p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">Turn {index + 1} of {segs.length}</p>
          <p className="mt-1 font-mono text-lg tabular">{fmtTime(seg.start, 1)} – {fmtTime(seg.end, 1)}
            <span className="ml-2 text-sm text-muted-foreground">{(seg.end - seg.start).toFixed(1)} s</span></p>
        </div>
        {seg.checked && <span className="inline-flex items-center gap-1 rounded-full bg-success/10 px-2.5 py-1 text-xs text-success"><Check className="size-3.5" /> Checked</span>}
      </div>

      <div>
        <p className="mb-2 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">Who is speaking</p>
        <div className="flex flex-wrap gap-1.5">
          {real.map((sp, i) => {
            const on = seg.speaker === sp;
            return (
              <button key={sp} onClick={() => setSpeaker(seg.id, sp)}
                className={cn("flex h-10 items-center gap-2 rounded-xl border px-3 text-sm transition", on ? "border-ink bg-ink text-ink-foreground" : "bg-card hover:bg-accent")}>
                <i className="size-2.5 rounded-full" style={{ background: speakerColor(sp, lanes, dark).dot }} />
                <span className="font-medium">{sp}</span>
                {roles[sp]?.role && <span className={cn("text-xs", on ? "opacity-70" : "text-muted-foreground")}>{roles[sp].role}</span>}
                <Kbd className={cn(on && "bg-ink-foreground/15 text-ink-foreground")}>{i + 1}</Kbd>
              </button>
            );
          })}
          <button onClick={() => setSpeaker(seg.id, fresh)} className="flex h-10 items-center gap-1.5 rounded-xl border border-dashed px-3 text-sm text-muted-foreground hover:bg-accent">
            <Plus className="size-3.5" /> {fresh} <Kbd>{real.length + 1}</Kbd>
          </button>
          <button onClick={() => setSpeaker(seg.id, BACKGROUND)}
            className={cn("flex h-10 items-center gap-2 rounded-xl border px-3 text-sm", seg.speaker === BACKGROUND ? "border-ink bg-ink text-ink-foreground" : "bg-card text-muted-foreground hover:bg-accent")}>
            পটভূমি <Kbd>0</Kbd>
          </button>
        </div>
        {seg.speaker === UNSURE && <p className="mt-2 flex items-center gap-1.5 text-sm text-warning"><CircleAlert className="size-4" /> Listen: pick a speaker, পটভূমি, or delete it if nobody speaks.</p>}
      </div>

      <div className="grid gap-2 rounded-2xl bg-secondary/60 p-3">
        <EdgeRow seg={seg} which="start" />
        <EdgeRow seg={seg} which="end" />
      </div>

      {overlaps.length > 0 && (
        <p className="flex flex-wrap items-center gap-1.5 text-sm">
          <span className="inline-block size-2.5 rounded-sm bg-warning" />
          Overlaps with {overlaps.map(([sp, d]) => `${sp} (${d.toFixed(1)} s)`).join(", ")}
        </p>
      )}

      {seg.text && (
        <div>
          <p className="mb-1.5 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">Draft words (hint only)</p>
          <p className="max-h-32 overflow-y-auto rounded-2xl border bg-card px-3.5 py-2.5 text-[15px] leading-relaxed text-muted-foreground">{seg.text}</p>
        </div>
      )}

      <div className="flex flex-wrap gap-1.5">
        <Btn tip="Play this turn" keys="Esc" variant="outline" size="sm" className="h-9" onClick={() => playSeg(seg)}><Play /> Play</Btn>
        <Btn tip="Split at the playhead" keys="S" variant="outline" size="sm" className="h-9" onClick={() => split(null)}><Scissors /> Split</Btn>
        <Btn tip={`Join with the next turn by ${seg.speaker}`} keys="M" variant="outline" size="sm" className="h-9" onClick={mergeNextSame}><Merge /> Merge next {seg.speaker}</Btn>
        <Btn tip="Delete this turn" keys="Del" variant="outline" size="sm" className="h-9 text-destructive hover:text-destructive" onClick={removeActive}><Trash2 /> Delete</Btn>
        <div className="flex-1" />
        <Btn tip="Tick and go to the next turn" keys="Enter" size="sm" className="h-9 px-4" onClick={checkAndNext}><Check strokeWidth={2.5} /> Check &amp; next</Btn>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- list of turns

type LF = "all" | "unchecked" | "problems";

/** "+" between turns: a new turn in the gap, for speech the draft missed. Gaps of 1 s or more are labelled. */
function TurnGap({ prevId, gap }: { prevId: string | null; gap: number }) {
  const long = gap >= 1;
  return (
    <div className="group/ins flex h-6 items-center border-b border-dashed px-4">
      <button onClick={() => insertAfter(prevId)} title="Add a turn here, for speech the draft missed"
        aria-label={prevId ? "Add a turn after this one" : "Add a turn before the first one"}
        className={cn("ml-[88px] inline-flex h-5 items-center gap-1 rounded-full px-1.5 font-mono text-[10px] transition hover:bg-primary/10 hover:text-primary",
          long ? "text-primary" : "text-muted-foreground opacity-50 group-hover/ins:opacity-100 focus-visible:opacity-100 [@media(pointer:coarse)]:opacity-100")}>
        <Plus className="size-3" />{long ? `${gap.toFixed(1)} s gap` : "add turn"}
      </button>
    </div>
  );
}

function TurnList() {
  const segs = useEditor((s) => s.segs);
  const duration = useEditor((s) => s.duration);
  const activeId = useEditor((s) => s.activeId);
  const scrollTick = useEditor((s) => s.scrollTick);
  const lanes = useDiarLanes();
  const dark = useDark();
  const issues = useIssues();
  const [f, setF] = useState<LF>("all");
  const bad = useMemo(() => new Set(issues.filter((x) => x.level === "error" || !x.msg.startsWith("not ticked")).map((x) => x.i)), [issues]);
  const rows = segs.map((s, i) => ({ s, i })).filter(({ s, i }) => f === "all" || (f === "unchecked" && !s.checked) || (f === "problems" && bad.has(i)));
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector(`[data-id="${activeId}"]`)?.scrollIntoView({ block: "nearest" });
  }, [activeId, scrollTick]);
  const counts = { all: segs.length, unchecked: segs.filter((s) => !s.checked).length, problems: bad.size };
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 gap-1.5 border-b px-4 py-2.5">
        {(["all", "unchecked", "problems"] as LF[]).map((k) => (
          <button key={k} onClick={() => setF(k)}
            className={cn("h-8 rounded-full border px-3 text-[12px]", f === k ? "border-ink bg-ink text-ink-foreground" : "bg-card hover:bg-accent")}>
            {k === "all" ? "All" : k === "unchecked" ? "Not ticked" : "Problems"} <span className="font-mono text-[10px] opacity-60">{counts[k]}</span>
          </button>
        ))}
      </div>
      <div ref={box} className="min-h-0 flex-1 overflow-y-auto">
        {f === "all" && <TurnGap prevId={null} gap={segs[0]?.start ?? 0} />}
        {rows.map(({ s, i }) => (
          <Fragment key={s.id}>
          <button data-id={s.id} onClick={() => setActive(s.id, { play: true })}
            className={cn("flex w-full items-center gap-3 border-b px-4 py-2 text-left text-sm hover:bg-accent/60", s.id === activeId && "bg-primary/8 ring-1 ring-inset ring-primary/40")}>
            <span className="w-8 font-mono text-[11px] text-muted-foreground tabular">{i + 1}</span>
            <span className="w-14 font-mono text-[11px] text-muted-foreground tabular">{fmtTime(s.start, 0)}</span>
            <span className="inline-flex w-16 shrink-0 items-center gap-1.5 text-[12px] font-medium">
              <i className="size-2 rounded-full" style={{ background: speakerColor(s.speaker, lanes, dark).dot }} />{s.speaker === UNSURE ? "?" : s.speaker === BACKGROUND ? "পটভূমি" : s.speaker}
            </span>
            <span className="min-w-0 flex-1 truncate text-muted-foreground">{s.text || <i>no words</i>}</span>
            {bad.has(i) ? <CircleAlert className="size-3.5 shrink-0 text-destructive" /> : s.checked ? <Check className="size-3.5 shrink-0 text-success" /> : <span className="size-3.5" />}
          </button>
          <TurnGap prevId={s.id} gap={(segs[i + 1]?.start ?? duration) - s.end} />
          </Fragment>
        ))}
        {!rows.length && <p className="p-6 text-center text-sm text-muted-foreground">Nothing with this filter.</p>}
      </div>
    </div>
  );
}

function Summary() {
  const segs = useEditor((s) => s.segs);
  const duration = useEditor((s) => s.duration);
  const o = useMemo(() => overlapRanges(segs, [BACKGROUND, UNSURE]).reduce((t, r) => t + r.end - r.start, 0), [segs]);
  const speech = useMemo(() => {
    const r = [...segs].filter((s) => isReal(s.speaker)).sort((a, b) => a.start - b.start);
    let t = 0, end = 0;
    for (const s of r) { const a = Math.max(s.start, end); if (s.end > a) t += s.end - a; end = Math.max(end, s.end); }
    return t;
  }, [segs]);
  const items = [["Speech", fmtTime(speech, 0)], ["Overlap", `${o.toFixed(1)} s`], ["Silence / other", fmtTime(Math.max(0, duration - speech), 0)]];
  return (
    <div className="grid grid-cols-3 gap-2">
      {items.map(([k, v]) => (
        <div key={k} className="rounded-2xl border bg-card px-3 py-2.5">
          <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">{k}</p>
          <p className="mt-0.5 font-mono text-sm tabular">{v}</p>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- header, menu, keys

const DIAR_KEYS: [string[], string][] = [
  [["Space"], "Play or pause"], [["Esc"], "Replay the turn"], [["←", "→"], "Previous / next turn"], [["⇧", "←/→"], "Back or forward 2 s"],
  [["1…9"], "Speaker S1…S9 (one more = new speaker)"], [["0"], "পটভূমি (background voice)"], [["["], "Start at the playhead"], [["]"], "End at the playhead"],
  [[",", "."], "End 0.1 s earlier / later"], [["⇧", ",/."], "Start 0.1 s earlier / later"], [["S"], "Split at the playhead"],
  [["M"], "Merge with the next turn by the same speaker"], [["N"], "New turn at the playhead"], [["Del"], "Delete the turn"],
  [["Enter"], "Tick, next turn, play"], [["Ctrl", "Z"], "Undo"], [["Ctrl", "⇧", "Z"], "Redo"], [["Ctrl", "S"], "Save to Drive now"],
];

function DiarKeysDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Responsive open={open} onOpenChange={(o) => !o && onClose()} eyebrow="Help" title="Diarization keys" wide>
      <div className="grid gap-x-8 gap-y-1 sm:grid-cols-2">
        {DIAR_KEYS.map(([k, v]) => (
          <div key={v} className="flex items-center justify-between gap-3 border-b py-2 text-sm last:border-0">
            <span className="text-muted-foreground">{v}</span>
            <span className="flex shrink-0 gap-1">{k.map((x) => <Kbd key={x}>{x}</Kbd>)}</span>
          </div>
        ))}
      </div>
      <p className="mt-5 rounded-2xl bg-secondary p-4 text-sm leading-relaxed text-muted-foreground">
        On the timeline: drag a turn up or down into another speaker’s lane to change its speaker, or into the dashed lane for a new speaker.
        Drag the handles at its ends to fix the timing. Orange bands show where two people talk at once.
      </p>
    </Responsive>
  );
}

function DiarMenu({ onKeys }: { onKeys: () => void }) {
  const mode = useEditor((s) => s.mode);
  const item = useEditor((s) => s.item);
  const outputName = useEditor((s) => s.outputName);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label="More"><MoreHorizontal /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64 rounded-2xl p-1.5">
        <DropdownMenuItem onClick={() => saveRemote(true).catch(() => {})}><Cloud /> Save to Drive now</DropdownMenuItem>
        <DropdownMenuItem onClick={() => openGuide("diarization")}><BookOpen /> Diarization guide</DropdownMenuItem>
        <DropdownMenuItem onClick={onKeys}><Keyboard /> Keyboard shortcuts</DropdownMenuItem>
        <DropdownMenuItem onClick={() => useEditor.setState({ panel: "checks" })}><CircleAlert /> Checks</DropdownMenuItem>
        <DropdownMenuItem onClick={renumberSpeakers}><Users /> Renumber S1, S2… by first speech</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => download(`${item!.base}.rttm`, docToRTTM(currentDoc()), "text/plain")}><Download /> Download RTTM</DropdownMenuItem>
        <DropdownMenuItem onClick={() => download(outputName, JSON.stringify(currentDoc(), null, 1))}><FileJson /> Download JSON</DropdownMenuItem>
        {mode === "own" && <DropdownMenuItem onClick={() => useEditor.setState({ panel: "restart" })}><RotateCcw /> Start again from another draft</DropdownMenuItem>}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => closeEditor()}><X /> Close file</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Header({ desktop, onKeys }: { desktop: boolean; onKeys: () => void }) {
  const item = useEditor((s) => s.item);
  const doc = useEditor((s) => s.doc);
  const mode = useEditor((s) => s.mode);
  const ownerName = useEditor((s) => s.ownerName);
  const canUndo = useEditor((s) => s.past.length > 0);
  const canRedo = useEditor((s) => s.future.length > 0);
  const back = () => (history.state?.editor ? history.back() : closeEditor());
  return (
    <header className={cn("relative z-10 flex shrink-0 items-center gap-2 border-b bg-background/85 backdrop-blur-md", desktop ? "h-16 px-4" : "h-14 px-2 pt-[env(safe-area-inset-top)]")}>
      <Button variant="ghost" size="icon" onClick={back} aria-label="Back to files"><ArrowLeft /></Button>
      <div className="min-w-0">
        <p className="flex items-center gap-2 truncate font-semibold leading-tight tracking-tight">
          {item?.base}
          <span className="inline-flex items-center gap-1 rounded-full bg-primary/12 px-2 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider text-primary"><AudioLines className="size-3" /> Diarization</span>
        </p>
        <p className="truncate font-mono text-[11px] text-muted-foreground">{mode === "review" ? `reviewing ${ownerName}` : doc?.source}</p>
      </div>
      {desktop && (
        <div className="absolute left-1/2 flex -translate-x-1/2 gap-1">
          <Button variant="ghost" size="icon" onClick={undo} disabled={!canUndo} aria-label="Undo"><Undo2 /></Button>
          <Button variant="ghost" size="icon" onClick={redo} disabled={!canRedo} aria-label="Redo"><Redo2 /></Button>
        </div>
      )}
      <div className="flex-1" />
      <SaveStatus compact={!desktop} />
      {desktop ? <><ChecksButton /><PrimaryAction /></> : <Button variant="ghost" size="icon" onClick={undo} disabled={!canUndo} aria-label="Undo"><Undo2 /></Button>}
      <DiarMenu onKeys={onKeys} />
    </header>
  );
}

function useDiarShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector("[role=dialog], [role=alertdialog], [role=listbox], [role=menu]")) return;
      if ((e.target as HTMLElement).matches?.("textarea, input, select, [contenteditable]")) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.code;
      const take = () => { e.preventDefault(); e.stopPropagation(); };
      const a = activeSeg();
      if (mod) {
        if (k === "KeyZ") { take(); return e.shiftKey ? redo() : undo(); }
        if (k === "KeyY") { take(); return redo(); }
        if (k === "KeyS") { take(); return saveRemote(true).catch(() => {}); }
        if (k === "Space") { take(); return togglePlay(); }
        return;
      }
      if (e.altKey) return;
      if (k === "Space") { take(); return togglePlay(); }
      if (k === "Escape") { take(); return replay(); }
      if (k === "ArrowRight") { take(); return e.shiftKey ? player.seekBy(2) : step(1); }
      if (k === "ArrowLeft") { take(); return e.shiftKey ? player.seekBy(-2) : step(-1); }
      if (k === "Enter") { take(); return checkAndNext(); }
      if (k === "BracketLeft") { take(); return boundaryHere("start"); }
      if (k === "BracketRight") { take(); return boundaryHere("end"); }
      if (k === "Comma") { take(); return nudge(e.shiftKey ? "start" : "end", -0.1); }
      if (k === "Period") { take(); return nudge(e.shiftKey ? "start" : "end", 0.1); }
      if (k === "KeyS") { take(); return split(null); }
      if (k === "KeyM") { take(); return mergeNextSame(); }
      if (k === "KeyN") { take(); return addAtPlayhead(); }
      if (k === "Delete" || k === "Backspace") { take(); return removeActive(); }
      if (k === "Digit0" || k === "Numpad0") { if (a) { take(); setSpeaker(a.id, BACKGROUND); } return; }
      const d = k.match(/^(?:Digit|Numpad)([1-9])$/);
      if (d) { take(); speakerByNumber(+d[1]); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
}

function ChecksInline() {
  const issues = useIssues();
  const errors = issues.filter((x) => x.level === "error").length;
  return (
    <button onClick={() => useEditor.setState({ panel: "checks" })}
      className="flex w-full items-center gap-2 rounded-2xl border bg-card px-3.5 py-2.5 text-left text-sm hover:bg-accent">
      {errors ? <CircleAlert className="size-4 text-destructive" /> : <CircleCheck className="size-4 text-success" />}
      {errors ? `${errors} to fix before marking done` : "No problems found"}
    </button>
  );
}

export function DiarEditor() {
  const desktop = useDesktop();
  const [keys, setKeys] = useState(false);
  useDiarShortcuts();

  if (desktop) {
    return (
      <div className="flex h-dvh flex-col">
        <Header desktop onKeys={() => setKeys(true)} />
        <ReviewBanner />
        <NewerDraftBanner />
        <section className="shrink-0 border-b bg-card">
          <div className="flex max-h-[52vh] overflow-y-auto pt-2">
            <DiarLaneLabels />
            <div className="min-w-0 flex-1 pr-4 pl-2"><DiarTimeline /></div>
          </div>
          <TransportRow />
        </section>
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(380px,1.1fr)_minmax(320px,1fr)_320px]">
          <div className="min-h-0 overflow-y-auto border-r"><TurnCard /></div>
          <div className="min-h-0 border-r"><TurnList /></div>
          <aside className="grid min-h-0 content-start gap-3 overflow-y-auto bg-sidebar p-4">
            <ChecksInline />
            <Summary />
            <p className="mt-2 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">Speakers and roles</p>
            <SpeakersPanel />
            <p className="text-xs leading-relaxed text-muted-foreground">
              Drag a turn into another lane to change its speaker. Two speakers may overlap; one speaker never overlaps themself.
              All keys: ⋯ menu → Keyboard shortcuts.
            </p>
          </aside>
        </div>
        <ChecksDialog /><RestartDialog /><DiarKeysDialog open={keys} onClose={() => setKeys(false)} />
      </div>
    );
  }

  return (
    <div className="flex h-dvh flex-col">
      <Header desktop={false} onKeys={() => setKeys(true)} />
      <ReviewBanner />
      <NewerDraftBanner />
      <div className="flex shrink-0 border-b bg-card pt-2 pb-1">
        <DiarLaneLabels compact />
        <div className="min-w-0 flex-1 pr-3 pl-1"><DiarTimeline compact /></div>
      </div>
      <main className="min-h-0 flex-1 overflow-y-auto pb-28">
        <TurnCard />
        <div className="grid gap-3 px-5">
          <div className="flex gap-2">
            <Button variant="outline" className="flex-1" onClick={() => step(-1)}>Previous</Button>
            <Button variant="outline" className="flex-1" onClick={addAtPlayhead}><Plus /> New turn</Button>
            <Button variant="outline" className="flex-1" onClick={() => step(1)}>Next</Button>
          </div>
          <ChecksInline />
          <Summary />
          <SpeakersPanel />
        </div>
      </main>
      <PillPlayer />
      <ChecksDialog /><RestartDialog /><DiarKeysDialog open={keys} onClose={() => setKeys(false)} />
    </div>
  );
}
