// Studio Kita — katalog Style Storytelling (gaya bercerita + karakter suara).
//
// Delapan style sesuai permintaan Andro (2026-12-23): Emotional, Documentary,
// Narrative, Educational, Brand, Inspirational, Mystery, Cinematic. Nama
// tampil memakai Bahasa Inggris seperti permintaan; deskripsi dan karakter
// suara ditampilkan Bahasa Indonesia lewat t() + locales/id.ts (kunci sumber
// Bahasa Inggris di bawah).
//
// Preview suara memakai Web Speech API (speechSynthesis) bawaan
// WebView/Windows — tanpa plugin/repo TTS tambahan. rate/pitch di bawah
// memberi gambaran tempo dan nada tiap style dengan kalimat contoh yang
// SAMA untuk semua style agar mudah dibandingkan. Suara akhir video tetap
// mengikuti akun Muse terpilih, diarahkan oleh `direction` yang dikirim
// dalam perintah generate (anti nada robotik / "AI slop").

export interface StorytellingStyle {
  id: string;
  /** Nama tampil (Bahasa Inggris, sesuai permintaan Andro). */
  name: string;
  /** Kunci t() deskripsi singkat kegunaan. */
  descriptionKey: string;
  /** Kunci t() karakter suara: intonasi, tempo, jeda, penekanan, emosi. */
  voiceKey: string;
  /** Label tempo untuk chip kartu (kunci t()). */
  tempoKey: string;
  /** Label nada untuk chip kartu (kunci t()). */
  pitchKey: string;
  /** Parameter preview speechSynthesis. */
  rate: number;
  pitch: number;
  /**
   * Arahan storytelling + karakter suara (Bahasa Indonesia) yang dikirim
   * dalam perintah generate. Ditulis berbeda nyata per style.
   */
  direction: string;
}

/** Kalimat preview yang sama untuk semua style, agar mudah dibandingkan. */
export const STORY_PREVIEW_SENTENCE =
  "Di tengah malam, api biru menyala dari celah kawah. Bukan lava, melainkan gas belerang yang terbakar saat bertemu udara.";

export const STORYTELLING_STYLES: StorytellingStyle[] = [
  {
    id: "emotional",
    name: "Emotional",
    descriptionKey: "Touches feelings: wonder, awe, and a personal bond with the subject.",
    voiceKey: "Warm and close, gentle rising-falling intonation, soft emphasis on wonder words, breathing pauses before the touching line.",
    tempoKey: "Slow-warm tempo",
    pitchKey: "Warm pitch",
    rate: 0.92,
    pitch: 1.05,
    direction:
      "gaya bercerita emosional dan personal: buka dengan rasa takjub atau momen yang menyentuh, bangun kedekatan dengan penonton, tutup dengan kalimat reflektif yang membekas. Karakter suara: hangat dan dekat seperti bercerita ke teman, intonasi naik-turun lembut, tempo agak pelan, jeda napas sebelum kalimat paling menyentuh, penekanan halus pada kata-kata rasa (takjub, indah, rapuh), emosi tulus tidak dibuat-buat dan tidak melodramatis berlebihan",
  },
  {
    id: "documentary",
    name: "Documentary",
    descriptionKey: "Calm and authoritative, like a nature documentary narrator.",
    voiceKey: "Deep, steady, and dignified; measured tempo, clear pauses between facts, emphasis on names, places, and numbers.",
    tempoKey: "Measured tempo",
    pitchKey: "Low pitch",
    rate: 0.88,
    pitch: 0.85,
    direction:
      "gaya bercerita dokumenter alam: tenang, berwibawa, dan faktual; hook berupa fakta mengejutkan yang disampaikan datar, isi runtut dari fenomena ke penjelasan, penutup berupa kesimpulan yang elegan. Karakter suara: dalam dan stabil seperti narator dokumenter, tempo terukur tidak terburu-buru, jeda jelas antar fakta, penekanan pada nama tempat, istilah, dan angka penting, pengucapan sangat jelas, emosi terkendali dan meyakinkan tanpa lebay",
  },
  {
    id: "narrative",
    name: "Narrative",
    descriptionKey: "Story-driven: a character, a journey, and a small arc in every video.",
    voiceKey: "Natural storytelling flow, intonation follows the plot, slight tension before the turning point, relaxed release at the end.",
    tempoKey: "Natural tempo",
    pitchKey: "Natural pitch",
    rate: 0.95,
    pitch: 1.0,
    direction:
      "gaya bercerita naratif: ada tokoh atau sudut pandang yang berjalan melalui kejadian, alur awal-tengah-akhir terasa meski videonya pendek, hook berupa pertanyaan atau situasi yang menggantung. Karakter suara: mengalir seperti pendongeng, intonasi mengikuti alur cerita (naik saat tegang, turun saat lega), tempo natural bervariasi mengikuti adegan, jeda singkat sebelum titik balik cerita, penekanan pada kata kerja dan momen penting",
  },
  {
    id: "educational",
    name: "Educational",
    descriptionKey: "Clear science explanation: hook question, mechanism, takeaway. Best for natural-phenomena content.",
    voiceKey: "Friendly teacher: clear articulation, lively but controlled intonation, emphasis on key terms, short pauses so facts sink in.",
    tempoKey: "Clear tempo",
    pitchKey: "Bright pitch",
    rate: 0.98,
    pitch: 1.0,
    direction:
      "gaya bercerita edukasi sains: buka dengan pertanyaan hook yang memancing penasaran, jelaskan mekanismenya langkah demi langkah dengan bahasa sederhana, tutup dengan kesimpulan satu kalimat plus pertanyaan untuk penonton. Karakter suara: ramah seperti guru yang antusias, artikulasi sangat jelas, intonasi hidup tapi terkendali (naik pada pertanyaan, tegas pada jawaban), tempo sedang tidak terlalu cepat, jeda pendek setelah fakta penting agar sempat dicerna, penekanan pada istilah kunci dan angka",
  },
  {
    id: "brand",
    name: "Brand",
    descriptionKey: "Confident and concise, like a product or channel identity voice.",
    voiceKey: "Assured and crisp, short punchy sentences, firm emphasis on the key benefit or name, minimal hesitation.",
    tempoKey: "Brisk tempo",
    pitchKey: "Firm pitch",
    rate: 1.05,
    pitch: 1.0,
    direction:
      "gaya bercerita brand: percaya diri, ringkas, dan berkesan; hook berupa pernyataan tegas, isi padat tanpa bertele-tele, penutup berupa slogan atau ajakan yang mudah diingat. Karakter suara: mantap dan renyah seperti voice-over iklan berkualitas, kalimat pendek-pendek bertenaga, tempo agak cepat tapi tetap jelas, penekanan tegas pada nama dan manfaat utama, tanpa ragu-ragu dan tanpa nada memaksa yang norak",
  },
  {
    id: "inspirational",
    name: "Inspirational",
    descriptionKey: "Uplifting and hopeful: from wonder to a motivating closing line.",
    voiceKey: "Bright and rising intonation, growing energy toward the climax, warm emphasis on hopeful words.",
    tempoKey: "Building tempo",
    pitchKey: "Bright pitch",
    rate: 0.9,
    pitch: 1.1,
    direction:
      "gaya bercerita inspirasional: mulai dari kekaguman pada fenomena, naikkan energi perlahan, tutup dengan pesan yang membangkitkan semangat dan harapan. Karakter suara: cerah dan membangkitkan, intonasi cenderung naik menuju klimaks, tempo mulai tenang lalu makin berenergi, jeda dramatis sebelum kalimat penutup, penekanan hangat pada kata-kata harapan dan keberanian, emosi optimistis yang tulus bukan ceramah menggurui",
  },
  {
    id: "mystery",
    name: "Mystery",
    descriptionKey: "Slow, hushed, and tense: secrets, questions, and delayed answers.",
    voiceKey: "Low and near-whispered, slow tempo, long pauses, emphasis on the unknown; answers revealed gradually.",
    tempoKey: "Slow tempo",
    pitchKey: "Low pitch",
    rate: 0.78,
    pitch: 0.75,
    direction:
      "gaya bercerita misteri: buka dengan pertanyaan atau keanehan yang belum terjawab, tahan jawaban sedikit demi sedikit, ungkap kebenarannya bertahap sampai penutup. Karakter suara: pelan dan rendah mendekati berbisik, tempo lambat, jeda panjang yang menegangkan antar kalimat, penekanan pada kata-kata rahasia dan tanda tanya, emosi penasaran dan sedikit merinding tanpa jadi horor murahan",
  },
  {
    id: "cinematic",
    name: "Cinematic",
    descriptionKey: "Dramatic film-trailer feel: big moments, pauses, and gravitas.",
    voiceKey: "Deep and dramatic, deliberate pauses before key lines, strong emphasis, swelling then settling energy.",
    tempoKey: "Dramatic tempo",
    pitchKey: "Deep pitch",
    rate: 0.82,
    pitch: 0.8,
    direction:
      "gaya bercerita sinematik seperti trailer film: hook berupa kalimat besar yang menggantung, bangun ketegangan adegan demi adegan, klimaks di akhir dengan kalimat penutup yang berkesan. Karakter suara: dalam dan dramatis berwibawa, tempo lambat disengaja, jeda panjang sebelum kalimat kunci, penekanan kuat pada kata-kata besar, energi membesar menuju klimaks lalu mereda, tetap elegan dan tidak berteriak",
  },
];

export function storytellingById(id: string): StorytellingStyle {
  return (
    STORYTELLING_STYLES.find((s) => s.id === id) ??
    STORYTELLING_STYLES.find((s) => s.id === "educational")!
  );
}
