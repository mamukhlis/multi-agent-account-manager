# ArboTTS Voice Preview Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent_driven_development or executing_plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ganti preview suara Windows di Style Storytelling dengan ArboTTS Nina/Omar yang diunduh saat pertama dipakai.

**Architecture:** Backend Tauri mengunduh runtime Piper Windows dan model ArboTTS pilihan ke folder data aplikasi, memverifikasi SHA-256, menjalankan Piper sebagai proses singkat untuk membuat WAV preview, lalu frontend memutar WAV itu. Frontend menyimpan pilihan suara dan menyebutnya dalam arahan generate.

**Tech Stack:** Tauri 2, Rust, reqwest, zip, sha2, TypeScript, Piper, ArboTTS ONNX.

**Spec:** `docs/superpowers/specs/2026-12-23-arbotts-voice-preview-design.md`

## Global Constraints

- Installer tetap ringan; unduhan hanya saat preview pertama.
- RAM ringan; tidak ada model yang tinggal di memori aplikasi.
- UI Bahasa Indonesia dan preview menunjukkan suara sebenarnya.
- Suara akhir video belum dijanjikan persis ArboTTS.

## Review Focus

- Unduhan terputus/rusak tidak boleh dianggap terpasang.
- Hash tidak cocok harus menolak file.
- Ekstraksi zip tidak boleh menulis keluar folder tujuan.
- Preview kedua tidak mengunduh ulang.
- Ganti Nina/Omar hanya mengunduh suara yang belum ada.

---

### Task 1: Verifikasi runtime dan model

**Files:**
- Test: unduhan resmi Piper dan model ArboTTS lokal

- [ ] Ambil metadata asset resmi dan SHA-256.
- [ ] Jalankan Piper dengan model Nina dan Omar untuk kalimat preview.
- [ ] Pastikan WAV valid dan catat ukuran/durasi.

### Task 2: Backend ArboTTS

**Files:**
- Create: `src-tauri/src/arbo_tts.rs`
- Modify: `src-tauri/src/lib.rs`, `src-tauri/build.rs`, `src-tauri/capabilities/manager.json`
- Create: permission TOML untuk command baru

**Interfaces:**
- Produces: `arbo_tts_status()`, `arbo_tts_preview(request)` dengan WAV base64 dan status unduhan.

- [ ] Tulis tes unit untuk pilihan suara, hash, dan jalur aman.
- [ ] Implementasikan unduh atomik + verifikasi + ekstraksi aman.
- [ ] Jalankan Piper dengan timeout dan kembalikan WAV.

### Task 3: Frontend Storytelling

**Files:**
- Modify: `src/studio-storytelling.ts`, `src/studio.ts`, `src/locales/id.ts`, `src/studio.css`

**Interfaces:**
- Consumes: command backend Task 2.
- Produces: pilihan Nina/Omar persisten dan preview audio ArboTTS.

- [ ] Tambah pilihan suara dan status unduhan/terpasang.
- [ ] Ganti `speechSynthesis` dengan audio WAV dari backend.
- [ ] Simpan suara di job dan sebut dalam arahan generate.

### Task 4: Verifikasi dan commit

- [ ] Jalankan tes backend yang tersedia dan `npm run build`.
- [ ] Periksa diff, commit lokal, laporkan batas verifikasi Windows.
