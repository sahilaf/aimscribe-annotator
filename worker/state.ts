// The app's own records live in one JSON file in the owner's Drive (My Drive root):
// aimscribe-annotator-state.json = who has joined, their role, which files are assigned to whom,
// and which Drive folders hold the sets. Nothing about the project is stored on Cloudflare.
import type { Drive, Entry } from "./drive";
import type { Env } from "./env";
import { DEMO_FOLDERS } from "./fake-drive";
import { attachTags, buildProject, FOLDER, SHORTCUT, SKIP_DIRS, isPrivate, OUTPUT_DIR } from "../src/lib/project.js";

export type Role = "annotator" | "reviewer" | "admin";
export type Status = "pending" | "active" | "blocked";
export interface User { name: string; picture?: string; role: Role; status: Status; joined: string }
// annotate/review: transcription (corrected/); diarize/diar_review: who-spoke-when (diarization/)
export interface Assignment { email: string; kind: "annotate" | "review" | "diarize" | "diar_review"; at: string; by: string }
// task: the one task a folder is for (e.g. diarization_set: Diarization only); none = both tasks
export interface Root { id: string; name: string; driveId?: string | null; task?: "transcript" | "diarization" | null }
/** A doctor's place (A, B, C) in harm marking or doctor tags, and the Drive file with their work. */
export type Seats = Record<string, { email: string; fileId: string }>;
export interface State {
  version: 1;
  updated: string;
  folders: Root[];
  users: Record<string, User>;
  assignments: Record<string, Assignment[]>; // item key "<setFolderId>/<ID>" -> who works on it
  /** Set folder id -> the Drive folder with its suggested-tag files (admin's Tags tab). */
  tags?: Record<string, { id: string; name: string; driveId?: string | null }>;
  /** Harm marking: the Drive folder with harm_items.json, and who holds each seat (A, B, C) with their grades file. */
  harm?: { id: string; name: string; itemsId: string; seats: Seats };
  /** Doctor tags: the Drive folder with the plain transcripts (annotation/), the files in it, and who holds each seat. */
  doctags?: { id: string; name: string; files: { id: string; fileId: string }[]; seats: Seats };
}

const STATE_NAME = "aimscribe-annotator-state.json";
const TTL = 15e3;
let cache: { state: State; fileId: string | null; at: number } | null = null;

const empty = (env: Env): State => ({
  version: 1, updated: new Date().toISOString(), folders: env.DEMO === "1" ? [...DEMO_FOLDERS] : [], users: {}, assignments: {},
});

export async function loadState(drive: Drive, env: Env, fresh = false): Promise<{ state: State; fileId: string | null }> {
  if (!fresh && cache && Date.now() - cache.at < TTL) return cache;
  const hit = (await drive.findByName(STATE_NAME, null))[0];
  let state = empty(env);
  if (hit) {
    try { state = { ...state, ...JSON.parse(await drive.text(hit.id)) }; } catch { /* unreadable file: start from empty, keep the file id */ }
  }
  cache = { state, fileId: hit?.id || null, at: Date.now() };
  return cache;
}

/** Read the latest copy, apply the change, write it back. */
export async function updateState(drive: Drive, env: Env, change: (s: State) => void) {
  const { state, fileId } = await loadState(drive, env, true);
  change(state);
  state.updated = new Date().toISOString();
  const content = JSON.stringify(state, null, 1);
  const props = { app: "aimscribe-annotator-state" };
  const saved = fileId ? await drive.updateJson(fileId, content, props) : await drive.createJson("root", STATE_NAME, content, props);
  cache = { state, fileId: saved.id || fileId, at: Date.now() };
  return state;
}

// ---------------------------------------------------------------- project index

export interface Indexed {
  project: { sets: any[]; count: number };
  items: Map<string, any>; // key -> item
  // file id -> its item. A recording or draft can sit in two sets through a Drive shortcut (the
  // diarization set points at the transcription sets' audio): `items` then lists every item it is in.
  files: Map<string, { item: any; items?: any[]; kind: "audio" | "source" | "output"; output?: any }>;
  outputFolders: Map<string, any>; // corrected/ folder id -> set
  sets: Map<string, any>;
  at: number;
  rootsKey: string;
}
let index: Indexed | null = null;
const INDEX_TTL = 30e3;

export function invalidateIndex() { index = null; }

/** Walk the set folders (one request per level) and match audio, drafts and outputs. */
export async function getIndex(drive: Drive, { folders: roots, tags = {} }: Pick<State, "folders" | "tags">, fresh = false): Promise<Indexed> {
  const rootsKey = roots.map((r) => `${r.id}:${r.task || ""}`).join(",") + JSON.stringify(tags);
  if (!fresh && index && index.rootsKey === rootsKey && Date.now() - index.at < INDEX_TTL) return index;
  const entries: Entry[] = [];
  const seen = new Set(roots.map((r) => r.id));
  for (const root of roots) {
    let level = [root.id];
    for (let depth = 0; depth < 4 && level.length; depth++) {
      const kids = await drive.children(level, root.driveId);
      const next: string[] = [];
      for (let f of kids) {
        if (f.mimeType === SHORTCUT && f.shortcutDetails) f = { ...f, id: f.shortcutDetails.targetId, mimeType: f.shortcutDetails.targetMimeType, size: undefined, viaShortcut: true };
        if (isPrivate(f.name)) continue;
        if (f.mimeType === FOLDER) {
          const n = f.name.toLowerCase();
          if (seen.has(f.id) || (SKIP_DIRS.has(n) && n !== OUTPUT_DIR)) continue;
          seen.add(f.id);
          next.push(f.id);
        }
        entries.push(f);
      }
      level = next;
    }
  }
  // a shortcut has no size of its own: take the recording's, when its folder is in the project too
  // (the dashboard estimates hours of audio from it)
  const sizes = new Map(entries.filter((e) => !e.viaShortcut && e.size).map((e) => [e.id, e.size]));
  for (const e of entries) if (e.viaShortcut && sizes.has(e.id)) e.size = sizes.get(e.id);
  const project = buildProject(entries, roots);
  for (const set of project.sets) {
    const t = tags[set.id];
    if (!t) continue;
    const kids = await drive.children([t.id], t.driveId).catch(() => [] as Entry[]); // folder gone: the tab shows no files
    attachTags(set, kids);
    entries.push(...kids);
  }
  // who last saved each output (all saves go through the owner's account, so the app records the person)
  const byId = new Map(entries.map((e) => [e.id, e]));
  const idx: Indexed = { project, items: new Map(), files: new Map(), outputFolders: new Map(), sets: new Map(), at: Date.now(), rootsKey };
  const share = (id: string, item: any, kind: "audio" | "source") => {
    const f = idx.files.get(id);
    if (f && f.kind === kind) { if (!f.items) f.items = [f.item]; f.items.push(item); } else idx.files.set(id, { item, kind });
  };
  for (const set of project.sets) {
    idx.sets.set(set.id, set);
    for (const f of [...set.outputFolderIds, ...set.diarFolderIds]) idx.outputFolders.set(f, set);
    for (const it of set.items) {
      idx.items.set(it.key, it);
      share(it.audio.fileId, it, "audio");
      for (const s of it.sources) share(s.fileId, it, "source");
      for (const o of [...it.outputs, ...it.diarOutputs, ...(it.tagOutput ? [it.tagOutput] : [])]) {
        o.lastBy = byId.get(o.fileId)?.properties?.lastby || "";
        idx.files.set(o.fileId, { item: it, kind: "output", output: o });
      }
    }
  }
  index = idx;
  return idx;
}
