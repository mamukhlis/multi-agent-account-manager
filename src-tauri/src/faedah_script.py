#!/usr/bin/env python3
"""Studio Faedah — pipeline Editor final di VPS (dijalankan backend Rust).

Semua teks/URL user dibaca dari file JSON yang diunggah backend; perintah
eksternal selalu dijalankan sebagai daftar argumen (subprocess), tidak pernah
diinterpolasi ke shell. Nama file kerja dibuat backend.

Mode:
  render <job.json>  -> final.mp4 di folder kerja + baris FAEDAH_RESULT
  verify <job.json>  -> verifikasi caption + baris FAEDAH_RESULT
"""
import difflib
import glob
import json
import math
import os
import re
import shutil
import subprocess
import sys
import unicodedata

LOG_LINES = []


def log(msg):
    LOG_LINES.append(str(msg))
    print("LOG " + str(msg), flush=True)


def run(args, timeout=900, check=True):
    """Jalankan perintah sebagai daftar argumen; kembalikan CompletedProcess."""
    proc = subprocess.run(
        args, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        text=True, timeout=timeout,
    )
    if check and proc.returncode != 0:
        tail = (proc.stderr or proc.stdout or "").strip()[-600:]
        raise RuntimeError(f"Perintah {args[0]} gagal: {tail}")
    return proc


def probe_duration(path):
    proc = run([
        "ffprobe", "-v", "error", "-show_entries", "format=duration",
        "-of", "json", path,
    ], timeout=120)
    data = json.loads(proc.stdout or "{}")
    return float(data.get("format", {}).get("duration") or 0.0)


def ensure_yt_dlp():
    """Pastikan yt-dlp tersedia; pasang versi pengguna bila belum ada."""
    found = shutil.which("yt-dlp")
    if found:
        return found
    local_bin = os.path.expanduser("~/.local/bin")
    candidate = os.path.join(local_bin, "yt-dlp")
    if os.path.exists(candidate):
        return candidate
    log("Memasang yt-dlp di VPS (sekali saja)…")
    for extra in ([], ["--break-system-packages"]):
        proc = run(
            [sys.executable, "-m", "pip", "install", "--user", "-q",
             "yt-dlp"] + extra,
            timeout=600, check=False,
        )
        if proc.returncode == 0 and os.path.exists(candidate):
            return candidate
    proc = run(["sudo", "apt-get", "install", "-y", "-qq", "yt-dlp"],
               timeout=600, check=False)
    found = shutil.which("yt-dlp")
    if found:
        return found
    raise RuntimeError(
        "yt-dlp tidak bisa dipasang di VPS. Unggah audio manual sebagai "
        "cadangan, atau coba lagi nanti."
    )


# ---------------------------------------------------------------- audio ----

def acquire_segment(cfg, work):
    """Hasilkan segment.wav berisi tepat potongan startSec-endSec."""
    start = float(cfg["startSec"])
    end = float(cfg["endSec"])
    segment = os.path.join(work, "segment.wav")
    manual = cfg.get("manualAudioFile")
    if manual:
        log("Memakai audio manual yang diunggah…")
        run([
            "ffmpeg", "-y", "-v", "error",
            "-ss", f"{start:.3f}", "-to", f"{end:.3f}",
            "-i", os.path.join(work, manual),
            "-vn", "-ac", "2", "-ar", "48000", segment,
        ], timeout=600)
        return segment
    url = cfg.get("youtubeUrl")
    if not url:
        raise RuntimeError(
            "Tidak ada sumber audio: isi link YouTube atau unggah audio manual."
        )
    yt = ensure_yt_dlp()
    log("Mengambil segmen audio asli dari YouTube…")
    # Unduh publik biasa saja: tanpa cookies/login, tanpa melewati DRM atau
    # pembatasan akses. Hanya rentang timestamp terpilih yang diambil.
    proc = run([
        yt, "--no-playlist", "--no-warnings",
        "-f", "bestaudio/best",
        "--download-sections", f"*{start:.3f}-{end:.3f}",
        "--force-keyframes-at-cuts",
        "-x", "--audio-format", "wav",
        "-o", os.path.join(work, "segment.%(ext)s"),
        url,
    ], timeout=900, check=False)
    if proc.returncode != 0 or not os.path.exists(segment):
        raise RuntimeError(
            "Audio YouTube tidak dapat diambil (video mungkin privat, "
            "dibatasi umur/login, atau tidak tersedia). Unggah file audio "
            "manual sebagai cadangan; faedah dan storyboard tidak hilang."
        )
    return segment


def detect_silences(path):
    proc = run([
        "ffmpeg", "-v", "info", "-i", path,
        "-af", "silencedetect=noise=-35dB:d=0.9",
        "-f", "null", "-",
    ], timeout=600, check=False)
    text = proc.stderr or ""
    starts = [float(x) for x in re.findall(r"silence_start: ([\d.]+)", text)]
    ends = [float(x) for x in re.findall(r"silence_end: ([\d.]+)", text)]
    pairs = []
    for i, s in enumerate(starts):
        e = ends[i] if i < len(ends) else None
        pairs.append((s, e))
    return pairs


def plan_silence_trim(duration, silences):
    """Kembalikan (keep_intervals, removed_intervals).

    Hanya hening > 0,9 detik yang dipangkas, menyisakan ~0,35 detik napas.
    Batas potong selalu di dalam hening, tidak pernah di tengah kata.
    """
    removed = []
    for s, e in silences:
        e = duration if e is None else e
        if e - s <= 0.9:
            continue
        if s <= 0.05:  # hening di awal: sisakan 0,35 dtk sebelum kata
            cut = (0.0, max(0.0, e - 0.35))
        elif e >= duration - 0.05:  # hening di akhir
            cut = (min(duration, s + 0.35), duration)
        else:  # hening di tengah: sisakan 0,35 dtk total
            cut = (s + 0.175, e - 0.175)
        if cut[1] - cut[0] > 0.05:
            removed.append(cut)
    removed.sort()
    keep = []
    pos = 0.0
    for s, e in removed:
        if s > pos:
            keep.append((pos, s))
        pos = max(pos, e)
    if pos < duration:
        keep.append((pos, duration))
    if not keep:
        keep = [(0.0, duration)]
        removed = []
    return keep, removed


def remap_time(t, removed):
    """Petakan waktu lama (relatif segmen) ke waktu sesudah pemangkasan."""
    shift = 0.0
    for s, e in removed:
        if t >= e:
            shift += e - s
        elif t > s:
            return s - shift
        else:
            break
    return max(0.0, t - shift)


def trim_audio(segment, work, keep):
    out = os.path.join(work, "audio-trim.wav")
    if len(keep) == 1 and keep[0][0] <= 0.01:
        run(["ffmpeg", "-y", "-v", "error", "-i", segment,
             "-t", f"{keep[0][1]:.3f}", "-ac", "2", "-ar", "48000", out],
            timeout=600)
        return out
    parts = []
    labels = []
    for i, (s, e) in enumerate(keep):
        parts.append(
            f"[0:a]atrim=start={s:.3f}:end={e:.3f},asetpts=N/SR/TB[a{i}]")
        labels.append(f"[a{i}]")
    graph = ";".join(parts) + ";" + "".join(labels) + \
        f"concat=n={len(keep)}:v=0:a=1[aout]"
    run(["ffmpeg", "-y", "-v", "error", "-i", segment,
         "-filter_complex", graph, "-map", "[aout]",
         "-ac", "2", "-ar", "48000", out], timeout=600)
    return out


# ------------------------------------------------------------------ ASS ----

def ass_color(hex_color):
    h = hex_color.lstrip("#")
    r, g, b = h[0:2], h[2:4], h[4:6]
    return f"&H00{b}{g}{r}".upper()


def ass_escape(text):
    text = str(text).replace("\r\n", "\n").replace("\r", "\n")
    text = text.replace("\\", "\\\\").replace("{", "\\{").replace("}", "\\}")
    return text.replace("\n", "\\N")


def ass_time(t):
    t = max(0.0, t)
    h = int(t // 3600)
    m = int((t % 3600) // 60)
    s = t % 60
    return f"{h}:{m:02d}:{s:05.2f}"


def build_ass(cfg, cues, duration, width, height):
    font = cfg.get("fontFamily") or "DejaVu Sans"
    support = cfg.get("supportFontFamily") or font
    text_color = ass_color(cfg.get("textColor") or "#FFFFFF")
    accent = ass_color(cfg.get("accentColor") or "#FFD54F")
    sub_size = max(28, int(height * 0.040))
    title_size = max(34, int(height * 0.048))
    credit_size = max(20, int(height * 0.024))
    margin_x = int(width * 0.07)
    lines = [
        "[Script Info]",
        "ScriptType: v4.00+",
        f"PlayResX: {width}",
        f"PlayResY: {height}",
        "WrapStyle: 0",
        "ScaledBorderAndShadow: yes",
        "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, "
        "OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, "
        "ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, "
        "Alignment, MarginL, MarginR, MarginV, Encoding",
        f"Style: Subtitle,{font},{sub_size},{text_color},{accent},"
        f"&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,3,1,2,"
        f"{margin_x},{margin_x},{int(height * 0.085)},1",
        f"Style: Title,{font},{title_size},{text_color},{accent},"
        f"&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,3,1,8,"
        f"{margin_x},{margin_x},{int(height * 0.045)},1",
        f"Style: Credit,{support},{credit_size},{accent},{accent},"
        f"&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,2,1,8,"
        f"{margin_x},{margin_x},{int(height * 0.115)},1",
        "",
        "[Events]",
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, "
        "MarginV, Effect, Text",
    ]
    title = (cfg.get("title") or "").strip()
    if title:
        lines.append(
            f"Dialogue: 1,{ass_time(0)},{ass_time(min(4.5, duration))},"
            f"Title,,0,0,0,,{ass_escape(title)}")
    credit = (cfg.get("sourceCredit") or "").strip()
    if credit:
        lines.append(
            f"Dialogue: 1,{ass_time(0)},{ass_time(duration)},"
            f"Credit,,0,0,0,,{ass_escape(credit)}")
    translation = (cfg.get("translation") or "").strip()
    trans_size = max(22, int(sub_size * 0.72))
    for cue in cues:
        text = ass_escape(cue["text"])
        if translation and len(cues) == 1:
            text += (f"\\N{{\\fs{trans_size}\\c{accent}}}"
                     f"{ass_escape(translation)}")
        lines.append(
            f"Dialogue: 0,{ass_time(cue['start'])},{ass_time(cue['end'])},"
            f"Subtitle,,0,0,0,,{text}")
    if translation and len(cues) > 1:
        # Terjemahan utuh tampil sebagai baris kedua di bawah subtitle
        # selama keseluruhan segmen, ukuran lebih kecil.
        lines.append(
            f"Dialogue: 0,{ass_time(cues[0]['start'])},"
            f"{ass_time(cues[-1]['end'])},Subtitle,,0,0,"
            f"{int(height * 0.028)},,"
            f"{{\\fs{trans_size}\\c{accent}}}{ass_escape(translation)}")
    return "\n".join(lines) + "\n"


# ------------------------------------------------------------ transitions --

def transition_graph(kind, is_intro, dur, total, width, height, src, dst, n):
    """Kembalikan daftar potongan filter_complex dari label src ke dst."""
    d = max(0.1, dur)
    if kind == "none" or total <= d:
        return [f"[{src}]null[{dst}]"]
    # Kemajuan 0..1 selama jendela transisi (ekspresi FFmpeg memakai t).
    if is_intro:
        prog = f"min(1,max(0,t/{d:.3f}))"
        start = 0.0
    else:
        prog = f"min(1,max(0,(t-{total - d:.3f})/{d:.3f}))"
        start = total - d
    if kind in ("fade", "dip-black"):
        fade = (f"fade=t=in:st=0:d={d:.3f}" if is_intro
                else f"fade=t=out:st={start:.3f}:d={d:.3f}")
        return [f"[{src}]{fade}[{dst}]"]
    if kind == "dip-white":
        fade = (f"fade=t=in:st=0:d={d:.3f}:color=white" if is_intro
                else f"fade=t=out:st={start:.3f}:d={d:.3f}:color=white")
        return [f"[{src}]{fade}[{dst}]"]
    if kind == "blur":
        # Salinan buram di atas video; opasitasnya memudar masuk/keluar.
        if is_intro:
            alpha = f"fade=t=out:st=0:d={d:.3f}:alpha=1"
        else:
            alpha = f"fade=t=in:st={start:.3f}:d={d:.3f}:alpha=1"
        return [
            f"[{src}]split[base{n}][blur{n}]",
            f"[blur{n}]gblur=sigma=32,format=yuva420p,{alpha}[bl{n}]",
            f"[base{n}][bl{n}]overlay=0:0[{dst}]",
        ]
    if kind == "freeze":
        if is_intro:
            return [
                f"[{src}]split[base{n}][fr{n}]",
                f"[fr{n}]trim=end_frame=1,setpts=PTS-STARTPTS,"
                f"tpad=stop_mode=clone:stop_duration={d:.3f},"
                f"trim=duration={d:.3f},format=yuva420p,"
                f"fade=t=out:st={max(0.0, d - 0.15):.3f}:d=0.15:alpha=1"
                f"[frz{n}]",
                f"[base{n}][frz{n}]overlay=0:0:enable='between(t,0,{d:.3f})'"
                f"[{dst}]",
            ]
        return [
            f"[{src}]split[base{n}][fr{n}]",
            f"[fr{n}]trim=start={max(0.0, total - d - 0.05):.3f}:"
            f"end={total:.3f},setpts=PTS-STARTPTS,"
            f"tpad=stop_mode=clone:stop_duration={d:.3f},"
            f"trim=duration={d:.3f},setpts=PTS+{start:.3f}/TB[frz{n}]",
            f"[base{n}][frz{n}]overlay=0:0:enable='gte(t,{start:.3f})'"
            f"[{dst}]",
        ]
    if kind in ("zoom", "scale-pop"):
        # zoompan menjaga ukuran keluaran tetap (scale eval=frame yang
        # mengubah dimensi memicu reinisialisasi graph dan gagal).
        frames = max(1.0, d * 30)
        if is_intro:
            zprog = f"min(1,on/{frames:.1f})"
        else:
            zprog = (f"min(1,max(0,(on-{(total - d) * 30:.1f})/"
                     f"{frames:.1f}))")
        if kind == "zoom":
            zoom = (f"(1.16-0.16*({zprog}))" if is_intro
                    else f"(1+0.16*({zprog}))")
            extra = ""
        else:  # scale-pop: zoom cepat + fade, terasa "muncul"
            zoom = (f"(1+0.14*(1-({zprog}))*(1-({zprog})))" if is_intro
                    else f"(1+0.10*({zprog}))")
            extra = (f",fade=t=in:st=0:d={d:.3f}" if is_intro
                     else f",fade=t=out:st={start:.3f}:d={d:.3f}")
        return [
            f"[{src}]zoompan=z='{zoom}':x='iw/2-(iw/zoom/2)':"
            f"y='ih/2-(ih/zoom/2)':d=1:s={width}x{height}:fps=30"
            f"{extra}[{dst}]"
        ]
    if kind == "reveal":
        # Tirai hitam kiri-kanan menyusut/membesar (drawbox per frame).
        bar = (f"({width}/2)*(1-({prog}))" if is_intro
               else f"({width}/2)*({prog})")
        return [
            f"[{src}]drawbox=x=0:y=0:w='max(0,{bar})':h={height}:"
            f"color=black:t=fill,"
            f"drawbox=x='{width}-max(0,{bar})':y=0:w='max(0,{bar})':"
            f"h={height}:color=black:t=fill[{dst}]"
        ]
    if kind == "slide":
        offset = (f"{width}*(1-({prog}))" if is_intro
                  else f"{width}*({prog})")
        return [
            f"[{src}]pad={2 * width}:{height}:{width}:0:black,"
            f"crop={width}:{height}:x='{offset}':y=0[{dst}]"
        ]
    if kind == "light-sweep":
        sweep_prog = prog
        return [
            f"[{src}]drawbox=x='-{width * 0.35:.0f}+"
            f"{width * 1.7:.0f}*({sweep_prog})':y=0:"
            f"w={int(width * 0.28)}:h={height}:color=white@0.32:t=fill:"
            f"enable='between(t,{start:.3f},{start + d:.3f})'[{dst}]"
        ]
    return [f"[{src}]null[{dst}]"]


# ---------------------------------------------------------------- render ---

def do_render(cfg, work):
    warnings = []
    width = int(cfg["width"])
    height = int(cfg["height"])
    segment = acquire_segment(cfg, work)
    seg_dur = probe_duration(segment)
    if seg_dur <= 0.2:
        raise RuntimeError("Audio segmen kosong atau terlalu pendek.")
    log(f"Audio segmen siap ({seg_dur:.1f} detik).")

    silences = detect_silences(segment)
    keep, removed = plan_silence_trim(seg_dur, silences)
    audio = trim_audio(segment, work, keep)
    audio_dur = probe_duration(audio)
    trimmed = seg_dur - audio_dur
    if trimmed > 0.1:
        log(f"Jeda hening panjang dipangkas {trimmed:.1f} detik "
            f"(durasi akhir {audio_dur:.1f} detik).")
    else:
        log("Tidak ada jeda hening panjang yang perlu dipangkas.")

    # Cue subtitle: waktu relatif awal segmen -> sesudah pemangkasan.
    raw_cues = cfg.get("cues") or []
    cues = []
    for cue in raw_cues:
        s = remap_time(float(cue["startSec"]), removed)
        e = remap_time(float(cue["endSec"]), removed)
        text = str(cue.get("text") or "").strip()
        if not text:
            continue
        e = min(max(e, s + 0.3), audio_dur)
        s = min(s, max(0.0, e - 0.3))
        cues.append({"text": text, "start": s, "end": e})
    if not cues and (cfg.get("quote") or "").strip():
        cues = [{"text": cfg["quote"].strip(), "start": 0.0,
                 "end": audio_dur}]
    cues.sort(key=lambda c: c["start"])

    ass_path = os.path.join(work, "subtitle.ass")
    with open(ass_path, "w", encoding="utf-8") as fh:
        fh.write(build_ass(cfg, cues, audio_dur, width, height))

    visual = os.path.join(work, cfg["visualFile"])
    visual_dur = probe_duration(visual)
    if visual_dur <= 0:
        raise RuntimeError("Video visual bersih tidak terbaca.")
    mismatch = abs(visual_dur - audio_dur) / audio_dur if audio_dur else 0
    if mismatch > 0.35:
        warnings.append(
            f"Durasi visual ({visual_dur:.1f} dtk) berbeda lebih dari 35% "
            f"dari audio ({audio_dur:.1f} dtk). Render tetap jalan, tetapi "
            "sebaiknya generate ulang visual yang lebih pas.")
    speed = visual_dur / audio_dur if audio_dur else 1.0
    speed = min(1.33, max(0.75, speed))
    adjusted = visual_dur / speed
    gap = audio_dur - adjusted
    loop_visual = gap > 3.0
    if gap > 0.05 and not loop_visual:
        log(f"Visual lebih pendek; frame akhir ditahan {gap:.1f} detik.")
    if loop_visual:
        warnings.append(
            "Visual jauh lebih pendek dari audio; visual diulang agar "
            "menutupi durasi audio.")
    if adjusted > audio_dur + 0.05:
        log("Visual lebih panjang; ekornya dipotong sesudah penyesuaian "
            "kecepatan.")

    # Rantai visual: kecepatan -> rasio latar buram -> subtitle -> transisi.
    tpad = ""
    if 0.05 < gap <= 3.0:
        tpad = f",tpad=stop_mode=clone:stop_duration={gap:.3f}"
    graph = [
        f"[0:v]setpts=PTS/{speed:.4f},fps=30{tpad},"
        f"trim=duration={audio_dur:.3f},setpts=PTS-STARTPTS,split[va][vb]",
        f"[va]scale={width}:{height}:force_original_aspect_ratio=increase,"
        f"crop={width}:{height},gblur=sigma=40,eq=brightness=-0.08[bg]",
        f"[vb]scale={width}:{height}:force_original_aspect_ratio=decrease"
        f"[fg]",
        "[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1,format=yuv420p[vfit]",
        f"[vfit]ass={ass_path}[vsub]",
    ]
    trans_dur = float(cfg.get("transitionDurationSec") or 0.7)
    graph += transition_graph(cfg.get("introTransition") or "none", True,
                              trans_dur, audio_dur, width, height,
                              "vsub", "vintro", 1)
    graph += transition_graph(cfg.get("outroTransition") or "none", False,
                              trans_dur, audio_dur, width, height,
                              "vintro", "vout", 2)
    graph.append(
        "[1:a]loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000[aout]")

    visual_args = []
    if loop_visual:
        visual_args = ["-stream_loop", "-1"]
    out_path = os.path.join(work, "final.mp4")
    log("Render final berjalan di VPS…")
    run([
        "ffmpeg", "-y", "-v", "error",
        *visual_args, "-i", visual,
        "-i", audio,
        "-filter_complex", ";".join(graph),
        "-map", "[vout]", "-map", "[aout]",
        "-t", f"{audio_dur:.3f}",
        "-c:v", "libx264", "-preset", "medium", "-crf", "20",
        "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "160k",
        "-movflags", "+faststart",
        out_path,
    ], timeout=1200)
    final_dur = probe_duration(out_path)
    if final_dur <= 0 or not os.path.exists(out_path):
        raise RuntimeError("Hasil render final kosong.")
    log(f"Render final selesai ({final_dur:.1f} detik).")
    return {
        "finalDurationSec": round(final_dur, 3),
        "warnings": warnings,
        "log": "\n".join(LOG_LINES),
    }


# ---------------------------------------------------------------- verify ---

def normalize_text(text):
    text = unicodedata.normalize("NFKD", str(text).lower())
    text = "".join(c for c in text if not unicodedata.combining(c))
    text = re.sub(r"[^a-z0-9\s]", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def parse_caption_file(path):
    with open(path, "r", encoding="utf-8", errors="replace") as fh:
        raw = fh.read()
    cues = []
    pattern = re.compile(
        r"(\d{1,2}):(\d{2}):(\d{2})[.,](\d{3})\s*-->\s*"
        r"(\d{1,2}):(\d{2}):(\d{2})[.,](\d{3})")
    lines = raw.splitlines()
    i = 0
    while i < len(lines):
        m = pattern.search(lines[i])
        if not m:
            i += 1
            continue
        g = [int(x) for x in m.groups()]
        start = g[0] * 3600 + g[1] * 60 + g[2] + g[3] / 1000
        end = g[4] * 3600 + g[5] * 60 + g[6] + g[7] / 1000
        i += 1
        text_parts = []
        while i < len(lines) and lines[i].strip():
            text_parts.append(re.sub(r"<[^>]+>", "", lines[i]))
            i += 1
        text = normalize_text(" ".join(text_parts))
        if text:
            cues.append({"start": start, "end": end, "text": text})
    return cues


def do_verify(cfg, work):
    candidates = cfg.get("candidates") or []
    manual = {
        "status": "manual",
        "note": "Caption publik tidak tersedia untuk video ini; periksa "
                "kutipan dan timestamp secara manual sebelum menyetujui.",
    }
    try:
        yt = ensure_yt_dlp()
    except RuntimeError:
        return [dict(manual) for _ in candidates]
    proc = run([
        yt, "--no-playlist", "--no-warnings", "--skip-download",
        "--write-subs", "--write-auto-subs",
        "--sub-langs", "id.*,en.*",
        "--sub-format", "vtt/srt/best",
        "-o", os.path.join(work, "subs.%(ext)s"),
        cfg["youtubeUrl"],
    ], timeout=600, check=False)
    files = [f for f in glob.glob(os.path.join(work, "subs.*"))
             if f.endswith((".vtt", ".srt"))]
    if proc.returncode != 0 or not files:
        return [dict(manual) for _ in candidates]
    # Utamakan caption manual Bahasa Indonesia, lalu otomatis id, lalu en.
    def rank(path):
        name = os.path.basename(path).lower()
        score = 0
        if ".id" in name:
            score -= 4
        if "auto" in name:
            score += 1
        return score
    files.sort(key=rank)
    cues = []
    for path in files:
        cues = parse_caption_file(path)
        if cues:
            break
    if not cues:
        return [dict(manual) for _ in candidates]
    results = []
    for cand in candidates:
        quote = normalize_text(cand.get("quote") or "")
        start = float(cand.get("startSec") or 0)
        end = float(cand.get("endSec") or 0)
        window = " ".join(
            c["text"] for c in cues
            if c["end"] >= start - 2 and c["start"] <= end + 2)
        if not quote or not window:
            results.append({
                "status": "manual",
                "note": "Caption ada, tetapi tidak mencakup rentang "
                        "timestamp kandidat ini; periksa manual.",
            })
            continue
        tokens = quote.split()
        window_tokens = window.split()
        remaining = list(window_tokens)
        hit = 0
        for tok in tokens:
            if tok in remaining:
                remaining.remove(tok)
                hit += 1
        coverage = hit / len(tokens) if tokens else 0
        ratio = difflib.SequenceMatcher(None, quote, window).ratio()
        if quote in window or coverage >= 0.9:
            results.append({
                "status": "verified",
                "note": "Kutipan cocok dengan caption publik pada rentang "
                        "timestamp kandidat.",
            })
        elif coverage >= 0.5 or ratio >= 0.45:
            results.append({
                "status": "partial",
                "note": "Sebagian kutipan cocok dengan caption publik; "
                        "periksa kata yang berbeda sebelum menyetujui.",
            })
        else:
            results.append({
                "status": "manual",
                "note": "Kutipan tidak ditemukan pada caption di rentang "
                        "timestamp ini; periksa manual.",
            })
    return results


def main():
    if len(sys.argv) != 3 or sys.argv[1] not in ("render", "verify"):
        print("FAEDAH_ERROR Pemakaian: faedah_script.py render|verify job.json")
        return 2
    mode, job_path = sys.argv[1], sys.argv[2]
    work = os.path.dirname(os.path.abspath(job_path))
    with open(job_path, "r", encoding="utf-8") as fh:
        cfg = json.load(fh)
    try:
        result = do_render(cfg, work) if mode == "render" \
            else do_verify(cfg, work)
    except Exception as exc:  # pesan jujur ke UI, tanpa traceback mentah
        print("FAEDAH_ERROR " + str(exc), flush=True)
        return 1
    print("FAEDAH_RESULT " + json.dumps(result), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
