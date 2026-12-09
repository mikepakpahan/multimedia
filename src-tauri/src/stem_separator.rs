use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{SystemTime, UNIX_EPOCH};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use crate::utils::{find_executable, TaskProgressPayload};

const STEM_SCRIPT_CONTENT: &str = include_str!("../scripts/stem_separator.py");
const CHORD_SCRIPT_CONTENT: &str = include_str!("../scripts/chord_detector.py");

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct StemEngineStatus {
    pub ready: bool,
    pub gpu_available: bool,
    pub gpu_name: Option<String>,
    pub missing_packages: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct StemTrackInfo {
    pub id: String,
    pub name: String,
    pub label: String,
    pub file_path: String,
    pub peaks: Vec<f32>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ChordSegment {
    pub start: f64,
    pub end: f64,
    pub chord: String,
    pub root: String,
    pub quality: String,
    pub bass: Option<String>,
    pub root_pc: i32,
    pub bass_pc: Option<i32>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ChordAnalysisPayload {
    pub bpm: u32,
    pub key: String,
    pub key_root: i32,
    pub key_mode: String,
    #[serde(default)]
    pub prefer_flats: bool,
    #[serde(default)]
    pub beats: Vec<f64>,
    #[serde(default)]
    pub chords: Vec<ChordSegment>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct StemSeparationResultPayload {
    #[serde(default)]
    pub task_id: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub input_path: String,
    #[serde(default)]
    pub session_dir: String,
    #[serde(default)]
    pub model: String,
    #[serde(default)]
    pub device_used: String,
    #[serde(default)]
    pub duration: f64,
    #[serde(default)]
    pub sample_rate: u32,
    #[serde(default)]
    pub stems: Vec<StemTrackInfo>,
    #[serde(default)]
    pub chord_analysis: Option<ChordAnalysisPayload>,
    #[serde(default)]
    pub created_at: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct StemProjectSummary {
    pub id: String,
    pub title: String,
    pub model: String,
    pub stem_count: usize,
    pub stem_labels: Vec<String>,
    pub duration: f64,
    pub key: Option<String>,
    pub bpm: Option<u32>,
    pub device_used: String,
    pub created_at: u64,
    pub size_bytes: u64,
    pub session_dir: String,
}

fn get_stem_projects_root() -> PathBuf {
    let base = std::env::var("LOCALAPPDATA")
        .or_else(|_| std::env::var("USERPROFILE"))
        .map(PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir());
    let dir = base.join("MultiMediaStudio").join("stem_projects");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

fn dir_size_bytes(path: &Path) -> u64 {
    let mut total: u64 = 0;
    if let Ok(entries) = std::fs::read_dir(path) {
        for entry in entries.flatten() {
            if let Ok(meta) = entry.metadata() {
                if meta.is_file() {
                    total = total.saturating_add(meta.len());
                }
            }
        }
    }
    total
}

fn build_project_summary(payload: &StemSeparationResultPayload, project_dir: &Path) -> StemProjectSummary {
    let id = if !payload.task_id.is_empty() {
        payload.task_id.clone()
    } else {
        project_dir
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("project")
            .to_string()
    };

    let (key, bpm) = match &payload.chord_analysis {
        Some(ca) => (Some(ca.key.clone()), Some(ca.bpm)),
        None => (None, None),
    };

    StemProjectSummary {
        id,
        title: payload.title.clone(),
        model: payload.model.clone(),
        stem_count: payload.stems.len(),
        stem_labels: payload.stems.iter().map(|s| s.label.clone()).collect(),
        duration: payload.duration,
        key,
        bpm,
        device_used: payload.device_used.clone(),
        created_at: payload.created_at,
        size_bytes: dir_size_bytes(project_dir),
        session_dir: project_dir.to_string_lossy().to_string(),
    }
}

fn validate_project_id(project_id: &str) -> Result<(), String> {
    if project_id.is_empty()
        || project_id.contains("..")
        || project_id.contains('/')
        || project_id.contains('\\')
    {
        return Err("ID project tidak valid.".to_string());
    }
    Ok(())
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct StemMixInput {
    pub file_path: String,
    pub gain: f64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct SingleStemExport {
    pub id: String,
    pub label: String,
    pub file_path: String,
}

fn get_or_create_stem_script() -> Result<PathBuf, String> {
    let local_script = PathBuf::from("src-tauri/scripts/stem_separator.py");
    if local_script.exists() {
        return Ok(local_script);
    }
    let local_script2 = PathBuf::from("scripts/stem_separator.py");
    if local_script2.exists() {
        return Ok(local_script2);
    }

    let temp_dir = std::env::temp_dir().join("multimedia_studio");
    let _ = std::fs::create_dir_all(&temp_dir);
    let script_path = temp_dir.join("stem_separator.py");
    let chord_script_path = temp_dir.join("chord_detector.py");
    std::fs::write(&script_path, STEM_SCRIPT_CONTENT)
        .map_err(|e| format!("Gagal menulis script Stem Separator: {}", e))?;
    std::fs::write(&chord_script_path, CHORD_SCRIPT_CONTENT)
        .map_err(|e| format!("Gagal menulis script Chord Detector: {}", e))?;

    Ok(script_path)
}

#[tauri::command]
pub fn check_stem_engine() -> Result<StemEngineStatus, String> {
    let python_exec = match find_executable("python") {
        Some(p) => p,
        None => {
            return Ok(StemEngineStatus {
                ready: false,
                gpu_available: false,
                gpu_name: None,
                missing_packages: vec!["python".to_string()],
            });
        }
    };

    let script_path = get_or_create_stem_script()?;
    let mut cmd = Command::new(python_exec);
    cmd.arg(&script_path).arg("--check");

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }

    let output = cmd
        .output()
        .map_err(|e| format!("Gagal memeriksa environment Python: {}", e))?;

    let stdout = String::from_utf8_lossy(&output.stdout);
    for line in stdout.lines() {
        if let Some(json_part) = line.strip_prefix("ENV_INFO:") {
            if let Ok(parsed) = serde_json::from_str::<StemEngineStatus>(json_part.trim()) {
                return Ok(parsed);
            }
        }
    }

    Ok(StemEngineStatus {
        ready: false,
        gpu_available: false,
        gpu_name: None,
        missing_packages: vec!["demucs".to_string(), "torch".to_string()],
    })
}

#[tauri::command]
pub fn start_stem_separation(
    app: AppHandle,
    task_id: String,
    input_path: String,
    model: String,
) -> Result<(), String> {
    let python_exec = find_executable("python").ok_or_else(|| {
        "Python 3 tidak ditemukan. Pastikan Python terinstall untuk menjalankan AI Pemisah Instrumen."
            .to_string()
    })?;

    let ffmpeg_exec = find_executable("ffmpeg")
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();

    let script_path = get_or_create_stem_script()?;

    // Permanent local library directory for saved stem projects
    let session_dir = get_stem_projects_root().join(&task_id);
    std::fs::create_dir_all(&session_dir)
        .map_err(|e| format!("Gagal membuat folder project stem: {}", e))?;

    let app_handle = app.clone();
    let task_id_clone = task_id.clone();

    std::thread::spawn(move || {
        let _ = app_handle.emit(
            "task-progress",
            TaskProgressPayload {
                task_id: task_id_clone.clone(),
                progress: 2.0,
                speed: None,
                eta: None,
                status: "processing".to_string(),
                message: Some("Memulai mesin AI Pemisah Instrumen...".to_string()),
                output_path: None,
            },
        );

        let mut cmd = Command::new(python_exec);
        cmd.arg(&script_path)
            .arg("--input")
            .arg(&input_path)
            .arg("--output-dir")
            .arg(&session_dir)
            .arg("--model")
            .arg(&model)
            .arg("--device")
            .arg("auto")
            .arg("--task-id")
            .arg(&task_id_clone);

        if !ffmpeg_exec.is_empty() {
            cmd.arg("--ffmpeg").arg(&ffmpeg_exec);
        }

        cmd.stdout(Stdio::piped());
        cmd.stderr(Stdio::piped());

        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
        }

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                let _ = app_handle.emit(
                    "task-progress",
                    TaskProgressPayload {
                        task_id: task_id_clone,
                        progress: 0.0,
                        speed: None,
                        eta: None,
                        status: "failed".to_string(),
                        message: Some(format!("Gagal memulai proses pemisahan instrumen: {}", e)),
                        output_path: None,
                    },
                );
                return;
            }
        };

        // Drain stderr on background thread to prevent deadlocks
        let err_pipe = child.stderr.take();
        let stderr_thread = std::thread::spawn(move || {
            let mut err_str = String::new();
            if let Some(mut pipe) = err_pipe {
                use std::io::Read;
                let _ = pipe.read_to_string(&mut err_str);
            }
            err_str
        });

        let mut json_raw = String::new();

        if let Some(stdout) = child.stdout.take() {
            let reader = BufReader::new(stdout);
            for line_res in reader.lines() {
                if let Ok(line) = line_res {
                    if let Some(rest) = line.strip_prefix("PROGRESS:") {
                        let parts: Vec<&str> = rest.splitn(2, ':').collect();
                        if parts.len() == 2 {
                            let pct = parts[0].parse::<f64>().unwrap_or(10.0);
                            let msg = parts[1].to_string();
                            let _ = app_handle.emit(
                                "task-progress",
                                TaskProgressPayload {
                                    task_id: task_id_clone.clone(),
                                    progress: pct,
                                    speed: None,
                                    eta: None,
                                    status: "processing".to_string(),
                                    message: Some(msg),
                                    output_path: None,
                                },
                            );
                        }
                    } else if let Some(rest) = line.strip_prefix("JSON_RESULT:") {
                        json_raw = rest.trim().to_string();
                    }
                }
            }
        }

        let status = child.wait();
        let success = status.map(|s| s.success()).unwrap_or(false);
        let err_output = stderr_thread.join().unwrap_or_default();

        if success && !json_raw.is_empty() {
            match serde_json::from_str::<StemSeparationResultPayload>(&json_raw) {
                Ok(mut parsed) => {
                    if parsed.task_id.is_empty() {
                        parsed.task_id = task_id_clone.clone();
                    }
                    if parsed.created_at == 0 {
                        parsed.created_at = SystemTime::now()
                            .duration_since(UNIX_EPOCH)
                            .map(|d| d.as_millis() as u64)
                            .unwrap_or(0);
                    }

                    // Persist project metadata to project.json for instant reload later
                    let project_meta_path = Path::new(&parsed.session_dir).join("project.json");
                    if let Ok(pretty_json) = serde_json::to_string_pretty(&parsed) {
                        let _ = std::fs::write(&project_meta_path, pretty_json);
                    }

                    let session_path = parsed.session_dir.clone();
                    let _ = app_handle.emit("stem-separation-result", parsed);
                    let _ = app_handle.emit(
                        "task-progress",
                        TaskProgressPayload {
                            task_id: task_id_clone,
                            progress: 100.0,
                            speed: None,
                            eta: None,
                            status: "completed".to_string(),
                            message: Some("Pemisahan instrumen berhasil diselesaikan!".to_string()),
                            output_path: Some(session_path),
                        },
                    );
                    return;
                }
                Err(e) => {
                    let _ = app_handle.emit(
                        "task-progress",
                        TaskProgressPayload {
                            task_id: task_id_clone,
                            progress: 0.0,
                            speed: None,
                            eta: None,
                            status: "failed".to_string(),
                            message: Some(format!("Gagal membaca hasil pemisahan instrumen: {}", e)),
                            output_path: None,
                        },
                    );
                    return;
                }
            }
        }

        let err_msg = if !err_output.trim().is_empty() {
            let last_line = err_output
                .trim()
                .lines()
                .rev()
                .find(|l| !l.trim().is_empty())
                .unwrap_or("")
                .trim()
                .trim_start_matches("ERROR:")
                .to_string();
            format!("Gagal memisahkan instrumen: {}", last_line)
        } else {
            "Gagal memisahkan instrumen audio. Pastikan format audio valid dan library Demucs terpasang."
                .to_string()
        };

        let _ = app_handle.emit(
            "task-progress",
            TaskProgressPayload {
                task_id: task_id_clone,
                progress: 0.0,
                speed: None,
                eta: None,
                status: "failed".to_string(),
                message: Some(err_msg),
                output_path: None,
            },
        );
    });

    Ok(())
}

/// Streams a local audio stem file as raw binary bytes (ArrayBuffer) for instant Web Audio API decoding.
#[tauri::command]
pub fn read_audio_binary(path: String) -> Result<tauri::ipc::Response, String> {
    let bytes = std::fs::read(&path)
        .map_err(|e| format!("Gagal membaca file audio stem '{}': {}", path, e))?;
    Ok(tauri::ipc::Response::new(bytes))
}

fn sanitize_filename(name: &str) -> String {
    let invalid = ['\\', '/', ':', '*', '?', '"', '<', '>', '|'];
    let cleaned: String = name
        .chars()
        .map(|c| if invalid.contains(&c) { '_' } else { c })
        .collect();
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        "audio_mix".to_string()
    } else {
        trimmed.to_string()
    }
}

fn run_ffmpeg(args: &[String]) -> Result<(), String> {
    let ffmpeg = find_executable("ffmpeg")
        .ok_or_else(|| "FFmpeg tidak ditemukan untuk mengekspor audio.".to_string())?;

    let mut cmd = Command::new(ffmpeg);
    cmd.args(args);

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }

    let output = cmd
        .output()
        .map_err(|e| format!("Gagal menjalankan FFmpeg: {}", e))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let last_line = stderr.trim().lines().last().unwrap_or("Unknown FFmpeg error");
        return Err(format!("FFmpeg gagal mengekspor audio: {}", last_line));
    }

    Ok(())
}

#[tauri::command]
pub fn export_stem_mix(
    stems: Vec<StemMixInput>,
    master_volume: f64,
    output_path: String,
    format: String,
    bitrate: String,
) -> Result<String, String> {
    let active_stems: Vec<StemMixInput> = stems
        .into_iter()
        .filter(|s| s.gain > 0.0001 && Path::new(&s.file_path).exists())
        .collect();

    if active_stems.is_empty() {
        return Err("Minimal satu instrumen harus aktif (tidak di-mute dan volume > 0%) untuk menyimpan mix.".to_string());
    }

    if let Some(parent) = Path::new(&output_path).parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Gagal membuat folder tujuan: {}", e))?;
    }

    let mut args: Vec<String> = vec!["-y".to_string()];
    for s in &active_stems {
        args.push("-i".to_string());
        args.push(s.file_path.clone());
    }

    let mut filter_parts: Vec<String> = Vec::new();
    let mut mix_labels: Vec<String> = Vec::new();

    for (i, s) in active_stems.iter().enumerate() {
        let effective_gain = (s.gain * master_volume).clamp(0.0, 4.0);
        filter_parts.push(format!("[{}:a]volume={:.4}[a{}]", i, effective_gain, i));
        mix_labels.push(format!("[a{}]", i));
    }

    let filter_complex = if active_stems.len() == 1 {
        format!(
            "{};[a0]alimiter=limit=0.98:attack=5:release=50[out]",
            filter_parts.join(";")
        )
    } else {
        format!(
            "{};{}amix=inputs={}:duration=longest:dropout_transition=0:normalize=0,alimiter=limit=0.98:attack=5:release=50[out]",
            filter_parts.join(";"),
            mix_labels.join(""),
            active_stems.len()
        )
    };

    args.push("-filter_complex".to_string());
    args.push(filter_complex);
    args.push("-map".to_string());
    args.push("[out]".to_string());

    let fmt = format.to_lowercase();
    if fmt == "wav" {
        args.push("-c:a".to_string());
        args.push("pcm_s16le".to_string());
    } else {
        let br = if bitrate.trim().is_empty() { "320k".to_string() } else if bitrate.ends_with('k') { bitrate } else { format!("{}k", bitrate) };
        args.push("-c:a".to_string());
        args.push("libmp3lame".to_string());
        args.push("-b:a".to_string());
        args.push(br);
    }

    args.push(output_path.clone());

    run_ffmpeg(&args)?;
    Ok(output_path)
}

#[tauri::command]
pub fn export_single_stem(
    source_path: String,
    output_path: String,
    format: String,
    bitrate: String,
) -> Result<String, String> {
    if !Path::new(&source_path).exists() {
        return Err(format!("File stem sumber tidak ditemukan: {}", source_path));
    }
    if let Some(parent) = Path::new(&output_path).parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Gagal membuat folder tujuan: {}", e))?;
    }

    let fmt = format.to_lowercase();
    if fmt == "wav" {
        std::fs::copy(&source_path, &output_path)
            .map_err(|e| format!("Gagal menyalin file WAV: {}", e))?;
        return Ok(output_path);
    }

    let br = if bitrate.trim().is_empty() {
        "320k".to_string()
    } else if bitrate.ends_with('k') {
        bitrate
    } else {
        format!("{}k", bitrate)
    };

    let args = vec![
        "-y".to_string(),
        "-i".to_string(),
        source_path,
        "-c:a".to_string(),
        "libmp3lame".to_string(),
        "-b:a".to_string(),
        br,
        output_path.clone(),
    ];

    run_ffmpeg(&args)?;
    Ok(output_path)
}

#[tauri::command]
pub fn export_all_stems(
    stems: Vec<SingleStemExport>,
    output_dir: String,
    folder_name: String,
    format: String,
    bitrate: String,
) -> Result<String, String> {
    let safe_folder = sanitize_filename(&folder_name);
    let target_dir = Path::new(&output_dir).join(format!("{}_stems", safe_folder));
    std::fs::create_dir_all(&target_dir)
        .map_err(|e| format!("Gagal membuat folder tujuan: {}", e))?;

    let fmt = format.to_lowercase();
    let ext = if fmt == "wav" { "wav" } else { "mp3" };

    for stem in stems {
        let safe_stem = sanitize_filename(&stem.id);
        let out_file = target_dir.join(format!("{}_{}.{}", safe_folder, safe_stem, ext));
        export_single_stem(
            stem.file_path,
            out_file.to_string_lossy().to_string(),
            fmt.clone(),
            bitrate.clone(),
        )?;
    }

    Ok(target_dir.to_string_lossy().to_string())
}

#[tauri::command]
pub fn save_chord_sheet(content: String, output_path: String) -> Result<String, String> {
    if let Some(parent) = Path::new(&output_path).parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Gagal membuat folder tujuan: {}", e))?;
    }
    std::fs::write(&output_path, content)
        .map_err(|e| format!("Gagal menyimpan chord sheet: {}", e))?;
    Ok(output_path)
}

#[tauri::command]
pub fn list_stem_projects() -> Result<Vec<StemProjectSummary>, String> {
    let root = get_stem_projects_root();
    let mut projects: Vec<StemProjectSummary> = Vec::new();

    if let Ok(entries) = std::fs::read_dir(&root) {
        for entry in entries.flatten() {
            let dir_path = entry.path();
            if !dir_path.is_dir() {
                continue;
            }
            let meta_path = dir_path.join("project.json");
            if !meta_path.exists() {
                continue;
            }
            if let Ok(raw) = std::fs::read_to_string(&meta_path) {
                if let Ok(payload) = serde_json::from_str::<StemSeparationResultPayload>(&raw) {
                    // Verify at least one stem WAV file still exists on disk
                    let has_audio = payload.stems.iter().any(|s| Path::new(&s.file_path).exists());
                    if has_audio {
                        projects.push(build_project_summary(&payload, &dir_path));
                    }
                }
            }
        }
    }

    // Sort newest first
    projects.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    Ok(projects)
}

#[tauri::command]
pub fn load_stem_project(project_id: String) -> Result<StemSeparationResultPayload, String> {
    validate_project_id(&project_id)?;
    let dir_path = get_stem_projects_root().join(&project_id);
    let meta_path = dir_path.join("project.json");
    if !meta_path.exists() {
        return Err("Data project lagu tidak ditemukan.".to_string());
    }
    let raw = std::fs::read_to_string(&meta_path)
        .map_err(|e| format!("Gagal membaca project.json: {}", e))?;
    let parsed = serde_json::from_str::<StemSeparationResultPayload>(&raw)
        .map_err(|e| format!("Format project rusak: {}", e))?;
    Ok(parsed)
}

#[tauri::command]
pub fn delete_stem_project(project_id: String) -> Result<(), String> {
    validate_project_id(&project_id)?;
    let dir_path = get_stem_projects_root().join(&project_id);
    if dir_path.exists() {
        std::fs::remove_dir_all(&dir_path)
            .map_err(|e| format!("Gagal menghapus folder project: {}", e))?;
    }
    Ok(())
}

#[tauri::command]
pub fn rename_stem_project(project_id: String, new_title: String) -> Result<StemProjectSummary, String> {
    validate_project_id(&project_id)?;
    let trimmed = new_title.trim();
    if trimmed.is_empty() {
        return Err("Nama project tidak boleh kosong.".to_string());
    }
    let dir_path = get_stem_projects_root().join(&project_id);
    let meta_path = dir_path.join("project.json");
    if !meta_path.exists() {
        return Err("Data project lagu tidak ditemukan.".to_string());
    }
    let raw = std::fs::read_to_string(&meta_path)
        .map_err(|e| format!("Gagal membaca project.json: {}", e))?;
    let mut parsed = serde_json::from_str::<StemSeparationResultPayload>(&raw)
        .map_err(|e| format!("Format project rusak: {}", e))?;
    parsed.title = trimmed.to_string();

    let updated = serde_json::to_string_pretty(&parsed)
        .map_err(|e| format!("Gagal menyimpan perubahan nama project: {}", e))?;
    std::fs::write(&meta_path, updated)
        .map_err(|e| format!("Gagal menulis project.json: {}", e))?;

    Ok(build_project_summary(&parsed, &dir_path))
}
