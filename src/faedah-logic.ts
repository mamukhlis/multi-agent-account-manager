// Logika murni Studio Faedah: kontrak JSON akun Muse, timestamp, cue
// subtitle, pemangkasan jeda, dan pembangkit ASS. Tanpa DOM/Tauri agar
// dapat diuji dengan harness sementara di luar aplikasi.

export interface FaedahCandidate {
  title: string;
  quote: string;
  translation?: string;
  meaning: string;
  startSec: number;
  endSec: number;
  estimatedDurationSec?: number;
  reason: string;
  confidence: "tinggi" | "sedang" | "rendah";
  checkNote: string;
  speaker: string;
  lectureTitle: string;
  channel: string;
  verification: "verified" | "partial" | "manual";
  verificationNote: string;
}

export interface FaedahIdea {
  group: "sesuai" | "kreatif" | "outstanding";
  title: string;
  scene: string;
  hook: string;
  flow: string;
  pointRelation: string;
  risk: string;
}

export interface FaedahScene {
  startSec: number;
  endSec: number;
  quotePart: string;
  visual: string;
  camera: string;
  lighting: string;
  texture: string;
  environment: string;
  screenText: string;
  transition: string;
}

export interface SubtitleCue {
  text: string;
  startSec: number;
  endSec: number;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value.trim() : fallback;
}

function num(value: unknown, fallback = NaN): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = parseTimestamp(value);
    if (parsed !== null) return parsed;
    const n = Number(value.replace(",", "."));
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

/** "12:34", "1:02:03", "754", "754.5" → detik. Null bila tidak valid. */
export function parseTimestamp(value: string): number | null {
  const text = value.trim();
  if (!text) return null;
  if (/^\d+(?:[.,]\d+)?$/.test(text)) return Number(text.replace(",", "."));
  const parts = text.split(":");
  if (parts.length < 2 || parts.length > 3) return null;
  let total = 0;
  for (const [index, part] of parts.entries()) {
    if (!/^\d+(?:[.,]\d+)?$/.test(part)) return null;
    const n = Number(part.replace(",", "."));
    if (index > 0 && n >= 60) return null;
    total = total * 60 + n;
  }
  return total;
}

export function formatTimestamp(sec: number): string {
  const safe = Math.max(0, Math.round(sec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/**
 * Ambil objek JSON pertama yang seimbang dari balasan akun. Balasan boleh
 * dibungkus ```json atau didahului kalimat pendek; prosa tanpa JSON
 * mengembalikan null agar pemanggil menjalankan retry perbaikan/manual.
 */
export function extractJsonObject(text: string): Record<string, unknown> | null {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates = [fenced?.[1] ?? "", text];
  for (const candidate of candidates) {
    const start = candidate.indexOf("{");
    if (start < 0) continue;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < candidate.length; i++) {
      const ch = candidate[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) {
          try {
            return asRecord(JSON.parse(candidate.slice(start, i + 1)));
          } catch {
            break;
          }
        }
      }
    }
  }
  return null;
}

export function parseCandidates(text: string): FaedahCandidate[] | null {
  const root = extractJsonObject(text);
  const list = root?.candidates;
  if (!Array.isArray(list)) return null;
  const out: FaedahCandidate[] = [];
  for (const item of list) {
    const r = asRecord(item);
    if (!r) continue;
    const quote = str(r.quote);
    const startSec = num(r.startSec ?? r.start);
    const endSec = num(r.endSec ?? r.end);
    if (!quote || !Number.isFinite(startSec) || !Number.isFinite(endSec)) continue;
    if (startSec < 0 || endSec <= startSec) continue;
    const confidenceRaw = str(r.confidence).toLowerCase();
    out.push({
      title: str(r.title, "Faedah"),
      quote,
      translation: str(r.translation) || undefined,
      meaning: str(r.meaning),
      startSec,
      endSec,
      estimatedDurationSec: Number.isFinite(num(r.estimatedDurationSec))
        ? num(r.estimatedDurationSec)
        : undefined,
      reason: str(r.reason),
      confidence:
        confidenceRaw === "tinggi" || confidenceRaw === "high"
          ? "tinggi"
          : confidenceRaw === "rendah" || confidenceRaw === "low"
            ? "rendah"
            : "sedang",
      checkNote: str(r.checkNote),
      speaker: str(r.speaker),
      lectureTitle: str(r.lectureTitle),
      channel: str(r.channel),
      verification: "manual",
      verificationNote: "",
    });
  }
  return out.length ? out.slice(0, 5) : null;
}

const IDEA_GROUPS: FaedahIdea["group"][] = ["sesuai", "kreatif", "outstanding"];

export function parseIdeas(text: string): FaedahIdea[] | null {
  const root = extractJsonObject(text);
  if (!root) return null;
  const out: FaedahIdea[] = [];
  const pushList = (list: unknown, group: FaedahIdea["group"]) => {
    if (!Array.isArray(list)) return;
    for (const item of list.slice(0, 3)) {
      const r = asRecord(item);
      if (!r) continue;
      const title = str(r.title);
      const scene = str(r.scene);
      if (!title || !scene) continue;
      out.push({
        group,
        title,
        scene,
        hook: str(r.hook),
        flow: str(r.flow),
        pointRelation: str(r.pointRelation),
        risk: str(r.risk),
      });
    }
  };
  // Bentuk utama: {sesuai:[...], kreatif:[...], outstanding:[...]}.
  for (const group of IDEA_GROUPS) pushList(root[group], group);
  // Bentuk cadangan: {ideas:[{group,...}]}.
  if (out.length === 0 && Array.isArray(root.ideas)) {
    for (const item of root.ideas) {
      const r = asRecord(item);
      const group = str(r?.group).toLowerCase() as FaedahIdea["group"];
      if (r && IDEA_GROUPS.includes(group)) pushList([r], group);
    }
  }
  const complete = IDEA_GROUPS.every(
    (g) => out.filter((idea) => idea.group === g).length >= 1
  );
  return complete ? out : null;
}

export function parseStoryboard(text: string): FaedahScene[] | null {
  const root = extractJsonObject(text);
  const list = root?.scenes;
  if (!Array.isArray(list)) return null;
  const out: FaedahScene[] = [];
  for (const item of list) {
    const r = asRecord(item);
    if (!r) continue;
    const visual = str(r.visual);
    if (!visual) continue;
    const startSec = num(r.startSec ?? r.start, out.length ? out[out.length - 1].endSec : 0);
    const endSec = num(r.endSec ?? r.end, startSec + 5);
    out.push({
      startSec: Math.max(0, startSec),
      endSec: Math.max(startSec + 0.5, endSec),
      quotePart: str(r.quotePart),
      visual,
      camera: str(r.camera),
      lighting: str(r.lighting),
      texture: str(r.texture),
      environment: str(r.environment),
      screenText: str(r.screenText),
      transition: str(r.transition),
    });
  }
  return out.length ? out.slice(0, 10) : null;
}

/**
 * Bagi kutipan menjadi cue subtitle per frasa (maks ±42 karakter, dua
 * baris ditangani perender) dan alokasikan waktu proporsional panjang
 * teks di dalam durasi segmen. Teks cue digabung kembali persis kutipan
 * (selain spasi antarfrasa).
 */
export function buildSubtitleCues(
  quote: string,
  durationSec: number,
  maxChars = 42
): SubtitleCue[] {
  const clean = quote.replace(/\s+/g, " ").trim();
  if (!clean || durationSec <= 0) return [];
  const phrases: string[] = [];
  for (const sentence of clean.split(/(?<=[.!?…])\s+/)) {
    let current = "";
    for (const word of sentence.split(" ")) {
      if (current && (current + " " + word).length > maxChars) {
        phrases.push(current);
        current = word;
      } else {
        current = current ? `${current} ${word}` : word;
      }
      // Frasa yang berakhir koma/titik koma dan sudah cukup panjang
      // menjadi batas napas subtitle.
      if (/[,;:]$/.test(current) && current.length >= 24) {
        phrases.push(current);
        current = "";
      }
    }
    if (current) phrases.push(current);
  }
  const totalChars = phrases.reduce((sum, p) => sum + p.length, 0) || 1;
  let cursor = 0;
  return phrases.map((text, index) => {
    const span =
      index === phrases.length - 1
        ? durationSec - cursor
        : (text.length / totalChars) * durationSec;
    const cue = { text, startSec: cursor, endSec: cursor + span };
    cursor += span;
    return cue;
  });
}

export interface SilenceSpan {
  startSec: number;
  endSec: number;
}

/**
 * Peta waktu sesudah pemangkasan jeda: hening >0,9 detik menyisakan
 * 0,35 detik. Mengembalikan fungsi remap waktu lama → waktu baru dan
 * durasi baru. Kata tidak pernah dipotong: hanya rentang hening yang
 * dipersingkat.
 */
export function silenceRemap(
  silences: SilenceSpan[],
  durationSec: number,
  thresholdSec = 0.9,
  keepSec = 0.35
): { remap: (sec: number) => number; newDurationSec: number; removedSec: number } {
  const cuts = silences
    .filter((s) => s.endSec - s.startSec > thresholdSec)
    .map((s) => ({
      from: s.startSec + keepSec,
      to: Math.min(s.endSec, durationSec),
    }))
    .filter((c) => c.to > c.from)
    .sort((a, b) => a.from - b.from);
  const removedSec = cuts.reduce((sum, c) => sum + (c.to - c.from), 0);
  const remap = (sec: number): number => {
    let removed = 0;
    for (const cut of cuts) {
      if (sec <= cut.from) break;
      removed += Math.min(sec, cut.to) - cut.from;
    }
    return Math.max(0, sec - removed);
  };
  return { remap, newDurationSec: Math.max(0, durationSec - removedSec), removedSec };
}

export function remapCues(cues: SubtitleCue[], remap: (sec: number) => number): SubtitleCue[] {
  return cues.map((cue) => ({
    text: cue.text,
    startSec: remap(cue.startSec),
    endSec: Math.max(remap(cue.startSec) + 0.2, remap(cue.endSec)),
  }));
}

function assTime(sec: number): string {
  const safe = Math.max(0, sec);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  return `${h}:${String(m).padStart(2, "0")}:${s.toFixed(2).padStart(5, "0")}`;
}

export function escapeAssText(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/\{/g, "\\{")
    .replace(/\}/g, "\\}")
    .replace(/\r?\n/g, "\\N");
}

function assColor(hex: string, fallback: string): string {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const value = match ? match[1] : fallback.replace("#", "");
  const r = value.slice(0, 2);
  const g = value.slice(2, 4);
  const b = value.slice(4, 6);
  return `&H00${b}${g}${r}`.toUpperCase();
}

export interface AssOptions {
  width: number;
  height: number;
  title: string;
  sourceCredit: string;
  translation?: string;
  durationSec: number;
  fontFamily: string;
  supportFontFamily: string;
  accentColor: string;
  textColor: string;
}

/** ASS subtitle persis + title + kredit sumber (dipakai uji & perender). */
export function buildAss(cues: SubtitleCue[], opts: AssOptions): string {
  const titleSize = Math.round(opts.height * 0.045);
  const subSize = Math.round(opts.height * 0.032);
  const creditSize = Math.round(opts.height * 0.02);
  const lines = [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${opts.width}`,
    `PlayResY: ${opts.height}`,
    "WrapStyle: 0",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Title,${opts.fontFamily},${titleSize},${assColor(opts.textColor, "#FFFFFF")},${assColor(opts.accentColor, "#38BDF8")},&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,3,1,8,48,48,64,1`,
    `Style: Subtitle,${opts.supportFontFamily},${subSize},${assColor(opts.textColor, "#FFFFFF")},${assColor(opts.accentColor, "#38BDF8")},&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,3,1,2,56,56,120,1`,
    `Style: Credit,${opts.supportFontFamily},${creditSize},${assColor(opts.textColor, "#FFFFFF")},${assColor(opts.accentColor, "#38BDF8")},&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,2,0,8,48,48,28,1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];
  if (opts.title.trim()) {
    lines.push(
      `Dialogue: 2,${assTime(0)},${assTime(Math.min(4, opts.durationSec))},Title,,0,0,0,,${escapeAssText(opts.title.trim())}`
    );
  }
  if (opts.sourceCredit.trim()) {
    lines.push(
      `Dialogue: 1,${assTime(0)},${assTime(opts.durationSec)},Credit,,0,0,0,,${escapeAssText(opts.sourceCredit.trim())}`
    );
  }
  for (const cue of cues) {
    const text = opts.translation?.trim()
      ? `${escapeAssText(cue.text)}\\N{\\fs${Math.round(subSize * 0.72)}}${escapeAssText(opts.translation.trim())}`
      : escapeAssText(cue.text);
    lines.push(
      `Dialogue: 3,${assTime(cue.startSec)},${assTime(cue.endSec)},Subtitle,,0,0,0,,${text}`
    );
  }
  return lines.join("\n") + "\n";
}

export const FAEDAH_TRANSITIONS = [
  { id: "none", labelKey: "No transition" },
  { id: "fade", labelKey: "Fade" },
  { id: "blur", labelKey: "Blur reveal" },
  { id: "zoom", labelKey: "Zoom" },
  { id: "reveal", labelKey: "Reveal" },
  { id: "freeze", labelKey: "Freeze frame" },
  { id: "slide", labelKey: "Slide" },
  { id: "dip-black", labelKey: "Dip to black" },
  { id: "dip-white", labelKey: "Dip to white" },
  { id: "light-sweep", labelKey: "Light sweep" },
  { id: "scale-pop", labelKey: "Scale pop" },
] as const;

export type FaedahTransitionId = (typeof FAEDAH_TRANSITIONS)[number]["id"];

export function isYouTubeUrl(value: string): boolean {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return false;
    const host = url.hostname.toLowerCase();
    return (
      host === "youtu.be" ||
      host === "youtube.com" ||
      host.endsWith(".youtube.com") ||
      host === "youtube-nocookie.com" ||
      host.endsWith(".youtube-nocookie.com")
    );
  } catch {
    return false;
  }
}
