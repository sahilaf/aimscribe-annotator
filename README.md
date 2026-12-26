# AIMScribe Annotator

A web app for correcting machine drafts of the consultation recordings by listening, on a phone or
a computer, with an admin dashboard for assigning work and following progress.

- **Annotators** sign in with Google for their email only. They never get a Drive permission
  screen, never paste a link, and see only the files assigned to them.
- **The admin** (you) connects their Google Drive once. Audio, drafts and every annotation stay
  in that Drive; nobody else gets access to it.
- **Anyone can sign up.** A newcomer waits on a "you're on the list" screen and sees no patient
  audio until the admin approves them or assigns them files.

```
 annotator's browser ─┐                       ┌─ your Google Drive
                      ├─▶ Cloudflare Worker ──┤   audio16k/, drafts, corrected/<ID>__<name>.json
 admin's browser ─────┘   (this repo)         └─ aimscribe-annotator-state.json (people, roles, assignments)
```

The Worker serves the site and a small API. It holds your Drive key as a Cloudflare secret, checks
every file request against the assignments, streams audio from Drive, and saves annotations into
Drive. The list of people and assignments is a JSON file in your Drive too, so nothing about the
project is stored on Cloudflare. Built with React, TypeScript, Tailwind and shadcn/ui; free on
Cloudflare Workers.

## Setup (once, about 15 minutes)

### 1. Google Cloud (your OAuth client)

In [console.cloud.google.com](https://console.cloud.google.com) → **Google Auth Platform**:

1. **Clients → your web client → Client secrets: Add secret**, and delete any secret that was ever
   shared or pasted anywhere. Keep the new one for step 2.
2. Same client → **Authorized redirect URIs → Add**:
   `https://aimscribe-annotator.sahilfarib320.workers.dev/api/admin/drive/callback`
   (Authorized JavaScript origins keep `https://aimscribe-annotator.sahilfarib320.workers.dev`.)
3. **Audience → Publish app** (status *In production*). Teammates only share their email with the
   app, so Google needs no review for them, and the test-user list no longer limits who can join.
   You, as the owner, will see an "unverified app" warning once when you connect Drive: choose
   **Advanced → Go to AIMScribe Annotator**.

### 2. Cloudflare secrets

Cloudflare → **Workers & Pages → aimscribe-annotator → Settings → Variables and Secrets → Add**,
type **Secret**:

| Name | Value |
| --- | --- |
| `GOOGLE_CLIENT_SECRET` | the new client secret from step 1.1 |
| `ADMIN_EMAILS` | your Google email (several: comma-separated) |

`GOOGLE_CLIENT_ID` is public and already in `wrangler.jsonc` and `public/config.js`.

### 3. Deploy

Cloudflare builds and deploys every push to `main` (`wrangler.jsonc` runs the site build, then
deploys the Worker). In the project's **Settings → Build**, the deploy command is
`npx wrangler deploy`; add `NODE_VERSION` = `22` as a build variable if the build complains about
Node.

### 4. Connect your Drive (in the app)

1. Open the site and sign in with the email in `ADMIN_EMAILS`. You land on the dashboard.
2. **Settings → Connect Drive**, choose your account, tick **Google Drive**.
3. The next page shows a key. Add it as one more Cloudflare **Secret** named
   `DRIVE_REFRESH_TOKEN`, then press **I've saved it: check again** in Settings.
4. **Settings → Set folders**: paste the links of `test_set`, `dev_set` and `train_set`.

### 5. Assign work

1. **People → Copy invite link** and send it to anyone. When they sign in they appear under
   *Waiting for access*. You can also add people by email in advance.
2. **Tasks**: pick a set, tick files (or **Next 10 unassigned**), choose a person, choose
   **Annotate** or **Review**, press **Assign**. Assigning work also approves the person.
3. **Overview** shows files finished, audio left, an estimate of working hours left at the team's
   pace (hours per speech hour, the *r* in docs/02), who is doing what, the review queue and the
   latest saves. **Block** or **Remove** a person in People and they lose access at once; their
   saved work stays in your Drive.
4. **Tags** (admins only): check transcripts with suggested clinical tags. Choose the set and paste the
   link of the Drive folder with the `G01__word-tags.json` files, once. Changes are saved to those
   tagged copies, never to the annotator's file; the untouched suggestions are kept in
   `before_review/` in the same folder. **Accept tags** marks a file reviewed, and
   `clinical_score.py --refs <that folder>` then reads it.

5. **Doctor tags** (admins only): three doctors tag the same few files from the plain transcript, without audio, suggested
   tags or each other's work. Paste the link of the `doctor_tags` folder (made by `scripts/annotation/doctor_session.py`)
   and choose doctors A, B and C; nothing needs assigning in Tasks. The tab shows each doctor's tags and finished files. Tags
   are saved there as `tags_A__<name>.json`, by line and word number (format in `src/lib/doctags.js`).
6. **Harm** (admins only): doctors grade how harmful recogniser errors are. Paste the link of the Drive folder with
   `harm_items.json` (made by `scripts/annotation/doctor_session.py` in the main repository), then choose doctors A, B
   and C. Each sees only their own errors, what was said beside what the computer wrote, and grades them 0 to 3, X (not a
   mistake) or ? (can't tell). Two doctors grade each error without seeing each other's grades. Grades are saved in the
   same folder as `grades_A__<name>.json`.

## Who can see what

Checked by the Worker on every request, not just hidden in the page:

| Person | Can open |
| --- | --- |
| Not yet approved | Nothing |
| Annotator | Audio and drafts of files assigned to them, and their own annotation of each. Not other people's annotations of the same file, so double annotation stays independent |
| Reviewer | Files assigned to them for review, including every annotation of those files; their edits go into the annotator's file and are marked as theirs |
| Admin | Everything, plus the dashboard |

Transcription and diarization are separate kinds of work on the same recordings. Each file can be
assigned for **Annotate / Review** (transcription, saved to `corrected/`) and, independently, for
**Diarize / Review** (who speaks when, saved to `diarization/`). An annotator with only diarization
work sees only diarization; someone with both switches between them at the top of the file list.
The admin dashboard has the same switch on Overview and Tasks.

A set folder can be kept for one task (Settings → Set folders → *Transcription only* / *Diarization
only*); it is then listed only under that task, and the app refuses work of the other task in it.
That is how diarization has its own pool: `diarization_set` (Diarization only) holds shortcuts to
every recording of the transcription sets (Transcription only), so diarization work never lands
next to the transcripts. A recording reached through a shortcut is the same file, so its audio is
served to whoever is assigned it in either set.

`PRIVATE_*` files are never listed or served, even to admins. Audio is streamed into the browser's
memory and never saved on the device; unsaved edits are kept on the device until they reach Drive.

## The data in your Drive

```
test_set/                     a set folder you add in Settings
  audio16k/G01.wav            audio
  annotation/G01.json|srt     pre-cleaned draft (preclean_drafts.py), used first
  drafts_scribe/G01.json|srt  machine draft
  corrected/G01__rahim.json   one transcript per annotator, written by the app
  diarization/G01__karim.json one diarization per annotator, written by the app (separate assignments)
diarization_set/              Diarization only: all recordings of aimslab_check, dev_set, test_set, train_set
  audio16k/G01.wav            Drive shortcuts to the recordings (no second copy)
  annotation/G01.json         copies of the drafts diarization starts from
  diar/G01.json               machine (pyannote) diarization, for reference; not read by the app
  diarization/G01__karim.json everyone's diarization work
aimscribe-annotator-state.json   in My Drive: people, roles, assignments, set folders (and which task each is for)
```

`diarization_set` is built (and topped up after new recordings arrive: it only adds what is
missing) by the Colab cell "Build work/diarization_set", whose text is also in `work/diarization_set/README.txt`.

Drafts it reads: the pre-clean JSON, the Scribe draft JSON, SRT and VTT (`[S1] [overlap] text`),
the scripts' timed TXT, and plain untimed text. An annotation file:

```json
{
 "schema": "aimscribe-annotation/1", "audio": "G01", "source": "annotation/G01.json",
 "annotator": {"email": "rahim@…", "name": "Rahim"}, "status": "done",
 "review": {"by": "…", "name": "…", "at": "…", "note": "…"},
 "speakers": {"S1": {"role": "ডাক্তার"}}, "time_spent_sec": 3720,
 "segments": [{"start": 3.6, "end": 8.9, "speaker": "S2", "text": "…", "overlap": false, "checked": true, "draft": "…"}]
}
```

A diarization file is the same shape with `"task": "diarization"`: segments are speaker turns
(start, end, speaker), turns of two different speakers may overlap, and `text` holds the draft words
only as a hint. **⋯ → Download RTTM** exports it in the standard format; for a whole folder, from the
main Aimscribe repository: `python scripts/annotation/diar_to_rttm.py <set>/diarization out_rttm/`.

Check a file and collect its drug names, from the main Aimscribe repository:

```powershell
python scripts/annotation/import_corrected.py corrected/G01__rahim.json out/G01.json
```

## Annotating

On a computer: transcript in the middle (speaker left, times above and below each line), the
segment's properties on the right, speaker-lane timeline at the bottom. On a phone: times down the
left edge, a floating player, and **Edit segment** for a sheet with a zoomed waveform and two
handles. Tap a segment to hear it; the orange **Check & next** ticks it and plays the next one;
**Mark as done** sends it for review. Keyboard shortcuts are under **⋯ → Keyboard shortcuts**.

When the pre-clean is run again after you started a file (new rules or word lists), the newest draft is
offered: with nothing ticked yet the app asks whether to switch when you open the file; otherwise a
banner offers **Start from the new draft** (it asks first, because ticked work is replaced). Such files
show **New draft** in the file list.

The **Clinical tags** buttons (or Alt + D, G, L, R, T) mark the selected words as a dose `<ডোজ>`, a negation
`<নেগেশন>`, a symptom `<লক্ষণ>`, a disease `<রোগ>` or a test `<টেস্ট>`. Doctors add them on the test set; the main repository's
`scripts/eval/clinical_score.py` reads them. A file needs every dose and every negation tagged, or none:
once it has one, the scorer counts only the tagged ones there. The rules are in the app's guide.

Diarization has its own screen, built around the speaker lanes: a large timeline with one lane per
person and the draft words inside each turn, an orange band wherever two people talk at once, the
selected turn's speaker and times below, and the list of turns beside it. Press **1–9** (or drag a
turn into another lane, or into the dashed lane for a new speaker) to set who is speaking, **0** for
পটভূমি, **[ ]** to move the start or end to the playhead, **Enter** to tick and go on. Its checks:
every turn has a speaker, nobody overlaps themself, no slivers under 0.2 s.

## Run it on your computer

Needs Node.js 20 or later.

```powershell
npm install
```

```powershell
npm run dev:api
```

Then open http://localhost:8787. With the file `.dev.vars` containing `DEMO=1` (not committed),
this uses a made-up in-memory Drive, and the sign-in screen lets you sign in as any email:
`admin@demo.test` is the admin. Never set `DEMO` in Cloudflare.

`npm test` runs the tests for folder matching, draft readers and checks. `npm run build` type-checks
and builds.

## Limits of the free plan

Cloudflare Workers Free allows 100,000 requests a day and 10 ms of CPU per request. The app's
requests are small; audio is streamed, not processed. If the dashboard ever fails with a CPU limit
error on very large folders, the Workers Paid plan (5 USD a month) removes it.

## Code

| Path | Does |
| --- | --- |
| [worker/](worker/) | Backend: sign-in, access rules, Drive as the owner, the state file, a fake Drive for local tests |
| [src/screens/](src/screens/) | Sign-in, waiting, my tasks, admin dashboard, editor |
| [src/admin/](src/admin/) | Dashboard tabs: overview, tasks, people, settings |
| [src/editor/](src/editor/) | Transcript rows, properties panel, timeline, player |
| [src/state/](src/state/) | Session and editor stores (saving, undo, conflicts) |
| [src/lib/](src/lib/) | API client, folder matching, draft formats, checks, audio, demo data |
| [wrangler.jsonc](wrangler.jsonc) | Cloudflare Worker settings (no secrets) |
