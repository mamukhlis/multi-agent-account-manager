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
import "./studio.css";

export interface StudioHost {
  rerender: () => void;
  applySnapshot: (next: ManagerSnapshot) => void;
}

type StudioJobStatus =
  | "mengirim"
  | "berjalan"
  | "menunggu_persetujuan"
  | "selesai"
  | "gagal"
  | "perlu_login";

interface StudioJob {
  id: string;
  accountUuid: string;
  accountName: string;
  prompt: string;
  ratio: string;
  durationSec: number;
  hasReference: boolean;
  createdAtMs: number;
  status: StudioJobStatus;
  assistantMsgId: string | null;
  replyText: string;
  error: string | null;
  media: GroupMediaAttachment[];
  approval: DirectApprovalRequest | null;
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
const RATIOS = ["9:16", "16:9", "1:1"] as const;
const DURATIONS = [4, 6, 8, 10] as const;

let jobs: StudioJob[] = loadJobs();
let selectedUuid = "";
let ratio: string = "9:16";
let durationSec = 6;
let promptDraft = "";
let reference: ReferenceImage | null = null;
let formError = "";
let dispatching = false;

function loadJobs(): StudioJob[] {
  try {
    const raw = localStorage.getItem(JOBS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as StudioJob[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((j) => j && typeof j.id === "string").slice(0, MAX_JOBS);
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

/** Sinkronkan status job dari pesan asisten di snapshot backend. */
export function syncStudioJobs(state: ManagerSnapshot): void {
  let changed = false;
  for (const job of jobs) {
    if (!job.assistantMsgId) continue;
    if (job.status === "selesai" || job.status === "gagal") continue;
    const chat = (state.cueDirectChats ?? []).find(
      (c) => (c.providerId ?? "cue") === "muse" && c.accountUuid === job.accountUuid
    );
    const msg =
      chat?.messages.find((m) => m.id === job.assistantMsgId) ??
      chat?.archivedTopics
        ?.flatMap((topic) => topic.messages)
        .find((m) => m.id === job.assistantMsgId);
    if (!msg) continue;
    const nextStatus: StudioJobStatus =
      msg.status === "waiting_approval"
        ? "menunggu_persetujuan"
        : msg.status === "needs_auth"
          ? "perlu_login"
          : msg.status === "error"
            ? "gagal"
            : msg.status === "done"
              ? "selesai"
              : "berjalan";
    const nextMedia = msg.media ?? [];
    if (
      job.status !== nextStatus ||
      job.replyText !== (msg.content ?? "") ||
      job.error !== (msg.error ?? null) ||
      JSON.stringify(job.media) !== JSON.stringify(nextMedia) ||
      JSON.stringify(job.approval) !== JSON.stringify(msg.pendingApproval ?? null)
    ) {
      job.status = nextStatus;
      job.replyText = msg.content ?? "";
      job.error = msg.error ?? null;
      job.media = nextMedia;
      job.approval = msg.pendingApproval ?? null;
      changed = true;
    }
  }
  if (changed) saveJobs();
}

function statusLabel(status: StudioJobStatus): string {
  switch (status) {
    case "mengirim":
      return t("Sending…");
    case "berjalan":
      return t("Generating…");
    case "menunggu_persetujuan":
      return t("Waiting for your approval");
    case "selesai":
      return t("Done");
    case "perlu_login":
      return t("Needs re-login");
    case "gagal":
      return t("Failed");
  }
}

function mediaHtml(media: GroupMediaAttachment[]): string {
  const items = media.filter((m) => m.kind === "video" || m.kind === "image");
  if (items.length === 0) return "";
  return `<div class="studio-media-grid">${items
    .map((m) => {
      const name = escapeHtml(m.name?.trim() || t("Generated result"));
      const saveBtn = m.localPath
        ? `<button class="mini-btn" data-media-save-cache="${escapeHtml(m.localPath)}" data-media-save-name="${name}" type="button">${escapeHtml(t("Save"))}</button>`
        : "";
      if (m.kind === "video") {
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
          <div class="studio-approval-summary">${escapeHtml(job.approval.summary)}</div>
          <div class="studio-approval-actions">
            ${job.approval.options
              .map(
                (opt) =>
                  `<button class="btn mini-test-btn ${opt.destructive ? "danger-outline" : "primary"}" data-studio-approve="${escapeHtml(job.id)}" data-studio-decision="${escapeHtml(opt.decision)}" type="button">${escapeHtml(opt.label)}</button>`
              )
              .join("")}
          </div>
        </div>`
      : "";
  const reply =
    job.replyText.trim() && job.status !== "berjalan" && job.status !== "mengirim"
      ? `<div class="studio-job-reply">${escapeHtml(job.replyText.trim())}</div>`
      : "";
  const errorHtml =
    (job.status === "gagal" || job.status === "perlu_login") && job.error
      ? `<div class="studio-job-error">${escapeHtml(tBackend(job.error))}</div>`
      : "";
  return `
    <article class="studio-job status-${job.status}">
      <header class="studio-job-head">
        <span class="studio-job-model">Muse Video 2.0 — ${escapeHtml(job.accountName)}</span>
        <span class="studio-job-status">${escapeHtml(statusLabel(job.status))}</span>
      </header>
      <div class="studio-job-meta">${escapeHtml(job.ratio)} · ${job.durationSec}s${job.hasReference ? ` · ${escapeHtml(t("with reference image"))}` : ""} · ${escapeHtml(when)}</div>
      <p class="studio-job-prompt">${escapeHtml(job.prompt)}</p>
      ${mediaHtml(job.media)}
      ${approvalHtml}
      ${reply}
      ${errorHtml}
      <div class="studio-job-ops">
        ${running && job.assistantMsgId ? `<button class="mini-link-btn" data-studio-cancel="${escapeHtml(job.id)}" type="button">${escapeHtml(t("Stop"))}</button>` : ""}
        ${!running ? `<button class="mini-link-btn" data-studio-delete="${escapeHtml(job.id)}" type="button">${escapeHtml(t("Remove from history"))}</button>` : ""}
      </div>
    </article>`;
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
          <div class="studio-row">
            <div class="studio-field">
              <span class="studio-label">${escapeHtml(t("Aspect ratio"))}</span>
              <div class="studio-seg" role="group" aria-label="${escapeHtml(t("Aspect ratio"))}">
                ${RATIOS.map(
                  (r) =>
                    `<button class="studio-seg-btn ${ratio === r ? "active" : ""}" data-studio-ratio="${r}" type="button">${r}</button>`
                ).join("")}
              </div>
            </div>
            <div class="studio-field">
              <span class="studio-label">${escapeHtml(t("Duration"))}</span>
              <div class="studio-seg" role="group" aria-label="${escapeHtml(t("Duration"))}">
                ${DURATIONS.map(
                  (d) =>
                    `<button class="studio-seg-btn ${durationSec === d ? "active" : ""}" data-studio-duration="${d}" type="button">${d}s</button>`
                ).join("")}
              </div>
            </div>
          </div>
          ${referenceHtml}
          ${formError ? `<div class="studio-form-error">${escapeHtml(formError)}</div>` : ""}
          <button id="studio-generate-btn" class="studio-generate-btn" type="button" ${canGenerate ? "" : "disabled"}>
            ${escapeHtml(dispatching ? t("Sending…") : t("Generate"))}
          </button>
          <p class="studio-note">${escapeHtml(t("The result follows the capability of the selected Muse account; ratio and duration are requests, not guaranteed specs."))}</p>
        </section>
        <section class="studio-gallery">
          <div class="studio-gallery-head">
            <h2 class="studio-title">${escapeHtml(t("Results"))}</h2>
            ${jobs.some((j) => j.status === "selesai" || j.status === "gagal") ? `<button class="mini-link-btn" id="studio-clear-finished" type="button">${escapeHtml(t("Clear finished"))}</button>` : ""}
          </div>
          ${
            jobs.length === 0
              ? `<div class="studio-empty-note">${escapeHtml(t("No generations yet. Pick a Muse Video 2.0 model, write a prompt, and press Generate."))}</div>`
              : jobs.map(jobHtml).join("")
          }
        </section>
      </div>
    </main>`;
}

function buildCommand(job: Pick<StudioJob, "prompt" | "ratio" | "durationSec" | "hasReference">): string {
  const lines = [
    "Buatkan video untuk saya dengan ketentuan berikut:",
    `- Adegan/prompt: ${job.prompt}`,
    `- Rasio aspek: ${job.ratio}`,
    `- Durasi yang diminta: sekitar ${job.durationSec} detik (sesuaikan dengan kemampuanmu bila tidak bisa persis).`,
  ];
  if (job.hasReference) {
    lines.push(
      "- Gambar terlampir adalah referensi/frame awal: gunakan sebagai acuan visual dan titik awal adegan."
    );
  }
  lines.push(
    "Hasil akhirnya kirimkan sebagai file video di percakapan ini. Kalau kamu hanya bisa membuat gambar, kirim gambarnya dan jelaskan singkat alasannya."
  );
  return lines.join("\n");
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
  root.querySelectorAll<HTMLButtonElement>("[data-studio-ratio]").forEach((btn) => {
    btn.addEventListener("click", () => {
      ratio = btn.dataset.studioRatio ?? ratio;
      host.rerender();
    });
  });
  root.querySelectorAll<HTMLButtonElement>("[data-studio-duration]").forEach((btn) => {
    btn.addEventListener("click", () => {
      durationSec = Number(btn.dataset.studioDuration ?? durationSec) || durationSec;
      host.rerender();
    });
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
        msgId: job.assistantMsgId,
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
  root.querySelectorAll<HTMLButtonElement>("[data-studio-delete]").forEach((btn) => {
    btn.addEventListener("click", () => {
      jobs = jobs.filter((j) => j.id !== btn.dataset.studioDelete);
      saveJobs();
      host.rerender();
    });
  });
  root.querySelector<HTMLButtonElement>("#studio-clear-finished")?.addEventListener("click", () => {
    jobs = jobs.filter((j) => j.status !== "selesai" && j.status !== "gagal");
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
    hasReference: Boolean(reference),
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
