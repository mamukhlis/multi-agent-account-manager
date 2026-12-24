// Kesiapan generate video per akun Muse.
//
// Aplikasi tidak bisa membaca jatah generate video resmi Muse (persen di
// dropdown adalah kuota chat/token, bukan jatah video mingguan). Status
// kesiapan di sini disimpulkan dari riwayat generate user sendiri di
// aplikasi ini: video yang berhasil tiba dan penolakan generate yang
// dinyatakan eksplisit oleh akun. "Belum ada video" saja BUKAN penolakan —
// main chat bisa masih memproses video di latar belakang. Labelnya sengaja
// tidak mengklaim kepastian ("Kemungkinan jatah video habis", bukan "habis").
import { t } from "./i18n";

export type VideoOutcome = "video" | "ditolak" | "gagal";
export type ReadinessSource = "utama" | "affiliate" | "faedah";
export type ReadinessLevel = "siap" | "coba" | "ragu" | "habis";

export interface ReadinessEvent {
  atMs: number;
  outcome: VideoOutcome;
  source: ReadinessSource;
}

export interface Readiness {
  level: ReadinessLevel;
  label: string;
  /** Label ringkas untuk dropdown, mis. "Siap" / "Terakhir ditolak". */
  shortLabel: string;
  detail: string;
  videosThisWeek: number;
  lastVideoAtMs: number | null;
  lastRefusalAtMs: number | null;
  refusalsSinceLastVideo: number;
}

interface ReadinessStore {
  seeded: boolean;
  accounts: Record<string, ReadinessEvent[]>;
  /** Kunci peristiwa job yang sudah dicatat, agar tidak dobel. */
  recordedKeys: string[];
}

// v2: catatan v1 bisa berisi "ditolak" palsu dari job yang sebenarnya
// masih diproses (belum_video dulu otomatis dianggap ditolak). Kunci baru
// membuat kesiapan dihitung ulang dari riwayat job dengan aturan yang benar.
const STORAGE_KEY = "studio_kita_video_readiness_v2";
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_EVENTS_PER_ACCOUNT = 200;
const MAX_AGE_MS = 60 * 24 * 60 * 60 * 1000;
const MAX_RECORDED_KEYS = 600;

let store: ReadinessStore | null = null;

function loadStore(): ReadinessStore {
  if (store) return store;
  const fallback: ReadinessStore = { seeded: false, accounts: {}, recordedKeys: [] };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      store = fallback;
      return store;
    }
    const parsed = JSON.parse(raw) as Partial<ReadinessStore>;
    store = {
      seeded: parsed.seeded === true,
      accounts:
        parsed.accounts && typeof parsed.accounts === "object" ? parsed.accounts : {},
      recordedKeys: Array.isArray(parsed.recordedKeys)
        ? parsed.recordedKeys.filter((k): k is string => typeof k === "string")
        : [],
    };
  } catch {
    store = fallback;
  }
  return store;
}

function saveStore(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(loadStore()));
  } catch {
    // Catatan kesiapan gagal disimpan — abaikan, bukan data kritis.
  }
}

function prune(events: ReadinessEvent[], nowMs: number): ReadinessEvent[] {
  return events
    .filter(
      (e) =>
        e &&
        typeof e.atMs === "number" &&
        nowMs - e.atMs <= MAX_AGE_MS &&
        (e.outcome === "video" || e.outcome === "ditolak" || e.outcome === "gagal")
    )
    .sort((a, b) => a.atMs - b.atMs)
    .slice(-MAX_EVENTS_PER_ACCOUNT);
}

/**
 * Catat satu hasil generate. `dedupeKey` (per job per hasil) membuat
 * render/polling berulang tidak mencatat peristiwa yang sama dua kali.
 * Mengembalikan true bila peristiwa benar-benar baru dicatat.
 */
export function recordVideoOutcome(
  accountUuid: string,
  outcome: VideoOutcome,
  source: ReadinessSource,
  atMs: number = Date.now(),
  dedupeKey?: string
): boolean {
  if (!accountUuid) return false;
  const s = loadStore();
  if (dedupeKey) {
    if (s.recordedKeys.includes(dedupeKey)) return false;
    s.recordedKeys.push(dedupeKey);
    if (s.recordedKeys.length > MAX_RECORDED_KEYS) {
      s.recordedKeys = s.recordedKeys.slice(-MAX_RECORDED_KEYS);
    }
  }
  const events = prune(s.accounts[accountUuid] ?? [], atMs);
  events.push({ atMs, outcome, source });
  s.accounts[accountUuid] = prune(events, atMs);
  saveStore();
  return true;
}

export function readinessFor(accountUuid: string, nowMs: number = Date.now()): Readiness {
  const events = prune(loadStore().accounts[accountUuid] ?? [], nowMs);
  const weekStart = nowMs - WEEK_MS;
  const videosThisWeek = events.filter(
    (e) => e.outcome === "video" && e.atMs >= weekStart
  ).length;
  const lastVideo = [...events].reverse().find((e) => e.outcome === "video");
  const lastRefusal = [...events].reverse().find((e) => e.outcome === "ditolak");
  const refusalsSinceLastVideo = events.filter(
    (e) => e.outcome === "ditolak" && (!lastVideo || e.atMs > lastVideo.atMs)
  ).length;
  const refusalsThisWeek = events.filter(
    (e) => e.outcome === "ditolak" && e.atMs >= weekStart
  ).length;

  let level: ReadinessLevel;
  if (refusalsSinceLastVideo >= 3 && refusalsThisWeek >= 3) {
    level = "habis";
  } else if (refusalsSinceLastVideo >= 1 && lastRefusal && lastRefusal.atMs >= weekStart) {
    level = "ragu";
  } else if (lastVideo && lastVideo.atMs >= weekStart) {
    level = "siap";
  } else {
    level = "coba";
  }

  const label =
    level === "siap"
      ? t("Ready to generate")
      : level === "ragu"
        ? t("Last attempt was refused — try another account first")
        : level === "habis"
          ? t("Video allowance likely used up")
          : t("Not proven this week yet");
  const refusalWhen = lastRefusal ? formatRefusalWhen(lastRefusal.atMs, nowMs) : "";
  const shortLabel =
    level === "siap"
      ? t("Ready")
      : level === "ragu"
        ? t("Last refused {0}", refusalWhen)
        : level === "habis"
          ? t("Likely used up (refused {0})", refusalWhen)
          : t("Not proven yet");
  const detail =
    videosThisWeek > 0
      ? t("{0} videos this week", videosThisWeek)
      : t("No videos this week yet");

  return {
    level,
    label,
    shortLabel,
    detail,
    videosThisWeek,
    lastVideoAtMs: lastVideo?.atMs ?? null,
    lastRefusalAtMs: lastRefusal?.atMs ?? null,
    refusalsSinceLastVideo,
  };
}

const MONTHS_ID = [
  "Jan", "Feb", "Mar", "Apr", "Mei", "Jun",
  "Jul", "Agu", "Sep", "Okt", "Nov", "Des",
];

/**
 * Waktu penolakan terakhir, ringkas Bahasa Indonesia:
 * hari ini/kemarin sertakan jam ("hari ini 20.15"), selain itu tanggal
 * ("23 Des", plus tahun bila beda tahun).
 */
export function formatRefusalWhen(atMs: number, nowMs: number): string {
  const at = new Date(atMs);
  const now = new Date(nowMs);
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dayDiff = Math.round((startOfDay(now) - startOfDay(at)) / (24 * 60 * 60 * 1000));
  const time = `${String(at.getHours()).padStart(2, "0")}.${String(at.getMinutes()).padStart(2, "0")}`;
  if (dayDiff <= 0) return t("today {0}", time);
  if (dayDiff === 1) return t("yesterday {0}", time);
  const date = `${at.getDate()} ${MONTHS_ID[at.getMonth()]}`;
  return at.getFullYear() === now.getFullYear() ? date : `${date} ${at.getFullYear()}`;
}

const LEVEL_RANK: Record<ReadinessLevel, number> = {
  siap: 0,
  coba: 1,
  ragu: 2,
  habis: 3,
};

export interface RankableAccount {
  uuid: string;
  name: string;
  loggedIn: boolean;
  /** Kuota chat terpakai 0-100; null bila tidak diketahui. */
  chatUsedPercent: number | null;
}

export interface RankedAccount<T extends RankableAccount> {
  account: T;
  readiness: Readiness;
  recommended: boolean;
}

/**
 * Urutkan akun dari yang paling layak dicoba generate video:
 * siap > belum terbukti > ragu > kemungkinan habis; seri dipecah video
 * minggu ini lebih sedikit, kuota chat terpakai lebih rendah, lalu nama.
 * Akun belum login selalu paling bawah dan tidak pernah direkomendasikan.
 */
export function rankAccounts<T extends RankableAccount>(
  accounts: T[],
  nowMs: number = Date.now()
): RankedAccount<T>[] {
  const ranked = accounts.map((account) => ({
    account,
    readiness: readinessFor(account.uuid, nowMs),
    recommended: false,
  }));
  ranked.sort((a, b) => {
    if (a.account.loggedIn !== b.account.loggedIn) return a.account.loggedIn ? -1 : 1;
    const byLevel = LEVEL_RANK[a.readiness.level] - LEVEL_RANK[b.readiness.level];
    if (byLevel !== 0) return byLevel;
    const byVideos = a.readiness.videosThisWeek - b.readiness.videosThisWeek;
    if (byVideos !== 0) return byVideos;
    const usedA = a.account.chatUsedPercent ?? 50;
    const usedB = b.account.chatUsedPercent ?? 50;
    if (usedA !== usedB) return usedA - usedB;
    return a.account.name.localeCompare(b.account.name);
  });
  const top = ranked.find((r) => r.account.loggedIn);
  if (top) top.recommended = true;
  return ranked;
}

/**
 * Pola penolakan generate video yang eksplisit (Inggris + Indonesia).
 * Sengaja sempit: kata tunggal seperti "region"/"kuota"/"tidak tersedia"
 * bisa muncul di isi konten atau balasan yang masih memproses, dan itu
 * pernah membuat akun yang sedang generate dicap "Terakhir ditolak".
 */
const REFUSAL_PATTERNS: RegExp[] = [
  /not available in your (region|country)/,
  /unavailable in your (region|country)/,
  /video generation (is )?(not available|unavailable)/,
  /(can't|cannot|can not|unable to) generate (a |the )?video/,
  /(weekly|generation|video) limit (reached|exceeded)/,
  /\blimit reached\b/,
  /quota[^.\n]{0,40}(reached|exceeded|used up|depleted)/,
  /allowance[^.\n]{0,40}(used up|exceeded|reached)/,
  /\brate limit(ed)?\b/,
  /too many requests/,
  /tidak (bisa|dapat|mampu) (membuat|menghasilkan|generate) video/,
  /video tidak tersedia di (wilayah|negara)/,
  /generate video tidak tersedia/,
  /(kuota|jatah)[^.\n]{0,40}(habis|tercapai|terlampaui)/,
  /(batas mingguan|batas generate)[^.\n]{0,40}(tercapai|terlampaui|habis)/,
  /tidak didukung di (wilayah|negara)/,
];

export function looksLikeVideoRefusal(text: string): boolean {
  const lower = (text ?? "").toLowerCase().replace(/[’‘]/g, "'");
  if (!lower.trim()) return false;
  return REFUSAL_PATTERNS.some((pattern) => pattern.test(lower));
}

/** Masa tunggu sinkron sesudah perintah generate/lanjutan dikirim. */
const SETTLING_AFTER_DISPATCH_MS = 10 * 60 * 1000;
/** Masa tunggu tambahan sesudah pesan asisten terakhir dalam giliran. */
const SETTLING_AFTER_LATEST_MESSAGE_MS = 3 * 60 * 1000;

export interface SettlingInput {
  /** Waktu perintah generate/lanjutan terakhir dikirim. */
  dispatchAtMs: number;
  /** Waktu pesan asisten terakhir yang terlihat dalam giliran ini. */
  latestAssistantAtMs?: number | null;
  replyText?: string;
  error?: string | null;
  nowMs?: number;
}

/**
 * True bila job yang pesannya sudah "done" tapi videonya belum tiba masih
 * harus ditampilkan sebagai berjalan. Satu pesan asisten bisa selesai
 * (mis. "sedang saya proses") sementara generate video lanjut di latar
 * belakang main chat dan file-nya tiba sebagai pesan susulan — memutuskan
 * "belum video/ditolak" pada titik itu terlalu cepat. Penolakan eksplisit
 * tidak perlu menunggu.
 */
export function isVideoStillSettling(input: SettlingInput): boolean {
  if (looksLikeVideoRefusal(`${input.replyText ?? ""}\n${input.error ?? ""}`)) {
    return false;
  }
  const nowMs = input.nowMs ?? Date.now();
  const settleUntilMs = Math.max(
    input.dispatchAtMs + SETTLING_AFTER_DISPATCH_MS,
    (input.latestAssistantAtMs ?? 0) + SETTLING_AFTER_LATEST_MESSAGE_MS
  );
  return nowMs < settleUntilMs;
}

export interface SeedJob {
  id: string;
  accountUuid: string;
  status: string;
  createdAtMs: number;
  continueCount?: number;
  hasVideo: boolean;
  replyText?: string;
  error?: string | null;
}

/** Hasil bermakna dari satu job, atau null bila belum final. */
export function outcomeForJob(job: SeedJob): VideoOutcome | null {
  if (job.status === "selesai" && job.hasVideo) return "video";
  // Belum ada video bukan berarti ditolak: video bisa masih diproses di
  // main chat atau akun berhenti di gambar diam. Hanya penolakan yang
  // dinyatakan eksplisit yang menurunkan kesiapan akun.
  if (job.status === "belum_video") {
    return looksLikeVideoRefusal(`${job.replyText ?? ""}\n${job.error ?? ""}`)
      ? "ditolak"
      : null;
  }
  if (job.status === "gagal") {
    return looksLikeVideoRefusal(`${job.replyText ?? ""}\n${job.error ?? ""}`)
      ? "ditolak"
      : "gagal";
  }
  return null;
}

function jobDedupeKey(source: ReadinessSource, job: SeedJob, outcome: VideoOutcome): string {
  return `${source}:${job.id}:${job.continueCount ?? 0}:${outcome}`;
}

/**
 * Amati satu job; catat hasilnya sekali per job per hasil. Aman dipanggil
 * berulang dari sinkronisasi/render.
 */
export function observeJobOutcome(
  job: SeedJob,
  source: ReadinessSource,
  atMs: number = Date.now()
): boolean {
  const outcome = outcomeForJob(job);
  if (!outcome) return false;
  return recordVideoOutcome(
    job.accountUuid,
    outcome,
    source,
    atMs,
    jobDedupeKey(source, job, outcome)
  );
}

/**
 * Seed sekali dari riwayat job tersimpan kedua studio agar user langsung
 * dapat manfaat. Peristiwa seed memakai waktu job dibuat dan kunci dedupe
 * yang sama dengan observeJobOutcome, jadi tidak dobel saat job yang sama
 * diamati lagi sesudahnya.
 */
export function seedReadinessFromJobs(
  utamaJobs: SeedJob[],
  affiliateJobs: SeedJob[],
  faedahJobs: SeedJob[] = []
): void {
  const s = loadStore();
  if (s.seeded) return;
  s.seeded = true;
  saveStore();
  const seed = (jobs: SeedJob[], source: ReadinessSource) => {
    for (const job of jobs) {
      const outcome = outcomeForJob(job);
      if (!outcome || outcome === "gagal") continue;
      recordVideoOutcome(
        job.accountUuid,
        outcome,
        source,
        job.createdAtMs,
        jobDedupeKey(source, job, outcome)
      );
    }
  };
  seed(utamaJobs, "utama");
  seed(affiliateJobs, "affiliate");
  seed(faedahJobs, "faedah");
}
