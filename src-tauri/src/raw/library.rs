//! Peptide lists from the analysis library: PQP (SQLite) or OpenDIA `.parquet` (one row per fragment).
use parquet::file::reader::{FileReader, SerializedFileReader};
use parquet::record::Field;
use rusqlite::{params, Connection, OpenFlags};
use serde_json::{json, Value};

fn label(kind: &str, ordinal: i64, charge: i64) -> String { format!("{kind}{ordinal}{}", "+".repeat(charge.max(1) as usize)) }

/// `alias.NAME`, or NULL when this PQP has no such column (older or OpenDIA-written libraries).
fn col(db: &Connection, table: &str, alias: &str, name: &str) -> String {
    let found = db.prepare(&format!("SELECT 1 FROM pragma_table_info('{table}') WHERE name = ?1"))
        .and_then(|mut st| st.exists([name])).unwrap_or(false);
    if found { format!("{alias}.{name}") } else { "NULL".into() }
}

pub fn search(path: &str, query: &str, charge: Option<i64>, offset: usize, limit: usize) -> Result<Value, String> {
    let limit = limit.clamp(1, 200);
    let q = query.trim().to_lowercase();
    let rows = if path.to_lowercase().ends_with(".parquet") { parquet_rows(path, None, &q, charge, offset, limit + 1)? } else {
        let db = open(path)?;
        // Large PQPs have no index on PEPTIDE_PROTEIN_MAPPING: match proteins once (IN), and join the
        // protein names for the shown page only. A per-precursor subquery took minutes.
        let mut st = db.prepare(&format!(
            "WITH page AS (SELECT pr.ID, pe.ID AS PEP, pe.MODIFIED_SEQUENCE AS SEQ, pe.UNMODIFIED_SEQUENCE AS U, pr.CHARGE AS Z,
               pr.PRECURSOR_MZ AS MZ, pr.LIBRARY_RT AS RT, {} AS IM
             FROM PRECURSOR pr JOIN PRECURSOR_PEPTIDE_MAPPING pm ON pm.PRECURSOR_ID = pr.ID JOIN PEPTIDE pe ON pe.ID = pm.PEPTIDE_ID
             WHERE pr.DECOY = 0 AND (?3 IS NULL OR pr.CHARGE = ?3) AND (?1 = '' OR lower(pe.MODIFIED_SEQUENCE) LIKE ?2 OR lower(pe.UNMODIFIED_SEQUENCE) LIKE ?2
               OR pe.ID IN (SELECT m.PEPTIDE_ID FROM PEPTIDE_PROTEIN_MAPPING m JOIN PROTEIN p ON p.ID = m.PROTEIN_ID WHERE lower(p.PROTEIN_ACCESSION) LIKE ?2))
             ORDER BY U, Z LIMIT ?4 OFFSET ?5)
             SELECT page.ID, SEQ, Z, MZ, RT, IM, group_concat(p.PROTEIN_ACCESSION, ';') FROM page
             LEFT JOIN PEPTIDE_PROTEIN_MAPPING m ON m.PEPTIDE_ID = page.PEP LEFT JOIN PROTEIN p ON p.ID = m.PROTEIN_ID
             GROUP BY page.ID ORDER BY U, Z", col(&db, "PRECURSOR", "pr", "LIBRARY_DRIFT_TIME"))).map_err(|e| e.to_string())?;
        let found = st.query_map(params![q, format!("%{q}%"), charge, (limit + 1) as i64, offset as i64], |r| Ok(json!({
            "precursorId": r.get::<_, i64>(0)?.to_string(), "sequence": r.get::<_, String>(1)?, "charge": r.get::<_, Option<i64>>(2)?,
            "precursorMz": r.get::<_, f64>(3)?, "libraryRt": r.get::<_, Option<f64>>(4)?, "libraryIm": r.get::<_, Option<f64>>(5)?,
            "proteins": r.get::<_, Option<String>>(6)?,
        }))).map_err(|e| e.to_string())?;
        found.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?
    };
    let more = rows.len() > limit;
    Ok(json!({"rows": &rows[..rows.len().min(limit)], "more": more}))
}

/// One precursor with its library fragments, most intense first.
pub fn precursor(path: &str, id: &str) -> Result<Value, String> {
    if path.to_lowercase().ends_with(".parquet") {
        return parquet_rows(path, Some(id), "", None, 0, 1)?.pop().ok_or_else(|| format!("Precursor {id} is not in the library"));
    }
    let db = open(path)?;
    let id: i64 = id.parse().map_err(|_| "Invalid precursor ID")?;
    let mut row = db.query_row(
        &format!("SELECT pe.MODIFIED_SEQUENCE, pr.CHARGE, pr.PRECURSOR_MZ, pr.LIBRARY_RT, {} FROM PRECURSOR pr
         JOIN PRECURSOR_PEPTIDE_MAPPING pm ON pm.PRECURSOR_ID = pr.ID JOIN PEPTIDE pe ON pe.ID = pm.PEPTIDE_ID WHERE pr.ID = ?1",
         col(&db, "PRECURSOR", "pr", "LIBRARY_DRIFT_TIME")),
        [id], |r| Ok(json!({"precursorId": id.to_string(), "sequence": r.get::<_, String>(0)?, "charge": r.get::<_, Option<i64>>(1)?,
            "precursorMz": r.get::<_, f64>(2)?, "libraryRt": r.get::<_, Option<f64>>(3)?, "libraryIm": r.get::<_, Option<f64>>(4)?})),
    ).map_err(|_| format!("Precursor {id} is not in the library"))?;
    let t = |name| col(&db, "TRANSITION", "t", name);
    let mut st = db.prepare(&format!(
        "SELECT {}, {}, {}, t.PRODUCT_MZ, t.LIBRARY_INTENSITY, {} FROM TRANSITION t
         JOIN TRANSITION_PRECURSOR_MAPPING m ON m.TRANSITION_ID = t.ID WHERE m.PRECURSOR_ID = ?1 ORDER BY t.LIBRARY_INTENSITY DESC",
        t("TYPE"), t("ORDINAL"), t("CHARGE"), t("ANNOTATION"))).map_err(|e| e.to_string())?;
    let frags = st.query_map([id], |r| {
        // The annotation's first part names neutral losses too (b4-18); else type, ordinal and charge.
        let annotation = r.get::<_, Option<String>>(5)?.and_then(|a| a.split('/').next().map(str::to_string)).filter(|a| !a.is_empty());
        let name = match (annotation, r.get::<_, Option<String>>(0)?, r.get::<_, Option<i64>>(1)?) {
            (Some(a), _, _) => a,
            (None, Some(k), Some(o)) if !k.is_empty() => label(&k, o, r.get::<_, Option<i64>>(2)?.unwrap_or(1)),
            _ => "fragment".into() };
        Ok(json!({"label": name, "mz": r.get::<_, f64>(3)?, "intensity": r.get::<_, Option<f64>>(4)?}))
    }).map_err(|e| e.to_string())?.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?;
    row["fragments"] = json!(frags);
    unique(&mut row);
    Ok(row)
}

fn open(path: &str) -> Result<Connection, String> {
    Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(|e| format!("Cannot open the library: {e}"))
}

fn num(f: &Field) -> Option<f64> {
    match f { Field::Double(v) => Some(*v), Field::Float(v) => Some(*v as f64), Field::Int(v) => Some(*v as f64), Field::Long(v) => Some(*v as f64),
        Field::Short(v) => Some(*v as f64), Field::Byte(v) => Some(*v as f64), Field::UInt(v) => Some(*v as f64), Field::ULong(v) => Some(*v as f64),
        Field::Str(s) => s.parse().ok(), Field::Bool(b) => Some(*b as i64 as f64), _ => None }
}
fn text(f: &Field) -> Option<String> {
    match f { Field::Str(s) => Some(s.clone()), Field::Null => None, Field::ListInternal(l) => Some(l.elements().iter().filter_map(text).collect::<Vec<_>>().join(";")),
        other => num(other).map(|v| if v.fract() == 0.0 { format!("{}", v as i64) } else { v.to_string() }) }
}

/// One pass over the flat table. Rows of a precursor are next to each other.
/// With `only`, return that precursor with fragments; else search page rows without fragments.
fn parquet_rows(path: &str, only: Option<&str>, q: &str, charge: Option<i64>, offset: usize, limit: usize) -> Result<Vec<Value>, String> {
    let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let reader = SerializedFileReader::new(file).map_err(|e| format!("Cannot read the library: {e}"))?;
    let schema = reader.metadata().file_metadata().schema();
    let wanted = ["precursor_id", "decoy", "precursor_mz", "precursor_charge", "library_rt", "precursor_im", "sequence", "proteins",
        "product_mz", "library_intensity", "fragment_type", "fragment_ordinal", "fragment_charge"];
    let fields: Vec<_> = schema.get_fields().iter().filter(|f| wanted.contains(&f.name()) && (only.is_some() || !f.name().starts_with("fragment_") && f.name() != "product_mz" && f.name() != "library_intensity")).cloned().collect();
    let projection = parquet::schema::types::Type::group_type_builder(schema.name()).with_fields(fields).build().map_err(|e| e.to_string())?;
    let (mut out, mut skipped, mut last) = (Vec::<Value>::new(), 0usize, String::new());
    for row in reader.get_row_iter(Some(projection)).map_err(|e| e.to_string())? {
        let row = row.map_err(|e| e.to_string())?;
        let col = |n: &str| row.get_column_iter().find(|(k, _)| k.as_str() == n).map(|(_, v)| v);
        let id = col("precursor_id").and_then(text).unwrap_or_default();
        if let Some(want) = only {
            if id != want { if !out.is_empty() { break; } continue; }
            if out.is_empty() { out.push(head(&id, &col)); out[0]["fragments"] = json!([]); }
            let kind = col("fragment_type").and_then(text).unwrap_or_default();
            let name = label(&kind, col("fragment_ordinal").and_then(num).unwrap_or(0.0) as i64, col("fragment_charge").and_then(num).unwrap_or(1.0) as i64);
            out[0]["fragments"].as_array_mut().unwrap().push(json!({"label": name, "mz": col("product_mz").and_then(num), "intensity": col("library_intensity").and_then(num)}));
            continue;
        }
        if id == last { continue; }
        last = id.clone();
        if col("decoy").and_then(num).unwrap_or(0.0) != 0.0 { continue; }
        if charge.is_some() && col("precursor_charge").and_then(num).map(|c| c as i64) != charge { continue; }
        if !q.is_empty() && !col("sequence").and_then(text).unwrap_or_default().to_lowercase().contains(q)
            && !col("proteins").and_then(text).unwrap_or_default().to_lowercase().contains(q) { continue; }
        if skipped < offset { skipped += 1; continue; }
        out.push(head(&id, &col));
        if out.len() >= limit { break; }
    }
    if let Some(v) = out.first_mut().filter(|_| only.is_some()) {
        let frags = v["fragments"].as_array_mut().unwrap();
        frags.sort_by(|a, b| b["intensity"].as_f64().unwrap_or(0.0).total_cmp(&a["intensity"].as_f64().unwrap_or(0.0)));
        unique(v);
    }
    Ok(out)
}
fn head<'a>(id: &str, col: &dyn Fn(&str) -> Option<&'a Field>) -> Value {
    json!({"precursorId": id, "sequence": col("sequence").and_then(text), "charge": col("precursor_charge").and_then(num).map(|c| c as i64),
        "precursorMz": col("precursor_mz").and_then(num), "libraryRt": col("library_rt").and_then(num), "libraryIm": col("precursor_im").and_then(num),
        "proteins": col("proteins").and_then(text)})
}

/// Two fragments with one name (for example a neutral loss without annotation) get their m/z added.
fn unique(row: &mut Value) {
    let Some(frags) = row["fragments"].as_array_mut() else { return };
    let names: Vec<String> = frags.iter().map(|f| f["label"].as_str().unwrap_or("").to_string()).collect();
    for (i, f) in frags.iter_mut().enumerate() {
        if names.iter().filter(|n| **n == names[i]).count() > 1 {
            f["label"] = json!(format!("{} {:.2}", names[i], f["mz"].as_f64().unwrap_or(0.0)));
        }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn pqp_without_optional_columns() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("lib.pqp");
        rusqlite::Connection::open(&path).unwrap().execute_batch(
            "CREATE TABLE PRECURSOR (ID INT, CHARGE INT, PRECURSOR_MZ REAL, LIBRARY_RT REAL, DECOY INT);
             CREATE TABLE PEPTIDE (ID INT, MODIFIED_SEQUENCE TEXT, UNMODIFIED_SEQUENCE TEXT);
             CREATE TABLE PRECURSOR_PEPTIDE_MAPPING (PRECURSOR_ID INT, PEPTIDE_ID INT);
             CREATE TABLE PROTEIN (ID INT, PROTEIN_ACCESSION TEXT);
             CREATE TABLE PEPTIDE_PROTEIN_MAPPING (PEPTIDE_ID INT, PROTEIN_ID INT);
             CREATE TABLE TRANSITION (ID INT, PRODUCT_MZ REAL, CHARGE INT, LIBRARY_INTENSITY REAL);
             CREATE TABLE TRANSITION_PRECURSOR_MAPPING (TRANSITION_ID INT, PRECURSOR_ID INT);
             INSERT INTO PRECURSOR VALUES (1, 2, 500.5, 30.0, 0); INSERT INTO PEPTIDE VALUES (1, 'PEPTIDEK', 'PEPTIDEK');
             INSERT INTO PRECURSOR_PEPTIDE_MAPPING VALUES (1, 1); INSERT INTO TRANSITION VALUES (1, 600.3, 1, 100.0);
             INSERT INTO TRANSITION_PRECURSOR_MAPPING VALUES (1, 1);").unwrap();
        let path = path.to_str().unwrap();
        assert_eq!(super::search(path, "pep", None, 0, 10).unwrap()["rows"][0]["precursorId"], "1");
        let p = super::precursor(path, "1").unwrap();
        assert_eq!(p["fragments"][0]["label"], "fragment");
        assert_eq!(p["fragments"][0]["mz"], 600.3);
    }
}
