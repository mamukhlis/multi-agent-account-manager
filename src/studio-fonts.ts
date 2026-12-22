// Studio Kita — katalog Style Font (tipografi subtitle/title/lower-third/upper).
//
// Analisis gambar referensi Andro (2026-12-22): lower-third broadcast di atas
// latar navy gelap — nama besar uppercase bold sans-serif, jabatan kecil di
// bawahnya, aksen biru berupa kotak outline, blok highlight di belakang
// sebagian kata, garis aksen tipis, pill outline miring, dan varian italic
// condensed. Preset di bawah meniru karakter itu dan memperluasnya untuk
// gaya animasi lain di katalog.
//
// Nama font adalah Google Fonts bebas lisensi. Preview UI memuat font aslinya
// lewat Google Fonts bila online dan jatuh ke font stack sistem bila offline;
// tidak ada file font biner di repo. Nama font + karakter + warna dikirim
// dalam perintah generate agar akun Muse memakainya atau mendekatinya.

export type FontRole = "subtitle" | "title" | "lower" | "upper";

export interface FontPreset {
  id: string;
  /** Nama preset deskriptif (Bahasa Indonesia), ditampilkan apa adanya. */
  name: string;
  /** Font utama (Google Fonts) untuk title/lower-third. */
  font: string;
  /** Font pendukung untuk subtitle/keterangan. */
  supportFont: string;
  /** Kelas varian preview di studio.css. */
  variant: string;
  /** Karakter tipografi, dikirim dalam perintah generate. */
  character: string;
  roles: FontRole[];
}

export interface FontPalette {
  id: string;
  name: string;
  /** Warna aksen (blok/garis/outline). */
  accent: string;
  /** Warna teks utama di atas latar gelap. */
  text: string;
  /** Warna teks kecil/keterangan. */
  sub: string;
  /** Latar preview (meniru navy referensi). */
  bg: string;
  /** Warna teks di atas blok aksen (highlight). */
  onAccent: string;
}

export const FONT_PRESETS: FontPreset[] = [
  {
    id: "broadcast-biru",
    name: "Broadcast Biru",
    font: "Archivo",
    supportFont: "Inter",
    variant: "broadcast",
    character:
      "sans-serif tebal uppercase dengan blok aksen di sisi kiri nama, jabatan/keterangan kecil huruf kapital renggang di bawahnya, gaya lower-third berita/edukasi",
    roles: ["subtitle", "title", "lower", "upper"],
  },
  {
    id: "kotak-outline",
    name: "Kotak Outline",
    font: "Montserrat",
    supportFont: "Inter",
    variant: "outline-box",
    character:
      "nama uppercase extra-bold di dalam kotak outline warna aksen, keterangan kecil di bawah kotak, bersih dan resmi",
    roles: ["title", "lower", "upper"],
  },
  {
    id: "highlight-blok",
    name: "Highlight Blok",
    font: "Archivo",
    supportFont: "Inter",
    variant: "highlight",
    character:
      "kata kunci diberi blok highlight warna aksen di belakang teks (teks gelap di atas blok), sisanya putih uppercase tebal, kontras tinggi dan mudah dibaca sekilas",
    roles: ["subtitle", "title", "lower"],
  },
  {
    id: "pill-miring",
    name: "Pill Miring",
    font: "Poppins",
    supportFont: "Inter",
    variant: "pill",
    character:
      "nama uppercase bold italic di dalam pill outline miring ringan, keterangan kecil italic di bawahnya, playful dan modern",
    roles: ["title", "lower", "upper"],
  },
  {
    id: "condensed-italic",
    name: "Condensed Italic",
    font: "Barlow Condensed",
    supportFont: "Barlow",
    variant: "condensed",
    character:
      "huruf condensed sempit uppercase italic sangat tebal, rapat dan sporty, keterangan kecil huruf kapital di samping/bawahnya",
    roles: ["subtitle", "title", "lower"],
  },
  {
    id: "anime-bold",
    name: "Anime Bold",
    font: "Anton",
    supportFont: "Barlow Condensed",
    variant: "anime",
    character:
      "huruf display sangat tebal uppercase sedikit miring dengan outline gelap tebal dan bayangan offset warna aksen, energi anime/battle, subtitle putih tebal ber-outline hitam",
    roles: ["subtitle", "title", "lower"],
  },
  {
    id: "komik-pop",
    name: "Komik Pop",
    font: "Bangers",
    supportFont: "Barlow Condensed",
    variant: "comic",
    character:
      "huruf komik display uppercase miring ringan dengan outline gelap dan bayangan keras warna aksen, ekspresif seperti balon kata komik",
    roles: ["title", "lower"],
  },
  {
    id: "retro-kartun",
    name: "Retro Kartun",
    font: "Fredoka",
    supportFont: "Nunito",
    variant: "retro",
    character:
      "huruf bulat ramah semibold dengan bayangan offset lembut, terasa seperti kartun klasik/stop-motion, keterangan kecil bulat di bawahnya",
    roles: ["subtitle", "title", "lower", "upper"],
  },
  {
    id: "serif-elegan",
    name: "Serif Elegan",
    font: "Playfair Display",
    supportFont: "Inter",
    variant: "serif",
    character:
      "serif elegan kontras tinggi untuk title/nama, keterangan kecil huruf kapital renggang (letter-spacing lebar), garis aksen tipis, kesan sinematik/dokumenter premium",
    roles: ["title", "lower", "upper"],
  },
  {
    id: "minimal-bersih",
    name: "Minimal Bersih",
    font: "Inter",
    supportFont: "Inter",
    variant: "minimal",
    character:
      "sans-serif bersih semibold tanpa dekorasi, satu garis aksen kecil, subtitle putih dengan bayangan halus, fokus penuh pada isi",
    roles: ["subtitle", "title", "lower", "upper"],
  },
  {
    id: "dokumen-klasik",
    name: "Dokumen Klasik",
    font: "IBM Plex Serif",
    supportFont: "IBM Plex Sans",
    variant: "doc",
    character:
      "serif mesin-ketik/dokumen lama untuk nama, keterangan sans kecil huruf kapital, garis bawah tipis warna aksen, kesan arsip dan sejarah",
    roles: ["subtitle", "title", "lower", "upper"],
  },
  {
    id: "neon-gelap",
    name: "Neon Gelap",
    font: "Space Grotesk",
    supportFont: "Inter",
    variant: "neon",
    character:
      "sans futuristik uppercase dengan cahaya neon (glow) warna aksen di atas latar gelap, keterangan kecil huruf kapital renggang",
    roles: ["subtitle", "title", "lower", "upper"],
  },
  {
    id: "kertas-tinta",
    name: "Kertas & Tinta",
    font: "Patrick Hand",
    supportFont: "Nunito",
    variant: "hand",
    character:
      "tulisan tangan rapi seperti tinta di kertas untuk title/nama, keterangan kecil sans bulat, hangat dan personal seperti buku cerita",
    roles: ["title", "lower", "upper"],
  },
];

export const FONT_PALETTES: FontPalette[] = [
  { id: "biru-broadcast", name: "Biru Broadcast", accent: "#3b82c4", text: "#ffffff", sub: "#cfe6ff", bg: "#0d1b2e", onAccent: "#ffffff" },
  { id: "putih-hitam", name: "Putih–Hitam", accent: "#f5f5f5", text: "#ffffff", sub: "#d9d9d9", bg: "#141414", onAccent: "#141414" },
  { id: "kuning-energi", name: "Kuning Energi", accent: "#ffd21f", text: "#ffffff", sub: "#fff3bf", bg: "#1c1a08", onAccent: "#1c1a08" },
  { id: "merah-berani", name: "Merah Berani", accent: "#e63946", text: "#ffffff", sub: "#ffd7db", bg: "#220d10", onAccent: "#ffffff" },
  { id: "hijau-alam", name: "Hijau Alam", accent: "#2fbf71", text: "#ffffff", sub: "#d3f5e3", bg: "#0b2016", onAccent: "#06281a" },
  { id: "ungu-neon", name: "Ungu Neon", accent: "#a855f7", text: "#ffffff", sub: "#ecd9ff", bg: "#1b0f2e", onAccent: "#ffffff" },
  { id: "oranye-hangat", name: "Oranye Hangat", accent: "#ff7a1a", text: "#ffffff", sub: "#ffe3cf", bg: "#241207", onAccent: "#2a1400" },
  { id: "emas-elegan", name: "Emas Elegan", accent: "#d4af37", text: "#fdf6e0", sub: "#e8d9a8", bg: "#1d1808", onAccent: "#241c04" },
  { id: "sepia-klasik", name: "Sepia Klasik", accent: "#d8c9a3", text: "#f7f0dd", sub: "#d8c9a3", bg: "#1a1712", onAccent: "#241f14" },
];

export interface FontRecommendation {
  presetId: string;
  paletteId: string;
  /** Alasan singkat (Bahasa Indonesia) untuk ditampilkan di panel. */
  reason: string;
}

const REC = (
  presetId: string,
  paletteId: string,
  reason: string
): FontRecommendation => ({ presetId, paletteId, reason });

/** Pemetaan eksplisit per style animasi; fallback per grup di bawah. */
const RECOMMENDATIONS: Record<string, FontRecommendation> = {
  "Rubber Hose 1929": REC("retro-kartun", "sepia-klasik", "kartun hitam-putih 1929 cocok dengan huruf bulat retro dan warna sepia"),
  Silhouette: REC("serif-elegan", "sepia-klasik", "siluet teatrikal cocok dengan serif elegan sepia"),
  Pinscreen: REC("dokumen-klasik", "putih-hitam", "tekstur pinscreen monokrom cocok dengan tipografi dokumen klasik"),
  "Screwball Cartoon 1940s": REC("retro-kartun", "kuning-energi", "komedi kartun 1940-an cocok dengan huruf bulat retro kuning cerah"),
  "Flat Western 1950s": REC("condensed-italic", "oranye-hangat", "poster western datar cocok dengan condensed italic oranye"),
  "Saturday Morning 1960s": REC("retro-kartun", "oranye-hangat", "kartun TV Sabtu pagi cocok dengan huruf bulat retro hangat"),
  "Xerox Animation 1961": REC("dokumen-klasik", "putih-hitam", "fotokopi kasar hitam-putih cocok dengan dokumen klasik"),
  "Psychedelic Pop 1968": REC("komik-pop", "ungu-neon", "pop psikedelik cocok dengan huruf komik ungu neon"),
  Marionettes: REC("kertas-tinta", "emas-elegan", "boneka tali panggung cocok dengan tulisan tangan emas"),
  "Soviet Puppet 1970s": REC("dokumen-klasik", "sepia-klasik", "boneka Soviet lawas cocok dengan dokumen klasik sepia"),
  "Fog Cut-Out": REC("serif-elegan", "putih-hitam", "potongan kertas berkabut cocok dengan serif elegan monokrom"),
  "Ligne Claire": REC("minimal-bersih", "biru-broadcast", "garis bersih komik Eropa cocok dengan tipografi minimal biru"),
  "Battle Anime 90s": REC("anime-bold", "merah-berani", "anime battle 90-an butuh huruf display sangat tebal ber-outline dengan aksen merah berani"),
  "Pastoral Anime": REC("serif-elegan", "hijau-alam", "anime pastoral lembut cocok dengan serif elegan hijau alam"),
  "Geometric 90s": REC("highlight-blok", "kuning-energi", "geometri 90-an cocok dengan blok highlight kuning tegas"),
  "90s Gross-Out": REC("komik-pop", "hijau-alam", "gross-out 90-an cocok dengan huruf komik hijau nyentrik"),
  "Punk Comic": REC("komik-pop", "merah-berani", "komik punk cocok dengan huruf komik merah berani"),
  "Folk Horror": REC("dokumen-klasik", "sepia-klasik", "horor rakyat cocok dengan dokumen klasik sepia seperti arsip lama"),
  "Persian Fantasy": REC("serif-elegan", "emas-elegan", "fantasi Persia cocok dengan serif elegan emas"),
  "Watercolor Dream": REC("kertas-tinta", "biru-broadcast", "cat air mimpi cocok dengan tulisan tangan biru lembut"),
  "Picture Book Gouache": REC("kertas-tinta", "hijau-alam", "buku bergambar cocok dengan tulisan tangan hijau hangat"),
  "Painted Light": REC("serif-elegan", "emas-elegan", "cahaya lukisan cocok dengan serif elegan emas"),
  "Charcoal Watercolor": REC("dokumen-klasik", "putih-hitam", "arang dan cat air cocok dengan dokumen klasik monokrom"),
  "Surreal Cut-Out 1970s": REC("komik-pop", "ungu-neon", "kolase surealis 70-an cocok dengan huruf komik ungu"),
  "Van Gogh Oil": REC("serif-elegan", "emas-elegan", "cat minyak Van Gogh cocok dengan serif elegan emas"),
  "Ink Wash": REC("kertas-tinta", "putih-hitam", "tinta cuci cocok dengan tulisan tangan tinta hitam-putih"),
  Manuscript: REC("serif-elegan", "emas-elegan", "naskah kuno cocok dengan serif elegan emas"),
  Rotoscope: REC("broadcast-biru", "biru-broadcast", "rotoscope realistis cocok dengan broadcast biru yang informatif"),
  "Comic Halftone": REC("komik-pop", "kuning-energi", "halftone komik cocok dengan huruf komik kuning pop"),
  "Needle Felt": REC("retro-kartun", "oranye-hangat", "felt jarum yang lembut cocok dengan huruf bulat retro hangat"),
  "Colored Pencil": REC("kertas-tinta", "oranye-hangat", "pensil warna cocok dengan tulisan tangan oranye"),
  "Origami Stop-Motion": REC("minimal-bersih", "merah-berani", "origami kertas cocok dengan tipografi minimal aksen merah"),
  "Engraving Collage": REC("dokumen-klasik", "sepia-klasik", "ukiran kolase cocok dengan dokumen klasik sepia"),
  "Art Deco Noir": REC("serif-elegan", "emas-elegan", "art deco noir cocok dengan serif elegan emas di latar gelap"),
  "Stop-Motion Puppets": REC("retro-kartun", "kuning-energi", "boneka stop-motion cocok dengan huruf bulat retro kuning"),
  "Toy Stop-Motion": REC("retro-kartun", "merah-berani", "mainan stop-motion cocok dengan huruf bulat retro merah ceria"),
  "Painted Ceramic": REC("kertas-tinta", "biru-broadcast", "keramik lukis cocok dengan tulisan tangan biru"),
  Claymation: REC("retro-kartun", "oranye-hangat", "plastisin cocok dengan huruf bulat retro oranye"),
  "Sign Painting": REC("retro-kartun", "merah-berani", "lukisan papan nama cocok dengan huruf bulat retro merah"),
  Scratchboard: REC("dokumen-klasik", "putih-hitam", "scratchboard hitam-putih cocok dengan dokumen klasik"),
  "Tin Toy": REC("condensed-italic", "merah-berani", "mainan kaleng vintage cocok dengan condensed italic merah"),
  "Textile Collage": REC("kertas-tinta", "ungu-neon", "kolase tekstil cocok dengan tulisan tangan ungu"),
  "Ukiyo-e": REC("serif-elegan", "merah-berani", "cukil kayu ukiyo-e cocok dengan serif elegan aksen merah"),
  "Cel-Shaded 3D": REC("anime-bold", "biru-broadcast", "3D cel-shaded cocok dengan anime bold biru elektrik"),
  "Painterly 3D": REC("serif-elegan", "emas-elegan", "3D painterly cocok dengan serif elegan emas"),
  "Comic 3D": REC("komik-pop", "biru-broadcast", "komik 3D cocok dengan huruf komik biru pop"),
  "Sand Animation": REC("kertas-tinta", "sepia-klasik", "animasi pasir cocok dengan tulisan tangan sepia"),
  "Fabric Applique": REC("kertas-tinta", "hijau-alam", "aplikasi kain cocok dengan tulisan tangan hijau"),
  "Oil Painting": REC("serif-elegan", "emas-elegan", "lukisan minyak klasik cocok dengan serif elegan emas"),
  "Stop-Motion": REC("retro-kartun", "kuning-energi", "stop-motion cocok dengan huruf bulat retro kuning"),
};

const GROUP_FALLBACK: Record<string, FontRecommendation> = {
  "Era I": REC("retro-kartun", "sepia-klasik", "animasi era klasik cocok dengan huruf retro sepia"),
  "Era II": REC("anime-bold", "biru-broadcast", "animasi era 90-an cocok dengan huruf tebal berenergi"),
  "Material I": REC("kertas-tinta", "sepia-klasik", "material kerajinan tangan cocok dengan tulisan tangan sepia"),
  "Material II": REC("retro-kartun", "oranye-hangat", "material stop-motion/kerajinan cocok dengan huruf bulat retro"),
  Koreksi: REC("serif-elegan", "emas-elegan", "gaya lukisan klasik cocok dengan serif elegan emas"),
};

/** Rekomendasi font+warna untuk style animasi terpilih (atau default edukasi). */
export function recommendFontForStyle(
  styleName: string,
  styleGroup: string
): FontRecommendation {
  if (styleName && RECOMMENDATIONS[styleName]) return RECOMMENDATIONS[styleName];
  if (styleGroup && GROUP_FALLBACK[styleGroup]) return GROUP_FALLBACK[styleGroup];
  return REC(
    "broadcast-biru",
    "biru-broadcast",
    "tanpa style katalog, broadcast biru adalah pilihan aman untuk konten edukasi"
  );
}

export function fontPresetById(id: string): FontPreset {
  return FONT_PRESETS.find((p) => p.id === id) ?? FONT_PRESETS[0];
}

export function fontPaletteById(id: string): FontPalette {
  return FONT_PALETTES.find((p) => p.id === id) ?? FONT_PALETTES[0];
}
