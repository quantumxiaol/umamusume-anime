---
name: umamusume-video-pipeline
description: "Create, review, repair, and resume this repository's local Uma Musume story videos. Use for draft-to-script adaptation, per-line Fish Speech or Qwen3-TTS, audio fingerprint checks and selective repair, RoleTone QC, character expression packs, Director content, subtitle preflight, key-frame review, and safe Remotion rendering."
---

# Umamusume Video Pipeline

## Entry Point and Scope

Run commands from the repository root. Prefer `.venv/bin/python`; if the local environment is absent, use `uv run python` with the same arguments. Use the existing environment and assets; do not reinstall models or dependencies on every run.

The maintained orchestration entry point is `scripts/video_workflow.py`. Read [the workflow guide](../../../docs/video-workflow.md) before using it, including its legacy-audio and repair limitations. Use `--help` for current flags. Do not write per-story tools for operations already provided here:

| Task | Fixed entry point |
| --- | --- |
| Find a line by MP4 time, text, speaker, or ID; extract a listening clip | `video_workflow.py locate` |
| Allocate a new insertion ID without renumbering old lines | `video_workflow.py new-id` |
| Prepare, generate, compare, and apply selected voice candidates | `video_workflow.py repair create/generate/compare/apply` |
| Audit voice inputs/output hashes without contacting TTS | `synthesize_script.py --audit` |
| Measure subtitles in Chromium; render stills by line ID | `video_workflow.py subtitles/preview` |
| Initialize parameters, advance stages, record completed review | `video_workflow.py init/run/approve` |

Architecture remains:

```text
draft MD -> Agent-authored script JSON -> WAV + .wav.tts.json -> audio QC
         -> Director images/MP3/timeline -> subtitle/still review -> render_4k60.sh -> MP4
```

The Agent handles adaptation, character voice, translation, costumes, and staging. Remotion only renders the timeline; do not move story semantics into it or redesign the JSON scene protocol. Keep current RoleTone rules. Generated drafts, configurations, candidates, receipts, reports, and media belong in ignored working directories; do not require Git to preserve them.

## Image Work in a Separate Thread

Keep story decisions, audio and rendering in the main conversation across episodes. Delegate batch image generation and full-size visual review to an art subagent with a fresh context (`fork_context: false`). Calling ImageGen can store image data in the calling thread even when its final reply contains only a path.

- Group the work by scene or costume. Give the subagent the shared checkout path, scene or line IDs, visual intent, reference file paths and output directory. Have it open the references there, reuse matching art and inspect the resulting assets in its own thread. A review-only request uses existing files.
- Have the subagent return text with repository-relative paths, what it checked and any fixes needed by asset or line ID. Keep original images and base64 data out of that reply. When the user needs to judge a visual choice, link a small contact sheet or the specific frame. Show originals when requested.
- For work spanning several batches, keep a short handoff such as `draft/<story>/review-handoff/handoff.json`. List the script, workflow configuration, CG plan if used, current review files and the next unfinished asset or line. After an interruption, read the handoff and verify progress against the workflow's `state.json`. The same handoff works in a separate art conversation on the shared checkout when subagents are unavailable.

The user can run `/compact` to free active context in a long conversation. Earlier image records can still occupy disk space.

## Script and Asset Preparation

Confirm the exact requested draft exists and read it before adapting. Preserve dialogue and important exchanges when requested; there is no fixed 35–50-line target. Keep narration restrained according to the user's request. Read the whole exchange aloud before TTS. Keep the intent, response and character voice when smoothing stiff wording. Keep exact counts and times when the story depends on them. Preserve supplied names, forms of address, and self-references; Chinese subtitles should not accidentally retain Japanese nicknames or TTS tags.

Check local `characters/`, `backgrounds/`, and `scripts/background_catalog.json`. Use the user's curated reference audio, not an arbitrary alternative. The synthesizer chooses `reference.mp3` before `reference.wav`; flag ambiguity if the intended new reference is not the file that will be selected. Each voiced speaker needs a matching asset directory and nonempty `reference_jp.txt`. Use exact directory case: current trainer/narration assets commonly use `Trainer` and `Voice-over`, not an assumed lowercase alias. List backgrounds with:

```bash
.venv/bin/python scripts/director.py list-backgrounds
```

Use uniforms and original racing outfits where the scene supports them, keeping clothing and staging consistent within a continuous scene. Keep background and participant slots stable through multi-person exchanges; changing the speaking partner is not itself a scene change. Prepare suitable missing background assets when in scope, but do not substitute an unrelated location merely to get a render.

### Existing JSON Contract

Prefer a top-level object with `projectId`, `title`, and `lines`; existing `scenes[].lines` scripts remain supported. Each line uses:

- `id`: unique, stable logical ID. Never renumber existing lines after an insertion. Keep each line's audio path unique.
- `type`: `dialogue` or `narration`.
- `speakerId`: the real character directory ID, including case.
- `background`: catalog alias or supported local path.
- `characters`: visible sprites, with stable `slot` values `left`, `right`, `center_left`, `center_right`, or `center`; `spriteScale` is only for base framing.
- `audio`: output WAV path for any voiced line, including trainer/narration if appropriate.
- `spokenText`: actual Japanese TTS text, including intentional Fish style tags.
- `subtitleJa`, `subtitleZh`: clean bilingual display text; explicit line breaks are allowed.
- `showSpeaker: false`: when appropriate for trainer or other non-visual speakers.

New workflow projects use soft focus in a fixed two-shot. Keep both actors in their slots as brightness passes to the speaker. Narration retains the previous focus on the same stage.

When adapting a new draft, choose the beats where a speaker or listener visibly reacts. Run `director.py list-expressions --script <script>` to see which expressions exist for each exact on-screen pose. Put a cue such as `"expressions": {"rice_shower": "glance"}` on the line where she reacts. Repeat it on subsequent lines to hold the look. If the acting needs a missing expression, create it from that actor’s own costume art using `expression_pack.mjs init/prepare`, a reference-guided ImageGen edit, and `build`. Check the registered face and the two-shot at the switch. [Expression production guide](../../../docs/video-workflow.md#给其他角色做表情差分)

Give the character who reacts an optional `motion` or `emotionMark` on that line. A teasing question can use a gentle `sway`, a triumphant flourish a short `spin`. A listener caught pretending to cry can show `"emotionMark": {"type": "sweat", "startMs": 1580}` when the speaker offers a handkerchief. Time each cue to the voice or the ensuing pause. Ordinary dialogue can stay still. Scene-wide character defaults repeat on every line, so place these cues on the specific line. Section 7 of the workflow guide lists the motions, manga symbols and costume-relative placement controls.

Use optional line-level `cameraCuts` to cut from a two-shot to a meaningful prop or a listener while the same voice continues. Establish where the actors are, keep their screen direction, and use the reaction when the listener learns something. The crop applies to the displayed stage or event CG. Keep the detail readable above the subtitles and compare the stills on both sides of each cut. Section 8 of the workflow guide explains timing and how to hold a framing across lines.

```bash
.venv/bin/python scripts/video_workflow.py new-id --prefix story
```

Use the returned ID only for the inserted line. The tools reject duplicates but do not repair old builders that regenerate sequential IDs; preserve IDs when editing those builders too.

### Fish Speech Text

Keep emotion tags in `spokenText`, not subtitles. Do not manually add `<|speaker:0|>`; the client adds it. Prefer one or two tone tags:

| Intent | Example S2-Pro tag |
| --- | --- |
| Bright / cheerful | `[bright and cheerful tone]` |
| Cute delight | `[delighted][pitch up]` |
| Excited, without forced shouting | `[excited]` |
| Confident / teasing | `[confident]` / `[playful tone]` |
| Gentle | `[soft tone]` |
| Hurried / surprised | `[in a hurry tone]` / `[surprised][pitch up]` |

Avoid excessive volume tags. If delivery drifts, first remove extra tags or lower sampling relative to that attempt. Global `--fish-style` is a fallback when text lacks a leading tag; per-line `fishStyle`, `fishStyleTag`, and `fishStyleSyntax` remain supported. S2-Pro uses bracket syntax (`s2`); S1-mini may require `s1`. Do not assume all backends accept Fish-specific flags.

## New 4K60 Production

### 1. Establish One Production Configuration

Select the backend through `TTS_PROVIDER` in the repository `.env` or an explicit CLI flag; never infer it from a port. Honor the configured backend. Fish Speech is the preferred choice when no backend has been selected. Keep the backend, URL, model identity, generation parameters, and local/remote location consistent through production and rendering.

#### Environment Configuration and Remote GPU TTS

Read the TTS configuration without printing API keys. The shared defaults are read from the repository root `.env`, independent of the working directory. Explicit CLI flags override process environment variables, which override `.env`. Keep real server addresses and credentials in the ignored `.env`, not source code or copyable examples. Built-in URL defaults are loopback only.

```dotenv
TTS_ENABLED=true
TTS_PROVIDER=fishspeech
TTS_API_BASE_URL=http://127.0.0.1:8002
TTS_LOCATION=auto
TTS_MODEL=s2-pro
TTS_API_KEY=
TTS_LANGUAGE=ja
```

The URL above is a local example. For a remote GPU, use the user's configured remote URL in `.env`; do not overwrite it with localhost when following examples. `TTS_LOCATION=auto` treats explicit loopback URLs as local and other hosts as remote. **For an SSH tunnel/port forward to a remote GPU, set `TTS_LOCATION=remote` even if its URL is localhost.** `--tts-location remote` is also supported by workflow `init` and the renderer. This describes where inference runs; it is not a way to bypass resource checks for a local model.

The client attaches `TTS_API_KEY` as Bearer authorization to health, synthesis, and audio-download requests. Fish also accepts `FISH_TTS_API_KEY` as a fallback. Keys are read at runtime and are not saved in workflow files or audio receipts. Do not source or echo the entire `.env`. `TTS_ENABLED=false` blocks new synthesis but allows health checks, audits, retained audio, and rendering.

`TTS_MODEL` supplies the default model identity for receipts; it does not switch server weights. Fish's clone API detects language from the input text and has no `model` or `language` request field; `TTS_LANGUAGE=ja` does not translate text. Qwen maps `ja` to `Japanese`.

The examples below inherit `.env`. `workflow init` snapshots the resolved backend, URL, model and location (and Qwen language). Resumes use that saved configuration; changing `.env` does not redirect old workflows. For repair/audit, match the saved production backend/model/URL and arguments explicitly if the current environment differs. `repair create --config` records a baseline; `repair generate` still takes its own CLI/environment defaults. See the [workflow guide](../../../docs/video-workflow.md) for configuration details.

`--model-id` is an operator-declared checkpoint/version label, not automatic proof of the server's weights. Base it on the supplied launch configuration or known local setup. Keep it stable across resumes; update it when weights, server defaults, or relevant server implementation change. Do not invent a verified version when the model is unknown.

Check the selected service before sending generation requests, not merely to locate lines, audit files, preview, or resume an already-audio-complete render:

```bash
.venv/bin/python -m my_tts.cli fish health --timeout 10
```

For Qwen3-TTS use `qwen health`. For an existing production, check its saved URL rather than a changed `.env` default. A healthy service with `loaded=false` is reachable but not warmed up; first CUDA load/compile may take minutes. Allow `--timeout 900` for generation and wait for the current request instead of launching duplicate retries. Health may also stall during first initialization. Diagnose authentication, connectivity or server logs before requesting a restart; do not switch voices or shut down unrelated services. Health alone is not an inference test: when validating a new deployment, generate and download one short sample before batching. Token throughput is not end-to-end latency; upload, initialization and download time also matter.

Example configuration after creating `draft/endday_final_script.json` with project `EndDay_Final_4k60`:

```bash
.venv/bin/python scripts/video_workflow.py init \
  --script draft/endday_final_script.json --output draft/endday.workflow.json
```

These project/file names are examples, not targets to reuse for a different story. The model label comes from the configured `TTS_MODEL`. `init` refuses to overwrite an existing configuration; inspect and reuse/edit it for a resume. Its default `tts.args` are timeout 900, batch size 4, temperature 0.7, top-p 0.8, max-new-tokens 512. Fish S2-Pro usually benefits from batch size 2–4. Qwen supports its own language/sampling/subtalker flags. Adjust the configuration before generating; avoid changing global settings just to fix one line.

### 2. Generate Audio and Review QC

```bash
.venv/bin/python scripts/video_workflow.py run --config draft/endday.workflow.json --until audio
```

This generates missing audio using fingerprint-aware reuse and runs existing objective checks plus offline RoleTone. Reports are under `draft/endday.workflow.work/audio_qc/`, not the standalone `audio_qc.py` default directory. Read both `qc_report.json` and `retry_plan.json`.

`run` stopping at a review gate is expected, not a failure or completion of the requested MP4. Review scores, objective errors, durations, reference selection, and the flagged lines; listen when available/needed. Short clips can produce unreliable low RoleTone scores: do not regenerate solely on a low short-clip score, or claim to have listened when only inspecting measurements. Use the selective repair path below for genuinely bad audio. Start with one or two targeted attempts; if still unresolved, report the specific lines and seek direction instead of retrying indefinitely or lowering scoring rules.

```bash
.venv/bin/python scripts/video_workflow.py approve --config draft/endday.workflow.json --stage audio
```

`approve` records a completed review; it does not perform one. Within an authorized end-to-end production task, the Agent can complete the relevant checks and record approval, then continue without asking for an extra user confirmation at every stage. If the user explicitly wants to listen first, honor that pause. Use `--accept-warnings` only after assessing the actual warnings and documenting why they are acceptable. Objective errors or failed RoleTone scoring must be resolved; the tool will not approve them.

### 3. Build, Check Subtitles, and Inspect Key Frames

```bash
.venv/bin/python scripts/video_workflow.py run --config draft/endday.workflow.json --until preview
```

This runs Director at 3840×2160 with a 100 ms sentence gap, measures the shared subtitle component in Chromium, and renders serial previews of first/middle/last lines, layout changes, and subtitle warnings. For batch review, give the [art subagent](#image-work-in-a-separate-thread) the workflow's `subtitles.json` and `stills/preview.json` to locate and inspect the actual frames. Warnings include overflow, short final rows, excess height/rows, Chinese text containing kana, and possible TTS tags. They are review hints, not automatic translation/line-break edits.

Check backgrounds, costume/slot continuity, character cropping, subtitle names and line breaks. Compare visible foot contact and shot size between actors who share a ground plane. Match visible posture to the narrated action. Place CG entry and exit around the depicted action, then check the hold against the actual dialogue. For gesture lines, inspect the additional stills at rest, at the motion extremes and back at rest. Inspect the mark hold in its camera framing. Adjust tear placement to the lower eyelid for each outfit as needed. Check headroom, planted feet and foreground overlap, then play the key beat with its voice to check timing. If only subtitles need edits, update the main script and rerun this stage; this does not invalidate TTS. Director incrementally reuses images/audio, and the workflow invalidates changed visual approvals. Do not hand-edit cached timeline or review hashes to bypass a check.

```bash
.venv/bin/python scripts/video_workflow.py approve --config draft/endday.workflow.json --stage visual
```

Use `--accept-warnings` only after inspecting flagged frames that are intentionally retained. Do not overwrite the workflow-owned report or preview directory with unrelated manual checks; those files are hash-bound to approval. Put additional ad hoc previews in a separate output directory.

### 4. Render and Verify

```bash
.venv/bin/python scripts/video_workflow.py run --config draft/endday.workflow.json --until render
```

With both reviews current, this delegates to `scripts/render_4k60.sh`. Do not report success merely because `run` exited with code 0: it may have stopped at a gate. Require successful final render/media verification and identify the actual MP4 delivered.

The wrapper owns the repository render lock, minimal one-time bundle, static-frame reuse, one-time timeline audio assembly, signed chunk resume, final mux/decode checks, and safety gates. Do not create another final-render/assembly implementation.

## Locating and Selectively Repairing Audio

Read the repair examples and limitations in [the workflow guide](../../../docs/video-workflow.md) for this mode. Locate before selecting targets:

```bash
.venv/bin/python scripts/video_workflow.py locate \
  --script draft/endday_final_script.json --at 01:23.5 \
  --qc-report draft/endday.workflow.work/audio_qc/qc_report.json
```

Timestamps include the default one-second title intro. An old MP4 needs its matching timeline (`--timeline` if necessary). `--text`, `--line-id`, and `--speaker-id` are alternatives; a single match can be exported with `--video ... --clip ...`. Inspect stale-report indicators rather than treating an old pass score as current.

```bash
.venv/bin/python scripts/video_workflow.py repair create \
  --script draft/endday_final_script.json --config draft/endday.workflow.json \
  --line-id kb001 --work-dir draft/endday_retry_01
.venv/bin/python scripts/video_workflow.py repair generate --work-dir draft/endday_retry_01 -- \
  --timeout 900 --batch-size 4 --temperature 0.7 --top-p 0.8 --max-new-tokens 512
.venv/bin/python scripts/video_workflow.py repair compare --work-dir draft/endday_retry_01
```

Use `--speaker-id` instead of `--line-id` for a character-wide voice replacement; update the intended reference before creating the repair. Add `--patch draft/fixes.json` to `create` for an ID-to-edits object containing changed `spokenText`, supported style fields, or matching subtitles. Keep original script/WAVs unchanged during candidate preparation and comparison. Review `draft/endday_retry_01/candidates/comparison_report.json`, then:

```bash
.venv/bin/python scripts/video_workflow.py repair apply --work-dir draft/endday_retry_01
```

Only approved replacements update the original WAVs and corresponding script edits, with backups and receipts preserved. The original production request and actual retry settings are both recorded for accepted candidates. Pass the production `--config` especially for legacy audio without receipts. Confirm the report's applied count; a high-scoring original may cause a new candidate to be kept rather than applied. Do not silently override this policy or pretend a requested content correction was applied when it was not.

Use a new repair directory for another attempt or when bound inputs change. If the production configuration/backend/model changes, restart the repair with that configuration rather than mixing unrecorded defaults. Rerun the production workflow after application so audio QC, duration-dependent timing, and visuals are current. Restart local TTS first if an earlier final render stopped it; remote TTS is left running.

## Fingerprints and Existing Productions

Each new WAV receives a `.wav.tts.json` receipt. File existence alone is not enough to reuse audio. Audit with the same backend/model and complete production arguments (including request mode and batch size):

```bash
.venv/bin/python scripts/synthesize_script.py \
  --script draft/endday_final_script.json \
  --timeout 900 --batch-size 4 --temperature 0.7 --top-p 0.8 --max-new-tokens 512 \
  --audit --audit-output draft/endday_audio_audit.json
```

Check the report; `--audit` is read-only for audio and does not fail its exit code just because stale entries exist.

- `fresh` / `accepted`: reusable for the current request. Accepted retries retain their actual generation provenance.
- `missing`: synthesize the missing line normally.
- `unverified`: old audio or incomplete generation identity. Do not fake a verified receipt. When the user has asked to keep existing audio, explicitly add `--reuse-unverified` to the configuration's `tts.args`, explain this limitation, and retain the files. Otherwise establish that decision before continuing; do not regenerate the entire legacy project merely to create receipts.
- `stale` / `modified`: inputs or WAV bytes changed. Investigate/selectively repair. `--reuse-unverified` cannot bypass these states; do not delete receipts or use whole-project `--overwrite` to suppress the error.

Changing only `subtitleJa`, `subtitleZh`, or other display fields does not invalidate voice generation. Changing `spokenText`, the selected reference audio/text, model identity, or synthesis settings does. Preserve unrelated WAVs when repairing a subset. Direct `--overwrite` is a deliberate replacement, not the normal recovery path; prefer candidates and reviewed application.

## Targeted Visual Work and Render Recovery

For subtitle/asset-only work, use the existing script and low-level Director plus the fixed review tools; do not force a legacy audio migration or new TTS run just to change captions:

```bash
.venv/bin/python scripts/director.py build \
  --script draft/endday_final_script.json --project EndDay_Final_4k60 \
  --width 3840 --height 2160 --line-gap-ms 100
.venv/bin/python scripts/video_workflow.py subtitles \
  --script draft/endday_final_script.json --project EndDay_Final_4k60 \
  --output draft/endday_subtitles.json
.venv/bin/python scripts/video_workflow.py preview \
  --script draft/endday_final_script.json --project EndDay_Final_4k60 \
  --line-id kb001 --output draft/endday_extra_stills
```

The preview tool computes 60fps/intro-adjusted frames and bundles only the selected project. Render stills serially. A global Remotion subtitle style change needs new preflight/stills/render, but not TTS or Director unless script/baked content also changed. Director owns `.director-manifest.json`; do not force `--overwrite` for ordinary incremental updates.

After required review, or to resume an interrupted render with already-validated content:

```bash
scripts/render_4k60.sh --project EndDay_Final_4k60
```

Prefer `video_workflow.py run --config ... --until render` to preserve the saved backend/URL/location. The direct wrapper example inherits the current `.env`; pass the saved values explicitly if they differ. No TTS restart is needed just to resume matching render chunks: local connection refusal is handled by the wrapper, and remote TTS is not contacted at all. Workflow configuration currently targets 4K60/100 ms gaps; for explicitly different dimensions/gaps use the appropriate existing lower-level tools, not a fictitious workflow flag. For 1080p Director use `--width 1920 --height 1080`; final 4K60 always uses the unified wrapper.

### Non-negotiable Render Safety

- Do not shut down local TTS while synthesis, QC, or retry work remains. Never infer the backend from a port.
- **Remote TTS stays running.** Rendering uses local audio files; do not send health/shutdown requests to the remote GPU, wait for its listener to disappear, or require it to be online for a render/resume. This also applies to tunnels explicitly marked `remote`.
- For local TTS, the wrapper checks the selected loopback backend, requests graceful shutdown, verifies `server_stopped: true` and that its listener is gone. Only connection-refused means already stopped. A timeout, old shutdown `404`, missing confirmation, or live listener is a real blocker; diagnose the selected local service, never use broad `pkill`.
- Require valid local `memory_pressure -Q` before/after the TTS gate and at least 40% free pressure for one worker, plus 10 percentage points per extra active worker; require 20 GiB scratch per outer job on both temp/output volumes. These gates apply equally with remote TTS. GPU inference speed does not justify increasing local render concurrency.
- Default to one outer job and one inner render worker. If the user asks for parallel chunks and gates pass, start with two outer jobs using the existing renderer options; do not launch parallel 4K still/render processes ad hoc.
- Keep Remotion's 30fps preview fallback. Final and fixed-tool stills explicitly use `renderFps: 60`; composition IDs replace unsupported project characters such as underscores with hyphens.

For recovery, rerun the last relevant fixed stage with unchanged parameters. Do not treat review gates as errors, change thresholds to manufacture a pass, or announce a finished MP4 before final verification.
