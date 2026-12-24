# Studio Faedah Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent_driven_development or executing_plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build Studio Faedah v1 end to end in Studio Kita: YouTube kajian link → approved faedah → ideas → approved storyboard → clean animation → VPS final render with original audio, exact subtitle, source credit, and intro/outro transitions.

**Architecture:** New `src/studio-faedah.ts` owns Faedah state/UI and reuses account dropdown, style catalog, font panel, Hasil media/progress, readiness, and VPS panel through exported helpers from `src/studio.ts`, with Faedah-specific style/font preferences. Analysis/ideas/storyboard/generate are structured commands to the selected Muse account via existing `send_direct_message`; replies are parsed as JSON with one repair retry and manual-editor fallback. A new Rust backend command renders the final on InstaBox VPS: original audio segment (yt-dlp on VPS or manual upload), silence shortening, ASS subtitle/title/credit, deterministic transitions, MP4 download.

**Tech Stack:** Tauri 2, vanilla TypeScript + Vite, Rust backend, InstaBox API, FFmpeg/libass on VPS, localStorage job history.

**Spec:** `docs/superpowers/specs/2026-12-24-studio-faedah-design.md`

## Global Constraints

- Bahasa Indonesia UI; no leftover Mandarin in new surfaces.
- Multi-account Muse MV 2.0 only; no external model API, credits, coin, music.
- Exact quote/meaning approval gate before ideas; storyboard approval gate before generate.
- Final audio is original kajian audio; never substitute synthetic narration silently.
- Faceless; no depiction of Prophet/companions; no free-drawn sacred text in generated visual.
- Lightweight RAM; heavy render on VPS; preview fidelity for style/font/transition.
- Every new Tauri command registered in lib.rs, build.rs APP_COMMANDS, capabilities, and permission TOMLs.
- Honest status: estimated progress labelled, refusal only explicit, unverified transcript marked manual-check.

## Review Focus

- Malformed/non-JSON account replies → one repair retry, then manual editor, no auto-advance.
- YouTube caption/audio unavailable or restricted → honest failure + manual audio upload, approved work preserved.
- Long silences → trim only >0.9s to ~0.35s, subtitle timing remapped, no words cut.
- Visual duration mismatch → speed 0.75x–1.33x, hold ≤3s or trim tail, warn beyond 35% difference.
- Editing approved quote/idea/style → correct invalidation without deleting reusable work.

---

### Task 1: Faedah tab, state, hero, Hasil shell

**Files:** Create `src/studio-faedah.ts`; modify `src/main.ts`, `src/studio.ts` (exports), `src/studio.css`, `src/locales/id.ts`.

- [ ] Add desktop tab `faedah` after Affiliate; render/bind Faedah stage.
- [ ] Faedah job/prefs types + localStorage persistence, separate style/font prefs.
- [ ] Hero, Kajian & Faedah panel, Hasil panel reusing media/progress/download.
- [ ] Verify `npm run build`; commit.

### Task 2: Analysis, candidates, approval gate

**Files:** Modify `src/studio-faedah.ts`, `src/locales/id.ts`; test parser logic with a temporary harness.

- [ ] Link/theme/duration/ratio/account form; structured JSON analysis command.
- [ ] Parse candidates; one repair retry; manual editor fallback.
- [ ] Candidate cards: quote, meaning, timestamps, confidence, source; edit + approve.
- [ ] Caption-verification status field; manual-check marking.
- [ ] Verify build + parser tests; commit.

### Task 3: Ide Adegan + Storyboard

**Files:** Modify `src/studio-faedah.ts`, `src/studio.css`, `src/locales/id.ts`.

- [ ] 3 groups × 3 ideas via structured command; select/combine note.
- [ ] Editable storyboard scenes timed to quote; approval gate.
- [ ] Invalidation rules for quote/idea edits.
- [ ] Verify build; commit.

### Task 4: Style catalog, subtitle, transitions, generate

**Files:** Modify `src/studio-faedah.ts`, `src/studio.ts`, `src/studio.css`, `src/locales/id.ts`.

- [ ] Reuse 50-style catalog + Style Font with Faedah-separate prefs.
- [ ] Transition panel: intro/outro choices, animated previews, duration.
- [ ] Clean-visual generate command, job sync, readiness, Hasil preview/download.
- [ ] Verify build; commit.

### Task 5: VPS final render backend

**Files:** Create/modify `src-tauri/src/faedah_render.rs` (or extend `vps_workbench.rs`), `src-tauri/src/lib.rs`, `src-tauri/build.rs`, `src-tauri/capabilities/manager.json`, permission TOMLs, `src/studio-faedah.ts`, `src/vps.ts` if needed.

- [ ] Command: visual source + quote/timestamps + subtitle/title/credit + transitions + manual audio optional.
- [ ] VPS: yt-dlp segment or manual audio, silence trim + time remap, ASS subtitle, transitions, loudnorm, MP4.
- [ ] Download final to Downloads/Studio Kita; return path/size/log; cleanup VPS folder.
- [ ] ACL registration complete; frontend build passes; Rust compile left to GitHub Windows build if cargo unavailable.
- [ ] Commit.

### Task 6: Audit and handoff

- [ ] Audit scroll, buttons, language, theme, preview fidelity, duplicate-generate guard, persistence.
- [ ] `npm run build`, `git diff --check`, logic tests for parser/silence/subtitle timing.
- [ ] Report honestly what Windows/VPS live test must still prove; do not upload/build installer without Andro saying so.
