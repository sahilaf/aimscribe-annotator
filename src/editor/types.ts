// Shapes shared by the editor. The data modules in src/lib are plain JS (also used by the Node
// tests); these interfaces describe what they return.

export interface Seg {
  id: string;
  start: number;
  end: number;
  speaker: string;
  text: string;
  overlap: boolean;
  checked: boolean;
  draft: string;
}

export interface Review { by: string; name: string; at: string; note: string }

export type Status = "in_progress" | "done" | "returned" | "reviewed";

export type Task = "transcript" | "diarization";

export interface Doc {
  schema: string;
  /** Absent for transcripts; "diarization" for who-spoke-when files in diarization/. */
  task?: "diarization";
  audio: string;
  audio_file: string;
  audio_file_id?: string;
  source: string;
  start_mode: string;
  annotator: { email: string; name: string };
  status: Status;
  review: Review | null;
  duration: number | null;
  speakers: Record<string, { role: string }>;
  notes: string;
  time_spent_sec: number;
  /** Start of the segment the annotator was on when last saved: where the file reopens. */
  position?: number | null;
  review_time_sec: number;
  created: string;
  updated: string;
  segments: Omit<Seg, "id">[];
}

export interface Output {
  fileId: string;
  name: string;
  folderId: string;
  tag: string;
  annotator: string;
  annotatorName: string;
  status: Status;
  updated: string;
  checked: number;
  total: number;
  duration: number;
  speech: number;
  spent: number;
  reviewer: string;
  saveid: string;
  lastBy?: string;
  task?: Task | "tags";
}

export interface Source { fileId: string; name: string; label: string; ext: string; rank: number; modifiedTime?: string }

export interface Item {
  key: string;
  base: string;
  setId: string;
  audio: { fileId: string; name: string; size: number; mimeType: string };
  sources: Source[];
  /** Outputs of the task this view is for (see forTask in lib/project.js). */
  outputs: Output[];
  diarOutputs?: Output[];
  transcriptOutputs?: Output[];
  task?: Task;
  /** Admin only: the copy with suggested clinical tags (Tags tab). */
  tagOutput?: Output;
  /** Opened from the Tags tab: `outputs` is then only the tagged copy. */
  tagReview?: boolean;
  /** From the backend: what this person may do with the file (per task after forTask). */
  access?: { annotate: boolean; review: boolean; diarize?: boolean; diarReview?: boolean };
  /** Admin overview only: who the file is assigned to. */
  assigned?: { email: string; kind: "annotate" | "review"; at: string; by: string }[];
}

export interface DataSet { id: string; name: string; only?: Task | null; outputFolderIds: string[]; diarFolderIds?: string[]; task?: Task; items: Item[] }
export interface Project { sets: DataSet[]; count: number; task?: Task }

export interface Peaks { peaks: Float32Array; perSec: number; duration: number }

export interface User { email: string; name: string; photo?: string }
export interface Root { id: string; name: string; driveId?: string | null; unresolved?: boolean; task?: Task | null }

export interface Store {
  kind: "drive" | "demo" | "api";
  user: User | null;
  expiresAt: number;
  token?: string | null;
  client?: unknown;
  onAuthNeeded: null | (() => Promise<void>);
  init(): Promise<void>;
  signIn(firstTime?: boolean): Promise<User>;
  signOut(): void;
  resolveFolder(input: string): Promise<Root>;
  listProject(roots: Root[], onProgress?: (msg: string) => void): Promise<Project>;
  getText(fileId: string): Promise<string>;
  getAudio(fileId: string, size: number, onProgress?: (p: number) => void): Promise<ArrayBuffer>;
  getProps(fileId: string): Promise<{ properties: Record<string, string>; modifiedTime?: string; lastBy: string; trashed?: boolean }>;
  findByName(folderId: string, name: string): Promise<{ id: string; properties?: Record<string, string> } | null>;
  ensureOutputFolder(set: DataSet): Promise<string>;
  createJson(folderId: string, name: string, content: string, properties: Record<string, string>): Promise<{ id: string }>;
  updateJson(fileId: string, content: string, properties: Record<string, string>): Promise<{ id: string }>;
}

export type StartPlan =
  | { kind: "own" | "review"; output: Output }
  | { kind: "new"; source: Source | null; from?: string | null; blank?: boolean; timing?: boolean };
