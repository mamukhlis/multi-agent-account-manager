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
import "./studio.css";

export interface StudioHost {
  rerender: () => void;
  applySnapshot: (next: ManagerSnapshot) => void;
}

type StudioJobStatus =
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
  createdAtMs: number;
  status: StudioJobStatus;
  assistantMsgId: string | null;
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
const RATIOS = ["9:16", "16:9", "1:1", "4:5", "5:4", "3:4", "4:3", "2:3", "3:2", "21:9"] as const;
const DURATIONS = [4, 6, 8, 10, 15, 20, 30, 45, 60, 75, 90] as const;

let jobs: StudioJob[] = loadJobs();
let selectedUuid = "";
let ratio: string = "9:16";
/** null = pilihan "Menyesuaikan storyboard". */
let durationSec: number | null = 6;
let previewScenes: string[] | null = null;
let promptDraft = "";
let reference: ReferenceImage | null = null;
let formError = "";
let selectedStyleName = "";
let styleSearch = "";
let styleGroupFilter = "";
let dispatching = false;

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

function museAccounts(state: ManagerSnapshot): AccountRecord[] {
  return state.accounts.filter((a) => a.providerId === "muse");
}

function accountDisplayName(acc: AccountRecord): string {
  const alias = (acc.alias ?? "").trim();
  return alias || t("Muse account");
}

function accountStatusText(acc: AccountRecord): string {
  const parts: string[] = [];
  if (acc.authState === "authenticated") parts.push(t("Logged in"));
  else if (acc.authState === "logged_out") parts.push(t("Not logged in"));
  else parts.push(t("Login status unknown"));
  const quota = (acc.quotaText ?? "").trim();
  if (quota) parts.push(tBackend(quota));
  else if (typeof acc.quotaPercent === "number") {
    parts.push(t("{0}% used", Math.round(acc.quotaPercent)));
  }
  return parts.join(" · ");
}

const VIDEO_EXTS = [".mp4", ".webm", ".mov", ".m4v", ".mkv", ".avi"];
const IMAGE_EXTS = [".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".avif", ".heic", ".heif"];

/**
 * Jenis media efektif: jangan hanya percaya `kind` dari backend — file video
 * bisa tiba sebagai kind "file"/"document" dengan ekstensi/mime video, dan
 * sebaliknya gambar .webp harus tetap dikenali sebagai gambar.
 */
function effectiveMediaKind(m: GroupMediaAttachment): "video" | "image" | "other" {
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

function hasVideoMedia(media: GroupMediaAttachment[]): boolean {
  return media.some((m) => effectiveMediaKind(m) === "video");
}

function mergeMedia(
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
    const startIdx = all.findIndex((m) => m.id === job.assistantMsgId);
    if (startIdx < 0) continue;
    const turn = [];
    for (const m of all.slice(startIdx)) {
      if (turn.length > 0 && m.role === "user") break;
      if (m.role === "assistant") turn.push(m);
    }
    if (turn.length === 0) continue;
    const latest = turn[turn.length - 1];
    const approvalMsg = turn.find((m) => m.status === "waiting_approval");
    const nextMedia = mergeMedia(
      job.baseMedia ?? [],
      turn.flatMap((m) => m.media ?? [])
    );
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
              ? // Selesai hanya bila file video benar-benar tiba; gambar
                // diam saja berarti tugas belum tuntas.
                "belum_video"
              : "berjalan";
    const nextReply =
      [...turn].reverse().find((m) => (m.content ?? "").trim())?.content ?? "";
    const nextApproval = approvalMsg?.pendingApproval ?? null;
    if (
      job.status !== nextStatus ||
      job.replyText !== nextReply ||
      job.error !== (latest.error ?? null) ||
      JSON.stringify(job.media) !== JSON.stringify(nextMedia) ||
      JSON.stringify(job.approval) !== JSON.stringify(nextApproval)
    ) {
      job.status = nextStatus;
      job.replyText = nextReply;
      job.error = latest.error ?? null;
      job.media = nextMedia;
      job.approval = nextApproval;
      job.approvalMsgId = approvalMsg?.id ?? null;
      changed = true;
    }
  }
  if (changed) saveJobs();
}

function statusLabel(status: StudioJobStatus, job?: StudioJob): string {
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

function mediaHtml(media: GroupMediaAttachment[]): string {
  const items = media.filter((m) => effectiveMediaKind(m) !== "other");
  if (items.length === 0) return "";
  return `<div class="studio-media-grid">${items
    .map((m) => {
      const name = escapeHtml(m.name?.trim() || t("Generated result"));
      const saveBtn = m.localPath
        ? `<button class="mini-btn" data-media-save-cache="${escapeHtml(m.localPath)}" data-media-save-name="${name}" type="button">${escapeHtml(t("Save"))}</button>`
        : "";
      if (effectiveMediaKind(m) === "video") {
        const src = m.localPath
          ? `data-cache-file="${escapeHtml(m.localPath)}"`
          : `src="${escapeHtml(m.url)}"`;
        return `<div class="studio-media-item"><video class="studio-media-video" ${src} controls preload="metadata"></video><div class="studio-media-ops">${saveBtn}</div></div>`;
      }
      const src = m.localPath
        ? `data-cache-file="${escapeHtml(m.localPath)}"`
        : `src="${escapeHtml(m.url)}"`;
      return `<div class="studio-media-item"><img class="studio-media-img" ${src} alt="${name}" /><div class="studio-media-ops">${saveBtn}</div></div>`;
    })
    .join("")}</div>`;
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
      ? `<div class="studio-job-reply">${escapeHtml(job.replyText.trim())}</div>`
      : "";
  const continueHtml =
    job.status === "belum_video"
      ? `<div class="studio-continue-note">${escapeHtml(t("The account stopped at a still image. Continue this job so the same account animates it into a real video file."))}</div>`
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
      <div class="studio-job-meta">${escapeHtml(job.ratio)} · ${escapeHtml(job.durationLabel ?? durationLabel(job.durationSec))}${job.styleName ? ` · ${escapeHtml(t("Visual style"))}: ${escapeHtml(job.styleName)}` : ""}${job.hasReference ? ` · ${escapeHtml(t("with reference image"))}` : ""} · ${escapeHtml(when)}</div>
      <p class="studio-job-prompt">${escapeHtml(job.prompt)}</p>
      ${mediaHtml(job.media)}
      ${continueHtml}
      ${approvalHtml}
      ${reply}
      ${errorHtml}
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
          ${style ? `<img src="${escapeHtml(style.thumb)}" alt="${escapeHtml(style.name)}" loading="lazy" />` : `<span class="studio-scene-visual-empty">${escapeHtml(ratio)}</span>`}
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
        <img src="${escapeHtml(st.thumb)}" alt="${escapeHtml(st.name)}" loading="lazy" />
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

export function renderStudioStage(state: ManagerSnapshot): string {
  syncStudioJobs(state);
  const accounts = museAccounts(state);
  if (!accounts.some((a) => a.uuid === selectedUuid)) {
    selectedUuid = accounts[0]?.uuid ?? "";
  }
  const selected = accounts.find((a) => a.uuid === selectedUuid);

  const modelField =
    accounts.length === 0
      ? `<div class="studio-empty-note">${escapeHtml(t("No Muse account yet. Add and log in to a Muse account in the sidebar first, then it will appear here as a Muse Video 2.0 model."))}</div>`
      : `<select id="studio-model-select" class="studio-select" aria-label="${escapeHtml(t("Model"))}">
          ${accounts
            .map(
              (acc) =>
                `<option value="${escapeHtml(acc.uuid)}" ${acc.uuid === selectedUuid ? "selected" : ""}>Muse Video 2.0 — ${escapeHtml(accountDisplayName(acc))} (${escapeHtml(accountStatusText(acc))})</option>`
            )
            .join("")}
        </select>
        ${selected ? `<div class="studio-model-status">${escapeHtml(accountStatusText(selected))}</div>` : ""}`;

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
    <main class="wx-stage studio-stage">
      <div class="studio-layout">
        <section class="studio-panel">
          <h2 class="studio-title">${escapeHtml(t("Create Video"))}</h2>
          <label class="studio-label" for="studio-model-select">${escapeHtml(t("Model"))}</label>
          ${modelField}
          <label class="studio-label" for="studio-prompt">${escapeHtml(t("Prompt"))}</label>
          <textarea id="studio-prompt" class="studio-prompt" rows="5" placeholder="${escapeHtml(t("Describe the scene you want…"))}">${escapeHtml(promptDraft)}</textarea>
          <div class="studio-model-status">${escapeHtml(selectedStyle() ? t("Selected style: {0}", selectedStyle()!.name) : t("No catalog style selected."))}</div>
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
      <div class="studio-catalog-wrap">${styleCatalogHtml()}</div>
    </main>`;
}

function buildCommand(job: Pick<StudioJob, "prompt" | "ratio" | "durationSec" | "hasReference" | "styleName" | "styleNote">): string {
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
      host.rerender();
    }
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
    createdAtMs: Date.now(),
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
