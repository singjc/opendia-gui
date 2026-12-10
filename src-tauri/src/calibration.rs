//! Per-run calibration reports that OpenDIA writes next to its results.
//!
//! * `<run>.calibration.parquet` (current): one row per calibration peptide (targets and decoys) with the evidence
//!   of every stage, and the fitted models as JSON in the footer (`opendia_calibration`). The rows are summarised
//!   here into plot-ready arrays so the page never receives the raw table.
//! * `<run>.calibration.json` (older OpenDIA): the fitted models only.
use parquet::file::reader::{FileReader, SerializedFileReader};
use parquet::record::Field;
use serde::Serialize;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{BufRead, BufReader};
use std::path::Path;
use tauri::command;

const JSON_SUFFIX: &str = ".calibration.json";
const PARQUET_SUFFIX: &str = ".calibration.parquet";
const MAX_REPORT_BYTES: u64 = 4 * 1024 * 1024;
const MAX_PARQUET_BYTES: u64 = 512 * 1024 * 1024;
const MAX_REPORTS: usize = 1000;
const MAX_ROWS: i64 = 2_000_000;
/// Anchors sent per run; more are thinned evenly (the counts stay exact).
const MAX_ANCHORS: usize = 20_000;
/// Anchors sent for all runs together: about 250 bytes each in JSON, so the response stays well under the
/// 16 MiB limit of the web worker however many runs there are (each run keeps at least `MIN_RUN_ANCHORS`).
const MAX_TOTAL_ANCHORS: usize = 40_000;
const MIN_RUN_ANCHORS: usize = 300;
const RT_BINS: usize = 60;
const PPM_BINS: usize = 90;
const IM_BINS: usize = 60;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalibrationReport {
    /// Run name: the file name without `.calibration.parquet` / `.calibration.json`.
    pub run: String,
    pub file: String,
    /// The fitted models (the JSON report, or the Parquet footer), or `None` when unreadable (see `error`).
    pub report: Option<Value>,
    /// What the models were fitted to; only in Parquet reports.
    pub evidence: Option<CalibrationEvidence>,
    pub error: Option<String>,
}

#[derive(Serialize, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CalibrationEvidence {
    pub panel_targets: usize,
    pub panel_decoys: usize,
    /// Peptides with a candidate peak in the calibration window.
    pub present_targets: usize,
    pub present_decoys: usize,
    pub anchors: usize,
    pub anchors_used: usize,
    pub library_rt_range: Option<[f64; 2]>,
    pub library_im_range: Option<[f64; 2]>,
    /// Anchor peptides (at most `MAX_ANCHORS`, evenly thinned), parallel arrays.
    pub anchor: AnchorPoints,
    /// Distance of every candidate peak from the final RT map, targets against decoys.
    pub rt_residual: Option<PairHistogram>,
    /// Signed fragment mass errors of the anchors, the points the mass model was fitted to.
    pub ms2_ppm: Option<Histogram>,
    /// Signed precursor (MS1) mass errors of the anchors' isotope peaks, the points the MS1 mass model was fitted to
    /// (reports from OpenDIA versions that calibrate the MS1 mass).
    pub ms1_ppm: Option<Histogram>,
    /// Distance of every candidate peak's 1/K0 from the fitted mobility line, targets against decoys
    /// (runs with ion mobility and reports that store the measured 1/K0).
    pub im_residual: Option<PairHistogram>,
}

#[derive(Serialize, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AnchorPoints {
    pub precursor_id: Vec<String>,
    pub sequence: Vec<Option<String>>,
    pub charge: Vec<Option<i64>>,
    pub library_rt: Vec<f64>,
    pub run_rt: Vec<f64>,
    pub residual: Vec<f64>,
    /// Library and measured 1/K0; `None` without mobility data.
    pub library_im: Vec<Option<f64>>,
    pub run_im: Vec<Option<f64>>,
    pub q: Vec<f64>,
    pub correlation: Vec<f64>,
    pub used: Vec<bool>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PairHistogram {
    pub lower: f64,
    pub upper: f64,
    pub target: Vec<u32>,
    pub decoy: Vec<u32>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Histogram {
    pub lower: f64,
    pub upper: f64,
    pub counts: Vec<u32>,
    pub total: usize,
}

#[command]
pub fn discover_calibration(output_dir: String) -> Result<Vec<CalibrationReport>, String> {
    let root = Path::new(&output_dir);
    if !root.is_absolute() || !root.is_dir() {
        return Err("Choose a valid absolute analysis output directory".into());
    }
    // Parquet wins over a JSON report of the same run (a folder re-analysed with a newer OpenDIA).
    let mut found: HashMap<String, (String, bool)> = HashMap::new();
    for entry in fs::read_dir(root).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let file = entry.file_name().to_string_lossy().into_owned();
        let (run, parquet) = if let Some(run) = file.strip_suffix(PARQUET_SUFFIX) {
            (run.to_string(), true)
        } else if let Some(run) = file.strip_suffix(JSON_SUFFIX) {
            (run.to_string(), false)
        } else {
            continue;
        };
        let meta = fs::symlink_metadata(entry.path()).map_err(|e| e.to_string())?;
        if !meta.is_file() || meta.file_type().is_symlink() {
            continue;
        }
        if found.get(&run).is_some_and(|(_, existing)| *existing) {
            continue;
        }
        found.insert(run, (file, parquet));
        if found.len() > MAX_REPORTS {
            return Err(format!("More than {MAX_REPORTS} calibration reports in this folder"));
        }
    }
    let mut reports: Vec<CalibrationReport> = found
        .into_iter()
        .map(|(run, (file, parquet))| {
            let path = root.join(&file);
            let parsed = if parquet { read_parquet(&path) } else { read_json(&path).map(|v| (v, None)) };
            match parsed {
                Ok((report, evidence)) => CalibrationReport { run, file, report: Some(report), evidence, error: None },
                Err(e) => CalibrationReport { run, file, report: None, evidence: None, error: Some(e) },
            }
        })
        .collect();
    reports.sort_by(|a, b| a.run.cmp(&b.run));
    let per_run = (MAX_TOTAL_ANCHORS / reports.len().max(1)).clamp(MIN_RUN_ANCHORS, MAX_ANCHORS);
    for ev in reports.iter_mut().filter_map(|r| r.evidence.as_mut()) {
        thin_anchors(&mut ev.anchor, per_run);
    }
    name_anchors(root, &mut reports);
    Ok(reports)
}

/// Keep at most `keep` anchors, evenly spread over the run. Outliers (not used for the map) are kept first,
/// up to half of the budget, so the plots still show what was rejected.
fn thin_anchors(a: &mut AnchorPoints, keep: usize) {
    let n = a.precursor_id.len();
    if n <= keep {
        return;
    }
    let outliers: Vec<usize> = (0..n).filter(|&i| !a.used[i]).collect();
    let outlier_step = outliers.len().div_ceil(keep / 2).max(1);
    let mut chosen: Vec<usize> = outliers.iter().copied().step_by(outlier_step).collect();
    let used: Vec<usize> = (0..n).filter(|&i| a.used[i]).collect();
    let room = keep - chosen.len();
    chosen.extend(used.iter().copied().step_by(used.len().div_ceil(room.max(1)).max(1)));
    chosen.sort_unstable();
    fn pick<T: Clone>(v: &mut Vec<T>, chosen: &[usize]) {
        if !v.is_empty() {
            *v = chosen.iter().map(|&i| v[i].clone()).collect();
        }
    }
    pick(&mut a.precursor_id, &chosen);
    pick(&mut a.sequence, &chosen);
    pick(&mut a.charge, &chosen);
    pick(&mut a.library_rt, &chosen);
    pick(&mut a.run_rt, &chosen);
    pick(&mut a.residual, &chosen);
    pick(&mut a.library_im, &chosen);
    pick(&mut a.run_im, &chosen);
    pick(&mut a.q, &chosen);
    pick(&mut a.correlation, &chosen);
    pick(&mut a.used, &chosen);
}

fn read_json(path: &Path) -> Result<Value, String> {
    if fs::metadata(path).map_err(|e| e.to_string())?.len() > MAX_REPORT_BYTES {
        return Err("The report is larger than 4 MB".into());
    }
    let text = fs::read_to_string(path).map_err(|e| format!("Could not read the report: {e}"))?;
    serde_json::from_str(&text).map_err(|e| format!("The report is not valid JSON: {e}"))
}

fn number(field: Option<&Field>) -> Option<f64> {
    match field? {
        Field::Double(x) => Some(*x),
        Field::Float(x) => Some(*x as f64),
        Field::Long(x) => Some(*x as f64),
        Field::Int(x) => Some(*x as f64),
        _ => None,
    }
    .filter(|v| v.is_finite())
}
fn flag(field: Option<&Field>) -> bool {
    match field {
        Some(Field::Bool(b)) => *b,
        Some(Field::Long(x)) => *x != 0,
        Some(Field::Int(x)) => *x != 0,
        _ => false,
    }
}
fn text(field: Option<&Field>) -> Option<String> {
    match field? {
        Field::Str(s) => Some(s.clone()),
        Field::Long(x) => Some(x.to_string()),
        Field::Int(x) => Some(x.to_string()),
        _ => None,
    }
}
fn floats(field: Option<&Field>) -> Vec<f64> {
    match field {
        Some(Field::ListInternal(list)) => list.elements().iter().filter_map(|f| number(Some(f))).collect(),
        _ => Vec::new(),
    }
}

/// Linear interpolation on the map knots with linear extension at the ends.
fn map_rt(xs: &[f64], ys: &[f64], x: f64) -> f64 {
    let n = xs.len();
    if n == 0 {
        return f64::NAN;
    }
    if n == 1 {
        return ys[0];
    }
    let i = match xs.partition_point(|&k| k <= x) {
        0 => 1,
        p if p >= n => n - 1,
        p => p,
    };
    let span = xs[i] - xs[i - 1];
    if span == 0.0 { ys[i] } else { ys[i - 1] + (ys[i] - ys[i - 1]) * (x - xs[i - 1]) / span }
}

fn knots(report: &Value) -> (Vec<f64>, Vec<f64>) {
    let list = |key: &str| -> Vec<f64> {
        report["rt"][key].as_array().map(|a| a.iter().filter_map(Value::as_f64).collect()).unwrap_or_default()
    };
    let (x, y) = (list("knots_library_rt"), list("knots_run_rt_s"));
    if x.len() == y.len() { (x, y) } else { (Vec::new(), Vec::new()) }
}

fn bin(value: f64, lower: f64, upper: f64, bins: usize) -> Option<usize> {
    if !(value >= lower && value < upper) {
        return None;
    }
    Some((((value - lower) / (upper - lower)) * bins as f64) as usize).map(|b| b.min(bins - 1))
}

struct Row {
    id: String,
    decoy: bool,
    present: bool,
    library_rt: Option<f64>,
    library_im: Option<f64>,
    candidate_rt: Option<f64>,
    candidate_im: Option<f64>,
    anchor: bool,
    used: bool,
    residual: Option<f64>,
    q: Option<f64>,
    correlation: Option<f64>,
    ppm: Vec<f64>,
    ms1_ppm: Vec<f64>,
}

/// The model JSON of one calibration report file (`.calibration.parquet` footer or `.calibration.json`).
/// Reads only the Parquet footer, not the rows.
pub fn read_report_models(path: &Path) -> Result<Value, String> {
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    if name.ends_with(PARQUET_SUFFIX) { open_parquet(path).map(|(_, report)| report) } else { read_json(path) }
}

/// True for a calibration report file name of either format.
pub fn is_report_file(name: &str) -> bool {
    name.ends_with(PARQUET_SUFFIX) || name.ends_with(JSON_SUFFIX)
}

fn open_parquet(path: &Path) -> Result<(SerializedFileReader<File>, Value), String> {
    if fs::metadata(path).map_err(|e| e.to_string())?.len() > MAX_PARQUET_BYTES {
        return Err("The report is larger than 512 MB".into());
    }
    let reader = SerializedFileReader::new(File::open(path).map_err(|e| format!("Could not open the report: {e}"))?)
        .map_err(|e| format!("The report is not a readable Parquet file: {e}"))?;
    let models = reader.metadata().file_metadata().key_value_metadata()
        .and_then(|kv| kv.iter().find(|item| item.key == "opendia_calibration"))
        .and_then(|item| item.value.clone())
        .ok_or("The report has no calibration models")?;
    let report: Value = serde_json::from_str(&models).map_err(|e| format!("The calibration models are not valid JSON: {e}"))?;
    Ok((reader, report))
}

fn read_parquet(path: &Path) -> Result<(Value, Option<CalibrationEvidence>), String> {
    let (reader, report) = open_parquet(path)?;
    let meta = reader.metadata().file_metadata();
    if meta.num_rows() > MAX_ROWS {
        return Err("The report has more rows than expected for a calibration panel".into());
    }

    let mut rows = Vec::with_capacity(meta.num_rows().max(0) as usize);
    for row in reader.get_row_iter(None).map_err(|e| e.to_string())? {
        let row = row.map_err(|e| e.to_string())?;
        let cols: HashMap<&str, &Field> = row.get_column_iter().map(|(k, v)| (k.as_str(), v)).collect();
        let get = |name: &str| cols.get(name).copied();
        rows.push(Row {
            id: text(get("precursor_id")).unwrap_or_default(),
            decoy: flag(get("is_decoy")),
            present: flag(get("present")),
            library_rt: number(get("library_rt")),
            library_im: number(get("library_im_vssc")).filter(|v| *v > 0.0),
            candidate_rt: number(get("candidate_rt_s")),
            candidate_im: number(get("candidate_im_vssc")).filter(|v| *v > 0.0),
            anchor: flag(get("is_anchor")),
            used: flag(get("anchor_used")),
            residual: number(get("rt_residual_s")),
            q: number(get("anchor_q")),
            correlation: number(get("candidate_correlation")),
            ppm: floats(get("ms2_ppm")),
            ms1_ppm: floats(get("ms1_ppm")),
        });
    }
    Ok((report.clone(), Some(summarise(&report, &rows))))
}

fn summarise(report: &Value, rows: &[Row]) -> CalibrationEvidence {
    let mut ev = CalibrationEvidence::default();
    let range = |values: &mut dyn Iterator<Item = f64>| -> Option<[f64; 2]> {
        values.fold(None, |acc: Option<[f64; 2]>, v| Some(acc.map_or([v, v], |[lo, hi]| [lo.min(v), hi.max(v)])))
    };
    ev.library_rt_range = range(&mut rows.iter().filter_map(|r| r.library_rt));
    ev.library_im_range = range(&mut rows.iter().filter_map(|r| r.library_im));
    for r in rows {
        if r.decoy { ev.panel_decoys += 1 } else { ev.panel_targets += 1 }
        if r.present {
            if r.decoy { ev.present_decoys += 1 } else { ev.present_targets += 1 }
        }
        if r.anchor {
            ev.anchors += 1;
            ev.anchors_used += usize::from(r.used);
        }
    }

    // Anchors, thinned evenly if there are very many.
    let anchors: Vec<&Row> = rows.iter().filter(|r| r.anchor && r.library_rt.is_some() && r.candidate_rt.is_some()).collect();
    let step = anchors.len().div_ceil(MAX_ANCHORS).max(1);
    let (kx, ky) = knots(report);
    for r in anchors.iter().step_by(step) {
        let (lib, run) = (r.library_rt.unwrap(), r.candidate_rt.unwrap());
        let a = &mut ev.anchor;
        a.precursor_id.push(r.id.clone());
        a.library_rt.push(lib);
        a.run_rt.push(run);
        a.residual.push(r.residual.unwrap_or_else(|| run - map_rt(&kx, &ky, lib)));
        a.library_im.push(r.library_im);
        a.run_im.push(r.candidate_im);
        a.q.push(r.q.unwrap_or(f64::NAN));
        a.correlation.push(r.correlation.unwrap_or(f64::NAN));
        a.used.push(r.used);
    }

    // Candidate peaks against the final map: true peaks pile up at 0 for targets, decoys show chance.
    if !kx.is_empty() {
        let tolerance = report["rt"]["tolerance_half_width_s"].as_f64().unwrap_or(0.0);
        let half = report["stage3"]["half_window_s"].as_f64().filter(|v| *v > 0.0).unwrap_or(3.0 * tolerance).max(tolerance * 1.5);
        if half > 0.0 {
            let mut h = PairHistogram { lower: -half, upper: half, target: vec![0; RT_BINS], decoy: vec![0; RT_BINS] };
            for r in rows.iter().filter(|r| r.present) {
                let (Some(lib), Some(rt)) = (r.library_rt, r.candidate_rt) else { continue };
                if let Some(b) = bin(rt - map_rt(&kx, &ky, lib), -half, half, RT_BINS) {
                    if r.decoy { h.decoy[b] += 1 } else { h.target[b] += 1 }
                }
            }
            ev.rt_residual = Some(h);
        }
    }

    // Fragment and precursor mass errors over the search window used by the models.
    let search = report["options"]["search_ppm"].as_f64().filter(|v| *v > 0.0).unwrap_or(15.0);
    let ppm_histogram = |values: &dyn Fn(&Row) -> &[f64]| -> Option<Histogram> {
        let mut counts = vec![0u32; PPM_BINS];
        let mut total = 0usize;
        for ppm in rows.iter().filter(|r| r.anchor).flat_map(|r| values(r).iter()) {
            total += 1;
            if let Some(b) = bin(*ppm, -search, search, PPM_BINS) {
                counts[b] += 1;
            }
        }
        (total > 0).then(|| Histogram { lower: -search, upper: search, counts, total })
    };
    ev.ms2_ppm = ppm_histogram(&|r| &r.ppm);
    ev.ms1_ppm = ppm_histogram(&|r| &r.ms1_ppm);

    // Measured 1/K0 against the fitted line, over the 1/K0 search window.
    let im = &report["im"];
    if let (Some(true), Some(intercept), Some(slope)) = (im["available"].as_bool(), im["intercept_vssc"].as_f64(), im["slope"].as_f64()) {
        let tolerance = im["tolerance_half_width_vssc"].as_f64().unwrap_or(0.0);
        let half = report["options"]["search_im"].as_f64().filter(|v| *v > 0.0).unwrap_or(3.0 * tolerance).max(tolerance * 1.5);
        let mut h = PairHistogram { lower: -half, upper: half, target: vec![0; IM_BINS], decoy: vec![0; IM_BINS] };
        let mut any = false;
        for r in rows.iter().filter(|r| r.present) {
            let (Some(lib), Some(measured)) = (r.library_im, r.candidate_im) else { continue };
            if let Some(b) = bin(measured - (intercept + slope * lib), -half, half, IM_BINS) {
                any = true;
                if r.decoy { h.decoy[b] += 1 } else { h.target[b] += 1 }
            }
        }
        if half > 0.0 && any {
            ev.im_residual = Some(h);
        }
    }
    ev
}

/// Peptide and charge of the anchors from `precursors.tsv` (same `precursor_id`); anchors that were not reported
/// keep only their ID.
fn name_anchors(root: &Path, reports: &mut [CalibrationReport]) {
    let wanted: HashSet<String> = reports
        .iter()
        .filter_map(|r| r.evidence.as_ref())
        .flat_map(|e| e.anchor.precursor_id.iter().cloned())
        .collect();
    // The precursor matrix lists each reported precursor once and is small; precursors.tsv has a row for every
    // run and candidate (gigabytes for large studies), so it is only read when there is no matrix.
    let matrix = root.join("precursor_matrix.tsv");
    let source = if matrix.is_file() { matrix } else { root.join("precursors.tsv") };
    let names = if wanted.is_empty() { HashMap::new() } else { precursor_names(&source, &wanted) };
    for ev in reports.iter_mut().filter_map(|r| r.evidence.as_mut()) {
        let a = &mut ev.anchor;
        a.sequence = a.precursor_id.iter().map(|id| names.get(id).map(|(s, _)| s.clone())).collect();
        a.charge = a.precursor_id.iter().map(|id| names.get(id).and_then(|(_, c)| *c)).collect();
    }
}

fn precursor_names(path: &Path, wanted: &HashSet<String>) -> HashMap<String, (String, Option<i64>)> {
    let mut names = HashMap::new();
    let Ok(file) = File::open(path) else { return names };
    let mut lines = BufReader::new(file).lines();
    let Some(Ok(header)) = lines.next() else { return names };
    let header: Vec<&str> = header.split('\t').collect();
    let col = |name: &str| header.iter().position(|h| *h == name);
    let (Some(id), Some(seq)) = (col("precursor_id"), col("sequence")) else { return names };
    let charge = col("charge");
    let last = id.max(seq).max(charge.unwrap_or(0));
    for line in lines.map_while(Result::ok) {
        let cells: Vec<&str> = line.splitn(last + 2, '\t').collect();
        if cells.len() <= last || !wanted.contains(cells[id]) || names.contains_key(cells[id]) {
            continue;
        }
        names.insert(cells[id].to_string(), (cells[seq].to_string(), charge.and_then(|c| cells[c].parse().ok())));
        if names.len() == wanted.len() {
            break;
        }
    }
    names
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn anchors_are_thinned_to_the_budget_and_keep_outliers() {
        let n = 10_000;
        let mut a = AnchorPoints {
            precursor_id: (0..n).map(|i| i.to_string()).collect(),
            library_rt: (0..n).map(|i| i as f64).collect(),
            run_rt: vec![0.0; n],
            residual: vec![0.0; n],
            library_im: vec![None; n],
            run_im: vec![None; n],
            q: vec![0.0; n],
            correlation: vec![0.0; n],
            used: (0..n).map(|i| i % 100 != 0).collect(),
            ..Default::default()
        };
        thin_anchors(&mut a, 1000);
        assert!(a.precursor_id.len() <= 1000 && a.precursor_id.len() > 900);
        assert_eq!(a.used.iter().filter(|u| !**u).count(), 100, "all 100 outliers fit in half the budget");
        assert_eq!(a.library_rt.len(), a.precursor_id.len());
        assert!(a.sequence.is_empty(), "names are added after thinning");
        assert!(a.library_rt.windows(2).all(|w| w[0] < w[1]), "run order is kept");
        assert!(*a.library_rt.last().unwrap() > 9000.0, "spread over the whole run");
    }

    #[test]
    fn reads_json_reports_and_flags_bad_ones() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("b.calibration.json"), r#"{"rt":{"sigma_s":2.0}}"#).unwrap();
        fs::write(dir.path().join("a.calibration.json"), "not json").unwrap();
        fs::write(dir.path().join("precursors.tsv"), "x").unwrap();
        let found = discover_calibration(dir.path().to_string_lossy().into_owned()).unwrap();
        assert_eq!(found.len(), 2);
        assert_eq!(found[0].run, "a");
        assert!(found[0].report.is_none() && found[0].error.is_some());
        assert_eq!(found[1].run, "b");
        assert_eq!(found[1].report.as_ref().unwrap()["rt"]["sigma_s"], 2.0);
        assert!(found[1].evidence.is_none());
        assert!(discover_calibration("relative/path".into()).is_err());
    }

    #[test]
    fn a_broken_parquet_report_is_flagged() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("r.calibration.parquet"), "not parquet").unwrap();
        fs::write(dir.path().join("r.calibration.json"), r#"{"rt":{}}"#).unwrap();
        let found = discover_calibration(dir.path().to_string_lossy().into_owned()).unwrap();
        assert_eq!(found.len(), 1, "Parquet replaces the JSON report of the same run");
        assert_eq!(found[0].file, "r.calibration.parquet");
        assert!(found[0].error.as_deref().unwrap().contains("Parquet"));
    }

    fn row(id: &str, decoy: bool, lib: f64, rt: f64, anchor: bool, ppm: Vec<f64>) -> Row {
        Row {
            id: id.into(), decoy, present: true, library_rt: Some(lib), library_im: None, candidate_rt: Some(rt), candidate_im: None,
            anchor, used: anchor, residual: None, q: Some(0.01), correlation: Some(0.9), ppm, ms1_ppm: Vec::new(),
        }
    }

    #[test]
    fn summary_counts_bins_and_residuals() {
        let report: Value = serde_json::json!({
            "options": {"search_ppm": 10.0},
            "stage3": {"half_window_s": 30.0},
            "rt": {"knots_library_rt": [0.0, 100.0], "knots_run_rt_s": [100.0, 1100.0], "tolerance_half_width_s": 10.0},
        });
        let rows = vec![
            row("1", false, 50.0, 602.0, true, vec![1.0, -2.0, 50.0]),
            row("2", true, 50.0, 620.0, false, vec![]),
            row("3", false, 10.0, 199.0, false, vec![]),
        ];
        let ev = summarise(&report, &rows);
        assert_eq!((ev.panel_targets, ev.panel_decoys, ev.anchors, ev.anchors_used), (2, 1, 1, 1));
        assert_eq!(ev.anchor.residual, vec![2.0]);
        let h = ev.rt_residual.unwrap();
        assert_eq!(h.target.iter().sum::<u32>(), 2);
        assert_eq!(h.decoy.iter().sum::<u32>(), 1);
        let ms2 = ev.ms2_ppm.unwrap();
        assert_eq!(ms2.total, 3);
        assert_eq!(ms2.counts.iter().sum::<u32>(), 2, "values outside the search window are counted but not binned");
        assert!(ev.ms1_ppm.is_none(), "reports without MS1 mass errors have no MS1 histogram");
        assert_eq!(ev.library_rt_range, Some([10.0, 50.0]));
    }

    #[test]
    fn precursor_mass_errors_of_anchors_are_binned() {
        let report: Value = serde_json::json!({"options": {"search_ppm": 15.0}});
        let mut anchor = row("1", false, 50.0, 600.0, true, vec![]);
        anchor.ms1_ppm = vec![2.0, 2.5, -20.0];
        let mut other = row("2", false, 50.0, 600.0, false, vec![]);
        other.ms1_ppm = vec![1.0];
        let ms1 = summarise(&report, &[anchor, other]).ms1_ppm.unwrap();
        assert_eq!((ms1.lower, ms1.upper, ms1.total), (-15.0, 15.0, 3), "only anchors count");
        assert_eq!(ms1.counts.iter().sum::<u32>(), 2);
    }

    #[test]
    fn anchors_get_peptide_names_from_the_results() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("precursors.tsv"), "feature_id\trun\tprecursor_id\tsequence\tcharge\n1\tr\t7\tPEPTIDEK\t2\n").unwrap();
        let mut reports = vec![CalibrationReport {
            run: "r".into(), file: String::new(), report: None, error: None,
            evidence: Some(CalibrationEvidence {
                anchor: AnchorPoints { precursor_id: vec!["7".into(), "8".into()], ..Default::default() },
                ..Default::default()
            }),
        }];
        name_anchors(dir.path(), &mut reports);
        let a = &reports[0].evidence.as_ref().unwrap().anchor;
        assert_eq!(a.sequence, vec![Some("PEPTIDEK".to_string()), None]);
        assert_eq!(a.charge, vec![Some(2), None]);
        // The small precursor matrix is preferred over the per-run report.
        fs::write(dir.path().join("precursor_matrix.tsv"), "precursor_id\tsequence\tunmodified_sequence\tcharge\trun_a\n8\tOTHERK\tOTHERK\t3\t1.0\n").unwrap();
        name_anchors(dir.path(), &mut reports);
        let a = &reports[0].evidence.as_ref().unwrap().anchor;
        assert_eq!(a.sequence, vec![None, Some("OTHERK".to_string())]);
        assert_eq!(a.charge, vec![None, Some(3)]);
    }

    #[test]
    fn measured_mobility_is_kept_for_anchors_and_binned_against_the_line() {
        let report: Value = serde_json::json!({
            "options": {"search_ppm": 10.0, "search_im": 0.1},
            "rt": {"knots_library_rt": [0.0, 100.0], "knots_run_rt_s": [100.0, 1100.0]},
            "im": {"available": true, "intercept_vssc": 0.01, "slope": 1.0, "tolerance_half_width_vssc": 0.03},
        });
        let mut anchor = row("1", false, 50.0, 600.0, true, vec![]);
        (anchor.library_im, anchor.candidate_im) = (Some(0.9), Some(0.92));
        let mut decoy = row("2", true, 50.0, 600.0, false, vec![]);
        (decoy.library_im, decoy.candidate_im) = (Some(0.9), Some(0.85));
        let ev = summarise(&report, &[anchor, decoy, row("3", false, 10.0, 200.0, false, vec![])]);
        assert_eq!(ev.anchor.library_im, vec![Some(0.9)]);
        assert_eq!(ev.anchor.run_im, vec![Some(0.92)]);
        let h = ev.im_residual.unwrap();
        assert_eq!((h.lower, h.upper), (-0.1, 0.1));
        assert_eq!(h.target.iter().sum::<u32>(), 1);
        assert_eq!(h.decoy.iter().sum::<u32>(), 1);
        assert!(summarise(&serde_json::json!({"im": {"available": false}}), &[]).im_residual.is_none());
    }

    #[test]
    fn map_interpolates_and_extends() {
        let (x, y) = (vec![0.0, 10.0, 20.0], vec![0.0, 100.0, 300.0]);
        assert_eq!(map_rt(&x, &y, 5.0), 50.0);
        assert_eq!(map_rt(&x, &y, 15.0), 200.0);
        assert_eq!(map_rt(&x, &y, 30.0), 500.0);
        assert_eq!(map_rt(&x, &y, -10.0), -100.0);
    }

    /// A small file in the layout OpenDIA writes: one row per panel member, models in the footer.
    #[test]
    fn reads_a_parquet_report_with_its_rows() {
        use parquet::column::writer::ColumnWriter;
        use parquet::data_type::ByteArray;
        use parquet::file::properties::WriterProperties;
        use parquet::file::writer::SerializedFileWriter;
        use parquet::format::KeyValue;
        use parquet::schema::parser::parse_message_type;
        use std::sync::Arc;

        let schema = Arc::new(parse_message_type(
            "message calibration {
               required binary precursor_id (UTF8); required boolean is_decoy; required boolean present;
               required double library_rt; required double candidate_rt_s; required boolean is_anchor;
               required boolean anchor_used; required double rt_residual_s;
               optional group ms1_ppm (LIST) { repeated group list { optional float element; } }
               optional group ms2_ppm (LIST) { repeated group list { optional float element; } }
             }",
        ).unwrap());
        let models = r#"{"version":2,"options":{"search_ppm":10},"stage3":{"half_window_s":30},
            "rt":{"knots_library_rt":[0,100],"knots_run_rt_s":[100,1100],"tolerance_half_width_s":10}}"#;
        let props = WriterProperties::builder()
            .set_key_value_metadata(Some(vec![
                KeyValue::new("opendia_calibration_version".into(), "2".to_string()),
                KeyValue::new("opendia_calibration".into(), models.to_string()),
            ]))
            .build();
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("run.calibration.parquet");
        let mut writer = SerializedFileWriter::new(File::create(&path).unwrap(), schema, Arc::new(props)).unwrap();
        let mut group = writer.next_row_group().unwrap();
        let mut index = 0;
        while let Some(mut column) = group.next_column().unwrap() {
            let booleans: [[bool; 2]; 4] = [[false, true], [true, true], [true, false], [true, false]];
            match column.untyped() {
                ColumnWriter::ByteArrayColumnWriter(w) => { w.write_batch(&[ByteArray::from("7"), ByteArray::from("8")], None, None).unwrap(); }
                ColumnWriter::BoolColumnWriter(w) => {
                    let slot = match index { 1 => 0, 2 => 1, 5 => 2, _ => 3 };
                    w.write_batch(&booleans[slot], None, None).unwrap();
                }
                ColumnWriter::DoubleColumnWriter(w) => {
                    let values = match index { 3 => [50.0, 50.0], 4 => [604.0, 590.0], _ => [4.0, f64::NAN] };
                    w.write_batch(&values, None, None).unwrap();
                }
                // MS1 and MS2 errors, row 1: [1.5, -2.5]; row 2: empty list.
                ColumnWriter::FloatColumnWriter(w) => { w.write_batch(&[1.5, -2.5], Some(&[3, 3, 1]), Some(&[0, 1, 0])).unwrap(); }
                _ => unreachable!(),
            }
            column.close().unwrap();
            index += 1;
        }
        group.close().unwrap();
        writer.close().unwrap();

        assert_eq!(read_report_models(&path).unwrap()["version"], 2);
        let found = discover_calibration(dir.path().to_string_lossy().into_owned()).unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].error, None);
        let ev = found[0].evidence.as_ref().unwrap();
        assert_eq!((ev.panel_targets, ev.panel_decoys, ev.present_targets, ev.present_decoys), (1, 1, 1, 1));
        assert_eq!((ev.anchors, ev.anchors_used), (1, 1));
        assert_eq!(ev.anchor.precursor_id, vec!["7".to_string()]);
        assert_eq!(ev.anchor.residual, vec![4.0]);
        assert_eq!(ev.ms2_ppm.as_ref().unwrap().total, 2);
        assert_eq!(ev.ms1_ppm.as_ref().unwrap().total, 2);
    }
}
