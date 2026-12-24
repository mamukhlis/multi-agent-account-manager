// Meja Kerja VPS — modul bersama Studio Utama & Studio Affiliate.
//
// Render/olah video hasil generate di mesin InstaBox milik user sendiri
// lewat command Tauri `vps_list_machines` / `vps_render` (backend Rust
// yang berbicara ke API InstaBox). Akun-akun Muse tetap mesin generate;
// VPS netral dan tidak terikat akun mana pun, jadi gonta-ganti akun bebas.
// Render tidak memakan kuota generate.
//
// API key disimpan hanya di localStorage komputer ini
// (`studio_kita_vps_v1`) dan dikirim ke backend per panggilan.
import { invoke } from "@tauri-apps/api/core";
import { escapeHtml, t } from "./i18n";
import type { GroupMediaAttachment } from "./types";

export type VpsScope = "utama" | "affiliate" | "faedah";

export interface VpsMachine {
  id: string;
  name: string;
  state: string;
  vcpus?: number | null;
  memMib?: number | null;
}

interface VpsPrefs {
  apiKey: string;
  machineId: string;
  machineName: string;
}

interface VpsRenderResult {
  outputPath: string;
  outputName: string;
  sizeBytes: number;
  elapsedMs: number;
  log: string;
}

export interface VpsRecipe {
  id: string;
  labelKey: string;
}

export const VPS_RECIPES: VpsRecipe[] = [
  { id: "rapikan", labelKey: "Tidy audio + re-encode" },
  { id: "teks", labelKey: "Add bottom text" },
  { id: "cover", labelKey: "Make cover image" },
  { id: "rasio-916", labelKey: "Convert to 9:16 (blurred background)" },
  { id: "rasio-169", labelKey: "Convert to 16:9 (blurred background)" },
  { id: "rasio-11", labelKey: "Convert to 1:1 (blurred background)" },
  { id: "kompres", labelKey: "Light compression" },
];

const PREFS_KEY = "studio_kita_vps_v1";

let prefs: VpsPrefs = loadPrefs();
/** Daftar mesin dari uji koneksi terakhir (untuk dropdown + status). */
let machines: VpsMachine[] = [];
let panelMessage = "";
let panelError = "";
let connecting = false;

interface JobVpsState {
  recipe: string;
  text: string;
  status: "idle" | "berjalan" | "selesai" | "gagal";
  result: VpsRenderResult | null;
  error: string;
}

const jobStates = new Map<string, JobVpsState>();

function loadPrefs(): VpsPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<VpsPrefs>;
      return {
        apiKey: typeof parsed.apiKey === "string" ? parsed.apiKey : "",
        machineId: typeof parsed.machineId === "string" ? parsed.machineId : "",
        machineName: typeof parsed.machineName === "string" ? parsed.machineName : "",
      };
    }
  } catch {
    // localStorage tidak tersedia: anggap belum terhubung.
  }
  return { apiKey: "", machineId: "", machineName: "" };
}

function savePrefs(): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Abaikan: koneksi tetap berlaku selama aplikasi terbuka.
  }
}

export function vpsConnection(): { apiKey: string; machineId: string; machineName: string } {
  return { ...prefs };
}

export function vpsConnected(): boolean {
  return Boolean(prefs.apiKey && prefs.machineId);
}

function jobState(scope: VpsScope, jobId: string): JobVpsState {
  const key = `${scope}:${jobId}`;
  let state = jobStates.get(key);
  if (!state) {
    state = { recipe: "rapikan", text: "", status: "idle", result: null, error: "" };
    jobStates.set(key, state);
  }
  return state;
}

const VIDEO_EXTS = [".mp4", ".webm", ".mov", ".m4v", ".mkv", ".avi"];

export function isVideoMedia(m: GroupMediaAttachment): boolean {
  const mime = (m.mimeType ?? "").toLowerCase();
  if (m.kind === "video" || mime.startsWith("video/")) return true;
  const haystacks = [m.name ?? "", m.localPath ?? "", m.url ?? ""].map((v) =>
    v.toLowerCase().split(/[?#]/)[0]
  );
  return haystacks.some((h) => VIDEO_EXTS.some((ext) => h.endsWith(ext)));
}

/** Media video terakhir pada job — sama dengan hasil akhir yang ditampilkan. */
export function pickVideoMedia(
  media: GroupMediaAttachment[]
): GroupMediaAttachment | null {
  const videos = media.filter(isVideoMedia);
  return videos.length ? videos[videos.length - 1] : null;
}

export function formatVpsSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatVpsElapsed(ms: number): string {
  const sec = ms / 1000;
  return sec < 60 ? `${sec.toFixed(1)} ${t("seconds")}` : `${(sec / 60).toFixed(1)} ${t("minutes")}`;
}

function machineStateLabel(state: string): string {
  switch (state) {
    case "running":
      return t("running");
    case "suspended":
      return t("sleeping (auto-wakes)");
    case "stopped":
      return t("stopped");
    default:
      return state;
  }
}

/** Panel pengaturan Meja Kerja VPS; tampil sekali per studio. */
export function vpsPanelHtml(scope: VpsScope): string {
  const connected = vpsConnected();
  const current = machines.find((m) => m.id === prefs.machineId);
  const statusHtml = connected
    ? `<div class="vps-status vps-status-ok">${escapeHtml(
        t("Connected: {0}", prefs.machineName || prefs.machineId)
      )}${current ? ` · ${escapeHtml(machineStateLabel(current.state))}${current.vcpus ? ` · ${current.vcpus} vCPU` : ""}${current.memMib ? ` / ${Math.round(current.memMib / 1024)} GB RAM` : ""}` : ""}</div>`
    : `<div class="vps-status">${escapeHtml(t("Not connected yet"))}</div>`;
  const machinePicker =
    machines.length > 1
      ? `<label class="studio-label" for="vps-machine-${scope}">${escapeHtml(t("VPS machine"))}</label>
        <select id="vps-machine-${scope}" class="studio-select" data-vps-machine="${scope}" aria-label="${escapeHtml(t("VPS machine"))}">
          ${machines
            .map(
              (m) =>
                `<option value="${escapeHtml(m.id)}" ${m.id === prefs.machineId ? "selected" : ""}>${escapeHtml(m.name)} (${escapeHtml(machineStateLabel(m.state))})</option>`
            )
            .join("")}
        </select>`
      : "";
  return `
      <section class="studio-panel vps-panel" aria-label="${escapeHtml(t("VPS Workbench"))}">
        <h2 class="studio-title">${escapeHtml(t("VPS Workbench"))}</h2>
        <p class="studio-note">${escapeHtml(
          t(
            "Render and polish finished videos on your own InstaBox VPS (tidy audio, bottom text, cover, aspect ratio, compression). Rendering does not use generate quota, and the VPS works for every Muse account. It sleeps after 30 minutes idle and wakes automatically when a job is sent."
          )
        )}</p>
        ${statusHtml}
        <label class="studio-label" for="vps-key-${scope}">${escapeHtml(t("InstaBox API key"))}</label>
        <input id="vps-key-${scope}" class="studio-select vps-key-input" type="password" autocomplete="off" spellcheck="false" placeholder="${escapeHtml(
          connected ? t("API key saved on this computer — paste a new one to replace it") : t("Paste your InstaBox API key…")
        )}" aria-label="${escapeHtml(t("InstaBox API key"))}" />
        ${machinePicker}
        <div class="vps-panel-ops">
          <button class="mini-btn vps-connect-btn" data-vps-connect="${scope}" type="button" ${connecting ? "disabled" : ""}>${escapeHtml(
            connecting ? t("Testing connection…") : t("Save & test connection")
          )}</button>
          ${connected ? `<button class="mini-link-btn" data-vps-disconnect="${scope}" type="button">${escapeHtml(t("Disconnect"))}</button>` : ""}
        </div>
        ${panelMessage ? `<div class="vps-panel-message">${escapeHtml(panelMessage)}</div>` : ""}
        ${panelError ? `<div class="studio-form-error">${escapeHtml(panelError)}</div>` : ""}
        <p class="studio-note">${escapeHtml(
          t("The API key is stored only on this computer. Create it in the InstaBox dashboard with machines:read and machines:write permission.")
        )}</p>
      </section>`;
}

/**
 * Aksi "Kirim ke VPS" pada kartu job. Hanya tampil bila job punya media
 * video; nonaktif dengan penjelasan bila VPS belum terhubung.
 */
export function vpsJobHtml(
  scope: VpsScope,
  jobId: string,
  media: GroupMediaAttachment[]
): string {
  const video = pickVideoMedia(media);
  if (!video) return "";
  const state = jobState(scope, jobId);
  const connected = vpsConnected();
  const running = state.status === "berjalan";
  const recipeOptions = VPS_RECIPES.map(
    (r) =>
      `<option value="${r.id}" ${state.recipe === r.id ? "selected" : ""}>${escapeHtml(t(r.labelKey))}</option>`
  ).join("");
  const textInput =
    state.recipe === "teks"
      ? `<input class="studio-select vps-text-input" data-vps-text="${escapeHtml(jobId)}" type="text" maxlength="80" placeholder="${escapeHtml(t("Text to place at the bottom (max 80 characters)"))}" value="${escapeHtml(state.text)}" aria-label="${escapeHtml(t("Text to place at the bottom (max 80 characters)"))}" ${running ? "disabled" : ""} />`
      : "";
  const statusHtml =
    state.status === "berjalan"
      ? `<div class="vps-job-status">${escapeHtml(t("Rendering on the VPS… waking the machine, uploading, rendering, downloading."))}</div>`
      : state.status === "selesai" && state.result
        ? `<div class="vps-job-status vps-job-ok">${escapeHtml(
            t("Done: {0} ({1}, {2})", state.result.outputName, formatVpsSize(state.result.sizeBytes), formatVpsElapsed(state.result.elapsedMs))
          )}<br /><span class="vps-job-path">${escapeHtml(state.result.outputPath)}</span></div>`
        : state.status === "gagal"
          ? `<div class="studio-job-error">${escapeHtml(state.error)}</div>`
          : "";
  return `
      <div class="vps-job">
        <div class="vps-job-head">${escapeHtml(t("VPS Workbench"))}</div>
        <div class="vps-job-row">
          <select class="studio-select vps-recipe-select" data-vps-recipe="${escapeHtml(jobId)}" aria-label="${escapeHtml(t("Render recipe"))}" ${running ? "disabled" : ""}>${recipeOptions}</select>
          <button class="mini-btn vps-send-btn" data-vps-send="${escapeHtml(jobId)}" type="button" ${!connected || running ? "disabled" : ""}>${escapeHtml(
            running ? t("Rendering…") : t("Send to VPS")
          )}</button>
        </div>
        ${textInput}
        ${!connected ? `<p class="studio-note">${escapeHtml(t("Connect your InstaBox VPS in the VPS Workbench panel first, then this button becomes active."))}</p>` : ""}
        ${statusHtml}
      </div>`;
}

export interface VpsHost {
  rerender: () => void;
}

/**
 * Pasang handler panel + aksi job VPS di dalam root studio.
 * `jobMedia` mengambil media job dari riwayat studio pemanggil.
 */
export function bindVpsEvents(
  root: HTMLElement,
  scope: VpsScope,
  host: VpsHost,
  jobMedia: (jobId: string) => GroupMediaAttachment[] | undefined
): void {
  // Kedua bind studio selalu dipanggil main.ts dan root Studio Utama
  // (.studio-stage) juga cocok dengan halaman Affiliate. Tanpa penjaga ini
  // handler resep/kirim terpasang dobel dan satu klik bisa render dua kali.
  const isAffiliate = root.classList.contains("affiliate-stage");
  if ((scope === "affiliate") !== isAffiliate) return;
  root
    .querySelector<HTMLButtonElement>(`[data-vps-connect="${scope}"]`)
    ?.addEventListener("click", () => {
      const input = root.querySelector<HTMLInputElement>(`#vps-key-${scope}`);
      const typed = input?.value.trim() ?? "";
      const apiKey = typed || prefs.apiKey;
      if (!apiKey) {
        panelError = t("Paste your InstaBox API key first.");
        panelMessage = "";
        host.rerender();
        return;
      }
      connecting = true;
      panelError = "";
      panelMessage = "";
      host.rerender();
      void invoke<VpsMachine[]>("vps_list_machines", { apiKey })
        .then((list) => {
          machines = list;
          if (list.length === 0) {
            panelError = t("Connection works, but no VPS machine was found in this InstaBox account. Create a machine in the InstaBox dashboard first.");
            return;
          }
          const chosen =
            list.find((m) => m.id === prefs.machineId) ??
            list.find((m) => m.name === "studio-kita") ??
            list[0];
          prefs = { apiKey, machineId: chosen.id, machineName: chosen.name };
          savePrefs();
          panelMessage = t("Connected to machine {0} ({1}).", chosen.name, machineStateLabel(chosen.state));
        })
        .catch((err) => {
          panelError = String(err);
        })
        .finally(() => {
          connecting = false;
          host.rerender();
        });
    });

  root
    .querySelector<HTMLButtonElement>(`[data-vps-disconnect="${scope}"]`)
    ?.addEventListener("click", () => {
      prefs = { apiKey: "", machineId: "", machineName: "" };
      machines = [];
      panelMessage = "";
      panelError = "";
      savePrefs();
      host.rerender();
    });

  root
    .querySelector<HTMLSelectElement>(`[data-vps-machine="${scope}"]`)
    ?.addEventListener("change", (ev) => {
      const id = (ev.currentTarget as HTMLSelectElement).value;
      const chosen = machines.find((m) => m.id === id);
      if (chosen) {
        prefs = { ...prefs, machineId: chosen.id, machineName: chosen.name };
        savePrefs();
        panelMessage = t("Connected to machine {0} ({1}).", chosen.name, machineStateLabel(chosen.state));
        host.rerender();
      }
    });

  root.querySelectorAll<HTMLSelectElement>("[data-vps-recipe]").forEach((sel) => {
    sel.addEventListener("change", () => {
      const state = jobState(scope, sel.dataset.vpsRecipe ?? "");
      state.recipe = sel.value;
      host.rerender();
    });
  });

  root.querySelectorAll<HTMLInputElement>("[data-vps-text]").forEach((input) => {
    input.addEventListener("input", () => {
      jobState(scope, input.dataset.vpsText ?? "").text = input.value.slice(0, 80);
    });
  });

  root.querySelectorAll<HTMLButtonElement>("[data-vps-send]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const jobId = btn.dataset.vpsSend ?? "";
      const state = jobState(scope, jobId);
      if (state.status === "berjalan" || !vpsConnected()) return;
      const video = pickVideoMedia(jobMedia(jobId) ?? []);
      if (!video) {
        state.status = "gagal";
        state.error = t("This job has no video file yet.");
        host.rerender();
        return;
      }
      if (state.recipe === "teks" && !state.text.trim()) {
        state.status = "gagal";
        state.error = t("Type the bottom text first.");
        host.rerender();
        return;
      }
      state.status = "berjalan";
      state.error = "";
      state.result = null;
      host.rerender();
      void invoke<VpsRenderResult>("vps_render", {
        request: {
          apiKey: prefs.apiKey,
          machineId: prefs.machineId,
          sourceUrl: video.url || null,
          sourcePath: video.localPath || null,
          sourceName: video.name || null,
          recipe: state.recipe,
          text: state.recipe === "teks" ? state.text.trim().slice(0, 80) : null,
        },
      })
        .then((result) => {
          state.status = "selesai";
          state.result = result;
        })
        .catch((err) => {
          state.status = "gagal";
          state.error = String(err);
        })
        .finally(() => host.rerender());
    });
  });
}
