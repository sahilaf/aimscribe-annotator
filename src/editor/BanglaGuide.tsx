// Help for Bangla typing on an English keyboard (editor/bangla.ts). Every Bangla example here is
// produced by the converter itself, so the guide always matches what the keyboard does.
import { useState } from "react";
import { Kbd } from "@/components/ui/kbd";
import { Responsive } from "@/components/Responsive";
import { Button } from "@/components/ui/button";
import { useEditor } from "@/state/editor";
import { toBangla } from "@/lib/phonetic.js";
import { useBangla, setBangla } from "./bangla";
import { cn } from "@/lib/utils";

const close = () => useEditor.setState({ panel: null });

// [what you type, note]
const VOWELS: [string, string][] = [
  ["o", "অ, or nothing after a letter"], ["a", ""], ["i", ""], ["I", "or ee"], ["u", ""], ["U", ""], ["e", ""],
  ["O", ""], ["oi", ""], ["ou", ""], ["rri", ""],
];
const CONSONANTS = [
  "k", "kh", "g", "gh", "Ng", "c", "ch", "j", "jh", "NG", "T", "Th", "D", "Dh", "N", "t", "th", "d", "dh", "n",
  "p", "ph", "b", "bh", "m", "z", "r", "l", "sh", "S", "s", "h", "R", "Rh", "y", "t``",
];
const SPECIAL: [string, string, string][] = [
  ["y", "after a letter: য-ফলা", "byotha"], ["w", "after a letter: ব-ফলা", "jwor"], ["r", "after a letter: র-ফলা", "prothom"],
  ["z", "after a letter: য-ফলা", "somosza"], ["rr", "রেফ before a letter", "dhorrmo"], ["kkh", "ক্ষ", "porIkkha"],
  ["ng", "ং", "bangla"], ["^", "চন্দ্রবিন্দু", "ca^d"], [":", "বিসর্গ", "du:kho"], ["`", "keeps letters apart", "ko`i"],
];
const WORDS = [
  "jwor", "matha byotha", "kashi", "bomi", "sordi", "patla paykhana", "rokto", "presar", "DayabeTis", "porIkkha",
  "OShudh", "Daktar", "dine tinbar", "khabar porer", "sat din", "peT", "ThanDa", "bhalO", "kemon achen", "porzonto",
];

function Row({ latin, note }: { latin: string; note?: string }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b py-1.5 text-sm last:border-0">
      <Kbd className="font-mono">{latin}</Kbd>
      <span className="truncate text-xs text-muted-foreground">{note}</span>
      <span className="shrink-0 text-base">{toBangla(latin)}</span>
    </div>
  );
}

function Section({ title, children, className }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("mt-6", className)}>
      <h3 className="mb-2 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

export function BanglaGuide() {
  const open = useEditor((s) => s.panel === "bangla");
  const on = useBangla();
  const [tryText, setTry] = useState("amar matha byotha, jwor 3 din.");
  const tried = tryText.split(/(\s+)/).map((w) => (/^\s+$/.test(w) ? w : toBangla(w.replace(/\.$/, "")) + (w.endsWith(".") ? "।" : ""))).join("");
  return (
    <Responsive open={open} onOpenChange={(o) => !o && close()} eyebrow="Help" title="Typing Bangla on an English keyboard" wide
      description="Type how a word sounds in English letters and it turns into Bangla as you type, like Avro or Ridmik phonetic.">
      <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-secondary p-4 text-sm">
        <span className="flex-1">
          Turn it on with the <b>A</b> button at the top of the editor (it shows <b>অ</b> when on) or <Kbd>Ctrl</Kbd> <Kbd>M</Kbd>.
          Press <Kbd>Ctrl</Kbd> <Kbd>M</Kbd> again for English, e.g. to write <i>mg</i>.
        </span>
        <Button size="sm" variant={on ? "outline" : "default"} onClick={() => setBangla(!on)}>{on ? "Turn off" : "Turn on"}</Button>
      </div>

      <Section title="Try it">
        <input value={tryText} onChange={(e) => setTry(e.target.value)} spellCheck={false} autoCapitalize="off" autoComplete="off"
          className="w-full rounded-xl border bg-background px-3 py-2 font-mono text-sm outline-none focus:ring-2 focus:ring-primary/25" aria-label="Type English letters to try" />
        <p className="mt-2 min-h-7 rounded-xl bg-secondary/60 px-3 py-1.5 text-base" lang="bn">{tried}</p>
      </Section>

      <Section title="Good to know">
        <ul className="list-disc space-y-1 pl-5 text-sm leading-relaxed text-muted-foreground">
          <li>Capitals matter for some letters: <b>t</b> ত but <b>T</b> ট, <b>d</b> দ / <b>D</b> ড, <b>n</b> ন / <b>N</b> ণ, <b>s</b> স / <b>S</b> ষ, <b>ki</b> কি / <b>kI</b> কী, <b>ku</b> কু / <b>kU</b> কূ.</li>
          <li><b>o</b> after a letter adds nothing (ko ক); use <b>O</b> for ো (kO কো).</li>
          <li>Letters join only where Bangla joins them: <i>rokto</i> রক্ত, but <i>ekdin</i> একদিন and <i>korte</i> করতে. Put <Kbd>`</Kbd> between letters to keep them apart.</li>
          <li><Kbd>Backspace</Kbd> inside a word takes away one English letter. A space, punctuation, a click or an arrow key finishes the word.</li>
          <li>Numbers become Bangla digits (3 → ৩). A full stop becomes । except inside a number (1.5 → ১.৫).</li>
          <li>Pasted text is not converted. On a phone, keep using Ridmik or Gboard Bangla; this is for computers.</li>
          <li>Drug names stay as said in Bangla inside the drug tag, as the annotation guide says.</li>
        </ul>
      </Section>

      <Section title="Words you will type often">
        <div className="grid gap-x-8 sm:grid-cols-2">
          {WORDS.map((w) => <Row key={w} latin={w} />)}
        </div>
      </Section>

      <div className="grid gap-x-8 sm:grid-cols-2">
        <Section title="Vowels (after a letter: ka কা, ki কি)">
          {VOWELS.map(([v, note]) => (
            <div key={v} className="flex items-center justify-between gap-3 border-b py-1.5 text-sm last:border-0">
              <Kbd className="font-mono">{v}</Kbd>
              <span className="truncate text-xs text-muted-foreground">{note}</span>
              <span className="shrink-0 text-base">{toBangla(v)} <span className="text-muted-foreground">·</span> {toBangla("k" + v)}</span>
            </div>
          ))}
        </Section>
        <Section title="Joining and signs">
          {SPECIAL.map(([k, note, ex]) => <Row key={k + ex} latin={ex} note={`${k}: ${note}`} />)}
        </Section>
      </div>

      <Section title="Consonants">
        <div className="grid grid-cols-3 gap-x-6 sm:grid-cols-6">
          {CONSONANTS.map((c) => (
            <div key={c} className="flex items-center justify-between gap-2 border-b py-1.5 text-sm">
              <Kbd className="font-mono">{c}</Kbd>
              <span className="text-base">{toBangla(c)}</span>
            </div>
          ))}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">Also: f ফ, v ভ, q ক, x ক্স, Y য়.</p>
      </Section>
    </Responsive>
  );
}
