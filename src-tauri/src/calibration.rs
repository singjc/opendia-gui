//! Per-run calibration reports (`<run>.calibration.json`) that OpenDIA writes next to its results.
//! The reports are small; they are returned as JSON and drawn by the Results page.
use serde::Serialize;
use serde_json::Value;
use std::fs;
use std::path::Path;
use tauri::command;

const SUFFIX: &str = ".calibration.json";
const MAX_REPORT_BYTES: u64 = 4 * 1024 * 1024;
const MAX_REPORTS: usize = 1000;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalibrationReport {
    /// Run name: the file name without `.calibration.json`.
    pub run: String,
    pub file: String,
    /// The parsed report, or `None` when it could not be read (see `error`).
    pub report: Option<Value>,
    pub error: Option<String>,
}

#[command]
pub fn discover_calibration(output_dir: String) -> Result<Vec<CalibrationReport>, String> {
    let root = Path::new(&output_dir);
    if !root.is_absolute() || !root.is_dir() {
        return Err("Choose a valid absolute analysis output directory".into());
    }
    let mut reports = Vec::new();
    for entry in fs::read_dir(root).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let file = entry.file_name().to_string_lossy().into_owned();
        let Some(run) = file.strip_suffix(SUFFIX) else { continue };
        let meta = fs::symlink_metadata(entry.path()).map_err(|e| e.to_string())?;
        if !meta.is_file() || meta.file_type().is_symlink() {
            continue;
        }
        if reports.len() >= MAX_REPORTS {
            return Err(format!("More than {MAX_REPORTS} calibration reports in this folder"));
        }
        let parsed = if meta.len() > MAX_REPORT_BYTES {
            Err("The report is larger than 4 MB".to_string())
        } else {
            fs::read_to_string(entry.path())
                .map_err(|e| format!("Could not read the report: {e}"))
                .and_then(|text| serde_json::from_str::<Value>(&text).map_err(|e| format!("The report is not valid JSON: {e}")))
        };
        let (report, error) = match parsed {
            Ok(value) => (Some(value), None),
            Err(e) => (None, Some(e)),
        };
        reports.push(CalibrationReport { run: run.to_string(), file, report, error });
    }
    reports.sort_by(|a, b| a.run.cmp(&b.run));
    Ok(reports)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_reports_and_flags_bad_ones() {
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
        assert!(discover_calibration("relative/path".into()).is_err());
    }
}
