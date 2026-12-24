// Meja Kerja VPS — render/olah video hasil generate di mesin InstaBox
// milik user sendiri lewat API resmi InstaBox (https://api.instabox.sh).
//
// Pembagian peran: akun-akun Muse di Studio Kita tetap mesin generate-nya
// (gonta-ganti akun bebas); VPS hanya meja kerja yang menerima file video
// yang sudah jadi, mengolahnya dengan FFmpeg, lalu hasilnya diunduh ke
// folder Downloads/Studio Kita. Render TIDAK memakan kuota generate.
//
// Keamanan: API key hanya diterima per panggilan dari frontend dan tidak
// pernah ditulis ke log/file backend. Resep divalidasi dari daftar tetap.
// Teks user dikirim sebagai file teks (drawtext textfile, expansion=none)
// sehingga tidak pernah masuk ke perintah shell maupun sintaks drawtext.
// Nama file kerja di VPS dibuat backend sendiri (job id acak), bukan dari
// input user.

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

const API_BASE: &str = "https://api.instabox.sh";
pub(crate) const MAX_SOURCE_BYTES: u64 = 500 * 1024 * 1024;
pub(crate) const WORK_ROOT: &str = "/data/home/studio-kita-kerja";
pub(crate) const FONT_FILE: &str = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf";

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct VpsMachine {
    pub id: String,
    pub name: String,
    pub state: String,
    pub vcpus: Option<u64>,
    pub mem_mib: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VpsRenderResult {
    pub output_path: String,
    pub output_name: String,
    pub size_bytes: u64,
    pub elapsed_ms: u64,
    pub log: String,
}

#[derive(Deserialize)]
pub struct VpsRenderRequest {
    #[serde(rename = "apiKey")]
    pub api_key: String,
    #[serde(rename = "machineId")]
    pub machine_id: String,
    #[serde(rename = "sourceUrl", default)]
    pub source_url: Option<String>,
    #[serde(rename = "sourcePath", default)]
    pub source_path: Option<String>,
    #[serde(rename = "sourceName", default)]
    pub source_name: Option<String>,
    pub recipe: String,
    #[serde(default)]
    pub text: Option<String>,
}

pub(crate) fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| format!("Gagal menyiapkan koneksi internet: {e}"))
}

pub(crate) fn clean_api_key(api_key: &str) -> Result<String, String> {
    let key = api_key.trim();
    if key.is_empty() {
        return Err("API key InstaBox belum diisi. Tempel API key di panel Meja Kerja VPS dulu.".to_string());
    }
    Ok(key.to_string())
}

pub(crate) fn validate_machine_id(machine_id: &str) -> Result<String, String> {
    let id = machine_id.trim();
    let valid = id.len() > 2
        && id.starts_with("m_")
        && id[2..]
            .chars()
            .all(|c| c.is_ascii_lowercase() || ('2'..='7').contains(&c));
    if !valid {
        return Err("ID mesin VPS tidak valid. Uji koneksi lagi untuk memilih mesin.".to_string());
    }
    Ok(id.to_string())
}

/// Pesan error Bahasa Indonesia dari status HTTP API InstaBox.
/// Body error API tidak diteruskan mentah ke UI (bisa berisi detail teknis),
/// kecuali kode errornya yang aman.
fn api_error(status: reqwest::StatusCode, body: &serde_json::Value, konteks: &str) -> String {
    let code = body
        .get("error")
        .and_then(|e| e.get("code"))
        .and_then(|c| c.as_str())
        .unwrap_or("");
    match status.as_u16() {
        401 => "API key InstaBox salah atau sudah tidak berlaku. Periksa lagi API key di panel Meja Kerja VPS.".to_string(),
        403 => "API key tidak punya izin untuk tindakan ini. Buat API key dengan izin machines:read dan machines:write.".to_string(),
        404 => format!("{konteks}: tidak ditemukan di InstaBox (mesin mungkin sudah dihapus). Uji koneksi lagi untuk memilih mesin."),
        409 => format!("{konteks}: mesin sedang sibuk atau belum berjalan. Coba lagi sebentar lagi."),
        429 => "Terlalu banyak permintaan ke InstaBox. Tunggu sebentar lalu coba lagi.".to_string(),
        _ => {
            if code.is_empty() {
                format!("{konteks}: InstaBox menjawab error {status}. Coba lagi sebentar lagi.")
            } else {
                format!("{konteks}: InstaBox menjawab error {status} ({code}). Coba lagi sebentar lagi.")
            }
        }
    }
}

async fn api_json(
    client: &reqwest::Client,
    api_key: &str,
    method: reqwest::Method,
    path: &str,
    body: Option<serde_json::Value>,
    idempotency: bool,
    timeout: Duration,
    konteks: &str,
) -> Result<serde_json::Value, String> {
    let mut req = client
        .request(method, format!("{API_BASE}{path}"))
        .header("X-API-Key", api_key)
        .timeout(timeout);
    if idempotency {
        req = req.header("Idempotency-Key", uuid::Uuid::new_v4().to_string());
    }
    if let Some(body) = body {
        req = req.json(&body);
    }
    let resp = req
        .send()
        .await
        .map_err(|e| format!("{konteks}: gagal menghubungi InstaBox ({e}). Periksa koneksi internetmu."))?;
    let status = resp.status();
    let value: serde_json::Value = resp.json().await.unwrap_or(serde_json::Value::Null);
    if !status.is_success() {
        return Err(api_error(status, &value, konteks));
    }
    Ok(value)
}

fn parse_machine(value: &serde_json::Value) -> Option<VpsMachine> {
    let m = value.get("machine").unwrap_or(value);
    Some(VpsMachine {
        id: m.get("id")?.as_str()?.to_string(),
        name: m
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("(tanpa nama)")
            .to_string(),
        state: m
            .get("state")
            .and_then(|v| v.as_str())
            .unwrap_or("tidak diketahui")
            .to_string(),
        vcpus: m
            .get("spec")
            .and_then(|s| s.get("vcpus"))
            .and_then(|v| v.as_u64()),
        mem_mib: m
            .get("spec")
            .and_then(|s| s.get("memMiB"))
            .and_then(|v| v.as_u64()),
    })
}

#[tauri::command]
pub async fn vps_list_machines(api_key: String) -> Result<Vec<VpsMachine>, String> {
    let key = clean_api_key(&api_key)?;
    let client = http_client()?;
    let value = api_json(
        &client,
        &key,
        reqwest::Method::GET,
        "/v1/machines",
        None,
        false,
        Duration::from_secs(30),
        "Mengambil daftar mesin VPS",
    )
    .await?;
    let machines = value
        .get("machines")
        .and_then(|v| v.as_array())
        .map(|list| list.iter().filter_map(parse_machine).collect::<Vec<_>>())
        .unwrap_or_default();
    Ok(machines)
}

async fn get_machine(
    client: &reqwest::Client,
    api_key: &str,
    machine_id: &str,
) -> Result<(VpsMachine, bool), String> {
    let value = api_json(
        client,
        api_key,
        reqwest::Method::GET,
        &format!("/v1/machines/{machine_id}"),
        None,
        false,
        Duration::from_secs(30),
        "Memeriksa status mesin VPS",
    )
    .await?;
    let machine = parse_machine(&value)
        .ok_or_else(|| "Jawaban InstaBox tidak dikenali saat memeriksa mesin.".to_string())?;
    let ready = value
        .get("machine")
        .unwrap_or(&value)
        .get("runtime")
        .and_then(|r| r.get("ready"))
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    Ok((machine, ready))
}

/// Bangunkan mesin bila belum running, tunggu sampai siap (maks ~90 detik).
pub(crate) async fn ensure_running(
    client: &reqwest::Client,
    api_key: &str,
    machine_id: &str,
    log: &mut Vec<String>,
) -> Result<(), String> {
    let (machine, ready) = get_machine(client, api_key, machine_id).await?;
    if machine.state == "running" && ready {
        log.push(format!("Mesin {} sudah berjalan.", machine.name));
        return Ok(());
    }
    log.push(format!(
        "Mesin {} sedang {} — dibangunkan dulu…",
        machine.name, machine.state
    ));
    api_json(
        client,
        api_key,
        reqwest::Method::POST,
        &format!("/v1/machines/{machine_id}/resume"),
        Some(serde_json::json!({})),
        true,
        Duration::from_secs(30),
        "Membangunkan mesin VPS",
    )
    .await?;
    let deadline = Instant::now() + Duration::from_secs(90);
    loop {
        tokio::time::sleep(Duration::from_secs(3)).await;
        let (machine, ready) = get_machine(client, api_key, machine_id).await?;
        if machine.state == "running" && ready {
            log.push("Mesin VPS siap.".to_string());
            return Ok(());
        }
        if Instant::now() >= deadline {
            return Err(format!(
                "Mesin VPS belum siap setelah 90 detik (status terakhir: {}). Coba lagi sebentar lagi.",
                machine.state
            ));
        }
    }
}

pub(crate) struct ExecOutput {
    pub stdout: String,
    pub stderr: String,
    pub exit_code: i64,
}

pub(crate) async fn exec(
    client: &reqwest::Client,
    api_key: &str,
    machine_id: &str,
    cmd: &str,
    timeout_seconds: u64,
) -> Result<ExecOutput, String> {
    let value = api_json(
        client,
        api_key,
        reqwest::Method::POST,
        &format!("/v1/machines/{machine_id}/exec"),
        Some(serde_json::json!({ "cmd": cmd, "timeoutSeconds": timeout_seconds })),
        false,
        Duration::from_secs(timeout_seconds + 30),
        "Menjalankan perintah di VPS",
    )
    .await?;
    Ok(ExecOutput {
        stdout: value
            .get("stdout")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        stderr: value
            .get("stderr")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        exit_code: value
            .get("exitCode")
            .and_then(|v| v.as_i64())
            .unwrap_or(-1),
    })
}

pub(crate) async fn upload_file(
    client: &reqwest::Client,
    api_key: &str,
    machine_id: &str,
    remote_path: &str,
    bytes: Vec<u8>,
) -> Result<(), String> {
    let resp = client
        .put(format!("{API_BASE}/v1/machines/{machine_id}/files"))
        .header("X-API-Key", api_key)
        .query(&[("path", remote_path)])
        .header("Content-Type", "application/octet-stream")
        .timeout(Duration::from_secs(600))
        .body(bytes)
        .send()
        .await
        .map_err(|e| format!("Gagal mengunggah file ke VPS ({e}). Periksa koneksi internetmu."))?;
    let status = resp.status();
    if !status.is_success() {
        let value: serde_json::Value = resp.json().await.unwrap_or(serde_json::Value::Null);
        return Err(api_error(status, &value, "Mengunggah file ke VPS"));
    }
    Ok(())
}

pub(crate) async fn download_file(
    client: &reqwest::Client,
    api_key: &str,
    machine_id: &str,
    remote_path: &str,
) -> Result<Vec<u8>, String> {
    let mut resp = client
        .get(format!("{API_BASE}/v1/machines/{machine_id}/files/content"))
        .header("X-API-Key", api_key)
        .query(&[("path", remote_path)])
        .timeout(Duration::from_secs(600))
        .send()
        .await
        .map_err(|e| format!("Gagal mengunduh hasil dari VPS ({e}). Periksa koneksi internetmu."))?;
    let status = resp.status();
    if !status.is_success() {
        let value: serde_json::Value = resp.json().await.unwrap_or(serde_json::Value::Null);
        return Err(api_error(status, &value, "Mengunduh hasil dari VPS"));
    }
    let mut buf: Vec<u8> = Vec::new();
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("Unduhan hasil dari VPS terputus ({e}). Coba lagi."))?
    {
        buf.extend_from_slice(&chunk);
        if buf.len() as u64 > MAX_SOURCE_BYTES {
            return Err("Hasil render dari VPS terlalu besar (lebih dari 500 MB).".to_string());
        }
    }
    Ok(buf)
}

/// Ambil byte sumber: file lokal bila ada, selain itu unduh dari URL http/https.
async fn load_source(req: &VpsRenderRequest) -> Result<Vec<u8>, String> {
    load_source_bytes(req.source_path.as_deref(), req.source_url.as_deref()).await
}

/// Versi umum load_source untuk dipakai modul lain (Studio Faedah).
pub(crate) async fn load_source_bytes(
    source_path: Option<&str>,
    source_url: Option<&str>,
) -> Result<Vec<u8>, String> {
    if let Some(path) = source_path.map(str::trim).filter(|p| !p.is_empty()) {
        let meta = tokio::fs::metadata(path).await;
        if let Ok(meta) = meta {
            if meta.is_file() {
                if meta.len() > MAX_SOURCE_BYTES {
                    return Err(format!(
                        "File sumber terlalu besar ({:.0} MB, batas 500 MB).",
                        meta.len() as f64 / 1_048_576.0
                    ));
                }
                return tokio::fs::read(path)
                    .await
                    .map_err(|e| format!("Gagal membaca file sumber lokal: {e}"));
            }
        }
        // File lokal tidak ada: lanjut coba URL bila tersedia.
    }
    let url = source_url.map(str::trim).filter(|u| !u.is_empty())
        .ok_or_else(|| {
            "Video sumber tidak ditemukan (tidak ada file lokal maupun tautan).".to_string()
        })?;
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("Tautan video sumber tidak valid (harus http/https).".to_string());
    }
    let client = http_client()?;
    let mut resp = client
        .get(url)
        .timeout(Duration::from_secs(300))
        .send()
        .await
        .map_err(|e| format!("Gagal mengunduh video sumber ({e})."))?;
    if !resp.status().is_success() {
        return Err(format!(
            "Gagal mengunduh video sumber (server menjawab {}). Tautan mungkin sudah kedaluwarsa; coba simpan dulu videonya dari panel Hasil.",
            resp.status()
        ));
    }
    if let Some(len) = resp.content_length() {
        if len > MAX_SOURCE_BYTES {
            return Err(format!(
                "Video sumber terlalu besar ({:.0} MB, batas 500 MB).",
                len as f64 / 1_048_576.0
            ));
        }
    }
    let mut buf: Vec<u8> = Vec::new();
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("Unduhan video sumber terputus ({e}). Coba lagi."))?
    {
        buf.extend_from_slice(&chunk);
        if buf.len() as u64 > MAX_SOURCE_BYTES {
            return Err("Video sumber terlalu besar (lebih dari 500 MB).".to_string());
        }
    }
    if buf.is_empty() {
        return Err("Video sumber kosong (0 byte).".to_string());
    }
    Ok(buf)
}

/// Ekstensi aman untuk file sumber di VPS, dari nama sumber (daftar tetap).
pub(crate) fn source_extension(source_name: Option<&str>) -> &'static str {
    let name = source_name.unwrap_or("").to_lowercase();
    for ext in ["mp4", "webm", "mov", "m4v", "mkv", "avi"] {
        if name.ends_with(&format!(".{ext}")) {
            return match ext {
                "webm" => "webm",
                "mov" => "mov",
                "m4v" => "m4v",
                "mkv" => "mkv",
                "avi" => "avi",
                _ => "mp4",
            };
        }
    }
    "mp4"
}

/// Nama file hasil yang aman: batang nama sumber dibersihkan + resep + waktu.
fn output_file_name(source_name: Option<&str>, recipe: &str) -> String {
    let raw = source_name.unwrap_or("video");
    let base = raw.rsplit(['/', '\\']).next().unwrap_or("video");
    let stem = match base.rsplit_once('.') {
        Some((stem, _ext)) if !stem.is_empty() => stem,
        _ => base,
    };
    let mut clean: String = stem
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '-'
            }
        })
        .collect();
    while clean.contains("--") {
        clean = clean.replace("--", "-");
    }
    let clean = clean.trim_matches('-');
    let stem = if clean.is_empty() {
        "video".to_string()
    } else {
        clean.chars().take(48).collect()
    };
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let ext = if recipe == "cover" { "jpg" } else { "mp4" };
    format!("{stem}-{recipe}-{secs}.{ext}")
}

struct Recipe {
    id: &'static str,
    /// Perintah ffmpeg lengkap (input/output path sudah aman dari backend).
    command: String,
}

fn build_recipe(
    recipe_id: &str,
    input: &str,
    output: &str,
    text_file: &str,
) -> Result<Recipe, String> {
    let encode = "-c:v libx264 -preset medium -crf 20 -c:a aac -movflags +faststart";
    let command = match recipe_id {
        "rapikan" => format!(
            "ffmpeg -y -v error -i {input} -af loudnorm {encode} {output}"
        ),
        "teks" => format!(
            "ffmpeg -y -v error -i {input} -vf \"drawtext=fontfile={FONT_FILE}:textfile={text_file}:expansion=none:fontsize=h/18:fontcolor=white:borderw=3:bordercolor=black:x=(w-text_w)/2:y=h-text_h-48\" -af loudnorm {encode} {output}"
        ),
        "cover" => format!(
            "ffmpeg -y -v error -ss 1 -i {input} -frames:v 1 -q:v 2 {output} || ffmpeg -y -v error -i {input} -frames:v 1 -q:v 2 {output}"
        ),
        "rasio-916" | "rasio-169" | "rasio-11" => {
            let (w, h) = match recipe_id {
                "rasio-916" => (1080, 1920),
                "rasio-169" => (1920, 1080),
                _ => (1080, 1080),
            };
            format!(
                "ffmpeg -y -v error -i {input} -filter_complex \"[0:v]split[a][b];[a]scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},gblur=sigma=40[bg];[b]scale={w}:{h}:force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1[v]\" -map \"[v]\" -map \"0:a?\" -af loudnorm {encode} {output}"
            )
        }
        "kompres" => format!(
            "ffmpeg -y -v error -i {input} -vf \"scale=-2:'min(1280,ih)'\" -c:v libx264 -preset medium -crf 28 -c:a aac -b:a 96k -movflags +faststart {output}"
        ),
        _ => {
            return Err(
                "Resep render tidak dikenal. Pilih resep dari daftar di panel Meja Kerja VPS."
                    .to_string(),
            )
        }
    };
    Ok(Recipe {
        id: match recipe_id {
            "rapikan" => "rapikan",
            "teks" => "teks",
            "cover" => "cover",
            "rasio-916" => "rasio-916",
            "rasio-169" => "rasio-169",
            "rasio-11" => "rasio-11",
            _ => "kompres",
        },
        command,
    })
}

#[tauri::command]
pub async fn vps_render(
    app: AppHandle,
    request: VpsRenderRequest,
) -> Result<VpsRenderResult, String> {
    let started = Instant::now();
    let api_key = clean_api_key(&request.api_key)?;
    let machine_id = validate_machine_id(&request.machine_id)?;
    let mut log: Vec<String> = Vec::new();

    // Validasi resep + teks sebelum menyentuh jaringan.
    let job_id = uuid::Uuid::new_v4().simple().to_string();
    let job_dir = format!("{WORK_ROOT}/{job_id}");
    let input_name = format!("sumber.{}", source_extension(request.source_name.as_deref()));
    let input_path = format!("{job_dir}/{input_name}");
    let text_path = format!("{job_dir}/teks.txt");
    let output_name = output_file_name(request.source_name.as_deref(), &request.recipe);
    let remote_output = format!("{job_dir}/hasil.{}", if request.recipe == "cover" { "jpg" } else { "mp4" });
    let recipe = build_recipe(&request.recipe, &input_path, &remote_output, &text_path)?;
    let text = request
        .text
        .as_deref()
        .unwrap_or("")
        .trim()
        .chars()
        .take(80)
        .collect::<String>();
    if recipe.id == "teks" && text.is_empty() {
        return Err("Isi dulu teks yang mau ditempel di video.".to_string());
    }

    log.push("Mengambil video sumber…".to_string());
    let source_bytes = load_source(&request).await?;
    log.push(format!(
        "Video sumber siap ({:.1} MB).",
        source_bytes.len() as f64 / 1_048_576.0
    ));

    let client = http_client()?;
    let result = render_on_vps(
        &client,
        &api_key,
        &machine_id,
        &job_dir,
        &input_path,
        &text_path,
        &remote_output,
        &recipe,
        &text,
        source_bytes,
        &mut log,
    )
    .await;

    // Bersihkan folder kerja di VPS apa pun hasilnya (best-effort).
    let _ = exec(
        &client,
        &api_key,
        &machine_id,
        &format!("rm -rf {job_dir}"),
        60,
    )
    .await;

    let output_bytes = result?;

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
        .map_err(|e| format!("Gagal menyimpan hasil render: {e}"))?;
    log.push(format!("Hasil tersimpan: {}", out_path.display()));

    Ok(VpsRenderResult {
        output_path: out_path.display().to_string(),
        output_name,
        size_bytes: output_bytes.len() as u64,
        elapsed_ms: started.elapsed().as_millis() as u64,
        log: log.join("\n"),
    })
}

#[allow(clippy::too_many_arguments)]
async fn render_on_vps(
    client: &reqwest::Client,
    api_key: &str,
    machine_id: &str,
    job_dir: &str,
    input_path: &str,
    text_path: &str,
    remote_output: &str,
    recipe: &Recipe,
    text: &str,
    source_bytes: Vec<u8>,
    log: &mut Vec<String>,
) -> Result<Vec<u8>, String> {
    ensure_running(client, api_key, machine_id, log).await?;

    // Siapkan folder kerja + pastikan FFmpeg dan font tersedia (mesin baru
    // pun harus jalan; di mesin yang sudah disiapkan ini hanya pemeriksaan).
    let setup = exec(
        client,
        api_key,
        machine_id,
        &format!(
            "mkdir -p {job_dir} && (command -v ffmpeg >/dev/null 2>&1 && test -f {FONT_FILE} || (sudo apt-get update -qq && sudo apt-get install -y -qq ffmpeg fonts-dejavu-core))"
        ),
        600,
    )
    .await?;
    if setup.exit_code != 0 {
        return Err(format!(
            "Gagal menyiapkan FFmpeg di VPS. {}",
            tail(&setup.stderr, 300)
        ));
    }

    log.push("Mengunggah video ke VPS…".to_string());
    upload_file(client, api_key, machine_id, input_path, source_bytes).await?;
    if recipe.id == "teks" {
        upload_file(
            client,
            api_key,
            machine_id,
            text_path,
            text.as_bytes().to_vec(),
        )
        .await?;
    }

    log.push("Render berjalan di VPS…".to_string());
    let render = exec(client, api_key, machine_id, &recipe.command, 600).await?;
    if render.exit_code != 0 {
        let detail = if render.stderr.trim().is_empty() {
            tail(&render.stdout, 300)
        } else {
            tail(&render.stderr, 300)
        };
        return Err(format!(
            "Render di VPS gagal. Video sumber mungkin rusak atau formatnya tidak didukung. {detail}"
        ));
    }

    log.push("Mengunduh hasil dari VPS…".to_string());
    let bytes = download_file(client, api_key, machine_id, remote_output).await?;
    if bytes.is_empty() {
        return Err("Hasil render dari VPS kosong. Coba lagi.".to_string());
    }
    Ok(bytes)
}

pub(crate) fn tail(text: &str, max_chars: usize) -> String {
    let trimmed = text.trim();
    let count = trimmed.chars().count();
    if count <= max_chars {
        trimmed.to_string()
    } else {
        format!("…{}", trimmed.chars().skip(count - max_chars).collect::<String>())
    }
}
