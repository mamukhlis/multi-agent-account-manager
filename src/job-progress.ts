// Sinkronisasi job Studio dengan pesan akun Muse target + perkiraan progres.
//
// Backend tidak memberi persen generate resmi. Persen di sini perkiraan
// dari status/tahap/waktu agar panel Hasil ringkas; label UI menyebutnya
// perkiraan, bukan angka resmi Muse.
import type { GroupChatMessage } from "./types";

export type JobProgressStatus =
  | "mengirim"
  | "berjalan"
  | "menunggu_persetujuan"
  | "belum_video"
  | "selesai"
  | "gagal"
  | "perlu_login";

const LATE_MEDIA_WINDOW_MS = 2 * 60 * 60 * 1000;

/**
 * Pesan asisten milik satu job.
 *
 * Utamakan kaitan tugas backend (`task.userMsgId`) bila ada. Untuk job
 * lama tanpa kaitan itu, ambil giliran awal seperti sebelumnya, lalu tetap
 * terima pesan susulan berisi media sampai 2 jam setelah dispatch dan
 * sebelum dispatch job Studio berikutnya di akun yang sama. Ini menangkap
 * video latar belakang yang tiba setelah user sempat mengirim pesan lain,
 * tanpa mengklaim hasil generate berikutnya.
 */
export function collectJobMessages(
  all: GroupChatMessage[],
  assistantMsgId: string,
  dispatchAtMs: number,
  nextDispatchAtMs?: number
): GroupChatMessage[] {
  const sorted = [...all].sort((a, b) => a.createdAtMs - b.createdAtMs);
  const start = sorted.find((m) => m.id === assistantMsgId);
  if (!start) return [];
  const taskUserMsgId = start.task?.userMsgId;
  if (taskUserMsgId) {
    return sorted.filter(
      (m) => m.role === "assistant" && m.task?.userMsgId === taskUserMsgId
    );
  }
  const startIdx = sorted.findIndex((m) => m.id === assistantMsgId);
  const picked = new Map<string, GroupChatMessage>();
  let turnEnded = false;
  for (const message of sorted.slice(startIdx)) {
    if (message.role === "user") {
      turnEnded = true;
      continue;
    }
    if (message.role !== "assistant") continue;
    if (!turnEnded) {
      picked.set(message.id, message);
      continue;
    }
    const withinWindow =
      message.createdAtMs <= dispatchAtMs + LATE_MEDIA_WINDOW_MS &&
      (!nextDispatchAtMs || message.createdAtMs < nextDispatchAtMs);
    if (withinWindow && (message.media?.length ?? 0) > 0) {
      picked.set(message.id, message);
    }
  }
  return [...picked.values()].sort((a, b) => a.createdAtMs - b.createdAtMs);
}

export interface JobProgress {
  percent: number;
  /** Kunci t() keterangan kecil. */
  noteKey: string;
}

export function estimateJobProgress(input: {
  status: JobProgressStatus;
  dispatchAtMs: number;
  nowMs?: number;
  hasImage?: boolean;
  hasVideo?: boolean;
  stageLabel?: string | null;
}): JobProgress {
  if (input.hasVideo || input.status === "selesai") {
    return { percent: 100, noteKey: "Video ready in this panel." };
  }
  switch (input.status) {
    case "mengirim":
      return { percent: 5, noteKey: "Sending the command to the target Muse account…" };
    case "menunggu_persetujuan":
      return { percent: 50, noteKey: "Waiting for your approval in this panel." };
    case "belum_video":
      return {
        percent: 100,
        noteKey: input.hasImage
          ? "Only an image arrived; no video yet."
          : "The target account finished replying, but no video arrived here.",
      };
    case "perlu_login":
      return { percent: 100, noteKey: "The target account needs to log in again." };
    case "gagal":
      return { percent: 100, noteKey: "Generation stopped with an error." };
    case "berjalan": {
      if (input.hasImage) {
        return { percent: 75, noteKey: "Image arrived; waiting for the video file…" };
      }
      const elapsed = Math.max(
        0,
        (input.nowMs ?? Date.now()) - input.dispatchAtMs
      );
      const percent = Math.min(
        90,
        10 + Math.floor((elapsed / (10 * 60 * 1000)) * 80)
      );
      return {
        percent,
        noteKey: input.stageLabel?.trim()
          ? "Synced with the target Muse account."
          : "Generating on the target Muse account…",
      };
    }
  }
}
