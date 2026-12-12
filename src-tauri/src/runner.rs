//! Local OpenDIA execution. Never uses a shell or executes text from model responses.
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, State};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tokio::sync::oneshot;
use tokio::time::{timeout, Duration};

const MAX_STAGED_BYTES: u64 = 1024 * 1024 * 1024 * 1024; // fail-closed 1 TiB input cap

/// GUI settings for the rewritten OpenDIA CLI. Mirrors `src/command.ts`; unknown (legacy) fields are ignored.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AnalysisConfig {
    executable: String,
    raw_files: Vec<String>,
    reference: String,
    output_dir: String,
    threads: Option<u32>,
    extra_args: String,
    scoring_library: String,
    library_decoys: String,
    debug_level: Option<f64>,
    report_q: Option<f64>,
    peptide_q: Option<f64>,
    protein_q: Option<f64>,
    inference_context: String,
    output_format: String,
    peakmaps_out: bool,
    peakmaps_q: Option<f64>,
    peakmaps_rt_padding: Option<f64>,
    peakmaps_decoys: bool,
    features_out: bool,
    no_rt_refine: bool,
    cross_run_rt: bool,
    ipf_enabled: bool,
    ipf_propagate: bool,
    ipf_max_report_pep: Option<f64>,
    im_array_as_vssc: bool,
    enzyme: String,
    fixed_mods: Vec<String>,
    variable_mods: Vec<String>,
    max_variable_mods: Option<f64>,
    prefilter_pairs: Option<f64>,
    survey_runs: Option<f64>,
    missed_cleavages: Option<f64>,
    min_length: Option<f64>,
    max_length: Option<f64>,
    min_charge: Option<f64>,
    max_charge: Option<f64>,
    fragments: Option<f64>,
    fasta_instrument: String,
    fasta_nce: Option<f64>,
    library_im: String,
}

impl Default for AnalysisConfig {
    fn default() -> Self {
        Self {
            executable: String::new(),
            raw_files: Vec::new(),
            reference: String::new(),
            output_dir: String::new(),
            threads: None,
            extra_args: String::new(),
            scoring_library: String::new(),
            library_decoys: "library".into(),
            debug_level: None,
            report_q: None,
            peptide_q: None,
            protein_q: None,
            inference_context: "run-specific".into(),
            output_format: "tsv".into(),
            peakmaps_out: true,
            peakmaps_q: None,
            peakmaps_rt_padding: None,
            peakmaps_decoys: false,
            features_out: false,
            no_rt_refine: false,
            cross_run_rt: true,
            ipf_enabled: false,
            ipf_propagate: true,
            ipf_max_report_pep: None,
            im_array_as_vssc: false,
            enzyme: DEFAULT_ENZYME.into(),
            fixed_mods: DEFAULT_FIXED_MODS.iter().map(|m| m.to_string()).collect(),
            variable_mods: DEFAULT_VARIABLE_MODS.iter().map(|m| m.to_string()).collect(),
            max_variable_mods: None,
            prefilter_pairs: None,
            survey_runs: None,
            missed_cleavages: None,
            min_length: None,
            max_length: None,
            min_charge: None,
            max_charge: None,
            fragments: None,
            fasta_instrument: "auto".into(),
            fasta_nce: None,
            library_im: "auto".into(),
        }
    }
}

const DEFAULT_ENZYME: &str = "Trypsin/P";
const DEFAULT_FIXED_MODS: &[&str] = &["Carbamidomethyl (C)"];
const DEFAULT_VARIABLE_MODS: &[&str] = &["Oxidation (M)"];

/// A residue modification as OpenMS names it, "Phospho (S)". OpenDIA checks the name; terminal ones are refused.
fn is_residue_mod(name: &str) -> bool {
    let b = name.as_bytes();
    b.len() > 4
        && !b[0].is_ascii_whitespace()
        && b[0] != b'-'
        && name.ends_with(')')
        && b[b.len() - 2].is_ascii_uppercase()
        && name[..b.len() - 2].ends_with(" (")
}

fn same_mods(list: &[String], defaults: &[&str]) -> bool {
    list.len() == defaults.len() && list.iter().all(|m| defaults.contains(&m.as_str()))
}

/// Options written by the GUI. Advanced arguments may add others but never override these.
const RESERVED: &[&str] = &[
    "in", "lib", "fasta", "out_dir", "ini", "write_ini", "help", "helphelp", "version", "threads", "debug",
    "library:scoring_lib", "library:decoys", "report:q", "report:peptide_q", "report:protein_q",
    "report:inference_context", "report:output_format", "report:peakmaps_out", "report:peakmaps_q",
    "report:peakmaps_rt_padding", "report:peakmaps_decoys", "report:features_out", "calibration:no_rt_refine",
    "calibration:no_cross_run_rt", "ipf:enable", "ipf:no_propagate", "ipf:max_report_pep",
    "calibration:im_array_as_vssc", "fasta_library:prefilter_pairs", "fasta_library:survey_runs",
    "fasta_library:missed_cleavages", "fasta_library:min_length", "fasta_library:max_length",
    "fasta_library:min_charge", "fasta_library:max_charge", "fasta_library:fragments",
    "fasta_library:instrument", "fasta_library:nce", "fasta_library:library_im", "fasta_library:enzyme",
    "fasta_library:fixed_mods", "fasta_library:variable_mods", "fasta_library:max_variable_mods",
];

fn is_fasta(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| matches!(e.to_ascii_lowercase().as_str(), "fasta" | "fas" | "fa"))
}

/// (flag, value, min, max, integer)
fn number_rules(c: &AnalysisConfig) -> [(&'static str, Option<f64>, f64, f64, bool); 17] {
    [
        ("report:q", c.report_q, 0.0, 1.0, false),
        ("report:peptide_q", c.peptide_q, 0.0, 1.0, false),
        ("report:protein_q", c.protein_q, 0.0, 1.0, false),
        ("report:peakmaps_q", c.peakmaps_q, 0.0, 1.0, false),
        ("report:peakmaps_rt_padding", c.peakmaps_rt_padding, 0.0, 3600.0, false),
        ("debug", c.debug_level, 0.0, 10.0, true),
        ("fasta_library:prefilter_pairs", c.prefilter_pairs, 0.0, 1e9, true),
        ("fasta_library:survey_runs", c.survey_runs, 0.0, 1e6, true),
        ("fasta_library:missed_cleavages", c.missed_cleavages, 0.0, 10.0, true),
        ("fasta_library:max_variable_mods", c.max_variable_mods, 0.0, 5.0, true),
        ("fasta_library:min_length", c.min_length, 4.0, 100.0, true),
        ("fasta_library:max_length", c.max_length, 4.0, 100.0, true),
        ("fasta_library:min_charge", c.min_charge, 1.0, 10.0, true),
        ("fasta_library:max_charge", c.max_charge, 1.0, 10.0, true),
        ("fasta_library:fragments", c.fragments, 5.0, 99.0, true),
        ("fasta_library:nce", c.fasta_nce, 0.0, 100.0, false),
        ("ipf:max_report_pep", c.ipf_enabled.then_some(c.ipf_max_report_pep).flatten(), 0.0, 1.0, false),
    ]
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

/// Folder of the app's bundled resources, set once at start-up (see `lib.rs`).
pub static RESOURCE_DIR: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();

const ENGINE_BINARY: &str = if cfg!(windows) { "OpenDIA.exe" } else { "OpenDIA" };

/// OpenDIA inside a portable engine folder (`<root>/bin/OpenDIA`), as packaged by `engine/package.sh`.
fn engine_in(root: &Path) -> Option<PathBuf> {
    let path = root.join("bin").join(ENGINE_BINARY);
    path.is_file().then_some(path)
}

// The engine shipped with the app. A manually selected executable always takes precedence.
fn bundled_engine() -> Option<PathBuf> {
    RESOURCE_DIR.get().and_then(|dir| engine_in(&dir.join("opendia")))
}

/// The engine folder of `executable` (`<root>/bin/OpenDIA`), or of the engine the app would use when it is empty.
pub fn engine_root(executable: &str) -> Option<PathBuf> {
    let exe = if executable.trim().is_empty() { bundled_engine().or_else(installed_engine)? } else { PathBuf::from(executable) };
    exe.parent().filter(|bin| bin.ends_with("bin")).and_then(Path::parent).map(Path::to_path_buf)
}

#[tauri::command]
pub fn get_bundled_opendia() -> Option<String> {
    bundled_engine()
        .or_else(installed_engine)
        .map(|p| p.to_string_lossy().into_owned())
}

/// An engine put on PATH by its install script: PATH holds a launcher (or a link to it) in the
/// engine folder; run the real binary next to it so the environment below applies.
fn installed_engine() -> Option<PathBuf> {
    let names: &[&str] = if cfg!(windows) { &["OpenDIA.cmd", "OpenDIA.exe"] } else { &["OpenDIA"] };
    let mut dirs: Vec<PathBuf> = std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).collect();
    // Apps started from the Finder or a desktop menu do not see the shell PATH: also look where
    // install.sh links it, and in the folder install.ps1 records.
    if let Some(home) = std::env::var_os("HOME") {
        dirs.push(PathBuf::from(home).join(".local/bin"));
    }
    if let Some(home) = std::env::var_os("OPENDIA_HOME") {
        dirs.push(PathBuf::from(home));
    }
    dirs.iter()
        .flat_map(|dir| names.iter().map(move |name| dir.join(name)))
        .find(|path| path.is_file())
        .map(|path| {
            let path = path.canonicalize().unwrap_or(path);
            path.parent().and_then(engine_in).unwrap_or(path)
        })
}

/// Environment for an OpenDIA from a portable engine folder: its private .NET runtime and Thermo
/// assemblies (needed for Thermo .raw). Libraries and OpenMS data are found next to the binary.
fn engine_env(executable: &Path) -> Vec<(&'static str, PathBuf)> {
    let Some(root) = executable.parent().filter(|bin| bin.ends_with("bin")).and_then(Path::parent) else {
        return Vec::new();
    };
    let mut env = Vec::new();
    let dotnet = root.join("dotnet");
    if dotnet.is_dir() {
        env.push(("DOTNET_ROOT", dotnet));
        // .NET needs libicu on Linux unless globalization is off; the Thermo reader does not need it.
        if cfg!(target_os = "linux") && std::env::var_os("DOTNET_SYSTEM_GLOBALIZATION_INVARIANT").is_none() {
            env.push(("DOTNET_SYSTEM_GLOBALIZATION_INVARIANT", PathBuf::from("1")));
        }
    }
    let managed = root.join("share/OpenMS/openms_thermo_bridge/managed");
    if managed.is_dir() {
        env.push(("OPENMS_THERMO_MANAGED_DIR", managed));
    }
    // The store folder chosen at install (opendia-worker install-engine --prediction-store), as the launchers do.
    if std::env::var_os("OPENDIA_PREDICTION_STORE").is_none() {
        if let Some(store) = std::fs::read_to_string(root.join("prediction-store.path")).ok().map(|t| t.trim().to_string()).filter(|t| !t.is_empty()) {
            env.push(("OPENDIA_PREDICTION_STORE", PathBuf::from(store)));
        }
    }
    env
}

fn apply_engine_env(cmd: &mut Command, executable: &str) {
    for (key, value) in engine_env(Path::new(executable)) {
        cmd.env(key, value);
    }
    // The app sends the usage record itself, so the engine launcher does not send one.
    cmd.env("OPENDIA_TELEMETRY_BY", "app");
}

fn registry() -> Result<FormatRegistry, String> {
    serde_json::from_str(include_str!("../../resources/formats.json"))
        .map_err(|err| format!("Invalid format registry: {err}"))
}

fn split_advanced(text: &str) -> Result<Vec<String>, String> {
    let args = shlex::split(text).ok_or("Advanced arguments contain an unmatched quote")?;
    for arg in &args {
        if let Some(stripped) = arg.strip_prefix('-').filter(|v| !v.starts_with(|c: char| c.is_ascii_digit())) {
            let key = stripped
                .trim_start_matches('-')
                .split('=')
                .next()
                .unwrap_or("");
            if key.is_empty() || RESERVED.contains(&key)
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
    for (flag, value, min, max, integer) in number_rules(config) {
        if let Some(v) = value {
            if !v.is_finite() || v < min || v > max || (integer && v.fract() != 0.0) {
                return Err(format!("Invalid value for -{flag}"));
            }
        }
    }
    if !matches!(config.library_decoys.as_str(), "library" | "predict")
        || !matches!(config.inference_context.as_str(), "run-specific" | "experiment-wide")
        || !matches!(config.output_format.as_str(), "tsv" | "parquet" | "both")
        || !matches!(
            config.fasta_instrument.as_str(),
            "auto" | "QE" | "Lumos" | "timsTOF" | "SciexTOF" | "ThermoTOF"
        )
        || !matches!(config.library_im.as_str(), "auto" | "on" | "off")
    {
        return Err("Invalid analysis option value".into());
    }
    let enzyme = config.enzyme.trim();
    if enzyme.is_empty() || enzyme.starts_with('-') || enzyme != config.enzyme {
        return Err("Invalid enzyme".into());
    }
    if let Some(bad) = config.fixed_mods.iter().chain(&config.variable_mods).find(|m| !is_residue_mod(m)) {
        return Err(format!("\"{bad}\" is not a residue modification such as Phospho (S)"));
    }
    if let Some(both) = config.fixed_mods.iter().find(|m| config.variable_mods.contains(m)) {
        return Err(format!("{both} cannot be both fixed and variable"));
    }
    let scoring = config.scoring_library.trim();
    if !scoring.is_empty() {
        let path = Path::new(scoring);
        let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
        if !path.is_absolute() || !path.is_file() || !matches!(ext.as_str(), "pqp" | "parquet") {
            return Err("Scoring library must be an existing absolute .pqp or .parquet file".into());
        }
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
    let fasta = is_fasta(reference);
    let mut args = vec!["-in".into()];
    args.extend(raw.iter().map(|p| p.to_string_lossy().into_owned()));
    args.extend([
        if fasta { "-fasta" } else { "-lib" }.into(),
        reference.to_string_lossy().into_owned(),
        "-out_dir".into(),
        config.output_dir.clone(),
    ]);
    if let Some(n) = config.threads {
        args.extend(["-threads".into(), n.to_string()]);
    }
    let scoring = config.scoring_library.trim();
    if !scoring.is_empty() {
        args.extend(["-library:scoring_lib".into(), scoring.into()]);
    }
    for (flag, value, default) in [
        // A FASTA library brings paired decoys: the library decoy choice is ignored then.
        ("library:decoys", if is_fasta(Path::new(&config.reference)) { "library" } else { config.library_decoys.as_str() }, "library"),
        ("report:inference_context", config.inference_context.as_str(), "run-specific"),
        ("report:output_format", config.output_format.as_str(), "tsv"),
    ] {
        if value != default {
            args.extend([format!("-{flag}"), value.to_string()]);
        }
    }
    for (flag, on) in [
        ("report:peakmaps_out", config.peakmaps_out),
        ("report:peakmaps_decoys", config.peakmaps_out && config.peakmaps_decoys),
        ("report:features_out", config.features_out),
        ("calibration:no_rt_refine", config.no_rt_refine),
        ("calibration:no_cross_run_rt", !config.cross_run_rt),
        ("ipf:enable", config.ipf_enabled),
        ("ipf:no_propagate", config.ipf_enabled && !config.ipf_propagate),
        ("calibration:im_array_as_vssc", config.im_array_as_vssc),
    ] {
        if on {
            args.push(format!("-{flag}"));
        }
    }
    for (flag, value, _, _, _) in number_rules(config) {
        let Some(v) = value else { continue };
        if (flag.starts_with("fasta_library:") && !fasta)
            || (flag.starts_with("report:peakmaps") && !config.peakmaps_out)
        {
            continue;
        }
        args.extend([format!("-{flag}"), v.to_string()]);
    }
    if fasta && config.enzyme != DEFAULT_ENZYME {
        args.extend(["-fasta_library:enzyme".into(), config.enzyme.clone()]);
    }
    // An empty list is allowed: the option with no values (for example no variable modifications).
    if fasta && !same_mods(&config.fixed_mods, DEFAULT_FIXED_MODS) {
        args.push("-fasta_library:fixed_mods".into());
        args.extend(config.fixed_mods.iter().cloned());
    }
    if fasta && !same_mods(&config.variable_mods, DEFAULT_VARIABLE_MODS) {
        args.push("-fasta_library:variable_mods".into());
        args.extend(config.variable_mods.iter().cloned());
    }
    if fasta && config.fasta_instrument != "auto" {
        args.extend(["-fasta_library:instrument".into(), config.fasta_instrument.clone()]);
    }
    if fasta && config.library_im != "auto" {
        args.extend(["-fasta_library:library_im".into(), config.library_im.clone()]);
    }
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
    apply_engine_env(&mut command, &config.executable);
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
            threads: Some(0),
            report_q: Some(0.05),
            ..AnalysisConfig::default()
        };
        let extras = validate(&config, &registry().unwrap()).unwrap();
        let args = build_args(&config, &[raw], &reference, extras);
        assert!(args
            .windows(2)
            .any(|pair| pair[0] == "-threads" && pair[1] == "0"));
        assert!(args.windows(2).any(|p| p[0] == "-lib" && p[1].ends_with("library.pqp")));
        assert!(args.windows(2).any(|p| p[0] == "-report:q" && p[1] == "0.05"));
        assert!(args.iter().any(|a| a == "-report:peakmaps_out"));
        assert!(!args.iter().any(|a| a.starts_with("-fasta_library:")));
    }
    #[test]
    fn calibration_and_ipf_defaults_and_flags() {
        let defaults = AnalysisConfig::default();
        assert!(defaults.cross_run_rt);
        assert!(!defaults.ipf_enabled);
        assert!(defaults.ipf_propagate);
        assert_eq!(defaults.ipf_max_report_pep, None);
        assert!(split_advanced("-calibration:no_cross_run_rt -ipf:enable -ipf:no_propagate -ipf:max_report_pep 0.5").is_err());

        let dir = tempfile::tempdir().unwrap();
        let raw = dir.path().join("sample.mzML");
        let reference = dir.path().join("library.pqp");
        File::create(&raw).unwrap();
        File::create(&reference).unwrap();
        let config = AnalysisConfig {
            executable: std::env::current_exe().unwrap().to_string_lossy().into_owned(),
            raw_files: vec![raw.to_string_lossy().into_owned()],
            reference: reference.to_string_lossy().into_owned(),
            output_dir: dir.path().to_string_lossy().into_owned(),
            cross_run_rt: false,
            ipf_enabled: true,
            ipf_propagate: false,
            ipf_max_report_pep: Some(0.25),
            ..AnalysisConfig::default()
        };
        let args = build_args(&config, &[raw], &reference, validate(&config, &registry().unwrap()).unwrap());
        for flag in ["-calibration:no_cross_run_rt", "-ipf:enable", "-ipf:no_propagate"] {
            assert!(args.iter().any(|arg| arg == flag), "missing {flag}");
        }
        assert!(args.windows(2).any(|p| p[0] == "-ipf:max_report_pep" && p[1] == "0.25"));
    }

    #[test]
    fn disabled_ipf_suboptions_are_ignored_without_validation() {
        let dir = tempfile::tempdir().unwrap();
        let raw = dir.path().join("sample.mzML");
        let reference = dir.path().join("library.pqp");
        File::create(&raw).unwrap();
        File::create(&reference).unwrap();
        let config = AnalysisConfig {
            executable: std::env::current_exe().unwrap().to_string_lossy().into_owned(),
            raw_files: vec![raw.to_string_lossy().into_owned()],
            reference: reference.to_string_lossy().into_owned(),
            output_dir: dir.path().to_string_lossy().into_owned(),
            ipf_max_report_pep: Some(2.0),
            ..AnalysisConfig::default()
        };
        let args = build_args(&config, &[raw], &reference, validate(&config, &registry().unwrap()).unwrap());
        assert!(!args.iter().any(|arg| arg.starts_with("-ipf:")));
    }

    #[test]
    fn fasta_digestion_and_modifications() {
        let dir = tempfile::tempdir().unwrap();
        let raw = dir.path().join("sample.mzML");
        let reference = dir.path().join("human.fasta");
        File::create(&raw).unwrap();
        File::create(&reference).unwrap();
        let base = AnalysisConfig {
            executable: std::env::current_exe().unwrap().to_string_lossy().into_owned(),
            raw_files: vec![raw.to_string_lossy().into_owned()],
            reference: reference.to_string_lossy().into_owned(),
            output_dir: dir.path().to_string_lossy().into_owned(),
            ..AnalysisConfig::default()
        };
        let registry = registry().unwrap();
        let args = build_args(&base, &[raw.clone()], &reference, validate(&base, &registry).unwrap());
        assert!(!args.iter().any(|a| a.contains("enzyme") || a.contains("_mods")), "defaults send nothing");
        let config = AnalysisConfig {
            enzyme: "Lys-C".into(),
            fixed_mods: vec![],
            variable_mods: vec!["Oxidation (M)".into(), "Phospho (S)".into(), "Ala->Arg (A)".into()],
            max_variable_mods: Some(2.0),
            ..base.clone()
        };
        let args = build_args(&config, &[raw], &reference, validate(&config, &registry).unwrap());
        let i = args.iter().position(|a| a == "-fasta_library:fixed_mods").unwrap();
        assert_eq!(args[i + 1..i + 5], ["-fasta_library:variable_mods", "Oxidation (M)", "Phospho (S)", "Ala->Arg (A)"]);
        assert!(args.windows(2).any(|p| p[0] == "-fasta_library:enzyme" && p[1] == "Lys-C"));
        assert!(args.windows(2).any(|p| p[0] == "-fasta_library:max_variable_mods" && p[1] == "2"));
        for bad in ["Acetyl (Protein N-term)", "-in (X)", "Phospho", "Phospho (s)"] {
            let c = AnalysisConfig { variable_mods: vec![bad.into()], ..base.clone() };
            assert!(validate(&c, &registry).is_err(), "{bad}");
        }
        let both = AnalysisConfig { variable_mods: vec!["Carbamidomethyl (C)".into()], ..base.clone() };
        assert!(validate(&both, &registry).is_err());
        assert!(validate(&AnalysisConfig { enzyme: "-in".into(), ..base }, &registry).is_err());
        assert!(split_advanced("-fasta_library:variable_mods x").is_err());
    }
    #[test]
    fn managed_parameters_cannot_be_overridden() {
        assert!(split_advanced("-out_dir /tmp/injected").is_err());
        assert!(split_advanced("-fasta=other.fasta").is_err());
        assert!(split_advanced("-report:q 0.05").is_err());
        assert!(split_advanced("-extraction:max_peaks 3 -scoring:seed -1").is_ok());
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
pub async fn get_opendia_help(executable: String, detailed: bool) -> Result<String, String> {
    if !Path::new(&executable).is_file() {
        return Err("Choose a valid OpenDIA executable first".into());
    }
    let mut command = Command::new(&executable);
    apply_engine_env(&mut command, &executable);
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
mod engine_tests {
    use super::*;

    #[test]
    fn portable_engine_gets_its_dotnet_and_thermo_folders() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("opendia-engine-0.2.0-linux-x64");
        fs::create_dir_all(root.join("bin")).unwrap();
        fs::create_dir_all(root.join("dotnet")).unwrap();
        fs::create_dir_all(root.join("share/OpenMS/openms_thermo_bridge/managed")).unwrap();
        fs::write(root.join("bin").join(ENGINE_BINARY), "").unwrap();
        let exe = engine_in(&root).expect("engine binary");
        let env: std::collections::HashMap<_, _> = engine_env(&exe).into_iter().collect();
        assert_eq!(env["DOTNET_ROOT"], root.join("dotnet"));
        assert_eq!(
            env["OPENMS_THERMO_MANAGED_DIR"],
            root.join("share/OpenMS/openms_thermo_bridge/managed")
        );
        // Any other OpenDIA (e.g. a build tree) runs with the environment it already has.
        assert!(engine_env(Path::new("/opt/openms/OpenDIA")).is_empty());
        assert!(engine_in(dir.path()).is_none());
    }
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
    // OpenDIA (2026-12+) writes the cross-run `precursors.tsv`; earlier builds wrote `<run>.results.tsv`.
    if n.ends_with(".results.tsv") || n == "precursors.tsv" {
        return Some("results");
    }
    if n.contains("precursor") && n.contains("matrix") {
        return Some("precursor");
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
const LARGE_RESULTS_MAX_Q: f64 = 0.05;

/// Stream a large results TSV and keep the header and rows whose run q-value is at most @p max_q.
fn filter_large_results(path: &Path, max_q: f64) -> Result<String, String> {
    use std::io::BufRead;
    let file = File::open(path).map_err(|e| format!("Could not open TSV artifact: {e}"))?;
    let mut lines = io::BufReader::new(file).lines();
    let header = lines
        .next()
        .ok_or("Results file is empty")?
        .map_err(|e| format!("Could not decode UTF-8 TSV artifact: {e}"))?;
    let q_index = header
        .trim_start_matches('\u{feff}')
        .split('\t')
        .position(|h| matches!(h.trim().to_ascii_lowercase().as_str(), "run_q_value" | "m_score" | "q_value"))
        .ok_or("Results TSV exceeds 128 MiB and has no run q-value column to filter on")?;
    let mut text = header;
    text.push('\n');
    for line in lines {
        let line = line.map_err(|e| format!("Could not decode UTF-8 TSV artifact: {e}"))?;
        let q = line.split('\t').nth(q_index).and_then(|v| v.trim().parse::<f64>().ok());
        if q.is_some_and(|q| q <= max_q) {
            text.push_str(&line);
            text.push('\n');
            if text.len() as u64 > MAX_RESULT_BYTES {
                return Err("Results rows at q <= 0.05 exceed 128 MiB; use manual streaming TSV import".into());
            }
        }
    }
    Ok(text)
}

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
    let filename = target.file_name().and_then(|s| s.to_str()).unwrap_or("");
    let kind = artifact_kind(filename);
    if kind.is_none() {
        return Err("Unsupported output artifact type".into());
    }
    if meta.is_file() && !meta.file_type().is_symlink() && meta.len() > MAX_RESULT_BYTES && kind == Some("results") {
        // OpenDIA's precursors table keeps every winner at 100 % FDR, including decoys. Keep the rows that
        // any identification summary can use instead of refusing the file.
        return filter_large_results(target, LARGE_RESULTS_MAX_Q);
    }
    if !meta.is_file() || meta.file_type().is_symlink() || meta.len() > MAX_RESULT_BYTES {
        return Err("Artifact is not a regular TSV or exceeds 128 MiB; use manual streaming TSV import for large exports".into());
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
        assert_eq!(artifact_kind("precursors.tsv"), Some("results"));
        assert_eq!(artifact_kind("protein_group_matrix.tsv"), Some("protein"));
        assert_eq!(artifact_kind("precursor_matrix.tsv"), Some("precursor"));
        assert_eq!(artifact_kind("peptides.tsv"), None);
        assert_eq!(artifact_kind("sample.peptide_matrix.tsv"), Some("peptide"));
        assert_eq!(artifact_kind("sample.matrix.protein.tsv"), Some("protein"));
        assert_eq!(artifact_kind("sample.results.parquet"), None);
        assert_eq!(artifact_kind("unrelated.tsv"), None);
    }
    #[test]
    fn large_results_keep_rows_within_q_cut() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("precursors.tsv");
        fs::write(&path, "feature_id\trun_q_value\n1\t0.001\n2\t0.5\n3\tNA\n4\t0.05\n").unwrap();
        let text = filter_large_results(&path, 0.05).unwrap();
        assert_eq!(text, "feature_id\trun_q_value\n1\t0.001\n4\t0.05\n");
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
