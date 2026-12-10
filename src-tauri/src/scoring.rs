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

/// OpenDIA's canonical QPX feature view: every candidate peak of every run, with its scores and q-values.
fn is_qpx_name(lower_name: &str) -> bool {
    lower_name == "opendia.feature.parquet"
}

fn is_workflow(p: &Path) -> bool {
    p.file_name().and_then(|n| n.to_str()).is_some_and(|name| {
        let name = name.to_ascii_lowercase();
        name.ends_with(".osw") || name.ends_with(".oswpq") || is_qpx_name(&name)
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
                    kind: if is_qpx_name(&name_lower(&path)) {
                        "qpx"
                    } else if path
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

fn name_lower(path: &Path) -> String {
    path.file_name().and_then(|n| n.to_str()).unwrap_or("").to_ascii_lowercase()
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
    let path = dir.join(if name == "library/precursors.parquet" {
        "precursors.parquet"
    } else if name == "runs/runs.parquet" {
        "runs.parquet"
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

// Reuse the v4 scored SQLite projection when it already exists. This avoids
// decompressing every Parquet partition a second time for score QC, including
// when the histogram cache was interrupted by a previous browser timeout.
// Source index validity is checked exactly as for scored FDR/table queries.
fn score_qc_from_cached_index(path: &Path) -> Option<ScoreQc> {
    let cache = source_index_path(path).ok()?;
    if !cache.is_file() { return None; }
    let conn = Connection::open_with_flags(&cache, OpenFlags::SQLITE_OPEN_READ_ONLY).ok()?;
    let version: i32 = conn.query_row("PRAGMA user_version", [], |row| row.get(0)).ok()?;
    if version != SCORE_INDEX_VERSION { return None; }
    let valid: i64 = conn.query_row(
        "SELECT count(*) FROM scored WHERE rank=1 AND score IS NOT NULL", [], |row| row.get(0)
    ).ok()?;
    if valid < 1 || valid > MAX_ROWS as i64 { return None; }
    let missing: i64 = conn.query_row(
        "SELECT count(*) FROM scored WHERE rank=1 AND score IS NULL", [], |row| row.get(0)
    ).ok()?;
    // The same exact 0.5%/99.5% order statistics as summarise(), but use the
    // indexed source's score B-tree rather than allocating and sorting millions
    // of (score, decoy) tuples in the native reader.
    let quantile = |offset: i64| -> Option<f64> {
        conn.query_row(
            "SELECT score FROM scored WHERE rank=1 AND score IS NOT NULL ORDER BY score LIMIT 1 OFFSET ?1",
            [offset], |row| row.get::<_, f64>(0)
        ).ok()
    };
    let lower = quantile(valid / 200)?;
    let upper = quantile((valid - 1) - valid / 200)?;
    let (lower, upper) = if lower == upper {(lower - 0.5, upper + 0.5)} else {(lower, upper)};
    let mut bins: Vec<_> = (0..BINS)
        .map(|i| ScoreBin {
            x: lower + (i as f64 + 0.5) * (upper - lower) / BINS as f64,
            target: 0, decoy: 0,
        })
        .collect();
    let mut targets = 0usize;
    let mut decoys = 0usize;
    let mut statement = conn.prepare("SELECT score, decoy FROM scored WHERE rank=1 AND score IS NOT NULL").ok()?;
    let mut rows = statement.query([]).ok()?;
    while let Some(row) = rows.next().ok()? {
        let score: f64 = row.get(0).ok()?;
        let decoy: i64 = row.get(1).ok()?;
        if !score.is_finite() { return None; }
        let at = (((score - lower) / (upper - lower) * BINS as f64).floor() as isize)
            .clamp(0, BINS as isize - 1) as usize;
        if decoy != 0 { bins[at].decoy += 1; decoys += 1; }
        else { bins[at].target += 1; targets += 1; }
    }
    Some(ScoreQc {
        source: path.file_name().and_then(|v| v.to_str()).unwrap_or("workflow").to_owned(),
        target_count: targets, decoy_count: decoys,
        missing_score: missing as usize, missing_precursor: 0,
        lower, upper, bins,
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
        let qc = if let Some(qc) = score_qc_from_cached_index(&path) {
            qc
        } else if is_qpx_name(&name_lower(&path)) {
            // QPX has no separate score table: the rank-1 index is the histogram source.
            drop(scored_index(&path)?);
            score_qc_from_cached_index(&path).ok_or("Cannot summarise the indexed QPX scores")?
        } else {
            let (scores, missing_score, missing_precursor) = if extension == "oswpq" {
                load_oswpq(&path)?
            } else {
                load_osw(&path)?
            };
            summarise(
                &scores,
                path.file_name().and_then(|v| v.to_str()).unwrap_or("workflow").to_owned(),
                missing_score, missing_precursor,
            )?
        };
        if let Ok(data) = serde_json::to_vec(&qc) {
            let _ = fs::write(cache, data);
        }
        Ok(qc)
    })
    .await
    .map_err(|e| format!("Workflow reader error: {e}"))?
}

// v13.1: A source-keyed, read-only, queryable projection of *stored* scored candidates.
// The index holds exact IDs as decimal TEXT; React never receives IEEE-754 IDs.
// ponytail: the first OSWPQ query builds a disk index once; subsequent filtering and
// pagination use SQLite. Invalidate on source size/mtime change (same QC cache policy).
const SCORE_INDEX_VERSION: i32 = 8;
const PAGE_LIMIT: usize = 200;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScoredFeature {
    pub feature_id: String,
    pub precursor_id: String,
    pub run: String,
    pub run_id: String,
    pub peptide: Option<String>,
    pub charge: Option<i64>,
    pub decoy: bool,
    pub rank: i64,
    pub score: Option<f64>,
    pub q_value: Option<f64>,
    pub rt: Option<f64>,
    pub rt_left: Option<f64>,
    pub rt_right: Option<f64>,
    pub im_apex: Option<f64>,
    pub im_left: Option<f64>,
    pub im_right: Option<f64>,
    /// Same fields as the reported identifications table; unmodified sequence and protein fall back to the library labels.
    #[serde(default)]
    pub sequence: Option<String>,
    #[serde(default)]
    pub protein: Option<String>,
    #[serde(default)]
    pub intensity: Option<f64>,
    #[serde(default)]
    pub global_q: Option<f64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScoredQuery {
    pub path: String,
    pub offset: usize,
    pub limit: usize,
    pub search: Option<String>,
    pub run: Option<String>,
    pub label: Option<String>,
    pub max_q: Option<f64>,
    pub min_score: Option<f64>,
    pub max_score: Option<f64>,
    pub min_q: Option<f64>,
    pub peptide: Option<String>,
    pub min_charge: Option<i64>,
    pub max_charge: Option<i64>,
    pub min_rt: Option<f64>,
    pub max_rt: Option<f64>,
    pub min_left: Option<f64>,
    pub max_left: Option<f64>,
    pub min_right: Option<f64>,
    pub max_right: Option<f64>,
    pub feature_id: Option<String>,
    pub precursor_id: Option<String>,
    pub sort: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScoredPage {
    pub total: i64,
    pub rows: Vec<ScoredFeature>,
    pub offset: usize,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FdrPoint {
    pub q_value: f64,
    pub accepted: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LabelCounts {
    // Known library labels at the MS2 precursor/run q-value threshold;
    // these are NOT peptide/protein-level inferred FDR counts.
    pub peptides: Option<usize>,
    pub peptidoforms: Option<usize>,
    pub proteins: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScoredFdr {
    pub labels_at_1pct: LabelCounts,
    pub labels_at_5pct: LabelCounts,
    pub labels_at_10pct: LabelCounts,
    pub points: Vec<FdrPoint>,
    pub count_at_1pct: usize,
    pub count_at_5pct: usize,
    pub count_at_10pct: usize,
    pub missing_q: usize,
    pub duplicate_rank1: usize,
    pub runs: usize,
    pub score_cutoff_1pct: Option<f64>,
    pub cutoff_explanation: String,
}

fn source_index_path(path: &Path) -> Result<PathBuf, String> {
    use std::hash::{Hash, Hasher};
    let md = fs::metadata(path).map_err(|e| e.to_string())?;
    let mut hash = std::collections::hash_map::DefaultHasher::new();
    path.hash(&mut hash);
    md.len().hash(&mut hash);
    md.modified().ok().hash(&mut hash);
    Ok(std::env::temp_dir().join(format!(
        "opendia-scored-index-v{SCORE_INDEX_VERSION}-{:x}.sqlite",
        hash.finish()
    )))
}

fn valid_workflow_path(path: &Path) -> Result<(), String> {
    if !path.is_absolute() || !path.is_file() || !is_workflow(path) {
        return Err("Choose an absolute scored .osw, .oswpq or qpx/opendia.feature.parquet file".into());
    }
    Ok(())
}

fn finite(v: Option<f64>) -> Option<f64> {
    v.filter(|x| x.is_finite())
}
fn q_value(v: Option<f64>) -> Option<f64> {
    finite(v).filter(|x| (0.0..=1.0).contains(x))
}

fn create_index(conn: &Connection) -> Result<(), String> {
    conn.execute_batch("CREATE TABLE scored (
        feature_id TEXT NOT NULL, precursor_id TEXT NOT NULL, run TEXT NOT NULL, run_id TEXT NOT NULL,
        peptide TEXT, charge INTEGER, decoy INTEGER NOT NULL, rank INTEGER NOT NULL,
        score REAL, q_value REAL, rt REAL, rt_left REAL, rt_right REAL,
        im_apex REAL, im_left REAL, im_right REAL,
        sequence TEXT, protein TEXT, intensity REAL, global_q REAL
    );
    CREATE TABLE precursor_labels (
        precursor_id TEXT PRIMARY KEY, unmodified_sequence TEXT, modified_sequence TEXT
    );
    CREATE TABLE precursor_proteins (
        precursor_id TEXT NOT NULL, accession TEXT NOT NULL,
        PRIMARY KEY (precursor_id, accession)
    );").map_err(|e|e.to_string())
}

fn insert_index(conn: &Connection, row: &ScoredFeature) -> Result<(), String> {
    // Cached: indexes insert millions of rows, and preparing the statement each time dominated the cost.
    let mut insert = conn
        .prepare_cached("INSERT INTO scored VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20)")
        .map_err(|e| e.to_string())?;
    insert.execute(
        rusqlite::params![
            row.feature_id,
            row.precursor_id,
            row.run,
            row.run_id,
            row.peptide,
            row.charge,
            i64::from(row.decoy),
            row.rank,
            row.score,
            row.q_value,
            row.rt,
            row.rt_left,
            row.rt_right,
            row.im_apex,
            row.im_left,
            row.im_right,
            row.sequence,
            row.protein,
            row.intensity,
            row.global_q
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

fn osw_column(conn: &Connection, table: &str, column: &str) -> Result<bool, String> {
    // Table and column names are static internal constants, never user supplied.
    let mut statement = conn
        .prepare(&format!("PRAGMA table_info({table})"))
        .map_err(|e| e.to_string())?;
    let values = statement
        .query_map([], |r| r.get::<_, String>(1))
        .map_err(|e| e.to_string())?;
    for value in values {
        if value
            .map_err(|e| e.to_string())?
            .eq_ignore_ascii_case(column)
        {
            return Ok(true);
        }
    }
    Ok(false)
}

fn index_osw(path: &Path, out: &Connection) -> Result<(), String> {
    let source = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|e| e.to_string())?;
    for (table, col) in [
        ("FEATURE", "ID"),
        ("FEATURE", "RUN_ID"),
        ("FEATURE", "PRECURSOR_ID"),
        ("PRECURSOR", "ID"),
        ("PRECURSOR", "DECOY"),
        ("SCORE_MS2", "FEATURE_ID"),
        ("SCORE_MS2", "RANK"),
        ("SCORE_MS2", "SCORE"),
    ] {
        if !osw_column(&source, table, col)? {
            return Err(format!("Scored OSW requires {table}.{col}"));
        }
    }
    let optional = |table: &str, col: &str, expr: &str| -> Result<String, String> {
        Ok(if osw_column(&source, table, col)? {
            expr.to_owned()
        } else {
            "NULL".into()
        })
    };
    let run = if osw_column(&source, "RUN", "FILENAME")? {
        "COALESCE(NULLIF(r.FILENAME,''),CAST(f.RUN_ID AS TEXT))"
    } else {
        "CAST(f.RUN_ID AS TEXT)"
    };
    let run_join = if osw_column(&source, "RUN", "FILENAME")? {
        "LEFT JOIN RUN r ON r.ID=f.RUN_ID"
    } else {
        ""
    };
    let pep = if osw_column(&source, "PEPTIDE", "MODIFIED_SEQUENCE")?
        && osw_column(&source, "PEPTIDE", "ID")?
        && osw_column(&source, "PRECURSOR_PEPTIDE_MAPPING", "PEPTIDE_ID")?
        && osw_column(&source, "PRECURSOR_PEPTIDE_MAPPING", "PRECURSOR_ID")?
    {
        "(SELECT CASE WHEN COUNT(DISTINCT pep.MODIFIED_SEQUENCE)=1 THEN MIN(pep.MODIFIED_SEQUENCE) ELSE NULL END FROM PEPTIDE pep JOIN PRECURSOR_PEPTIDE_MAPPING pm ON pm.PEPTIDE_ID=pep.ID WHERE pm.PRECURSOR_ID=f.PRECURSOR_ID)"
    } else {
        "NULL"
    };
    let sql=format!("SELECT CAST(f.ID AS TEXT),CAST(f.PRECURSOR_ID AS TEXT),{run},CAST(f.RUN_ID AS TEXT),{pep},{charge},p.DECOY,s.RANK,s.SCORE,{q},{rt},{left},{right},{im},{im_left},{im_right}
     FROM SCORE_MS2 s JOIN FEATURE f ON f.ID=s.FEATURE_ID JOIN PRECURSOR p ON p.ID=f.PRECURSOR_ID {run_join} WHERE s.RANK=1",
      charge=optional("PRECURSOR","CHARGE","p.CHARGE")?,
      q=optional("SCORE_MS2","QVALUE","s.QVALUE")?,
      rt=optional("FEATURE","EXP_RT","f.EXP_RT")?,
      left=optional("FEATURE","LEFT_WIDTH","f.LEFT_WIDTH")?,
      right=optional("FEATURE","RIGHT_WIDTH","f.RIGHT_WIDTH")?,
      im=optional("FEATURE","EXP_IM","f.EXP_IM")?,
      im_left=optional("FEATURE","EXP_IM_LEFTWIDTH","f.EXP_IM_LEFTWIDTH")?,
      im_right=optional("FEATURE","EXP_IM_RIGHTWIDTH","f.EXP_IM_RIGHTWIDTH")?);
    let mut stmt = source
        .prepare(&sql)
        .map_err(|e| format!("Scored OSW schema: {e}"))?;
    let mut rows = stmt.query([]).map_err(|e| e.to_string())?;
    let mut count = 0;
    while let Some(r) = rows.next().map_err(|e| e.to_string())? {
        let row = ScoredFeature {
            feature_id: r.get(0).map_err(|e| e.to_string())?,
            precursor_id: r.get(1).map_err(|e| e.to_string())?,
            run: r.get(2).map_err(|e| e.to_string())?,
            run_id: r.get(3).map_err(|e| e.to_string())?,
            peptide: r.get(4).map_err(|e| e.to_string())?,
            charge: r.get(5).map_err(|e| e.to_string())?,
            decoy: r.get::<_, i64>(6).map_err(|e| e.to_string())? != 0,
            rank: 1,
            score: finite(r.get(8).map_err(|e| e.to_string())?),
            q_value: q_value(r.get(9).map_err(|e| e.to_string())?),
            rt: finite(r.get(10).map_err(|e| e.to_string())?),
            rt_left: finite(r.get(11).map_err(|e| e.to_string())?),
            rt_right: finite(r.get(12).map_err(|e| e.to_string())?),
            im_apex: finite(r.get(13).map_err(|e| e.to_string())?),
            im_left: finite(r.get(14).map_err(|e| e.to_string())?),
            im_right: finite(r.get(15).map_err(|e| e.to_string())?),
            ..Default::default()
        };
        insert_index(out, &row)?;
        count += 1;
        if count > MAX_ROWS {
            return Err("OSW rank-1 feature index exceeds safety limit".into());
        }
    }
    if count == 0 {
        return Err("OSW contains no rank-1 scored candidates".into());
    }
    // Attach library sequence/protein metadata once per precursor, never by
    // inferring a sequence from a modified display string.
    let mapping = osw_column(&source, "PRECURSOR_PEPTIDE_MAPPING", "PEPTIDE_ID")?
        && osw_column(&source, "PRECURSOR_PEPTIDE_MAPPING", "PRECURSOR_ID")?
        && osw_column(&source, "PEPTIDE", "ID")?;
    if mapping {
        let unmodified = if osw_column(&source, "PEPTIDE", "UNMODIFIED_SEQUENCE")? {
            "CASE WHEN COUNT(DISTINCT pep.UNMODIFIED_SEQUENCE)=1 THEN MIN(pep.UNMODIFIED_SEQUENCE) END"
        } else {
            "NULL"
        };
        let modified = if osw_column(&source, "PEPTIDE", "MODIFIED_SEQUENCE")? {
            "CASE WHEN COUNT(DISTINCT pep.MODIFIED_SEQUENCE)=1 THEN MIN(pep.MODIFIED_SEQUENCE) END"
        } else {
            "NULL"
        };
        let sql=format!("SELECT CAST(pm.PRECURSOR_ID AS TEXT),{unmodified},{modified} FROM PRECURSOR_PEPTIDE_MAPPING pm JOIN PEPTIDE pep ON pep.ID=pm.PEPTIDE_ID GROUP BY pm.PRECURSOR_ID");
        let mut stmt = source.prepare(&sql).map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, Option<String>>(1)?,
                    r.get::<_, Option<String>>(2)?,
                ))
            })
            .map_err(|e| e.to_string())?;
        for row in rows {
            let (id, unmodified, modified) = row.map_err(|e| e.to_string())?;
            out.execute(
                "INSERT OR REPLACE INTO precursor_labels VALUES (?1,?2,?3)",
                rusqlite::params![id, unmodified, modified],
            )
            .map_err(|e| e.to_string())?;
        }
        if [
            ("PEPTIDE_PROTEIN_MAPPING", "PEPTIDE_ID"),
            ("PEPTIDE_PROTEIN_MAPPING", "PROTEIN_ID"),
            ("PROTEIN", "ID"),
            ("PROTEIN", "PROTEIN_ACCESSION"),
        ]
        .iter()
        .map(|(table, col)| osw_column(&source, table, col))
        .collect::<Result<Vec<_>, _>>()?
        .into_iter()
        .all(|v| v)
        {
            let mut stmt=source.prepare("SELECT DISTINCT CAST(pm.PRECURSOR_ID AS TEXT),prot.PROTEIN_ACCESSION FROM PRECURSOR_PEPTIDE_MAPPING pm JOIN PEPTIDE_PROTEIN_MAPPING ppm ON ppm.PEPTIDE_ID=pm.PEPTIDE_ID JOIN PROTEIN prot ON prot.ID=ppm.PROTEIN_ID WHERE prot.PROTEIN_ACCESSION IS NOT NULL AND prot.PROTEIN_ACCESSION<>''")
                .map_err(|e|e.to_string())?;
            let rows = stmt
                .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
                .map_err(|e| e.to_string())?;
            for row in rows {
                let (id, accession) = row.map_err(|e| e.to_string())?;
                out.execute(
                    "INSERT OR IGNORE INTO precursor_proteins VALUES (?1,?2)",
                    rusqlite::params![id, accession],
                )
                .map_err(|e| e.to_string())?;
            }
        }
    }
    Ok(())
}

fn field_string(field: &Field) -> Option<String> {
    match field {
        Field::Str(s) => Some(s.clone()),
        _ => None,
    }
}
// OpenMS allows a scalar accession string or a Parquet list of strings.
// Never count a concatenated list as one protein.
fn accession_labels(field: &Field) -> Vec<String> {
    let items = match field {
        Field::Str(value) => vec![value.clone()],
        Field::ListInternal(values) => values.elements().iter().filter_map(field_string).collect(),
        _ => Vec::new(),
    };
    items
        .into_iter()
        .flat_map(|item| {
            if item.starts_with('[') {
                // Some producers encode the optional list as a JSON string.
                if let Ok(parsed) = serde_json::from_str::<Vec<String>>(&item) {
                    return parsed;
                }
                return Vec::new(); // Malformed metadata must not become an invented accession.
            }
            item.split([';', ','])
                .map(str::trim)
                .filter(|v| !v.is_empty())
                .map(str::to_owned)
                .collect::<Vec<_>>()
        })
        .collect()
}
fn optional_field_num(cols: &[(&str, &Field)], name: &str) -> Option<f64> {
    column(cols, name)
        .and_then(field_number)
        .and_then(|v| finite(Some(v)))
}
fn optional_field_text(cols: &[(&str, &Field)], name: &str) -> Option<String> {
    column(cols, name).and_then(field_string)
}

fn index_oswpq(path: &Path, out: &Connection) -> Result<(), String> {
    let mut archive = zip::ZipArchive::new(File::open(path).map_err(|e| e.to_string())?)
        .map_err(|e| format!("OSWPQ cannot be opened: {e}"))?;
    let scratch = tempfile::tempdir().map_err(|e| e.to_string())?;
    let library = extract_member(&mut archive, "library/precursors.parquet", scratch.path())?;
    // Modified sequences belong to the library precursor, not to run features.
    let mut precursor: HashMap<i64, (bool, Option<i64>, Option<String>)> = HashMap::new();
    parquet_rows(&library, |cols| {
        let id = column(cols, "precursor_id")
            .and_then(field_integer)
            .ok_or("Missing library precursor_id")?;
        let decoy = column(cols, "decoy")
            .and_then(field_integer)
            .ok_or("Missing library decoy")?
            != 0;
        let charge = column(cols, "charge")
            .or_else(|| column(cols, "precursor_charge"))
            .and_then(field_integer);
        let peptide = optional_field_text(cols, "modified_sequence").filter(|v| !v.is_empty());
        let unmodified = optional_field_text(cols, "unmodified_sequence").filter(|v| !v.is_empty());
        out.execute(
            "INSERT OR REPLACE INTO precursor_labels VALUES (?1,?2,?3)",
            rusqlite::params![id.to_string(), unmodified, peptide],
        )
        .map_err(|e| e.to_string())?;
        if let Some(field) = column(cols, "protein_accessions") {
            for protein in accession_labels(field) {
                out.execute(
                    "INSERT OR IGNORE INTO precursor_proteins VALUES (?1,?2)",
                    rusqlite::params![id.to_string(), protein],
                )
                .map_err(|e| e.to_string())?;
            }
        }
        precursor.insert(id, (decoy, charge, peptide));
        Ok(())
    })?;
    // The feature partition stores run_id; its filename is resolved from the
    // authoritative run metadata. Keep numeric IDs for exact trace matching.
    let mut runs: HashMap<i64, String> = HashMap::new();
    if archive.file_names().any(|n| n == "runs/runs.parquet") {
        let file = extract_member(&mut archive, "runs/runs.parquet", scratch.path())?;
        parquet_rows(&file, |cols| {
            if let (Some(id), Some(name)) = (
                column(cols, "run_id").and_then(field_integer),
                optional_field_text(cols, "filename").filter(|v| !v.trim().is_empty()),
            ) {
                runs.insert(id, name);
            }
            Ok(())
        })?;
        fs::remove_file(file).map_err(|e| e.to_string())?;
    }
    let names: Vec<String> = archive
        .file_names()
        .filter(|n| n.starts_with("runs/") && n.ends_with("/features.parquet"))
        .map(str::to_owned)
        .collect();
    if names.is_empty() || names.len() > 256 {
        return Err("Expected 1–256 OSWPQ runs/*/features.parquet members".into());
    }
    let mut count = 0usize;
    for name in names {
        let feature = extract_member(&mut archive, &name, scratch.path())?;
        parquet_rows(&feature, |cols| {
            if column(cols, "score_ms2_peak_group_rank").and_then(field_integer) != Some(1) {
                return Ok(());
            }
            let precursor_id = column(cols, "precursor_id")
                .and_then(field_integer)
                .ok_or("Scored Parquet row lacks precursor_id")?;
            let (decoy, charge, peptide) = precursor
                .get(&precursor_id)
                .ok_or("Scored Parquet precursor has no library target/decoy label")?;
            let feature_id = column(cols, "feature_id")
                .and_then(field_integer)
                .ok_or("Scored Parquet row lacks feature_id")?;
            let partition_id = name
                .trim_start_matches("runs/run_id=")
                .trim_end_matches("/features.parquet");
            let numeric_run = column(cols, "run_id")
                .and_then(field_integer)
                .or_else(|| partition_id.parse::<i64>().ok());
            let run_id = numeric_run
                .map(|id| id.to_string())
                .unwrap_or_else(|| format!("partition:{partition_id}"));
            let run = optional_field_text(cols, "filename")
                .filter(|v| !v.trim().is_empty())
                .or_else(|| numeric_run.and_then(|id| runs.get(&id).cloned()))
                .unwrap_or_else(|| run_id.clone());
            let row = ScoredFeature {
                feature_id: feature_id.to_string(),
                precursor_id: precursor_id.to_string(),
                run,
                run_id,
                peptide: peptide.clone(),
                charge: *charge,
                decoy: *decoy,
                rank: 1,
                score: optional_field_num(cols, "score_ms2_score"),
                q_value: q_value(optional_field_num(cols, "score_ms2_qvalue")),
                rt: optional_field_num(cols, "exp_rt"),
                rt_left: optional_field_num(cols, "left_width"),
                rt_right: optional_field_num(cols, "right_width"),
                im_apex: optional_field_num(cols, "exp_im"),
                im_left: optional_field_num(cols, "exp_im_leftwidth"),
                im_right: optional_field_num(cols, "exp_im_rightwidth"),
                ..Default::default()
            };
            insert_index(out, &row)?;
            count += 1;
            if count > MAX_ROWS {
                return Err("OSWPQ rank-1 feature index exceeds safety limit".into());
            }
            Ok(())
        })?;
        fs::remove_file(feature).map_err(|e| e.to_string())?;
    }
    if count == 0 {
        return Err("OSWPQ contains no rank-1 scored candidates".into());
    }
    Ok(())
}

/// Index OpenDIA's QPX feature view. The run winner of each precursor (`x_opendia_winner`) is its rank-1
/// candidate; its final score and run-level q-value come from OpenDIA, never recomputed here.
///
/// The view holds every candidate peak (about five per precursor and run), so large studies reach 100 million
/// rows. It is read column by column, the winner column first: the other columns are decoded only for winners,
/// and only winners count towards the row limit.
fn index_qpx(path: &Path, out: &Connection) -> Result<(), String> {
    use arrow_array::{Array, BooleanArray, Float64Array, Int64Array, ListArray, StringArray, StructArray};
    use arrow_schema::DataType;
    use parquet::arrow::arrow_reader::{ArrowPredicateFn, ParquetRecordBatchReaderBuilder, RowFilter};
    use parquet::arrow::ProjectionMask;

    let builder = ParquetRecordBatchReaderBuilder::try_new(File::open(path).map_err(|e| e.to_string())?)
        .map_err(|e| format!("Cannot read Parquet: {e}"))?;
    let schema = builder.schema().clone();
    let wanted = [
        "feature_id", "sequence", "peptidoform", "charge", "is_decoy", "run_file_name", "rt", "rt_start", "rt_stop",
        "ion_mobility", "ion_mobility_start", "ion_mobility_stop", "anchor_protein", "x_opendia_precursor_id",
        "x_opendia_score", "x_opendia_qvalue", "x_opendia_winner", "x_opendia_rt_apex", "x_opendia_rt_start", "x_opendia_rt_end",
        "x_opendia_area", "global_qvalue", "pg_accessions",
    ];
    let roots: Vec<usize> = (0..schema.fields().len()).filter(|&i| wanted.contains(&schema.field(i).name().as_str())).collect();
    let winner_root = schema.index_of("x_opendia_winner").map_err(|_| "QPX feature view lacks x_opendia_winner")?;
    let parquet_schema = builder.metadata().file_metadata().schema_descr_ptr();
    let parquet_schema = parquet_schema.as_ref();
    let is_winner = |column: &dyn Array| -> Result<BooleanArray, arrow_schema::ArrowError> {
        let text = arrow_cast::cast(column, &DataType::Utf8)?;
        let text = text.as_any().downcast_ref::<StringArray>().expect("cast to Utf8");
        Ok(text.iter().map(|v| Some(v == Some("true"))).collect())
    };
    let filter = RowFilter::new(vec![Box::new(ArrowPredicateFn::new(
        ProjectionMask::roots(parquet_schema, [winner_root]),
        move |batch| is_winner(batch.column(0).as_ref()),
    ))]);
    let reader = builder
        .with_projection(ProjectionMask::roots(parquet_schema, roots))
        .with_row_filter(filter)
        .with_batch_size(65_536)
        .build()
        .map_err(|e| format!("Cannot read Parquet: {e}"))?;

    let mut label = out.prepare_cached("INSERT OR REPLACE INTO precursor_labels VALUES (?1,?2,?3)").map_err(|e| e.to_string())?;
    let mut protein_link = out.prepare_cached("INSERT OR IGNORE INTO precursor_proteins VALUES (?1,?2)").map_err(|e| e.to_string())?;
    let mut labelled = std::collections::HashSet::new();
    let mut count = 0usize;
    for batch in reader {
        let batch = batch.map_err(|e| format!("Cannot read Parquet: {e}"))?;
        let cast = |name: &str, to: &DataType| -> Option<std::sync::Arc<dyn Array>> {
            let column = batch.column_by_name(name)?;
            arrow_cast::cast(column, to).ok()
        };
        let texts = |name: &str| cast(name, &DataType::Utf8);
        let numbers = |name: &str| cast(name, &DataType::Float64);
        let text_at = |a: &Option<std::sync::Arc<dyn Array>>, i: usize| -> Option<String> {
            let a = a.as_ref()?.as_any().downcast_ref::<StringArray>()?;
            a.is_valid(i).then(|| a.value(i).to_string())
        };
        let number_at = |a: &Option<std::sync::Arc<dyn Array>>, i: usize| -> Option<f64> {
            let a = a.as_ref()?.as_any().downcast_ref::<Float64Array>()?;
            a.is_valid(i).then(|| a.value(i)).filter(|v| v.is_finite())
        };
        let integer_at = |a: &Option<std::sync::Arc<dyn Array>>, i: usize| -> Option<i64> {
            let a = a.as_ref()?.as_any().downcast_ref::<Int64Array>()?;
            a.is_valid(i).then(|| a.value(i))
        };
        let (feature_id, charge) = (cast("feature_id", &DataType::Int64), cast("charge", &DataType::Int64));
        let decoy = cast("is_decoy", &DataType::Boolean);
        let decoy = decoy.as_ref().and_then(|a| a.as_any().downcast_ref::<BooleanArray>()).ok_or("QPX row lacks is_decoy")?;
        let (run, precursor, sequence, peptide, anchor) =
            (texts("run_file_name"), texts("x_opendia_precursor_id"), texts("sequence"), texts("peptidoform"), texts("anchor_protein"));
        let (score, q, rt_apex, rt_start, rt_end, area) = (
            numbers("x_opendia_score"), numbers("x_opendia_qvalue"), numbers("x_opendia_rt_apex"),
            numbers("x_opendia_rt_start"), numbers("x_opendia_rt_end"), numbers("x_opendia_area"),
        );
        let (rt, rt_lo, rt_hi, im, im_lo, im_hi, global_q) = (
            numbers("rt"), numbers("rt_start"), numbers("rt_stop"), numbers("ion_mobility"),
            numbers("ion_mobility_start"), numbers("ion_mobility_stop"), numbers("global_qvalue"),
        );
        let accessions = batch.column_by_name("pg_accessions").and_then(|c| c.as_any().downcast_ref::<ListArray>().cloned());
        for i in 0..batch.num_rows() {
            let precursor_id = text_at(&precursor, i).filter(|v| !v.is_empty()).ok_or("QPX winner lacks x_opendia_precursor_id")?;
            let feature_id = integer_at(&feature_id, i).ok_or("QPX row lacks feature_id")?;
            if decoy.is_null(i) {
                return Err("QPX row lacks is_decoy".into());
            }
            let run = text_at(&run, i).filter(|v| !v.is_empty()).ok_or("QPX row lacks run_file_name")?;
            let peptide = text_at(&peptide, i).filter(|v| !v.is_empty());
            let sequence = text_at(&sequence, i).filter(|v| !v.is_empty());
            // Shared peptides have no anchor protein: list every protein, as the reported table does.
            let protein = text_at(&anchor, i).filter(|v| !v.is_empty()).or_else(|| {
                let list = accessions.as_ref().filter(|a| a.is_valid(i))?.value(i);
                let names = match list.as_any().downcast_ref::<StructArray>() {
                    Some(items) => items.column_by_name("accession").and_then(|c| arrow_cast::cast(c, &DataType::Utf8).ok()),
                    None => arrow_cast::cast(&list, &DataType::Utf8).ok(),
                }?;
                let names = names.as_any().downcast_ref::<StringArray>()?;
                let all: Vec<&str> = names.iter().flatten().flat_map(|v| v.split([';', ','])).map(str::trim).filter(|v| !v.is_empty()).collect();
                (!all.is_empty()).then(|| all.join(";"))
            });
            if labelled.insert(precursor_id.clone()) {
                label.execute(rusqlite::params![precursor_id, sequence, peptide]).map_err(|e| e.to_string())?;
                for accession in protein.iter().flat_map(|p| p.split(';')) {
                    protein_link.execute(rusqlite::params![precursor_id, accession]).map_err(|e| e.to_string())?;
                }
            }
            let row = ScoredFeature {
                feature_id: feature_id.to_string(),
                precursor_id,
                run_id: run.clone(),
                run,
                peptide,
                charge: integer_at(&charge, i),
                decoy: decoy.value(i),
                rank: 1,
                score: number_at(&score, i),
                q_value: q_value(number_at(&q, i)),
                rt: number_at(&rt_apex, i).or_else(|| number_at(&rt, i)),
                rt_left: number_at(&rt_start, i).or_else(|| number_at(&rt_lo, i)),
                rt_right: number_at(&rt_end, i).or_else(|| number_at(&rt_hi, i)),
                im_apex: number_at(&im, i),
                im_left: number_at(&im_lo, i),
                im_right: number_at(&im_hi, i),
                sequence,
                protein,
                intensity: number_at(&area, i),
                global_q: q_value(number_at(&global_q, i)),
            };
            insert_index(out, &row)?;
            count += 1;
            if count > MAX_ROWS {
                return Err("The QPX feature view has more than 30 million run winners, the limit of the score plots".into());
            }
        }
    }
    if count == 0 {
        return Err("QPX feature view contains no run winners".into());
    }
    // QPX has no protein for shared peptides; OpenDIA's reports next to it do. The precursor matrix has one row per
    // precursor; precursors.tsv has one per run and candidate (gigabytes), so it is only read without a matrix.
    if let Some(dir) = path.parent().and_then(Path::parent) {
        let matrix = dir.join("precursor_matrix.tsv");
        let report = if matrix.is_file() { matrix } else { dir.join("precursors.tsv") };
        proteins_from_report(&report, out)?;
    }
    Ok(())
}

/// Add each precursor's proteins from an OpenDIA report (`precursor_matrix.tsv` or `precursors.tsv`), if present. Missing file is not an error.
fn proteins_from_report(report: &Path, out: &Connection) -> Result<(), String> {
    use std::io::BufRead;
    let Ok(file) = File::open(report) else { return Ok(()) };
    let mut lines = std::io::BufReader::new(file).lines();
    let Some(Ok(header)) = lines.next() else { return Ok(()) };
    let names: Vec<&str> = header.split('\t').collect();
    let (Some(id), Some(proteins)) = (names.iter().position(|n| *n == "precursor_id"), names.iter().position(|n| *n == "proteins")) else {
        return Ok(());
    };
    let mut insert = out
        .prepare("INSERT OR IGNORE INTO precursor_proteins VALUES (?1,?2)")
        .map_err(|e| e.to_string())?;
    for line in lines {
        let line = line.map_err(|e| e.to_string())?;
        let cells: Vec<&str> = line.split('\t').collect();
        let (Some(precursor), Some(list)) = (cells.get(id), cells.get(proteins)) else { continue };
        for accession in list.split(';').map(str::trim).filter(|a| !a.is_empty() && *a != "NA") {
            insert.execute(rusqlite::params![precursor, accession]).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

fn scored_index(path: &Path) -> Result<Connection, String> {
    valid_workflow_path(path)?;
    // ponytail: serialize index builds inside one GUI process. Concurrent FDR
    // and table requests must not both decompress and publish the same archive.
    static BUILD_MUTEX: std::sync::OnceLock<std::sync::Mutex<()>> = std::sync::OnceLock::new();
    let mutex = BUILD_MUTEX.get_or_init(|| std::sync::Mutex::new(()));
    let _guard = mutex
        .lock()
        .map_err(|e| format!("Scored index lock: {e}"))?;
    let cache = source_index_path(path)?;
    if cache.is_file() {
        if let Ok(conn) = Connection::open_with_flags(&cache, OpenFlags::SQLITE_OPEN_READ_ONLY) {
            let valid = conn
                .query_row("PRAGMA user_version", [], |r| r.get::<_, i32>(0))
                .unwrap_or(0);
            if valid == SCORE_INDEX_VERSION {
                return Ok(conn);
            }
        }
    }
    // Create privately, then atomically publish a complete indexed DB. Partial failures
    // never become a valid cache; collisions don't expose incomplete SQLite content.
    let tmp = tempfile::Builder::new()
        .suffix(".sqlite")
        .tempfile_in(std::env::temp_dir())
        .map_err(|e| e.to_string())?;
    let mut out = Connection::open(tmp.path()).map_err(|e| e.to_string())?;
    // A private file that is discarded on failure: no journal or sync needed while building.
    out.execute_batch("PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA cache_size=-262144;").map_err(|e| e.to_string())?;
    create_index(&out)?;
    let tx = out.transaction().map_err(|e| e.to_string())?;
    if is_qpx_name(&name_lower(path)) {
        index_qpx(path, &tx)?;
    } else if path
        .extension()
        .and_then(|x| x.to_str())
        .is_some_and(|x| x.eq_ignore_ascii_case("oswpq"))
    {
        index_oswpq(path, &tx)?;
    } else {
        index_osw(path, &tx)?;
    }
    tx.commit().map_err(|e| e.to_string())?;
    out.execute_batch("CREATE INDEX scored_q ON scored(q_value); CREATE INDEX scored_ids ON scored(precursor_id,feature_id); CREATE INDEX scored_run ON scored(run); CREATE INDEX scored_decoy_q ON scored(decoy,q_value); CREATE INDEX scored_score ON scored(score);").map_err(|e|e.to_string())?;
    // Keep the schema version and its stored marker in sync for every new index.
    out.pragma_update(None, "user_version", SCORE_INDEX_VERSION)
        .map_err(|e| e.to_string())?;
    drop(out);
    fs::rename(tmp.path(), &cache).map_err(|e| format!("Cannot publish scored index: {e}"))?;
    Connection::open_with_flags(cache, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(|e| e.to_string())
}

/// Decimal ID, optionally negative (OpenDIA's QPX feature IDs are signed 64-bit hashes).
fn valid_decimal_id(v: &str) -> bool {
    let digits = v.strip_prefix('-').unwrap_or(v);
    !digits.is_empty() && digits.len() <= 20 && digits.bytes().all(|b| b.is_ascii_digit())
}

fn query_index(conn: &Connection, q: &ScoredQuery) -> Result<ScoredPage, String> {
    if q.limit == 0 || q.limit > PAGE_LIMIT || q.offset > MAX_ROWS {
        return Err("Use a window of 1–200 rows and a bounded offset".into());
    }
    let label = q.label.as_deref().unwrap_or("all");
    if !matches!(label, "all" | "target" | "decoy") {
        return Err("Invalid target/decoy filter".into());
    }
    // Static SQL allowlist. Query text never becomes SQL identifiers or ORDER BY.
    let order = match q.sort.as_deref().unwrap_or("q_asc") {
        "q_asc" => "q_value IS NULL,q_value ASC",
        "q_desc" => "q_value IS NULL,q_value DESC",
        "score_asc" => "score IS NULL,score ASC",
        "score_desc" => "score IS NULL,score DESC",
        "run_asc" => "run COLLATE NOCASE ASC",
        "run_desc" => "run COLLATE NOCASE DESC",
        "peptide_asc" => "peptide IS NULL,peptide COLLATE NOCASE ASC",
        "peptide_desc" => "peptide IS NULL,peptide COLLATE NOCASE DESC",
        "feature_id_asc" => "LENGTH(feature_id),feature_id ASC",
        "feature_id_desc" => "LENGTH(feature_id) DESC,feature_id DESC",
        "precursor_id_asc" => "LENGTH(precursor_id),precursor_id ASC",
        "precursor_id_desc" => "LENGTH(precursor_id) DESC,precursor_id DESC",
        "charge_asc" => "charge IS NULL,charge ASC",
        "charge_desc" => "charge IS NULL,charge DESC",
        "decoy_asc" => "decoy ASC",
        "decoy_desc" => "decoy DESC",
        "rt_asc" => "rt IS NULL,rt ASC",
        "rt_desc" => "rt IS NULL,rt DESC",
        "left_asc" => "rt_left IS NULL,rt_left ASC",
        "left_desc" => "rt_left IS NULL,rt_left DESC",
        "right_asc" => "rt_right IS NULL,rt_right ASC",
        "right_desc" => "rt_right IS NULL,rt_right DESC",
        "intensity_asc" => "intensity IS NULL,intensity ASC",
        "intensity_desc" => "intensity IS NULL,intensity DESC",
        "global_q_asc" => "global_q IS NULL,global_q ASC",
        "global_q_desc" => "global_q IS NULL,global_q DESC",
        _ => return Err("Unsupported scored sort order".into()),
    };
    for id in [q.feature_id.as_deref(), q.precursor_id.as_deref()]
        .into_iter()
        .flatten()
    {
        if !valid_decimal_id(id) {
            return Err("Feature/precursor IDs must be exact decimal strings".into());
        }
    }
    for value in [
        q.max_q,
        q.min_q,
        q.min_score,
        q.max_score,
        q.min_rt,
        q.max_rt,
        q.min_left,
        q.max_left,
        q.min_right,
        q.max_right,
    ]
    .into_iter()
    .flatten()
    {
        if !value.is_finite() {
            return Err("Non-finite numeric filter".into());
        }
    }
    for value in [q.min_q, q.max_q].into_iter().flatten() {
        if !(0.0..=1.0).contains(&value) {
            return Err("q-value threshold outside [0,1]".into());
        }
    }
    let search = q.search.as_deref().unwrap_or("").trim();
    let run = q.run.as_deref().unwrap_or("").trim();
    let peptide = q.peptide.as_deref().unwrap_or("").trim();
    if search.len() > 256 || peptide.len() > 256 || run.len() > 512 {
        return Err("Text filter too long".into());
    }
    let clauses =
        "(?1='' OR instr(lower(coalesce(peptide,'')),lower(?1))>0 OR instr(lower(run),lower(?1))>0)
      AND (?2='' OR instr(lower(run),lower(?2))>0 OR instr(run_id,?2)>0)
      AND (?3='all' OR decoy=CASE WHEN ?3='decoy' THEN 1 ELSE 0 END)
      AND (?4 IS NULL OR q_value<=?4) AND (?5 IS NULL OR score>=?5)
      AND (?6 IS NULL OR score<=?6) AND (?7 IS NULL OR feature_id=?7)
      AND (?8 IS NULL OR precursor_id=?8)
      AND (?9='' OR (?9='[empty]' AND coalesce(peptide,'')='')
        OR (?9='[present]' AND coalesce(peptide,'')<>'')
        OR (?9 NOT IN ('[empty]','[present]') AND instr(lower(coalesce(peptide,'')),lower(?9))>0))
      AND (?10 IS NULL OR q_value>=?10)
      AND (?11 IS NULL OR charge>=?11) AND (?12 IS NULL OR charge<=?12)
      AND (?13 IS NULL OR rt>=?13) AND (?14 IS NULL OR rt<=?14)
      AND (?15 IS NULL OR rt_left>=?15) AND (?16 IS NULL OR rt_left<=?16)
      AND (?17 IS NULL OR rt_right>=?17) AND (?18 IS NULL OR rt_right<=?18)";
    let params = rusqlite::params![
        search,
        run,
        label,
        q.max_q,
        q.min_score,
        q.max_score,
        q.feature_id,
        q.precursor_id,
        peptide,
        q.min_q,
        q.min_charge,
        q.max_charge,
        q.min_rt,
        q.max_rt,
        q.min_left,
        q.max_left,
        q.min_right,
        q.max_right
    ];
    let count: i64 = conn
        .query_row(
            &format!("SELECT count(*) FROM scored WHERE {clauses}"),
            params,
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    let sql=format!("SELECT feature_id,precursor_id,run,run_id,peptide,charge,decoy,rank,score,q_value,rt,rt_left,rt_right,im_apex,im_left,im_right,\
        COALESCE(sequence,(SELECT l.unmodified_sequence FROM precursor_labels l WHERE l.precursor_id=scored.precursor_id)),\
        COALESCE(protein,(SELECT group_concat(p.accession,';') FROM precursor_proteins p WHERE p.precursor_id=scored.precursor_id)),\
        intensity,global_q FROM scored WHERE {clauses} ORDER BY {order},run_id ASC,feature_id ASC LIMIT ?19 OFFSET ?20");
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(
            rusqlite::params![
                search,
                run,
                label,
                q.max_q,
                q.min_score,
                q.max_score,
                q.feature_id,
                q.precursor_id,
                peptide,
                q.min_q,
                q.min_charge,
                q.max_charge,
                q.min_rt,
                q.max_rt,
                q.min_left,
                q.max_left,
                q.min_right,
                q.max_right,
                q.limit as i64,
                q.offset as i64
            ],
            |r| {
                Ok(ScoredFeature {
                    feature_id: r.get(0)?,
                    precursor_id: r.get(1)?,
                    run: r.get(2)?,
                    run_id: r.get(3)?,
                    peptide: r.get(4)?,
                    charge: r.get(5)?,
                    decoy: r.get::<_, i64>(6)? != 0,
                    rank: r.get(7)?,
                    score: r.get(8)?,
                    q_value: r.get(9)?,
                    rt: r.get(10)?,
                    rt_left: r.get(11)?,
                    rt_right: r.get(12)?,
                    im_apex: r.get(13)?,
                    im_left: r.get(14)?,
                    im_right: r.get(15)?,
                    sequence: r.get(16)?,
                    protein: r.get(17)?,
                    intensity: r.get(18)?,
                    global_q: r.get(19)?,
                })
            },
        )
        .map_err(|e| e.to_string())?;
    let mut result = Vec::new();
    for row in rows {
        result.push(row.map_err(|e| e.to_string())?);
    }
    Ok(ScoredPage {
        total: count,
        rows: result,
        offset: q.offset,
        source: "Stored MS2 rank-1 candidates".into(),
    })
}

fn label_counts(conn: &Connection, threshold: f64) -> Result<LabelCounts, String> {
    // Use distinct target precursors meeting stored q-values. Library mappings
    // are source-level: count each sequence/accession only once across runs.
    let sql = "WITH accepted AS (
        SELECT DISTINCT precursor_id FROM scored WHERE decoy=0 AND q_value<=?1
    ) SELECT COUNT(DISTINCT l.unmodified_sequence),
             COUNT(DISTINCT l.modified_sequence),COUNT(DISTINCT p.accession)
        FROM accepted a LEFT JOIN precursor_labels l ON l.precursor_id=a.precursor_id
        LEFT JOIN precursor_proteins p ON p.precursor_id=a.precursor_id";
    let (peptides, peptidoforms, proteins): (usize, usize, usize) = conn
        .query_row(sql, [threshold], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .map_err(|e| e.to_string())?;
    // Absent schema metadata should be shown as unavailable, not zero IDs.
    Ok(LabelCounts {
        peptides: (peptides > 0).then_some(peptides),
        peptidoforms: (peptidoforms > 0).then_some(peptidoforms),
        proteins: (proteins > 0).then_some(proteins),
    })
}

fn fdr_index(conn: &Connection) -> Result<ScoredFdr, String> {
    // One target identification is one distinct (run, precursor) with at least
    // one scored rank-1 candidate meeting the threshold. Duplicate rank-1 rows
    // are collapsed by their minimum *stored* q-value, never recalculated.
    let missing_q: usize = conn
        .query_row(
            "SELECT count(*) FROM scored WHERE decoy=0 AND q_value IS NULL",
            [],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    let total: i64 = conn
        .query_row("SELECT count(*) FROM scored WHERE decoy=0", [], |r| {
            r.get(0)
        })
        .map_err(|e| e.to_string())?;
    let groups:i64=conn.query_row("SELECT count(*) FROM (SELECT 1 FROM scored WHERE decoy=0 GROUP BY run_id,precursor_id)",[],|r|r.get(0)).map_err(|e|e.to_string())?;
    let runs: usize = conn
        .query_row("SELECT count(DISTINCT run_id) FROM scored", [], |r| {
            r.get(0)
        })
        .map_err(|e| e.to_string())?;
    let mut statement=conn.prepare("SELECT MIN(q_value) FROM scored WHERE decoy=0 AND q_value IS NOT NULL GROUP BY run_id,precursor_id ORDER BY 1").map_err(|e|e.to_string())?;
    let mut ordered = statement.query([]).map_err(|e| e.to_string())?;
    let mut next = ordered
        .next()
        .map_err(|e| e.to_string())?
        .map(|r| r.get::<_, f64>(0))
        .transpose()
        .map_err(|e| e.to_string())?;
    let mut accepted = 0usize;
    let mut points = Vec::with_capacity(201);
    // Stream sorted, grouped stored q-values. Even multi-million-row sources
    // retain only one source q-value and 201 plotted count points in RAM.
    for i in 0..=200 {
        let threshold = i as f64 / 2000.0;
        while next.is_some_and(|q| q <= threshold) {
            accepted += 1;
            next = ordered
                .next()
                .map_err(|e| e.to_string())?
                .map(|r| r.get::<_, f64>(0))
                .transpose()
                .map_err(|e| e.to_string())?;
        }
        points.push(FdrPoint {
            q_value: threshold,
            accepted,
        });
    }
    let (at_one, at_five, at_ten) = (
        points[20].accepted,
        points[100].accepted,
        points[200].accepted,
    );
    // The 1% line is the lowest score among accepted targets. OpenDIA's q-values can
    // reject a few high-scoring rows for other reasons, so allow a small overlap
    // (at most 1% of accepted targets) and report it; a larger overlap means the
    // score does not describe the FDR filter and no line is drawn.
    let mut cutoff = None;
    let mut explanation="1% score cutoff unavailable: some targets have no q-value or score.".to_string();
    let missing_score: i64 = conn
        .query_row(
            "SELECT count(*) FROM scored WHERE decoy=0 AND score IS NULL",
            [],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    if missing_q == 0 && missing_score == 0 {
        let (accepted, accepted_count): (Option<f64>, i64) = conn
            .query_row(
                "SELECT MIN(score), COUNT(*) FROM scored WHERE decoy=0 AND q_value<=0.01",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .map_err(|e| e.to_string())?;
        match accepted.filter(|a| a.is_finite()) {
            Some(a) => {
                // q = 1 above the cutoff means OpenDIA gave the precursor no FDR estimate (e.g. N-terminally
                // acetylated peptides without decoys); those are never reported, whatever their score.
                let (above, unestimated): (i64, i64) = conn
                    .query_row(
                        "SELECT COALESCE(SUM(q_value<1),0), COALESCE(SUM(q_value>=1),0) FROM scored WHERE decoy=0 AND q_value>0.01 AND score>=?1",
                        [a],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )
                    .map_err(|e| e.to_string())?;
                if above <= accepted_count / 100 {
                    cutoff = Some(a);
                    let mut text = "Lowest score among targets that pass 1% FDR.".to_string();
                    if above > 0 {
                        text.push_str(&format!(" {above} target(s) score higher but did not pass."));
                    }
                    if unestimated > 0 {
                        text.push_str(&format!(" {unestimated} higher-scoring target(s) are not reported because OpenDIA could not estimate their FDR (q-value 1, e.g. peptides without decoys)."));
                    }
                    explanation = text;
                } else {
                    explanation = "No single score matches the 1% FDR filter: many targets above the lowest accepted score did not pass.".into();
                }
            }
            None => explanation = "No targets pass 1% FDR.".into(),
        }
    }
    Ok(ScoredFdr {
        labels_at_1pct: label_counts(conn, 0.01)?,
        labels_at_5pct: label_counts(conn, 0.05)?,
        labels_at_10pct: label_counts(conn, 0.10)?,
        points,
        count_at_1pct: at_one,
        count_at_5pct: at_five,
        count_at_10pct: at_ten,
        missing_q,
        duplicate_rank1: (total - groups).max(0) as usize,
        runs,
        score_cutoff_1pct: cutoff,
        cutoff_explanation: explanation,
    })
}

#[command]
pub async fn query_scored_features(query: ScoredQuery) -> Result<ScoredPage, String> {
    tokio::task::spawn_blocking(move || {
        let conn = scored_index(Path::new(&query.path))?;
        query_index(&conn, &query)
    })
    .await
    .map_err(|e| format!("Scored query task: {e}"))?
}

#[command]
pub async fn read_scored_fdr(path: String) -> Result<ScoredFdr, String> {
    tokio::task::spawn_blocking(move || {
        let conn = scored_index(Path::new(&path))?;
        fdr_index(&conn)
    })
    .await
    .map_err(|e| format!("Scored FDR task: {e}"))?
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

    #[test]
    fn osw_index_preserves_large_ids_and_includes_missing_q_and_decoys() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("scored.osw");
        let source = Connection::open(&path).unwrap();
        source.execute_batch(r#"
           CREATE TABLE RUN(ID INTEGER PRIMARY KEY,FILENAME TEXT);
           CREATE TABLE PRECURSOR(ID INTEGER PRIMARY KEY,DECOY INTEGER,CHARGE INTEGER);
           CREATE TABLE FEATURE(ID INTEGER PRIMARY KEY,PRECURSOR_ID INTEGER,RUN_ID INTEGER,EXP_RT REAL,LEFT_WIDTH REAL,RIGHT_WIDTH REAL);
           CREATE TABLE SCORE_MS2(FEATURE_ID INTEGER,RANK INTEGER,SCORE REAL,QVALUE REAL);
           INSERT INTO RUN VALUES (5,'run_5.mzML');
           INSERT INTO PRECURSOR VALUES(1,0,2),(2,0,3),(3,1,2),(4,0,4);
           INSERT INTO FEATURE VALUES
             (9007199254740993,1,5,175.8,170.0,182.0),
             (9007199254740995,1,5,176.2,170.8,183.0),
             (9007199254740997,2,5,199.0,193.0,210.0),
             (9007199254740999,3,5,202.0,198.0,205.0),
             (9007199254741001,4,5,220.0,215.0,225.0);
           ALTER TABLE FEATURE ADD COLUMN EXP_IM REAL;
           ALTER TABLE FEATURE ADD COLUMN EXP_IM_LEFTWIDTH REAL;
           ALTER TABLE FEATURE ADD COLUMN EXP_IM_RIGHTWIDTH REAL;
           UPDATE FEATURE SET EXP_IM=1.021,EXP_IM_LEFTWIDTH=1.007,EXP_IM_RIGHTWIDTH=1.057
             WHERE ID=9007199254740993;
           UPDATE FEATURE SET EXP_IM=1.020,EXP_IM_LEFTWIDTH=0,EXP_IM_RIGHTWIDTH=0
             WHERE ID=9007199254740995;
           INSERT INTO SCORE_MS2 VALUES
             (9007199254740993,1,4.0,0.005),
             (9007199254740995,1,2.0,0.02),
             (9007199254740997,1,1.0,0.09),
             (9007199254740999,1,3.0,0.006),
             (9007199254741001,1,0.1,NULL);
        "#).unwrap();
        drop(source);
        let target = Connection::open_in_memory().unwrap();
        create_index(&target).unwrap();
        index_osw(&path, &target).unwrap();
        let query = ScoredQuery {
            path: path.to_string_lossy().to_string(),
            offset: 0,
            limit: 2,
            search: None,
            run: None,
            label: None,
            max_q: None,
            min_score: None,
            max_score: None,
            feature_id: Some("9007199254740993".into()),
            precursor_id: None,
            sort: None,
            min_q: None,
            peptide: None,
            min_charge: None,
            max_charge: None,
            min_rt: None,
            max_rt: None,
            min_left: None,
            max_left: None,
            min_right: None,
            max_right: None,
        };
        let page = query_index(&target, &query).unwrap();
        assert_eq!(page.total, 1);
        assert_eq!(page.rows[0].feature_id, "9007199254740993");
        assert_eq!(page.rows[0].run, "run_5.mzML");
        assert_eq!(page.rows[0].run_id, "5");
        assert_eq!(page.rows[0].rt_left, Some(170.0));
        assert_eq!(page.rows[0].im_apex, Some(1.021));
        assert_eq!(page.rows[0].im_left, Some(1.007));
        assert_eq!(page.rows[0].im_right, Some(1.057));
        let mut filtered = query.clone();
        filtered.feature_id = None;
        filtered.precursor_id = Some("1".into());
        filtered.max_q = Some(0.01);
        filtered.sort = Some("score_desc".into());
        assert_eq!(query_index(&target, &filtered).unwrap().total, 1);
        filtered.max_q = None;
        filtered.min_rt = Some(176.0);
        assert_eq!(query_index(&target, &filtered).unwrap().total, 1);
        let summary = fdr_index(&target).unwrap();
        assert_eq!(
            (
                summary.count_at_1pct,
                summary.count_at_5pct,
                summary.count_at_10pct
            ),
            (1, 1, 2)
        );
        assert_eq!(summary.duplicate_rank1, 1);
        assert_eq!(summary.missing_q, 1);
        assert_eq!(summary.score_cutoff_1pct, None);
        // Regression: completed source index is reusable, not rebuilt forever.
        let cached = scored_index(&path).unwrap();
        assert_eq!(
            cached
                .query_row("PRAGMA user_version", [], |r| r.get::<_, i32>(0))
                .unwrap(),
            SCORE_INDEX_VERSION
        );
        assert_eq!(
            scored_index(&path)
                .unwrap()
                .query_row("SELECT COUNT(*) FROM scored", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            5
        );
    }

    #[test]
    fn indexed_histogram_matches_direct_summary_without_loading_source_archive() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("workflow.oswpq");
        fs::write(&source, b"index-only fixture").unwrap();
        let cache = source_index_path(&source).unwrap();
        {
            let conn = Connection::open(&cache).unwrap();
            create_index(&conn).unwrap();
            for (i, score, decoy) in [(1, 1.0, 0), (2, 2.0, 1), (3, 3.0, 0), (4, 4.0, 1)] {
                conn.execute(
                    "INSERT INTO scored(feature_id,precursor_id,run,run_id,decoy,rank,score) VALUES(?1,'1','r','1',?2,1,?3)",
                    rusqlite::params![i.to_string(), decoy, score],
                ).unwrap();
            }
            conn.execute("INSERT INTO scored(feature_id,precursor_id,run,run_id,decoy,rank,score) VALUES('5','1','r','1',0,1,NULL)",[]).unwrap();
            conn.pragma_update(None, "user_version", SCORE_INDEX_VERSION).unwrap();
        }
        let fast = score_qc_from_cached_index(&source).unwrap();
        let slow = summarise(&[(1.0,false),(2.0,true),(3.0,false),(4.0,true)],
            "workflow.oswpq".into(),1,0).unwrap();
        assert_eq!((fast.target_count,fast.decoy_count,fast.missing_score), (2,2,1));
        assert_eq!((fast.lower,fast.upper),(slow.lower,slow.upper));
        for (a,b) in fast.bins.iter().zip(slow.bins.iter()) {
            assert_eq!((a.target,a.decoy),(b.target,b.decoy));
        }
        let _=fs::remove_file(cache);
    }

    #[test]
    fn oswpq_library_metadata_fields_come_from_precursors_and_runs() {
        let precursor_id = Field::Long(58110);
        let decoy = Field::Int(0);
        let charge = Field::Int(2);
        let peptide = Field::Str("GALQNIIPASTGAAK".into());
        let precursor = [
            ("precursor_id", &precursor_id),
            ("decoy", &decoy),
            ("charge", &charge),
            ("modified_sequence", &peptide),
        ];
        assert_eq!(
            column(&precursor, "precursor_id").and_then(field_integer),
            Some(58110)
        );
        assert_eq!(
            optional_field_text(&precursor, "modified_sequence"),
            Some("GALQNIIPASTGAAK".into())
        );
        assert_eq!(
            column(&precursor, "charge").and_then(field_integer),
            Some(2)
        );
        let run_id = Field::Long(7027848421607439534);
        let filename = Field::Str("20200505_Evosep_sample.mzML".into());
        let run = [("run_id", &run_id), ("filename", &filename)];
        assert_eq!(
            column(&run, "run_id").and_then(field_integer),
            Some(7027848421607439534)
        );
        assert_eq!(
            optional_field_text(&run, "filename"),
            Some("20200505_Evosep_sample.mzML".into())
        );
        // Run feature tables do not need to repeat library peptide metadata.
        assert_eq!(optional_field_text(&run, "modified_sequence"), None);
    }

    #[test]
    fn index_version_and_target_decoy_sort_are_consistent() {
        assert_eq!(SCORE_INDEX_VERSION, 8);
        assert_eq!(
            accession_labels(&Field::Str("P12345;Q9ABC1".into())),
            vec!["P12345", "Q9ABC1"]
        );
        assert_eq!(
            accession_labels(&Field::Str("[\"P12345\",\"Q9ABC1\"]".into())),
            vec!["P12345", "Q9ABC1"]
        );
        let conn = Connection::open_in_memory().unwrap();
        create_index(&conn).unwrap();
        for (id, decoy, score) in [
            ("9007199254740993", false, 2.0),
            ("9007199254740994", true, 5.0),
            ("9007199254740995", true, 1.0),
        ] {
            insert_index(
                &conn,
                &ScoredFeature {
                    feature_id: id.into(),
                    precursor_id: id.into(),
                    run: "run".into(),
                    run_id: "1".into(),
                    peptide: Some("PEPTIDE".into()),
                    charge: Some(2),
                    decoy,
                    rank: 1,
                    score: Some(score),
                    q_value: Some(0.05),
                    rt: None,
                    rt_left: None,
                    rt_right: None,
                    im_apex: None,
                    im_left: None,
                    im_right: None,
                    ..Default::default()
                },
            )
            .unwrap();
        }
        let q = ScoredQuery {
            path: String::new(),
            offset: 0,
            limit: 200,
            search: None,
            run: None,
            label: Some("decoy".into()),
            max_q: None,
            min_score: None,
            max_score: None,
            feature_id: None,
            precursor_id: None,
            sort: Some("score_desc".into()),
            min_q: None,
            peptide: None,
            min_charge: None,
            max_charge: None,
            min_rt: None,
            max_rt: None,
            min_left: None,
            max_left: None,
            min_right: None,
            max_right: None,
        };
        let page = query_index(&conn, &q).unwrap();
        assert_eq!(page.total, 2);
        assert!(page.rows.iter().all(|row| row.decoy));
        assert_eq!(
            page.rows
                .iter()
                .map(|row| row.score.unwrap())
                .collect::<Vec<_>>(),
            vec![5.0, 1.0]
        );
        assert_eq!(
            query_index(
                &conn,
                &ScoredQuery {
                    label: Some("target".into()),
                    ..q
                }
            )
            .unwrap()
            .total,
            1
        );
    }

    #[test]
    fn library_counts_are_distinct_and_use_stored_q_values() {
        let conn = Connection::open_in_memory().unwrap();
        create_index(&conn).unwrap();
        for (id, precursor, decoy, q) in [
            ("1", "10", false, 0.005),
            ("2", "10", false, 0.005),
            ("3", "11", false, 0.04),
            ("4", "12", true, 0.001),
        ] {
            insert_index(
                &conn,
                &ScoredFeature {
                    feature_id: id.into(),
                    precursor_id: precursor.into(),
                    run: "r".into(),
                    run_id: "1".into(),
                    peptide: None,
                    charge: Some(2),
                    decoy,
                    rank: 1,
                    score: Some(2.0),
                    q_value: Some(q),
                    rt: None,
                    rt_left: None,
                    rt_right: None,
                    im_apex: None,
                    im_left: None,
                    im_right: None,
                    ..Default::default()
                },
            )
            .unwrap();
        }
        for (id, unmod, modified) in [
            ("10", "PEPTIDE", "PEPT(UniMod:35)IDE"),
            ("11", "PEPTIDE", "PEPTIDE"),
        ] {
            conn.execute(
                "INSERT INTO precursor_labels VALUES (?1,?2,?3)",
                rusqlite::params![id, unmod, modified],
            )
            .unwrap();
        }
        for (id, protein) in [("10", "P1"), ("10", "P2"), ("11", "P1")] {
            conn.execute(
                "INSERT INTO precursor_proteins VALUES (?1,?2)",
                rusqlite::params![id, protein],
            )
            .unwrap();
        }
        let at1 = label_counts(&conn, 0.01).unwrap();
        let at5 = label_counts(&conn, 0.05).unwrap();
        assert_eq!(
            (at1.peptides, at1.peptidoforms, at1.proteins),
            (Some(1), Some(1), Some(2))
        );
        assert_eq!(
            (at5.peptides, at5.peptidoforms, at5.proteins),
            (Some(1), Some(2), Some(2))
        );
    }

    #[test]
    fn cutoff_is_defined_only_with_complete_non_overlapping_scores() {
        let conn = Connection::open_in_memory().unwrap();
        create_index(&conn).unwrap();
        for (id, score, q) in [
            ("9007199254740993", 4.0, 0.005),
            ("9007199254740995", 2.0, 0.03),
        ] {
            insert_index(
                &conn,
                &ScoredFeature {
                    feature_id: id.into(),
                    precursor_id: id.into(),
                    run: "single".into(),
                    run_id: "5".into(),
                    peptide: None,
                    charge: None,
                    decoy: false,
                    rank: 1,
                    score: Some(score),
                    q_value: Some(q),
                    rt: None,
                    rt_left: None,
                    rt_right: None,
                    im_apex: None,
                    im_left: None,
                    im_right: None,
                    ..Default::default()
                },
            )
            .unwrap();
        }
        assert_eq!(fdr_index(&conn).unwrap().score_cutoff_1pct, Some(4.0));
        conn.execute("UPDATE scored SET score=5 WHERE q_value>0.01", [])
            .unwrap();
        assert_eq!(fdr_index(&conn).unwrap().score_cutoff_1pct, None);
    }
    #[test]
    fn shared_peptide_proteins_come_from_the_precursor_report() {
        let dir = tempfile::tempdir().unwrap();
        let report = dir.path().join("precursors.tsv");
        std::fs::write(&report, "feature_id\trun\tprecursor_id\tproteins\n1\tr\t885164\tQ9BVA1;Q3ZCM7\n2\tr\t7\tNA\n").unwrap();
        let conn = Connection::open_in_memory().unwrap();
        create_index(&conn).unwrap();
        proteins_from_report(&report, &conn).unwrap();
        let joined: String = conn
            .query_row("SELECT group_concat(accession,';') FROM (SELECT accession FROM precursor_proteins WHERE precursor_id='885164' ORDER BY accession)", [], |r| r.get(0))
            .unwrap();
        assert_eq!(joined, "Q3ZCM7;Q9BVA1");
        let none: i64 = conn.query_row("SELECT count(*) FROM precursor_proteins WHERE precursor_id='7'", [], |r| r.get(0)).unwrap();
        assert_eq!(none, 0, "NA is not a protein");
        proteins_from_report(&dir.path().join("missing.tsv"), &conn).unwrap();
    }

    #[test]
    fn cutoff_tolerates_a_few_high_scoring_rejected_targets() {
        let conn = Connection::open_in_memory().unwrap();
        create_index(&conn).unwrap();
        // 200 accepted targets scoring 10..=209, one rejected target at 500, and 20 high-scoring targets
        // without an FDR estimate (q = 1, e.g. no decoys), which must not hide the line.
        let rows: Vec<(String, f64, f64)> = (0..200)
            .map(|i| (format!("{}", 1000 + i), 10.0 + i as f64, 0.001))
            .chain([("5000".to_string(), 500.0, 0.5), ("5001".to_string(), 1.0, 0.5)])
            .chain((0..20).map(|i| (format!("{}", 6000 + i), 600.0 + i as f64, 1.0)))
            .collect();
        for (id, score, q) in &rows {
            insert_index(
                &conn,
                &ScoredFeature {
                    feature_id: id.clone(),
                    precursor_id: id.clone(),
                    run: "single".into(),
                    run_id: "5".into(),
                    peptide: None,
                    charge: None,
                    decoy: false,
                    rank: 1,
                    score: Some(*score),
                    q_value: Some(*q),
                    rt: None,
                    rt_left: None,
                    rt_right: None,
                    im_apex: None,
                    im_left: None,
                    im_right: None,
                    ..Default::default()
                },
            )
            .unwrap();
        }
        let summary = fdr_index(&conn).unwrap();
        assert_eq!(summary.score_cutoff_1pct, Some(10.0));
        assert!(summary.cutoff_explanation.contains("1 target(s)"));
        assert!(summary.cutoff_explanation.contains("20 higher-scoring target(s)"));
    }
    /// A QPX feature view as OpenDIA writes it: numbers as strings, the winner flag as text, accessions as a list of
    /// structs. Only winners are indexed, and the protein of a shared peptide comes from its accession list.
    #[test]
    fn qpx_winners_are_indexed_from_columns() {
        use arrow_array::builder::{Int32Builder, ListBuilder, StringBuilder, StructBuilder};
        use arrow_array::{ArrayRef, BooleanArray, Float64Array, Int16Array, Int64Array, RecordBatch, StringArray};
        use arrow_schema::{DataType, Field as ArrowField, Fields};
        use std::sync::Arc;
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("qpx")).unwrap();
        let path = dir.path().join("qpx/opendia.feature.parquet");
        let n = 5_000;
        let text = |f: &dyn Fn(usize) -> Option<String>| Arc::new(StringArray::from((0..n).map(f).collect::<Vec<_>>())) as ArrayRef;
        let item = Fields::from(vec![ArrowField::new("accession", DataType::Utf8, false), ArrowField::new("start", DataType::Int32, true)]);
        let mut accessions = ListBuilder::new(StructBuilder::new(item.clone(), vec![Box::new(StringBuilder::new()), Box::new(Int32Builder::new())]));
        for _ in 0..n {
            for name in ["P1", "P2"] {
                let s = accessions.values();
                s.field_builder::<StringBuilder>(0).unwrap().append_value(name);
                s.field_builder::<Int32Builder>(1).unwrap().append_null();
                s.append(true);
            }
            accessions.append(true);
        }
        // Every fifth candidate is its precursor's run winner; odd precursors are decoys; even ones have no anchor protein.
        let columns: Vec<(&str, ArrayRef)> = vec![
            ("feature_id", Arc::new(Int64Array::from((0..n as i64).map(|i| -i - 1).collect::<Vec<_>>()))),
            ("sequence", text(&|i| Some(format!("PEP{}K", i / 5)))),
            ("peptidoform", text(&|i| Some(format!("PEP{}K", i / 5)))),
            ("charge", Arc::new(Int16Array::from(vec![2i16; n]))),
            ("is_decoy", Arc::new(BooleanArray::from((0..n).map(|i| (i / 5) % 2 == 1).collect::<Vec<_>>()))),
            ("run_file_name", text(&|_| Some("run_a".into()))),
            ("rt", Arc::new(Float64Array::from(vec![1.0; n]))),
            ("anchor_protein", text(&|i| ((i / 5) % 2 == 1).then(|| "P9".to_string()))),
            ("x_opendia_precursor_id", text(&|i| Some((i / 5).to_string()))),
            ("x_opendia_score", text(&|i| Some(format!("{}.5", i)))),
            ("x_opendia_qvalue", text(&|i| Some(if i < 2_500 { "0.001" } else { "0.5" }.into()))),
            ("x_opendia_winner", text(&|i| Some((i % 5 == 0).to_string()))),
            ("x_opendia_rt_apex", text(&|_| None)),
            ("pg_accessions", Arc::new(accessions.finish())),
        ];
        let batch = RecordBatch::try_from_iter(columns).unwrap();
        let props = parquet::file::properties::WriterProperties::builder().set_max_row_group_size(512).build();
        let mut writer = parquet::arrow::ArrowWriter::try_new(File::create(&path).unwrap(), batch.schema(), Some(props)).unwrap();
        writer.write(&batch).unwrap();
        writer.close().unwrap();

        let conn = Connection::open_in_memory().unwrap();
        create_index(&conn).unwrap();
        index_qpx(&path, &conn).unwrap();
        let count = |sql: &str| conn.query_row(sql, [], |r| r.get::<_, i64>(0)).unwrap();
        assert_eq!(count("SELECT COUNT(*) FROM scored"), 1_000, "one winner per precursor");
        assert_eq!(count("SELECT COUNT(*) FROM scored WHERE decoy=1"), 500);
        assert_eq!(count("SELECT COUNT(*) FROM scored WHERE q_value<=0.01"), 500);
        let (feature, score, rt, protein): (String, f64, f64, String) = conn
            .query_row("SELECT feature_id,score,rt,protein FROM scored WHERE precursor_id='2'", [], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
            .unwrap();
        assert_eq!((feature.as_str(), score, rt, protein.as_str()), ("-11", 10.5, 1.0, "P1;P2"), "rt falls back to the QPX rt column");
        assert_eq!(count("SELECT COUNT(*) FROM precursor_proteins WHERE precursor_id='3'"), 1, "anchor protein wins");
        assert_eq!(count("SELECT COUNT(*) FROM precursor_proteins WHERE precursor_id='2'"), 2);
    }
    /// Real OpenDIA QPX output; skipped unless OPENDIA_GUI_TEST_QPX names an opendia.feature.parquet.
    #[test]
    fn indexes_real_opendia_qpx_winners_when_available() {
        let Some(path) = std::env::var_os("OPENDIA_GUI_TEST_QPX") else { return };
        let path = PathBuf::from(path);
        let conn = scored_index(&path).unwrap();
        let targets: i64 = conn
            .query_row("SELECT COUNT(*) FROM scored WHERE decoy=0 AND q_value<=0.01", [], |r| r.get(0))
            .unwrap();
        let expected: i64 = std::env::var("OPENDIA_GUI_TEST_QPX_TARGETS_1PCT").unwrap().parse().unwrap();
        assert_eq!(targets, expected);
        let negative: i64 = conn
            .query_row("SELECT COUNT(*) FROM scored WHERE feature_id LIKE '-%'", [], |r| r.get(0))
            .unwrap();
        assert!(negative > 0);
        assert!(valid_decimal_id("-5389630825375649985"));
    }
}