// Studio Affiliate — studio kedua untuk konten affiliate realistis.
//
// Inti: Clone Motion Video. Video referensi (link TikTok/YouTube/link
// langsung dan/atau file video gerakan) menentukan gerakan, timing, dan
// gerakan kamera; foto produk (file dan/atau link produk) menentukan
// produk yang harus persis sama (product lock); foto karakter/model
// manusia opsional menentukan siapa yang memperagakan. Mesin generate
// tetap akun Muse Andro sendiri ("Muse Video 2.0" per akun, dropdown
// yang sama dengan Studio Utama) lewat command `send_direct_message`
// yang sudah ada — tanpa API model eksternal, tanpa kredit/coin.
//
// Panel ini hanya dirender saat tab Studio Affiliate aktif (lazy), tidak
// menambah dependensi, dan riwayat Hasilnya terpisah dari Studio Utama
// (localStorage `studio_affiliate_jobs_v1`). Status jujur sama seperti
// Studio Utama: gambar diam = "Baru gambar — belum video" sampai file
// video sungguhan tiba, dengan tombol "Lanjutkan jadi video".
import { invoke } from "@tauri-apps/api/core";
import { escapeHtml, t, tBackend } from "./i18n";
import type {
  DirectApprovalRequest,
  GroupMediaAttachment,
  ManagerSnapshot,
} from "./types";
import {
  DURATIONS,
  RATIOS,
  accountDisplayName,
  affiliateNoSubtitleEnabled,
  accountStatusText,
  ensureFontPreviewLoaded,
  fontPanelHtml,
  hasVideoMedia,
  jobProgressHtml,
  mediaHtml,
  mergeMedia,
  modelFieldHtml,
  readinessWarningHtml,
  museAccounts,
  selectedAccountUuid,
  selectedFontPalette,
  selectedFontPreset,
  setSelectedAccountUuid,
  statusLabel,
  studioCustomAccent,
  studioFontMode,
  studioThemeMode,
  themeStyleAttr,
  typographyLines,
  type StudioHost,
  type StudioJobStatus,
} from "./studio";
import { collectJobMessages } from "./job-progress";
import { bindVpsEvents, vpsJobHtml, vpsPanelHtml } from "./vps";
import {
  isVideoStillSettling,
  observeJobOutcome,
  readinessFor,
} from "./video-readiness";
import { ensureReadinessSeeded } from "./studio";

interface AffiliateJob {
  id: string;
  accountUuid: string;
  accountName: string;
  /** Ringkasan bahan untuk kartu riwayat. */
  summary: string;
  productName: string;
  referenceLink: string;
  productLink: string;
  extraNote: string;
  hasMotionFile: boolean;
  motionFileName?: string;
  hasProductImage: boolean;
  hasCharacterImage: boolean;
  ratio: string;
  /** null = durasi menyesuaikan video referensi. */
  durationSec: number | null;
  durationLabel: string;
  sfxId: string;
  sfxLabel: string;
  sfxCustom: string;
  /** true = job dibuat dengan opsi "Tanpa subtitle" (tanpa teks layar). */
  noSubtitle?: boolean;
  fontStyleName?: string;
  fontFamily?: string;
  fontSupportFamily?: string;
  fontCharacter?: string;
  fontPaletteName?: string;
  fontAccent?: string;
  fontTextColor?: string;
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
  approvalMsgId?: string | null;
  baseMedia?: GroupMediaAttachment[];
  continueCount?: number;
}

interface AttachState {
  file: File;
  previewUrl: string;
}

const JOBS_STORAGE_KEY = "studio_affiliate_jobs_v1";
const MAX_JOBS = 60;
/** Batas lampiran backend `send_direct_message`: 50 MB per file. */
const MAX_ATTACH_BYTES = 50 * 1024 * 1024;

interface SfxPreset {
  id: string;
  labelKey: string;
  /** Instruksi SFX untuk akun Muse (Bahasa Indonesia, masuk ke perintah). */
  direction: string;
  /** Jenis preview bunyi lokal (WebAudio); null = tidak ada preview. */
  preview: "pop" | "whoosh" | "ketuk" | "ruangan" | null;
}

const SFX_PRESETS: SfxPreset[] = [
  {
    id: "tanpa",
    labelKey: "No sound effect",
    direction:
      "Tanpa sound effect tambahan; audio cukup suara natural adegan (dan narasi/dialog hanya bila memang ada di video referensi).",
    preview: null,
  },
  {
    id: "asli",
    labelKey: "Original sound from the reference video",
    direction:
      "Pertahankan karakter suara asli video referensi (suara suasana, bunyi produk, dan ritme audionya) semirip mungkin, disesuaikan dengan adegan baru.",
    preview: null,
  },
  {
    id: "produk",
    labelKey: "Product SFX — click / pop",
    direction:
      "Tambahkan sound effect produk yang renyah dan tepat waktu: bunyi klik/pop halus saat produk ditunjukkan, dibuka, ditekan, atau diletakkan, sinkron dengan gerakan tangan.",
    preview: "pop",
  },
  {
    id: "whoosh",
    labelKey: "Transition whoosh",
    direction:
      "Tambahkan bunyi whoosh transisi yang halus setiap pergantian sudut kamera atau momen produk masuk frame, tidak menutupi suara utama.",
    preview: "whoosh",
  },
  {
    id: "ketuk",
    labelKey: "Taps / knocks",
    direction:
      "Tambahkan bunyi ketukan/tepukan natural saat tangan mengetuk, menepuk, atau menyentuh produk, sinkron persis dengan kontak tangan.",
    preview: "ketuk",
  },
  {
    id: "ruangan",
    labelKey: "Room ambience",
    direction:
      "Tambahkan suara suasana ruangan yang natural dan pelan (ambience indoor) agar adegan terasa nyata, tanpa musik.",
    preview: "ruangan",
  },
];

let jobs: AffiliateJob[] = loadJobs();
let referenceLinkDraft = "";
let productLinkDraft = "";
let productNameDraft = "";
let extraNoteDraft = "";
let sfxCustomDraft = "";
let sfxId = "asli";
let ratio: string = "9:16";
/** null = "Menyesuaikan video referensi". */
let durationSec: number | null = null;
let motionFile: AttachState | null = null;
let productImage: AttachState | null = null;
let characterImage: AttachState | null = null;
let formError = "";
let dispatching = false;
let playingSfxId: string | null = null;

function loadJobs(): AffiliateJob[] {
  try {
    const raw = localStorage.getItem(JOBS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as AffiliateJob[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((j) => j && typeof j.id === "string")
      .map((j) =>
        j.status === "selesai" && !hasVideoMedia(j.media ?? [])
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
    // Riwayat lokal gagal disimpan — abaikan.
  }
}

function sfxPreset(): SfxPreset {
  return SFX_PRESETS.find((s) => s.id === sfxId) ?? SFX_PRESETS[0];
}

function durationLabel(sec: number | null): string {
  return sec === null ? t("Match reference video") : t("{0} seconds", sec);
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Sinkronkan status job affiliate dari pesan asisten di snapshot backend.
 * Pola sama dengan Studio Utama: pantau seluruh pesan asisten dalam satu
 * giliran (sejak pesan tercatat sampai sebelum pesan user berikutnya),
 * karena file video bisa tiba sebagai pesan susulan.
 */
export function syncAffiliateJobs(state: ManagerSnapshot): void {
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
      : hasVideoMedia(nextMedia)
        ? "selesai"
        : latest.status === "needs_auth"
          ? "perlu_login"
          : latest.status === "error"
            ? "gagal"
            : latest.status === "done"
              ? // Sama dengan Studio Utama: pesan "done" tanpa video
                // bisa berarti generate masih jalan di main chat.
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
  ensureReadinessSeeded();
  for (const job of jobs) {
    observeJobOutcome({ ...job, hasVideo: hasVideoMedia(job.media) }, "affiliate");
  }
}

function jobHtml(job: AffiliateJob): string {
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
                  `<button class="btn mini-test-btn ${opt.destructive ? "danger-outline" : "primary"}" data-affiliate-approve="${escapeHtml(job.id)}" data-affiliate-decision="${escapeHtml(opt.decision)}" type="button">${escapeHtml(tBackend(opt.label))}</button>`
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
    (job.status === "gagal" || job.status === "perlu_login" || job.status === "belum_video") &&
    job.error
      ? `<div class="studio-job-error">${escapeHtml(tBackend(job.error))}</div>`
      : "";
  return `
    <article class="studio-job status-${job.status}">
      <header class="studio-job-head">
        <span class="studio-job-model">Muse Video 2.0 — ${escapeHtml(job.accountName)}</span>
        <span class="studio-job-status">${escapeHtml(statusLabel(job.status, job))}</span>
      </header>
      <div class="studio-job-meta">${escapeHtml(job.ratio)} · ${escapeHtml(job.durationLabel)} · ${escapeHtml(t("Sound effect"))}: ${escapeHtml(job.sfxLabel)}${job.fontStyleName ? ` · ${escapeHtml(t("Font style"))}: ${escapeHtml(job.fontStyleName)}${job.fontPaletteName ? ` (${escapeHtml(job.fontPaletteName)})` : ""}` : ""} · ${escapeHtml(when)}</div>
      ${mediaHtml(job.media)}
      ${jobProgressHtml(job)}
      <details class="studio-job-details"><summary>${escapeHtml(t("View job details"))}</summary><p class="studio-job-prompt">${escapeHtml(job.summary)}</p></details>
      ${continueHtml}
      ${approvalHtml}
      ${reply}
      ${errorHtml}
      ${vpsJobHtml("affiliate", job.id, job.media)}
      <div class="studio-job-ops">
        ${running && job.assistantMsgId ? `<button class="mini-link-btn" data-affiliate-cancel="${escapeHtml(job.id)}" type="button">${escapeHtml(t("Stop"))}</button>` : ""}
        ${job.status === "belum_video" ? `<button class="mini-btn" data-affiliate-continue="${escapeHtml(job.id)}" type="button">${escapeHtml(t("Continue into video"))}</button>` : ""}
        ${!running ? `<button class="mini-link-btn" data-affiliate-delete="${escapeHtml(job.id)}" type="button">${escapeHtml(t("Remove from history"))}</button>` : ""}
      </div>
    </article>`;
}

function attachHtml(
  kind: "motion" | "product" | "character",
  attach: AttachState | null,
  pickerLabel: string,
  accept: string
): string {
  if (!attach) {
    return `<label class="studio-reference-picker affiliate-attach-picker">
        <input id="affiliate-${kind}-input" type="file" accept="${accept}" hidden />
        <span>${escapeHtml(pickerLabel)}</span>
      </label>`;
  }
  const preview =
    kind === "motion"
      ? `<video class="affiliate-attach-video" src="${escapeHtml(attach.previewUrl)}" controls preload="metadata"></video>`
      : `<img src="${escapeHtml(attach.previewUrl)}" alt="${escapeHtml(attach.file.name)}" />`;
  return `<div class="studio-reference-preview affiliate-attach-preview">
        ${preview}
        <span class="studio-reference-name">${escapeHtml(attach.file.name)} · ${escapeHtml(formatSize(attach.file.size))}</span>
        <button class="mini-link-btn" data-affiliate-remove="${kind}" type="button">${escapeHtml(t("Remove"))}</button>
      </div>`;
}

function sfxHtml(): string {
  const preset = sfxPreset();
  return `
          <label class="studio-label">${escapeHtml(t("Sound effect"))}</label>
          <div class="affiliate-sfx-grid" role="group" aria-label="${escapeHtml(t("Sound effect"))}">
            ${SFX_PRESETS.map((s) => {
              const active = s.id === sfxId;
              const playing = playingSfxId === s.id;
              return `<div class="affiliate-sfx-card ${active ? "active" : ""}">
                <button class="affiliate-sfx-pick" data-affiliate-sfx="${s.id}" type="button" aria-pressed="${active}">${escapeHtml(t(s.labelKey))}${active ? ` <span class="affiliate-sfx-check">${escapeHtml(t("Selected"))}</span>` : ""}</button>
                ${s.preview ? `<button class="affiliate-sfx-play ${playing ? "playing" : ""}" data-affiliate-sfx-play="${s.id}" type="button" aria-pressed="${playing}">${escapeHtml(playing ? t("■ Stop preview") : t("▶ Play preview"))}</button>` : ""}
              </div>`;
            }).join("")}
          </div>
          <div class="studio-model-status">${escapeHtml(t(preset.labelKey))}</div>
          <label class="studio-label" for="affiliate-sfx-custom">${escapeHtml(t("Extra sound effect note (optional)"))}</label>
          <input id="affiliate-sfx-custom" class="studio-select" type="text" placeholder="${escapeHtml(t("e.g. soft cash-register ding at the end"))}" value="${escapeHtml(sfxCustomDraft)}" />
          <p class="studio-note">${escapeHtml(t("No music feature: sound effects only. The preview is a local sample sound; the final video sound follows the selected Muse account."))}</p>`;
}

export function renderAffiliateStage(state: ManagerSnapshot): string {
  ensureFontPreviewLoaded();
  syncAffiliateJobs(state);
  const accounts = museAccounts(state);
  const selectedUuid = selectedAccountUuid(state);
  const selected = accounts.find((a) => a.uuid === selectedUuid);

  const modelField = modelFieldHtml(accounts, selectedUuid, "affiliate-model-select");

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
      label: t("Clone Motion Video"),
      value: motionFile
        ? t("Motion video file attached")
        : referenceLinkDraft.trim()
          ? t("Reference link filled")
          : t("Not filled yet"),
      sub: t("Motion, timing, and camera follow the reference"),
    },
    {
      label: t("Product"),
      value: productNameDraft.trim() || (productImage ? productImage.file.name : t("Not filled yet")),
      sub: productLinkDraft.trim()
        ? t("Product link filled")
        : productImage
          ? t("Product photo attached")
          : t("Attach a product photo or paste a product link"),
    },
    {
      label: t("Font style"),
      value: affiliateNoSubtitleEnabled()
        ? t("No subtitles")
        : selectedFontPreset().name,
      sub: affiliateNoSubtitleEnabled()
        ? t("No on-screen text in the video")
        : `${selectedFontPreset().font} · ${studioCustomAccent() ? t("Custom {0}", studioCustomAccent()) : selectedFontPalette().name}`,
    },
  ];

  const canGenerate = accounts.length > 0 && !dispatching;
  return `
    <main class="wx-stage studio-stage affiliate-stage studio-theme-${studioThemeMode()}" style="${themeStyleAttr()}">
      <div class="studio-hero-wrap">
        <header class="studio-hero">
          <div class="studio-hero-top">
            <div class="studio-hero-heading">
              <h1 class="studio-hero-title">${escapeHtml(t("Studio Affiliate"))}</h1>
              <p class="studio-hero-sub">${escapeHtml(t("Clone the motion of a reference video; a human demonstrates your exact product."))}</p>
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
        </header>
      </div>
      <div class="affiliate-layout">
        <section class="studio-panel">
          <h2 class="studio-title">${escapeHtml(t("Create Affiliate Video"))}</h2>
          <label class="studio-label" for="affiliate-model-select">${escapeHtml(t("Model"))}</label>
          ${modelField}

          <h3 class="affiliate-section-title">${escapeHtml(t("1. Clone Motion Video"))}</h3>
          <label class="studio-label" for="affiliate-reference-link">${escapeHtml(t("Paste the link of the video to clone"))}</label>
          <input id="affiliate-reference-link" class="studio-select" type="url" placeholder="${escapeHtml(t("TikTok / YouTube / direct video link…"))}" value="${escapeHtml(referenceLinkDraft)}" />
          ${attachHtml("motion", motionFile, t("Or attach a motion video file"), "video/*")}
          <p class="studio-note">${escapeHtml(t("The reference video defines the motion, timing, camera movement, and framing. Fill at least one: link or file."))}</p>

          <h3 class="affiliate-section-title">${escapeHtml(t("2. Product"))}</h3>
          ${attachHtml("product", productImage, t("Attach product image file"), "image/*")}
          <label class="studio-label" for="affiliate-product-link">${escapeHtml(t("Or paste a product link"))}</label>
          <input id="affiliate-product-link" class="studio-select" type="url" placeholder="${escapeHtml(t("e.g. Shopee product link…"))}" value="${escapeHtml(productLinkDraft)}" />
          <label class="studio-label" for="affiliate-product-name">${escapeHtml(t("Product name (optional)"))}</label>
          <input id="affiliate-product-name" class="studio-select" type="text" placeholder="${escapeHtml(t("e.g. boxy jacket"))}" value="${escapeHtml(productNameDraft)}" />
          <p class="studio-note">${escapeHtml(t("The product stays exactly the same as the photo: shape, color, material, logo, and label text unchanged. Fill at least one: image file or product link."))}</p>

          <h3 class="affiliate-section-title">${escapeHtml(t("3. Character / model (optional)"))}</h3>
          ${attachHtml("character", characterImage, t("Attach a human character / model photo (optional)"), "image/*")}
          <p class="studio-note">${escapeHtml(t("Without a character photo, the account creates a suitable human model to demonstrate the product."))}</p>

          <h3 class="affiliate-section-title">${escapeHtml(t("4. Format & sound"))}</h3>
          <div class="studio-row">
            <div class="studio-field">
              <label class="studio-label" for="affiliate-ratio-select">${escapeHtml(t("Aspect ratio"))}</label>
              <select id="affiliate-ratio-select" class="studio-select" aria-label="${escapeHtml(t("Aspect ratio"))}">
                ${RATIOS.map((r) => `<option value="${r}" ${ratio === r ? "selected" : ""}>${r}</option>`).join("")}
              </select>
            </div>
            <div class="studio-field">
              <label class="studio-label" for="affiliate-duration-select">${escapeHtml(t("Duration"))}</label>
              <select id="affiliate-duration-select" class="studio-select" aria-label="${escapeHtml(t("Duration"))}">
                <option value="reference" ${durationSec === null ? "selected" : ""}>${escapeHtml(t("Match reference video"))}</option>
                ${DURATIONS.map((d) => `<option value="${d}" ${durationSec === d ? "selected" : ""}>${escapeHtml(t("{0} seconds", d))}</option>`).join("")}
              </select>
            </div>
          </div>
          ${sfxHtml()}

          <label class="studio-label" for="affiliate-extra-note">${escapeHtml(t("Extra prompt note (optional)"))}</label>
          <textarea id="affiliate-extra-note" class="studio-prompt affiliate-note-input" rows="3" placeholder="${escapeHtml(t("e.g. bright bedroom, mirror selfie style, cheerful expression…"))}">${escapeHtml(extraNoteDraft)}</textarea>

          <div class="studio-model-status">${escapeHtml(affiliateNoSubtitleEnabled() ? `${t("Font style")}: ${t("No subtitles")}` : t("Font style: {0} ({1}) · Color: {2} · {3}", selectedFontPreset().name, selectedFontPreset().font, studioCustomAccent() ? t("Custom {0}", studioCustomAccent()) : selectedFontPalette().name, studioFontMode() === "rekomendasi" ? t("Muse recommendation") : t("Pick my own")))}</div>
          ${formError ? `<div class="studio-form-error">${escapeHtml(formError)}</div>` : ""}
          ${readinessWarningHtml(accounts, selectedUuid)}
          <button id="affiliate-generate-btn" class="studio-generate-btn" type="button" ${canGenerate ? "" : "disabled"}>
            ${escapeHtml(dispatching ? t("Sending…") : t("Generate"))}
          </button>
          <p class="studio-note">${escapeHtml(t("The result follows the capability of the selected Muse account; ratio and duration are requests, not guaranteed specs."))}</p>
        </section>
        <section class="studio-gallery">
          <div class="studio-gallery-head">
            <h2 class="studio-title">${escapeHtml(t("Results"))}</h2>
            ${jobs.some((j) => j.status === "selesai" || j.status === "gagal" || j.status === "belum_video") ? `<button class="mini-link-btn" id="affiliate-clear-finished" type="button">${escapeHtml(t("Clear finished"))}</button>` : ""}
          </div>
          ${
            jobs.length === 0
              ? `<div class="studio-empty-note">${escapeHtml(t("No affiliate generations yet. Paste a reference video link, attach the product, and press Generate."))}</div>`
              : jobs.map(jobHtml).join("")
          }
        </section>
        <div class="affiliate-side">${fontPanelHtml("affiliate")}${vpsPanelHtml("affiliate")}</div>
      </div>
    </main>`;
}

/**
 * Baris teks layar untuk perintah affiliate. Mode "Tanpa subtitle":
 * larangan tegas teks overlay apa pun (tanpa instruksi font/palet);
 * tulisan yang memang tercetak di produk/kemasan boleh tetap karena itu
 * bagian dari produk (product lock), bukan teks overlay baru.
 */
function affiliateTextLines(job: AffiliateJob): string[] {
  if (job.noSubtitle) {
    return [
      "- TANPA SUBTITLE / TANPA TEKS LAYAR: jangan menambahkan subtitle, title/judul, lower-third, upper/source/credit, caption teks, nama produk, harga, ajakan membeli, watermark, atau tulisan overlay apa pun di video. Video harus bersih dari teks tambahan dari awal sampai akhir.",
      "- Satu-satunya tulisan yang boleh terlihat adalah teks/logo yang memang sudah tercetak pada produk atau kemasannya sesuai foto/link produk (product lock) — itu bagian dari produk, bukan teks overlay. Jangan menambah, mengubah, memperbesar, atau menyorot tulisan tersebut dengan elemen teks baru.",
    ];
  }
  return [
    ...typographyLines(job),
    "- Teks layar (bila ada) berbahasa Indonesia, singkat, dan hanya seputar produk (nama produk, keunggulan singkat, ajakan membeli); jangan menutupi produk dan jangan mengarang harga/diskon yang tidak saya sebutkan.",
  ];
}

/**
 * Perintah Clone Motion Video + product lock untuk akun Muse terpilih.
 * Pola motion-control: video referensi menentukan gerakan/timing/kamera,
 * foto produk menentukan identitas produk yang tidak boleh berubah.
 */
export function buildAffiliateCommand(job: AffiliateJob): string {
  const preset = SFX_PRESETS.find((s) => s.id === job.sfxId) ?? SFX_PRESETS[0];
  const lines = [
    "Buatkan VIDEO AFFILIATE REALISTIS untuk saya memakai kemampuan generate video kamu, dengan metode Clone Motion Video berikut:",
    "",
    "SUMBER GERAKAN (clone motion):",
    ...(job.hasMotionFile
      ? [
          `- File video gerakan terlampir${job.motionFileName ? ` (${job.motionFileName})` : ""} adalah video referensi yang gerakannya harus di-clone.`,
        ]
      : []),
    ...(job.referenceLink
      ? [
          `- Link video referensi yang gerakannya harus di-clone: ${job.referenceLink}`,
          "- Buka/tonton link itu lebih dulu untuk mempelajari gerakannya. Bila link tidak bisa kamu akses, jangan berhenti: buat video demonstrasi produk yang natural mengikuti pola umum video affiliate sejenis (manusia menunjukkan, memakai, dan memperagakan produk ke kamera) dan sebutkan di balasan bahwa link referensi tidak terakses.",
        ]
      : []),
    "- Clone persis: urutan gerakan tubuh dan tangan, timing/ritme tiap gerakan, gerakan kamera, framing, dan sudut pengambilan gambar dari video referensi. Pertahankan performa dan timing-nya; yang diganti hanya orang dan produknya.",
    "- Hindari: identity drift (wajah/rambut/pakaian berubah di tengah), anggota tubuh ekstra, tangan rusak/meleleh, produk berubah bentuk (warping), dan teks tambahan yang tidak diminta.",
    "",
    "PRODUK (product lock — WAJIB persis sama):",
    ...(job.hasProductImage
      ? [
          "- Foto produk terlampir adalah produk yang harus tampil dan diperagakan. Produk di video WAJIB persis sama dengan foto: bentuk, proporsi, warna, material, logo, dan teks label tidak berubah.",
        ]
      : []),
    ...(job.productLink
      ? [
          `- Link produk: ${job.productLink}`,
          "- Buka link itu untuk melihat foto dan detail produknya; produk di video WAJIB persis sama dengan produk di link itu: bentuk, proporsi, warna, material, logo, dan teks label tidak berubah. Bila link tidak bisa kamu akses dan tidak ada foto produk terlampir, jangan berhenti: buat produk generik sesuai nama/catatan di bawah dan sebutkan di balasan bahwa link produk tidak terakses.",
        ]
      : []),
    ...(job.productName ? [`- Nama produk: ${job.productName}`] : []),
    "- Dilarang: redesign produk, mengganti warna, mengganti nama/merek, menambah aksesori, mengubah jumlah produk, atau menampilkan varian lain. Satu produk yang sama dari awal sampai akhir.",
    "",
    "KARAKTER / MODEL MANUSIA:",
    ...(job.hasCharacterImage
      ? [
          "- Foto karakter terlampir adalah manusia yang memperagakan produk: pertahankan wajah, rambut, warna kulit, dan pakaiannya konsisten di seluruh video.",
        ]
      : [
          "- Buat satu model manusia realistis yang cocok dengan produk dan target pembelinya, konsisten wajah/rambut/pakaiannya di seluruh video, memperagakan produk dengan ekspresi natural seperti kreator affiliate sungguhan.",
        ]),
    "- Manusia harus benar-benar memegang/memakai/mendemonstrasikan produknya (bukan produk melayang sendiri), dengan tangan dan jari yang wajar.",
    "",
    "FORMAT:",
    `- Rasio aspek: ${job.ratio}`,
    ...(job.durationSec === null
      ? [
          "- Durasi: MENYESUAIKAN VIDEO REFERENSI. Ikuti durasi dan ritme video referensi; jangan memadatkan, mempercepat, atau memotong gerakan demi durasi tertentu.",
          "- Bila durasi referensi melebihi kemampuanmu dalam satu klip, buat segmen-segmen berurutan mengikuti urutan gerakan referensi lalu gabungkan semuanya menjadi SATU file video akhir sebelum dikirim; jangan kirim segmen terpisah sebagai hasil akhir.",
        ]
      : [
          `- Durasi yang diminta: sekitar ${job.durationSec} detik, dengan gerakan clone yang tetap utuh dan natural (sesuaikan dengan kemampuanmu bila tidak bisa persis).`,
          ...(job.durationSec > 10
            ? [
                `- Durasi sekitar ${job.durationSec} detik dalam SATU file video akhir. Bila kemampuanmu per klip terbatas, buat beberapa segmen berurutan lalu gabungkan menjadi satu file video akhir sebelum dikirim.`,
              ]
            : []),
        ]),
    "- Gaya visual: realistis seperti video affiliate sungguhan (bukan animasi, bukan kartun), pencahayaan natural, produk terlihat jelas dan menjadi fokus.",
    "",
    "SUARA:",
    `- Sound effect: ${preset.direction}`,
    ...(job.sfxCustom ? [`- Catatan sound effect tambahan: ${job.sfxCustom}`] : []),
    "- TANPA musik latar. Bila ada dialog/narasi, gunakan Bahasa Indonesia yang natural.",
    "",
    "TEKS LAYAR:",
    ...affiliateTextLines(job),
    ...(job.extraNote ? ["", `CATATAN TAMBAHAN DARI SAYA: ${job.extraNote}`] : []),
    "",
    "Hasil akhir WAJIB berupa file video (mp4 atau webm) yang dilampirkan di percakapan ini.",
    "Gambar diam (termasuk .webp/.png/.jpg) BUKAN hasil akhir. Kalau kamu membuat gambar sebagai langkah antara (mis. frame awal), lanjutkan sendiri dalam tugas yang sama sampai gambar itu menjadi video dan file videonya terkirim.",
    "Jangan berhenti di tengah dan jangan minta konfirmasi/pilihan dariku; kerjakan sampai file video selesai. Persetujuan sistem yang memang muncul dari aplikasi tetap akan saya putuskan sendiri.",
  ];
  return lines.join("\n");
}

export function buildAffiliateContinueCommand(job: AffiliateJob): string {
  return [
    "Lanjutkan tugas video affiliate sebelumnya sampai tuntas.",
    `Bahan awal: ${job.summary}`,
    ...(job.referenceLink ? [`- Link video referensi (clone gerakannya): ${job.referenceLink}`] : []),
    ...(job.productLink ? [`- Link produk (product lock, produk persis sama): ${job.productLink}`] : []),
    ...(job.productName ? [`- Nama produk: ${job.productName}`] : []),
    `- Rasio aspek: ${job.ratio}`,
    ...(job.durationSec === null
      ? [
          "- Durasi: MENYESUAIKAN VIDEO REFERENSI; jangan memadatkan, mempercepat, atau memotong gerakan.",
          "- Bila melebihi kemampuan satu klip, buat segmen berurutan lalu gabungkan menjadi SATU file video akhir sebelum dikirim.",
        ]
      : [`- Durasi yang diminta: sekitar ${job.durationSec} detik (sesuaikan dengan kemampuanmu bila tidak bisa persis).`]),
    "- Clone gerakan, timing, dan gerakan kamera dari video referensi; manusia memperagakan produk yang persis sama dengan foto/link produk (bentuk, warna, material, logo, teks label tidak berubah; tanpa redesign/recolor/rename). Hindari identity drift, anggota tubuh ekstra, dan tangan rusak.",
    `- Sound effect: ${(SFX_PRESETS.find((s) => s.id === job.sfxId) ?? SFX_PRESETS[0]).direction}${job.sfxCustom ? ` Catatan tambahan: ${job.sfxCustom}` : ""} Tanpa musik latar.`,
    ...affiliateTextLines(job),
    "Hasil sebelumnya baru berupa gambar diam, itu belum hasil akhir. Animasikan hasil/gambar tersebut memakai kemampuan generate video kamu menjadi video sungguhan dengan ketentuan di atas.",
    "Hasil akhir WAJIB berupa file video (mp4 atau webm) yang dilampirkan di percakapan ini. Jangan kirim gambar diam lagi sebagai hasil akhir, jangan berhenti di tengah, dan jangan minta konfirmasi/pilihan dariku; kerjakan sampai file video selesai.",
  ].join("\n");
}

async function fileToAttachment(file: File): Promise<{
  name: string;
  mimeType: string;
  dataBase64: string;
  size: number;
}> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return {
    name: file.name,
    mimeType: file.type || "application/octet-stream",
    dataBase64: btoa(binary),
    size: file.size,
  };
}

function setAttach(
  kind: "motion" | "product" | "character",
  file: File | null,
  host: StudioHost
): void {
  const current =
    kind === "motion" ? motionFile : kind === "product" ? productImage : characterImage;
  if (current) URL.revokeObjectURL(current.previewUrl);
  let next: AttachState | null = null;
  if (file) {
    if (file.size > MAX_ATTACH_BYTES) {
      formError = t("File is larger than 50 MB. Pick a smaller file.");
      next = null;
    } else {
      formError = "";
      next = { file, previewUrl: URL.createObjectURL(file) };
    }
  }
  if (kind === "motion") motionFile = next;
  else if (kind === "product") productImage = next;
  else characterImage = next;
  host.rerender();
}

/** Preview bunyi SFX lokal (WebAudio, tanpa file aset). */
let audioCtx: AudioContext | null = null;
function playSfxPreview(preset: SfxPreset, host: StudioHost): void {
  if (!preset.preview) return;
  if (playingSfxId === preset.id) {
    playingSfxId = null;
    host.rerender();
    return;
  }
  try {
    audioCtx ??= new AudioContext();
    const ctx = audioCtx;
    void ctx.resume();
    const now = ctx.currentTime;
    const master = ctx.createGain();
    master.gain.value = 0.5;
    master.connect(ctx.destination);
    const noiseBuffer = (seconds: number) => {
      const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * seconds), ctx.sampleRate);
      const data = buffer.getChannelData(0);
      let last = 0;
      for (let i = 0; i < data.length; i++) {
        const white = Math.random() * 2 - 1;
        last = (last + 0.02 * white) / 1.02;
        data[i] = preset.preview === "ruangan" ? last * 3.5 : white;
      }
      return buffer;
    };
    let duration = 0.6;
    if (preset.preview === "pop") {
      duration = 0.35;
      for (const at of [0, 0.16]) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(720, now + at);
        osc.frequency.exponentialRampToValueAtTime(180, now + at + 0.09);
        gain.gain.setValueAtTime(0.9, now + at);
        gain.gain.exponentialRampToValueAtTime(0.001, now + at + 0.11);
        osc.connect(gain).connect(master);
        osc.start(now + at);
        osc.stop(now + at + 0.12);
      }
    } else if (preset.preview === "whoosh") {
      duration = 0.8;
      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer(0.8);
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.Q.value = 1.2;
      filter.frequency.setValueAtTime(400, now);
      filter.frequency.exponentialRampToValueAtTime(3200, now + 0.35);
      filter.frequency.exponentialRampToValueAtTime(500, now + 0.75);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.8, now + 0.3);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.78);
      src.connect(filter).connect(gain).connect(master);
      src.start(now);
      src.stop(now + 0.8);
    } else if (preset.preview === "ketuk") {
      duration = 0.7;
      for (const at of [0, 0.22, 0.44]) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(190, now + at);
        osc.frequency.exponentialRampToValueAtTime(90, now + at + 0.07);
        gain.gain.setValueAtTime(1, now + at);
        gain.gain.exponentialRampToValueAtTime(0.001, now + at + 0.09);
        osc.connect(gain).connect(master);
        osc.start(now + at);
        osc.stop(now + at + 0.1);
      }
    } else {
      duration = 1.4;
      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer(1.4);
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 500;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.5, now + 0.25);
      gain.gain.setValueAtTime(0.5, now + 1.0);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 1.38);
      src.connect(filter).connect(gain).connect(master);
      src.start(now);
      src.stop(now + 1.4);
    }
    playingSfxId = preset.id;
    host.rerender();
    window.setTimeout(() => {
      if (playingSfxId === preset.id) {
        playingSfxId = null;
        host.rerender();
      }
    }, duration * 1000 + 60);
  } catch {
    playingSfxId = null;
    formError = t("Sound preview is not available in this app window.");
    host.rerender();
  }
}

export function bindAffiliateEvents(state: ManagerSnapshot, host: StudioHost): void {
  const root = document.querySelector<HTMLElement>(".affiliate-stage");
  if (!root) return;

  root
    .querySelector<HTMLSelectElement>("#affiliate-model-select")
    ?.addEventListener("change", (ev) => {
      setSelectedAccountUuid((ev.currentTarget as HTMLSelectElement).value);
      formError = "";
      host.rerender();
    });
  const bindText = (selector: string, set: (v: string) => void) => {
    root.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)?.addEventListener(
      "input",
      (ev) => set((ev.currentTarget as HTMLInputElement).value)
    );
  };
  bindText("#affiliate-reference-link", (v) => (referenceLinkDraft = v));
  bindText("#affiliate-product-link", (v) => (productLinkDraft = v));
  bindText("#affiliate-product-name", (v) => (productNameDraft = v));
  bindText("#affiliate-extra-note", (v) => (extraNoteDraft = v));
  bindText("#affiliate-sfx-custom", (v) => (sfxCustomDraft = v));

  root
    .querySelector<HTMLSelectElement>("#affiliate-ratio-select")
    ?.addEventListener("change", (ev) => {
      ratio = (ev.currentTarget as HTMLSelectElement).value;
      host.rerender();
    });
  root
    .querySelector<HTMLSelectElement>("#affiliate-duration-select")
    ?.addEventListener("change", (ev) => {
      const v = (ev.currentTarget as HTMLSelectElement).value;
      durationSec = v === "reference" ? null : Number(v) || durationSec;
      host.rerender();
    });

  const bindFile = (kind: "motion" | "product" | "character") => {
    root
      .querySelector<HTMLInputElement>(`#affiliate-${kind}-input`)
      ?.addEventListener("change", (ev) => {
        const file = (ev.currentTarget as HTMLInputElement).files?.[0];
        if (file) setAttach(kind, file, host);
      });
  };
  bindFile("motion");
  bindFile("product");
  bindFile("character");

  root.addEventListener("click", (ev) => {
    const target = ev.target as HTMLElement;
    const removeBtn = target.closest<HTMLButtonElement>("[data-affiliate-remove]");
    if (removeBtn) {
      const kind = removeBtn.dataset.affiliateRemove as
        | "motion"
        | "product"
        | "character";
      setAttach(kind, null, host);
      return;
    }
    const sfxPlay = target.closest<HTMLButtonElement>("[data-affiliate-sfx-play]");
    if (sfxPlay) {
      const preset = SFX_PRESETS.find((s) => s.id === sfxPlay.dataset.affiliateSfxPlay);
      if (preset) playSfxPreview(preset, host);
      return;
    }
    const sfxBtn = target.closest<HTMLButtonElement>("[data-affiliate-sfx]");
    if (sfxBtn) {
      sfxId = sfxBtn.dataset.affiliateSfx ?? sfxId;
      host.rerender();
    }
  });

  root
    .querySelector<HTMLButtonElement>("#affiliate-generate-btn")
    ?.addEventListener("click", () => {
      void generate(state, host);
    });

  root.querySelectorAll<HTMLButtonElement>("[data-affiliate-approve]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const job = jobs.find((j) => j.id === btn.dataset.affiliateApprove);
      const decision = btn.dataset.affiliateDecision ?? "";
      if (!job?.assistantMsgId || !decision) return;
      void invoke<ManagerSnapshot>("resolve_direct_approval", {
        providerId: "muse",
        uuid: job.accountUuid,
        msgId: job.approvalMsgId || job.assistantMsgId,
        decision,
      })
        .then((next) => {
          host.applySnapshot(next);
          syncAffiliateJobs(next);
          host.rerender();
        })
        .catch((err) => {
          formError = String(err);
          host.rerender();
        });
    });
  });
  root.querySelectorAll<HTMLButtonElement>("[data-affiliate-cancel]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const job = jobs.find((j) => j.id === btn.dataset.affiliateCancel);
      if (!job?.assistantMsgId) return;
      void invoke<ManagerSnapshot>("cancel_direct_message", {
        providerId: "muse",
        uuid: job.accountUuid,
        msgId: job.assistantMsgId,
      })
        .then((next) => {
          host.applySnapshot(next);
          syncAffiliateJobs(next);
          host.rerender();
        })
        .catch((err) => {
          formError = String(err);
          host.rerender();
        });
    });
  });
  root.querySelectorAll<HTMLButtonElement>("[data-affiliate-continue]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const job = jobs.find((j) => j.id === btn.dataset.affiliateContinue);
      if (job) void continueJob(job, state, host);
    });
  });
  root.querySelectorAll<HTMLButtonElement>("[data-affiliate-delete]").forEach((btn) => {
    btn.addEventListener("click", () => {
      jobs = jobs.filter((j) => j.id !== btn.dataset.affiliateDelete);
      saveJobs();
      host.rerender();
    });
  });
  root
    .querySelector<HTMLButtonElement>("#affiliate-clear-finished")
    ?.addEventListener("click", () => {
      jobs = jobs.filter(
        (j) => j.status !== "selesai" && j.status !== "gagal" && j.status !== "belum_video"
      );
      saveJobs();
      host.rerender();
    });
  bindVpsEvents(root, "affiliate", host, (jobId) => jobs.find((j) => j.id === jobId)?.media);
}

async function generate(state: ManagerSnapshot, host: StudioHost): Promise<void> {
  if (dispatching) return;
  const account = museAccounts(state).find((a) => a.uuid === selectedAccountUuid(state));
  if (!account) {
    formError = t("Add and log in to a Muse account first.");
    host.rerender();
    return;
  }
  if (!referenceLinkDraft.trim() && !motionFile) {
    formError = t("Paste the reference video link or attach a motion video file first.");
    host.rerender();
    return;
  }
  if (!productLinkDraft.trim() && !productImage) {
    formError = t("Attach a product image file or paste a product link first.");
    host.rerender();
    return;
  }
  if (account.authState !== "authenticated") {
    formError = t("This Muse account is not logged in yet. Log in from the sidebar, then try again.");
    host.rerender();
    return;
  }

  const preset = sfxPreset();
  const summaryParts = [
    productNameDraft.trim() || t("Affiliate product"),
    motionFile
      ? `${t("Motion video file")}: ${motionFile.file.name}`
      : `${t("Reference link")}: ${referenceLinkDraft.trim()}`,
    productImage
      ? `${t("Product photo")}: ${productImage.file.name}`
      : `${t("Product link")}: ${productLinkDraft.trim()}`,
    ...(characterImage ? [`${t("Character photo")}: ${characterImage.file.name}`] : []),
    ...(extraNoteDraft.trim() ? [extraNoteDraft.trim()] : []),
  ];
  const job: AffiliateJob = {
    id: `affiliate-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    accountUuid: account.uuid,
    accountName: accountDisplayName(account),
    summary: summaryParts.join(" · "),
    productName: productNameDraft.trim(),
    referenceLink: referenceLinkDraft.trim(),
    productLink: productLinkDraft.trim(),
    extraNote: extraNoteDraft.trim(),
    hasMotionFile: Boolean(motionFile),
    motionFileName: motionFile?.file.name,
    hasProductImage: Boolean(productImage),
    hasCharacterImage: Boolean(characterImage),
    ratio,
    durationSec,
    durationLabel: durationLabel(durationSec),
    sfxId: preset.id,
    sfxLabel: t(preset.labelKey),
    sfxCustom: sfxCustomDraft.trim(),
    noSubtitle: affiliateNoSubtitleEnabled(),
    // Mode tanpa subtitle tidak menyimpan paket font: riwayat menampilkan
    // "Tanpa subtitle" dan perintah lanjutannya mengikuti flag job ini,
    // bukan pilihan panel saat itu.
    fontStyleName: affiliateNoSubtitleEnabled()
      ? t("No subtitles")
      : selectedFontPreset().name,
    fontFamily: affiliateNoSubtitleEnabled()
      ? undefined
      : selectedFontPreset().font,
    fontSupportFamily: affiliateNoSubtitleEnabled()
      ? undefined
      : selectedFontPreset().supportFont,
    fontCharacter: affiliateNoSubtitleEnabled()
      ? undefined
      : selectedFontPreset().character,
    fontPaletteName: affiliateNoSubtitleEnabled()
      ? undefined
      : studioCustomAccent()
        ? `${selectedFontPalette().name} (aksen custom)`
        : selectedFontPalette().name,
    fontAccent: affiliateNoSubtitleEnabled()
      ? undefined
      : selectedFontPalette().accent,
    fontTextColor: affiliateNoSubtitleEnabled()
      ? undefined
      : selectedFontPalette().text,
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
  jobs = [job, ...jobs].slice(0, MAX_JOBS);
  saveJobs();
  dispatching = true;
  formError = "";
  host.rerender();

  try {
    const attachments = await Promise.all(
      [motionFile, productImage, characterImage]
        .filter((a): a is AttachState => Boolean(a))
        .map((a) => fileToAttachment(a.file))
    );
    const next = await invoke<ManagerSnapshot>("send_direct_message", {
      providerId: "muse",
      uuid: account.uuid,
      content: buildAffiliateCommand(job),
      attachments: attachments.length ? attachments : undefined,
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
    syncAffiliateJobs(next);
  } catch (err) {
    job.status = "gagal";
    job.error = String(err);
    saveJobs();
  } finally {
    dispatching = false;
    host.rerender();
  }
}

async function continueJob(
  job: AffiliateJob,
  state: ManagerSnapshot,
  host: StudioHost
): Promise<void> {
  syncAffiliateJobs(state);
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
      content: buildAffiliateContinueCommand(job),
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
    syncAffiliateJobs(next);
  } catch (err) {
    job.status = "belum_video";
    job.error = String(err);
    saveJobs();
  } finally {
    dispatching = false;
    host.rerender();
  }
}
