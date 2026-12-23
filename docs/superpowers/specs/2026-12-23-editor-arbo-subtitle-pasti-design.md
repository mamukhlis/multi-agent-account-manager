# Editor Arbo + Subtitle Pasti — Design

## Intent

Andro ingin subtitle video Studio Kita benar-benar muncul dengan ejaan,
font, dan timing yang terkendali, bukan hanya diminta lewat prompt ke akun
Muse. Ia memilih jalur **Editor Arbo + subtitle pasti**: Muse membuat
visual bersih, ArboTTS membuat narasi final, lalu Editor Studio Kita
menempelkan narasi dan subtitle secara deterministik.

## Kondisi saat ini

- Panel Style Font dan Style Storytelling menyusun instruksi otomatis
  dalam perintah generate. Akun Muse terpilih yang menggambar teks dan
  membuat suara di dalam video, sehingga font/ejaan/timing tidak dijamin.
- Storyboard Andro sudah terstruktur per `Adegan N`, sering memuat
  `Teks layar: "..."` dan `Narasi: "..."`, durasi perkiraan, kamera,
  pencahayaan, tekstur, ambience, SFX, faceless, dan no music.
- Pratinjau Storyboard mengurai adegan secara lokal tanpa kuota.
- ArboTTS Nina/Omar dipilih untuk preview Storytelling, diunduh saat
  pertama dipakai, dan dijalankan lokal hanya saat dibutuhkan.
- Meja Kerja VPS sudah bisa mengunggah video, menjalankan resep FFmpeg,
  dan mengunduh hasil ke Downloads/Studio Kita tanpa kuota generate.

## Goals

1. Subtitle terbakar ke MP4 final dengan teks persis dari narasi.
2. Narasi final memakai ArboTTS Nina atau Omar terpilih.
3. Tipografi final memakai preset Style Font dan palet terpilih.
4. Title dari `Teks layar` muncul terkendali, terpisah dari subtitle.
5. Render tidak membebani RAM laptop dan tidak memakan kuota generate.
6. Kegagalan render bisa diulang tanpa generate visual ulang.
7. Alur lama tetap tersedia untuk prompt bebas tanpa narasi terstruktur.

## Non-goals versi pertama

- Musik.
- Subtitle karaoke per kata.
- Transkripsi/ASR audio Muse.
- Generate klip terpisah per adegan.
- Editor timeline manual penuh.
- Studio Affiliate clone-motion.

## Approaches

### 1. Editor Arbo + subtitle pasti (dipilih)

Muse membuat satu visual bersih tanpa overlay/narasi. Studio Kita
mensintesis narasi Arbo per adegan, membuat cue subtitle dari teks yang
sama, lalu VPS merender visual + narasi + subtitle ASS menjadi MP4 final.

Trade-off: kontrol paling tinggi dan suara final persis Arbo, tetapi
durasi visual Muse harus diselaraskan ke durasi narasi dan batas adegan
di dalam satu file visual hanya perkiraan.

### 2. Tempel subtitle ke video Muse

Muse tetap membuat visual dan narasi, lalu Editor membakar subtitle.
Perubahan lebih kecil, tetapi suara bukan Arbo, timing perlu ditebak atau
dideteksi, dan teks salah yang sudah digambar Muse tidak bisa dihapus.

### 3. Prompt lebih tegas saja

Tidak ada render baru, tetapi tetap tidak menjamin subtitle/font/ejaan.
Ditolak untuk tujuan "subtitle pasti".

## Pengalaman pengguna

Di panel Buat Video ada pilihan mode hasil:

- **Editor Arbo + subtitle pasti**
- **Langsung dari Muse**

Mode Editor direkomendasikan bila prompt storyboard memuat `Narasi:`.
Bila narasi tidak ditemukan, aplikasi menjelaskan bahwa mode Editor butuh
teks narasi dan menawarkan kembali ke mode langsung atau mengedit prompt.

Pratinjau Storyboard pada mode Editor menampilkan per adegan:

- ringkasan visual;
- kolom narasi yang bisa diedit;
- kolom teks layar/title yang bisa diedit;
- perkiraan durasi narasi;
- peringatan bila narasi kosong atau terlalu panjang.

Tombol persetujuan menjadi **Setujui & Buat Visual Bersih**. Setelah visual
selesai, kartu Hasil menunjukkan tahap Editor dan tombol:

- **Render Narasi + Subtitle**
- **Ulangi Render Editor** bila render gagal
- hasil final MP4 terpisah dari visual bersih

Render pertama memakai Meja Kerja VPS. Bila VPS belum terhubung, aplikasi
mengarahkan ke panel Meja Kerja VPS dan tidak membuang visual/narasi yang
sudah siap.

## Alur data

1. Parser storyboard mengurai adegan, durasi petunjuk, `Narasi`, dan
   `Teks layar`. Bagian narasi/teks layar dikeluarkan dari prompt visual.
2. Perintah ke akun Muse meminta satu file visual bersih: tanpa subtitle,
   title, lower-third, upper, watermark, narasi, dan musik. Audio asli
   hasil Muse dibuang Editor. Urutan dan ritme adegan mengikuti storyboard.
3. Backend Arbo mensintesis WAV narasi per adegan dengan suara dan tempo
   storytelling terpilih. Durasi WAV sebenarnya menjadi sumber timing.
4. Pembuat cue membagi narasi menjadi potongan subtitle maksimal dua
   baris, mengalokasikan durasi menurut panjang teks dengan batas minimum
   dan maksimum yang terbaca.
5. Pembuat ASS menerjemahkan preset Style Font + palet menjadi style
   subtitle dan title. Font Google yang dibutuhkan diunduh sekali,
   diverifikasi, dan dikirim ke VPS sebagai font render.
6. Paket Editor dikirim ke VPS: visual bersih, WAV narasi gabungan,
   file ASS, dan font. FFmpeg menyelaraskan durasi visual ke narasi,
   membakar subtitle/title, menormalkan audio, dan menghasilkan MP4
   H.264/AAC faststart.
7. Hasil diunduh ke Downloads/Studio Kita dan dicatat di kartu job.

## Penyelarasan durasi

- Target durasi final adalah total narasi Arbo + jeda antaradegan.
- Visual dipercepat/diperlambat merata hanya dalam rentang aman
  0,75x–1,33x.
- Bila visual jauh lebih pendek dari narasi, frame akhir ditahan dan
  aplikasi memberi peringatan hasil; bila jauh lebih panjang, visual
  dipotong di akhir setelah penyesuaian kecepatan maksimum.
- Awal title per adegan diperkirakan dari proporsi kumulatif narasi.
  Ini cukup untuk versi pertama; sinkronisasi batas adegan persis
  membutuhkan klip per adegan pada versi berikutnya.

## Status job

Status Editor disimpan terpisah dari status generate visual:

- `belum_render`
- `menyiapkan_narasi`
- `narasi_siap`
- `render_berjalan`
- `selesai`
- `gagal`

Job menyimpan adegan terstruktur, narasi/title hasil edit pratinjau,
suara Arbo, preset/palet font, path hasil Editor, dan error terakhir.
Mengulang render memakai data itu tanpa mengirim perintah generate baru.

## Keamanan dan keandalan

- Teks narasi/subtitle dikirim sebagai file, tidak disisipkan ke shell.
- Font hanya dari daftar preset yang dikenal, diunduh dari sumber resmi,
  dan diverifikasi hash sebelum dipakai.
- API key VPS tetap hanya dipakai backend per panggilan dan tidak dicatat.
- Paket render memakai folder kerja acak di VPS dan dibersihkan setelah
  selesai/gagal.
- Bila libass/font render tidak tersedia di VPS, render gagal dengan
  pesan Bahasa Indonesia yang jelas; tidak diam-diam jatuh ke font lain.

## Verifikasi

- Fixture parser memakai storyboard Dieng dan Api Biru Kawah Ijen.
- Tes cue: teks persis, maksimal dua baris, urutan waktu naik, tidak
  tumpang tindih, total mengikuti durasi WAV.
- Tes ASS: preset/palet, posisi subtitle/title, escaping karakter khusus.
- Uji Piper Nina/Omar menghasilkan WAV dan durasi terbaca.
- Uji FFmpeg lokal/VPS pada klip pendek: subtitle terlihat, narasi Arbo
  terdengar, durasi final sesuai, MP4 bisa diputar.
- Build frontend dan screenshot Windows Andro untuk mode, pratinjau
  narasi, status Editor, dan hasil final.

## Keputusan builder

- Render versi pertama di VPS, bukan FFmpeg lokal, agar laptop ringan dan
  memakai Meja Kerja VPS yang sudah terbukti.
- Satu visual bersih versi pertama, bukan generate per adegan, agar kuota
  dan kompleksitas tetap terkendali.
- Subtitle memakai ASS terbakar, bukan trek subtitle terpisah, agar pasti
  terlihat di TikTok/Reels/Shorts.
- Visual bersih diunduh dan disimpan di cache Editor lokal segera setelah
  generate selesai, supaya render ulang tidak bergantung URL media Muse.
  Cache job dihapus saat job dihapus dari riwayat.
- Audio asli visual Muse dibuang pada versi pertama. Ini mencegah narasi
  atau musik selipan Muse terdengar di bawah Arbo; SFX terpisah adalah
  tahap berikutnya karena SFX tidak bisa dipisahkan dari audio asli.
- Rasio hasil dinormalisasi ke rasio pilihan pengguna dengan latar blur,
  tanpa crop subjek. Koordinat ASS dan safe area mengikuti kanvas final.
- Adegan tanpa narasi boleh menjadi jeda visual/title, memakai durasi
  petunjuk storyboard atau 2 detik. Mode Editor hanya diblokir bila
  seluruh storyboard tidak punya narasi.
- Versi pertama hanya subtitle dan title. Lower-third dan upper belum
  dibuat karena storyboard belum punya sumber teks/timing khusus untuknya.
- Subtitle memakai font pendukung preset persis agar terbaca; title
  memakai font utama preset persis. Bobot font dicatat dalam manifest.
- Setelah visual selesai, narasi/title/suara/font tetap bisa diedit dari
  kartu job lalu dirender ulang. Hasil final lama dipertahankan sampai
  render baru berhasil.
- Bila Muse mengembalikan beberapa file video, file-file itu digabung
  menurut urutan pesan sebagai segmen visual bersih.
