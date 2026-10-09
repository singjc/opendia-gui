//! Read-only rank-1 target/decoy scoring QC from OpenSWATH OSW or OSWPQ.
//! Work is performed off the GUI thread. Return only histogram counts, not feature rows.
use parquet::file::reader::{FileReader, SerializedFileReader};
use parquet::record::Field;
use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io;
use std::path::{Path, PathBuf};
use tauri::command;

const MAX_PARQUET_MEMBER: u64 = 8 * 1024 * 1024 * 1024;
const MAX_ROWS: usize = 30_000_000;
const BINS: usize = 60;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScoreBin {
    pub x: f64,
    pub target: usize,
    pub decoy: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScoreQc {
    pub source: String,
    pub target_count: usize,
    pub decoy_count: usize,
    pub missing_score: usize,
    pub missing_precursor: usize,
    pub lower: f64,
    pub upper: f64,
    pub bins: Vec<ScoreBin>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowArtifact {
    pub path: String,
    pub name: String,
    pub kind: String,
}

fn is_workflow(p: &Path) -> bool {
    p.file_name().and_then(|n| n.to_str()).is_some_and(|name| {
        let name = name.to_ascii_lowercase();
        name.ends_with(".osw") || name.ends_with(".oswpq")
    })
}

/// Scan only the root and two levels beneath it. Do not follow symlinks.
/// OpenDIA's preserved intermediates normally live at OpenDIA_intermediates/<run>/workflow.*.
#[command]
pub fn discover_scoring_workflows(output_dir: String) -> Result<Vec<WorkflowArtifact>, String> {
    let root = PathBuf::from(output_dir);
    if !root.is_absolute() || !root.is_dir() {
        return Err("Choose an absolute output directory".into());
    }
    let mut pending = vec![(root, 0usize)];
    let mut found = Vec::new();
    let mut visited = 0usize;
    while let Some((dir, depth)) = pending.pop() {
        visited += 1;
        if visited > 300 {
            break;
        }
        for item in fs::read_dir(&dir).map_err(|e| e.to_string())? {
            let item = item.map_err(|e| e.to_string())?;
            let path = item.path();
            let meta = fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
            if meta.file_type().is_symlink() {
                continue;
            }
            if meta.is_file() && is_workflow(&path) {
                found.push(WorkflowArtifact {
                    path: path.to_string_lossy().into_owned(),
                    name: path
                        .file_name()
                        .and_then(|v| v.to_str())
                        .unwrap_or("workflow")
                        .to_owned(),
                    kind: if path
                        .extension()
                        .and_then(|x| x.to_str())
                        .is_some_and(|x| x.eq_ignore_ascii_case("oswpq"))
                    {
                        "oswpq"
                    } else {
                        "osw"
                    }
                    .into(),
                });
            } else if meta.is_dir() && depth < 2 {
                pending.push((path, depth + 1));
            }
        }
    }
    found.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(found)
}

fn field_number(field: &Field) -> Option<f64> {
    match field {
        Field::Int(x) => Some(*x as f64),
        Field::Long(x) => Some(*x as f64),
        Field::Float(x) => Some(*x as f64),
        Field::Double(x) => Some(*x),
        _ => None,
    }
}
fn field_integer(field: &Field) -> Option<i64> {
    match field {
        Field::Int(x) => Some(*x as i64),
        Field::Long(x) => Some(*x),
        Field::Byte(x) => Some(*x as i64),
        Field::Short(x) => Some(*x as i64),
        Field::Bool(x) => Some(i64::from(*x)),
        _ => None,
    }
}

fn parquet_rows(
    file: &Path,
    mut accept: impl FnMut(&[(&str, &Field)]) -> Result<(), String>,
) -> Result<(), String> {
    let reader = SerializedFileReader::new(File::open(file).map_err(|e| e.to_string())?)
        .map_err(|e| format!("Cannot read Parquet: {e}"))?;
    if reader.metadata().file_metadata().num_rows() > MAX_ROWS as i64 {
        return Err("Parquet exceeds the 30 million row QC safety limit".into());
    }
    let iter = reader.get_row_iter(None).map_err(|e| e.to_string())?;
    for row in iter {
        let row = row.map_err(|e| e.to_string())?;
        let fields: Vec<_> = row
            .get_column_iter()
            .map(|(name, value)| (name.as_str(), value))
            .collect();
        accept(&fields)?;
    }
    Ok(())
}

fn column<'a>(fields: &'a [(&str, &'a Field)], name: &str) -> Option<&'a Field> {
    fields
        .iter()
        .find(|(key, _)| *key == name)
        .map(|(_, value)| *value)
}

fn extract_member(
    archive: &mut zip::ZipArchive<File>,
    name: &str,
    dir: &Path,
) -> Result<PathBuf, String> {
    let mut entry = archive
        .by_name(name)
        .map_err(|e| format!("Missing OSWPQ member {name}: {e}"))?;
    if entry.size() > MAX_PARQUET_MEMBER {
        return Err(format!("OSWPQ member {name} is larger than 8 GiB"));
    }
    let path = dir.join(if name.contains("precursors") {
        "precursors.parquet"
    } else {
        "features.parquet"
    });
    let mut output = File::create(&path).map_err(|e| e.to_string())?;
    io::copy(&mut entry, &mut output).map_err(|e| e.to_string())?;
    Ok(path)
}

fn load_oswpq(path: &Path) -> Result<(Vec<(f64, bool)>, usize, usize), String> {
    let mut archive = zip::ZipArchive::new(File::open(path).map_err(|e| e.to_string())?)
        .map_err(|e| format!("Not a readable OSWPQ ZIP archive: {e}"))?;
    // ZIP entries are uncompressed in the uploaded OSWPQ. Extract only the two required members.
    let scratch = tempfile::tempdir().map_err(|e| e.to_string())?;
    let library = extract_member(&mut archive, "library/precursors.parquet", scratch.path())?;
    let mut decoys = HashMap::new();
    parquet_rows(&library, |cols| {
        let id = column(cols, "precursor_id")
            .and_then(field_integer)
            .ok_or("OSWPQ precursors lack precursor_id")?;
        let flag = column(cols, "decoy")
            .and_then(field_integer)
            .ok_or("OSWPQ precursors lack decoy labels")?;
        decoys.insert(id, flag != 0);
        Ok(())
    })?;
    let names: Vec<String> = archive
        .file_names()
        .filter(|n| n.starts_with("runs/") && n.ends_with("/features.parquet"))
        .map(ToOwned::to_owned)
        .collect();
    if names.is_empty() {
        return Err("OSWPQ has no runs/*/features.parquet".into());
    }
    if names.len() > 256 {
        return Err("OSWPQ contains more than 256 run partitions".into());
    }
    let mut scores = Vec::new();
    let (mut missing_score, mut missing_precursor) = (0, 0);
    for (i, name) in names.iter().enumerate() {
        let source = extract_member(&mut archive, name, scratch.path())?;
        parquet_rows(&source, |cols| {
            let rank = column(cols, "score_ms2_peak_group_rank").and_then(field_integer);
            if rank != Some(1) {
                return Ok(());
            }
            let score = column(cols, "score_ms2_score")
                .and_then(field_number)
                .filter(|v| v.is_finite());
            let Some(score) = score else {
                missing_score += 1;
                return Ok(());
            };
            let precursor = column(cols, "precursor_id").and_then(field_integer);
            let Some(decoy) = precursor.and_then(|id| decoys.get(&id).copied()) else {
                missing_precursor += 1;
                return Ok(());
            };
            if scores.len() >= MAX_ROWS {
                return Err("Too many rank-1 feature scores (30 million limit)".into());
            }
            scores.push((score, decoy));
            Ok(())
        })?;
        // Remove the previous run's large extracted file before processing the next one.
        if i + 1 < names.len() {
            fs::remove_file(source).map_err(|e| e.to_string())?;
        }
    }
    Ok((scores, missing_score, missing_precursor))
}

fn load_osw(path: &Path) -> Result<(Vec<(f64, bool)>, usize, usize), String> {
    let conn = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|e| format!("Cannot open OSW SQLite: {e}"))?;
    let tables = ["FEATURE", "PRECURSOR", "SCORE_MS2"];
    for table in tables {
        let found: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name=?1",
                [table],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        if found == 0 {
            return Err(format!("This OSW has no {table} table. It may be an extraction-stage or pre-rescoring intermediate; select a scored OSW/OSWPQ."));
        }
    }
    let mut statement = conn.prepare("SELECT s.SCORE, p.DECOY FROM SCORE_MS2 s JOIN FEATURE f ON f.ID=s.FEATURE_ID JOIN PRECURSOR p ON p.ID=f.PRECURSOR_ID WHERE s.RANK=1")
        .map_err(|e| format!("Unsupported SCORE_MS2 schema: {e}"))?;
    let mut rows = statement.query([]).map_err(|e| e.to_string())?;
    let mut scores = Vec::new();
    let mut missing = 0;
    while let Some(row) = rows.next().map_err(|e| e.to_string())? {
        let score: Option<f64> = row.get(0).map_err(|e| e.to_string())?;
        let decoy: i64 = row.get(1).map_err(|e| e.to_string())?;
        if let Some(score) = score.filter(|v| v.is_finite()) {
            scores.push((score, decoy != 0));
        } else {
            missing += 1;
        }
        if scores.len() > MAX_ROWS {
            return Err("OSW exceeds the 30 million scored feature QC safety limit".into());
        }
    }
    if scores.is_empty() && missing == 0 {
        return Err(
            "This OSW contains no rank-1 rescored features; use the post-rescoring workflow."
                .into(),
        );
    }
    Ok((scores, missing, 0))
}

fn summarise(
    scores: &[(f64, bool)],
    source: String,
    missing_score: usize,
    missing_precursor: usize,
) -> Result<ScoreQc, String> {
    if scores.is_empty() {
        return Err(
            "No valid scored rank-1 features were found (all scores missing or unscored)".into(),
        );
    }
    let mut ordered: Vec<f64> = scores.iter().map(|p| p.0).collect();
    ordered.sort_by(f64::total_cmp);
    // Clip only the display domain; outlying scores accumulate into the edge bins.
    let lower = ordered[ordered.len() / 200];
    let upper = ordered[(ordered.len() - 1).saturating_sub(ordered.len() / 200)];
    let (lower, upper) = if lower == upper {
        (lower - 0.5, upper + 0.5)
    } else {
        (lower, upper)
    };
    let mut bins: Vec<_> = (0..BINS)
        .map(|i| ScoreBin {
            x: lower + (i as f64 + 0.5) * (upper - lower) / BINS as f64,
            target: 0,
            decoy: 0,
        })
        .collect();
    let mut targets = 0;
    let mut decoys = 0;
    for &(value, decoy) in scores {
        let at = (((value - lower) / (upper - lower) * BINS as f64).floor() as isize)
            .clamp(0, BINS as isize - 1) as usize;
        if decoy {
            bins[at].decoy += 1;
            decoys += 1;
        } else {
            bins[at].target += 1;
            targets += 1;
        }
    }
    Ok(ScoreQc {
        source,
        target_count: targets,
        decoy_count: decoys,
        missing_score,
        missing_precursor,
        lower,
        upper,
        bins,
    })
}

#[command]
pub async fn read_workflow_scores(path: String) -> Result<ScoreQc, String> {
    tokio::task::spawn_blocking(move || {
        let path = PathBuf::from(&path);
        if !path.is_absolute() || !path.is_file() || !is_workflow(&path) {
            return Err("Choose an absolute .osw or .oswpq file".into());
        }
        // ponytail: cache the final 60-bin summary; invalidate when the source changes.
        // Cache is an optimisation only; failure to read/write it must not affect QC.
        use std::hash::{Hash, Hasher};
        let metadata = fs::metadata(&path).map_err(|e| e.to_string())?;
        let mut hash = std::collections::hash_map::DefaultHasher::new();
        path.hash(&mut hash);
        metadata.len().hash(&mut hash);
        metadata.modified().ok().hash(&mut hash);
        let cache =
            std::env::temp_dir().join(format!("opendia-score-qc-v1-{:x}.json", hash.finish()));
        if let Ok(payload) = fs::read(&cache) {
            if let Ok(qc) = serde_json::from_slice::<ScoreQc>(&payload) {
                return Ok(qc);
            }
        }
        let extension = path
            .extension()
            .and_then(|v| v.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let (scores, missing_score, missing_precursor) = if extension == "oswpq" {
            load_oswpq(&path)?
        } else {
            load_osw(&path)?
        };
        let qc = summarise(
            &scores,
            path.file_name()
                .and_then(|v| v.to_str())
                .unwrap_or("workflow")
                .to_owned(),
            missing_score,
            missing_precursor,
        )?;
        if let Ok(data) = serde_json::to_vec(&qc) {
            let _ = fs::write(cache, data);
        }
        Ok(qc)
    })
    .await
    .map_err(|e| format!("Workflow reader error: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn histogram_preserves_rank1_target_decoy_totals() {
        let data = [
            (-2.0, true),
            (0.1, false),
            (0.4, false),
            (1.3, true),
            (6.0, false),
        ];
        let qc = summarise(&data, "sample".into(), 2, 0).unwrap();
        assert_eq!((qc.target_count, qc.decoy_count), (3, 2));
        assert_eq!(qc.bins.iter().map(|b| b.target).sum::<usize>(), 3);
        assert_eq!(qc.bins.iter().map(|b| b.decoy).sum::<usize>(), 2);
    }
    #[test]
    fn rejects_unscored_osw_cleanly() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("workflow.osw");
        let c = Connection::open(&path).unwrap();
        c.execute("CREATE TABLE FEATURE (ID INTEGER)", []).unwrap();
        c.execute("CREATE TABLE PRECURSOR (ID INTEGER)", [])
            .unwrap();
        assert!(load_osw(&path).unwrap_err().contains("SCORE_MS2"));
    }
    #[test]
    fn field_numbers_handle_null_and_integer_precursors() {
        assert_eq!(field_integer(&Field::Long(123)), Some(123));
        assert_eq!(field_number(&Field::Double(0.7)), Some(0.7));
        assert_eq!(field_number(&Field::Null), None);
    }
}
