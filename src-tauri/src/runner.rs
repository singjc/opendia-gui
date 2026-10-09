//! Local OpenDIA execution. Never uses a shell or executes text from model responses.
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tokio::sync::oneshot;
use tokio::time::{timeout, Duration};

const MAX_STAGED_BYTES: u64 = 1024 * 1024 * 1024 * 1024; // fail-closed 1 TiB input cap

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnalysisConfig {
    executable: String,
    raw_files: Vec<String>,
    reference: String,
    output_dir: String,
    library_mode: String,
    working_format: String,
    ion_mobility: String,
    threads: Option<u32>,
    keep_intermediates: bool,
    extra_args: String,
    #[serde(default)]
    rt_window: Option<f64>,
    #[serde(default)]
    ms1_mz_window: Option<f64>,
    #[serde(default = "default_mz_unit")]
    ms1_mz_unit: String,
    #[serde(default)]
    ms2_mz_window: Option<f64>,
    #[serde(default = "default_mz_unit")]
    ms2_mz_unit: String,
    #[serde(default)]
    max_concurrent_swaths: Option<i32>,
    #[serde(default)]
    write_chromatograms: bool,
    #[serde(default)]
    write_mobilograms: bool,
    #[serde(default = "default_results_format")]
    result_format: String,
    #[serde(default)]
    prediction_nce: Option<f64>,
    #[serde(default)]
    instrument_index: Option<u32>,
}

fn default_results_format() -> String {
    "tsv".into()
}
fn default_mz_unit() -> String {
    "ppm".into()
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct JobEvent {
    job_id: String,
    status: String,
    message: String,
}

struct ActiveJob {
    cancel: Option<oneshot::Sender<()>>,
}

#[derive(Default, Clone)]
pub struct AppState {
    active: Arc<Mutex<Option<ActiveJob>>>,
    last_log: Arc<Mutex<Option<PathBuf>>>,
}

#[derive(Deserialize)]
struct FormatRegistry {
    formats: Vec<FormatDefinition>,
}

#[derive(Deserialize)]
struct FormatDefinition {
    suffix: String,
    kind: String,
    handling: String,
    availability: String,
}

fn known_format<'a>(
    registry: &'a FormatRegistry,
    path: &Path,
    kind: &str,
) -> Option<&'a FormatDefinition> {
    let name = path.file_name()?.to_str()?.to_lowercase();
    registry
        .formats
        .iter()
        .filter(|item| item.kind == kind && name.ends_with(&item.suffix))
        .max_by_key(|item| item.suffix.len())
}

// Bundled sidecar is optional. A manually selected executable always takes precedence.
fn bundled_engine() -> Option<PathBuf> {
    let name = if cfg!(windows) {
        "opendia-engine.exe"
    } else {
        "opendia-engine"
    };
    let path = std::env::current_exe().ok()?.parent()?.join(name);
    path.is_file().then_some(path)
}

#[tauri::command]
pub fn get_bundled_opendia() -> Option<String> {
    bundled_engine().map(|p| p.to_string_lossy().into_owned())
}

fn apply_bundled_runtime(app: &AppHandle, cmd: &mut Command, executable: &str) {
    if bundled_engine().as_deref() != Some(Path::new(executable)) {
        return;
    }
    let Ok(resources) = app.path().resource_dir() else {
        return;
    };
    let root = resources.join("openms");
    let share = root.join("share/OpenMS");
    if share.is_dir() {
        cmd.env("OPENMS_DATA_PATH", share);
    }
    let lib = root.join("lib");
    if lib.is_dir() {
        let mut dirs = vec![lib];
        if let Some(old) = std::env::var_os("LD_LIBRARY_PATH") {
            dirs.extend(std::env::split_paths(&old));
        }
        if let Ok(value) = std::env::join_paths(dirs) {
            cmd.env("LD_LIBRARY_PATH", value);
        }
    }
}

fn registry() -> Result<FormatRegistry, String> {
    serde_json::from_str(include_str!("../../resources/formats.json"))
        .map_err(|err| format!("Invalid format registry: {err}"))
}

fn split_advanced(text: &str) -> Result<Vec<String>, String> {
    let args = shlex::split(text).ok_or("Advanced arguments contain an unmatched quote")?;
    for arg in &args {
        if let Some(stripped) = arg.strip_prefix('-') {
            let key = stripped
                .trim_start_matches('-')
                .split('=')
                .next()
                .unwrap_or("");
            if key.is_empty()
                || matches!(
                    key,
                    "in" | "tr"
                        | "out_dir"
                        | "ini"
                        | "write_ini"
                        | "help"
                        | "helphelp"
                        | "version"
                        | "threads"
                        | "workflow:library_mode"
                        | "workflow:working_format"
                        | "workflow:keep_intermediate_files"
                        | "TargetedDataExtraction:ion_mobility_mode"
                        | "TargetedDataExtraction:rt_extraction_window"
                        | "TargetedDataExtraction:mz_extraction_window"
                        | "TargetedDataExtraction:mz_extraction_window_ms1"
                        | "TargetedDataExtraction:mz_extraction_window_unit"
                        | "TargetedDataExtraction:mz_extraction_window_ms1_unit"
                        | "TargetedDataExtraction:maxConcurrentSwaths"
                        | "TargetedDataExtraction:write_chromatograms"
                        | "TargetedDataExtraction:write_mobilograms"
                        | "Export:results:format"
                        | "PeptideQueryParameters:LibraryPrediction:nce"
                        | "PeptideQueryParameters:LibraryPrediction:instrument_index"
                )
            {
                return Err(format!(
                    "Advanced parameter '{arg}' is invalid or owned by the GUI"
                ));
            }
        }
    }
    Ok(args)
}

fn validate(config: &AnalysisConfig, registry: &FormatRegistry) -> Result<Vec<String>, String> {
    if config.raw_files.is_empty()
        || config.reference.trim().is_empty()
        || config.output_dir.trim().is_empty()
    {
        return Err("Raw input files, a FASTA/library and an output directory are required".into());
    }
    if !["auto", "predicted", "prepared_pqp", "transition_list"]
        .contains(&config.library_mode.as_str())
        || !["sqlite", "parquet"].contains(&config.working_format.as_str())
        || !["auto", "disabled"].contains(&config.ion_mobility.as_str())
    {
        return Err("Invalid analysis option value".into());
    }
    for (name, value) in [
        ("RT window", config.rt_window),
        ("MS1 m/z window", config.ms1_mz_window),
        ("MS2 m/z window", config.ms2_mz_window),
        ("Prediction NCE", config.prediction_nce),
    ] {
        if let Some(v) = value {
            if !v.is_finite()
                || (name == "RT window" && v != -1.0 && v <= 0.0)
                || (name != "RT window" && v < 0.0)
                || (name == "Prediction NCE" && v > 100.0)
            {
                return Err(format!("Invalid {name}"));
            }
        }
    }
    if config
        .max_concurrent_swaths
        .is_some_and(|v| v != -1 && v < 1)
    {
        return Err("Invalid concurrent SWATH count".into());
    }
    if config.instrument_index.is_some_and(|v| v > 7) {
        return Err("Invalid instrument index".into());
    }
    if !matches!(config.ms1_mz_unit.as_str(), "ppm" | "Th")
        || !matches!(config.ms2_mz_unit.as_str(), "ppm" | "Th")
    {
        return Err("Invalid m/z extraction unit".into());
    }
    if !matches!(config.result_format.as_str(), "tsv" | "parquet") {
        return Err("Invalid result format".into());
    }
    if !Path::new(&config.executable).is_file() {
        return Err(
            "OpenDIA executable not found. Configure an installed OpenDIA executable path.".into(),
        );
    }
    if !Path::new(&config.output_dir).is_absolute() {
        return Err("Output directory must be an absolute path".into());
    }
    for (kind, path_string) in config
        .raw_files
        .iter()
        .map(|p| ("raw", p))
        .chain(std::iter::once(("reference", &config.reference)))
    {
        let path = Path::new(path_string);
        if !path.is_absolute() {
            return Err(format!("Input must be an absolute path: {path_string}"));
        }
        let format = known_format(registry, path, kind)
            .ok_or_else(|| format!("Unsupported {kind} input: {path_string}"))?;
        let metadata =
            fs::metadata(path).map_err(|err| format!("Cannot read {path_string}: {err}"))?;
        if format.suffix == ".d" && !metadata.is_dir() {
            return Err(format!("Expected a .d directory: {path_string}"));
        }
        if format.suffix != ".d" && !metadata.is_file() {
            return Err(format!("Expected an input file: {path_string}"));
        }
    }
    split_advanced(&config.extra_args)
}

fn emit(app: &AppHandle, id: &str, status: &str, message: impl Into<String>) {
    let _ = app.emit(
        "opendia-job-event",
        JobEvent {
            job_id: id.into(),
            status: status.into(),
            message: message.into(),
        },
    );
}

fn unzip_d(input: &Path, output: &Path) -> Result<PathBuf, String> {
    let file = File::open(input).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
    if archive.len() == 0 {
        return Err("ZIP archive is empty".into());
    }
    let mut first_component: Option<String> = None;
    let mut all_in_d = true;
    let mut total = 0u64;
    for i in 0..archive.len() {
        let entry = archive.by_index(i).map_err(|e| e.to_string())?;
        let enclosed = entry.enclosed_name().ok_or("ZIP contains an unsafe path")?;
        if enclosed
            .components()
            .any(|c| !matches!(c, Component::Normal(_)))
        {
            return Err("ZIP contains an unsupported path".into());
        }
        if entry
            .unix_mode()
            .map(|mode| mode & 0o170000 == 0o120000)
            .unwrap_or(false)
        {
            return Err("ZIP symbolic links are not allowed".into());
        }
        total = total.checked_add(entry.size()).ok_or("ZIP size overflow")?;
        if total > MAX_STAGED_BYTES {
            return Err("ZIP exceeds 1 TiB unpacked safety limit".into());
        }
        let first = enclosed
            .components()
            .next()
            .ok_or("Empty ZIP entry")?
            .as_os_str()
            .to_string_lossy()
            .to_string();
        if !first.to_lowercase().ends_with(".d") {
            all_in_d = false;
        }
        if first_component
            .as_ref()
            .is_some_and(|value| value != &first)
        {
            all_in_d = false;
        }
        first_component.get_or_insert(first);
    }
    // Always normalize the staged folder name to .d, regardless of archive case.
    let root = output.join("input.d");
    fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        let enclosed = entry
            .enclosed_name()
            .ok_or("ZIP contains an unsafe path")?
            .to_owned();
        let rel = if all_in_d {
            enclosed.components().skip(1).collect::<PathBuf>()
        } else {
            enclosed
        };
        let dest = root.join(rel);
        if entry.is_dir() {
            fs::create_dir_all(&dest).map_err(|e| e.to_string())?;
        } else {
            if let Some(parent) = dest.parent() {
                fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            let mut out = File::create(dest).map_err(|e| e.to_string())?;
            io::copy(&mut entry, &mut out).map_err(|e| e.to_string())?;
        }
    }
    Ok(root)
}

fn stage_one(
    path_string: &str,
    kind: &str,
    registry: &FormatRegistry,
    dir: &Path,
    index: usize,
) -> Result<PathBuf, String> {
    let src = Path::new(path_string);
    let format = known_format(registry, src, kind).ok_or("Unknown input format")?;
    // Runtime support for vendor formats is build dependent; the executable is authoritative.
    let _ = &format.availability;
    match format.handling.as_str() {
        "direct" => Ok(src.to_owned()),
        "unzip_d" => {
            let dest = dir.join(format!("input-{index}"));
            fs::create_dir_all(&dest).map_err(|e| e.to_string())?;
            unzip_d(src, &dest)
        }
        "copy_to_fasta" => {
            let dest = dir.join(format!("reference-{index}.fasta"));
            fs::copy(src, &dest).map_err(|e| e.to_string())?;
            Ok(dest)
        }
        "gunzip" => {
            let dest = dir.join(format!("raw-{index}.mzML"));
            let input = File::open(src).map_err(|e| e.to_string())?;
            let decoder = flate2::read::GzDecoder::new(input);
            let mut capped = decoder.take(MAX_STAGED_BYTES + 1);
            let mut out = File::create(&dest).map_err(|e| e.to_string())?;
            let bytes = io::copy(&mut capped, &mut out).map_err(|e| e.to_string())?;
            out.flush().map_err(|e| e.to_string())?;
            if bytes > MAX_STAGED_BYTES {
                return Err("GZIP exceeds 1 TiB unpacked safety limit".into());
            }
            Ok(dest)
        }
        unknown => Err(format!("Unsupported preparation mode: {unknown}")),
    }
}

fn build_args(
    config: &AnalysisConfig,
    raw: &[PathBuf],
    reference: &Path,
    extras: Vec<String>,
) -> Vec<String> {
    let mut args = vec!["-in".into()];
    args.extend(raw.iter().map(|p| p.to_string_lossy().into_owned()));
    args.extend([
        "-tr".into(),
        reference.to_string_lossy().into_owned(),
        "-out_dir".into(),
        config.output_dir.clone(),
        "-workflow:library_mode".into(),
        config.library_mode.clone(),
        "-workflow:working_format".into(),
        config.working_format.clone(),
        "-TargetedDataExtraction:ion_mobility_mode".into(),
        config.ion_mobility.clone(),
        "-workflow:keep_intermediate_files".into(),
        config.keep_intermediates.to_string(),
    ]);
    if let Some(n) = config.threads {
        args.extend(["-threads".into(), n.to_string()]);
    }
    for (name, value) in [
        (
            "TargetedDataExtraction:rt_extraction_window",
            config.rt_window,
        ),
        (
            "TargetedDataExtraction:mz_extraction_window_ms1",
            config.ms1_mz_window,
        ),
        (
            "TargetedDataExtraction:mz_extraction_window",
            config.ms2_mz_window,
        ),
        (
            "PeptideQueryParameters:LibraryPrediction:nce",
            config.prediction_nce,
        ),
    ] {
        if let Some(v) = value {
            args.extend([format!("-{name}"), v.to_string()]);
        }
    }
    if let Some(v) = config.max_concurrent_swaths {
        args.extend([
            "-TargetedDataExtraction:maxConcurrentSwaths".into(),
            v.to_string(),
        ]);
    }
    if let Some(v) = config.instrument_index {
        args.extend([
            "-PeptideQueryParameters:LibraryPrediction:instrument_index".into(),
            v.to_string(),
        ]);
    }
    args.extend([
        "-TargetedDataExtraction:mz_extraction_window_ms1_unit".into(),
        config.ms1_mz_unit.clone(),
        "-TargetedDataExtraction:mz_extraction_window_unit".into(),
        config.ms2_mz_unit.clone(),
        "-TargetedDataExtraction:write_chromatograms".into(),
        config.write_chromatograms.to_string(),
        "-TargetedDataExtraction:write_mobilograms".into(),
        config.write_mobilograms.to_string(),
        "-Export:results:format".into(),
        config.result_format.clone(),
    ]);
    args.extend(extras);
    args
}

async fn stream_log<R: tokio::io::AsyncRead + Unpin>(
    app: AppHandle,
    id: String,
    read: R,
    source: &'static str,
    log: Arc<Mutex<File>>,
) {
    let mut lines = BufReader::new(read).lines();
    while let Ok(Some(line)) = lines.next_line().await {
        let message = format!("[{source}] {line}");
        if let Ok(mut file) = log.lock() {
            let _ = writeln!(file, "{message}");
        }
        emit(&app, &id, "log", message);
    }
}

async fn run_job(
    app: AppHandle,
    id: String,
    config: AnalysisConfig,
    mut cancel_rx: oneshot::Receiver<()>,
    last_log: Arc<Mutex<Option<PathBuf>>>,
) -> Result<String, String> {
    let formats = registry()?;
    let extras = validate(&config, &formats)?;
    fs::create_dir_all(&config.output_dir)
        .map_err(|e| format!("Cannot create output directory: {e}"))?;
    let log_path = Path::new(&config.output_dir).join(format!("opendia-gui-{id}.log"));
    let file = File::create(&log_path).map_err(|e| format!("Cannot create run log: {e}"))?;
    let log = Arc::new(Mutex::new(file));
    if let Ok(mut guard) = last_log.lock() {
        *guard = Some(log_path.clone());
    }
    emit(&app, &id, "log_location", log_path.to_string_lossy());
    let dir = tempfile::Builder::new()
        .prefix(".opendia-gui-staging-")
        .tempdir_in(&config.output_dir)
        .map_err(|e| e.to_string())?;
    let prep_message =
        "Preparing inputs (compressed formats are unpacked into a temporary run directory)...";
    if let Ok(mut file) = log.lock() {
        let _ = writeln!(file, "[gui] {prep_message}");
    }
    emit(&app, &id, "log", prep_message);
    let config_for_stage = config.clone();
    let stage_path = dir.path().to_owned();
    let staged = tokio::task::spawn_blocking(move || -> Result<(Vec<PathBuf>, PathBuf), String> {
        let raw = config_for_stage
            .raw_files
            .iter()
            .enumerate()
            .map(|(i, p)| stage_one(p, "raw", &formats, &stage_path, i))
            .collect::<Result<Vec<_>, _>>()?;
        let reference = stage_one(
            &config_for_stage.reference,
            "reference",
            &formats,
            &stage_path,
            raw.len(),
        )?;
        Ok((raw, reference))
    })
    .await
    .map_err(|e| e.to_string())??;
    let args = build_args(&config, &staged.0, &staged.1, extras);
    let mut command = Command::new(&config.executable);
    apply_bundled_runtime(&app, &mut command, &config.executable);
    let mut child = command
        .args(&args)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| format!("Cannot start OpenDIA: {e}"))?;
    emit(&app, &id, "running", "OpenDIA started");
    let out_task = child.stdout.take().map(|stdout| {
        tokio::spawn(stream_log(
            app.clone(),
            id.clone(),
            stdout,
            "stdout",
            log.clone(),
        ))
    });
    let err_task = child.stderr.take().map(|stderr| {
        tokio::spawn(stream_log(
            app.clone(),
            id.clone(),
            stderr,
            "stderr",
            log.clone(),
        ))
    });
    let end = tokio::select! {
        status = child.wait() => match status {
            Ok(s) if s.success() => Ok("OpenDIA completed successfully".to_owned()),
            Ok(s) => Err(format!("OpenDIA exited with status {s}")),
            Err(e) => Err(format!("Cannot wait for OpenDIA: {e}"))
        },
        _ = &mut cancel_rx => {
            child.kill().await.map_err(|e| format!("Could not cancel OpenDIA: {e}"))?;
            let _ = child.wait().await;
            Ok("CANCELLED".to_owned())
        }
    };
    // Drain both pipes before completing so the saved log cannot be truncated.
    if let Some(task) = out_task {
        let _ = task.await;
    }
    if let Some(task) = err_task {
        let _ = task.await;
    }
    // dir remains alive until the child has finished, and is removed on drop.
    end
}

#[tauri::command]
pub async fn start_analysis(
    app: AppHandle,
    state: State<'_, AppState>,
    config: AnalysisConfig,
) -> Result<String, String> {
    // Reserve the one local worker before spawning. No concurrent analysis in this MVP.
    let id = format!(
        "job-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|e| e.to_string())?
            .as_nanos()
    );
    let (tx, rx) = oneshot::channel();
    {
        let mut guard = state.active.lock().map_err(|e| e.to_string())?;
        if guard.is_some() {
            return Err("Another analysis is already running".into());
        }
        *guard = Some(ActiveJob { cancel: Some(tx) });
    }
    let state_copy = state.inner().active.clone();
    let last_log = state.inner().last_log.clone();
    if let Ok(mut guard) = last_log.lock() {
        *guard = None;
    }
    let app_copy = app.clone();
    let id_copy = id.clone();
    tauri::async_runtime::spawn(async move {
        emit(
            &app_copy,
            &id_copy,
            "preparing",
            "Validating and preparing the analysis",
        );
        let result = run_job(
            app_copy.clone(),
            id_copy.clone(),
            config,
            rx,
            last_log.clone(),
        )
        .await;
        let (status, message) = match result {
            Ok(s) if s == "CANCELLED" => ("cancelled", "Analysis cancelled".to_string()),
            Ok(s) => ("completed", s),
            Err(e) => ("failed", e),
        };
        if let Ok(guard) = last_log.lock() {
            if let Some(path) = guard.as_ref() {
                if let Ok(mut file) = OpenOptions::new().append(true).open(path) {
                    let _ = writeln!(file, "[gui] [{status}] {message}");
                }
            }
        }
        emit(&app_copy, &id_copy, status, message);
        if let Ok(mut guard) = state_copy.lock() {
            *guard = None;
        }
    });
    Ok(id)
}

#[tauri::command]
pub fn cancel_analysis(state: State<'_, AppState>) -> Result<(), String> {
    let mut guard = state.active.lock().map_err(|e| e.to_string())?;
    let job = guard.as_mut().ok_or("No active analysis")?;
    let tx = job.cancel.take().ok_or("Cancellation already requested")?;
    let _ = tx.send(());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn registry_detects_compound_suffixes() {
        let registry = registry().unwrap();
        assert_eq!(
            known_format(&registry, Path::new("run.MZML.GZ"), "raw")
                .unwrap()
                .handling,
            "gunzip"
        );
        assert_eq!(
            known_format(&registry, Path::new("run.d.zip"), "raw")
                .unwrap()
                .handling,
            "unzip_d"
        );
        assert_eq!(
            known_format(&registry, Path::new("proteins.fas"), "reference")
                .unwrap()
                .handling,
            "copy_to_fasta"
        );
        assert!(known_format(&registry, Path::new("run.tsv"), "raw").is_none());
    }
    #[test]
    fn zero_threads_passes_validation_and_is_forwarded() {
        let dir = tempfile::tempdir().unwrap();
        let raw = dir.path().join("sample.mzML");
        let reference = dir.path().join("library.pqp");
        File::create(&raw).unwrap();
        File::create(&reference).unwrap();
        let config = AnalysisConfig {
            executable: std::env::current_exe()
                .unwrap()
                .to_string_lossy()
                .into_owned(),
            raw_files: vec![raw.to_string_lossy().into_owned()],
            reference: reference.to_string_lossy().into_owned(),
            output_dir: dir.path().to_string_lossy().into_owned(),
            library_mode: "auto".into(),
            working_format: "sqlite".into(),
            ion_mobility: "auto".into(),
            threads: Some(0),
            keep_intermediates: false,
            extra_args: String::new(),
            rt_window: None,
            ms1_mz_window: None,
            ms1_mz_unit: "ppm".into(),
            ms2_mz_window: None,
            ms2_mz_unit: "ppm".into(),
            max_concurrent_swaths: None,
            write_chromatograms: false,
            write_mobilograms: false,
            result_format: "tsv".into(),
            prediction_nce: None,
            instrument_index: None,
        };
        let extras = validate(&config, &registry().unwrap()).unwrap();
        let args = build_args(&config, &[raw], &reference, extras);
        assert!(args
            .windows(2)
            .any(|pair| pair[0] == "-threads" && pair[1] == "0"));
    }
    #[test]
    fn managed_parameters_cannot_be_overridden() {
        assert!(split_advanced("-out_dir /tmp/injected").is_err());
        assert!(split_advanced("-tr=other.fasta").is_err());
        assert!(split_advanced("-threads 8").is_err());
        assert_eq!(
            split_advanced("-x 'two words'").unwrap().last().unwrap(),
            "two words"
        );
    }
}

const MAX_DOCUMENT_BYTES: u64 = 8 * 1024 * 1024;

fn read_document(path: &Path) -> Result<String, String> {
    let metadata =
        fs::metadata(path).map_err(|e| format!("Cannot read {}: {e}", path.display()))?;
    if metadata.len() > MAX_DOCUMENT_BYTES {
        return Err("Document exceeds 8 MiB limit".into());
    }
    fs::read_to_string(path).map_err(|e| format!("Cannot read UTF-8 document: {e}"))
}

fn parse_manifest(path: &Path, content: &str) -> Result<Vec<String>, String> {
    let suffix = path
        .extension()
        .and_then(|x| x.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let entries: Vec<String> = if suffix == "json" {
        let value: serde_json::Value = serde_json::from_str(content).map_err(|e| e.to_string())?;
        let files = value
            .as_array()
            .or_else(|| value.get("rawFiles").and_then(|v| v.as_array()))
            .ok_or("JSON manifest must be a string array or an object with rawFiles array")?;
        files
            .iter()
            .map(|v| {
                v.as_str()
                    .map(str::to_owned)
                    .ok_or("JSON rawFiles must contain strings")
            })
            .collect::<Result<Vec<_>, _>>()?
    } else {
        let lines: Vec<&str> = content
            .lines()
            .map(str::trim)
            .filter(|s| !s.is_empty() && !s.starts_with('#'))
            .collect();
        let path_names = [
            "path",
            "file",
            "filename",
            "file_path",
            "filepath",
            "raw_path",
            "raw_file",
            "raw_file_path",
        ];
        let header = lines.first().map(|v| {
            v.split('\t')
                .map(|s| s.trim().trim_matches('"').to_ascii_lowercase())
                .collect::<Vec<_>>()
        });
        let path_col = header.as_ref().and_then(|cols| {
            cols.iter()
                .position(|col| path_names.contains(&col.as_str()))
        });
        // A tabular manifest must name the path column; no guessing from metadata columns.
        if suffix == "tsv" && path_col.is_none() && lines.iter().any(|v| v.contains('\t')) {
            return Err("TSV manifest needs a path/file_path/filename column".into());
        }
        lines
            .into_iter()
            .skip(usize::from(path_col.is_some()))
            .enumerate()
            .map(|(i, line)| {
                let field = match path_col {
                    Some(col) => line
                        .split('\t')
                        .nth(col)
                        .ok_or_else(|| format!("Missing path at manifest row {}", i + 2))?,
                    None => line,
                };
                Ok(field.trim().trim_matches('"').to_string())
            })
            .collect::<Result<Vec<_>, String>>()?
    };
    if entries.is_empty() {
        return Err("Manifest contains no raw inputs".into());
    }
    if entries.len() > 20_000 {
        return Err("Manifest contains more than 20,000 entries".into());
    }
    let formats = registry()?;
    let parent = path.parent().ok_or("Manifest has no parent directory")?;
    let mut seen = HashSet::new();
    let mut paths = Vec::new();
    for (i, item) in entries.iter().enumerate() {
        if item.is_empty() {
            return Err(format!("Empty path in manifest at entry {}", i + 1));
        }
        let given = Path::new(item);
        let candidate = if given.is_absolute() {
            given.to_path_buf()
        } else {
            parent.join(given)
        };
        let candidate = candidate
            .canonicalize()
            .map_err(|e| format!("Manifest input {} ({}): {e}", i + 1, item))?;
        let format = known_format(&formats, &candidate, "raw").ok_or_else(|| {
            format!(
                "Unsupported raw format in manifest: {}",
                candidate.display()
            )
        })?;
        if format.suffix == ".d" && !candidate.is_dir() {
            return Err(format!("Expected .d directory: {}", candidate.display()));
        }
        if format.suffix != ".d" && !candidate.is_file() {
            return Err(format!("Expected raw file: {}", candidate.display()));
        }
        let name = candidate.to_string_lossy().to_string();
        if seen.insert(name.clone()) {
            paths.push(name);
        }
    }
    Ok(paths)
}

#[tauri::command]
pub fn load_manifest(path: String) -> Result<Vec<String>, String> {
    let file = Path::new(&path);
    let content = read_document(file)?;
    parse_manifest(file, &content)
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AnalysisProfile {
    schema_version: u32,
    kind: String,
    config: AnalysisConfig,
}

#[tauri::command]
pub fn save_profile(path: String, mut config: AnalysisConfig) -> Result<(), String> {
    // An AppImage's mounted path changes between launches: never persist it as a profile setting.
    if bundled_engine().as_deref() == Some(Path::new(&config.executable)) {
        config.executable.clear();
    }
    let payload = serde_json::to_vec_pretty(&AnalysisProfile {
        schema_version: 1,
        kind: "opendia-gui-profile".into(),
        config,
    })
    .map_err(|e| e.to_string())?;
    if payload.len() as u64 > MAX_DOCUMENT_BYTES {
        return Err("Profile exceeds 8 MiB limit".into());
    }
    let target = Path::new(&path);
    let parent = target.parent().ok_or("Profile path has no parent")?;
    let mut tmp = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    tmp.write_all(&payload).map_err(|e| e.to_string())?;
    tmp.persist(target).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn load_profile(path: String) -> Result<AnalysisConfig, String> {
    let text = read_document(Path::new(&path))?;
    let mut profile: AnalysisProfile =
        serde_json::from_str(&text).map_err(|e| format!("Invalid profile: {e}"))?;
    if profile.schema_version != 1 || profile.kind != "opendia-gui-profile" {
        return Err("Unsupported OpenDIA GUI profile version/type".into());
    }
    if profile.config.executable.is_empty() {
        if let Some(path) = bundled_engine() {
            profile.config.executable = path.to_string_lossy().into_owned();
        }
    }
    Ok(profile.config)
}

#[tauri::command]
pub fn export_log(state: State<'_, AppState>, path: String) -> Result<(), String> {
    let source = state
        .last_log
        .lock()
        .map_err(|e| e.to_string())?
        .clone()
        .ok_or("No run log available")?;
    let target = Path::new(&path);
    if source == target {
        return Ok(());
    }
    fs::copy(source, target).map_err(|e| format!("Cannot save log: {e}"))?;
    Ok(())
}

#[tauri::command]
pub async fn get_opendia_help(
    app: AppHandle,
    executable: String,
    detailed: bool,
) -> Result<String, String> {
    if !Path::new(&executable).is_file() {
        return Err("Choose a valid OpenDIA executable first".into());
    }
    let mut command = Command::new(&executable);
    apply_bundled_runtime(&app, &mut command, &executable);
    command
        .arg(if detailed { "--helphelp" } else { "--help" })
        .kill_on_drop(true);
    let output = timeout(Duration::from_secs(20), command.output())
        .await
        .map_err(|_| "OpenDIA help timed out after 20 seconds")?
        .map_err(|e| format!("Cannot call OpenDIA help: {e}"))?;
    let text = format!(
        "{}{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    if text.len() > MAX_DOCUMENT_BYTES as usize {
        return Err("OpenDIA help exceeds 8 MiB".into());
    }
    if text.trim().is_empty() {
        return Err(format!(
            "OpenDIA returned no help (status {})",
            output.status
        ));
    }
    Ok(text)
}

#[cfg(test)]
mod profile_manifest_tests {
    use super::*;
    #[test]
    fn manifest_resolves_relative_paths_and_deduplicates() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("run.mzML"), "test").unwrap();
        let manifest = dir.path().join("inputs.tsv");
        let result = parse_manifest(
            &manifest,
            "accession\tfile_path\nPXD1\trun.mzML\nPXD1\trun.mzML\n",
        )
        .unwrap();
        assert_eq!(
            result,
            vec![dir.path().join("run.mzML").to_string_lossy().to_string()]
        );
        assert!(parse_manifest(&manifest, "accession\tsample\nPXD1\trun.mzML").is_err());
    }
    #[test]
    fn json_manifest_accepts_array() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("run.raw"), "test").unwrap();
        let manifest = dir.path().join("inputs.json");
        assert_eq!(
            parse_manifest(&manifest, r#"{"rawFiles":["run.raw"]}"#)
                .unwrap()
                .len(),
            1
        );
        assert!(parse_manifest(&manifest, r#"{"rawFiles":[5]}"#).is_err());
    }
}

// Read-only, bounded discovery of finished OpenDIA TSV outputs; no scientific reprocessing.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResultArtifact {
    path: String,
    name: String,
    kind: String,
    bytes: u64,
}

fn artifact_kind(name: &str) -> Option<&'static str> {
    let n = name.to_ascii_lowercase();
    if !n.ends_with(".tsv") {
        return None;
    }
    if n.ends_with(".results.tsv") {
        return Some("results");
    }
    if n.contains("protein") && (n.contains("matrix") || n.ends_with(".protein.tsv")) {
        return Some("protein");
    }
    if n.contains("peptide") && (n.contains("matrix") || n.ends_with(".peptide.tsv")) {
        return Some("peptide");
    }
    None
}

const MAX_RESULT_BYTES: u64 = 128 * 1024 * 1024;

#[tauri::command]
pub fn discover_result_artifacts(output_dir: String) -> Result<Vec<ResultArtifact>, String> {
    let root = Path::new(&output_dir);
    if !root.is_absolute() || !root.is_dir() {
        return Err("Choose a valid absolute analysis output directory".into());
    }
    let mut artifacts = Vec::new();
    for entry in fs::read_dir(root).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let filename = entry.file_name().to_string_lossy().into_owned();
        let Some(kind) = artifact_kind(&filename) else {
            continue;
        };
        // Don't follow symlinks into arbitrary directories.
        let meta = fs::symlink_metadata(entry.path()).map_err(|e| e.to_string())?;
        if !meta.is_file() || meta.file_type().is_symlink() {
            continue;
        }
        artifacts.push(ResultArtifact {
            path: entry.path().to_string_lossy().into_owned(),
            name: filename,
            kind: kind.into(),
            bytes: meta.len(),
        });
        if artifacts.len() > 1000 {
            return Err("Output directory contains too many matching artifacts".into());
        }
    }
    artifacts.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(artifacts)
}

#[tauri::command]
pub fn read_result_artifact(output_dir: String, path: String) -> Result<String, String> {
    let root = Path::new(&output_dir)
        .canonicalize()
        .map_err(|e| e.to_string())?;
    let target = Path::new(&path);
    if !target.is_absolute()
        || !target
            .parent()
            .is_some_and(|p| p.canonicalize().ok().as_deref() == Some(root.as_path()))
    {
        return Err("Artifact must belong directly to the selected output directory".into());
    }
    let meta = fs::symlink_metadata(target).map_err(|e| e.to_string())?;
    if !meta.is_file() || meta.file_type().is_symlink() || meta.len() > MAX_RESULT_BYTES {
        return Err("Artifact is not a regular TSV or exceeds 128 MiB; use manual streaming TSV import for large exports".into());
    }
    let filename = target.file_name().and_then(|s| s.to_str()).unwrap_or("");
    if artifact_kind(filename).is_none() {
        return Err("Unsupported output artifact type".into());
    }
    let file = File::open(target).map_err(|e| format!("Could not open TSV artifact: {e}"))?;
    let mut text = String::new();
    file.take(MAX_RESULT_BYTES + 1)
        .read_to_string(&mut text)
        .map_err(|e| format!("Could not decode UTF-8 TSV artifact: {e}"))?;
    if text.len() as u64 > MAX_RESULT_BYTES {
        return Err("TSV artifact exceeds 128 MiB".into());
    }
    Ok(text)
}

#[cfg(test)]
mod result_artifact_tests {
    use super::*;
    #[test]
    fn detects_supported_output_names_without_matching_unrelated_files() {
        assert_eq!(artifact_kind("sample.results.tsv"), Some("results"));
        assert_eq!(artifact_kind("sample.peptide_matrix.tsv"), Some("peptide"));
        assert_eq!(artifact_kind("sample.matrix.protein.tsv"), Some("protein"));
        assert_eq!(artifact_kind("sample.results.parquet"), None);
        assert_eq!(artifact_kind("unrelated.tsv"), None);
    }
    #[test]
    fn discovery_only_lists_supported_top_level_artifacts() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("run.results.tsv"), "a\tb\n").unwrap();
        fs::write(dir.path().join("other.tsv"), "a\tb\n").unwrap();
        let root = dir.path().to_string_lossy().into_owned();
        let files = discover_result_artifacts(root.clone()).unwrap();
        assert_eq!(files.len(), 1);
        assert!(read_result_artifact(root.clone(), files[0].path.clone())
            .unwrap()
            .contains("a\tb"));
        assert!(read_result_artifact(
            root,
            dir.path().join("other.tsv").to_string_lossy().into_owned()
        )
        .is_err());
    }
}
