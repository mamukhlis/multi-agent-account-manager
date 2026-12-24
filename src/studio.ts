// Studio Kita — Fase 1: panel generator video.
//
// Dropdown "Model" berisi satu baris "Muse Video 2.0" per akun Muse yang
// terdaftar di aplikasi. Generate mengirim perintah ke akun terpilih lewat
// command Tauri `send_direct_message` yang sudah ada (providerId "muse"),
// lalu memantau pesan asisten yang dibuat backend di snapshot
// (`cueDirectChats`) untuk status, media hasil, error, dan permintaan
// persetujuan. Persetujuan tidak pernah dijawab otomatis: opsi dari akun
// ditampilkan apa adanya dan hanya diteruskan lewat `resolve_direct_approval`
// setelah user menekan tombolnya.
//
// String UI memakai t() dengan kunci sumber Bahasa Inggris; terjemahan
// Indonesianya ada di locales/id.ts (en memakai kunci apa adanya, zh-CN
// jatuh ke Bahasa Inggris untuk string baru ini).
import { invoke } from "@tauri-apps/api/core";
import { escapeHtml, t, tBackend } from "./i18n";
import type {
  AccountRecord,
  DirectApprovalRequest,
  GroupMediaAttachment,
  ManagerSnapshot,
} from "./types";
import { STUDIO_STYLES, STUDIO_STYLE_GROUPS } from "./studio-styles";
import {
  FONT_PALETTES,
  FONT_PRESETS,
  fontPaletteById,
  fontPresetById,
  recommendFontForStyle,
  type FontPalette,
  type FontPreset,
  type FontRole,
} from "./studio-fonts";
import {
  STORYTELLING_STYLES,
  STORY_PREVIEW_SENTENCE,
  storytellingById,
  type StorytellingStyle,
} from "./studio-storytelling";
import {
  ARBO_VOICES,
  arboVoiceById,
  arboVoiceInstalled,
  fetchArboTtsStatus,
  previewArboTts,
  type ArboTtsStatus,
  type ArboVoiceId,
} from "./arbo-tts";
import { accentColors, effectiveTheme } from "./theme";
import { collectJobMessages, estimateJobProgress } from "./job-progress";
import { bindVpsEvents, vpsJobHtml, vpsPanelHtml } from "./vps";
import {
  isVideoStillSettling,
  observeJobOutcome,
  rankAccounts,
  readinessFor,
  seedReadinessFromJobs,
  type SeedJob,
} from "./video-readiness";
import "./studio.css";

/**
 * Muat font preview Style Font lewat satu <link> Google Fonts, hanya saat
 * halaman Studio dibuka. CSP aplikasi sudah
 * mengizinkan fonts.googleapis.com + fonts.gstatic.com. Bila offline, link
 * gagal diam-diam dan preview jatuh ke font stack sistem.
 */
let fontLinkInjected = false;
export function ensureFontPreviewLoaded(): void {
  if (fontLinkInjected || typeof document === "undefined") return;
  fontLinkInjected = true;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href =
    "https://fonts.googleapis.com/css2?family=Anton&family=Archivo:ital,wght@0,600;0,800;0,900;1,800&family=Bangers&family=Barlow+Condensed:ital,wght@0,600;1,700;1,800&family=Barlow:wght@500;600&family=Fredoka:wght@500;600&family=IBM+Plex+Sans:wght@500;600&family=IBM+Plex+Serif:wght@600;700&family=Inter:wght@500;600;800&family=Montserrat:wght@700;800;900&family=Nunito:wght@600;700&family=Patrick+Hand&family=Playfair+Display:wght@700;800&family=Poppins:ital,wght@0,600;1,700;1,800&family=Space+Grotesk:wght@600;700&display=swap";
  document.head.appendChild(link);
}

export interface StudioHost {
  rerender: () => void;
  applySnapshot: (next: ManagerSnapshot) => void;
}

export type StudioJobStatus =
  | "mengirim"
  | "berjalan"
  | "menunggu_persetujuan"
  | "belum_video"
  | "selesai"
  | "gagal"
  | "perlu_login";

interface StudioJob {
  id: string;
  accountUuid: string;
  accountName: string;
  prompt: string;
  ratio: string;
  /** null = durasi menyesuaikan storyboard. */
  durationSec: number | null;
  durationLabel?: string;
  hasReference: boolean;
  styleName?: string;
  styleNote?: string;
  /** Paket tipografi terpilih saat generate (preset font + warna). */
  fontStyleName?: string;
  fontFamily?: string;
  fontSupportFamily?: string;
  fontCharacter?: string;
  fontPaletteName?: string;
  fontAccent?: string;
  fontTextColor?: string;
  fontMode?: "rekomendasi" | "manual";
  /** Style storytelling terpilih saat generate. */
  storytellingName?: string;
  storytellingDirection?: string;
  /** Suara referensi ArboTTS terpilih saat generate. */
  arboVoiceId?: ArboVoiceId;
  arboVoiceName?: string;
  createdAtMs: number;
  /** Waktu perintah generate/lanjutan terakhir dikirim (masa tunggu sinkron). */
  lastDispatchAtMs?: number;
  status: StudioJobStatus;
  assistantMsgId: string | null;
  stageLabel?: string | null;
  replyText: string;
  error: string | null;
  media: GroupMediaAttachment[];
  approval: DirectApprovalRequest | null;
  /** Pesan asisten yang memuat permintaan persetujuan (bisa pesan susulan). */
  approvalMsgId?: string | null;
  /** Media dari balasan sebelumnya, digabung saat job dilanjutkan jadi video. */
  baseMedia?: GroupMediaAttachment[];
  continueCount?: number;
}

interface ReferenceImage {
  name: string;
  mimeType: string;
  size: number;
  dataBase64: string;
  previewUrl: string;
}

const JOBS_STORAGE_KEY = "studio_kita_jobs_v1";
const MAX_JOBS = 60;
export const RATIOS = ["9:16", "16:9", "1:1", "4:5", "5:4", "3:4", "4:3", "2:3", "3:2", "21:9"] as const;
export const DURATIONS = [4, 6, 8, 10, 15, 20, 30, 45, 60, 75, 90] as const;

let jobs: StudioJob[] = loadJobs();
let selectedUuid = "";
let ratio: string = "9:16";
/** null = pilihan "Menyesuaikan storyboard". */
let durationSec: number | null = 6;
let previewScenes: string[] | null = null;
let promptDraft = "";
let reference: ReferenceImage | null = null;
let formError = "";
let styleSearch = "";
let styleGroupFilter = "";
let dispatching = false;

/**
 * Pilihan style animasi + paket font yang dipertahankan antar-render dan
 * antar-restart aplikasi (localStorage). Mode "rekomendasi": preset font dan
 * warna mengikuti style animasi terpilih. Mode "manual": pilihan Andro tidak
 * ditimpa saat style animasi diganti.
 */
// Preset aksen + mode terang/gelap kini milik tema global (theme.ts) agar
// berlaku ke seluruh aplikasi, bukan hanya panel Studio.
interface StudioPrefs {
  styleName: string;
  fontMode: "rekomendasi" | "manual";
  fontPresetId: string;
  fontPaletteId: string;
  customAccent: string;
  /**
   * Khusus Studio Affiliate: video dibuat tanpa subtitle/teks layar.
   * Terpisah dari fontMode/preset/palet bersama, jadi pilihan font
   * Studio Utama tidak ikut berubah dan preset terakhir tetap utuh
   * saat opsi ini dimatikan lagi.
   */
  affiliateNoSubtitle: boolean;
  storytellingId: string;
  arboVoiceId: ArboVoiceId;
  /** Tema tampilan Studio: mode terang/gelap + warna aksen. */
  themeMode: "gelap" | "terang";
  themeAccentId: string;
  themeCustomAccent: string;
}

const PREFS_STORAGE_KEY = "studio_kita_prefs_v1";

function loadPrefs(): StudioPrefs {
  const fallback: StudioPrefs = {
    styleName: "",
    fontMode: "rekomendasi",
    fontPresetId: "broadcast-biru",
    fontPaletteId: "biru-broadcast",
    customAccent: "",
    affiliateNoSubtitle: false,
    storytellingId: "educational",
    arboVoiceId: "nina",
    themeMode: "gelap",
    themeAccentId: "biru",
    themeCustomAccent: "",
  };
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<StudioPrefs>;
    return {
      styleName: typeof parsed.styleName === "string" ? parsed.styleName : "",
      fontMode: parsed.fontMode === "manual" ? "manual" : "rekomendasi",
      fontPresetId: fontPresetById(String(parsed.fontPresetId ?? "")).id,
      fontPaletteId: fontPaletteById(String(parsed.fontPaletteId ?? "")).id,
      customAccent:
        typeof parsed.customAccent === "string" &&
        /^#[0-9a-f]{6}$/i.test(parsed.customAccent)
          ? parsed.customAccent
          : "",
      affiliateNoSubtitle: parsed.affiliateNoSubtitle === true,
      storytellingId: storytellingById(String(parsed.storytellingId ?? "")).id,
      arboVoiceId: arboVoiceById(String(parsed.arboVoiceId ?? "")).id,
      themeMode: parsed.themeMode === "terang" ? "terang" : "gelap",
      themeAccentId: typeof parsed.themeAccentId === "string" ? parsed.themeAccentId : "biru",
      themeCustomAccent:
        typeof parsed.themeCustomAccent === "string" &&
        /^#[0-9a-f]{6}$/i.test(parsed.themeCustomAccent)
          ? parsed.themeCustomAccent
          : "",
    };
  } catch {
    return fallback;
  }
}

const prefs = loadPrefs();
let selectedStyleName = prefs.styleName;
let fontMode: "rekomendasi" | "manual" = prefs.fontMode;
let selectedFontPresetId = prefs.fontPresetId;
let selectedFontPaletteId = prefs.fontPaletteId;
let customAccent = prefs.customAccent;
/** Khusus Studio Affiliate: tanpa subtitle/teks layar (lihat StudioPrefs). */
let affiliateNoSubtitle = prefs.affiliateNoSubtitle;
let fontRoleFilter: FontRole | "" = "";
let selectedStorytellingId = prefs.storytellingId;
let selectedArboVoiceId: ArboVoiceId = prefs.arboVoiceId;
let arboStatus: ArboTtsStatus | null = null;
let arboStatusLoading = false;
let loadingStoryId: string | null = null;
let storyPreviewAudio: HTMLAudioElement | null = null;
let storyPreviewObjectUrl = "";
// Cermin tema global untuk render panel (sumber kebenaran: theme.ts).
function themeMode(): "gelap" | "terang" {
  return effectiveTheme() === "light" ? "terang" : "gelap";
}
/** Style storytelling yang preview suaranya sedang berbunyi (null = diam). */
let playingStoryId: string | null = null;
let storyPreviewError = "";

function savePrefs(): void {
  try {
    const data: StudioPrefs = {
      styleName: selectedStyleName,
      fontMode,
      fontPresetId: selectedFontPresetId,
      fontPaletteId: selectedFontPaletteId,
      customAccent,
      affiliateNoSubtitle,
      storytellingId: selectedStorytellingId,
      arboVoiceId: selectedArboVoiceId,
      // Field tema lama dipertahankan di file prefs (kompatibilitas), tetapi
      // nilainya kini cermin tema global, bukan sumber kebenaran.
      themeMode: themeMode(),
      themeAccentId: accentColors().presetId || "biru",
      themeCustomAccent: accentColors().customAccent,
    };
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Gagal menyimpan preferensi lokal — abaikan.
  }
}

export function selectedFontPreset(): FontPreset {
  return fontPresetById(selectedFontPresetId);
}

/** Palet efektif: palet terpilih, dengan aksen custom bila Andro memilihnya. */
export function selectedFontPalette(): FontPalette {
  const base = fontPaletteById(selectedFontPaletteId);
  return customAccent ? { ...base, accent: customAccent } : base;
}

function fontRecommendation() {
  const style = selectedStyle();
  return recommendFontForStyle(style?.name ?? "", style?.group ?? "");
}

/** Terapkan rekomendasi Muse untuk style animasi saat ini. */
function applyFontRecommendation(): void {
  const rec = fontRecommendation();
  selectedFontPresetId = rec.presetId;
  selectedFontPaletteId = rec.paletteId;
  customAccent = "";
}

/** Style animasi berubah: di mode rekomendasi, font+warna mengikuti. */
function onAnimationStyleChanged(): void {
  if (fontMode === "rekomendasi") applyFontRecommendation();
  savePrefs();
}

// Saat aplikasi dibuka di mode rekomendasi, samakan font+warna dengan
// style animasi tersimpan (mis. setelah update aplikasi).
if (fontMode === "rekomendasi") applyFontRecommendation();

/**
 * Tema tampilan: mode terang/gelap + warna aksen dari tema global
 * (theme.ts), berlaku ke seluruh aplikasi. Pengaturannya ada di
 * Pengaturan → Tampilan (dan segmen tema topbar); hero Studio tidak lagi
 * membawa kontrol tema sendiri atas permintaan Andro. Variabel
 * --studio-* di bawah memetakan token global ke panel.
 */

/** Warna aksen efektif dari tema global. */
function themeColors(): { accent: string; accent2: string; soft: string; onAccent: string } {
  const c = accentColors();
  return { accent: c.accent, accent2: c.accent2, soft: c.soft, onAccent: c.onAccent };
}

export function themeStyleAttr(): string {
  const c = themeColors();
  return `--studio-accent:${c.accent};--studio-accent-2:${c.accent2};--studio-accent-soft:${c.soft};--studio-on-accent:${c.onAccent}`;
}

/** Mode tema Studio saat ini (dipakai Studio Affiliate agar satu tema). */
export function studioThemeMode(): "gelap" | "terang" {
  return themeMode();
}

/** Mode font saat ini: rekomendasi Muse atau pilihan manual Andro. */
export function studioFontMode(): "rekomendasi" | "manual" {
  return fontMode;
}

/** Aksen custom font saat ini ("" = memakai palet). */
export function studioCustomAccent(): string {
  return customAccent;
}

/**
 * Opsi "Tanpa subtitle" khusus Studio Affiliate aktif atau tidak.
 * Tidak berpengaruh apa pun ke panel/perintah Studio Utama.
 */
export function affiliateNoSubtitleEnabled(): boolean {
  return affiliateNoSubtitle;
}

/**
 * Akun Muse Video 2.0 terpilih, dipakai bersama Studio Utama dan Studio
 * Affiliate: pilihan akun di satu studio berlaku juga di studio lain.
 */
export function selectedAccountUuid(state: ManagerSnapshot): string {
  const accounts = museAccounts(state);
  if (!accounts.some((a) => a.uuid === selectedUuid)) {
    selectedUuid = accounts[0]?.uuid ?? "";
  }
  return selectedUuid;
}

export function setSelectedAccountUuid(uuid: string): void {
  selectedUuid = uuid;
}

/**
 * Header hero gradasi berisi judul studio + kartu statistik kaca,
 * meniru kerangka dashboard referensi Andro. Kontrol tema tidak di sini
 * lagi (cukup di Pengaturan); kontrol generate tetap di panel Buat Video.
 */
function heroHtml(selected: AccountRecord | undefined): string {
  const style = selectedStyle();
  const stats: { label: string; value: string; sub: string }[] = [
    {
      label: t("Muse account"),
      value: selected ? accountDisplayName(selected) : t("None yet"),
      sub: selected
        ? [
            selected.authState === "authenticated"
              ? readinessFor(selected.uuid).shortLabel
              : "",
            accountStatusText(selected),
          ]
            .filter(Boolean)
            .join(" · ")
        : t("Add an account in the sidebar"),
    },
    {
      label: t("Animation style"),
      value: style ? style.name : t("Free / let the AI decide"),
      sub: style ? style.group : t("50 styles in the catalog"),
    },
    {
      label: t("Font style"),
      value: selectedFontPreset().name,
      sub: `${selectedFontPreset().font} · ${customAccent ? t("Custom {0}", customAccent) : selectedFontPalette().name}`,
    },
    {
      label: "Storytelling",
      value: storytellingById(selectedStorytellingId).name,
      sub: arboVoiceById(selectedArboVoiceId).name,
    },
  ];
  return `
      <header class="studio-hero">
        <div class="studio-hero-top">
          <div class="studio-hero-heading">
            <h1 class="studio-hero-title">${escapeHtml(t("Studio Kita"))}</h1>
            <p class="studio-hero-sub">${escapeHtml(t("Faceless animation studio — pick an account, a style, and generate."))}</p>
          </div>
        </div>
        <div class="studio-hero-stats">
          ${stats
            .map(
              (st) => `
          <div class="studio-hero-stat">
            <span class="studio-hero-stat-label">${escapeHtml(st.label)}</span>
            <span class="studio-hero-stat-value">${escapeHtml(st.value)}</span>
            <span class="studio-hero-stat-sub">${escapeHtml(st.sub)}</span>
          </div>`
            )
            .join("")}
        </div>
      </header>`;
}


function loadJobs(): StudioJob[] {
  try {
    const raw = localStorage.getItem(JOBS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as StudioJob[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((j) => j && typeof j.id === "string")
      .map((j) =>
        // Job lama yang "selesai" tapi hanya berisi gambar bukan sukses final.
        j.status === "selesai" &&
        !(j.media ?? []).some(
          (m) =>
            m.kind === "video" ||
            (m.mimeType ?? "").toLowerCase().startsWith("video/") ||
            /\.(mp4|webm|mov|m4v|mkv|avi)([?#]|$)/i.test(m.name || m.localPath || m.url || "")
        )
          ? { ...j, status: "belum_video" as StudioJobStatus }
          : j
      )
      .slice(0, MAX_JOBS);
  } catch {
    return [];
  }
}

function saveJobs(): void {
  try {
    localStorage.setItem(JOBS_STORAGE_KEY, JSON.stringify(jobs.slice(0, MAX_JOBS)));
  } catch {
    // Riwayat lokal gagal disimpan (mis. kuota localStorage) — abaikan.
  }
}

export function museAccounts(state: ManagerSnapshot): AccountRecord[] {
  return state.accounts.filter((a) => a.providerId === "muse");
}

export function accountDisplayName(acc: AccountRecord): string {
  const alias = (acc.alias ?? "").trim();
  return alias || t("Muse account");
}

/**
 * Kuota chat terpakai (0-100), bukan jatah generate video. `quotaText`
 * adalah label mentah dari server Muse (mis. "61% used" Bahasa Inggris
 * yang lolos tBackend), jadi persennya diurai dari sana; `quotaPercent`
 * dari backend adalah persen SISA, bukan terpakai.
 */
export function chatQuotaUsedPercent(acc: AccountRecord): number | null {
  const quota = (acc.quotaText ?? "").trim();
  const match =
    quota.match(/(\d+(?:[.,]\d+)?)\s*%\s*used/i) ??
    quota.match(/已使用\s*(\d+(?:[.,]\d+)?)\s*%/) ??
    quota.match(/terpakai\s*(\d+(?:[.,]\d+)?)\s*%/i);
  if (match) {
    const value = Number(match[1].replace(",", "."));
    if (Number.isFinite(value)) return Math.max(0, Math.min(100, Math.round(value)));
  }
  if (typeof acc.quotaPercent === "number") {
    return Math.max(0, Math.min(100, Math.round(100 - acc.quotaPercent)));
  }
  return null;
}

/**
 * Keterangan akun untuk dropdown/hero. Akun yang sudah login tidak lagi
 * ditandai "Sudah login" (akun yang muncul memang sudah login); yang
 * belum login tetap diperingatkan. Persen selalu dilabeli kuota chat.
 */
export function accountStatusText(acc: AccountRecord): string {
  const parts: string[] = [];
  if (acc.authState === "logged_out") parts.push(t("Not logged in"));
  else if (acc.authState !== "authenticated") parts.push(t("Login status unknown"));
  const used = chatQuotaUsedPercent(acc);
  if (used !== null) {
    parts.push(t("chat {0}%", used));
  } else {
    const quota = (acc.quotaText ?? "").trim();
    if (quota) parts.push(t("chat: {0}", tBackend(quota)));
  }
  return parts.join(" · ");
}

/** Job tersimpan satu studio sebagai bahan seed kesiapan generate. */
function storedSeedJobs(storageKey: string): SeedJob[] {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Array<Record<string, unknown>>;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((j) => j && typeof j.id === "string" && typeof j.accountUuid === "string")
      .map((j) => ({
        id: String(j.id),
        accountUuid: String(j.accountUuid),
        status: String(j.status ?? ""),
        createdAtMs: typeof j.createdAtMs === "number" ? j.createdAtMs : Date.now(),
        continueCount: typeof j.continueCount === "number" ? j.continueCount : 0,
        hasVideo: hasVideoMedia((j.media as GroupMediaAttachment[]) ?? []),
        replyText: typeof j.replyText === "string" ? j.replyText : "",
        error: typeof j.error === "string" ? j.error : null,
      }));
  } catch {
    return [];
  }
}

/** Seed kesiapan sekali dari riwayat job kedua studio (idempoten). */
export function ensureReadinessSeeded(): void {
  seedReadinessFromJobs(
    storedSeedJobs(JOBS_STORAGE_KEY),
    storedSeedJobs("studio_affiliate_jobs_v1"),
    storedSeedJobs("studio_faedah_jobs_v1")
  );
}

function rankableAccounts(accounts: AccountRecord[]) {
  return accounts.map((acc) => ({
    uuid: acc.uuid,
    name: accountDisplayName(acc),
    loggedIn: acc.authState === "authenticated",
    chatUsedPercent: chatQuotaUsedPercent(acc),
    acc,
  }));
}

/**
 * Dropdown model bersama kedua studio: opsi terurut rekomendasi kesiapan
 * generate teratas, badge ★ untuk yang direkomendasikan, status kesiapan
 * + video minggu ini + kuota chat per akun. Pilihan user tidak dipindah
 * paksa; hanya urutan opsi dan badge yang berubah.
 */
export function modelFieldHtml(
  accounts: AccountRecord[],
  selectedUuidValue: string,
  selectId: string
): string {
  if (accounts.length === 0) {
    return `<div class="studio-empty-note">${escapeHtml(t("No Muse account yet. Add and log in to a Muse account in the sidebar first, then it will appear here as a Muse Video 2.0 model."))}</div>`;
  }
  ensureReadinessSeeded();
  const ranked = rankAccounts(rankableAccounts(accounts));
  const options = ranked
    .map(({ account, readiness, recommended }) => {
      const acc = account.acc;
      const parts = [`MV 2.0 — ${accountDisplayName(acc)}`];
      if (acc.authState !== "authenticated") {
        parts.push(
          acc.authState === "logged_out"
            ? t("Not logged in")
            : t("Login status unknown")
        );
      } else {
        // Format ringkas: "★ Siap · 2 video · chat 61%".
        parts.push(`${recommended ? "★ " : ""}${readiness.shortLabel}`);
        if (readiness.videosThisWeek > 0) {
          parts.push(t("{0} videos", readiness.videosThisWeek));
        }
      }
      const used = chatQuotaUsedPercent(acc);
      if (used !== null) parts.push(t("chat {0}%", used));
      return `<option value="${escapeHtml(acc.uuid)}" ${acc.uuid === selectedUuidValue ? "selected" : ""}>${escapeHtml(parts.join(" · "))}</option>`;
    })
    .join("");
  return `<select id="${selectId}" class="studio-select" aria-label="${escapeHtml(t("Model"))}">
          ${options}
        </select>
        <p class="studio-note">${escapeHtml(t("Percent = chat quota. Refused status only comes from an explicit refusal in your generate history."))}</p>`;
}

/**
 * Peringatan kecil dekat tombol Generate bila akun terpilih terakhir
 * ditolak / kemungkinan jatah videonya habis. Tidak memblokir generate.
 */
export function readinessWarningHtml(
  accounts: AccountRecord[],
  selectedUuidValue: string
): string {
  const selected = accounts.find((a) => a.uuid === selectedUuidValue);
  if (!selected || selected.authState !== "authenticated") return "";
  ensureReadinessSeeded();
  const readiness = readinessFor(selected.uuid);
  if (readiness.level !== "ragu" && readiness.level !== "habis") return "";
  const ranked = rankAccounts(rankableAccounts(accounts));
  const recommended = ranked.find((r) => r.recommended);
  const suggestion =
    recommended && recommended.account.uuid !== selected.uuid
      ? t("try {0} (★) instead", recommended.account.name)
      : t("try another account first");
  return `<div class="studio-readiness-warning">${escapeHtml(
    t(
      "{0}: {1} — {2}. You can still generate here.",
      accountDisplayName(selected),
      readiness.shortLabel.toLowerCase(),
      suggestion
    )
  )}</div>`;
}

const VIDEO_EXTS = [".mp4", ".webm", ".mov", ".m4v", ".mkv", ".avi"];
const IMAGE_EXTS = [".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".avif", ".heic", ".heif"];

/**
 * Jenis media efektif: jangan hanya percaya `kind` dari backend — file video
 * bisa tiba sebagai kind "file"/"document" dengan ekstensi/mime video, dan
 * sebaliknya gambar .webp harus tetap dikenali sebagai gambar.
 */
export function effectiveMediaKind(m: GroupMediaAttachment): "video" | "image" | "other" {
  const mime = (m.mimeType ?? "").toLowerCase();
  if (m.kind === "video" || mime.startsWith("video/")) return "video";
  const haystacks = [m.name ?? "", m.localPath ?? "", m.url ?? ""].map((v) =>
    v.toLowerCase().split(/[?#]/)[0]
  );
  if (haystacks.some((h) => VIDEO_EXTS.some((ext) => h.endsWith(ext)))) return "video";
  if (m.kind === "image" || mime.startsWith("image/")) return "image";
  if (haystacks.some((h) => IMAGE_EXTS.some((ext) => h.endsWith(ext)))) return "image";
  return "other";
}

export function hasVideoMedia(media: GroupMediaAttachment[]): boolean {
  return media.some((m) => effectiveMediaKind(m) === "video");
}

export function mergeMedia(
  base: GroupMediaAttachment[],
  next: GroupMediaAttachment[]
): GroupMediaAttachment[] {
  const seen = new Set<string>();
  const out: GroupMediaAttachment[] = [];
  for (const m of [...base, ...next]) {
    const key = m.localPath || m.url || m.name || "";
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    out.push(m);
  }
  return out;
}

/**
 * Sinkronkan status job dari pesan asisten di snapshot backend.
 *
 * Satu tugas generate bisa dibalas akun dalam beberapa pesan asisten
 * berurutan (mis. teks "sedang dibuat", lalu gambar referensi, lalu file
 * video sebagai pesan susulan). Karena itu yang dipantau bukan hanya pesan
 * asisten pertama yang tercatat, melainkan seluruh pesan asisten dalam
 * giliran yang sama — sejak pesan tercatat sampai sebelum pesan user
 * berikutnya. Tanpa ini, video yang tiba sebagai pesan susulan tidak
 * pernah masuk galeri, status tertahan di "belum_video", dan user bisa
 * menekan "Lanjutkan jadi video" lagi padahal videonya sudah jadi.
 */
export function syncStudioJobs(state: ManagerSnapshot): void {
  let changed = false;
  for (const job of jobs) {
    if (!job.assistantMsgId) continue;
    if (job.status === "selesai" && hasVideoMedia(job.media)) continue;
    const chat = (state.cueDirectChats ?? []).find(
      (c) => (c.providerId ?? "cue") === "muse" && c.accountUuid === job.accountUuid
    );
    if (!chat) continue;
    const seenIds = new Set<string>();
    const all = [
      ...chat.messages,
      ...(chat.archivedTopics?.flatMap((topic) => topic.messages) ?? []),
    ]
      .filter((m) => {
        if (seenIds.has(m.id)) return false;
        seenIds.add(m.id);
        return true;
      })
      .sort((a, b) => a.createdAtMs - b.createdAtMs);
    const dispatchAtMs = job.lastDispatchAtMs ?? job.createdAtMs;
    const nextDispatchAtMs = jobs
      .filter(
        (other) =>
          other.id !== job.id &&
          other.accountUuid === job.accountUuid &&
          (other.lastDispatchAtMs ?? other.createdAtMs) > dispatchAtMs
      )
      .map((other) => other.lastDispatchAtMs ?? other.createdAtMs)
      .sort((a, b) => a - b)[0];
    const turn = collectJobMessages(
      all,
      job.assistantMsgId,
      dispatchAtMs,
      nextDispatchAtMs
    );
    if (turn.length === 0) continue;
    const latest = turn[turn.length - 1];
    const approvalMsg = turn.find((m) => m.status === "waiting_approval");
    const nextMedia = mergeMedia(
      job.baseMedia ?? [],
      turn.flatMap((m) => m.media ?? [])
    );
    const nextReply =
      [...turn].reverse().find((m) => (m.content ?? "").trim())?.content ?? "";
    const nextApproval = approvalMsg?.pendingApproval ?? null;
    const nextStatus: StudioJobStatus = approvalMsg
      ? "menunggu_persetujuan"
      : // File video sudah tiba di pesan mana pun dalam giliran ini:
        // tugas tuntas, apa pun status pesan terakhirnya.
        hasVideoMedia(nextMedia)
        ? "selesai"
        : latest.status === "needs_auth"
          ? "perlu_login"
          : latest.status === "error"
            ? "gagal"
            : latest.status === "done"
              ? // Pesan "done" tanpa video belum tentu final: generate
                // bisa lanjut di latar belakang main chat dan file-nya
                // tiba sebagai pesan susulan. Selama masa tunggu sinkron
                // job tetap "berjalan", bukan "belum_video/ditolak".
                isVideoStillSettling({
                    dispatchAtMs: job.lastDispatchAtMs ?? job.createdAtMs,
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
      JSON.stringify(job.media) !== JSON.stringify(nextMedia) ||
      JSON.stringify(job.approval) !== JSON.stringify(nextApproval) ||
      job.stageLabel !== (latest.stageLabel ?? null)
    ) {
      job.status = nextStatus;
      job.stageLabel = latest.stageLabel ?? null;
      job.replyText = nextReply;
      job.error = latest.error ?? null;
      job.media = nextMedia;
      job.approval = nextApproval;
      job.approvalMsgId = approvalMsg?.id ?? null;
      changed = true;
    }
  }
  if (changed) saveJobs();
  // Catat hasil bermakna untuk kesiapan generate (idempoten per job).
  ensureReadinessSeeded();
  for (const job of jobs) {
    observeJobOutcome(
      { ...job, hasVideo: hasVideoMedia(job.media) },
      "utama"
    );
  }
}

export function statusLabel(
  status: StudioJobStatus,
  job?: { media: GroupMediaAttachment[] }
): string {
  switch (status) {
    case "mengirim":
      return t("Sending…");
    case "berjalan":
      return t("Generating…");
    case "menunggu_persetujuan":
      return t("Waiting for your approval");
    case "belum_video":
      return job && job.media.some((m) => effectiveMediaKind(m) === "image")
        ? t("Image only — not a video yet")
        : t("No video yet");
    case "selesai":
      return t("Done");
    case "perlu_login":
      return t("Needs re-login");
    case "gagal":
      return t("Failed");
  }
}

export function mediaHtml(media: GroupMediaAttachment[]): string {
  if (media.length === 0) return "";
  return `<div class="studio-media-grid">${media
    .map((m) => {
      const name = escapeHtml(m.name?.trim() || t("Generated result"));
      const downloadBtn = m.localPath
        ? `<button class="mini-btn" data-media-save-cache="${escapeHtml(m.localPath)}" data-media-save-name="${name}" type="button">${escapeHtml(t("Download"))}</button>`
        : m.url
          ? `<a class="mini-btn studio-download-link" href="${escapeHtml(m.url)}" download="${name}" target="_blank" rel="noreferrer">${escapeHtml(t("Download"))}</a>`
          : "";
      const kind = effectiveMediaKind(m);
      if (kind === "video") {
        const src = m.localPath
          ? `data-cache-file="${escapeHtml(m.localPath)}"`
          : `src="${escapeHtml(m.url)}"`;
        return `<div class="studio-media-item"><video class="studio-media-video" ${src} controls preload="metadata" playsinline></video><div class="studio-media-ops"><span class="studio-media-name">${name}</span>${downloadBtn}</div></div>`;
      }
      if (kind === "image") {
        const src = m.localPath
          ? `data-cache-file="${escapeHtml(m.localPath)}"`
          : `src="${escapeHtml(m.url)}"`;
        return `<div class="studio-media-item"><img class="studio-media-img" ${src} alt="${name}" loading="lazy" decoding="async" /><div class="studio-media-ops"><span class="studio-media-name">${name}</span>${downloadBtn}</div></div>`;
      }
      return `<div class="studio-media-item studio-media-file"><div class="studio-media-file-name">${name}</div><div class="studio-media-ops">${downloadBtn}</div></div>`;
    })
    .join("")}</div>`;
}

export function jobProgressHtml(job: {
  status: StudioJobStatus;
  createdAtMs: number;
  lastDispatchAtMs?: number;
  media: GroupMediaAttachment[];
  stageLabel?: string | null;
}): string {
  const progress = estimateJobProgress({
    status: job.status,
    dispatchAtMs: job.lastDispatchAtMs ?? job.createdAtMs,
    hasImage: job.media.some((m) => effectiveMediaKind(m) === "image"),
    hasVideo: hasVideoMedia(job.media),
    stageLabel: job.stageLabel,
  });
  const stage = job.stageLabel?.trim()
    ? ` · ${escapeHtml(tBackend(job.stageLabel.trim()))}`
    : "";
  return `<div class="studio-job-progress" aria-label="${escapeHtml(t("Estimated progress {0}%", progress.percent))}">
      <div class="studio-job-progress-head"><span>${escapeHtml(t(progress.noteKey))}${stage}</span><strong>${progress.percent}%</strong></div>
      <div class="studio-job-progress-track"><div class="studio-job-progress-fill" style="width:${progress.percent}%"></div></div>
      <div class="studio-job-progress-note">${escapeHtml(t("Estimated progress, synced with the target Muse account."))}</div>
    </div>`;
}

function jobHtml(job: StudioJob): string {
  const when = new Date(job.createdAtMs).toLocaleString();
  const running =
    job.status === "mengirim" ||
    job.status === "berjalan" ||
    job.status === "menunggu_persetujuan";
  const approvalHtml =
    job.status === "menunggu_persetujuan" && job.approval
      ? `<div class="studio-approval">
          <div class="studio-approval-title">${escapeHtml(t("Approval needed"))}</div>
          <div class="studio-approval-summary">${escapeHtml(tBackend(job.approval.summary))}</div>
          <div class="studio-approval-actions">
            ${job.approval.options
              .map(
                (opt) =>
                  `<button class="btn mini-test-btn ${opt.destructive ? "danger-outline" : "primary"}" data-studio-approve="${escapeHtml(job.id)}" data-studio-decision="${escapeHtml(opt.decision)}" type="button">${escapeHtml(tBackend(opt.label))}</button>`
              )
              .join("")}
          </div>
        </div>`
      : "";
  const reply =
    job.replyText.trim() && job.status !== "berjalan" && job.status !== "mengirim"
      ? `<details class="studio-job-details"><summary>${escapeHtml(t("Account reply"))}</summary><div class="studio-job-reply">${escapeHtml(job.replyText.trim())}</div></details>`
      : "";
  const continueHtml =
    job.status === "belum_video"
      ? `<div class="studio-continue-note">${escapeHtml(t("No video has arrived in the gallery yet. Check this account's main chat first — if it is still processing, wait; if it stopped at a still image, continue this job into a real video file."))}</div>`
      : "";
  const errorHtml =
    (job.status === "gagal" || job.status === "perlu_login" || job.status === "belum_video") && job.error
      ? `<div class="studio-job-error">${escapeHtml(tBackend(job.error))}</div>`
      : "";
  return `
    <article class="studio-job status-${job.status}">
      <header class="studio-job-head">
        <span class="studio-job-model">Muse Video 2.0 — ${escapeHtml(job.accountName)}</span>
        <span class="studio-job-status">${escapeHtml(statusLabel(job.status, job))}</span>
      </header>
      <div class="studio-job-meta">${escapeHtml(job.ratio)} · ${escapeHtml(job.durationLabel ?? durationLabel(job.durationSec))}${job.styleName ? ` · ${escapeHtml(t("Visual style"))}: ${escapeHtml(job.styleName)}` : ""}${job.fontStyleName ? ` · ${escapeHtml(t("Font style"))}: ${escapeHtml(job.fontStyleName)}${job.fontPaletteName ? ` (${escapeHtml(job.fontPaletteName)})` : ""}` : ""}${job.storytellingName ? ` · Storytelling: ${escapeHtml(job.storytellingName)}` : ""}${job.arboVoiceName ? ` · ${escapeHtml(job.arboVoiceName)}` : ""}${job.hasReference ? ` · ${escapeHtml(t("with reference image"))}` : ""} · ${escapeHtml(when)}</div>
      ${mediaHtml(job.media)}
      ${jobProgressHtml(job)}
      <details class="studio-job-details"><summary>${escapeHtml(t("View prompt"))}</summary><p class="studio-job-prompt">${escapeHtml(job.prompt)}</p></details>
      ${continueHtml}
      ${approvalHtml}
      ${reply}
      ${errorHtml}
      ${vpsJobHtml("utama", job.id, job.media)}
      <div class="studio-job-ops">
        ${running && job.assistantMsgId ? `<button class="mini-link-btn" data-studio-cancel="${escapeHtml(job.id)}" type="button">${escapeHtml(t("Stop"))}</button>` : ""}
        ${job.status === "belum_video" ? `<button class="mini-btn" data-studio-continue="${escapeHtml(job.id)}" type="button">${escapeHtml(t("Continue into video"))}</button>` : ""}
        ${!running ? `<button class="mini-link-btn" data-studio-delete="${escapeHtml(job.id)}" type="button">${escapeHtml(t("Remove from history"))}</button>` : ""}
      </div>
    </article>`;
}

function durationLabel(sec: number | null): string {
  return sec === null ? t("Match storyboard") : t("{0} seconds", sec);
}

/**
 * Urai prompt storyboard menjadi adegan-adegan, murni lokal (tanpa akun,
 * tanpa kuota). Penanda yang dikenali di awal baris: "Adegan 1", "Scene 1",
 * "Shot 1", "Panel 1", atau penomoran "1." / "1)". Tanpa penanda, paragraf
 * yang dipisah baris kosong menjadi adegan; tanpa keduanya, seluruh prompt
 * adalah satu adegan utuh.
 */
function parseStoryboard(prompt: string): string[] {
  const marker =
    /^\s*(?:[-*#>]+\s*)?(?:(?:adegan|scene|shot|panel)\s*(?:ke[-\s]?)?\d+\s*[:.\-\u2013)]?\s*|\d+\s*[.)]\s+)/i;
  const scenes: string[] = [];
  let current: string[] = [];
  let sawMarker = false;
  for (const line of prompt.replace(/\r\n?/g, "\n").split("\n")) {
    const m = line.match(marker);
    if (m) {
      sawMarker = true;
      if (current.join("\n").trim()) scenes.push(current.join("\n").trim());
      current = [line.slice(m[0].length)];
    } else {
      current.push(line);
    }
  }
  if (current.join("\n").trim()) scenes.push(current.join("\n").trim());
  if (sawMarker) return scenes.length ? scenes : [prompt.trim()];
  const paragraphs = prompt
    .split(/\n\s*\n/)
    .map((x) => x.trim())
    .filter(Boolean);
  return paragraphs.length ? paragraphs : [prompt.trim()];
}

function storyboardPreviewHtml(): string {
  if (!previewScenes) return "";
  const style = selectedStyle();
  const meta = `${escapeHtml(ratio)} \u00b7 ${escapeHtml(durationLabel(durationSec))}`;
  const cards = previewScenes
    .map(
      (scene, i) => `
      <article class="studio-scene-card">
        <div class="studio-scene-visual">
          ${style ? `<img src="${escapeHtml(style.thumb)}" alt="${escapeHtml(style.name)}" loading="lazy" decoding="async" />` : `<span class="studio-scene-visual-empty">${escapeHtml(ratio)}</span>`}
          <span class="studio-scene-badge">${escapeHtml(t("Text preview"))}</span>
        </div>
        <div class="studio-scene-body">
          <div class="studio-scene-head">${escapeHtml(t("Scene {0}", i + 1))}</div>
          <p class="studio-scene-text">${escapeHtml(scene)}</p>
          <div class="studio-job-meta">${meta}${style ? ` \u00b7 ${escapeHtml(t("Visual style"))}: ${escapeHtml(style.name)}` : ` \u00b7 ${escapeHtml(t("No catalog style selected."))}`}</div>
        </div>
      </article>`
    )
    .join("");
  return `
          <section class="studio-preview" aria-label="${escapeHtml(t("Storyboard Preview"))}">
            <div class="studio-gallery-head">
              <h3 class="studio-preview-title">${escapeHtml(t("Storyboard Preview"))}</h3>
              <span class="studio-job-meta">${escapeHtml(t("{0} scenes", previewScenes.length))}</span>
            </div>
            <p class="studio-note">${escapeHtml(t("Text preview parsed locally from your prompt \u2014 not a generated result and no quota used. The image is the selected style example."))}</p>
            <div class="studio-scene-grid">${cards}</div>
            <div class="studio-preview-ops">
              <button id="studio-preview-approve" class="studio-generate-btn studio-preview-approve" type="button">${escapeHtml(t("Approve & Create Video"))}</button>
              <button id="studio-preview-edit" class="mini-btn" type="button">${escapeHtml(t("Edit Prompt"))}</button>
            </div>
          </section>`;
}

function selectedStyle() {
  return STUDIO_STYLES.find((st) => st.name === selectedStyleName) ?? null;
}

function styleGridHtml(): string {
  const q = styleSearch.trim().toLowerCase();
  const list = STUDIO_STYLES.filter(
    (st) =>
      (!styleGroupFilter || st.group === styleGroupFilter) &&
      (!q || st.name.toLowerCase().includes(q))
  );
  if (list.length === 0) {
    return `<div class="studio-empty-note">${escapeHtml(t("No styles match your search."))}</div>`;
  }
  return list
    .map(
      (st) => `
      <button class="studio-style-card ${st.name === selectedStyleName ? "active" : ""}" data-studio-style="${escapeHtml(st.name)}" type="button" aria-pressed="${st.name === selectedStyleName}">
        <img src="${escapeHtml(st.thumb)}" alt="${escapeHtml(st.name)}" loading="lazy" decoding="async" />
        <span class="studio-style-name">${escapeHtml(st.name)}</span>
        <span class="studio-style-group">${escapeHtml(st.group)}</span>
        ${st.note ? `<span class="studio-style-note">${escapeHtml(st.note)}</span>` : ""}
        ${st.name === selectedStyleName ? `<span class="studio-style-check">${escapeHtml(t("Selected"))}</span>` : ""}
      </button>`
    )
    .join("");
}

function styleCatalogHtml(): string {
  const style = selectedStyle();
  return `
      <section class="studio-panel studio-catalog">
        <h2 class="studio-title">${escapeHtml(t("Animation Style Catalog"))}</h2>
        <div class="studio-catalog-top">
          <button class="studio-seg-btn studio-free-btn ${style ? "" : "active"}" id="studio-style-free" type="button">${escapeHtml(t("Free / let the AI decide"))}</button>
          <span class="studio-model-status">${escapeHtml(style ? t("Selected style: {0}", style.name) : t("No catalog style selected."))}</span>
        </div>
        <input id="studio-style-search" class="studio-select studio-style-search" type="search" placeholder="${escapeHtml(t("Search styles, e.g. needle, anime, clay…"))}" value="${escapeHtml(styleSearch)}" aria-label="${escapeHtml(t("Search styles, e.g. needle, anime, clay…"))}" />
        <div class="studio-seg studio-style-filters" role="group" aria-label="${escapeHtml(t("Animation Style Catalog"))}">
          <button class="studio-seg-btn ${styleGroupFilter === "" ? "active" : ""}" data-studio-style-group="" type="button">${escapeHtml(t("All"))}</button>
          ${STUDIO_STYLE_GROUPS.map(
            (g) =>
              `<button class="studio-seg-btn ${styleGroupFilter === g ? "active" : ""}" data-studio-style-group="${g}" type="button">${g}</button>`
          ).join("")}
        </div>
        <p class="studio-note">${escapeHtml(t("50 styles. Click a card to select it; click again to clear."))}</p>
        <div class="studio-style-grid" id="studio-style-grid">${styleGridHtml()}</div>
        <p class="studio-note">${escapeHtml(t("Style catalog source: @ai.withphil"))}</p>
      </section>`;
}

const FONT_ROLES: { id: FontRole | ""; labelKey: string }[] = [
  { id: "", labelKey: "All" },
  { id: "subtitle", labelKey: "Subtitle" },
  { id: "title", labelKey: "Title" },
  { id: "lower", labelKey: "Lower-third" },
  { id: "upper", labelKey: "Upper (source/credit)" },
];

function fontRoleLabel(role: FontRole): string {
  return t(FONT_ROLES.find((r) => r.id === role)?.labelKey ?? role);
}

/**
 * Preview mini lower-third meniru gambar referensi: nama besar + jabatan
 * kecil di atas latar gelap, memakai warna palet terpilih dan font preset
 * (Google Fonts bila online, fallback font sistem bila offline).
 */
function fontPreviewHtml(preset: FontPreset, palette: FontPalette): string {
  const vars =
    `--font-accent:${palette.accent};--font-text:${palette.text};` +
    `--font-sub:${palette.sub};--font-bg:${palette.bg};--font-on-accent:${palette.onAccent}`;
  const family = `'${preset.font}', 'Segoe UI', Arial, sans-serif`;
  const support = `'${preset.supportFont}', 'Segoe UI', Arial, sans-serif`;
  return `
        <span class="studio-font-preview variant-${preset.variant}" style="${vars}">
          <span class="studio-font-preview-name" style="font-family:${family}">${escapeHtml(t("SAMPLE"))}</span>
          <span class="studio-font-preview-sub" style="font-family:${support}">${escapeHtml(t("Job title / caption"))}</span>
          <span class="studio-font-preview-sentence" style="font-family:${family}">${escapeHtml(t("Blue fire in the crater"))}</span>
        </span>`;
}

function fontGridHtml(
  context: "utama" | "affiliate" = "utama",
  disabled = false
): string {
  const palette = selectedFontPalette();
  const rec = fontRecommendation();
  const list = FONT_PRESETS.filter(
    (p) => !fontRoleFilter || p.roles.includes(fontRoleFilter)
  );
  if (list.length === 0) {
    return `<div class="studio-empty-note">${escapeHtml(t("No font styles fit this role."))}</div>`;
  }
  return list
    .map((preset) => {
      const active = preset.id === selectedFontPresetId;
      const recommended = preset.id === rec.presetId;
      return `
      <button class="studio-font-card ${active ? "active" : ""}" data-studio-font-preset="${preset.id}" type="button" aria-pressed="${active}" ${disabled ? "disabled" : ""}>
        ${fontPreviewHtml(preset, palette)}
        <span class="studio-style-name">${escapeHtml(preset.name)}</span>
        <span class="studio-style-group">${escapeHtml(preset.font)} + ${escapeHtml(preset.supportFont)}</span>
        <span class="studio-font-roles">${preset.roles.map((r) => `<span class="studio-font-role-badge">${escapeHtml(fontRoleLabel(r))}</span>`).join("")}</span>
        ${recommended ? `<span class="studio-font-rec-badge">${escapeHtml(context === "utama" && selectedStyle() ? t("Recommended for {0}", selectedStyle()!.name) : t("Muse recommendation"))}</span>` : ""}
        ${active ? `<span class="studio-style-check">${escapeHtml(t("Selected"))}</span>` : ""}
      </button>`;
    })
    .join("");
}

export function fontPanelHtml(context: "utama" | "affiliate" = "utama"): string {
  const preset = selectedFontPreset();
  const palette = selectedFontPalette();
  const rec = fontRecommendation();
  const style = selectedStyle();
  // "Tanpa subtitle" hanya ada di Studio Affiliate; Studio Utama tidak
  // pernah menampilkannya dan tidak terpengaruh flag ini.
  const noSubtitle = context === "affiliate" && affiliateNoSubtitle;
  return `
      <section class="studio-panel studio-font-panel ${noSubtitle ? "studio-font-panel--no-subtitle" : ""}">
        <h2 class="studio-title">${escapeHtml(t("Font Style"))}</h2>
        <p class="studio-note studio-font-workflow">${escapeHtml(context === "affiliate" ? t("This font package is used for on-screen text in the affiliate video (product name, price, call to action). You can change it anytime; your manual choice will not be overwritten. Pick No subtitles if the video should have no on-screen text at all.") : t("Workflow: pick the animation style first, then Muse recommends a matching font and color. You can change them anytime; your manual choice will not be overwritten."))}</p>
        <div class="studio-seg studio-font-mode" role="group" aria-label="${escapeHtml(t("Font Style"))}">
          <button class="studio-seg-btn ${!noSubtitle && fontMode === "rekomendasi" ? "active" : ""}" data-studio-font-mode="rekomendasi" type="button" aria-pressed="${!noSubtitle && fontMode === "rekomendasi"}">${escapeHtml(t("Muse recommendation"))}</button>
          <button class="studio-seg-btn ${!noSubtitle && fontMode === "manual" ? "active" : ""}" data-studio-font-mode="manual" type="button" aria-pressed="${!noSubtitle && fontMode === "manual"}">${escapeHtml(t("Pick my own"))}</button>
          ${context === "affiliate" ? `<button class="studio-seg-btn ${noSubtitle ? "active" : ""}" data-studio-font-mode="tanpa-subtitle" type="button" aria-pressed="${noSubtitle}">${escapeHtml(t("No subtitles"))}</button>` : ""}
        </div>
        <div class="studio-model-status">${escapeHtml(
          noSubtitle
            ? t("No subtitles: the video is made with no on-screen text at all.")
            : fontMode === "rekomendasi"
              ? context === "affiliate"
                ? t("Muse recommendation: {0} · {1}", fontPresetById(rec.presetId).name, fontPaletteById(rec.paletteId).name)
                : t("Recommended for {0}: {1} · {2} — {3}", style?.name ?? t("Free / let the AI decide"), fontPresetById(rec.presetId).name, fontPaletteById(rec.paletteId).name, rec.reason)
              : t("Your choice: {0} · {1}", preset.name, customAccent ? t("Custom color {0}", customAccent) : palette.name)
        )}</div>
        <div class="studio-seg studio-style-filters" role="group" aria-label="${escapeHtml(t("Font role"))}">
          ${FONT_ROLES.map(
            (r) =>
              `<button class="studio-seg-btn ${fontRoleFilter === r.id ? "active" : ""}" data-studio-font-role="${r.id}" type="button" ${noSubtitle ? "disabled" : ""}>${escapeHtml(t(r.labelKey))}</button>`
          ).join("")}
        </div>
        <div class="studio-font-grid">${fontGridHtml(context, noSubtitle)}</div>
        <label class="studio-label">${escapeHtml(t("Color preference"))}</label>
        <div class="studio-palette-row">
          ${FONT_PALETTES.map(
            (p) => `
          <button class="studio-palette-swatch ${p.id === selectedFontPaletteId && !customAccent ? "active" : ""}" data-studio-font-palette="${p.id}" type="button" aria-pressed="${p.id === selectedFontPaletteId && !customAccent}" title="${escapeHtml(p.name)}" style="background:${p.bg};color:${p.text}" ${noSubtitle ? "disabled" : ""}>
            <span class="studio-palette-chip" aria-hidden="true"><span style="background:${p.accent}"></span><span style="background:${p.text}"></span><span style="background:${p.sub}"></span></span>
            <span>${escapeHtml(p.name)}</span>
          </button>`
          ).join("")}
          <label class="studio-palette-swatch studio-palette-custom ${customAccent ? "active" : ""}" title="${escapeHtml(t("Custom accent color"))}" style="background:${palette.bg};color:${palette.text}">
            <span class="studio-palette-chip studio-palette-chip-custom" style="background:${escapeHtml(customAccent || palette.accent)}" aria-hidden="true"></span>
            <input id="studio-font-custom-color" type="color" value="${escapeHtml(customAccent || palette.accent)}" aria-label="${escapeHtml(t("Custom accent color"))}" ${noSubtitle ? "disabled" : ""} />
            <span>${escapeHtml(customAccent ? t("Custom {0}", customAccent) : t("Custom color"))}</span>
          </label>
        </div>
        <p class="studio-note">${escapeHtml(noSubtitle ? t("No subtitles is on for Studio Affiliate only: preset, role filter, and colors are off, and your last font choice is kept for when you turn it back on.") : t("The chosen font package applies to subtitle, title, lower-third, and upper (source/credit) text. It is sent as an instruction to the selected Muse account; the result follows that account's capability."))}</p>
      </section>`;
}

function storytellingPanelHtml(): string {
  const selectedVoice = arboVoiceById(selectedArboVoiceId);
  const voiceReady =
    arboStatus?.runtimeInstalled && arboVoiceInstalled(arboStatus, selectedVoice.id);
  const downloadNote = !arboStatus
    ? t("Checking ArboTTS installation…")
    : voiceReady
      ? t("{0} is installed and ready offline.", selectedVoice.name)
      : t(
          "First preview downloads the Piper engine (about {0} MB) and {1} (about {2} MB) once, then it works offline.",
          arboStatus.runtimeDownloadMb,
          selectedVoice.name,
          arboStatus.voiceDownloadMb
        );
  return `
      <section class="studio-panel studio-story-panel">
        <h2 class="studio-title">${escapeHtml(t("Storytelling Style"))}</h2>
        <p class="studio-note studio-font-workflow">${escapeHtml(t("Pick how the story is told and how the narration voice should sound. Press play to hear a short preview of each voice character; the same sample sentence is used for every style so you can compare."))}</p>
        <div class="studio-arbo-voices" role="group" aria-label="${escapeHtml(t("ArboTTS voice"))}">
          ${ARBO_VOICES.map((voice) => {
            const active = voice.id === selectedArboVoiceId;
            const installed = arboVoiceInstalled(arboStatus, voice.id);
            return `
          <button class="studio-arbo-voice ${active ? "active" : ""}" data-studio-arbo-voice="${voice.id}" type="button" aria-pressed="${active}">
            <span class="studio-arbo-voice-head"><strong>${escapeHtml(voice.name)}</strong>${active ? `<span class="studio-story-check">${escapeHtml(t("Selected"))}</span>` : ""}</span>
            <span>${escapeHtml(t(voice.descriptionKey))}</span>
            <span class="studio-arbo-voice-state">${escapeHtml(installed ? t("Installed") : t("Downloads on first preview"))}</span>
          </button>`;
          }).join("")}
        </div>
        <p class="studio-note">${escapeHtml(downloadNote)}</p>
        <div class="studio-story-grid">
          ${STORYTELLING_STYLES.map((style) => {
            const active = style.id === selectedStorytellingId;
            const playing = playingStoryId === style.id;
            const loading = loadingStoryId === style.id;
            return `
          <article class="studio-story-card ${active ? "active" : ""}" data-studio-story-card="${style.id}" aria-pressed="${active}">
            <div class="studio-story-head">
              <span class="studio-story-name">${escapeHtml(style.name)}</span>
              ${active ? `<span class="studio-story-check">${escapeHtml(t("Selected"))}</span>` : ""}
            </div>
            <p class="studio-story-desc">${escapeHtml(t(style.descriptionKey))}</p>
            <p class="studio-story-voice"><strong>${escapeHtml(t("Voice character"))}:</strong> ${escapeHtml(t(style.voiceKey))}</p>
            <div class="studio-font-roles">
              <span class="studio-font-role-badge">${escapeHtml(t(style.tempoKey))}</span>
              <span class="studio-font-role-badge">${escapeHtml(selectedVoice.name)}</span>
            </div>
            <button class="studio-story-play ${playing ? "playing" : ""}" data-studio-story-play="${style.id}" type="button" aria-pressed="${playing}" ${loadingStoryId && !loading ? "disabled" : ""}>${escapeHtml(loading ? t("Preparing ArboTTS…") : playing ? t("■ Stop preview") : t("▶ Play voice preview"))}</button>
          </article>`;
          }).join("")}
        </div>
        ${storyPreviewError ? `<div class="studio-form-error">${escapeHtml(storyPreviewError)}</div>` : ""}
        <p class="studio-note">${escapeHtml(t("Preview uses the real ArboTTS voice on this computer. The final video voice still follows the selected Muse account, directed to match this voice character and storytelling style."))}</p>
      </section>`;
}

/** Ambil status pemasangan ArboTTS sekali, lalu render ulang panel. */
function ensureArboStatus(host: StudioHost): void {
  if (arboStatus || arboStatusLoading) return;
  arboStatusLoading = true;
  void fetchArboTtsStatus()
    .then((status) => {
      arboStatus = status;
    })
    .catch(() => {
      arboStatus = {
        runtimeInstalled: false,
        ninaInstalled: false,
        omarInstalled: false,
        runtimeDownloadMb: 22,
        voiceDownloadMb: 61,
      };
    })
    .finally(() => {
      arboStatusLoading = false;
      host.rerender();
    });
}

/** Hentikan preview ArboTTS yang sedang berbunyi. */
function stopStoryPreview(): void {
  playingStoryId = null;
  if (storyPreviewAudio) {
    storyPreviewAudio.pause();
    storyPreviewAudio.removeAttribute("src");
    storyPreviewAudio = null;
  }
  if (storyPreviewObjectUrl) {
    URL.revokeObjectURL(storyPreviewObjectUrl);
    storyPreviewObjectUrl = "";
  }
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

/**
 * Putar preview satu style storytelling memakai suara ArboTTS terpilih.
 * Backend mengunduh mesin + suara saat pertama dipakai, lalu membuat WAV
 * lokal; tempo mengikuti style. Hanya satu preview berbunyi pada satu waktu.
 */
async function toggleStoryPreview(
  style: StorytellingStyle,
  host: StudioHost
): Promise<void> {
  if (playingStoryId === style.id) {
    stopStoryPreview();
    host.rerender();
    return;
  }
  if (loadingStoryId) return;
  stopStoryPreview();
  storyPreviewError = "";
  loadingStoryId = style.id;
  host.rerender();
  try {
    const result = await previewArboTts(
      selectedArboVoiceId,
      STORY_PREVIEW_SENTENCE,
      style.rate
    );
    arboStatus = {
      runtimeInstalled: true,
      ninaInstalled:
        selectedArboVoiceId === "nina" || Boolean(arboStatus?.ninaInstalled),
      omarInstalled:
        selectedArboVoiceId === "omar" || Boolean(arboStatus?.omarInstalled),
      runtimeDownloadMb: arboStatus?.runtimeDownloadMb ?? 22,
      voiceDownloadMb: arboStatus?.voiceDownloadMb ?? 61,
    };
    const blob = base64ToBlob(result.audioBase64, "audio/wav");
    storyPreviewObjectUrl = URL.createObjectURL(blob);
    const audio = new Audio(storyPreviewObjectUrl);
    storyPreviewAudio = audio;
    playingStoryId = style.id;
    const done = () => {
      if (playingStoryId === style.id) {
        stopStoryPreview();
        host.rerender();
      }
    };
    audio.onended = done;
    audio.onerror = done;
    loadingStoryId = null;
    host.rerender();
    await audio.play();
  } catch (err) {
    stopStoryPreview();
    storyPreviewError = String(err);
  } finally {
    if (loadingStoryId === style.id) loadingStoryId = null;
    host.rerender();
  }
}

export function renderStudioStage(state: ManagerSnapshot): string {
  ensureFontPreviewLoaded();
  syncStudioJobs(state);
  const accounts = museAccounts(state);
  selectedAccountUuid(state);
  const selected = accounts.find((a) => a.uuid === selectedUuid);

  const modelField = modelFieldHtml(accounts, selectedUuid, "studio-model-select");

  const referenceHtml = reference
    ? `<div class="studio-reference-preview">
        <img src="${escapeHtml(reference.previewUrl)}" alt="${escapeHtml(reference.name)}" />
        <span class="studio-reference-name">${escapeHtml(reference.name)}</span>
        <button class="mini-link-btn" id="studio-reference-remove" type="button">${escapeHtml(t("Remove"))}</button>
      </div>`
    : `<label class="studio-reference-picker">
        <input id="studio-reference-input" type="file" accept="image/*" hidden />
        <span>${escapeHtml(t("Add reference / start-frame image (optional)"))}</span>
      </label>`;

  const canGenerate = accounts.length > 0 && !dispatching;
  return `
    <main class="wx-stage studio-stage studio-theme-${themeMode()}" style="${themeStyleAttr()}">
      <div class="studio-hero-wrap">${heroHtml(selected)}</div>
      <div class="studio-layout">
        <section class="studio-panel">
          <h2 class="studio-title">${escapeHtml(t("Create Video"))}</h2>
          <label class="studio-label" for="studio-model-select">${escapeHtml(t("Model"))}</label>
          ${modelField}
          <label class="studio-label" for="studio-prompt">${escapeHtml(t("Prompt"))}</label>
          <textarea id="studio-prompt" class="studio-prompt" rows="5" placeholder="${escapeHtml(t("Describe the scene you want…"))}">${escapeHtml(promptDraft)}</textarea>
          <div class="studio-model-status">${escapeHtml(selectedStyle() ? t("Selected style: {0}", selectedStyle()!.name) : t("No catalog style selected."))}</div>
          <div class="studio-model-status">${escapeHtml(t("Font style: {0} ({1}) · Color: {2} · {3}", selectedFontPreset().name, selectedFontPreset().font, customAccent ? t("Custom {0}", customAccent) : selectedFontPalette().name, fontMode === "rekomendasi" ? t("Muse recommendation") : t("Pick my own")))}</div>
          <div class="studio-model-status">Storytelling: ${escapeHtml(storytellingById(selectedStorytellingId).name)} · ${escapeHtml(arboVoiceById(selectedArboVoiceId).name)}</div>
          <div class="studio-row">
            <div class="studio-field">
              <label class="studio-label" for="studio-ratio-select">${escapeHtml(t("Aspect ratio"))}</label>
              <select id="studio-ratio-select" class="studio-select" aria-label="${escapeHtml(t("Aspect ratio"))}">
                ${RATIOS.map((r) => `<option value="${r}" ${ratio === r ? "selected" : ""}>${r}</option>`).join("")}
              </select>
            </div>
            <div class="studio-field">
              <label class="studio-label" for="studio-duration-select">${escapeHtml(t("Duration"))}</label>
              <select id="studio-duration-select" class="studio-select" aria-label="${escapeHtml(t("Duration"))}">
                <option value="storyboard" ${durationSec === null ? "selected" : ""}>${escapeHtml(t("Match storyboard"))}</option>
                ${DURATIONS.map((d) => `<option value="${d}" ${durationSec === d ? "selected" : ""}>${escapeHtml(t("{0} seconds", d))}</option>`).join("")}
              </select>
            </div>
          </div>
          ${referenceHtml}
          ${formError ? `<div class="studio-form-error">${escapeHtml(formError)}</div>` : ""}
          ${readinessWarningHtml(accounts, selectedUuid)}
          <button id="studio-preview-btn" class="studio-preview-btn" type="button">
            ${escapeHtml(t("Preview Storyboard"))}
          </button>
          <button id="studio-generate-btn" class="studio-generate-btn" type="button" ${canGenerate ? "" : "disabled"}>
            ${escapeHtml(dispatching ? t("Sending…") : t("Generate"))}
          </button>
          <p class="studio-note">${escapeHtml(t("The result follows the capability of the selected Muse account; ratio and duration are requests, not guaranteed specs."))}</p>
        </section>
        <section class="studio-gallery">
          <div class="studio-gallery-head">
            <h2 class="studio-title">${escapeHtml(t("Results"))}</h2>
            ${jobs.some((j) => j.status === "selesai" || j.status === "gagal" || j.status === "belum_video") ? `<button class="mini-link-btn" id="studio-clear-finished" type="button">${escapeHtml(t("Clear finished"))}</button>` : ""}
          </div>
          ${storyboardPreviewHtml()}
          ${
            jobs.length === 0 && !previewScenes
              ? `<div class="studio-empty-note">${escapeHtml(t("No generations yet. Pick a Muse Video 2.0 model, write a prompt, and press Generate."))}</div>`
              : jobs.map(jobHtml).join("")
          }
        </section>
      </div>
      <div class="studio-vps-wrap">${vpsPanelHtml("utama")}</div>
      <div class="studio-catalogs-wrap">${styleCatalogHtml()}${fontPanelHtml()}</div>
      <div class="studio-story-wrap">${storytellingPanelHtml()}</div>
    </main>`;
}

/**
 * Instruksi tipografi wajib untuk akun Muse: paket font terpilih diterapkan
 * konsisten ke subtitle, title, lower-third, dan upper (source/credit).
 * Job lama tanpa data font memakai pilihan font saat ini.
 */
export function typographyLines(
  job: Pick<
    StudioJob,
    | "fontStyleName"
    | "fontFamily"
    | "fontSupportFamily"
    | "fontCharacter"
    | "fontPaletteName"
    | "fontAccent"
    | "fontTextColor"
    | "storytellingName"
    | "storytellingDirection"
  >
): string[] {
  const preset = selectedFontPreset();
  const palette = selectedFontPalette();
  const name = job.fontStyleName ?? preset.name;
  const font = job.fontFamily ?? preset.font;
  const support = job.fontSupportFamily ?? preset.supportFont;
  const character = job.fontCharacter ?? preset.character;
  const paletteName = job.fontPaletteName ?? palette.name;
  const accent = job.fontAccent ?? palette.accent;
  const textColor = job.fontTextColor ?? palette.text;
  return [
    `- Style font / tipografi WAJIB: "${name}" — font utama ${font}, font pendukung ${support} (Google Fonts; bila font persisnya tidak tersedia, dekati karakternya sedekat mungkin). Karakter: ${character}.`,
    `- Warna tipografi: palet "${paletteName}", warna aksen ${accent}, warna teks utama ${textColor}. Pakai warna aksen untuk blok/garis/outline/highlight, bukan mengganti seluruh teks menjadi warna aksen.`,
    "- Terapkan paket font yang sama secara konsisten di seluruh video untuk semua teks layar: title/judul besar dan mencolok; subtitle di bagian bawah, terbaca jelas dengan outline atau bayangan gelap dan kontras tinggi terhadap latar; lower-third berisi nama besar + jabatan/keterangan kecil di bawahnya; upper (source/credit) kecil di bagian atas untuk sumber/kredit bila ada.",
    "- Teks layar harus selalu terbaca, tidak menutupi subjek utama, tidak terpotong tepi frame, dan ejaannya persis seperti pada prompt/storyboard.",
  ];
}

/**
 * Arahan storytelling + karakter suara anti-"AI slop" untuk akun Muse.
 * Job lama tanpa data storytelling memakai pilihan saat ini.
 */
function storytellingLines(
  job: Pick<
    StudioJob,
    "storytellingName" | "storytellingDirection" | "arboVoiceId" | "arboVoiceName"
  >
): string[] {
  const style = storytellingById(selectedStorytellingId);
  const name = job.storytellingName ?? style.name;
  const direction = job.storytellingDirection ?? style.direction;
  const voice = arboVoiceById(job.arboVoiceId ?? selectedArboVoiceId);
  return [
    `- Style storytelling WAJIB: ${name}. ${direction}.`,
    `- Suara narasi WAJIB mengikuti ${voice.direction}.`,
    "- Narasi/suara WAJIB terdengar seperti manusia bercerita, BUKAN suara AI yang datar (hindari AI slop): intonasi naik-turun natural mengikuti makna kalimat, tempo bervariasi (melambat di momen penting, mengalir di bagian penjelasan), jeda napas alami antar kalimat dan sebelum kalimat kunci, penekanan pada kata kunci, pengucapan Bahasa Indonesia yang jelas dan natural, emosi sesuai style storytelling di atas.",
    "- Hindari: nada robotik/monoton, membaca terlalu cepat tanpa jeda, intonasi yang sama di semua kalimat, membaca tanda baca dengan suara, dan pengucapan kaku seperti mesin. Bila storyboard menyediakan narasi, ucapkan isinya dengan karakter suara ini tanpa mengubah fakta; sesuaikan panjang jeda dengan ritme adegan, jangan memadatkan narasi.",
  ];
}

function buildCommand(job: Pick<StudioJob, "prompt" | "ratio" | "durationSec" | "hasReference" | "styleName" | "styleNote" | "fontStyleName" | "fontFamily" | "fontSupportFamily" | "fontCharacter" | "fontPaletteName" | "fontAccent" | "fontTextColor" | "storytellingName" | "storytellingDirection" | "arboVoiceId" | "arboVoiceName">): string {
  const lines = [
    "Buatkan VIDEO untuk saya memakai kemampuan generate video kamu, dengan ketentuan berikut:",
    `- Adegan/prompt: ${job.prompt}`,
    `- Rasio aspek: ${job.ratio}`,
    ...(job.durationSec === null
      ? [
          "- Durasi: MENYESUAIKAN STORYBOARD. Perkirakan waktu yang dibutuhkan tiap adegan pada prompt/storyboard di atas, termasuk dialog/narasi bila ada, lalu buat video sepanjang total perkiraan itu.",
          "- Jangan memadatkan, mempercepat, atau memotong adegan maupun audio demi mengejar durasi tertentu; ritme tiap adegan harus natural dan utuh.",
          "- Bila total durasi storyboard melebihi kemampuanmu dalam satu klip, buat segmen-segmen berurutan sesuai urutan adegan lalu gabungkan semuanya menjadi SATU file video akhir sebelum dikirim; jangan kirim segmen terpisah sebagai hasil akhir.",
        ]
      : [
          `- Durasi yang diminta: sekitar ${job.durationSec} detik (sesuaikan dengan kemampuanmu bila tidak bisa persis).`,
        ]),
  ];
  if (job.styleName) {
    lines.push(
      `- Gaya visual WAJIB: ${job.styleName}${job.styleNote ? ` (${job.styleNote})` : ""}. Terapkan gaya animasi ini secara konsisten di seluruh video, dari frame pertama sampai terakhir; jangan berganti gaya di tengah.`
    );
  }
  if (job.durationSec !== null && job.durationSec > 10) {
    lines.push(
      `- Durasi sekitar ${job.durationSec} detik dalam SATU file video akhir. Bila kemampuanmu per klip terbatas, buat beberapa segmen berurutan lalu gabungkan semuanya menjadi satu file video akhir sebelum dikirim; jangan kirim segmen-segmen terpisah sebagai hasil akhir.`
    );
  }
  lines.push(...typographyLines(job));
  lines.push(...storytellingLines(job));
  if (job.hasReference) {
    lines.push(
      "- Gambar terlampir adalah referensi/frame awal: gunakan sebagai acuan visual dan titik awal adegan."
    );
  }
  lines.push(
    "Hasil akhir WAJIB berupa file video (mp4 atau webm) yang dilampirkan di percakapan ini.",
    "Gambar diam (termasuk .webp/.png/.jpg) BUKAN hasil akhir. Kalau kamu membuat gambar sebagai langkah antara (mis. frame awal), lanjutkan sendiri dalam tugas yang sama sampai gambar itu menjadi video dan file videonya terkirim.",
    "Jangan berhenti di tengah dan jangan minta konfirmasi/pilihan dariku; kerjakan sampai file video selesai. Persetujuan sistem yang memang muncul dari aplikasi tetap akan saya putuskan sendiri."
  );
  return lines.join("\n");
}

function buildContinueCommand(job: StudioJob): string {
  return [
    "Lanjutkan tugas video sebelumnya sampai tuntas.",
    `Prompt awal: ${job.prompt}`,
    `- Rasio aspek: ${job.ratio}`,
    ...(job.durationSec === null
      ? [
          "- Durasi: MENYESUAIKAN STORYBOARD. Perkirakan waktu tiap adegan termasuk dialog/narasi, buat video sepanjang totalnya; jangan memadatkan, mempercepat, atau memotong adegan maupun audio.",
          "- Bila melebihi kemampuan satu klip, buat segmen berurutan lalu gabungkan menjadi SATU file video akhir sebelum dikirim.",
        ]
      : [`- Durasi yang diminta: sekitar ${job.durationSec} detik (sesuaikan dengan kemampuanmu bila tidak bisa persis).`]),
    ...(job.styleName
      ? [`- Gaya visual WAJIB: ${job.styleName}${job.styleNote ? ` (${job.styleNote})` : ""}. Terapkan gaya animasi ini secara konsisten di seluruh video.`]
      : []),
    ...(job.durationSec !== null && job.durationSec > 10
      ? [`- Durasi sekitar ${job.durationSec} detik dalam SATU file video akhir. Bila kemampuanmu per klip terbatas, buat beberapa segmen berurutan lalu gabungkan menjadi satu file video akhir sebelum dikirim; jangan kirim segmen terpisah sebagai hasil akhir.`]
      : []),
    ...typographyLines(job),
    ...storytellingLines(job),
    "Hasil sebelumnya baru berupa gambar diam, itu belum hasil akhir. Animasikan hasil/gambar tersebut memakai kemampuan generate video kamu menjadi video sungguhan.",
    "Hasil akhir WAJIB berupa file video (mp4 atau webm) yang dilampirkan di percakapan ini. Jangan kirim gambar diam lagi sebagai hasil akhir, jangan berhenti di tengah, dan jangan minta konfirmasi/pilihan dariku; kerjakan sampai file video selesai.",
  ].join("\n");
}

async function fileToReference(file: File): Promise<ReferenceImage> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  const dataBase64 = btoa(binary);
  return {
    name: file.name,
    mimeType: file.type || "image/png",
    size: file.size,
    dataBase64,
    previewUrl: `data:${file.type || "image/png"};base64,${dataBase64}`,
  };
}

export function bindStudioEvents(state: ManagerSnapshot, host: StudioHost): void {
  const root = document.querySelector<HTMLElement>(".studio-stage");
  if (!root) return;
  if (root.querySelector(".studio-story-panel")) ensureArboStatus(host);

  root.querySelector<HTMLSelectElement>("#studio-model-select")?.addEventListener("change", (ev) => {
    selectedUuid = (ev.currentTarget as HTMLSelectElement).value;
    formError = "";
    host.rerender();
  });
  root.querySelector<HTMLTextAreaElement>("#studio-prompt")?.addEventListener("input", (ev) => {
    promptDraft = (ev.currentTarget as HTMLTextAreaElement).value;
  });
  root.querySelector<HTMLSelectElement>("#studio-ratio-select")?.addEventListener("change", (ev) => {
    ratio = (ev.currentTarget as HTMLSelectElement).value;
    host.rerender();
  });
  root.querySelector<HTMLSelectElement>("#studio-duration-select")?.addEventListener("change", (ev) => {
    const v = (ev.currentTarget as HTMLSelectElement).value;
    durationSec = v === "storyboard" ? null : Number(v) || durationSec;
    host.rerender();
  });
  root.querySelector<HTMLButtonElement>("#studio-preview-btn")?.addEventListener("click", () => {
    const prompt = promptDraft.trim();
    if (!prompt) {
      formError = t("Write a prompt first.");
      host.rerender();
      return;
    }
    formError = "";
    previewScenes = parseStoryboard(prompt);
    host.rerender();
    root.querySelector<HTMLElement>(".studio-preview")?.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  root.querySelector<HTMLButtonElement>("#studio-preview-approve")?.addEventListener("click", () => {
    void generate(state, host);
  });
  root.querySelector<HTMLButtonElement>("#studio-preview-edit")?.addEventListener("click", () => {
    previewScenes = null;
    host.rerender();
    const ta = document.querySelector<HTMLTextAreaElement>("#studio-prompt");
    ta?.focus();
    ta?.setSelectionRange(ta.value.length, ta.value.length);
  });
  root.querySelector<HTMLInputElement>("#studio-reference-input")?.addEventListener("change", (ev) => {
    const file = (ev.currentTarget as HTMLInputElement).files?.[0];
    if (!file) return;
    void fileToReference(file)
      .then((ref) => {
        reference = ref;
        formError = "";
        host.rerender();
      })
      .catch((err) => {
        formError = String(err);
        host.rerender();
      });
  });
  root.querySelector<HTMLButtonElement>("#studio-reference-remove")?.addEventListener("click", () => {
    reference = null;
    host.rerender();
  });

  root.querySelector<HTMLInputElement>("#studio-style-search")?.addEventListener("input", (ev) => {
    styleSearch = (ev.currentTarget as HTMLInputElement).value;
    const grid = root.querySelector<HTMLElement>("#studio-style-grid");
    if (grid) grid.innerHTML = styleGridHtml();
  });
  root.addEventListener("click", (ev) => {
    const target = ev.target as HTMLElement;
    const card = target.closest<HTMLButtonElement>("[data-studio-style]");
    if (card) {
      const name = card.dataset.studioStyle ?? "";
      selectedStyleName = selectedStyleName === name ? "" : name;
      onAnimationStyleChanged();
      host.rerender();
      return;
    }
    const filter = target.closest<HTMLButtonElement>("[data-studio-style-group]");
    if (filter) {
      styleGroupFilter = filter.dataset.studioStyleGroup ?? "";
      host.rerender();
      return;
    }
    if (target.closest("#studio-style-free")) {
      selectedStyleName = "";
      onAnimationStyleChanged();
      host.rerender();
      return;
    }
    // Panel font dipakai bersama kedua studio dan handler ini melayani
    // stage mana pun yang sedang tampil; konteks affiliate dikenali dari
    // stage-nya agar flag "tanpa subtitle" tidak berubah dari Studio Utama.
    const inAffiliate = Boolean(target.closest(".affiliate-stage"));
    const fontModeBtn = target.closest<HTMLButtonElement>("[data-studio-font-mode]");
    if (fontModeBtn) {
      const mode = fontModeBtn.dataset.studioFontMode;
      if (mode === "tanpa-subtitle") {
        // Hanya dirender di Studio Affiliate; preset/palet/mode bersama
        // dibiarkan utuh agar kembali ke mode font memulihkannya persis.
        if (inAffiliate) affiliateNoSubtitle = true;
      } else {
        if (inAffiliate) affiliateNoSubtitle = false;
        fontMode = mode === "manual" ? "manual" : "rekomendasi";
        if (fontMode === "rekomendasi") applyFontRecommendation();
      }
      savePrefs();
      host.rerender();
      return;
    }
    const fontRoleBtn = target.closest<HTMLButtonElement>("[data-studio-font-role]");
    if (fontRoleBtn) {
      if (inAffiliate && affiliateNoSubtitle) return;
      fontRoleFilter = (fontRoleBtn.dataset.studioFontRole ?? "") as FontRole | "";
      host.rerender();
      return;
    }
    const fontCard = target.closest<HTMLButtonElement>("[data-studio-font-preset]");
    if (fontCard) {
      if (inAffiliate && affiliateNoSubtitle) return;
      selectedFontPresetId = fontPresetById(fontCard.dataset.studioFontPreset ?? "").id;
      fontMode = "manual";
      savePrefs();
      host.rerender();
      return;
    }
    const arboVoiceBtn = target.closest<HTMLButtonElement>("[data-studio-arbo-voice]");
    if (arboVoiceBtn) {
      stopStoryPreview();
      selectedArboVoiceId = arboVoiceById(
        arboVoiceBtn.dataset.studioArboVoice ?? ""
      ).id;
      savePrefs();
      host.rerender();
      return;
    }
    const storyPlay = target.closest<HTMLButtonElement>("[data-studio-story-play]");
    if (storyPlay) {
      void toggleStoryPreview(
        storytellingById(storyPlay.dataset.studioStoryPlay ?? ""),
        host
      );
      return;
    }
    const storyCard = target.closest<HTMLElement>("[data-studio-story-card]");
    if (storyCard) {
      selectedStorytellingId = storytellingById(storyCard.dataset.studioStoryCard ?? "").id;
      savePrefs();
      host.rerender();
      return;
    }
    const paletteBtn = target.closest<HTMLButtonElement>("[data-studio-font-palette]");
    if (paletteBtn) {
      if (inAffiliate && affiliateNoSubtitle) return;
      selectedFontPaletteId = fontPaletteById(paletteBtn.dataset.studioFontPalette ?? "").id;
      customAccent = "";
      fontMode = "manual";
      savePrefs();
      host.rerender();
    }
  });

  const customColor = root.querySelector<HTMLInputElement>("#studio-font-custom-color");
  customColor?.addEventListener("input", (ev) => {
    // Preview langsung berubah tanpa render ulang (render ulang akan
    // menutup pemilih warna sistem yang sedang terbuka).
    const value = (ev.currentTarget as HTMLInputElement).value;
    root
      .querySelectorAll<HTMLElement>(".studio-font-preview")
      .forEach((el) => el.style.setProperty("--font-accent", value));
    const chip = root.querySelector<HTMLElement>(".studio-palette-chip-custom");
    if (chip) chip.style.background = value;
  });
  customColor?.addEventListener("change", (ev) => {
    if (root.classList.contains("affiliate-stage") && affiliateNoSubtitle) return;
    customAccent = (ev.currentTarget as HTMLInputElement).value;
    fontMode = "manual";
    savePrefs();
    host.rerender();
  });

  root.querySelector<HTMLButtonElement>("#studio-generate-btn")?.addEventListener("click", () => {
    void generate(state, host);
  });

  root.querySelectorAll<HTMLButtonElement>("[data-studio-approve]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const job = jobs.find((j) => j.id === btn.dataset.studioApprove);
      const decision = btn.dataset.studioDecision ?? "";
      if (!job?.assistantMsgId || !decision) return;
      void invoke<ManagerSnapshot>("resolve_direct_approval", {
        providerId: "muse",
        uuid: job.accountUuid,
        msgId: job.approvalMsgId || job.assistantMsgId,
        decision,
      })
        .then((next) => {
          host.applySnapshot(next);
          syncStudioJobs(next);
          host.rerender();
        })
        .catch((err) => {
          formError = String(err);
          host.rerender();
        });
    });
  });
  root.querySelectorAll<HTMLButtonElement>("[data-studio-cancel]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const job = jobs.find((j) => j.id === btn.dataset.studioCancel);
      if (!job?.assistantMsgId) return;
      void invoke<ManagerSnapshot>("cancel_direct_message", {
        providerId: "muse",
        uuid: job.accountUuid,
        msgId: job.assistantMsgId,
      })
        .then((next) => {
          host.applySnapshot(next);
          syncStudioJobs(next);
          host.rerender();
        })
        .catch((err) => {
          formError = String(err);
          host.rerender();
        });
    });
  });
  root.querySelectorAll<HTMLButtonElement>("[data-studio-continue]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const job = jobs.find((j) => j.id === btn.dataset.studioContinue);
      if (job) void continueJob(job, state, host);
    });
  });
  root.querySelectorAll<HTMLButtonElement>("[data-studio-delete]").forEach((btn) => {
    btn.addEventListener("click", () => {
      jobs = jobs.filter((j) => j.id !== btn.dataset.studioDelete);
      saveJobs();
      host.rerender();
    });
  });
  root.querySelector<HTMLButtonElement>("#studio-clear-finished")?.addEventListener("click", () => {
    jobs = jobs.filter((j) => j.status !== "selesai" && j.status !== "gagal" && j.status !== "belum_video");
    saveJobs();
    host.rerender();
  });
  bindVpsEvents(root, "utama", host, (jobId) => jobs.find((j) => j.id === jobId)?.media);
}

async function generate(state: ManagerSnapshot, host: StudioHost): Promise<void> {
  if (dispatching) return;
  const account = museAccounts(state).find((a) => a.uuid === selectedUuid);
  const prompt = promptDraft.trim();
  if (!account) {
    formError = t("Add and log in to a Muse account first.");
    host.rerender();
    return;
  }
  if (!prompt) {
    formError = t("Write a prompt first.");
    host.rerender();
    return;
  }
  if (account.authState !== "authenticated") {
    formError = t("This Muse account is not logged in yet. Log in from the sidebar, then try again.");
    host.rerender();
    return;
  }

  const job: StudioJob = {
    id: `studio-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    accountUuid: account.uuid,
    accountName: accountDisplayName(account),
    prompt,
    ratio,
    durationSec,
    durationLabel: durationLabel(durationSec),
    hasReference: Boolean(reference),
    styleName: selectedStyle()?.name,
    styleNote: selectedStyle()?.note || undefined,
    fontStyleName: selectedFontPreset().name,
    fontFamily: selectedFontPreset().font,
    fontSupportFamily: selectedFontPreset().supportFont,
    fontCharacter: selectedFontPreset().character,
    fontPaletteName: customAccent
      ? `${selectedFontPalette().name} (aksen custom)`
      : selectedFontPalette().name,
    fontAccent: selectedFontPalette().accent,
    fontTextColor: selectedFontPalette().text,
    fontMode,
    storytellingName: storytellingById(selectedStorytellingId).name,
    storytellingDirection: storytellingById(selectedStorytellingId).direction,
    arboVoiceId: selectedArboVoiceId,
    arboVoiceName: arboVoiceById(selectedArboVoiceId).name,
    createdAtMs: Date.now(),
    lastDispatchAtMs: Date.now(),
    status: "mengirim",
    assistantMsgId: null,
    replyText: "",
    error: null,
    media: [],
    approval: null,
  };
  const knownMsgIds = new Set(
    (state.cueDirectChats ?? [])
      .find((c) => (c.providerId ?? "cue") === "muse" && c.accountUuid === account.uuid)
      ?.messages.map((m) => m.id) ?? []
  );
  previewScenes = null;
  jobs = [job, ...jobs].slice(0, MAX_JOBS);
  saveJobs();
  dispatching = true;
  formError = "";
  host.rerender();

  try {
    const next = await invoke<ManagerSnapshot>("send_direct_message", {
      providerId: "muse",
      uuid: account.uuid,
      content: buildCommand(job),
      attachments: reference
        ? [
            {
              name: reference.name,
              mimeType: reference.mimeType,
              dataBase64: reference.dataBase64,
              size: reference.size,
            },
          ]
        : undefined,
    });
    const chat = (next.cueDirectChats ?? []).find(
      (c) => (c.providerId ?? "cue") === "muse" && c.accountUuid === account.uuid
    );
    const assistantMsg = [...(chat?.messages ?? [])]
      .reverse()
      .find((m) => m.role === "assistant" && !knownMsgIds.has(m.id));
    if (assistantMsg) {
      job.assistantMsgId = assistantMsg.id;
      job.status = "berjalan";
    } else {
      job.status = "gagal";
      job.error = t("The command was sent but its reply could not be tracked. Check the account chat.");
    }
    saveJobs();
    host.applySnapshot(next);
    syncStudioJobs(next);
  } catch (err) {
    job.status = "gagal";
    job.error = String(err);
    saveJobs();
  } finally {
    dispatching = false;
    host.rerender();
  }
}

async function continueJob(job: StudioJob, state: ManagerSnapshot, host: StudioHost): Promise<void> {
  // Sinkronkan dulu: video mungkin sudah tiba sebagai pesan susulan dan
  // statusnya belum sempat naik — jangan kirim perintah lanjutan ganda.
  syncStudioJobs(state);
  if (dispatching || job.status !== "belum_video" || hasVideoMedia(job.media)) {
    host.rerender();
    return;
  }
  const account = museAccounts(state).find((a) => a.uuid === job.accountUuid);
  if (!account || account.authState !== "authenticated") {
    formError = t("This Muse account is not logged in yet. Log in from the sidebar, then try again.");
    host.rerender();
    return;
  }
  const knownMsgIds = new Set(
    (state.cueDirectChats ?? [])
      .find((c) => (c.providerId ?? "cue") === "muse" && c.accountUuid === account.uuid)
      ?.messages.map((m) => m.id) ?? []
  );
  job.baseMedia = job.media;
  job.continueCount = (job.continueCount ?? 0) + 1;
  job.lastDispatchAtMs = Date.now();
  job.status = "mengirim";
  job.error = null;
  job.approval = null;
  dispatching = true;
  formError = "";
  saveJobs();
  host.rerender();
  try {
    const next = await invoke<ManagerSnapshot>("send_direct_message", {
      providerId: "muse",
      uuid: account.uuid,
      content: buildContinueCommand(job),
    });
    const chat = (next.cueDirectChats ?? []).find(
      (c) => (c.providerId ?? "cue") === "muse" && c.accountUuid === account.uuid
    );
    const assistantMsg = [...(chat?.messages ?? [])]
      .reverse()
      .find((m) => m.role === "assistant" && !knownMsgIds.has(m.id));
    if (assistantMsg) {
      job.assistantMsgId = assistantMsg.id;
      job.status = "berjalan";
    } else {
      job.status = "belum_video";
      job.error = t("The command was sent but its reply could not be tracked. Check the account chat.");
    }
    saveJobs();
    host.applySnapshot(next);
    syncStudioJobs(next);
  } catch (err) {
    job.status = "belum_video";
    job.error = String(err);
    saveJobs();
  } finally {
    dispatching = false;
    host.rerender();
  }
}
