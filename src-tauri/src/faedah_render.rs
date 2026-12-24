// Studio Faedah — Editor final + verifikasi caption di Meja Kerja VPS.
//
// Akun Muse tetap mesin analisis/generate visual bersih; modul ini hanya
// menjalankan pipeline deterministik di VPS milik user (InstaBox): ambil
// segmen audio asli (yt-dlp publik biasa, tanpa cookies/login/DRM bypass)
// atau audio manual, pangkas jeda hening panjang, burn subtitle ASS persis
// kutipan yang disetujui + judul + kredit sumber, transisi intro/outro,
// loudnorm, MP4 H.264/AAC faststart ke Downloads/Studio Kita.
//
// Keamanan: semua teks/URL user dikirim sebagai file JSON yang diunggah ke
// folder kerja backend; skrip Python statis (faedah_script.py) membaca JSON
// itu dan menjalankan perintah eksternal sebagai daftar argumen, tidak
// pernah menginterpolasi input user ke shell. Nama file kerja dibuat
// backend sendiri. API key hanya diterima per panggilan, tidak disimpan.

use crate::vps_workbench::{
    clean_api_key, download_file, ensure_running, exec, http_client, load_source_bytes,
    source_extension, tail, upload_file, validate_machine_id, FONT_FILE, WORK_ROOT,
};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

const FAEDAH_SCRIPT: &str = include_str!("faedah_script.py");
const MAX_MANUAL_AUDIO_BYTES: usize = 200 * 1024 * 1024;
const TRANSITIONS: &[&str] = &[
    "none",
    "fade",
    "blur",
    "zoom",
    "reveal",
    "freeze",
    "slide",
    "dip-black",
    "dip-white",
    "light-sweep",
    "scale-pop",
];

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FaedahCue {
    pub text: String,
    pub start_sec: f64,
    pub end_sec: f64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FaedahRenderRequest {
    pub api_key: String,
    pub machine_id: String,
    #[serde(default)]
    pub visual_url: Option<String>,
    #[serde(default)]
    pub visual_path: Option<String>,
    #[serde(default)]
    pub visual_name: Option<String>,
    #[serde(default)]
    pub youtube_url: Option<String>,
    #[serde(default)]
    pub manual_audio_base64: Option<String>,
    #[serde(default)]
    pub manual_audio_name: Option<String>,
    pub start_sec: f64,
    pub end_sec: f64,
    pub quote: String,
    #[serde(default)]
    pub translation: Option<String>,
    #[serde(default)]
    pub cues: Vec<FaedahCue>,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub source_credit: String,
    pub ratio: String,
    #[serde(default)]
    pub font_family: String,
    #[serde(default)]
    pub support_font_family: String,
    #[serde(default)]
    pub accent_color: String,
    #[serde(default)]
    pub text_color: String,
    #[serde(default)]
    pub intro_transition: String,
    #[serde(default)]
    pub outro_transition: String,
    #[serde(default)]
    pub transition_duration_sec: f64,
    #[serde(default)]
    pub rights_confirmed: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FaedahRenderResult {
    pub output_path: String,
    pub output_name: String,
    pub size_bytes: u64,
    pub elapsed_ms: u64,
    pub log: String,
    pub final_duration_sec: f64,
    pub warnings: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FaedahVerifyCandidate {
    pub quote: String,
    pub start_sec: f64,
    pub end_sec: f64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FaedahVerifyRequest {
    pub api_key: String,
    pub machine_id: String,
    pub youtube_url: String,
    #[serde(default)]
    pub candidates: Vec<FaedahVerifyCandidate>,
}

#[derive(Serialize, Deserialize)]
pub struct FaedahVerifyResult {
    pub status: String,
    pub note: String,
}

fn ratio_dimensions(ratio: &str) -> Result<(u32, u32), String> {
    match ratio.trim() {
        "9:16" => Ok((1080, 1920)),
        "16:9" => Ok((1920, 1080)),
        "1:1" => Ok((1080, 1080)),
        "4:5" => Ok((1080, 1350)),
        "5:4" => Ok((1350, 1080)),
        "3:4" => Ok((1080, 1440)),
        "4:3" => Ok((1440, 1080)),
        "2:3" => Ok((1080, 1620)),
        "3:2" => Ok((1620, 1080)),
        "21:9" => Ok((1920, 824)),
        "9:21" => Ok((824, 1920)),
        _ => Err("Rasio video tidak dikenal. Pilih rasio dari daftar Studio Faedah.".to_string()),
    }
}

fn validate_transition(id: &str) -> Result<String, String> {
    let id = id.trim();
    if id.is_empty() {
        return Ok("none".to_string());
    }
    if TRANSITIONS.contains(&id) {
        Ok(id.to_string())
    } else {
        Err("Transisi tidak dikenal. Pilih transisi dari panel Transisi Intro/Outro.".to_string())
    }
}

fn validate_hex_color(value: &str, fallback: &str) -> Result<String, String> {
    let v = value.trim();
    if v.is_empty() {
        return Ok(fallback.to_string());
    }
    let valid = v.len() == 7
        && v.starts_with('#')
        && v[1..].chars().all(|c| c.is_ascii_hexdigit());
    if valid {
        Ok(v.to_uppercase())
    } else {
        Err("Warna subtitle tidak valid (harus format #RRGGBB).".to_string())
    }
}

/// Nama font aman untuk baris Style ASS (tanpa koma/baris baru/override).
fn sanitize_font(value: &str) -> String {
    let clean: String = value
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == ' ' || *c == '-')
        .take(64)
        .collect();
    let clean = clean.trim().to_string();
    if clean.is_empty() {
        "DejaVu Sans".to_string()
    } else {
        clean
    }
}

fn validate_timestamps(start: f64, end: f64) -> Result<(), String> {
    if !start.is_finite() || !end.is_finite() || start < 0.0 || end <= start || end > 21_600.0 {
        return Err(
            "Timestamp faedah tidak valid. Pastikan awal lebih kecil dari akhir dan di dalam durasi kajian."
                .to_string(),
        );
    }
    if end - start > 3_600.0 {
        return Err("Segmen faedah terlalu panjang (maksimal 60 menit). Pilih cuplikan yang lebih singkat.".to_string());
    }
    Ok(())
}

/// Hanya host YouTube resmi; skema http/https; tanpa kredensial di URL.
fn validate_youtube_url(raw: &str) -> Result<String, String> {
    let url = raw.trim();
    let parsed = url::Url::parse(url)
        .map_err(|_| "Link YouTube tidak valid. Tempel link kajian YouTube yang benar.".to_string())?;
    if parsed.scheme() != "https" && parsed.scheme() != "http" {
        return Err("Link YouTube harus memakai http/https.".to_string());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Link YouTube tidak boleh berisi nama pengguna/kata sandi.".to_string());
    }
    let host = parsed.host_str().unwrap_or("").to_ascii_lowercase();
    let allowed = host == "youtube.com"
        || host.ends_with(".youtube.com")
        || host == "youtu.be"
        || host.ends_with(".youtu.be");
    if !allowed {
        return Err("Link harus dari YouTube (youtube.com atau youtu.be).".to_string());
    }
    Ok(url.to_string())
}

fn optional_trimmed(value: &Option<String>) -> Option<String> {
    value
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .map(str::to_string)
}

fn capped_text(value: &str, max_chars: usize, label: &str) -> Result<String, String> {
    let v = value.trim();
    if v.chars().count() > max_chars {
        return Err(format!("{label} terlalu panjang (maksimal {max_chars} karakter)."));
    }
    Ok(v.to_string())
}

fn output_file_name(title: &str) -> String {
    let mut clean: String = title
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect();
    while clean.contains("--") {
        clean = clean.replace("--", "-");
    }
    let clean = clean.trim_matches('-');
    let stem: String = if clean.is_empty() {
        "faedah".to_string()
    } else {
        clean.chars().take(48).collect()
    };
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    format!("faedah-{stem}-{secs}.mp4")
}

/// Jalankan skrip Faedah di VPS: bangunkan mesin, siapkan alat, unggah
/// file kerja, jalankan mode, unduh file hasil bila diminta, lalu selalu
/// bersihkan folder kerja. Mengembalikan JSON hasil skrip + byte unduhan.
#[allow(clippy::too_many_arguments)]
async fn run_script_on_vps(
    client: &reqwest::Client,
    api_key: &str,
    machine_id: &str,
    mode: &str,
    job: &serde_json::Value,
    uploads: Vec<(String, Vec<u8>)>,
    download_name: Option<&str>,
    timeout_seconds: u64,
    log: &mut Vec<String>,
) -> Result<(serde_json::Value, Option<Vec<u8>>), String> {
    let job_id = uuid::Uuid::new_v4().simple().to_string();
    let job_dir = format!("{WORK_ROOT}/{job_id}");
    let result = run_script_inner(
        client,
        api_key,
        machine_id,
        mode,
        job,
        uploads,
        download_name,
        timeout_seconds,
        &job_dir,
        log,
    )
    .await;
    // Bersihkan folder kerja di VPS apa pun hasilnya (best-effort).
    let _ = exec(client, api_key, machine_id, &format!("rm -rf {job_dir}"), 60).await;
    result
}

#[allow(clippy::too_many_arguments)]
async fn run_script_inner(
    client: &reqwest::Client,
    api_key: &str,
    machine_id: &str,
    mode: &str,
    job: &serde_json::Value,
    uploads: Vec<(String, Vec<u8>)>,
    download_name: Option<&str>,
    timeout_seconds: u64,
    job_dir: &str,
    log: &mut Vec<String>,
) -> Result<(serde_json::Value, Option<Vec<u8>>), String> {
    ensure_running(client, api_key, machine_id, log).await?;

    // Siapkan folder kerja + FFmpeg/font/Python (yt-dlp dipasang skrip
    // sendiri sebagai paket pengguna bila belum ada).
    let setup = exec(
        client,
        api_key,
        machine_id,
        &format!(
            "mkdir -p {job_dir} && (command -v ffmpeg >/dev/null 2>&1 && command -v ffprobe >/dev/null 2>&1 && command -v python3 >/dev/null 2>&1 && test -f {FONT_FILE} || (sudo apt-get update -qq && sudo apt-get install -y -qq ffmpeg fonts-dejavu-core python3))"
        ),
        600,
    )
    .await?;
    if setup.exit_code != 0 {
        return Err(format!(
            "Gagal menyiapkan alat render di VPS. {}",
            tail(&setup.stderr, 300)
        ));
    }

    upload_file(
        client,
        api_key,
        machine_id,
        &format!("{job_dir}/faedah_script.py"),
        FAEDAH_SCRIPT.as_bytes().to_vec(),
    )
    .await?;
    upload_file(
        client,
        api_key,
        machine_id,
        &format!("{job_dir}/job.json"),
        serde_json::to_vec(job).unwrap_or_default(),
    )
    .await?;
    for (name, bytes) in uploads {
        log.push(format!(
            "Mengunggah {name} ke VPS ({:.1} MB)…",
            bytes.len() as f64 / 1_048_576.0
        ));
        upload_file(client, api_key, machine_id, &format!("{job_dir}/{name}"), bytes).await?;
    }

    // Perintah statis: mode dari daftar tetap backend, path folder kerja
    // dibuat backend; tidak ada input user di baris perintah ini.
    let run = exec(
        client,
        api_key,
        machine_id,
        &format!("cd {job_dir} && python3 faedah_script.py {mode} job.json"),
        timeout_seconds,
    )
    .await?;

    let mut result_json: Option<serde_json::Value> = None;
    let mut error_message: Option<String> = None;
    for line in run.stdout.lines() {
        if let Some(rest) = line.strip_prefix("FAEDAH_RESULT ") {
            result_json = serde_json::from_str(rest).ok();
        } else if let Some(rest) = line.strip_prefix("FAEDAH_ERROR ") {
            error_message = Some(rest.trim().to_string());
        }
    }
    if run.exit_code != 0 || result_json.is_none() {
        if let Some(message) = error_message {
            return Err(message);
        }
        let detail = if run.stderr.trim().is_empty() {
            tail(&run.stdout, 300)
        } else {
            tail(&run.stderr, 300)
        };
        return Err(format!("Proses di VPS gagal. {detail}"));
    }
    let result_json = result_json.unwrap_or(serde_json::Value::Null);

    let downloaded = match download_name {
        Some(name) => {
            log.push("Mengunduh hasil final dari VPS…".to_string());
            let bytes = download_file(client, api_key, machine_id, &format!("{job_dir}/{name}")).await?;
            if bytes.is_empty() {
                return Err("Hasil render final dari VPS kosong. Coba lagi.".to_string());
            }
            Some(bytes)
        }
        None => None,
    };
    Ok((result_json, downloaded))
}

#[tauri::command]
pub async fn faedah_render_final(
    app: AppHandle,
    request: FaedahRenderRequest,
) -> Result<FaedahRenderResult, String> {
    let started = Instant::now();
    let api_key = clean_api_key(&request.api_key)?;
    let machine_id = validate_machine_id(&request.machine_id)?;
    if !request.rights_confirmed {
        return Err(
            "Konfirmasi dulu bahwa kamu berhak memakai cuplikan kajian ini sebelum render final."
                .to_string(),
        );
    }
    validate_timestamps(request.start_sec, request.end_sec)?;
    let (width, height) = ratio_dimensions(&request.ratio)?;
    let intro = validate_transition(&request.intro_transition)?;
    let outro = validate_transition(&request.outro_transition)?;
    let transition_duration = if request.transition_duration_sec.is_finite()
        && request.transition_duration_sec > 0.0
    {
        request.transition_duration_sec.clamp(0.1, 2.0)
    } else {
        0.7
    };
    let accent = validate_hex_color(&request.accent_color, "#FFD54F")?;
    let text_color = validate_hex_color(&request.text_color, "#FFFFFF")?;
    let font = sanitize_font(&request.font_family);
    let support_font = sanitize_font(&request.support_font_family);
    let quote = capped_text(&request.quote, 2_000, "Kutipan faedah")?;
    let title = capped_text(&request.title, 200, "Judul faedah")?;
    let source_credit = capped_text(&request.source_credit, 300, "Kredit sumber")?;
    let translation = match optional_trimmed(&request.translation) {
        Some(v) => Some(capped_text(&v, 2_000, "Terjemahan")?),
        None => None,
    };
    if request.cues.len() > 200 {
        return Err("Terlalu banyak potongan subtitle (maksimal 200).".to_string());
    }
    let segment_len = request.end_sec - request.start_sec;
    let mut cues_json: Vec<serde_json::Value> = Vec::new();
    for cue in &request.cues {
        if !cue.start_sec.is_finite()
            || !cue.end_sec.is_finite()
            || cue.start_sec < 0.0
            || cue.end_sec <= cue.start_sec
            || cue.end_sec > segment_len + 5.0
        {
            return Err("Waktu potongan subtitle tidak valid untuk segmen faedah ini.".to_string());
        }
        let text = capped_text(&cue.text, 500, "Potongan subtitle")?;
        if !text.is_empty() {
            cues_json.push(serde_json::json!({
                "text": text,
                "startSec": cue.start_sec,
                "endSec": cue.end_sec,
            }));
        }
    }
    if cues_json.is_empty() && quote.is_empty() {
        return Err("Kutipan faedah masih kosong. Setujui faedah dulu sebelum render final.".to_string());
    }

    let youtube_url = match optional_trimmed(&request.youtube_url) {
        Some(v) => Some(validate_youtube_url(&v)?),
        None => None,
    };
    let mut warnings: Vec<String> = Vec::new();
    let mut uploads: Vec<(String, Vec<u8>)> = Vec::new();

    // Audio manual (cadangan) didahulukan bila diunggah.
    let manual_name = optional_trimmed(&request.manual_audio_name);
    let mut manual_file: Option<String> = None;
    if let Some(raw) = optional_trimmed(&request.manual_audio_base64) {
        let encoded = match raw.split_once("base64,") {
            Some((_, rest)) => rest.trim().to_string(),
            None => raw,
        };
        if encoded.len() > MAX_MANUAL_AUDIO_BYTES / 3 * 4 + 1024 {
            return Err("File audio manual terlalu besar (maksimal 200 MB).".to_string());
        }
        let bytes = BASE64
            .decode(encoded.as_bytes())
            .map_err(|_| "File audio manual tidak terbaca. Unggah ulang file audionya.".to_string())?;
        if bytes.is_empty() || bytes.len() > MAX_MANUAL_AUDIO_BYTES {
            return Err("File audio manual kosong atau terlalu besar (maksimal 200 MB).".to_string());
        }
        let _ = &manual_name; // nama asli hanya untuk UI; nama kerja dari backend
        uploads.push(("manual-audio.bin".to_string(), bytes));
        manual_file = Some("manual-audio.bin".to_string());
        if youtube_url.is_some() {
            warnings.push(
                "Audio manual dipakai menggantikan pengambilan otomatis dari YouTube.".to_string(),
            );
        }
    }
    if manual_file.is_none() && youtube_url.is_none() {
        return Err(
            "Sumber audio belum ada: isi link YouTube kajian atau unggah file audio manual."
                .to_string(),
        );
    }

    // Visual bersih hasil generate (file lokal didahulukan, lalu URL).
    let mut log: Vec<String> = Vec::new();
    log.push("Mengambil visual bersih…".to_string());
    let visual_bytes = load_source_bytes(
        request.visual_path.as_deref(),
        request.visual_url.as_deref(),
    )
    .await
    .map_err(|_| {
        "Visual bersih tidak ditemukan. Generate animasi dulu, atau simpan videonya dari panel Hasil lalu render ulang.".to_string()
    })?;
    let visual_ext = source_extension(
        request
            .visual_name
            .as_deref()
            .or(request.visual_path.as_deref()),
    );
    let visual_file = format!("visual.{visual_ext}");
    uploads.push((visual_file.clone(), visual_bytes));

    if !font.to_ascii_lowercase().contains("dejavu") {
        warnings.push(format!(
            "Font \"{font}\" belum terpasang di VPS; subtitle memakai font pengganti terdekat yang tersedia di VPS."
        ));
    }

    let output_name = output_file_name(&title);
    let job = serde_json::json!({
        "visualFile": visual_file,
        "manualAudioFile": manual_file,
        "youtubeUrl": youtube_url,
        "startSec": request.start_sec,
        "endSec": request.end_sec,
        "quote": quote,
        "translation": translation,
        "cues": cues_json,
        "title": title,
        "sourceCredit": source_credit,
        "width": width,
        "height": height,
        "fontFamily": font,
        "supportFontFamily": support_font,
        "accentColor": accent,
        "textColor": text_color,
        "introTransition": intro,
        "outroTransition": outro,
        "transitionDurationSec": transition_duration,
    });

    let client = http_client()?;
    let (result, downloaded) = run_script_on_vps(
        &client,
        &api_key,
        &machine_id,
        "render",
        &job,
        uploads,
        Some("final.mp4"),
        900,
        &mut log,
    )
    .await?;
    let output_bytes = downloaded
        .ok_or_else(|| "Hasil render final tidak terunduh dari VPS. Coba lagi.".to_string())?;

    if let Some(script_log) = result.get("log").and_then(|v| v.as_str()) {
        for line in script_log.lines() {
            if !line.trim().is_empty() {
                log.push(line.to_string());
            }
        }
    }
    if let Some(items) = result.get("warnings").and_then(|v| v.as_array()) {
        for item in items {
            if let Some(text) = item.as_str() {
                warnings.push(text.to_string());
            }
        }
    }
    let final_duration = result
        .get("finalDurationSec")
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0);

    let downloads = app
        .path()
        .download_dir()
        .map_err(|_| "Folder Downloads tidak ditemukan di komputer ini.".to_string())?;
    let out_dir: PathBuf = downloads.join("Studio Kita");
    tokio::fs::create_dir_all(&out_dir)
        .await
        .map_err(|e| format!("Gagal membuat folder Downloads/Studio Kita: {e}"))?;
    let out_path = out_dir.join(&output_name);
    tokio::fs::write(&out_path, &output_bytes)
        .await
        .map_err(|e| format!("Gagal menyimpan hasil render final: {e}"))?;
    log.push(format!("Hasil tersimpan: {}", out_path.display()));

    Ok(FaedahRenderResult {
        output_path: out_path.display().to_string(),
        output_name,
        size_bytes: output_bytes.len() as u64,
        elapsed_ms: started.elapsed().as_millis() as u64,
        log: log.join("\n"),
        final_duration_sec: final_duration,
        warnings,
    })
}

#[tauri::command]
pub async fn faedah_verify_captions(
    request: FaedahVerifyRequest,
) -> Result<Vec<FaedahVerifyResult>, String> {
    let api_key = clean_api_key(&request.api_key)?;
    let machine_id = validate_machine_id(&request.machine_id)?;
    let youtube_url = validate_youtube_url(&request.youtube_url)?;
    if request.candidates.is_empty() || request.candidates.len() > 20 {
        return Err("Kandidat faedah untuk diverifikasi harus 1–20 item.".to_string());
    }
    let mut candidates_json: Vec<serde_json::Value> = Vec::new();
    for candidate in &request.candidates {
        validate_timestamps(candidate.start_sec, candidate.end_sec)?;
        let quote = capped_text(&candidate.quote, 2_000, "Kutipan kandidat")?;
        candidates_json.push(serde_json::json!({
            "quote": quote,
            "startSec": candidate.start_sec,
            "endSec": candidate.end_sec,
        }));
    }
    let job = serde_json::json!({
        "youtubeUrl": youtube_url,
        "candidates": candidates_json,
    });
    let client = http_client()?;
    let mut log: Vec<String> = Vec::new();
    let (result, _) = run_script_on_vps(
        &client,
        &api_key,
        &machine_id,
        "verify",
        &job,
        Vec::new(),
        None,
        600,
        &mut log,
    )
    .await?;
    let mut results: Vec<FaedahVerifyResult> = serde_json::from_value(result).map_err(|_| {
        "Jawaban verifikasi caption dari VPS tidak dikenali. Anggap perlu cek manual.".to_string()
    })?;
    // Jaga urutan & jumlah sama dengan kandidat; status tak dikenal = manual.
    results.truncate(request.candidates.len());
    while results.len() < request.candidates.len() {
        results.push(FaedahVerifyResult {
            status: "manual".to_string(),
            note: "Verifikasi caption tidak lengkap; periksa kutipan secara manual.".to_string(),
        });
    }
    for item in &mut results {
        if item.status != "verified" && item.status != "partial" && item.status != "manual" {
            item.status = "manual".to_string();
        }
    }
    Ok(results)
}
