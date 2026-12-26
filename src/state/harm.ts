// The signed-in doctor's harm marking: their errors, their grades, and saving one change at a time.
import { create } from "zustand";
import { api, useSession } from "./session";
import type { Grade, HarmWork } from "@/lib/api";

interface HarmState { work: HarmWork | null; save: "saved" | "saving" | "failed" }
export const useHarm = create<HarmState>(() => ({ work: null, save: "saved" }));
const set = useHarm.setState, get = useHarm.getState;

// Changes not yet in Drive. Also kept on the device, so a lost connection or a closed tab loses nothing.
let dirty: Record<string, Grade> = {};
let running = false, timer = 0, owner = "";
const keep = () => {
  const k = `aimscribe:harm:${owner}`;
  if (Object.keys(dirty).length) localStorage.setItem(k, JSON.stringify(dirty)); else localStorage.removeItem(k);
};

export async function loadHarm() {
  if (!api || useSession.getState().store !== api) return set({ work: null });
  const me = useSession.getState().user?.email || "";
  if (!owner.startsWith(`${me}:`)) { // someone else signed in on this device: their unsaved grades stay stored under their name
    clearTimeout(timer);
    owner = ""; dirty = {};
    set({ work: null, save: "saved" });
  }
  const work = await api.harm().catch(() => undefined);
  if (work === undefined) return; // could not ask: keep what is shown
  if (work) {
    if (owner !== `${me}:${work.seat}`) {
      owner = `${me}:${work.seat}`;
      try { dirty = JSON.parse(localStorage.getItem(`aimscribe:harm:${owner}`) || "{}"); } catch { dirty = {}; }
    }
    work.grades = { ...work.grades, ...dirty };
  }
  set({ work });
  if (work && Object.keys(dirty).length) flush();
}

export async function previewHarm(seat: string) {
  set({ work: await api!.harm(seat), save: "saved" });
  useSession.setState({ screen: "harm" });
}

export function grade(no: number, change: Partial<Grade>) {
  const work = get().work;
  if (!work || work.preview) return;
  const next = { ...(work.grades[no] || { g: "", note: "" }), ...change, at: new Date().toISOString() };
  set({ work: { ...work, grades: { ...work.grades, [no]: next } } });
  dirty[no] = next;
  keep();
  flush();
}

async function flush() {
  if (running) return;
  running = true;
  clearTimeout(timer);
  while (Object.keys(dirty).length) {
    const sent = { ...dirty };
    set({ save: "saving" });
    try { await api!.saveHarm(sent); } catch {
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
