//! Read-only, bounded inspection of saved OpenDIA XIC/XIM Parquet arrays.
//! Compression codes follow the OpenMS XICParquetFile/XIMParquetFile readers.
use crate::numpress;
use flate2::read::ZlibDecoder;
use parquet::file::metadata::RowGroupMetaData;
use parquet::file::reader::{FileReader, SerializedFileReader};
use parquet::file::statistics::Statistics;
use parquet::record::{Field, Row};
use parquet::schema::types::Type;
use serde::Serialize;
use std::collections::{HashSet, VecDeque};
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::SystemTime;

const MAX_DISPLAY_POINTS: usize = 1800;
const MAX_DECODE_BYTES: usize = 32 * 1024 * 1024;
const MAX_ARRAY_POINTS: usize = 200_000;
const TRACE_CACHE_ENTRIES: usize = 32;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Trace {
    pub label: String,
    pub precursor_id: Option<String>,
    pub transition_id: Option<String>,
    pub x: Vec<f64>,
    pub y: Vec<f64>,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceResponse {
    pub traces: Vec<Trace>,
    pub matched_rows: usize,
    pub skipped_rows: usize,
    pub kind: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceArtifact {
    pub path: String,
    pub name: String,
    pub kind: String,
}

fn col<'a>(row: &'a Row, name: &str) -> Option<&'a Field> {
    row.get_column_iter()
        .find(|(n, _)| n.eq_ignore_ascii_case(name))
        .map(|(_, value)| value)
}
fn number(value: &Field) -> Option<i64> {
    match value {
        Field::Long(n) => Some(*n),
        Field::Int(n) => Some(*n as i64),
        _ => None,
    }
}
fn string(value: &Field) -> Option<&str> {
    match value {
        Field::Str(s) => Some(s),
        _ => None,
    }
}
fn bytes(value: &Field) -> Option<&[u8]> {
    match value {
        Field::Bytes(b) => Some(b.data()),
        _ => None,
    }
}
fn required_compression(row: &Row, name: &str) -> Result<i64, String> {
    col(row, name)
        .and_then(number)
        .ok_or_else(|| format!("Missing or invalid {name}"))
}

fn decompress_zlib(input: &[u8]) -> Result<Vec<u8>, String> {
    let mut result = Vec::new();
    ZlibDecoder::new(input)
        .take(MAX_DECODE_BYTES as u64 + 1)
        .read_to_end(&mut result)
        .map_err(|e| format!("Invalid zlib stream: {e}"))?;
    if result.len() > MAX_DECODE_BYTES {
        return Err("Decompressed trace exceeds 32 MiB".into());
    }
    Ok(result)
}

fn decode_array(value: &Field, compression: i64) -> Result<Vec<f64>, String> {
    let input = bytes(value).ok_or("Trace array is not a Parquet binary value")?;
    if input.len() > MAX_DECODE_BYTES {
        return Err("Compressed trace exceeds 32 MiB".into());
    }
    if !(0..=7).contains(&compression) {
        return Err(format!("Unsupported OpenMS compression code {compression}"));
    }
    let raw = if matches!(compression, 1 | 5 | 6 | 7) {
        decompress_zlib(input)?
    } else {
        input.to_vec()
    };
    let values = match compression {
        0 | 1 => {
            if raw.len() % 8 != 0 {
                return Err("Uncompressed float64 array size is not divisible by eight".into());
            }
            if raw.len() / 8 > MAX_ARRAY_POINTS {
                return Err("Trace exceeds 200,000 points".into());
            }
            raw.chunks_exact(8)
                .map(|chunk| f64::from_le_bytes(chunk.try_into().unwrap()))
                .collect()
        }
        2..=7 => numpress::decode(
            &raw,
            if compression >= 5 {
                (compression - 3) as u8
            } else {
                compression as u8
            },
        )?,
        _ => unreachable!(),
    };
    if !values.iter().all(|value: &f64| value.is_finite()) {
        return Err("Trace contains non-finite values".into());
    }
    Ok(values)
}

fn downsample(x: &[f64], y: &[f64]) -> (Vec<f64>, Vec<f64>) {
    if x.len() <= MAX_DISPLAY_POINTS {
        return (x.to_vec(), y.to_vec());
    }
    // Preserve endpoints and each bucket's most intense point; display only.
    let mut indices = vec![0];
    for bucket in 0..MAX_DISPLAY_POINTS - 2 {
        let start = 1 + bucket * (x.len() - 2) / (MAX_DISPLAY_POINTS - 2);
        let end = 1 + (bucket + 1) * (x.len() - 2) / (MAX_DISPLAY_POINTS - 2);
        if start < end {
            indices.push((start..end).max_by(|&i, &j| y[i].total_cmp(&y[j])).unwrap());
        }
    }
    indices.push(x.len() - 1);
    indices.sort_unstable();
    indices.dedup();
    (
        indices.iter().map(|&i| x[i]).collect(),
        indices.iter().map(|&i| y[i]).collect(),
    )
}

fn trace_kind(path: &Path) -> Result<&'static str, String> {
    match path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "xic" => Ok("xic"),
        "xim" => Ok("xim"),
        _ => Err("Select an .xic or .xim file".into()),
    }
}
fn check_path(path: &Path) -> Result<(), String> {
    if !path.is_absolute()
        || !path.is_file()
        || path
            .symlink_metadata()
            .map_err(|e| e.to_string())?
            .file_type()
            .is_symlink()
    {
        return Err("Select an existing regular, absolute non-symlink path".into());
    }
    Ok(())
}

// Resolve run labels only by exact source-file basename/stem or numeric RUN_ID.
// Do not use substring/prefix matching: those can mix different acquisitions.
fn run_key(value: &str) -> String {
    let name = value
        .trim()
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(value)
        .to_ascii_lowercase();
    for suffix in [
        ".mzml.gz", ".d.zip", ".mzxml", ".mzml", ".raw", ".d", ".sqmass",
    ] {
        if let Some(stripped) = name.strip_suffix(suffix) {
            return stripped.to_string();
        }
    }
    name
}
fn matches_run(row: &Row, requested: &str) -> bool {
    if requested.chars().all(|ch| ch.is_ascii_digit()) {
        if let Ok(id) = requested.parse::<i64>() {
            if col(row, "RUN_ID").and_then(number) == Some(id) {
                return true;
            }
        }
    }
    if let Some(source) = col(row, "SOURCE_FILE").and_then(string) {
        if !source.trim().is_empty() {
            return run_key(source) == run_key(requested);
        }
    }
    requested
        .parse::<i64>()
        .ok()
        .is_some_and(|id| col(row, "RUN_ID").and_then(number) == Some(id))
}

struct LinkedSelection {
    run: String,
    precursor_id: Option<i64>,
    sequence: Option<String>,
    charge: Option<i64>,
    feature_id: Option<i64>,
}
enum Selection {
    Manual(String),
    Linked(LinkedSelection),
}

// Project metadata first. Opening every compressed binary array for every row is
// prohibitively expensive on large mobilogram files. Full array columns are
// touched only in row groups which actually contain selected trace identities.
fn projected_schema(reader: &SerializedFileReader<File>, names: &[&str]) -> Result<Type, String> {
    let source = reader.metadata().file_metadata().schema();
    let fields = source
        .get_fields()
        .iter()
        .filter(|field| {
            names
                .iter()
                .any(|name| field.name().eq_ignore_ascii_case(name))
        })
        .cloned()
        .collect::<Vec<_>>();
    if fields.is_empty() {
        return Err("Trace file has no recognised columns".into());
    }
    Type::group_type_builder(source.name())
        .with_fields(fields)
        .build()
        .map_err(|e| format!("Invalid trace projection: {e}"))
}

// A small, timestamp/size-validated hot cache makes returning to a feature
// instantaneous without retaining full binary arrays or writing sidecar files.
#[derive(Clone, PartialEq, Eq)]
struct CacheKey {
    path: PathBuf,
    length: u64,
    modified: Option<SystemTime>,
    query: String,
}
struct TraceCache {
    items: VecDeque<(CacheKey, TraceResponse)>,
}
static TRACE_CACHE: OnceLock<Mutex<TraceCache>> = OnceLock::new();
fn cache() -> &'static Mutex<TraceCache> {
    TRACE_CACHE.get_or_init(|| {
        Mutex::new(TraceCache {
            items: VecDeque::new(),
        })
    })
}
fn cached_read(path: &Path, selection: Selection, limit: usize) -> Result<TraceResponse, String> {
    check_path(path)?;
    let info = fs::metadata(path).map_err(|e| e.to_string())?;
    let query = match &selection {
        Selection::Manual(q) => format!("manual:{q}:{limit}"),
        Selection::Linked(link) => format!(
            "linked:{}:{:?}:{:?}:{:?}:{:?}:{limit}",
            link.run, link.precursor_id, link.sequence, link.charge, link.feature_id
        ),
    };
    let key = CacheKey {
        path: path.to_path_buf(),
        length: info.len(),
        modified: info.modified().ok(),
        query,
    };
    if let Ok(mut guard) = cache().lock() {
        if let Some(position) = guard
            .items
            .iter()
            .position(|(existing, _)| *existing == key)
        {
            let item = guard
                .items
                .remove(position)
                .expect("cache position verified");
            let answer = item.1.clone();
            guard.items.push_front(item);
            return Ok(answer);
        }
    }
    let response = read_file(path, selection, limit)?;
    if let Ok(mut guard) = cache().lock() {
        guard.items.retain(|(existing, _)| existing != &key);
        guard.items.push_front((key, response.clone()));
        guard.items.truncate(TRACE_CACHE_ENTRIES);
    }
    Ok(response)
}

// Only skip a row group when exact Parquet statistics conclusively exclude
// the requested precursor. Absent, approximate or differently typed statistics
// are NOT grounds for exclusion. This matters for scientific identity checks.
fn exact_stat_includes(group: &RowGroupMetaData, name: &str, id: i64) -> bool {
    let Some(column) = group.columns().iter().find(|column| {
        column.column_descr().name().eq_ignore_ascii_case(name)
    }) else { return true; };
    match column.statistics() {
        Some(Statistics::Int64(stats)) if stats.min_is_exact() && stats.max_is_exact() =>
            stats.min_opt().zip(stats.max_opt()).is_none_or(|(min,max)| id>=*min && id<=*max),
        Some(Statistics::Int32(stats)) if stats.min_is_exact() && stats.max_is_exact() =>
            stats.min_opt().zip(stats.max_opt()).is_none_or(|(min,max)| id>=*min as i64 && id<=*max as i64),
        _ => true, // Unknown statistics must never exclude potentially valid measurements.
    }
}

// Prune only using exact Parquet statistics, never approximate/bloom-only values.
fn row_group_can_match(group: &RowGroupMetaData, selection: &Selection, kind: &str) -> bool {
    let Selection::Linked(link) = selection else { return true; };
    link.precursor_id.is_none_or(|id| exact_stat_includes(group,"PRECURSOR_ID",id))
        && (kind != "xim" || link.feature_id.is_none_or(|id| exact_stat_includes(group,"FEATURE_ID",id)))
}

fn read_file(path: &Path, selection: Selection, limit: usize) -> Result<TraceResponse, String> {
    check_path(path)?;
    let kind = trace_kind(path)?;
    let reader = SerializedFileReader::new(File::open(path).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    // Process Parquet row groups sequentially. Dataset-wide row ceilings reject
    // valid acquisitions; the projections and per-request trace limits bound memory.
    let identity_schema = projected_schema(
        &reader,
        &[
            "RUN_ID",
            "SOURCE_FILE",
            "PRECURSOR_ID",
            "TRANSITION_ID",
            "MODIFIED_SEQUENCE",
            "PRECURSOR_CHARGE",
            "FEATURE_ID",
        ],
    )?;
    let (axis, axis_comp) = if kind == "xic" {
        ("RT_DATA", "RT_COMPRESSION")
    } else {
        ("MOBILITY_DATA", "MOBILITY_COMPRESSION")
    };
    let trace_schema = projected_schema(
        &reader,
        &[
            axis,
            axis_comp,
            "INTENSITY_DATA",
            "INTENSITY_COMPRESSION",
            "MODIFIED_SEQUENCE",
            "PRECURSOR_ID",
            "TRANSITION_ID",
            "ANNOTATION",
        ],
    )?;
    let mut traces = Vec::new();
    let mut matched_rows = 0usize;
    let mut skipped_rows = 0usize;
    let mut first_error = None;
    let mut identities = HashSet::new();
    let mut feature_ids = HashSet::new();
    for group_index in 0..reader.num_row_groups() {
        if !row_group_can_match(reader.metadata().row_group(group_index), &selection, kind) {
            continue;
        }
        let group = reader
            .get_row_group(group_index)
            .map_err(|e| e.to_string())?;
        let mut selected_positions = Vec::new();
        for (index, row) in group
            .get_row_iter(Some(identity_schema.clone()))
            .map_err(|e| e.to_string())?
            .enumerate()
        {
            let row = row.map_err(|e| e.to_string())?;
            let precursor = col(&row, "PRECURSOR_ID").and_then(number);
            let transition = col(&row, "TRANSITION_ID").and_then(number);
            let sequence = col(&row, "MODIFIED_SEQUENCE")
                .and_then(string)
                .unwrap_or("");
            let selected = match &selection {
                Selection::Manual(query) => {
                    sequence.to_ascii_lowercase().contains(query)
                        || precursor.is_some_and(|id| id.to_string() == *query)
                        || transition.is_some_and(|id| id.to_string() == *query)
                }
                Selection::Linked(link) => {
                    matches_run(&row, &link.run)
                        && link.precursor_id.is_none_or(|id| precursor == Some(id))
                        && link.sequence.as_ref().is_none_or(|s| sequence == s)
                        && link.charge.is_none_or(|z| {
                            col(&row, "PRECURSOR_CHARGE").and_then(number) == Some(z)
                        })
                        && (kind != "xim"
                            || link.feature_id.is_none_or(|id| {
                                col(&row, "FEATURE_ID").and_then(number) == Some(id)
                            }))
                }
            };
            if !selected {
                continue;
            }
            matched_rows += 1;
            if let Selection::Linked(_) = &selection {
                let id = precursor.ok_or(
                    "Matching trace row has no PRECURSOR_ID; cannot verify unique identity",
                )?;
                identities.insert(id);
                if identities.len() > 1 {
                    return Err(
                        "Ambiguous linked traces: several precursor IDs match this results row"
                            .into(),
                    );
                }
                if kind == "xim" {
                    if let Some(id) = col(&row, "FEATURE_ID").and_then(number) {
                        feature_ids.insert(id);
                    }
                    if feature_ids.len() > 1 {
                        return Err("Ambiguous mobilograms: several FEATURE_ID values match this precursor; select an exact scored feature".into());
                    }
                }
            }
            if selected_positions.len() < limit.saturating_sub(traces.len()) {
                selected_positions.push(index);
            }
        }
        if selected_positions.is_empty() {
            continue;
        }
        // Only now decompress large trace payloads for this row group.
        let mut positions = selected_positions.into_iter().peekable();
        for (index, row) in group
            .get_row_iter(Some(trace_schema.clone()))
            .map_err(|e| e.to_string())?
            .enumerate()
        {
            if positions.peek().copied() != Some(index) {
                continue;
            }
            positions.next();
            let row = row.map_err(|e| e.to_string())?;
            let precursor = col(&row, "PRECURSOR_ID").and_then(number);
            let transition = col(&row, "TRANSITION_ID").and_then(number);
            let sequence = col(&row, "MODIFIED_SEQUENCE")
                .and_then(string)
                .unwrap_or("");
            let decoded = (|| {
                let x = decode_array(
                    col(&row, axis).ok_or("Missing coordinate array")?,
                    required_compression(&row, axis_comp)?,
                )?;
                let y = decode_array(
                    col(&row, "INTENSITY_DATA").ok_or("Missing intensity array")?,
                    required_compression(&row, "INTENSITY_COMPRESSION")?,
                )?;
                if x.len() != y.len()
                    || x.len() < 2
                    || !x.windows(2).all(|w| w[0] <= w[1])
                    || y.iter().any(|v| *v < 0.0)
                {
                    return Err("Trace coordinates and intensities are inconsistent".to_string());
                }
                Ok::<_, String>(downsample(&x, &y))
            })();
            match decoded {
                Ok((x, y)) => traces.push(Trace {
                    label: format!(
                        "{} · {}",
                        sequence,
                        col(&row, "ANNOTATION")
                            .and_then(string)
                            .map(str::to_owned)
                            .unwrap_or_else(|| transition
                                .map(|id| id.to_string())
                                .unwrap_or_else(|| "MS1".into()))
                    ),
                    precursor_id: precursor.map(|id| id.to_string()),
                    transition_id: transition.map(|id| id.to_string()),
                    x,
                    y,
                }),
                Err(reason) => {
                    skipped_rows += 1;
                    first_error.get_or_insert(reason);
                }
            }
            if positions.peek().is_none() {
                break;
            }
        }
    }
    if matched_rows > 0 && traces.is_empty() {
        return Err(format!(
            "Found {matched_rows} matching rows; none could be decoded: {}",
            first_error.unwrap_or_default()
        ));
    }
    Ok(TraceResponse {
        traces,
        matched_rows,
        skipped_rows,
        kind: kind.into(),
    })
}

#[tauri::command]
pub async fn read_saved_traces(
    path: String,
    query: String,
    limit: Option<usize>,
) -> Result<TraceResponse, String> {
    let query = query.trim().to_ascii_lowercase();
    if query.chars().count() < 2 {
        return Err("Enter at least two characters of sequence or precursor/transition ID".into());
    }
    tokio::task::spawn_blocking(move || {
        cached_read(
            Path::new(&path),
            Selection::Manual(query),
            limit.unwrap_or(12).clamp(1, 40),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn read_linked_traces(
    path: String,
    run: String,
    precursor_id: Option<i64>,
    precursor_id_text: Option<String>,
    modified_sequence: Option<String>,
    precursor_charge: Option<i64>,
    feature_id: Option<String>,
    limit: Option<usize>,
) -> Result<TraceResponse, String> {
    if run.trim().is_empty() {
        return Err("Results row has no verifiable run identifier".into());
    }
    // New GUI sends exact decimal IDs as strings; older native callers can still send i64.
    let precursor_id = match precursor_id_text {
        Some(text) => {
            let parsed = text.parse::<i64>().map_err(|_| "Invalid signed 64-bit PRECURSOR_ID".to_string())?;
            if precursor_id.is_some_and(|id| id != parsed) {
                return Err("Conflicting PRECURSOR_ID values".into());
            }
            Some(parsed)
        }
        None => precursor_id,
    };
    if precursor_id.is_none()
        && (modified_sequence.as_deref().unwrap_or("").is_empty() || precursor_charge.is_none())
    {
        return Err(
            "Results row needs an exact precursor ID, or modified sequence plus charge".into(),
        );
    }
    let feature_id = feature_id
        .map(|s| {
            s.parse::<i64>().map_err(|_| {
                "Invalid 64-bit FEATURE_ID; cannot match mobilogram safely".to_string()
            })
        })
        .transpose()?;
    let selection = LinkedSelection {
        run,
        precursor_id,
        sequence: modified_sequence.filter(|s| !s.is_empty()),
        charge: precursor_charge,
        feature_id,
    };
    tokio::task::spawn_blocking(move || {
        cached_read(
            Path::new(&path),
            Selection::Linked(selection),
            limit.unwrap_or(12).clamp(1, 40),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

// Discover only regular .xic/.xim files, within a bounded output tree.
// Do not follow symlinks, and do not guess which run a file belongs to.
#[tauri::command]
pub fn discover_saved_traces(output_dir: String) -> Result<Vec<TraceArtifact>, String> {
    let root = Path::new(&output_dir);
    if !root.is_absolute() || !root.is_dir() {
        return Err("Choose an absolute analysis output directory".into());
    }
    let mut pending: Vec<(PathBuf, usize)> = vec![(root.to_path_buf(), 0)];
    let mut visited = 0;
    let mut files = Vec::new();
    while let Some((directory, depth)) = pending.pop() {
        for entry in fs::read_dir(&directory).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            visited += 1;
            if visited > 10_000 {
                return Err("Output tree exceeds trace discovery limit (10,000 entries)".into());
            }
            let ty = entry.file_type().map_err(|e| e.to_string())?;
            if ty.is_symlink() {
                continue;
            }
            if ty.is_dir() && depth < 3 {
                pending.push((entry.path(), depth + 1));
            }
            if !ty.is_file() {
                continue;
            }
            let path = entry.path();
            if let Ok(kind) = trace_kind(&path) {
                files.push(TraceArtifact {
                    path: path.to_string_lossy().into_owned(),
                    name: entry.file_name().to_string_lossy().into_owned(),
                    kind: kind.into(),
                });
                if files.len() > 1000 {
                    return Err("Output contains more than 1,000 saved-trace files".into());
                }
            }
        }
    }
    files.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(files)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_feature_id_is_valid_signed_64_bit() {
        let id: i64 = "8486034102168147588".parse().unwrap();
        assert_eq!(id, 8_486_034_102_168_147_588);
        assert!("9223372036854775808".parse::<i64>().is_err());
    }
    #[test]
    fn preserves_apex_when_sampling() {
        let x: Vec<_> = (0..5000).map(|n| n as f64).collect();
        let mut y = vec![0.0; 5000];
        y[2800] = 100.0;
        let (x, result) = downsample(&x, &y);
        assert_eq!(x.len(), result.len());
        assert!(result.contains(&100.0));
    }
    #[test]
    fn compression_codes_and_strict_validation() {
        let raw = (0..3)
            .flat_map(|i| (i as f64).to_le_bytes())
            .collect::<Vec<u8>>();
        let field = Field::Bytes(parquet::data_type::ByteArray::from(raw.clone()));
        assert_eq!(decode_array(&field, 0).unwrap(), vec![0., 1., 2.]);
        let mut encoder =
            flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
        use std::io::Write;
        encoder.write_all(&raw).unwrap();
        let zlib = Field::Bytes(parquet::data_type::ByteArray::from(
            encoder.finish().unwrap(),
        ));
        assert_eq!(decode_array(&zlib, 1).unwrap(), vec![0., 1., 2.]);
        // Codes 2/3/4 and their zlib counterparts 5/6/7 must agree.
        let mut linear = 100.0_f64.to_be_bytes().to_vec();
        linear.extend_from_slice(&1000_u32.to_le_bytes());
        linear.extend_from_slice(&2000_u32.to_le_bytes());
        linear.push(0x80);
        let mut slof = 100.0_f64.to_be_bytes().to_vec();
        slof.extend_from_slice(&0_u16.to_le_bytes());
        slof.extend_from_slice(&69_u16.to_le_bytes());
        let pic = vec![0x87, 0x17, 0x20];
        for (code, payload, expected_len) in [(2, linear, 3), (3, slof, 2), (4, pic, 3)] {
            let raw = Field::Bytes(parquet::data_type::ByteArray::from(payload.clone()));
            let expected = decode_array(&raw, code).unwrap();
            assert_eq!(expected.len(), expected_len);
            let mut encoder =
                flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
            encoder.write_all(&payload).unwrap();
            let packed = Field::Bytes(parquet::data_type::ByteArray::from(
                encoder.finish().unwrap(),
            ));
            assert_eq!(decode_array(&packed, code + 3).unwrap(), expected);
        }
        assert!(decode_array(&field, 8).is_err());
        assert!(decode_array(&field, 1).is_err());
        assert!(decode_array(
            &Field::Bytes(parquet::data_type::ByteArray::from(vec![0; 9])),
            0
        )
        .is_err());
    }
    #[test]
    fn source_name_matching_is_exact() {
        assert_eq!(run_key("/data/Sample.d.zip"), "sample");
        assert_eq!(run_key("C:\\data\\Sample.mzML.gz"), "sample");
        assert_ne!(run_key("Sample_2.d"), run_key("Sample.d"));
    }
    #[test]
    fn discovery_ignores_symlinks_and_unrelated_files() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("run.chrom.xic"), b"placeholder").unwrap();
        fs::write(dir.path().join("run.txt"), b"placeholder").unwrap();
        let found = discover_saved_traces(dir.path().to_string_lossy().into_owned()).unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].kind, "xic");
    }
}
