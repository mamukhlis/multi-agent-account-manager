/**
 * Tema global Studio Kita — SATU sumber kebenaran untuk seluruh aplikasi.
 *
 * Sebelumnya ada dua sistem yang bisa bertentangan:
 *  - shell upstream: mode terang/gelap/sistem (maam_theme_mode) + aksen
 *    penampilan (maam_appearance_v1.accent) yang hanya menggerakkan --primary;
 *  - panel Studio: mode terang/gelap + aksen sendiri (studio_kita_prefs_v1)
 *    yang hanya berlaku di panel Studio.
 * Akibatnya mengganti tema di satu tempat tidak mengubah tempat lain.
 *
 * Modul ini menyatukannya: mode + aksen disimpan sekali, diterapkan ke
 * documentElement (data-theme + variabel --primary/--sk-accent*), dan setiap
 * perubahan disiarkan lewat event "studio-kita-theme" agar shell, panel
 * Studio Utama, dan Studio Affiliate selalu sinkron. Kontrol yang tersisa
 * (segmen tema di topbar, Pengaturan → Tampilan, kontrol tema di hero
 * Studio) semuanya membaca/menulis lewat modul ini.
 *
 * Migrasi pilihan lama (sekali, saat pertama dimuat):
 *  - mode: maam_theme_mode bila pernah dipilih; bila belum, mode Studio lama
 *    ("terang" → light); default gelap.
 *  - aksen: aksen Studio lama bila bukan bawaan biru / ada warna custom;
 *    bila tidak, aksen penampilan lama; default biru.
 * Setelah migrasi, kunci lama studio_kita_prefs_v1 tidak lagi dipakai untuk
 * tema (field-nya dibiarkan di file prefs agar tidak merusak data lain).
 */

export type ThemeModeSetting = "light" | "dark" | "system";
export type EffectiveTheme = "light" | "dark";

export interface AccentPreset {
  id: string;
  nameKey: string;
  accent: string;
  accent2: string;
}

/** Enam preset aksen (bahasa warna referensi dashboard Andro). */
export const ACCENT_PRESETS: AccentPreset[] = [
  { id: "biru", nameKey: "Blue", accent: "#1d7fe0", accent2: "#0b4f9e" },
  { id: "oranye", nameKey: "Orange", accent: "#f97316", accent2: "#c2410c" },
  { id: "teal", nameKey: "Teal", accent: "#0d9488", accent2: "#0f766e" },
  { id: "ungu", nameKey: "Purple", accent: "#7c3aed", accent2: "#5b21b6" },
  { id: "hijau", nameKey: "Green", accent: "#16a34a", accent2: "#166534" },
  { id: "merah-muda", nameKey: "Pink", accent: "#e11d63", accent2: "#9d174d" },
];

export const THEME_CHANGE_EVENT = "studio-kita-theme";

const MODE_STORAGE_KEY = "maam_theme_mode";
const APPEARANCE_STORAGE_KEY = "maam_appearance_v1";
const STUDIO_PREFS_KEY = "studio_kita_prefs_v1";

const HEX_RE = /^#[0-9a-f]{6}$/i;

function readJson(key: string): Record<string, unknown> | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function shadeHex(hex: string, factor: number): string {
  const [r, g, b] = hexToRgb(hex);
  const f = (v: number) =>
    Math.max(
      0,
      Math.min(255, Math.round(factor < 1 ? v * factor : v + (255 - v) * (factor - 1)))
    )
      .toString(16)
      .padStart(2, "0");
  return `#${f(r)}${f(g)}${f(b)}`;
}

function presetById(id: string): AccentPreset {
  return ACCENT_PRESETS.find((a) => a.id === id) ?? ACCENT_PRESETS[0];
}

function presetByAccent(hex: string): AccentPreset | null {
  return (
    ACCENT_PRESETS.find((a) => a.accent.toLowerCase() === hex.toLowerCase()) ??
    null
  );
}

interface ThemeState {
  mode: ThemeModeSetting;
  /** Id preset aktif, atau "" bila warna custom. */
  accentPresetId: string;
  /** Warna custom aktif ("" = memakai preset). */
  customAccent: string;
}

function loadInitialState(): ThemeState {
  // --- mode ---
  let mode: ThemeModeSetting = "dark";
  try {
    const raw = localStorage.getItem(MODE_STORAGE_KEY);
    if (raw === "light" || raw === "dark" || raw === "system") {
      mode = raw;
    } else {
      const studioPrefs = readJson(STUDIO_PREFS_KEY);
      if (studioPrefs?.themeMode === "terang") mode = "light";
    }
  } catch {
    // abaikan; default gelap
  }

  // --- aksen ---
  let accentPresetId = "biru";
  let customAccent = "";
  const studioPrefs = readJson(STUDIO_PREFS_KEY);
  const studioCustom =
    typeof studioPrefs?.themeCustomAccent === "string" &&
    HEX_RE.test(studioPrefs.themeCustomAccent)
      ? studioPrefs.themeCustomAccent
      : "";
  const studioPresetId =
    typeof studioPrefs?.themeAccentId === "string"
      ? studioPrefs.themeAccentId
      : "";
  if (studioCustom) {
    customAccent = studioCustom;
    accentPresetId = "";
  } else if (studioPresetId && studioPresetId !== "biru") {
    accentPresetId = presetById(studioPresetId).id;
  } else {
    const appearance = readJson(APPEARANCE_STORAGE_KEY);
    const savedAccent =
      typeof appearance?.accent === "string" && HEX_RE.test(appearance.accent)
        ? appearance.accent
        : "";
    if (savedAccent) {
      const preset = presetByAccent(savedAccent);
      if (preset) {
        accentPresetId = preset.id;
      } else {
        customAccent = savedAccent;
        accentPresetId = "";
      }
    }
  }
  return { mode, accentPresetId, customAccent };
}

const state: ThemeState = loadInitialState();

const systemDarkQuery =
  typeof window !== "undefined"
    ? window.matchMedia("(prefers-color-scheme: dark)")
    : null;

export function getThemeModeSetting(): ThemeModeSetting {
  return state.mode;
}

export function effectiveTheme(): EffectiveTheme {
  if (state.mode === "system") {
    return systemDarkQuery?.matches ? "dark" : "light";
  }
  return state.mode;
}

/** Aksen efektif + turunannya (gradasi, lembut, teks di atas aksen). */
export function accentColors(): {
  accent: string;
  accent2: string;
  soft: string;
  onAccent: string;
  presetId: string;
  customAccent: string;
} {
  const preset = presetById(state.accentPresetId || "biru");
  const accent = state.customAccent || preset.accent;
  const accent2 = state.customAccent
    ? shadeHex(accent, 0.68)
    : preset.accent2;
  const [r, g, b] = hexToRgb(accent);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return {
    accent,
    accent2,
    soft: `rgba(${r}, ${g}, ${b}, ${effectiveTheme() === "light" ? 0.12 : 0.22})`,
    onAccent: luminance > 0.72 ? "#17202b" : "#ffffff",
    presetId: state.accentPresetId,
    customAccent: state.customAccent,
  };
}

function persistMode(): void {
  try {
    localStorage.setItem(MODE_STORAGE_KEY, state.mode);
  } catch {
    // abaikan
  }
}

function persistAccent(): void {
  // Aksen disimpan di kunci penampilan lama agar pengaturan lain di kunci
  // yang sama (kepadatan, gerak, performa) tidak ikut terhapus.
  try {
    const appearance = readJson(APPEARANCE_STORAGE_KEY) ?? {};
    appearance.accent = accentColors().accent;
    localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(appearance));
  } catch {
    // abaikan
  }
}

/** Terapkan mode + aksen ke documentElement (berlaku seketika, tanpa reload). */
export function applyThemeToDocument(): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const effective = effectiveTheme();
  const c = accentColors();
  root.dataset.theme = effective;
  root.dataset.accentPreset = c.presetId || "custom";
  root.style.setProperty("--primary", c.accent);
  root.style.setProperty("--primary-hover", c.accent2);
  root.style.setProperty("--primary-soft", c.soft);
  root.style.setProperty("--accent", c.accent);
  root.style.setProperty("--sk-accent", c.accent);
  root.style.setProperty("--sk-accent-2", c.accent2);
  root.style.setProperty("--sk-accent-soft", c.soft);
  root.style.setProperty("--sk-on-accent", c.onAccent);
}

function broadcast(silent = false): void {
  applyThemeToDocument();
  // silent: untuk input warna custom yang sedang digeser — variabel CSS
  // langsung berubah tanpa render ulang yang akan menutup pemilih warna.
  if (!silent && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(THEME_CHANGE_EVENT));
  }
}

export interface SetThemeOptions {
  silent?: boolean;
}

export function setThemeModeSetting(mode: ThemeModeSetting): void {
  if (state.mode === mode) {
    applyThemeToDocument();
    return;
  }
  state.mode = mode;
  persistMode();
  broadcast();
}

export function setAccentPreset(id: string, opts?: SetThemeOptions): void {
  state.accentPresetId = presetById(id).id;
  state.customAccent = "";
  persistAccent();
  broadcast(opts?.silent);
}

export function setCustomAccent(hex: string, opts?: SetThemeOptions): void {
  if (!HEX_RE.test(hex)) return;
  const preset = presetByAccent(hex);
  if (preset) {
    state.accentPresetId = preset.id;
    state.customAccent = "";
  } else {
    state.accentPresetId = "";
    state.customAccent = hex;
  }
  persistAccent();
  broadcast(opts?.silent);
}

// Mode "sistem": ikuti perubahan tema Windows saat itu juga.
systemDarkQuery?.addEventListener("change", () => {
  if (state.mode === "system") broadcast();
});

// Terapkan segera saat modul dimuat, sebelum render pertama.
applyThemeToDocument();
