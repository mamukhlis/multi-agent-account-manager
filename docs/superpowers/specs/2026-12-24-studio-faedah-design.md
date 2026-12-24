# Studio Faedah — Rancangan

Tanggal: 24 Desember 2026
Status: rancangan untuk persetujuan Andro; belum dibangun.

## 1. Maksud dan hasil akhir

Studio Faedah adalah studio ketiga di Studio Kita untuk membuat video
Short/Reels dari cuplikan faedah singkat kajian. Andro memberi link YouTube
kajian; studio membantu menemukan faedah yang layak dijadikan short,
menjaga kalimat dan maknanya, memakai audio asli kajian, lalu
mengolaborasikannya dengan animasi faceless sesuai style pilihan Andro.

Hasil akhir adalah satu MP4 vertikal (default 9:16) berisi:

- audio asli ustadz/penceramah dari cuplikan terpilih;
- animasi bersih sesuai storyboard dan style animasi terpilih;
- subtitle persis kalimat faedah yang disetujui;
- judul dan kredit sumber kajian;
- transisi intro/outro pilihan Andro;
- preview dan tombol Unduh di panel Hasil Studio Faedah.

Studio Faedah memakai fundamental yang sama dengan studio lain:
multi-akun Muse Andro sebagai mesin analisis dan generate, dipilih lewat
dropdown MV 2.0 per akun. Tidak ada API model eksternal, kredit, coin,
atau fitur berbayar.

## 2. Prinsip yang tidak boleh dilanggar

1. **Kalimat dan makna tidak miss.** Kandidat faedah menampilkan kutipan,
   makna/poin, timestamp awal-akhir, dan tingkat keyakinan transkrip.
   Andro menyetujui atau mengedit kutipan sebelum storyboard dibuat.
2. **Audio final adalah audio asli.** Suara tidak diganti ArboTTS,
   storytelling, atau narasi buatan akun Muse. Jeda panjang boleh
   dipersingkat, tetapi kata tidak dipotong, dipercepat, atau disusun ulang.
3. **Dua gerbang persetujuan.** Pertama persetujuan faedah, kedua
   persetujuan storyboard sebelum generate menghabiskan kuota.
4. **Visual faceless dan adab materi agama.** Tidak menggambarkan wajah
   Nabi, sahabat, atau tokoh suci; tidak membuat teks Arab/ayat/hadits
   yang berisiko salah bentuk di dalam gambar generate. Teks suci bila
   diperlukan dirender sebagai subtitle/title terkendali, bukan dilukis
   bebas oleh model video. Tidak ada musik.
5. **Ringan.** Analisis/generate memakai akun Muse terpilih; render
   audio/subtitle/transisi memakai Meja Kerja VPS. Laptop tidak memuat
   model berat dan tidak menjalankan render panjang.
6. **Jujur soal kepastian.** Jika transkrip/timestamp tidak dapat
   diverifikasi dari sumber, UI menandainya "perlu cek manual", bukan
   mengklaim persis. Jika audio YouTube tidak dapat diambil, UI meminta
   unggah audio manual, bukan mengganti suara diam-diam.

## 3. Pendekatan yang dipertimbangkan

### A. Pipeline lengkap — dipilih Andro

Akun Muse menganalisis kajian dan membuat animasi bersih. Meja Kerja VPS
mengambil/memotong audio asli, memangkas jeda panjang, memasang subtitle
dan kredit sumber, menerapkan transisi intro/outro, lalu menghasilkan
MP4 final.

Kelebihan: kalimat, suara, subtitle, dan transisi paling terkendali.
Kekurangan: fitur terbesar; pengambilan audio YouTube bisa gagal karena
batasan sumber sehingga perlu cadangan unggah manual.

### B. Semua diserahkan ke akun Muse

Akun diminta menganalisis, membuat animasi, memakai audio asli, dan
menulis subtitle dalam satu generate.

Kelebihan: pembangunan paling sederhana. Kekurangan: audio asli,
ejaan subtitle, timestamp, dan transisi tidak dapat dijamin.

### C. Audio selalu unggah manual

Andro menyiapkan file clip audio; studio menganalisis teks dan merender
final dari file itu.

Kelebihan: audio paling pasti. Kekurangan: menambah pekerjaan manual
pada setiap video. Pendekatan ini dipertahankan sebagai cadangan di A,
bukan alur utama.

## 4. Penempatan dan panel

Tab baru **Studio Faedah** diletakkan sesudah Studio Affiliate:
Kontak | Catatan | Studio Utama | Studio Affiliate | Studio Faedah.

Panel yang dipertahankan dari Studio Utama:

- **Hero** — akun MV 2.0 terpilih, style animasi, style subtitle,
  status faedah/job.
- **Hasil** — preview video paling atas, tombol Unduh, progres persen
  perkiraan + keterangan kecil tersinkron akun target, prompt/balasan
  terlipat.
- **Meja Kerja VPS** — koneksi dan render final.
- **Katalog Style Animasi** — 50 style yang sama, preview gambar nyata.
- **Subtitle / Style Font** — preset font, palet warna visual,
  rekomendasi Muse/manual, subtitle + title + kredit sumber.

Panel yang dihilangkan dari Studio Faedah:

- Style Storytelling dan preview suara ArboTTS;
- prompt bebas Studio Utama;
- gambar referensi/frame awal;
- panel audio/SFX Studio Affiliate.

Panel baru:

1. **Kajian & Faedah**
2. **Ide Adegan**
3. **Storyboard Faedah**
4. **Transisi Intro/Outro**
5. **Buat Video Faedah** (ringkasan pilihan + generate)

Urutan halaman: Hero → Kajian & Faedah + Hasil → Ide Adegan →
Storyboard Faedah → Transisi Intro/Outro → Buat Video Faedah →
Meja Kerja VPS → Katalog Style Animasi + Subtitle/Style Font.
Di layar sempit semua panel bertumpuk dan dapat di-scroll sampai bawah.

## 5. Alur kerja

### 5.1 Analisis kajian

Andro mengisi:

- link YouTube kajian (wajib);
- fokus tema opsional, misalnya "sabar", "rezeki", atau "menjaga lisan";
- target durasi short: 30, 45, 60, atau 90 detik (default 45);
- rasio: default 9:16, pilihan lain mengikuti Studio Utama;
- akun MV 2.0 untuk analisis/generate.

Tombol **Analisis Faedah** mengirim perintah terstruktur ke akun Muse
terpilih. Akun diminta memeriksa sumber dan mengembalikan 3–5 kandidat,
masing-masing berisi:

- judul faedah singkat;
- kutipan kalimat persis;
- makna/poin dalam bahasa sederhana;
- timestamp mulai dan selesai;
- perkiraan durasi sesudah jeda panjang dipersingkat;
- alasan layak menjadi short (hook, keutuhan makna, penutup);
- tingkat keyakinan transkrip dan catatan bagian yang perlu dicek;
- nama penceramah, judul kajian, dan kanal bila terbaca dari sumber.

Hasil analisis tampil sebagai kartu kandidat. Andro dapat memilih satu,
mengedit kutipan/makna/timestamp, lalu menekan **Setujui Faedah Ini**.
Tanpa persetujuan ini, Ide Adegan dan Generate tetap terkunci.

Jika akun tidak dapat mengakses isi/transkrip link, studio menampilkan
kegagalan secara jujur dan menawarkan tiga jalan: coba akun lain,
tempel transkrip manual, atau unggah audio clip manual. Studio tidak
mengarang faedah dari judul video saja.

### 5.2 Ide Adegan

Sesudah faedah disetujui, panel Ide Adegan meminta akun Muse membuat
tiga kelompok ide, masing-masing tiga pilihan:

- **Sesuai Faedah** — visual literal/simbolik yang langsung menjelaskan
  isi dan poin faedah.
- **Kreatif** — metafora, perubahan skala, perjalanan objek, kontras
  sebelum-sesudah, atau sudut pandang tak biasa yang tetap menjaga makna.
- **Outstanding** — pembuka paling mencolok, transformasi visual besar,
  loop yang memuaskan, atau momen "wow" yang tetap sopan untuk materi
  kajian dan berpotensi menghentikan scroll.

Setiap kartu ide berisi judul, gambaran adegan, hook 2 detik pertama,
alur visual sampai penutup, hubungan dengan poin faedah, dan risiko
visual (misalnya terlalu ramai atau berpotensi salah makna). Andro dapat
memilih satu ide atau menggabungkan catatan dari beberapa ide dalam
kotak "catatan ide saya".

Pola inspirasi outstanding diambil sebagai prinsip umum konten AI yang
menarik (transformasi, loop, skala mustahil, material berubah,
kamera menembus dunia kecil), bukan meniru karya/kreator tertentu.

### 5.3 Storyboard Faedah

Dari faedah + ide + style animasi terpilih, studio meminta storyboard
per adegan. Setiap adegan berisi:

- rentang waktu mengikuti potongan audio;
- potongan kalimat faedah untuk adegan itu;
- visual faceless yang digenerate;
- gerakan kamera, pencahayaan, tekstur, lingkungan/ambience;
- teks layar/title bila ada;
- transisi masuk adegan bila relevan.

Storyboard tampil sebagai kartu yang dapat diedit. Jumlah adegan
menyesuaikan durasi audio, umumnya 3–6 adegan. Tidak ada adegan yang
memadatkan atau memotong kalimat. Andro menekan
**Setujui Storyboard** sebelum generate.

### 5.4 Transisi Intro/Outro

Panel Transisi menyediakan pilihan terpisah untuk intro dan outro,
masing-masing dengan preview animasi kecil yang menunjukkan efeknya:

- Tanpa transisi
- Fade
- Blur / blurry reveal
- Zoom masuk / zoom keluar
- Reveal (tirai/iris/lingkaran)
- Freeze frame pembuka/penutup
- Slide
- Dip to black / dip to white
- Light sweep
- Scale pop

Durasi transisi dapat dipilih 0,4 / 0,7 / 1,0 detik. Pilihan intro dan
outro boleh berbeda. Transisi diterapkan deterministik oleh Editor VPS
dengan FFmpeg, bukan sekadar instruksi ke akun Muse, supaya hasilnya
pasti dan dapat diulang tanpa generate ulang.

### 5.5 Generate visual bersih

Tombol **Generate Animasi** mengirim storyboard yang disetujui ke akun
MV 2.0 terpilih. Perintah mewajibkan:

- satu file video animasi bersih, faceless, tanpa musik;
- tanpa subtitle, title, watermark, logo, dan teks layar bebas;
- tanpa narasi buatan; audio generate akan dibuang;
- urutan dan ritme adegan mengikuti storyboard;
- durasi menyesuaikan audio faedah, tidak memadatkan adegan;
- style animasi terpilih sebagai gaya visual wajib.

Status job memakai aturan Hasil terbaru: progres persen perkiraan,
keterangan kecil, tidak mencap ditolak sebelum ada penolakan eksplisit,
media susulan ditangkap, preview dan Unduh tampil di panel Hasil.

### 5.6 Editor final di Meja Kerja VPS

Sesudah visual bersih tiba, tombol **Render Final di VPS** menjalankan
pipeline Editor Faedah:

1. Ambil audio asli dari link YouTube pada timestamp terpilih, atau
   pakai file audio manual bila Andro mengunggahnya.
2. Potong tepat pada batas kalimat; pangkas hanya jeda hening panjang
   di antara frasa dengan ambang aman, sisakan napas natural.
3. Rapikan volume audio asli (loudnorm) tanpa mengubah karakter suara.
4. Selaraskan visual bersih ke durasi audio final. Penyesuaian kecepatan
   visual hanya dalam batas aman; bila visual terlalu pendek, tahan
   frame akhir dan beri peringatan; bila terlalu panjang, potong ekor.
5. Burn subtitle persis kutipan yang disetujui, dibagi per frasa
   mengikuti timestamp/panjang teks, memakai preset Style Font dan
   palet terpilih.
6. Tambahkan title faedah dan kredit sumber (penceramah/kajian/kanal)
   sesuai preset subtitle.
7. Terapkan transisi intro/outro pilihan.
8. Hasilkan MP4 H.264/AAC faststart pada rasio terpilih, unduh ke
   Downloads/Studio Kita, dan tampilkan preview + Unduh di Hasil.

Render ulang tidak menghabiskan kuota generate. Andro dapat mengubah
subtitle, title, kredit, transisi, atau pemangkasan jeda lalu render
ulang dari visual dan audio yang sama.

## 6. Audio YouTube dan cadangan manual

Pengambilan audio dilakukan di VPS dari link yang Andro berikan sendiri,
hanya segmen timestamp terpilih, untuk penggunaan pribadi/produksi
kontennya, dengan kredit sumber pada video. Studio tidak melewati DRM,
login, pembatasan umur, video privat, atau perlindungan akses lain.

Jika pengambilan otomatis gagal, panel Kajian & Faedah menampilkan
unggah file audio/video manual. File manual diperlakukan sama: dipotong
pada timestamp relatif yang Andro tentukan, jeda panjang dipersingkat,
lalu dirender final. Kegagalan audio tidak menghapus faedah, ide, atau
storyboard yang sudah disetujui.

## 7. Data job Studio Faedah

Riwayat terpisah dari Studio Utama/Affiliate. Setiap job menyimpan:

- link sumber, judul kajian, penceramah, kanal;
- kandidat faedah dan faedah terpilih yang disetujui;
- kutipan, makna, timestamp, target durasi, rasio;
- ide terpilih dan catatan Andro;
- storyboard per adegan;
- style animasi, preset subtitle, palet;
- transisi intro/outro dan durasinya;
- akun MV 2.0, status analisis/generate/render;
- media visual bersih, file final, error terakhir.

Status dipisah agar tidak membingungkan:

- analisis: belum / berjalan / kandidat siap / gagal / perlu cek manual;
- faedah: belum disetujui / disetujui;
- storyboard: belum / siap diedit / disetujui;
- generate: mengirim / berjalan / menunggu persetujuan / belum video /
  selesai / gagal;
- render final: belum / mengambil audio / merender / selesai / gagal.

## 8. Batas v1

Termasuk v1:

- satu link kajian menjadi satu short;
- 3–5 kandidat faedah;
- 3 kelompok ide × 3 pilihan;
- storyboard dapat diedit;
- satu generate visual bersih;
- audio asli otomatis dengan cadangan manual;
- subtitle/title/kredit terkendali;
- transisi intro/outro deterministik;
- render ulang tanpa kuota.

Belum termasuk v1:

- batch banyak short dari satu kajian;
- posting otomatis ke TikTok/YouTube/Instagram;
- musik/latar suara tambahan;
- karaoke per kata;
- pengenalan wajah penceramah atau memakai visual asli kajian;
- mengedit timeline manual per frame.

Batch dan posting dapat menjadi tahap berikutnya setelah satu short
terbukti end-to-end.

## 9. Verifikasi sebelum dinyatakan selesai

- Analisis satu link kajian nyata menghasilkan kandidat dengan kutipan,
  makna, timestamp, dan tanda keyakinan; kegagalan akses tidak dikarang.
- Gerbang persetujuan faedah dan storyboard benar-benar mengunci langkah
  berikutnya.
- Ide Adegan menampilkan tiga kelompok sesuai/kreatif/outstanding dan
  pilihan Andro masuk ke storyboard.
- Katalog style dan panel subtitle sama dengan Studio Utama, preview
  nyata, pilihan manual tidak tertimpa rekomendasi.
- Preview transisi menunjukkan efeknya; intro/outro dapat berbeda.
- Generate menghasilkan visual bersih; Hasil menampilkan preview,
  Unduh, progres persen, dan status jujur.
- Render VPS menghasilkan MP4 final dengan audio asli, jeda panjang
  lebih singkat tanpa kata terpotong, subtitle persis, kredit sumber,
  transisi terlihat, dan durasi sesuai.
- Cadangan unggah audio manual terbukti pada satu file uji.
- Scroll, tombol, bahasa Indonesia, tema terang/gelap, dan RAM ringan
  diperiksa; bukti visual akhir dari screenshot Windows Andro.
- Setiap command backend baru terdaftar di ACL/capability Tauri dan
  diuji melalui jalur frontend, bukan hanya kompilasi.

## 10. Keputusan pembangun

Keputusan berikut diambil sebagai usulan pembangun dan dapat diubah
Andro saat menyetujui rancangan:

- Tab Studio Faedah sesudah Studio Affiliate.
- Default rasio 9:16 dan target durasi 45 detik.
- Kandidat faedah 3–5; ide 3 kelompok × 3 pilihan.
- Kredit sumber tampil sebagai upper kecil dan dapat diedit.
- Transisi diterapkan di VPS agar pasti, bukan oleh akun generate.
- Audio manual adalah cadangan, bukan alur utama.
- V1 satu short per job; batch menyusul setelah pipeline terbukti.

## 11. Keputusan hasil pemeriksaan pembangun

Keputusan berikut menutup pertanyaan implementasi yang muncul saat
rancangan diperiksa. Semuanya adalah keputusan pembangun yang dapat
diubah Andro saat menyetujui rancangan.

1. **Verifikasi kutipan.** Bila caption publik dan metadata YouTube
   tersedia, VPS mengambilnya dan mencocokkan kutipan ternormalisasi
   dengan rentang caption pada timestamp kandidat. Hasilnya ditandai
   "terverifikasi caption", "sebagian cocok", atau "perlu cek manual".
   Bila caption tidak tersedia, jawaban akun Muse tidak dianggap bukti;
   Andro wajib memeriksa kutipan sebelum menyetujui faedah.
2. **Timing frasa.** Urutan sumbernya: timestamp caption per frasa/kata
   bila tersedia; bila tidak, deteksi hening pada audio asli membagi
   frasa dan teks dialokasikan proporsional di antara batas hening.
   Timing hasil perkiraan ditandai sebagai perkiraan. V1 tidak memasang
   ASR/forced-alignment berat di laptop atau VPS.
3. **Kontrak output akun.** Analisis, ide, dan storyboard wajib kembali
   sebagai JSON terstruktur dengan skema tetap. Bila format rusak atau
   tidak lengkap, studio meminta akun yang sama memperbaikinya satu
   kali. Bila tetap gagal, hasil mentah ditampilkan dalam editor manual
   dan job tidak maju otomatis.
4. **Akun dapat berganti antar tahap.** Setiap perintah membawa konteks
   lengkapnya sendiri, sehingga analisis, ide, storyboard, dan generate
   boleh memakai akun MV 2.0 berbeda. Job mencatat akun tiap tahap.
5. **Pengambilan audio.** VPS boleh memasang alat unduh media sumber
   terbuka saat pertama dipakai, mengambil hanya segmen terpilih, dan
   menyimpan cache segmen untuk render ulang. File mentah kajian utuh
   dihapus sesudah segmen terbentuk. Studio tidak melewati DRM, login,
   video privat, atau pembatasan akses. Sebelum render final, Andro
   mengonfirmasi ia berhak memakai cuplikan itu; kredit sumber tetap
   ditampilkan dan dapat diedit.
6. **Cadangan manual.** Timestamp file manual bersifat relatif terhadap
   file yang diunggah. Transkrip manual tanpa audio hanya membantu
   analisis; render final tetap membutuhkan audio otomatis yang berhasil
   atau file audio manual.
7. **Pemangkasan jeda.** Hanya hening lebih dari 0,9 detik yang
   dipangkas, menyisakan sekitar 0,35 detik napas. Kata, napas pendek,
   dan penekanan tidak dipotong. Peta waktu lama-ke-baru dipakai untuk
   menggeser subtitle dan batas adegan sesudah pemangkasan. Durasi final
   boleh berbeda dari target demi keutuhan kalimat.
8. **Selisih durasi visual.** Kecepatan visual hanya disesuaikan pada
   rentang 0,75x–1,33x. Visual lebih pendek ditahan pada frame akhir
   maksimal 3 detik; visual lebih panjang dipotong ekornya sesudah
   penyesuaian maksimum. Selisih lebih dari 35% menampilkan peringatan
   dan saran generate ulang, tetapi Andro tetap boleh render.
9. **Invalidasi perubahan.** Mengedit kutipan/timestamp sesudah ide atau
   storyboard dibuat menandai ide/storyboard "perlu dibuat ulang".
   Mengganti ide menandai storyboard perlu dibuat ulang. Mengganti style
   sesudah generate tidak menghapus visual lama, tetapi render final
   memberi label style visual lama dan menawarkan generate ulang.
   Mengganti subtitle/transisi hanya membutuhkan render ulang.
10. **Penyimpanan aset.** Visual bersih, segmen audio asli, file manual,
    dan MP4 final diunduh ke penyimpanan lokal aplikasi agar render
    ulang tidak bergantung URL media yang kedaluwarsa. Menghapus job
    menghapus aset lokalnya. Cache VPS dibersihkan sesudah render.
11. **Kandidat lain dapat dipakai ulang.** Memilih kandidat kedua dari
    analisis yang sama membuat job baru dari kandidat tersimpan tanpa
    analisis ulang dan tanpa menghabiskan kuota analisis lagi.
12. **Preferensi terpisah.** Style animasi dan subtitle Studio Faedah
    mempunyai pilihan tersendiri, tidak mengubah Studio Utama/Affiliate.
    Rekomendasi font mengikuti style Faedah; pilihan manual tidak
    tertimpa saat style berubah.
13. **Bahasa v1.** Kajian utama berbahasa Indonesia. Kutipan Arab yang
    muncul di dalam kajian dipertahankan, dengan terjemahan Indonesia
    sebagai baris subtitle kedua bila tersedia dan disetujui Andro.
    Kajian berbahasa Arab penuh bukan target v1.
