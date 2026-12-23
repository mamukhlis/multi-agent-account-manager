# ArboTTS Voice Preview Design

Andro memilih ArboTTS untuk menggantikan preview voice-over Windows di
Studio Kita karena suara Windows terdengar seperti orang asing membaca
Bahasa Indonesia. Pemasangan memakai cara unduh saat pertama dipakai agar
installer tetap ringan.

## Perilaku

- Panel Style Storytelling punya pilihan suara ArboTTS Nina dan Omar.
- Tombol preview 8 style memakai suara terpilih dengan tempo style.
- Pilihan suara tersimpan, tampil di ringkasan/job, dan disebut dalam
  arahan generate sebagai karakter suara referensi.
- Mesin Piper dan model suara pilihan diunduh sekali saat preview pertama,
  diverifikasi SHA-256, lalu dipakai offline.
- Model/proses hanya hidup selama preview dibuat agar RAM tetap ringan.
- Suara akhir video masih dibuat akun Muse; trek narasi ArboTTS persis
  adalah tahap Editor berikutnya, bukan janji fitur ini.

## Pendekatan yang dipertimbangkan

1. Unduh mesin + suara saat pertama dipakai (dipilih): installer ringan,
   suara kedua hanya diunduh bila dipilih, perlu internet sekali.
2. Tanam mesin + Nina + Omar di installer: offline langsung, installer
   membengkak sekitar 140 MB.
3. Runtime sherpa-onnx di dalam proses aplikasi: integrasi native lebih
   dalam, tetapi risiko build/RAM dan konversi metadata model lebih besar.
