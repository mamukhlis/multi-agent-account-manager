// Menulis file icon biner Studio Kita dari data base64 (app-icon-data.json).
// Diperlukan karena icon .png/.ico/.icns tidak bisa di-upload sebagai teks;
// script ini jalan otomatis di awal `npm run build` (beforeBuildCommand Tauri),
// jadi installer selalu memakai icon M lipat biru Muse terbaru.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const data = JSON.parse(readFileSync(join(root, "scripts", "app-icon-data.json"), "utf8"));
const iconsDir = join(root, "src-tauri", "icons");

let count = 0;
for (const [relativePath, base64] of Object.entries(data.files)) {
  const target = join(iconsDir, relativePath);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, Buffer.from(base64, "base64"));
  count += 1;
}
console.log(`generate-app-icons: ${count} file icon ditulis ke src-tauri/icons`);

// Ikon yang sama untuk di dalam aplikasi (logo top bar, modal akun, profil):
// PNG 128x128 cukup tajam untuk tampil 30-44px di layar HiDPI dan ringan.
// Ditulis ke public/ agar ikut terbundel Vite; file hasil generate ini
// diabaikan git (lihat .gitignore) karena sumbernya app-icon-data.json.
const inAppIcon = data.files["128x128.png"];
if (inAppIcon) {
  const target = join(root, "public", "logos", "studio-kita-icon.png");
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, Buffer.from(inAppIcon, "base64"));
  console.log("generate-app-icons: public/logos/studio-kita-icon.png ditulis");
}
