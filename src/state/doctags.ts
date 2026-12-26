// The signed-in doctor's tagging: the plain transcripts, their tags, and saving in the background.
import { create } from "zustand";
import { api, useSession } from "./session";
import type { DocTags, TagSpan } from "@/lib/api";

interface DocTagsState { work: DocTags | null; save: "saved" | "saving" | "failed" }
export const useDocTags = create<DocTagsState>(() => ({ work: null, save: "saved" }));
const set = useDocTags.setState, get = useDocTags.getState;

// Changes not yet in Drive, by line ("G03/12") or file ("G03/done"). Also kept on the device until they are saved.
type Change = TagSpan[] | boolean;
let dirty: Record<string, Change> = {};
let running = false, timer = 0, owner = "";
const keep = () => {
  const k = `aimscribe:doctags:${owner}`;
  if (Object.keys(dirty).length) localStorage.setItem(k, JSON.stringify(dirty)); else localStorage.removeItem(k);
};
const lay = (work: DocTags, changes: Record<string, Change>): DocTags => {
  const marks = { ...work.marks }, done = { ...work.done };
  for (const [k, v] of Object.entries(changes)) if (typeof v === "boolean") done[k.slice(0, -5)] = v; else marks[k] = v;
  return { ...work, marks, done };
};

export async function loadDocTags() {
  if (!api || useSession.getState().store !== api) return set({ work: null });
  const me = useSession.getState().user?.email || "";
  if (!owner.startsWith(`${me}:`)) { // someone else signed in on this device: their unsaved tags stay stored under their name
    clearTimeout(timer);
    owner = ""; dirty = {};
    set({ work: null, save: "saved" });
  }
  const work = await api.doctags().catch(() => undefined);
  if (work === undefined) return; // could not ask: keep what is shown
  if (work && owner !== `${me}:${work.seat}`) {
    owner = `${me}:${work.seat}`;
    try { dirty = JSON.parse(localStorage.getItem(`aimscribe:doctags:${owner}`) || "{}"); } catch { dirty = {}; }
  }
  set({ work: work && lay(work, dirty) });
  if (work && Object.keys(dirty).length) flush();
}

export async function previewDocTags(seat: string) {
  set({ work: await api!.doctags(seat), save: "saved" });
  useSession.setState({ screen: "doctags" });
}

function change(key: string, v: Change) {
  const work = get().work;
  if (!work || work.preview) return;
  set({ work: lay(work, { [key]: v }) });
  dirty[key] = v;
  keep();
  flush();
}
export const setLine = (file: string, line: number, spans: TagSpan[]) => change(`${file}/${line}`, spans);
export const setDone = (file: string, done: boolean) => change(`${file}/done`, done);

async function flush() {
  if (running) return;
  running = true;
  clearTimeout(timer);
  while (Object.keys(dirty).length) {
    const sent = { ...dirty };
    set({ save: "saving" });
    try { await api!.saveDoctags(sent); } catch {
      set({ save: "failed" });
      timer = window.setTimeout(flush, 8000);
      running = false;
      return;
    }
    for (const [k, v] of Object.entries(sent)) if (dirty[k] === v) delete dirty[k];
    keep();
  }
  running = false;
  set({ save: "saved" });
}
window.addEventListener("online", flush);
