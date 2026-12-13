// A bar for assigned work in hours of audio: finished, ticked so far in open files, and left.
// Used on the admin overview (one per person) and on an annotator's own home page.
import { fmtHours } from "@/lib/util.js";
import { cn } from "@/lib/utils";

export interface Work { files: number; sec: number; doneSec: number; startedSec: number; leftSec: number; doneFiles: number; startedFiles: number; leftFiles: number }

export const WORK_LEGEND = [
  ["bg-primary", "Finished"], ["bg-primary/40", "Ticked in open files"], ["bg-secondary ring-1 ring-border", "Left"],
] as const;

export function WorkLegend({ className }: { className?: string }) {
  return (
    <div className={cn("flex flex-wrap gap-x-3 gap-y-1", className)}>
      {WORK_LEGEND.map(([cls, label]) => (
        <span key={label} className="flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground"><i className={cn("size-2 rounded-full", cls)} />{label}</span>
      ))}
    </div>
  );
}

/** `scale` is the longest bar's hours, so bars on one chart compare; defaults to this bar alone. */
export function WorkBar({ w, scale, thin = false, label }: { w: Work; scale?: number; thin?: boolean; label?: string }) {
  const max = scale || w.sec || 1;
  const finished = Math.max(0, w.doneSec - w.startedSec);
  const pct = (x: number) => `${(x / max) * 100}%`;
  const title = `${label ? label + ": " : ""}${fmtHours(w.doneSec)} done, ${fmtHours(w.leftSec)} left of ${fmtHours(w.sec)}`;
  return (
    <div className={cn("flex overflow-hidden rounded-full", thin ? "h-1.5" : "h-2.5")} title={title} role="img" aria-label={title}>
      <div className="bg-primary" style={{ width: pct(finished) }} />
      <div className="bg-primary/40" style={{ width: pct(w.startedSec) }} />
      <div className="bg-secondary" style={{ width: pct(w.leftSec) }} />
    </div>
  );
}
