// ArboTTS — suara preview Bahasa Indonesia native untuk Style Storytelling.
// Mesin Piper + model suara diunduh backend saat pertama dipakai, jadi
// installer tetap ringan dan model tidak tinggal di RAM aplikasi.
import { invoke } from "@tauri-apps/api/core";

export type ArboVoiceId = "nina" | "omar";

export interface ArboVoice {
  id: ArboVoiceId;
  name: string;
  /** Kunci t() keterangan suara. */
  descriptionKey: string;
  /** Arahan karakter suara untuk akun Muse (referensi, bukan trek final). */
  direction: string;
}

export const ARBO_VOICES: ArboVoice[] = [
  {
    id: "nina",
    name: "ArboTTS Nina",
    descriptionKey: "Indonesian female voice, clear and friendly for science narration.",
    direction:
      "karakter suara referensi ArboTTS Nina: perempuan Indonesia yang jernih, ramah, dan natural; pengucapan Bahasa Indonesia native, bukan aksen asing",
  },
  {
    id: "omar",
    name: "ArboTTS Omar",
    descriptionKey: "Indonesian male voice, calm and steady for documentary narration.",
    direction:
      "karakter suara referensi ArboTTS Omar: laki-laki Indonesia yang tenang, mantap, dan natural; pengucapan Bahasa Indonesia native, bukan aksen asing",
  },
];

export function arboVoiceById(id: string): ArboVoice {
  return ARBO_VOICES.find((v) => v.id === id) ?? ARBO_VOICES[0];
}

export interface ArboTtsStatus {
  runtimeInstalled: boolean;
  ninaInstalled: boolean;
  omarInstalled: boolean;
  runtimeDownloadMb: number;
  voiceDownloadMb: number;
}

export interface ArboTtsPreviewResult {
  voice: ArboVoiceId;
  audioBase64: string;
  downloadedRuntime: boolean;
  downloadedVoice: boolean;
  elapsedMs: number;
}

export function fetchArboTtsStatus(): Promise<ArboTtsStatus> {
  return invoke<ArboTtsStatus>("arbo_tts_status");
}

export function previewArboTts(
  voice: ArboVoiceId,
  text: string,
  rate: number
): Promise<ArboTtsPreviewResult> {
  return invoke<ArboTtsPreviewResult>("arbo_tts_preview", {
    request: { voice, text, rate },
  });
}

export function arboVoiceInstalled(
  status: ArboTtsStatus | null,
  voice: ArboVoiceId
): boolean {
  if (!status) return false;
  return voice === "nina" ? status.ninaInstalled : status.omarInstalled;
}
