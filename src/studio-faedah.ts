// Studio Faedah — Short/Reels dari cuplikan faedah kajian.
//
// Alur: link YouTube kajian → kandidat faedah (kutipan persis + makna +
// timestamp) disetujui Andro → Ide Adegan (sesuai/kreatif/outstanding) →
// storyboard disetujui → animasi bersih faceless dari akun MV 2.0 →
// render final di Meja Kerja VPS dengan audio asli kajian, subtitle
// persis, kredit sumber, dan transisi intro/outro deterministik.
//
// Preferensi style/font Faedah terpisah dari Studio Utama/Affiliate.
// Riwayat job terpisah (localStorage `studio_faedah_jobs_v1`).
import { invoke } from "@tauri-apps/api/core";
import { escapeHtml, t, tBackend } from "./i18n";
import type {
  DirectApprovalRequest,
  GroupMediaAttachment,
  ManagerSnapshot,
} from "./types";
import {
  RATIOS,
  accountDisplayName,
  accountStatusText,
  ensureFontPreviewLoaded,
  ensureReadinessSeeded,
  hasVideoMedia,
  jobProgressHtml,
  mediaHtml,
  mergeMedia,
  modelFieldHtml,
  museAccounts,
  readinessWarningHtml,
  selectedAccountUuid,
  setSelectedAccountUuid,
  statusLabel,
  studioThemeMode,
  themeStyleAttr,
  type StudioHost,
  type StudioJobStatus,
} from "./studio";
import { collectJobMessages } from "./job-progress";
import { bindVpsEvents, pickVideoMedia, vpsConnected, vpsConnection, vpsPanelHtml } from "./vps";
import { isVideoStillSettling, observeJobOutcome, readinessFor } from "./video-readiness";
import { STUDIO_STYLES, STUDIO_STYLE_GROUPS } from "./studio-styles";
import {
  FONT_PALETTES,
  FONT_PRESETS,
  fontPaletteById,
  fontPresetById,
  recommendFontForStyle,
  type FontPalette,
  type FontPreset,
} from "./studio-fonts";
import {
  FAEDAH_TRANSITIONS,
  buildSubtitleCues,
  formatTimestamp,
  isYouTubeUrl,
  parseCandidates,
  parseIdeas,
  parseStoryboard,
  parseTimestamp,
  type FaedahCandidate,
  type FaedahIdea,
  type FaedahScene,
  type FaedahTransitionId,
} from "./faedah-logic";

type Stage = "analisis" | "ide" | "storyboard" | "generate" | "render";

interface FaedahJob {
  id: string;
  createdAtMs: number;
  youtubeUrl: string;
  theme: string;
  targetDurationSec: number;
  ratio: string;
  manualTranscript: string;
  candidates: FaedahCandidate[];
  selectedCandidate: number;
  faedahApproved: boolean;
  ideas: FaedahIdea[];
  selectedIdea: number;
  ideaNote: string;
  ideasStale: boolean;
  scenes: FaedahScene[];
  storyboardApproved: boolean;
  storyboardStale: boolean;
  title: string;
  sourceCredit: string;
  rightsConfirmed: boolean;
  manualAudioName: string;
  // Generate visual bersih (pola job studio lain).
  accountUuid: string;
  accountName: string;
  stageAccounts: Partial<Record<Stage, string>>;
  status: StudioJobStatus;
  assistantMsgId: string | null;
  stageLabel?: string | null;
  replyText: string;
  error: string | null;
  media: GroupMediaAttachment[];
  approval: DirectApprovalRequest | null;
  approvalMsgId?: string | null;
  approvalStage?: Stage | null;
  baseMedia?: GroupMediaAttachment[];
  continueCount?: number;
  lastDispatchAtMs?: number;
  generatedStyleName: string;
  renderStatus: "belum" | "berjalan" | "selesai" | "gagal";
  renderError: string;
  finalPath: string;
  finalName: string;
  renderLog: string;
  renderWarnings: string[];
}

interface FaedahPrefs {
  styleName: string;
  fontMode: "rekomendasi" | "manual";
  fontPresetId: string;
  fontPaletteId: string;
  customAccent: string;
  introTransition: FaedahTransitionId;
  outroTransition: FaedahTransitionId;
  transitionDurationSec: number;
}

const JOBS_KEY = "studio_faedah_jobs_v1";
const PREFS_KEY = "studio_faedah_prefs_v1";
const MAX_JOBS = 40;
const MAX_MANUAL_AUDIO_BYTES = 50 * 1024 * 1024;

function loadPrefs(): FaedahPrefs {
  const fallback: FaedahPrefs = {
    styleName: "",
    fontMode: "rekomendasi",
    fontPresetId: "broadcast-biru",
    fontPaletteId: "biru-broadcast",
    customAccent: "",
    introTransition: "fade",
    outroTransition: "fade",
    transitionDurationSec: 0.7,
  };
  try {
    const parsed = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") as Partial<FaedahPrefs>;
    const transition = (v: unknown, d: FaedahTransitionId) =>
      FAEDAH_TRANSITIONS.some((x) => x.id === v) ? (v as FaedahTransitionId) : d;
    return {
      styleName: typeof parsed.styleName === "string" ? parsed.styleName : "",
      fontMode: parsed.fontMode === "manual" ? "manual" : "rekomendasi",
      fontPresetId: fontPresetById(String(parsed.fontPresetId ?? "")).id,
      fontPaletteId: fontPaletteById(String(parsed.fontPaletteId ?? "")).id,
      customAccent:
        typeof parsed.customAccent === "string" && /^#[0-9a-f]{6}$/i.test(parsed.customAccent)
          ? parsed.customAccent
          : "",
      introTransition: transition(parsed.introTransition, "fade"),
      outroTransition: transition(parsed.outroTransition, "fade"),
      transitionDurationSec: [0.4, 0.7, 1].includes(Number(parsed.transitionDurationSec))
        ? Number(parsed.transitionDurationSec)
        : 0.7,
    };
  } catch {
    return fallback;
  }
}

const prefs = loadPrefs();
let jobs: FaedahJob[] = loadJobs();
let currentJobId = jobs[0]?.id ?? "";
let formError = "";
let busyStage: Stage | "" = "";
let styleSearch = "";
let styleGroupFilter = "";
let fontRoleFilter = "";
// Draft form kajian (sebelum job dibuat).
let draftUrl = "";
let draftTheme = "";
let draftDuration = 45;
let draftRatio = "9:16";
let draftTranscript = "";
/** Hasil mentah akun yang gagal diurai, untuk editor manual per tahap. */
let manualRaw: Partial<Record<Stage, string>> = {};
/** File audio manual hanya di memori sesi ini (tidak masuk localStorage). */
const manualAudioFiles = new Map<string, File>();

function loadJobs(): FaedahJob[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(JOBS_KEY) ?? "[]") as FaedahJob[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((j) => j && typeof j.id === "string")
      .map((j) => ({
        ...j,
        candidates: Array.isArray(j.candidates) ? j.candidates : [],
        ideas: Array.isArray(j.ideas) ? j.ideas : [],
        scenes: Array.isArray(j.scenes) ? j.scenes : [],
        media: Array.isArray(j.media) ? j.media : [],
        renderWarnings: Array.isArray(j.renderWarnings) ? j.renderWarnings : [],
        stageAccounts: j.stageAccounts ?? {},
        status:
          j.status === "selesai" && !hasVideoMedia(j.media ?? [])
            ? ("belum_video" as StudioJobStatus)
            : j.status,
        renderStatus: j.renderStatus === "berjalan" ? "belum" : j.renderStatus ?? "belum",
      }))
      .slice(0, MAX_JOBS);
  } catch {
    return [];
  }
}

function saveJobs(): void {
  try {
    localStorage.setItem(JOBS_KEY, JSON.stringify(jobs.slice(0, MAX_JOBS)));
  } catch {
    // Riwayat lokal gagal disimpan — abaikan.
  }
}

function savePrefs(): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Abaikan.
  }
}

function currentJob(): FaedahJob | null {
  return jobs.find((j) => j.id === currentJobId) ?? jobs[0] ?? null;
}

function selectedStyle() {
  return STUDIO_STYLES.find((s) => s.name === prefs.styleName) ?? null;
}

function fontPreset(): FontPreset {
  return fontPresetById(prefs.fontPresetId);
}

function fontPalette(): FontPalette {
  const base = fontPaletteById(prefs.fontPaletteId);
  return prefs.customAccent ? { ...base, accent: prefs.customAccent } : base;
}

function applyFontRecommendation(): void {
  const style = selectedStyle();
  const rec = recommendFontForStyle(style?.name ?? "", style?.group ?? "");
  prefs.fontPresetId = rec.presetId;
  prefs.fontPaletteId = rec.paletteId;
  prefs.customAccent = "";
}

if (prefs.fontMode === "rekomendasi") applyFontRecommendation();

function candidateOf(job: FaedahJob | null): FaedahCandidate | null {
  return job?.candidates[job.selectedCandidate] ?? null;
}

function ideaOf(job: FaedahJob): FaedahIdea | null {
  return job.ideas[job.selectedIdea] ?? null;
}

function newJob(): FaedahJob {
  return {
    id: `faedah-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    createdAtMs: Date.now(),
    youtubeUrl: draftUrl.trim(),
    theme: draftTheme.trim(),
    targetDurationSec: draftDuration,
    ratio: draftRatio,
    manualTranscript: draftTranscript.trim(),
    candidates: [],
    selectedCandidate: 0,
    faedahApproved: false,
    ideas: [],
    selectedIdea: 0,
    ideaNote: "",
    ideasStale: false,
    scenes: [],
    storyboardApproved: false,
    storyboardStale: false,
    title: "",
    sourceCredit: "",
    rightsConfirmed: false,
    manualAudioName: "",
    accountUuid: "",
    accountName: "",
    stageAccounts: {},
    status: "belum_video",
    assistantMsgId: null,
    replyText: "",
    error: null,
    media: [],
    approval: null,
    generatedStyleName: "",
    renderStatus: "belum",
    renderError: "",
    finalPath: "",
    finalName: "",
    renderLog: "",
    renderWarnings: [],
  };
}

// ---------------------------------------------------------------------------
// Sinkronisasi generate visual bersih (pola Studio Utama/Affiliate).
// ---------------------------------------------------------------------------

export function syncFaedahJobs(state: ManagerSnapshot): void {
  let changed = false;
  for (const job of jobs) {
    if (!job.assistantMsgId || !job.accountUuid) continue;
    if (job.status === "selesai" && hasVideoMedia(job.media)) continue;
    const chat = (state.cueDirectChats ?? []).find(
      (c) => (c.providerId ?? "cue") === "muse" && c.accountUuid === job.accountUuid
    );
    if (!chat) continue;
    const seen = new Set<string>();
    const all = [...chat.messages, ...(chat.archivedTopics?.flatMap((x) => x.messages) ?? [])]
      .filter((m) => (seen.has(m.id) ? false : (seen.add(m.id), true)))
      .sort((a, b) => a.createdAtMs - b.createdAtMs);
    const dispatchAtMs = job.lastDispatchAtMs ?? job.createdAtMs;
    const nextDispatchAtMs = jobs
      .filter(
        (o) =>
          o.id !== job.id &&
          o.accountUuid === job.accountUuid &&
          (o.lastDispatchAtMs ?? o.createdAtMs) > dispatchAtMs
      )
      .map((o) => o.lastDispatchAtMs ?? o.createdAtMs)
      .sort((a, b) => a - b)[0];
    const turn = collectJobMessages(all, job.assistantMsgId, dispatchAtMs, nextDispatchAtMs);
    if (!turn.length) continue;
    const latest = turn[turn.length - 1];
    const approvalMsg = turn.find((m) => m.status === "waiting_approval");
    const nextMedia = mergeMedia(job.baseMedia ?? [], turn.flatMap((m) => m.media ?? []));
    // Media final render tetap di depan, tidak tertimpa sinkronisasi.
    const finalMedia = job.media.filter((m) => m.name === job.finalName && job.finalName);
    const merged = mergeMedia(finalMedia, nextMedia);
    const nextReply = [...turn].reverse().find((m) => (m.content ?? "").trim())?.content ?? "";
    const nextApproval = approvalMsg?.pendingApproval ?? null;
    const nextStatus: StudioJobStatus = approvalMsg
      ? "menunggu_persetujuan"
      : hasVideoMedia(nextMedia)
        ? "selesai"
        : latest.status === "needs_auth"
          ? "perlu_login"
          : latest.status === "error"
            ? "gagal"
            : latest.status === "done"
              ? isVideoStillSettling({
                    dispatchAtMs,
                    latestAssistantAtMs: latest.createdAtMs,
                    replyText: nextReply,
                    error: latest.error ?? null,
                  })
                ? "berjalan"
                : "belum_video"
              : "berjalan";
    if (
      job.status !== nextStatus ||
      job.replyText !== nextReply ||
      job.error !== (latest.error ?? null) ||
      JSON.stringify(job.media) !== JSON.stringify(merged) ||
      JSON.stringify(job.approval) !== JSON.stringify(nextApproval) ||
      job.stageLabel !== (latest.stageLabel ?? null)
    ) {
      job.status = nextStatus;
      job.stageLabel = latest.stageLabel ?? null;
      job.replyText = nextReply;
      job.error = latest.error ?? null;
      job.media = merged;
      job.approval = nextApproval;
      job.approvalMsgId = approvalMsg?.id ?? null;
      job.approvalStage = approvalMsg ? "generate" : null;
      changed = true;
    }
  }
  if (changed) saveJobs();
  ensureReadinessSeeded();
  for (const job of jobs) {
    // Hanya job yang benar-benar sudah dispatch generate yang boleh
    // memengaruhi kesiapan video akun; tahap analisis/ide/storyboard bukan.
    if (job.accountUuid && job.assistantMsgId) {
      observeJobOutcome({ ...job, hasVideo: hasVideoMedia(job.media) }, "faedah");
    }
  }
}

// ---------------------------------------------------------------------------
// Perintah terstruktur ke akun Muse terpilih + polling balasan.
// ---------------------------------------------------------------------------

function chatMessages(state: ManagerSnapshot, accountUuid: string) {
  const chat = (state.cueDirectChats ?? []).find(
    (c) => (c.providerId ?? "cue") === "muse" && c.accountUuid === accountUuid
  );
  const seen = new Set<string>();
  return [...(chat?.messages ?? []), ...(chat?.archivedTopics?.flatMap((x) => x.messages) ?? [])]
    .filter((m) => (seen.has(m.id) ? false : (seen.add(m.id), true)))
    .sort((a, b) => a.createdAtMs - b.createdAtMs);
}

async function dispatchToAccount(
  state: ManagerSnapshot,
  host: StudioHost,
  accountUuid: string,
  content: string
): Promise<string> {
  const known = new Set(chatMessages(state, accountUuid).map((m) => m.id));
  const next = await invoke<ManagerSnapshot>("send_direct_message", {
    providerId: "muse",
    uuid: accountUuid,
    content,
  });
  host.applySnapshot(next);
  const assistant = [...chatMessages(next, accountUuid)]
    .reverse()
    .find((m) => m.role === "assistant" && !known.has(m.id));
  if (!assistant) {
    throw new Error(t("The command was sent but its reply could not be tracked. Check the account chat."));
  }
  return assistant.id;
}

/**
 * Tunggu balasan tahap analisis/ide/storyboard selesai. Persetujuan
 * sistem tidak pernah dijawab otomatis: disimpan di job untuk tombol
 * Andro, lalu polling dilanjutkan sesudah ia memutuskan.
 */
async function waitForReply(
  host: StudioHost,
  job: FaedahJob,
  stage: Stage,
  accountUuid: string,
  assistantMsgId: string
): Promise<string> {
  for (let attempt = 0; attempt < 200; attempt++) {
    const state = await invoke<ManagerSnapshot>("get_manager_state");
    host.applySnapshot(state);
    const turn = collectJobMessages(
      chatMessages(state, accountUuid),
      assistantMsgId,
      Date.now() - 2 * 60 * 60 * 1000
    );
    const approvalMsg = turn.find((m) => m.status === "waiting_approval");
    if (approvalMsg?.pendingApproval) {
      job.approval = approvalMsg.pendingApproval;
      job.approvalMsgId = approvalMsg.id;
      job.approvalStage = stage;
      job.accountUuid = accountUuid;
      saveJobs();
      host.rerender();
      throw new Error(t("Waiting for your approval in this panel."));
    }
    const latest = turn[turn.length - 1];
    if (latest) {
      if (latest.status === "done") {
        const text = [...turn].reverse().find((m) => (m.content ?? "").trim())?.content ?? "";
        if (text.trim()) return text;
      }
      if (latest.status === "error") {
        throw new Error(latest.error || t("The target account stopped with an error."));
      }
      if (latest.status === "needs_auth") {
        throw new Error(t("The target account needs to log in again."));
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
  throw new Error(t("The target account is taking too long. Check its main chat, then try again."));
}

async function runStructuredStage<T>(
  state: ManagerSnapshot,
  host: StudioHost,
  job: FaedahJob,
  stage: Stage,
  accountUuid: string,
  command: string,
  parse: (text: string) => T | null,
  schemaHint: string
): Promise<T | null> {
  const msgId = await dispatchToAccount(state, host, accountUuid, command);
  const reply = await waitForReply(host, job, stage, accountUuid, msgId);
  const parsed = parse(reply);
  if (parsed) return parsed;
  // Satu kali retry perbaikan format ke akun yang sama.
  const repair = [
    "Balasanmu sebelumnya belum sesuai format JSON yang diminta.",
    `Perbaiki dan kirim ulang HANYA JSON valid dengan skema: ${schemaHint}`,
    "Jangan menambah penjelasan di luar JSON. Isi datanya pertahankan dari balasan sebelumnya; jangan mengarang data baru.",
    "",
    "BALASAN SEBELUMNYA:",
    reply.slice(0, 12000),
  ].join("\n");
  const repairMsgId = await dispatchToAccount(state, host, accountUuid, repair);
  const repairReply = await waitForReply(host, job, stage, accountUuid, repairMsgId);
  const reparsed = parse(repairReply);
  if (reparsed) return reparsed;
  manualRaw[stage] = repairReply;
  formError = t(
    "The account reply could not be read as structured data. Fix it in the manual editor below, then press Read again."
  );
  return null;
}

function selectedAccount(state: ManagerSnapshot) {
  const uuid = selectedAccountUuid(state);
  return museAccounts(state).find((a) => a.uuid === uuid) ?? null;
}

function requireAccount(state: ManagerSnapshot) {
  const account = selectedAccount(state);
  if (!account) throw new Error(t("Add and log in to a Muse account first."));
  if (account.authState !== "authenticated") {
    throw new Error(t("This Muse account is not logged in yet. Log in from the sidebar, then try again."));
  }
  return account;
}

function analysisCommand(job: FaedahJob): string {
  return [
    "Analisis kajian dari link YouTube berikut untuk menemukan cuplikan faedah singkat yang layak menjadi video Short/Reels.",
    `Link kajian: ${job.youtubeUrl}`,
    ...(job.theme ? [`Fokus tema yang saya inginkan: ${job.theme}`] : []),
    `Target durasi short: sekitar ${job.targetDurationSec} detik (jeda panjang boleh dipersingkat, kalimat tidak boleh dipotong atau diubah).`,
    ...(job.manualTranscript
      ? ["", "TRANSKRIP MANUAL DARI SAYA (pakai ini sebagai sumber utama):", job.manualTranscript]
      : []),
    "",
    "ATURAN KETAT:",
    "- Periksa isi/transkrip sumbernya. Bila link atau transkrip tidak bisa kamu akses, JANGAN mengarang faedah dari judulnya: kembalikan candidates kosong dan jelaskan di field error.",
    "- Kutipan (quote) harus kalimat PERSIS seperti diucapkan, makna tidak berubah. Jangan memparafrase kutipan.",
    "- Timestamp startSec/endSec dalam detik dari awal video, menandai awal dan akhir kalimat faedah.",
    "- Pilih faedah yang utuh maknanya dalam satu cuplikan: ada hook, isi, dan penutup yang tidak menggantung.",
    "- confidence: tinggi/sedang/rendah. checkNote: bagian yang perlu saya cek manual (kosongkan bila yakin).",
    "- Bila ada kutipan Arab, pertahankan teks Arabnya di quote dan isi translation dengan terjemahan Indonesianya.",
    "",
    "Balas HANYA JSON valid persis skema ini, tanpa teks lain:",
    '{"error":"","candidates":[{"title":"","quote":"","translation":"","meaning":"","startSec":0,"endSec":0,"estimatedDurationSec":0,"reason":"","confidence":"sedang","checkNote":"","speaker":"","lectureTitle":"","channel":""}]}',
    "Berikan 3 sampai 5 kandidat terbaik.",
  ].join("\n");
}

async function verifyCandidates(job: FaedahJob): Promise<void> {
  if (!vpsConnected() || !job.candidates.length) return;
  try {
    const conn = vpsConnection();
    const results = await invoke<Array<{ status: string; note: string }>>(
      "faedah_verify_captions",
      {
        request: {
          apiKey: conn.apiKey,
          machineId: conn.machineId,
          youtubeUrl: job.youtubeUrl,
          candidates: job.candidates.map((c) => ({
            quote: c.quote,
            startSec: c.startSec,
            endSec: c.endSec,
          })),
        },
      }
    );
    results.forEach((result, index) => {
      const candidate = job.candidates[index];
      if (!candidate) return;
      candidate.verification =
        result.status === "verified" || result.status === "partial" ? result.status : "manual";
      candidate.verificationNote = result.note ?? "";
    });
  } catch {
    // Verifikasi caption gagal: kandidat tetap "perlu cek manual".
  }
}

async function analyze(state: ManagerSnapshot, host: StudioHost): Promise<void> {
  if (busyStage) return;
  if (!isYouTubeUrl(draftUrl)) {
    formError = t("Paste a valid YouTube lecture link first.");
    host.rerender();
    return;
  }
  let account;
  try {
    account = requireAccount(state);
  } catch (err) {
    formError = String(err instanceof Error ? err.message : err);
    host.rerender();
    return;
  }
  const job = newJob();
  job.stageAccounts.analisis = account.uuid;
  jobs = [job, ...jobs].slice(0, MAX_JOBS);
  currentJobId = job.id;
  busyStage = "analisis";
  formError = "";
  manualRaw.analisis = "";
  saveJobs();
  host.rerender();
  try {
    const candidates = await runStructuredStage(
      state,
      host,
      job,
      "analisis",
      account.uuid,
      analysisCommand(job),
      parseCandidates,
      '{"candidates":[{"title":"","quote":"","meaning":"","startSec":0,"endSec":0,"reason":"","confidence":"sedang","checkNote":"","speaker":"","lectureTitle":"","channel":""}]}'
    );
    if (candidates) {
      job.candidates = candidates;
      job.selectedCandidate = 0;
      await verifyCandidates(job);
      formError = "";
    }
  } catch (err) {
    formError = String(err instanceof Error ? err.message : err);
  } finally {
    busyStage = "";
    saveJobs();
    host.rerender();
  }
}

function ideasCommand(job: FaedahJob): string {
  const candidate = candidateOf(job)!;
  const style = selectedStyle();
  return [
    "Buatkan ide adegan animasi faceless untuk video Short faedah berikut.",
    `Kutipan faedah (persis, jangan diubah): "${candidate.quote}"`,
    `Makna/poin: ${candidate.meaning}`,
    `Durasi cuplikan: sekitar ${Math.round(candidate.endSec - candidate.startSec)} detik, rasio ${job.ratio}.`,
    ...(style ? [`Style animasi terpilih: ${style.name} (${style.group}).`] : []),
    ...(job.ideaNote ? [`Catatan ide dari saya: ${job.ideaNote}`] : []),
    "",
    "Buat TIGA kelompok, masing-masing TIGA ide:",
    "- sesuai: visual yang langsung menggambarkan isi dan poin faedah.",
    "- kreatif: metafora, perubahan skala, perjalanan objek, kontras sebelum-sesudah yang tetap menjaga makna.",
    "- outstanding: pembuka paling mencolok, transformasi visual besar, loop memuaskan, atau momen wow yang tetap sopan untuk materi kajian.",
    "Semua ide: faceless, tanpa musik, tanpa menggambarkan wajah Nabi/sahabat/tokoh suci, tanpa teks Arab/ayat yang dilukis bebas.",
    "",
    "Balas HANYA JSON valid persis skema ini, tanpa teks lain:",
    '{"sesuai":[{"title":"","scene":"","hook":"","flow":"","pointRelation":"","risk":""}],"kreatif":[],"outstanding":[]}',
  ].join("\n");
}

async function makeIdeas(state: ManagerSnapshot, host: StudioHost): Promise<void> {
  const job = currentJob();
  if (!job || busyStage || !job.faedahApproved) return;
  let account;
  try {
    account = requireAccount(state);
  } catch (err) {
    formError = String(err instanceof Error ? err.message : err);
    host.rerender();
    return;
  }
  busyStage = "ide";
  formError = "";
  manualRaw.ide = "";
  job.stageAccounts.ide = account.uuid;
  host.rerender();
  try {
    const ideas = await runStructuredStage(
      state,
      host,
      job,
      "ide",
      account.uuid,
      ideasCommand(job),
      parseIdeas,
      '{"sesuai":[{"title":"","scene":"","hook":"","flow":"","pointRelation":"","risk":""}],"kreatif":[],"outstanding":[]}'
    );
    if (ideas) {
      job.ideas = ideas;
      job.selectedIdea = 0;
      job.ideasStale = false;
      job.storyboardStale = job.scenes.length > 0;
      job.storyboardApproved = false;
      formError = "";
    }
  } catch (err) {
    formError = String(err instanceof Error ? err.message : err);
  } finally {
    busyStage = "";
    saveJobs();
    host.rerender();
  }
}

function storyboardCommand(job: FaedahJob): string {
  const candidate = candidateOf(job)!;
  const idea = ideaOf(job);
  const style = selectedStyle();
  const duration = Math.round(candidate.endSec - candidate.startSec);
  return [
    "Buatkan storyboard animasi faceless untuk video Short faedah berikut.",
    `Kutipan faedah persis (jangan diubah, jangan dipotong): "${candidate.quote}"`,
    `Makna/poin: ${candidate.meaning}`,
    `Durasi audio cuplikan: sekitar ${duration} detik. Rasio ${job.ratio}.`,
    ...(idea
      ? [
          `Ide terpilih (${idea.group}): ${idea.title}`,
          `Gambaran: ${idea.scene}`,
          `Hook: ${idea.hook}`,
          `Alur: ${idea.flow}`,
        ]
      : []),
    ...(job.ideaNote ? [`Catatan ide dari saya: ${job.ideaNote}`] : []),
    ...(style ? [`Style animasi WAJIB: ${style.name} (${style.group}).`] : []),
    "",
    "Bagi menjadi 3-6 adegan mengikuti potongan kalimat. startSec/endSec relatif terhadap awal cuplikan (0 sampai durasi). quotePart adalah potongan kutipan untuk adegan itu, urut dan lengkap.",
    "Setiap adegan: visual faceless, gerakan kamera, pencahayaan, tekstur, lingkungan/ambience, teks layar singkat bila perlu (screenText, boleh kosong), transisi masuk adegan.",
    "Tanpa musik, tanpa wajah Nabi/sahabat/tokoh suci, tanpa teks Arab/ayat yang dilukis bebas di visual.",
    "",
    "Balas HANYA JSON valid persis skema ini, tanpa teks lain:",
    '{"scenes":[{"startSec":0,"endSec":0,"quotePart":"","visual":"","camera":"","lighting":"","texture":"","environment":"","screenText":"","transition":""}]}',
  ].join("\n");
}

async function makeStoryboard(state: ManagerSnapshot, host: StudioHost): Promise<void> {
  const job = currentJob();
  if (!job || busyStage || !job.faedahApproved || !job.ideas.length) return;
  let account;
  try {
    account = requireAccount(state);
  } catch (err) {
    formError = String(err instanceof Error ? err.message : err);
    host.rerender();
    return;
  }
  busyStage = "storyboard";
  formError = "";
  manualRaw.storyboard = "";
  job.stageAccounts.storyboard = account.uuid;
  host.rerender();
  try {
    const scenes = await runStructuredStage(
      state,
      host,
      job,
      "storyboard",
      account.uuid,
      storyboardCommand(job),
      parseStoryboard,
      '{"scenes":[{"startSec":0,"endSec":0,"quotePart":"","visual":"","camera":"","lighting":"","texture":"","environment":"","screenText":"","transition":""}]}'
    );
    if (scenes) {
      job.scenes = scenes;
      job.storyboardApproved = false;
      job.storyboardStale = false;
      formError = "";
    }
  } catch (err) {
    formError = String(err instanceof Error ? err.message : err);
  } finally {
    busyStage = "";
    saveJobs();
    host.rerender();
  }
}

function generateCommand(job: FaedahJob): string {
  const candidate = candidateOf(job)!;
  const style = selectedStyle();
  const duration = Math.max(4, Math.round(candidate.endSec - candidate.startSec));
  const sceneLines = job.scenes.map(
    (scene, index) =>
      `Adegan ${index + 1} (${formatTimestamp(scene.startSec)}-${formatTimestamp(scene.endSec)}): ${scene.visual} Kamera: ${scene.camera}. Pencahayaan: ${scene.lighting}. Tekstur: ${scene.texture}. Lingkungan/ambience: ${scene.environment}.${scene.transition ? ` Transisi masuk: ${scene.transition}.` : ""}`
  );
  return [
    "Buatkan VIDEO ANIMASI BERSIH untuk saya memakai kemampuan generate video kamu, dengan storyboard berikut:",
    ...sceneLines,
    "",
    "KETENTUAN WAJIB:",
    `- Rasio aspek: ${job.ratio}. Durasi menyesuaikan storyboard sekitar ${duration} detik; jangan memadatkan, mempercepat, atau memotong adegan. Bila melebihi kemampuan satu klip, buat segmen berurutan lalu gabungkan menjadi SATU file video akhir.`,
    ...(style
      ? [`- Style animasi WAJIB: ${style.name} (${style.group})${style.note ? ` — ${style.note}` : ""}. Pertahankan style ini konsisten di semua adegan.`]
      : ["- Style animasi: bebas, pilih yang paling cocok dengan storyboard, konsisten di semua adegan."]),
    "- Faceless: tanpa wajah manusia yang dikenali; JANGAN menggambarkan Nabi, sahabat, atau tokoh suci.",
    "- Visual BERSIH: tanpa subtitle, title, lower-third, upper, caption, watermark, logo, dan teks layar apa pun. Subtitle akan dipasang sendiri sesudahnya.",
    "- Jangan melukis teks Arab/ayat/hadits di dalam visual.",
    "- TANPA musik dan tanpa narasi buatan. Audio final memakai suara asli kajian yang dipasang sendiri sesudahnya; audio dari generate ini akan dibuang.",
    `- Konteks makna (untuk ketepatan visual, bukan untuk ditulis): ${candidate.meaning}`,
    "",
    "Hasil akhir WAJIB berupa file video (mp4 atau webm) yang dilampirkan di percakapan ini.",
    "Gambar diam BUKAN hasil akhir; bila membuat gambar sebagai langkah antara, lanjutkan sendiri sampai menjadi video.",
    "Jangan berhenti di tengah dan jangan minta konfirmasi/pilihan dariku; kerjakan sampai file video selesai.",
  ].join("\n");
}

async function generate(state: ManagerSnapshot, host: StudioHost, continueOnly = false): Promise<void> {
  const job = currentJob();
  if (!job || busyStage) return;
  syncFaedahJobs(state);
  if (!continueOnly && (!job.faedahApproved || !job.storyboardApproved || job.storyboardStale)) {
    formError = t("Approve the faedah and storyboard first, then generate.");
    host.rerender();
    return;
  }
  if (continueOnly && (job.status !== "belum_video" || hasVideoMedia(job.media))) {
    host.rerender();
    return;
  }
  let account;
  try {
    account = continueOnly
      ? museAccounts(state).find((a) => a.uuid === job.accountUuid) ?? requireAccount(state)
      : requireAccount(state);
    if (account.authState !== "authenticated") {
      throw new Error(t("This Muse account is not logged in yet. Log in from the sidebar, then try again."));
    }
  } catch (err) {
    formError = String(err instanceof Error ? err.message : err);
    host.rerender();
    return;
  }
  busyStage = "generate";
  formError = "";
  job.accountUuid = account.uuid;
  job.accountName = accountDisplayName(account);
  job.stageAccounts.generate = account.uuid;
  job.generatedStyleName = prefs.styleName;
  job.baseMedia = job.media;
  if (continueOnly) job.continueCount = (job.continueCount ?? 0) + 1;
  job.lastDispatchAtMs = Date.now();
  job.status = "mengirim";
  job.error = null;
  job.approval = null;
  saveJobs();
  host.rerender();
  try {
    const content = continueOnly
      ? [
          "Lanjutkan tugas video animasi bersih sebelumnya sampai tuntas.",
          generateCommand(job),
          "Hasil sebelumnya baru berupa gambar diam, itu belum hasil akhir. Animasikan menjadi video sungguhan dengan ketentuan di atas.",
        ].join("\n\n")
      : generateCommand(job);
    job.assistantMsgId = await dispatchToAccount(state, host, account.uuid, content);
    job.status = "berjalan";
  } catch (err) {
    job.status = continueOnly ? "belum_video" : "gagal";
    job.error = String(err instanceof Error ? err.message : err);
    formError = job.error;
  } finally {
    busyStage = "";
    saveJobs();
    host.rerender();
  }
}

async function fileToBase64(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

interface FaedahRenderResult {
  outputPath: string;
  outputName: string;
  sizeBytes: number;
  elapsedMs: number;
  log: string;
  finalDurationSec: number;
  warnings: string[];
}

async function renderFinal(host: StudioHost): Promise<void> {
  const job = currentJob();
  if (!job || busyStage) return;
  const candidate = candidateOf(job);
  const visual = pickVideoMedia(job.media.filter((m) => m.name !== job.finalName));
  if (!candidate || !visual) {
    formError = t("Generate the clean animation first, then render the final video.");
    host.rerender();
    return;
  }
  if (!vpsConnected()) {
    formError = t("Connect your InstaBox VPS in the VPS Workbench panel first, then this button becomes active.");
    host.rerender();
    return;
  }
  if (!job.rightsConfirmed) {
    formError = t("Confirm you have the right to use this lecture clip first.");
    host.rerender();
    return;
  }
  const manualFile = manualAudioFiles.get(job.id) ?? null;
  if (job.manualAudioName && !manualFile) {
    formError = t("The manual audio file is no longer in memory. Attach it again, then render.");
    host.rerender();
    return;
  }
  busyStage = "render";
  job.renderStatus = "berjalan";
  job.renderError = "";
  formError = "";
  saveJobs();
  host.rerender();
  try {
    const conn = vpsConnection();
    const duration = candidate.endSec - candidate.startSec;
    const result = await invoke<FaedahRenderResult>("faedah_render_final", {
      request: {
        apiKey: conn.apiKey,
        machineId: conn.machineId,
        visualUrl: visual.url || null,
        visualPath: visual.localPath || null,
        visualName: visual.name || null,
        youtubeUrl: manualFile ? null : job.youtubeUrl,
        manualAudioBase64: manualFile ? await fileToBase64(manualFile) : null,
        manualAudioName: manualFile?.name ?? null,
        startSec: candidate.startSec,
        endSec: candidate.endSec,
        quote: candidate.quote,
        translation: candidate.translation ?? null,
        cues: buildSubtitleCues(candidate.quote, duration),
        title: job.title || candidate.title,
        sourceCredit:
          job.sourceCredit ||
          [candidate.speaker, candidate.lectureTitle, candidate.channel].filter(Boolean).join(" · "),
        ratio: job.ratio,
        fontFamily: fontPreset().font,
        supportFontFamily: fontPreset().supportFont,
        accentColor: fontPalette().accent,
        textColor: fontPalette().text,
        introTransition: prefs.introTransition,
        outroTransition: prefs.outroTransition,
        transitionDurationSec: prefs.transitionDurationSec,
        rightsConfirmed: job.rightsConfirmed,
      },
    });
    job.renderStatus = "selesai";
    job.finalPath = result.outputPath;
    job.finalName = result.outputName;
    job.renderLog = result.log;
    job.renderWarnings = result.warnings ?? [];
    const finalMedia: GroupMediaAttachment = {
      kind: "video",
      url: "",
      mimeType: "video/mp4",
      name: result.outputName,
      localPath: result.outputPath,
      sizeBytes: result.sizeBytes,
    };
    job.media = [finalMedia, ...job.media.filter((m) => m.localPath !== result.outputPath)];
  } catch (err) {
    job.renderStatus = "gagal";
    job.renderError = String(err instanceof Error ? err.message : err);
    formError = job.renderError;
  } finally {
    busyStage = "";
    saveJobs();
    host.rerender();
  }
}

function applyManualRaw(stage: Stage, host: StudioHost): void {
  const job = currentJob();
  const raw = manualRaw[stage] ?? "";
  if (!job || !raw.trim()) return;
  if (stage === "analisis") {
    const candidates = parseCandidates(raw);
    if (!candidates) {
      formError = t("That text still cannot be read as structured data. Check the JSON shape.");
      host.rerender();
      return;
    }
    job.candidates = candidates;
    job.selectedCandidate = 0;
    void verifyCandidates(job).then(() => {
      saveJobs();
      host.rerender();
    });
  } else if (stage === "ide") {
    const ideas = parseIdeas(raw);
    if (!ideas) {
      formError = t("That text still cannot be read as structured data. Check the JSON shape.");
      host.rerender();
      return;
    }
    job.ideas = ideas;
    job.selectedIdea = 0;
    job.ideasStale = false;
  } else if (stage === "storyboard") {
    const scenes = parseStoryboard(raw);
    if (!scenes) {
      formError = t("That text still cannot be read as structured data. Check the JSON shape.");
      host.rerender();
      return;
    }
    job.scenes = scenes;
    job.storyboardApproved = false;
    job.storyboardStale = false;
  }
  manualRaw[stage] = "";
  formError = "";
  saveJobs();
  host.rerender();
}

function manualEditorHtml(stage: Stage): string {
  if (!manualRaw[stage]) return "";
  return `
    <div class="faedah-manual-editor">
      <label class="studio-label" for="faedah-manual-${stage}">${escapeHtml(t("Manual editor — fix the account reply, then read it again"))}</label>
      <textarea id="faedah-manual-${stage}" class="studio-prompt" rows="7" data-faedah-manual="${stage}">${escapeHtml(manualRaw[stage] ?? "")}</textarea>
      <button class="mini-btn" data-faedah-manual-apply="${stage}" type="button">${escapeHtml(t("Read again"))}</button>
    </div>`;
}

function approvalHtml(job: FaedahJob): string {
  if (!job.approval) return "";
  return `
    <div class="studio-approval">
      <div class="studio-approval-title">${escapeHtml(t("Approval needed"))}</div>
      <div class="studio-approval-summary">${escapeHtml(tBackend(job.approval.summary))}</div>
      <div class="studio-approval-actions">
        ${job.approval.options
          .map(
            (opt) =>
              `<button class="btn mini-test-btn ${opt.destructive ? "danger-outline" : "primary"}" data-faedah-approve="${escapeHtml(opt.decision)}" type="button">${escapeHtml(tBackend(opt.label))}</button>`
          )
          .join("")}
      </div>
    </div>`;
}

// ---------------------------------------------------------------------------
// Panel UI.
// ---------------------------------------------------------------------------

function verificationLabel(candidate: FaedahCandidate): string {
  if (candidate.verification === "verified") return t("Caption verified");
  if (candidate.verification === "partial") return t("Caption partly matches — check manually");
  return t("Needs manual check");
}

function candidateHtml(job: FaedahJob, candidate: FaedahCandidate, index: number): string {
  const selected = index === job.selectedCandidate;
  const approved = selected && job.faedahApproved;
  return `
    <article class="faedah-candidate ${selected ? "active" : ""}">
      <div class="faedah-card-head">
        <strong>${escapeHtml(candidate.title)}</strong>
        <span class="faedah-badge">${escapeHtml(formatTimestamp(candidate.startSec))}–${escapeHtml(formatTimestamp(candidate.endSec))}</span>
      </div>
      <div class="faedah-badges">
        <span class="faedah-badge">${escapeHtml(t("Confidence: {0}", candidate.confidence))}</span>
        <span class="faedah-badge ${candidate.verification === "verified" ? "ok" : "warn"}">${escapeHtml(verificationLabel(candidate))}</span>
        ${approved ? `<span class="faedah-badge ok">${escapeHtml(t("Approved"))}</span>` : ""}
      </div>
      ${candidate.verificationNote ? `<p class="studio-note">${escapeHtml(candidate.verificationNote)}</p>` : ""}
      <label class="studio-label">${escapeHtml(t("Exact quote"))}</label>
      <textarea class="studio-prompt faedah-quote" rows="3" data-faedah-candidate-field="quote" data-index="${index}">${escapeHtml(candidate.quote)}</textarea>
      ${candidate.translation ? `<p class="studio-note">${escapeHtml(t("Translation"))}: ${escapeHtml(candidate.translation)}</p>` : ""}
      <label class="studio-label">${escapeHtml(t("Meaning / point"))}</label>
      <textarea class="studio-prompt" rows="2" data-faedah-candidate-field="meaning" data-index="${index}">${escapeHtml(candidate.meaning)}</textarea>
      <div class="studio-row">
        <div class="studio-field">
          <label class="studio-label">${escapeHtml(t("Start (mm:ss)"))}</label>
          <input class="studio-select" type="text" value="${escapeHtml(formatTimestamp(candidate.startSec))}" data-faedah-candidate-field="startSec" data-index="${index}" />
        </div>
        <div class="studio-field">
          <label class="studio-label">${escapeHtml(t("End (mm:ss)"))}</label>
          <input class="studio-select" type="text" value="${escapeHtml(formatTimestamp(candidate.endSec))}" data-faedah-candidate-field="endSec" data-index="${index}" />
        </div>
      </div>
      ${candidate.reason ? `<p class="studio-note">${escapeHtml(t("Why it works as a Short"))}: ${escapeHtml(candidate.reason)}</p>` : ""}
      ${candidate.checkNote ? `<p class="studio-note faedah-warn">${escapeHtml(t("Check manually"))}: ${escapeHtml(candidate.checkNote)}</p>` : ""}
      <p class="studio-note">${escapeHtml([candidate.speaker, candidate.lectureTitle, candidate.channel].filter(Boolean).join(" · "))}</p>
      <div class="faedah-card-ops">
        <button class="mini-btn" data-faedah-approve-candidate="${index}" type="button" ${busyStage ? "disabled" : ""}>${escapeHtml(approved ? t("Approved — use this faedah") : t("Approve this faedah"))}</button>
        <button class="mini-link-btn" data-faedah-clone-candidate="${index}" type="button">${escapeHtml(t("Use as a new job"))}</button>
      </div>
    </article>`;
}

function kajianPanelHtml(state: ManagerSnapshot, job: FaedahJob | null): string {
  const accounts = museAccounts(state);
  const uuid = selectedAccountUuid(state);
  return `
    <section class="studio-panel">
      <h2 class="studio-title">${escapeHtml(t("Lecture & Faedah"))}</h2>
      <label class="studio-label" for="faedah-model-select">${escapeHtml(t("Model"))}</label>
      ${modelFieldHtml(accounts, uuid, "faedah-model-select")}
      <label class="studio-label" for="faedah-url">${escapeHtml(t("YouTube lecture link"))}</label>
      <input id="faedah-url" class="studio-select" type="url" placeholder="https://www.youtube.com/watch?v=…" value="${escapeHtml(draftUrl)}" />
      <label class="studio-label" for="faedah-theme">${escapeHtml(t("Theme focus (optional)"))}</label>
      <input id="faedah-theme" class="studio-select" type="text" placeholder="${escapeHtml(t("e.g. patience, provision, guarding the tongue"))}" value="${escapeHtml(draftTheme)}" />
      <div class="studio-row">
        <div class="studio-field">
          <label class="studio-label" for="faedah-duration">${escapeHtml(t("Target duration"))}</label>
          <select id="faedah-duration" class="studio-select">
            ${[30, 45, 60, 90].map((d) => `<option value="${d}" ${draftDuration === d ? "selected" : ""}>${escapeHtml(t("{0} seconds", d))}</option>`).join("")}
          </select>
        </div>
        <div class="studio-field">
          <label class="studio-label" for="faedah-ratio">${escapeHtml(t("Aspect ratio"))}</label>
          <select id="faedah-ratio" class="studio-select">
            ${RATIOS.map((r) => `<option value="${r}" ${draftRatio === r ? "selected" : ""}>${r}</option>`).join("")}
          </select>
        </div>
      </div>
      <details class="studio-job-details">
        <summary>${escapeHtml(t("Paste a manual transcript (optional)"))}</summary>
        <textarea id="faedah-transcript" class="studio-prompt" rows="4" placeholder="${escapeHtml(t("Transcript with timestamps helps the account quote exactly."))}">${escapeHtml(draftTranscript)}</textarea>
      </details>
      ${formError ? `<div class="studio-form-error">${escapeHtml(formError)}</div>` : ""}
      ${readinessWarningHtml(accounts, uuid)}
      <button id="faedah-analyze-btn" class="studio-generate-btn" type="button" ${busyStage ? "disabled" : ""}>
        ${escapeHtml(busyStage === "analisis" ? t("Analyzing the lecture…") : t("Analyze Faedah"))}
      </button>
      <p class="studio-note">${escapeHtml(t("The account must check the source; if it cannot access the lecture, it must say so instead of inventing a faedah. You approve the exact quote before anything else proceeds."))}</p>
      ${manualEditorHtml("analisis")}
      ${job ? approvalHtml(job) : ""}
      ${
        job?.candidates.length
          ? `<h3 class="affiliate-section-title">${escapeHtml(t("Faedah candidates"))}</h3>
             <div class="faedah-candidate-list">${job.candidates.map((c, i) => candidateHtml(job, c, i)).join("")}</div>`
          : ""
      }
    </section>`;
}

function jobCardHtml(job: FaedahJob): string {
  const candidate = candidateOf(job);
  const running =
    job.status === "mengirim" || job.status === "berjalan" || job.status === "menunggu_persetujuan";
  const renderLabel =
    job.renderStatus === "selesai"
      ? t("Final video ready")
      : job.renderStatus === "berjalan"
        ? t("Rendering final video on the VPS…")
        : job.renderStatus === "gagal"
          ? t("Final render failed")
          : t("Final render not started");
  return `
    <article class="studio-job status-${job.status}">
      <header class="studio-job-head">
        <span class="studio-job-model">${escapeHtml(candidate?.title || t("Studio Faedah"))}</span>
        <span class="studio-job-status">${escapeHtml(job.finalName ? t("Final video ready") : !job.assistantMsgId ? (job.storyboardApproved ? t("Ready to generate") : job.scenes.length ? t("Storyboard waiting for approval") : job.ideas.length ? t("Scene ideas ready") : job.faedahApproved ? t("Faedah approved") : job.candidates.length ? t("Faedah candidates ready") : t("Analyzing the lecture…")) : statusLabel(job.status, job))}</span>
      </header>
      <div class="studio-job-meta">${escapeHtml(job.ratio)} · ${escapeHtml(renderLabel)} · ${escapeHtml(new Date(job.createdAtMs).toLocaleString())}</div>
      ${mediaHtml(job.media)}
      ${job.accountUuid ? jobProgressHtml(job) : ""}
      ${candidate ? `<details class="studio-job-details"><summary>${escapeHtml(t("Approved quote"))}</summary><p class="studio-job-prompt">${escapeHtml(candidate.quote)}</p></details>` : ""}
      ${job.renderWarnings.length ? `<div class="studio-continue-note">${job.renderWarnings.map((w) => escapeHtml(w)).join("<br />")}</div>` : ""}
      ${job.renderError ? `<div class="studio-job-error">${escapeHtml(job.renderError)}</div>` : ""}
      ${job.error && job.status !== "selesai" ? `<div class="studio-job-error">${escapeHtml(tBackend(job.error))}</div>` : ""}
      ${approvalHtml(job)}
      <div class="studio-job-ops">
        ${running && job.assistantMsgId ? `<button class="mini-link-btn" data-faedah-cancel type="button">${escapeHtml(t("Stop"))}</button>` : ""}
        ${job.status === "belum_video" && job.assistantMsgId && job.storyboardApproved ? `<button class="mini-btn" data-faedah-continue type="button" ${busyStage ? "disabled" : ""}>${escapeHtml(t("Continue into video"))}</button>` : ""}
        <button class="mini-link-btn" data-faedah-select-job="${escapeHtml(job.id)}" type="button">${escapeHtml(t("Open in editor"))}</button>
        ${!running ? `<button class="mini-link-btn" data-faedah-delete="${escapeHtml(job.id)}" type="button">${escapeHtml(t("Remove from history"))}</button>` : ""}
      </div>
    </article>`;
}

function hasilPanelHtml(): string {
  return `
    <section class="studio-gallery">
      <div class="studio-gallery-head">
        <h2 class="studio-title">${escapeHtml(t("Results"))}</h2>
        ${jobs.some((j) => j.status === "selesai" || j.status === "gagal" || j.status === "belum_video") ? `<button class="mini-link-btn" id="faedah-clear-finished" type="button">${escapeHtml(t("Clear finished"))}</button>` : ""}
      </div>
      ${
        jobs.length === 0
          ? `<div class="studio-empty-note">${escapeHtml(t("No faedah videos yet. Paste a lecture link and press Analyze Faedah."))}</div>`
          : jobs.map(jobCardHtml).join("")
      }
    </section>`;
}

const IDEA_GROUP_LABELS: Record<FaedahIdea["group"], string> = {
  sesuai: "Fits the Faedah",
  kreatif: "Creative",
  outstanding: "Outstanding",
};

function ideasPanelHtml(job: FaedahJob | null): string {
  const locked = !job?.faedahApproved;
  const groups = (["sesuai", "kreatif", "outstanding"] as const)
    .map((group) => {
      const cards = (job?.ideas ?? [])
        .map((idea, index) => ({ idea, index }))
        .filter(({ idea }) => idea.group === group)
        .map(
          ({ idea, index }) => `
          <article class="faedah-idea-card ${job && index === job.selectedIdea ? "active" : ""}">
            <strong>${escapeHtml(idea.title)}</strong>
            <p>${escapeHtml(idea.scene)}</p>
            ${idea.hook ? `<p class="studio-note"><b>${escapeHtml(t("Hook"))}:</b> ${escapeHtml(idea.hook)}</p>` : ""}
            ${idea.flow ? `<p class="studio-note"><b>${escapeHtml(t("Flow"))}:</b> ${escapeHtml(idea.flow)}</p>` : ""}
            ${idea.pointRelation ? `<p class="studio-note"><b>${escapeHtml(t("Point"))}:</b> ${escapeHtml(idea.pointRelation)}</p>` : ""}
            ${idea.risk ? `<p class="studio-note faedah-warn"><b>${escapeHtml(t("Risk"))}:</b> ${escapeHtml(idea.risk)}</p>` : ""}
            <button class="mini-btn" data-faedah-select-idea="${index}" type="button" aria-pressed="${job ? index === job.selectedIdea : false}">${escapeHtml(job && index === job.selectedIdea ? t("Selected") : t("Pick this idea"))}</button>
          </article>`
        )
        .join("");
      return `
        <div class="faedah-idea-group">
          <h3 class="affiliate-section-title">${escapeHtml(t(IDEA_GROUP_LABELS[group]))}</h3>
          <div class="faedah-idea-grid">${cards || `<div class="studio-empty-note">${escapeHtml(t("No ideas yet."))}</div>`}</div>
        </div>`;
    })
    .join("");
  return `
    <section class="studio-panel ${locked ? "faedah-locked" : ""}">
      <h2 class="studio-title">${escapeHtml(t("Scene Ideas"))}</h2>
      ${locked ? `<p class="studio-note">${escapeHtml(t("Approve a faedah first; scene ideas unlock after that."))}</p>` : ""}
      ${job?.ideasStale ? `<p class="studio-note faedah-warn">${escapeHtml(t("The quote changed, so these ideas need to be made again."))}</p>` : ""}
      ${groups}
      <label class="studio-label" for="faedah-idea-note">${escapeHtml(t("My idea notes (combine ideas here)"))}</label>
      <textarea id="faedah-idea-note" class="studio-prompt" rows="2" ${locked ? "disabled" : ""}>${escapeHtml(job?.ideaNote ?? "")}</textarea>
      ${manualEditorHtml("ide")}
      <button id="faedah-ideas-btn" class="studio-preview-btn" type="button" ${locked || busyStage ? "disabled" : ""}>
        ${escapeHtml(busyStage === "ide" ? t("Making scene ideas…") : job?.ideas.length ? t("Make ideas again") : t("Make Scene Ideas"))}
      </button>
    </section>`;
}

function storyboardPanelHtml(job: FaedahJob | null): string {
  const locked = !job?.faedahApproved || !job.ideas.length;
  const style = selectedStyle();
  const cards = (job?.scenes ?? [])
    .map(
      (scene, index) => `
      <article class="studio-scene-card">
        <div class="studio-scene-visual">
          ${style ? `<img src="${escapeHtml(style.thumb)}" alt="${escapeHtml(style.name)}" loading="lazy" decoding="async" />` : `<span class="studio-scene-visual-empty">${escapeHtml(job?.ratio ?? "9:16")}</span>`}
          <span class="studio-scene-badge">${escapeHtml(formatTimestamp(scene.startSec))}–${escapeHtml(formatTimestamp(scene.endSec))}</span>
        </div>
        <div class="studio-scene-body">
          <div class="studio-scene-head">${escapeHtml(t("Scene {0}", index + 1))}</div>
          <label class="studio-label">${escapeHtml(t("Quote part"))}</label>
          <textarea class="studio-prompt" rows="2" data-faedah-scene-field="quotePart" data-index="${index}">${escapeHtml(scene.quotePart)}</textarea>
          <label class="studio-label">${escapeHtml(t("Visual"))}</label>
          <textarea class="studio-prompt" rows="3" data-faedah-scene-field="visual" data-index="${index}">${escapeHtml(scene.visual)}</textarea>
          <p class="studio-note">${escapeHtml([scene.camera, scene.lighting, scene.texture, scene.environment].filter(Boolean).join(" · "))}</p>
          ${scene.screenText ? `<p class="studio-note">${escapeHtml(t("Screen text"))}: ${escapeHtml(scene.screenText)}</p>` : ""}
        </div>
      </article>`
    )
    .join("");
  return `
    <section class="studio-panel ${locked ? "faedah-locked" : ""}">
      <h2 class="studio-title">${escapeHtml(t("Faedah Storyboard"))}</h2>
      ${locked ? `<p class="studio-note">${escapeHtml(t("Approve the faedah and make scene ideas first."))}</p>` : ""}
      ${job?.storyboardStale ? `<p class="studio-note faedah-warn">${escapeHtml(t("The faedah or idea changed, so this storyboard needs to be made again."))}</p>` : ""}
      ${job?.storyboardApproved ? `<p class="studio-note faedah-ok">${escapeHtml(t("Storyboard approved — ready to generate."))}</p>` : ""}
      ${cards ? `<div class="studio-scene-grid">${cards}</div>` : `<div class="studio-empty-note">${escapeHtml(t("No storyboard yet."))}</div>`}
      ${manualEditorHtml("storyboard")}
      <div class="faedah-card-ops">
        <button id="faedah-storyboard-btn" class="studio-preview-btn" type="button" ${locked || busyStage ? "disabled" : ""}>
          ${escapeHtml(busyStage === "storyboard" ? t("Making storyboard…") : job?.scenes.length ? t("Make storyboard again") : t("Make Storyboard"))}
        </button>
        <button id="faedah-approve-storyboard" class="mini-btn" type="button" ${!job?.scenes.length || job.storyboardStale || busyStage ? "disabled" : ""}>
          ${escapeHtml(t("Approve Storyboard"))}
        </button>
      </div>
    </section>`;
}

function transitionGridHtml(kind: "intro" | "outro", selected: FaedahTransitionId): string {
  return `
    <div class="faedah-transition-grid" role="group" aria-label="${escapeHtml(t(kind === "intro" ? "Intro transition" : "Outro transition"))}">
      ${FAEDAH_TRANSITIONS.map(
        (transition) => `
        <button class="faedah-transition-card ${transition.id === selected ? "active" : ""}" data-faedah-transition="${kind}:${transition.id}" type="button" aria-pressed="${transition.id === selected}">
          <span class="faedah-transition-preview faedah-trans-${transition.id}" aria-hidden="true"><span></span></span>
          <span>${escapeHtml(t(transition.labelKey))}</span>
          ${transition.id === selected ? `<span class="studio-style-check">${escapeHtml(t("Selected"))}</span>` : ""}
        </button>`
      ).join("")}
    </div>`;
}

function transitionPanelHtml(): string {
  return `
    <section class="studio-panel">
      <h2 class="studio-title">${escapeHtml(t("Intro / Outro Transitions"))}</h2>
      <p class="studio-note">${escapeHtml(t("Applied exactly by the VPS editor, so re-rendering can change them without generating again."))}</p>
      <h3 class="affiliate-section-title">${escapeHtml(t("Intro transition"))}</h3>
      ${transitionGridHtml("intro", prefs.introTransition)}
      <h3 class="affiliate-section-title">${escapeHtml(t("Outro transition"))}</h3>
      ${transitionGridHtml("outro", prefs.outroTransition)}
      <label class="studio-label" for="faedah-transition-duration">${escapeHtml(t("Transition duration"))}</label>
      <select id="faedah-transition-duration" class="studio-select">
        ${[0.4, 0.7, 1].map((d) => `<option value="${d}" ${prefs.transitionDurationSec === d ? "selected" : ""}>${d.toFixed(1).replace(".", ",")} ${escapeHtml(t("seconds"))}</option>`).join("")}
      </select>
    </section>`;
}

function buildPanelHtml(job: FaedahJob | null): string {
  const candidate = candidateOf(job);
  const style = selectedStyle();
  const visualReady = Boolean(job && pickVideoMedia(job.media.filter((m) => m.name !== job.finalName)));
  const canGenerate = Boolean(job?.faedahApproved && job.storyboardApproved && !job.storyboardStale && !busyStage);
  return `
    <section class="studio-panel">
      <h2 class="studio-title">${escapeHtml(t("Create Faedah Video"))}</h2>
      <div class="studio-model-status">${escapeHtml(candidate ? `${candidate.title} · ${formatTimestamp(candidate.startSec)}–${formatTimestamp(candidate.endSec)}` : t("No faedah approved yet."))}</div>
      <div class="studio-model-status">${escapeHtml(t("Animation style"))}: ${escapeHtml(style?.name ?? t("Free / let the AI decide"))} · ${escapeHtml(t("Font style"))}: ${escapeHtml(fontPreset().name)} · ${escapeHtml(fontPalette().name)}</div>
      ${job?.generatedStyleName && job.generatedStyleName !== prefs.styleName ? `<p class="studio-note faedah-warn">${escapeHtml(t("The clean animation was generated with the previous style. Render uses it as-is, or generate again with the new style."))}</p>` : ""}
      <button id="faedah-generate-btn" class="studio-generate-btn" type="button" ${canGenerate ? "" : "disabled"}>
        ${escapeHtml(busyStage === "generate" ? t("Sending…") : t("Generate Clean Animation"))}
      </button>
      <p class="studio-note">${escapeHtml(t("Clean faceless animation only: no text, no music, no synthetic narration. The original lecture audio is installed by the VPS editor."))}</p>
      <h3 class="affiliate-section-title">${escapeHtml(t("Final render on VPS"))}</h3>
      <label class="studio-label" for="faedah-title">${escapeHtml(t("Video title"))}</label>
      <input id="faedah-title" class="studio-select" type="text" value="${escapeHtml(job?.title || candidate?.title || "")}" />
      <label class="studio-label" for="faedah-credit">${escapeHtml(t("Source credit"))}</label>
      <input id="faedah-credit" class="studio-select" type="text" value="${escapeHtml(job?.sourceCredit || [candidate?.speaker, candidate?.lectureTitle, candidate?.channel].filter(Boolean).join(" · "))}" />
      <label class="studio-label" for="faedah-manual-audio">${escapeHtml(t("Manual audio file (fallback, optional)"))}</label>
      <input id="faedah-manual-audio" class="studio-select" type="file" accept="audio/*,video/*" />
      ${job?.manualAudioName ? `<p class="studio-note">${escapeHtml(t("Manual audio"))}: ${escapeHtml(job.manualAudioName)}${manualAudioFiles.has(job.id) ? "" : ` — ${escapeHtml(t("attach it again after restarting the app"))}`}</p>` : ""}
      <label class="faedah-rights">
        <input id="faedah-rights" type="checkbox" ${job?.rightsConfirmed ? "checked" : ""} />
        <span>${escapeHtml(t("I have the right to use this lecture clip, with source credit shown."))}</span>
      </label>
      <button id="faedah-render-btn" class="studio-generate-btn" type="button" ${visualReady && !busyStage ? "" : "disabled"}>
        ${escapeHtml(busyStage === "render" || job?.renderStatus === "berjalan" ? t("Rendering final video on the VPS…") : job?.finalName ? t("Render Final Again on VPS") : t("Render Final on VPS"))}
      </button>
      <p class="studio-note">${escapeHtml(t("Original audio, long pauses shortened, exact subtitle, title, source credit, and transitions. Re-rendering uses no generate quota."))}</p>
      ${job?.renderLog ? `<details class="studio-job-details"><summary>${escapeHtml(t("Render log"))}</summary><p class="studio-job-prompt">${escapeHtml(job.renderLog)}</p></details>` : ""}
    </section>`;
}

function styleGridHtml(): string {
  const q = styleSearch.trim().toLowerCase();
  const list = STUDIO_STYLES.filter(
    (s) => (!styleGroupFilter || s.group === styleGroupFilter) && (!q || s.name.toLowerCase().includes(q))
  );
  if (!list.length) return `<div class="studio-empty-note">${escapeHtml(t("No styles match your search."))}</div>`;
  return list
    .map(
      (s) => `
      <button class="studio-style-card ${s.name === prefs.styleName ? "active" : ""}" data-faedah-style="${escapeHtml(s.name)}" type="button" aria-pressed="${s.name === prefs.styleName}">
        <img src="${escapeHtml(s.thumb)}" alt="${escapeHtml(s.name)}" loading="lazy" decoding="async" />
        <span class="studio-style-name">${escapeHtml(s.name)}</span>
        <span class="studio-style-group">${escapeHtml(s.group)}</span>
        ${s.note ? `<span class="studio-style-note">${escapeHtml(s.note)}</span>` : ""}
        ${s.name === prefs.styleName ? `<span class="studio-style-check">${escapeHtml(t("Selected"))}</span>` : ""}
      </button>`
    )
    .join("");
}

function catalogPanelHtml(): string {
  const style = selectedStyle();
  return `
    <section class="studio-panel studio-catalog">
      <h2 class="studio-title">${escapeHtml(t("Animation Style Catalog"))}</h2>
      <div class="studio-catalog-top">
        <button class="studio-seg-btn studio-free-btn ${style ? "" : "active"}" id="faedah-style-free" type="button">${escapeHtml(t("Free / let the AI decide"))}</button>
        <span class="studio-model-status">${escapeHtml(style ? t("Selected style: {0}", style.name) : t("No catalog style selected."))}</span>
      </div>
      <input id="faedah-style-search" class="studio-select studio-style-search" type="search" placeholder="${escapeHtml(t("Search styles, e.g. needle, anime, clay…"))}" value="${escapeHtml(styleSearch)}" />
      <div class="studio-seg studio-style-filters" role="group" aria-label="${escapeHtml(t("Animation Style Catalog"))}">
        <button class="studio-seg-btn ${styleGroupFilter === "" ? "active" : ""}" data-faedah-style-group="" type="button">${escapeHtml(t("All"))}</button>
        ${STUDIO_STYLE_GROUPS.map((g) => `<button class="studio-seg-btn ${styleGroupFilter === g ? "active" : ""}" data-faedah-style-group="${g}" type="button">${g}</button>`).join("")}
      </div>
      <p class="studio-note">${escapeHtml(t("50 styles. Click a card to select it; click again to clear."))}</p>
      <div class="studio-style-grid" id="faedah-style-grid">${styleGridHtml()}</div>
      <p class="studio-note">${escapeHtml(t("Style catalog source: @ai.withphil"))}</p>
    </section>`;
}

function fontPreviewHtml(preset: FontPreset, palette: FontPalette): string {
  const vars = `--font-accent:${palette.accent};--font-text:${palette.text};--font-sub:${palette.sub};--font-bg:${palette.bg};--font-on-accent:${palette.onAccent}`;
  return `
    <span class="studio-font-preview variant-${preset.variant}" style="${vars}">
      <span class="studio-font-preview-name" style="font-family:'${preset.font}', 'Segoe UI', Arial, sans-serif">${escapeHtml(t("SAMPLE"))}</span>
      <span class="studio-font-preview-sub" style="font-family:'${preset.supportFont}', 'Segoe UI', Arial, sans-serif">${escapeHtml(t("Job title / caption"))}</span>
      <span class="studio-font-preview-sentence" style="font-family:'${preset.font}', 'Segoe UI', Arial, sans-serif">${escapeHtml(t("Blue fire in the crater"))}</span>
    </span>`;
}

function fontPanelHtml(): string {
  const preset = fontPreset();
  const palette = fontPalette();
  const style = selectedStyle();
  const rec = recommendFontForStyle(style?.name ?? "", style?.group ?? "");
  const roles = ["", "subtitle", "title", "lower", "upper"];
  const roleLabels: Record<string, string> = {
    "": "All",
    subtitle: "Subtitle",
    title: "Title",
    lower: "Lower-third",
    upper: "Upper (source/credit)",
  };
  const presets = FONT_PRESETS.filter(
    (p) => !fontRoleFilter || p.roles.includes(fontRoleFilter as never)
  );
  return `
    <section class="studio-panel studio-font-panel">
      <h2 class="studio-title">${escapeHtml(t("Subtitle / Font Style"))}</h2>
      <p class="studio-note">${escapeHtml(t("Used for the exact subtitle, title, and source credit burned by the VPS editor. Faedah choices are separate from the other studios."))}</p>
      <div class="studio-seg studio-font-mode" role="group" aria-label="${escapeHtml(t("Font Style"))}">
        <button class="studio-seg-btn ${prefs.fontMode === "rekomendasi" ? "active" : ""}" data-faedah-font-mode="rekomendasi" type="button">${escapeHtml(t("Muse recommendation"))}</button>
        <button class="studio-seg-btn ${prefs.fontMode === "manual" ? "active" : ""}" data-faedah-font-mode="manual" type="button">${escapeHtml(t("Pick my own"))}</button>
      </div>
      <div class="studio-model-status">${escapeHtml(
        prefs.fontMode === "rekomendasi"
          ? t("Recommended for {0}: {1} · {2} — {3}", style?.name ?? t("Free / let the AI decide"), fontPresetById(rec.presetId).name, fontPaletteById(rec.paletteId).name, rec.reason)
          : t("Your choice: {0} · {1}", preset.name, prefs.customAccent ? t("Custom color {0}", prefs.customAccent) : palette.name)
      )}</div>
      <div class="studio-seg studio-style-filters" role="group" aria-label="${escapeHtml(t("Font role"))}">
        ${roles.map((r) => `<button class="studio-seg-btn ${fontRoleFilter === r ? "active" : ""}" data-faedah-font-role="${r}" type="button">${escapeHtml(t(roleLabels[r]))}</button>`).join("")}
      </div>
      <div class="studio-font-grid">
        ${presets
          .map(
            (p) => `
          <button class="studio-font-card ${p.id === prefs.fontPresetId ? "active" : ""}" data-faedah-font-preset="${p.id}" type="button" aria-pressed="${p.id === prefs.fontPresetId}">
            ${fontPreviewHtml(p, palette)}
            <span class="studio-style-name">${escapeHtml(p.name)}</span>
            <span class="studio-style-group">${escapeHtml(p.font)} + ${escapeHtml(p.supportFont)}</span>
            ${p.id === rec.presetId ? `<span class="studio-font-rec-badge">${escapeHtml(t("Muse recommendation"))}</span>` : ""}
            ${p.id === prefs.fontPresetId ? `<span class="studio-style-check">${escapeHtml(t("Selected"))}</span>` : ""}
          </button>`
          )
          .join("")}
      </div>
      <label class="studio-label">${escapeHtml(t("Color preference"))}</label>
      <div class="studio-palette-row">
        ${FONT_PALETTES.map(
          (p) => `
        <button class="studio-palette-swatch ${p.id === prefs.fontPaletteId && !prefs.customAccent ? "active" : ""}" data-faedah-font-palette="${p.id}" type="button" title="${escapeHtml(p.name)}" style="background:${p.bg};color:${p.text}">
          <span class="studio-palette-chip" aria-hidden="true"><span style="background:${p.accent}"></span><span style="background:${p.text}"></span><span style="background:${p.sub}"></span></span>
          <span>${escapeHtml(p.name)}</span>
        </button>`
        ).join("")}
        <label class="studio-palette-swatch studio-palette-custom ${prefs.customAccent ? "active" : ""}" title="${escapeHtml(t("Custom accent color"))}">
          <span class="studio-palette-chip" aria-hidden="true"><span style="background:${prefs.customAccent || "#38bdf8"}"></span></span>
          <span>${escapeHtml(t("Custom"))}</span>
          <input id="faedah-font-custom-color" type="color" value="${escapeHtml(prefs.customAccent || "#38bdf8")}" />
        </label>
      </div>
    </section>`;
}

export function renderFaedahStage(state: ManagerSnapshot): string {
  ensureFontPreviewLoaded();
  syncFaedahJobs(state);
  const accounts = museAccounts(state);
  const uuid = selectedAccountUuid(state);
  const selected = accounts.find((a) => a.uuid === uuid);
  const job = currentJob();
  const candidate = job ? candidateOf(job) : null;
  const stats = [
    {
      label: t("Muse account"),
      value: selected ? accountDisplayName(selected) : t("None yet"),
      sub: selected
        ? [selected.authState === "authenticated" ? readinessFor(selected.uuid).shortLabel : "", accountStatusText(selected)]
            .filter(Boolean)
            .join(" · ")
        : t("Add an account in the sidebar"),
    },
    {
      label: t("Faedah"),
      value: candidate?.title ?? t("Not approved yet"),
      sub: job?.faedahApproved ? t("Approved") : t("Waiting for your approval"),
    },
    {
      label: t("Animation style"),
      value: selectedStyle()?.name ?? t("Free / let the AI decide"),
      sub: selectedStyle()?.group ?? t("50 styles in the catalog"),
    },
    {
      label: t("Subtitle / Font Style"),
      value: fontPreset().name,
      sub: `${fontPreset().font} · ${fontPalette().name}`,
    },
  ];
  return `
    <main class="wx-stage studio-stage faedah-stage studio-theme-${studioThemeMode()}" style="${themeStyleAttr()}">
      <div class="studio-hero-wrap">
        <header class="studio-hero">
          <div class="studio-hero-top">
            <div class="studio-hero-heading">
              <h1 class="studio-hero-title">${escapeHtml(t("Studio Faedah"))}</h1>
              <p class="studio-hero-sub">${escapeHtml(t("Short lecture faedah with original audio and faceless animation."))}</p>
            </div>
          </div>
          <div class="studio-hero-stats">
            ${stats.map((st) => `<div class="studio-hero-stat"><span class="studio-hero-stat-label">${escapeHtml(st.label)}</span><span class="studio-hero-stat-value">${escapeHtml(st.value)}</span><span class="studio-hero-stat-sub">${escapeHtml(st.sub)}</span></div>`).join("")}
          </div>
        </header>
      </div>
      <div class="studio-layout">
        ${kajianPanelHtml(state, job)}
        ${hasilPanelHtml()}
      </div>
      <div class="faedah-stack">
        ${ideasPanelHtml(job)}
        ${storyboardPanelHtml(job)}
        ${transitionPanelHtml()}
        ${buildPanelHtml(job)}
      </div>
      <div class="studio-vps-wrap">${vpsPanelHtml("faedah")}</div>
      <div class="studio-catalogs-wrap">${catalogPanelHtml()}${fontPanelHtml()}</div>
    </main>`;
}

export function bindFaedahEvents(state: ManagerSnapshot, host: StudioHost): void {
  const root = document.querySelector<HTMLElement>(".faedah-stage");
  if (!root) return;
  const job = () => currentJob();

  root.querySelector<HTMLSelectElement>("#faedah-model-select")?.addEventListener("change", (ev) => {
    setSelectedAccountUuid((ev.currentTarget as HTMLSelectElement).value);
    formError = "";
    host.rerender();
  });
  const bindDraft = (selector: string, set: (v: string) => void) => {
    root.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)?.addEventListener("input", (ev) =>
      set((ev.currentTarget as HTMLInputElement).value)
    );
  };
  bindDraft("#faedah-url", (v) => (draftUrl = v));
  bindDraft("#faedah-theme", (v) => (draftTheme = v));
  bindDraft("#faedah-transcript", (v) => (draftTranscript = v));
  root.querySelector<HTMLSelectElement>("#faedah-duration")?.addEventListener("change", (ev) => {
    draftDuration = Number((ev.currentTarget as HTMLSelectElement).value) || 45;
  });
  root.querySelector<HTMLSelectElement>("#faedah-ratio")?.addEventListener("change", (ev) => {
    draftRatio = (ev.currentTarget as HTMLSelectElement).value;
    const current = job();
    if (current && !current.faedahApproved) {
      current.ratio = draftRatio;
      saveJobs();
    }
  });
  root.querySelector<HTMLButtonElement>("#faedah-analyze-btn")?.addEventListener("click", () => {
    void analyze(state, host);
  });
  root.querySelector<HTMLButtonElement>("#faedah-ideas-btn")?.addEventListener("click", () => {
    void makeIdeas(state, host);
  });
  root.querySelector<HTMLButtonElement>("#faedah-storyboard-btn")?.addEventListener("click", () => {
    void makeStoryboard(state, host);
  });
  root.querySelector<HTMLButtonElement>("#faedah-approve-storyboard")?.addEventListener("click", () => {
    const current = job();
    if (!current || !current.scenes.length || current.storyboardStale) return;
    current.storyboardApproved = true;
    saveJobs();
    host.rerender();
  });
  root.querySelector<HTMLButtonElement>("#faedah-generate-btn")?.addEventListener("click", () => {
    void generate(state, host);
  });
  root.querySelector<HTMLButtonElement>("#faedah-render-btn")?.addEventListener("click", () => {
    void renderFinal(host);
  });
  root.querySelector<HTMLButtonElement>("#faedah-clear-finished")?.addEventListener("click", () => {
    jobs = jobs.filter((j) => j.id === currentJobId || (j.status !== "selesai" && j.status !== "gagal" && j.status !== "belum_video"));
    saveJobs();
    host.rerender();
  });

  // Edit kandidat: mengubah kutipan/timestamp membatalkan persetujuan dan
  // menandai ide/storyboard perlu dibuat ulang.
  root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("[data-faedah-candidate-field]").forEach((input) => {
    input.addEventListener("change", () => {
      const current = job();
      const index = Number(input.dataset.index);
      const candidate = current?.candidates[index];
      if (!current || !candidate) return;
      const field = input.dataset.faedahCandidateField;
      if (field === "quote") candidate.quote = input.value.trim();
      else if (field === "meaning") candidate.meaning = input.value.trim();
      else if (field === "startSec" || field === "endSec") {
        const parsed = parseTimestamp(input.value);
        if (parsed === null) {
          formError = t("Timestamp format must be mm:ss or seconds.");
          host.rerender();
          return;
        }
        candidate[field] = parsed;
      }
      if (current.faedahApproved && index === current.selectedCandidate) {
        current.faedahApproved = false;
        current.ideasStale = current.ideas.length > 0;
        current.storyboardStale = current.scenes.length > 0;
        current.storyboardApproved = false;
      }
      formError = "";
      saveJobs();
      host.rerender();
    });
  });

  root.querySelectorAll<HTMLTextAreaElement>("[data-faedah-scene-field]").forEach((input) => {
    input.addEventListener("change", () => {
      const current = job();
      const scene = current?.scenes[Number(input.dataset.index)];
      if (!current || !scene) return;
      const field = input.dataset.faedahSceneField;
      if (field === "quotePart") scene.quotePart = input.value;
      if (field === "visual") scene.visual = input.value;
      current.storyboardApproved = false;
      saveJobs();
      host.rerender();
    });
  });

  const bindJobText = (selector: string, set: (job: FaedahJob, v: string) => void) => {
    root.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)?.addEventListener("input", (ev) => {
      const current = job();
      if (!current) return;
      set(current, (ev.currentTarget as HTMLInputElement).value);
      saveJobs();
    });
  };
  bindJobText("#faedah-idea-note", (j, v) => (j.ideaNote = v));
  bindJobText("#faedah-title", (j, v) => (j.title = v));
  bindJobText("#faedah-credit", (j, v) => (j.sourceCredit = v));
  root.querySelectorAll<HTMLTextAreaElement>("[data-faedah-manual]").forEach((input) => {
    input.addEventListener("input", () => {
      manualRaw[input.dataset.faedahManual as Stage] = input.value;
    });
  });
  root.querySelector<HTMLInputElement>("#faedah-rights")?.addEventListener("change", (ev) => {
    const current = job();
    if (!current) return;
    current.rightsConfirmed = (ev.currentTarget as HTMLInputElement).checked;
    saveJobs();
    host.rerender();
  });
  root.querySelector<HTMLInputElement>("#faedah-manual-audio")?.addEventListener("change", (ev) => {
    const current = job();
    const file = (ev.currentTarget as HTMLInputElement).files?.[0];
    if (!current || !file) return;
    if (file.size > MAX_MANUAL_AUDIO_BYTES) {
      formError = t("File is larger than 50 MB. Pick a smaller file.");
      host.rerender();
      return;
    }
    manualAudioFiles.set(current.id, file);
    current.manualAudioName = file.name;
    formError = "";
    saveJobs();
    host.rerender();
  });
  root.querySelector<HTMLSelectElement>("#faedah-transition-duration")?.addEventListener("change", (ev) => {
    prefs.transitionDurationSec = Number((ev.currentTarget as HTMLSelectElement).value) || 0.7;
    savePrefs();
    host.rerender();
  });
  root.querySelector<HTMLInputElement>("#faedah-style-search")?.addEventListener("input", (ev) => {
    styleSearch = (ev.currentTarget as HTMLInputElement).value;
    const grid = root.querySelector<HTMLElement>("#faedah-style-grid");
    if (grid) grid.innerHTML = styleGridHtml();
  });
  const customColor = root.querySelector<HTMLInputElement>("#faedah-font-custom-color");
  customColor?.addEventListener("input", (ev) => {
    const value = (ev.currentTarget as HTMLInputElement).value;
    root.querySelectorAll<HTMLElement>(".studio-font-preview").forEach((el) =>
      el.style.setProperty("--font-accent", value)
    );
  });
  customColor?.addEventListener("change", (ev) => {
    prefs.customAccent = (ev.currentTarget as HTMLInputElement).value;
    prefs.fontMode = "manual";
    savePrefs();
    host.rerender();
  });

  root.addEventListener("click", (ev) => {
    const target = ev.target as HTMLElement;
    const current = job();

    const approveCandidate = target.closest<HTMLButtonElement>("[data-faedah-approve-candidate]");
    if (approveCandidate && current) {
      const index = Number(approveCandidate.dataset.faedahApproveCandidate);
      const candidate = current.candidates[index];
      if (!candidate?.quote || candidate.endSec <= candidate.startSec) {
        formError = t("The quote and timestamps must be valid before approval.");
        host.rerender();
        return;
      }
      const changed = index !== current.selectedCandidate;
      current.selectedCandidate = index;
      current.faedahApproved = true;
      if (changed) {
        current.ideasStale = current.ideas.length > 0;
        current.storyboardStale = current.scenes.length > 0;
        current.storyboardApproved = false;
      }
      current.title = current.title || candidate.title;
      current.sourceCredit =
        current.sourceCredit ||
        [candidate.speaker, candidate.lectureTitle, candidate.channel].filter(Boolean).join(" · ");
      formError = "";
      saveJobs();
      host.rerender();
      return;
    }
    const cloneCandidate = target.closest<HTMLButtonElement>("[data-faedah-clone-candidate]");
    if (cloneCandidate && current) {
      const index = Number(cloneCandidate.dataset.faedahCloneCandidate);
      const clone: FaedahJob = {
        ...structuredClone(current),
        id: `faedah-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        createdAtMs: Date.now(),
        selectedCandidate: index,
        faedahApproved: false,
        ideas: [],
        selectedIdea: 0,
        ideasStale: false,
        scenes: [],
        storyboardApproved: false,
        storyboardStale: false,
        title: "",
        sourceCredit: "",
        rightsConfirmed: false,
        manualAudioName: "",
        accountUuid: "",
        accountName: "",
        status: "belum_video",
        assistantMsgId: null,
        replyText: "",
        error: null,
        media: [],
        approval: null,
        generatedStyleName: "",
        renderStatus: "belum",
        renderError: "",
        finalPath: "",
        finalName: "",
        renderLog: "",
        renderWarnings: [],
      };
      jobs = [clone, ...jobs].slice(0, MAX_JOBS);
      currentJobId = clone.id;
      saveJobs();
      host.rerender();
      return;
    }
    const selectIdea = target.closest<HTMLButtonElement>("[data-faedah-select-idea]");
    if (selectIdea && current) {
      const index = Number(selectIdea.dataset.faedahSelectIdea);
      if (index !== current.selectedIdea) {
        current.selectedIdea = index;
        current.storyboardStale = current.scenes.length > 0;
        current.storyboardApproved = false;
      }
      saveJobs();
      host.rerender();
      return;
    }
    const manualApply = target.closest<HTMLButtonElement>("[data-faedah-manual-apply]");
    if (manualApply) {
      applyManualRaw(manualApply.dataset.faedahManualApply as Stage, host);
      return;
    }
    const transition = target.closest<HTMLButtonElement>("[data-faedah-transition]");
    if (transition) {
      const [kind, id] = (transition.dataset.faedahTransition ?? "").split(":");
      if (FAEDAH_TRANSITIONS.some((x) => x.id === id)) {
        if (kind === "intro") prefs.introTransition = id as FaedahTransitionId;
        else prefs.outroTransition = id as FaedahTransitionId;
        savePrefs();
        host.rerender();
      }
      return;
    }
    const styleCard = target.closest<HTMLButtonElement>("[data-faedah-style]");
    if (styleCard) {
      const name = styleCard.dataset.faedahStyle ?? "";
      prefs.styleName = prefs.styleName === name ? "" : name;
      if (prefs.fontMode === "rekomendasi") applyFontRecommendation();
      savePrefs();
      host.rerender();
      return;
    }
    if (target.closest("#faedah-style-free")) {
      prefs.styleName = "";
      if (prefs.fontMode === "rekomendasi") applyFontRecommendation();
      savePrefs();
      host.rerender();
      return;
    }
    const styleGroup = target.closest<HTMLButtonElement>("[data-faedah-style-group]");
    if (styleGroup) {
      styleGroupFilter = styleGroup.dataset.faedahStyleGroup ?? "";
      host.rerender();
      return;
    }
    const fontModeBtn = target.closest<HTMLButtonElement>("[data-faedah-font-mode]");
    if (fontModeBtn) {
      prefs.fontMode = fontModeBtn.dataset.faedahFontMode === "manual" ? "manual" : "rekomendasi";
      if (prefs.fontMode === "rekomendasi") applyFontRecommendation();
      savePrefs();
      host.rerender();
      return;
    }
    const fontRole = target.closest<HTMLButtonElement>("[data-faedah-font-role]");
    if (fontRole) {
      fontRoleFilter = fontRole.dataset.faedahFontRole ?? "";
      host.rerender();
      return;
    }
    const fontCard = target.closest<HTMLButtonElement>("[data-faedah-font-preset]");
    if (fontCard) {
      prefs.fontPresetId = fontPresetById(fontCard.dataset.faedahFontPreset ?? "").id;
      prefs.fontMode = "manual";
      savePrefs();
      host.rerender();
      return;
    }
    const paletteBtn = target.closest<HTMLButtonElement>("[data-faedah-font-palette]");
    if (paletteBtn) {
      prefs.fontPaletteId = fontPaletteById(paletteBtn.dataset.faedahFontPalette ?? "").id;
      prefs.customAccent = "";
      prefs.fontMode = "manual";
      savePrefs();
      host.rerender();
      return;
    }
    const approve = target.closest<HTMLButtonElement>("[data-faedah-approve]");
    if (approve && current?.approvalMsgId) {
      const decision = approve.dataset.faedahApprove ?? "";
      const stage = current.approvalStage;
      void invoke<ManagerSnapshot>("resolve_direct_approval", {
        providerId: "muse",
        uuid: current.accountUuid,
        msgId: current.approvalMsgId,
        decision,
      })
        .then(async (next) => {
          host.applySnapshot(next);
          current.approval = null;
          current.approvalMsgId = null;
          current.approvalStage = null;
          saveJobs();
          host.rerender();
          // Tahap teks dilanjutkan manual oleh Andro sesudah persetujuan
          // agar tidak ada perintah dobel; generate tersinkron otomatis.
          if (stage && stage !== "generate") {
            formError = t("Approval sent. Press the stage button again to continue.");
            host.rerender();
          }
        })
        .catch((err) => {
          formError = String(err);
          host.rerender();
        });
      return;
    }
    if (target.closest("[data-faedah-cancel]") && current?.assistantMsgId) {
      void invoke<ManagerSnapshot>("cancel_direct_message", {
        providerId: "muse",
        uuid: current.accountUuid,
        msgId: current.assistantMsgId,
      })
        .then((next) => {
          host.applySnapshot(next);
          syncFaedahJobs(next);
          host.rerender();
        })
        .catch((err) => {
          formError = String(err);
          host.rerender();
        });
      return;
    }
    if (target.closest("[data-faedah-continue]")) {
      void generate(state, host, true);
      return;
    }
    const selectJob = target.closest<HTMLButtonElement>("[data-faedah-select-job]");
    if (selectJob) {
      currentJobId = selectJob.dataset.faedahSelectJob ?? currentJobId;
      const selected = job();
      if (selected) {
        draftUrl = selected.youtubeUrl;
        draftTheme = selected.theme;
        draftDuration = selected.targetDurationSec;
        draftRatio = selected.ratio;
        draftTranscript = selected.manualTranscript;
      }
      host.rerender();
      return;
    }
    const deleteJob = target.closest<HTMLButtonElement>("[data-faedah-delete]");
    if (deleteJob) {
      const id = deleteJob.dataset.faedahDelete;
      jobs = jobs.filter((j) => j.id !== id);
      if (id) manualAudioFiles.delete(id);
      if (currentJobId === id) currentJobId = jobs[0]?.id ?? "";
      saveJobs();
      host.rerender();
    }
  });

  bindVpsEvents(root, "faedah", host, (jobId) => jobs.find((j) => j.id === jobId)?.media);
}
