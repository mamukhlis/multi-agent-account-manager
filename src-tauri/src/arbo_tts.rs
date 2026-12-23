// ArboTTS — preview suara Bahasa Indonesia native untuk Style Storytelling.
//
// Cara pasang yang dipilih Andro: unduh saat pertama dipakai. Installer
// tetap ringan; mesin Piper Windows (~22 MB) dan model suara ArboTTS
// pilihan (~60 MB) diunduh sekali ke folder data aplikasi, diverifikasi
// SHA-256, lalu dipakai offline. Piper berjalan sebagai proses singkat
// hanya saat preview dibuat, jadi model tidak tinggal di RAM aplikasi.
//
// Model Nina/Omar v3 berlisensi Apache-2.0. Konfigurasi model disesuaikan
// lokal: Piper menolak kunci fonem multi-codepoint (diftong seperti "aɪ")
// di phoneme_id_map, jadi kunci itu dibuang dari salinan config dan Piper
// memetakan codepoint-nya satu per satu. Model .onnx tidak diubah.

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

const PIPER_VERSION: &str = "2023.11.14-2";
const PIPER_URL: &str =
    "https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_windows_amd64.zip";
const PIPER_ZIP_SHA256: &str =
    "f3c58906402b24f3a96d92145f58acba6d86c9b5db896d207f78dc80811efcea";
const PIPER_ZIP_BYTES: u64 = 22_477_236;
const MODEL_BYTES: u64 = 63_516_051;
const MAX_EXTRACT_BYTES: u64 = 300 * 1024 * 1024;
const MAX_TEXT_CHARS: usize = 500;

static ARBO_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[derive(Clone, Copy)]
struct VoiceSpec {
    id: &'static str,
    label: &'static str,
    model_file: &'static str,
    config_file: &'static str,
    model_url: &'static str,
    config_url: &'static str,
    model_sha256: &'static str,
    config_sha256: &'static str,
}

const NINA: VoiceSpec = VoiceSpec {
    id: "nina",
    label: "ArboTTS Nina",
    model_file: "arbotts_v3_nina_fp32.onnx",
    config_file: "arbotts_v3_nina_fp32.onnx.json",
    model_url: "https://github.com/ARBO-TEAM/arboTTS/releases/download/v3.0.0/arbotts_v3_nina_fp32.onnx",
    config_url: "https://github.com/ARBO-TEAM/arboTTS/releases/download/v3.0.0/arbotts_v3_nina_fp32.onnx.json",
    model_sha256: "27c8d32d25c6ac85aad9e924533ba3d2fde307f9ac380ec43b47f2027b312e68",
    config_sha256: "47c6130b488d67a73d9e3fe07c46f6909f8eb49973b1eb462b46d3a70474e456",
};

const OMAR: VoiceSpec = VoiceSpec {
    id: "omar",
    label: "ArboTTS Omar",
    model_file: "arbotts_v3_omar_fp32.onnx",
    config_file: "arbotts_v3_omar_fp32.onnx.json",
    model_url: "https://github.com/ARBO-TEAM/arboTTS/releases/download/v3.1.0/arbotts_v3_omar_fp32.onnx",
    config_url: "https://github.com/ARBO-TEAM/arboTTS/releases/download/v3.1.0/arbotts_v3_omar_fp32.onnx.json",
    model_sha256: "1eedc8adf9c65f6847a76e73b27c96d8c5c4377bd1e174df97fe920513427837",
    config_sha256: "5769b555c62bb40f27e24fffbda7f2ef87755c5cf4791ed2c343b9ca8fd2959d",
};

fn voice_spec(voice: &str) -> Result<VoiceSpec, String> {
    match voice.trim().to_lowercase().as_str() {
        "nina" => Ok(NINA),
        "omar" => Ok(OMAR),
        _ => Err("Suara ArboTTS tidak dikenal. Pilih Nina atau Omar.".to_string()),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArboTtsStatus {
    pub runtime_installed: bool,
    pub nina_installed: bool,
    pub omar_installed: bool,
    pub runtime_download_mb: u64,
    pub voice_download_mb: u64,
}

#[derive(Deserialize)]
pub struct ArboTtsPreviewRequest {
    pub voice: String,
    pub text: String,
    #[serde(default)]
    pub rate: Option<f64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArboTtsPreviewResult {
    pub voice: String,
    pub audio_base64: String,
    pub downloaded_runtime: bool,
    pub downloaded_voice: bool,
    pub elapsed_ms: u64,
}

struct ArboPaths {
    root: PathBuf,
    runtime_dir: PathBuf,
    piper_exe: PathBuf,
    runtime_marker: PathBuf,
    cache_dir: PathBuf,
}

impl ArboPaths {
    fn new(app: &AppHandle) -> Result<Self, String> {
        let root = app
            .path()
            .app_data_dir()
            .map_err(|e| format!("Folder data Studio Kita tidak bisa dibuka: {e}"))?
            .join("arbo-tts");
        let runtime_dir = root.join("runtime").join("piper");
        Ok(Self {
            piper_exe: runtime_dir.join("piper.exe"),
            runtime_marker: runtime_dir.join(".studio-kita-piper.sha256"),
            cache_dir: root.join("cache"),
            runtime_dir,
            root,
        })
    }

    fn voice_dir(&self, spec: VoiceSpec) -> PathBuf {
        self.root.join("voices").join(spec.id)
    }

    fn model_path(&self, spec: VoiceSpec) -> PathBuf {
        self.voice_dir(spec).join(spec.model_file)
    }

    fn config_path(&self, spec: VoiceSpec) -> PathBuf {
        self.voice_dir(spec).join(spec.config_file)
    }

    fn adapted_config_path(&self, spec: VoiceSpec) -> PathBuf {
        self.voice_dir(spec).join("piper-config.json")
    }

    fn voice_marker(&self, spec: VoiceSpec) -> PathBuf {
        self.voice_dir(spec).join(".studio-kita-voice.sha256")
    }
}

fn file_size(path: &Path) -> Option<u64> {
    fs::metadata(path).ok().map(|m| m.len())
}

fn marker_matches(path: &Path, expected: &str) -> bool {
    fs::read_to_string(path)
        .map(|raw| raw.trim().eq_ignore_ascii_case(expected))
        .unwrap_or(false)
}

fn runtime_installed(paths: &ArboPaths) -> bool {
    paths.piper_exe.is_file() && marker_matches(&paths.runtime_marker, PIPER_ZIP_SHA256)
}

fn voice_installed(paths: &ArboPaths, spec: VoiceSpec) -> bool {
    file_size(&paths.model_path(spec)) == Some(MODEL_BYTES)
        && paths.adapted_config_path(spec).is_file()
        && marker_matches(&paths.voice_marker(spec), spec.model_sha256)
}

#[tauri::command]
pub fn arbo_tts_status(app: AppHandle) -> Result<ArboTtsStatus, String> {
    let paths = ArboPaths::new(&app)?;
    Ok(ArboTtsStatus {
        runtime_installed: runtime_installed(&paths),
        nina_installed: voice_installed(&paths, NINA),
        omar_installed: voice_installed(&paths, OMAR),
        runtime_download_mb: 22,
        voice_download_mb: 61,
    })
}

fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(900))
        .user_agent("StudioKita/0.9.7 ArboTTS")
        .build()
        .map_err(|e| format!("Gagal menyiapkan koneksi unduhan ArboTTS: {e}"))
}

fn sha256_file(path: &Path) -> Result<String, String> {
    let mut file = fs::File::open(path)
        .map_err(|e| format!("File {} tidak bisa dibaca: {e}", path.display()))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 128 * 1024];
    loop {
        let n = file
            .read(&mut buf)
            .map_err(|e| format!("File {} gagal dibaca: {e}", path.display()))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}

/// Unduh satu file ke tujuan akhir secara atomik (.part lalu rename) dan
/// verifikasi ukuran + SHA-256. Mengembalikan true bila benar-benar unduh.
async fn download_verified(
    client: &reqwest::Client,
    url: &str,
    dest: &Path,
    expected_sha256: &str,
    expected_bytes: Option<u64>,
    label: &str,
) -> Result<bool, String> {
    if dest.is_file() {
        let size_ok = expected_bytes
            .map(|expected| file_size(dest) == Some(expected))
            .unwrap_or(true);
        if size_ok && sha256_file(dest)?.eq_ignore_ascii_case(expected_sha256) {
            return Ok(false);
        }
        let _ = fs::remove_file(dest);
    }
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Folder {label} tidak bisa dibuat: {e}"))?;
    }
    let part = dest.with_extension(format!(
        "{}.part-{}",
        dest.extension()
            .and_then(|e| e.to_str())
            .unwrap_or("download"),
        uuid::Uuid::new_v4()
    ));
    let result = async {
        let mut resp = client
            .get(url)
            .send()
            .await
            .map_err(|e| format!("Gagal mengunduh {label}. Periksa koneksi internetmu. ({e})"))?;
        if !resp.status().is_success() {
            return Err(format!(
                "Gagal mengunduh {label}: server menjawab {}. Coba lagi sebentar lagi.",
                resp.status()
            ));
        }
        let mut file = fs::File::create(&part)
            .map_err(|e| format!("File sementara {label} tidak bisa dibuat: {e}"))?;
        let mut hasher = Sha256::new();
        let mut written: u64 = 0;
        while let Some(chunk) = resp
            .chunk()
            .await
            .map_err(|e| format!("Unduhan {label} terputus: {e}. Coba lagi."))?
        {
            written += chunk.len() as u64;
            if let Some(expected) = expected_bytes {
                if written > expected {
                    return Err(format!(
                        "Unduhan {label} ukurannya tidak sesuai, jadi dibatalkan demi keamanan."
                    ));
                }
            }
            hasher.update(&chunk);
            file.write_all(&chunk)
                .map_err(|e| format!("Gagal menyimpan {label}: {e}"))?;
        }
        file.flush()
            .map_err(|e| format!("Gagal menyimpan {label}: {e}"))?;
        drop(file);
        if let Some(expected) = expected_bytes {
            if written != expected {
                return Err(format!(
                    "Unduhan {label} belum lengkap ({written} dari {expected} byte). Coba lagi."
                ));
            }
        }
        let digest = format!("{:x}", hasher.finalize());
        if !digest.eq_ignore_ascii_case(expected_sha256) {
            return Err(format!(
                "File {label} tidak lolos pemeriksaan keamanan (SHA-256 tidak cocok), jadi tidak dipasang."
            ));
        }
        fs::rename(&part, dest).map_err(|e| format!("Gagal memasang {label}: {e}"))?;
        Ok::<bool, String>(true)
    }
    .await;
    if result.is_err() {
        let _ = fs::remove_file(&part);
    }
    result
}

/// Jalur relatif aman di dalam zip runtime: hanya entri `piper/...` tanpa
/// komponen `..`/absolut. Mengembalikan jalur tujuan relatif tanpa prefix.
fn safe_runtime_entry(name: &str) -> Option<PathBuf> {
    let normalized = name.replace('\\', "/");
    let stripped = normalized.strip_prefix("piper/")?;
    if stripped.is_empty() {
        return None;
    }
    let mut out = PathBuf::new();
    for component in Path::new(stripped).components() {
        match component {
            Component::Normal(part) => out.push(part),
            _ => return None,
        }
    }
    if out.as_os_str().is_empty() {
        None
    } else {
        Some(out)
    }
}

fn extract_runtime(zip_path: &Path, runtime_dir: &Path) -> Result<(), String> {
    let parent = runtime_dir
        .parent()
        .ok_or_else(|| "Folder runtime ArboTTS tidak valid.".to_string())?;
    fs::create_dir_all(parent)
        .map_err(|e| format!("Folder runtime ArboTTS tidak bisa dibuat: {e}"))?;
    let tmp_dir = parent.join(format!(".piper-extract-{}", uuid::Uuid::new_v4()));
    let extract = (|| -> Result<(), String> {
        fs::create_dir_all(&tmp_dir)
            .map_err(|e| format!("Folder sementara runtime tidak bisa dibuat: {e}"))?;
        let file = fs::File::open(zip_path)
            .map_err(|e| format!("Paket mesin Piper tidak bisa dibuka: {e}"))?;
        let mut archive = zip::ZipArchive::new(file)
            .map_err(|e| format!("Paket mesin Piper rusak: {e}"))?;
        let mut total: u64 = 0;
        for i in 0..archive.len() {
            let mut entry = archive
                .by_index(i)
                .map_err(|e| format!("Paket mesin Piper rusak: {e}"))?;
            let Some(rel) = safe_runtime_entry(entry.name()) else {
                continue;
            };
            if entry.is_dir() {
                fs::create_dir_all(tmp_dir.join(rel))
                    .map_err(|e| format!("Gagal mengekstrak mesin Piper: {e}"))?;
                continue;
            }
            total += entry.size();
            if total > MAX_EXTRACT_BYTES {
                return Err("Paket mesin Piper terlalu besar, jadi dibatalkan.".to_string());
            }
            let dest = tmp_dir.join(rel);
            if let Some(dir) = dest.parent() {
                fs::create_dir_all(dir)
                    .map_err(|e| format!("Gagal mengekstrak mesin Piper: {e}"))?;
            }
            let mut out = fs::File::create(&dest)
                .map_err(|e| format!("Gagal mengekstrak mesin Piper: {e}"))?;
            std::io::copy(&mut entry, &mut out)
                .map_err(|e| format!("Gagal mengekstrak mesin Piper: {e}"))?;
        }
        if !tmp_dir.join("piper.exe").is_file() {
            return Err("Paket mesin Piper tidak berisi piper.exe.".to_string());
        }
        fs::write(tmp_dir.join(".studio-kita-piper.sha256"), PIPER_ZIP_SHA256)
            .map_err(|e| format!("Gagal menandai runtime Piper: {e}"))?;
        if runtime_dir.exists() {
            fs::remove_dir_all(runtime_dir)
                .map_err(|e| format!("Runtime Piper lama tidak bisa diganti: {e}"))?;
        }
        fs::rename(&tmp_dir, runtime_dir)
            .map_err(|e| format!("Gagal memasang mesin Piper: {e}"))?;
        Ok(())
    })();
    if extract.is_err() {
        let _ = fs::remove_dir_all(&tmp_dir);
    }
    extract
}

async fn ensure_runtime(
    client: &reqwest::Client,
    paths: &ArboPaths,
) -> Result<bool, String> {
    if runtime_installed(paths) {
        return Ok(false);
    }
    if !cfg!(target_os = "windows") {
        return Err(
            "Preview ArboTTS saat ini disiapkan untuk Windows. Di sistem ini suara Windows lama tetap dipakai."
                .to_string(),
        );
    }
    let zip_path = paths
        .root
        .join("downloads")
        .join(format!("piper_windows_amd64-{PIPER_VERSION}.zip"));
    let downloaded = download_verified(
        client,
        PIPER_URL,
        &zip_path,
        PIPER_ZIP_SHA256,
        Some(PIPER_ZIP_BYTES),
        "mesin Piper",
    )
    .await?;
    let zip_for_extract = zip_path.clone();
    let runtime_dir = paths.runtime_dir.clone();
    tokio::task::spawn_blocking(move || extract_runtime(&zip_for_extract, &runtime_dir))
        .await
        .map_err(|e| format!("Pemasangan mesin Piper terputus: {e}"))??;
    Ok(downloaded)
}

/// Buang kunci fonem multi-codepoint dari config agar Piper mau memuatnya.
fn adapt_config_value(config: &mut serde_json::Value) {
    if let Some(map) = config
        .get_mut("phoneme_id_map")
        .and_then(|v| v.as_object_mut())
    {
        map.retain(|key, _| key.chars().count() == 1);
    }
}

async fn ensure_voice(
    client: &reqwest::Client,
    paths: &ArboPaths,
    spec: VoiceSpec,
) -> Result<bool, String> {
    if voice_installed(paths, spec) {
        return Ok(false);
    }
    let model_path = paths.model_path(spec);
    let config_path = paths.config_path(spec);
    let downloaded_model = download_verified(
        client,
        spec.model_url,
        &model_path,
        spec.model_sha256,
        Some(MODEL_BYTES),
        spec.label,
    )
    .await?;
    let downloaded_config = download_verified(
        client,
        spec.config_url,
        &config_path,
        spec.config_sha256,
        None,
        &format!("konfigurasi {}", spec.label),
    )
    .await?;
    let raw = fs::read_to_string(&config_path)
        .map_err(|e| format!("Konfigurasi {} tidak bisa dibaca: {e}", spec.label))?;
    let mut config: serde_json::Value = serde_json::from_str(&raw)
        .map_err(|e| format!("Konfigurasi {} tidak valid: {e}", spec.label))?;
    adapt_config_value(&mut config);
    let adapted = serde_json::to_string(&config)
        .map_err(|e| format!("Konfigurasi {} gagal disiapkan: {e}", spec.label))?;
    fs::write(paths.adapted_config_path(spec), adapted)
        .map_err(|e| format!("Konfigurasi {} gagal disimpan: {e}", spec.label))?;
    fs::write(paths.voice_marker(spec), spec.model_sha256)
        .map_err(|e| format!("Penanda {} gagal disimpan: {e}", spec.label))?;
    Ok(downloaded_model || downloaded_config)
}

fn length_scale_for_rate(rate: f64) -> f64 {
    let safe_rate = if rate.is_finite() { rate } else { 1.0 }.clamp(0.65, 1.25);
    (1.0 / safe_rate).clamp(0.8, 1.55)
}

fn run_piper(
    paths: &ArboPaths,
    spec: VoiceSpec,
    text: &str,
    rate: f64,
    output_path: &Path,
) -> Result<(), String> {
    if let Some(parent) = output_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Folder cache preview tidak bisa dibuat: {e}"))?;
    }
    let mut command = Command::new(&paths.piper_exe);
    command
        .arg("--model")
        .arg(paths.model_path(spec))
        .arg("--config")
        .arg(paths.adapted_config_path(spec))
        .arg("--output_file")
        .arg(output_path)
        .arg("--length_scale")
        .arg(format!("{:.3}", length_scale_for_rate(rate)))
        .arg("--sentence_silence")
        .arg("0.25")
        .current_dir(&paths.runtime_dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = command
        .spawn()
        .map_err(|e| format!("Mesin Piper gagal dijalankan: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(text.as_bytes())
            .map_err(|e| format!("Teks preview gagal dikirim ke ArboTTS: {e}"))?;
    }
    let started = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {
                if started.elapsed() > Duration::from_secs(60) {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(
                        "Preview ArboTTS terlalu lama dibuat, jadi dihentikan. Coba lagi."
                            .to_string(),
                    );
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(e) => return Err(format!("Preview ArboTTS gagal dipantau: {e}")),
        }
    };
    let mut stderr = String::new();
    if let Some(mut pipe) = child.stderr.take() {
        let _ = pipe.read_to_string(&mut stderr);
    }
    if !status.success() || file_size(output_path).unwrap_or(0) < 1024 {
        let detail: String = stderr.trim().chars().take(300).collect();
        return Err(if detail.is_empty() {
            format!("Preview {} gagal dibuat. Coba lagi.", spec.label)
        } else {
            format!("Preview {} gagal dibuat: {detail}", spec.label)
        });
    }
    Ok(())
}

#[tauri::command]
pub async fn arbo_tts_preview(
    app: AppHandle,
    request: ArboTtsPreviewRequest,
) -> Result<ArboTtsPreviewResult, String> {
    let started = Instant::now();
    let spec = voice_spec(&request.voice)?;
    let text = request.text.trim().to_string();
    if text.is_empty() {
        return Err("Teks preview ArboTTS kosong.".to_string());
    }
    if text.chars().count() > MAX_TEXT_CHARS {
        return Err("Teks preview ArboTTS terlalu panjang.".to_string());
    }
    let rate = request.rate.unwrap_or(1.0);
    let _guard = ARBO_LOCK.lock().await;
    let paths = ArboPaths::new(&app)?;
    fs::create_dir_all(&paths.cache_dir)
        .map_err(|e| format!("Folder ArboTTS tidak bisa dibuat: {e}"))?;
    let client = http_client()?;
    let downloaded_runtime = ensure_runtime(&client, &paths).await?;
    let downloaded_voice = ensure_voice(&client, &paths, spec).await?;

    let cache_key = format!(
        "{:x}",
        Sha256::digest(format!("{}|{text}|{rate:.3}", spec.id).as_bytes())
    );
    let output_path = paths
        .cache_dir
        .join(format!("preview-{}-{cache_key}.wav", spec.id));
    if file_size(&output_path).unwrap_or(0) < 1024 {
        let paths_for_run = ArboPaths {
            root: paths.root.clone(),
            runtime_dir: paths.runtime_dir.clone(),
            piper_exe: paths.piper_exe.clone(),
            runtime_marker: paths.runtime_marker.clone(),
            cache_dir: paths.cache_dir.clone(),
        };
        let output_for_run = output_path.clone();
        let text_for_run = text.clone();
        tokio::task::spawn_blocking(move || {
            run_piper(&paths_for_run, spec, &text_for_run, rate, &output_for_run)
        })
        .await
        .map_err(|e| format!("Preview ArboTTS terputus: {e}"))??;
    }
    let audio = fs::read(&output_path)
        .map_err(|e| format!("Hasil preview ArboTTS tidak bisa dibaca: {e}"))?;
    Ok(ArboTtsPreviewResult {
        voice: spec.id.to_string(),
        audio_base64: BASE64.encode(audio),
        downloaded_runtime,
        downloaded_voice,
        elapsed_ms: started.elapsed().as_millis() as u64,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn voice_allowlist() {
        assert_eq!(voice_spec("nina").unwrap().id, "nina");
        assert_eq!(voice_spec(" OMAR ").unwrap().id, "omar");
        assert!(voice_spec("tutut").is_err());
    }

    #[test]
    fn rate_maps_to_length_scale() {
        assert!((length_scale_for_rate(1.0) - 1.0).abs() < 0.001);
        assert!(length_scale_for_rate(0.8) > 1.2);
        assert!(length_scale_for_rate(1.2) < 0.9);
        assert!((length_scale_for_rate(f64::NAN) - 1.0).abs() < 0.001);
    }

    #[test]
    fn config_drops_multi_codepoint_phonemes() {
        let mut config = serde_json::json!({
            "phoneme_id_map": {"a": [14], "aɪ": [161], "ŋ": [44]}
        });
        adapt_config_value(&mut config);
        let map = config["phoneme_id_map"].as_object().unwrap();
        assert!(map.contains_key("a"));
        assert!(map.contains_key("ŋ"));
        assert!(!map.contains_key("aɪ"));
    }

    #[test]
    fn runtime_zip_paths_are_safe() {
        assert_eq!(
            safe_runtime_entry("piper/piper.exe"),
            Some(PathBuf::from("piper.exe"))
        );
        assert_eq!(safe_runtime_entry("piper/../evil.exe"), None);
        assert_eq!(safe_runtime_entry("other/piper.exe"), None);
        assert_eq!(safe_runtime_entry("piper/"), None);
    }
}
