//! Read-only raw data access for the Raw data tab. One small reader per format behind `RawRun`.
//! Operations: run overview, one spectrum, acquisition scheme, peptide traces (`extract`),
//! the spectra and mobilogram at one time (`scan_at`), typed peptides and library lookups.
mod library;
mod mzml;
pub mod peptide;
#[cfg(feature = "thermo")]
mod thermo;
mod tims;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::path::PathBuf;

/// One spectrum (mzML) or one DIA window of a frame (.d). `rt` is in seconds.
/// `src`/`end`: byte range (mzML) or frame and window number (.d).
#[derive(Clone, Serialize, Deserialize)]
pub struct ScanMeta { pub rt: f64, pub ms: u8, pub iso: Option<[f64; 2]>, pub im: Option<[f64; 2]>, pub id: String, pub src: u64, pub end: u64 }

pub struct Peaks { pub mz: Vec<f64>, pub int: Vec<f32>, pub im: Option<Vec<f32>> }

pub trait RawRun {
    fn scans(&self) -> &[ScanMeta];
    fn read(&mut self, i: usize) -> Result<Peaks, String>;
    fn format(&self) -> &'static str;
    fn has_im(&self) -> bool { false }
}

pub fn open(path: &str) -> Result<Box<dyn RawRun>, String> {
    let low = path.to_lowercase();
    if low.ends_with(".d") { return Ok(Box::new(tims::Tims::open(path)?)); }
    if low.ends_with(".mzml") { return Ok(Box::new(mzml::MzML::open(path)?)); }
    #[cfg(feature = "thermo")]
    if low.ends_with(".raw") { return Ok(Box::new(thermo::Thermo::open(path)?)); }
    if low.ends_with(".raw") { return Err("This build cannot read Thermo .raw files. Convert the run to mzML.".into()); }
    if low.ends_with(".wiff") { return Err("SCIEX .wiff files cannot be read here yet. Convert the run to mzML.".into()); }
    Err("Unsupported raw file type".into())
}

/// The scan list is built once per file version and kept in `~/.opendia/raw-cache`.
pub(crate) fn cached(path: &str, build: impl FnOnce() -> Result<Vec<ScanMeta>, String>) -> Result<Vec<ScanMeta>, String> {
    use std::hash::{Hash, Hasher};
    let md = std::fs::metadata(path).map_err(|e| e.to_string())?;
    let mut h = std::collections::hash_map::DefaultHasher::new();
    (2u8, path, md.len(), md.modified().ok()).hash(&mut h);
    let dir = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir).join(".opendia/raw-cache");
    let file = dir.join(format!("{:016x}.json", h.finish()));
    if let Some(v) = std::fs::read(&file).ok().and_then(|b| serde_json::from_slice(&b).ok()) { return Ok(v); }
    let scans = build()?;
    if std::fs::create_dir_all(&dir).is_ok() {
        let tmp = file.with_extension(format!("tmp{}", std::process::id()));
        if std::fs::write(&tmp, serde_json::to_vec(&scans).unwrap_or_default()).is_ok() { let _ = std::fs::rename(&tmp, &file); }
    }
    Ok(scans)
}

fn finite(v: f64) -> f64 { if v.is_finite() { v } else { 0.0 } }

/// The most intense peaks, returned in m/z order. Equal m/z values (same TOF bin in a .d frame) are summed first.
fn top_peaks(p: &Peaks, limit: usize, im: Option<[f64; 2]>, merge: bool) -> (usize, Vec<[f64; 2]>) {
    let mut v: Vec<[f64; 2]> = (0..p.mz.len()).filter(|&i| p.int[i] > 0.0 && p.mz[i].is_finite() && inside(p, i, im))
        .map(|i| [p.mz[i], p.int[i] as f64]).collect();
    if merge {
        v.sort_by(|a, b| a[0].total_cmp(&b[0]));
        v.dedup_by(|b, a| if a[0] == b[0] { a[1] += b[1]; true } else { false });
    }
    let total = v.len();
    if v.len() > limit { v.select_nth_unstable_by(limit, |a, b| b[1].total_cmp(&a[1])); v.truncate(limit); }
    v.sort_by(|a, b| a[0].total_cmp(&b[0]));
    (total, v)
}
fn inside(p: &Peaks, i: usize, im: Option<[f64; 2]>) -> bool {
    match (im, &p.im) { (Some([a, b]), Some(v)) => (v[i] as f64) >= a && (v[i] as f64) <= b, _ => true }
}

fn overview(run: &mut dyn RawRun) -> Result<Value, String> {
    let scans = run.scans().to_vec();
    let (mut ms1, mut ms2) = (Vec::new(), Vec::new());
    let (mut iso_events, mut other, mut groups, mut after_ms1, mut group_ms2) = (Vec::new(), 0usize, 0usize, false, false);
    let (mut prev_rt, mut cycle_sum, mut cycles) = (f64::NAN, 0.0, 0usize);
    let (mut windows, mut exact) = (BTreeSet::new(), true);
    let (mut first, mut last) = (f64::INFINITY, f64::NEG_INFINITY);
    for (i, s) in scans.iter().enumerate() {
        match s.ms {
            1 => {
                if group_ms2 {
                    groups += 1;
                    let d = s.rt - prev_rt;
                    if d.is_finite() && d > 0.0 { cycle_sum += d; cycles += 1; }
                }
                prev_rt = s.rt; after_ms1 = true; group_ms2 = false; ms1.push(i);
            }
            2 => {
                ms2.push(i);
                if after_ms1 { group_ms2 = true; }
                if let (Some([lo, hi]), true) = (s.iso, s.rt.is_finite()) {
                    iso_events.push(i);
                    let key = (lo.to_bits(), hi.to_bits());
                    if windows.len() < 8192 || windows.contains(&key) { windows.insert(key); } else { exact = false; }
                }
            }
            _ => other += 1,
        }
        if s.rt.is_finite() { first = first.min(s.rt); last = last.max(s.rt); }
    }
    if group_ms2 { groups += 1; }
    let mut sample = |ids: &[usize]| -> Result<(usize, Vec<[f64; 4]>), String> {
        let n = ids.len().min(320);
        let mut pts = Vec::new();
        for j in 0..n {
            let id = ids[j * (ids.len() - 1) / (n - 1).max(1)];
            for [mz, int] in top_peaks(&run.read(id)?, 16, None, false).1 { pts.push([finite(scans[id].rt), mz, int, id as f64]); }
        }
        Ok((n, pts))
    };
    let (n1, map1) = sample(&ms1)?;
    let (n2, map2) = sample(&ms2)?;
    // Representative measured isolation events: 80 blocks of 30 neighbouring windows.
    let keep = iso_events.len().min(80 * 30);
    let events: Vec<[f64; 4]> = (0..keep).map(|j| {
        let pos = if iso_events.len() <= keep { j } else { ((j / 30) * ((iso_events.len() - 30) / 79) + j % 30).min(iso_events.len() - 1) };
        let s = &scans[iso_events[pos]];
        let [lo, hi] = s.iso.unwrap();
        [s.rt, lo, hi, iso_events[pos] as f64]
    }).collect();
    Ok(json!({"format": run.format(), "hasIm": run.has_im(), "totalSpectra": scans.len(), "ms1Spectra": ms1.len(), "ms2Spectra": ms2.len(), "otherSpectra": other,
        "rtStart": if first.is_finite() { first } else { 0.0 }, "rtEnd": if last.is_finite() { last } else { 0.0 },
        "sampledMs1": n1, "ms1Ms2Groups": groups, "averageMs1CycleTime": if cycles > 0 { Some(cycle_sum / cycles as f64) } else { None },
        "ms1CycleIntervals": cycles, "distinctIsolationWindows": windows.len(), "distinctWindowsExact": exact, "mapPoints": map1,
        "sampledMs2": n2, "ms2MapPoints": map2, "isolationEventCount": iso_events.len(), "sampledIsolationEvents": keep, "isolationEvents": events}))
}

fn spectrum(run: &mut dyn RawRun, i: usize) -> Result<Value, String> {
    let s = run.scans().get(i).ok_or("Scan index outside file")?.clone();
    let p = run.read(i)?;
    let (total, peaks) = top_peaks(&p, 1500, None, p.im.is_some());
    Ok(json!({"scanIndex": i, "nativeId": s.id, "msLevel": s.ms, "rt": finite(s.rt), "totalPeaks": total, "displayPeaks": peaks.len(),
        "precursorMz": s.iso.map(|[a, b]| (a + b) / 2.0), "peaks": peaks}))
}

/// Every isolation event in the MS1-anchored group that holds `i`, plus up to two groups each way.
fn scheme(run: &dyn RawRun, i: usize, before: usize, after: usize) -> Result<Value, String> {
    let scans = run.scans();
    if i >= scans.len() { return Err("Scan index outside file".into()); }
    if before > 2 || after > 2 { return Err("Neighbourhood must be at most two groups each way".into()); }
    let starts: Vec<usize> = (0..scans.len()).filter(|&k| scans[k].ms == 1).collect();
    if starts.is_empty() { return Err("No MS1 scans; cannot define MS1-anchored acquisition groups".into()); }
    let up = starts.partition_point(|&s| s <= i);
    if up == 0 { return Err("Selected scan precedes first MS1 group".into()); }
    let g = up - 1;
    let (b, e) = (g.saturating_sub(before), (g + after).min(starts.len() - 1));
    let (mut events, mut valid) = (Vec::new(), 0usize);
    for gi in b..=e {
        let stop = starts.get(gi + 1).copied().unwrap_or(scans.len());
        for id in starts[gi]..stop {
            let s = &scans[id];
            let (2, Some([lo, hi])) = (s.ms, s.iso) else { continue };
            if !s.rt.is_finite() { continue; }
            valid += 1;
            if events.len() < 4096 { events.push(json!({"scanIndex": id, "rt": s.rt, "low": lo, "high": hi, "im": s.im, "groupIndex": gi})); }
        }
    }
    Ok(json!({"groupIndex": g, "groupCount": starts.len(), "groupStartScan": starts[g], "previousGroupStart": g.checked_sub(1).map(|k| starts[k]),
        "nextGroupStart": starts.get(g + 1), "neighbourhoodStart": b, "neighbourhoodEnd": e, "totalIsolationEvents": valid,
        "truncated": valid > 4096, "events": events}))
}

#[derive(Deserialize, Clone)]
pub struct Ion { pub label: String, pub mz: f64 }

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Target { path: String, precursor_mz: f64, charge: u8, fragments: Vec<Ion>, rt: Option<[f64; 2]>, im: Option<[f64; 2]>, ppm: f64, at: Option<f64> }

fn isotopes(mz: f64, charge: u8) -> Vec<Ion> {
    (0..3).map(|k| Ion { label: if k == 0 { "MS1 M".into() } else { format!("MS1 M+{k}") }, mz: mz + k as f64 * peptide::ISOTOPE / charge.max(1) as f64 }).collect()
}

/// Sum of intensities within `ppm` of each target. Targets are sorted by m/z; `order` maps back.
fn sums(p: &Peaks, ions: &[Ion], ppm: f64, im: Option<[f64; 2]>) -> Vec<f64> {
    let mut order: Vec<usize> = (0..ions.len()).collect();
    order.sort_by(|&a, &b| ions[a].mz.total_cmp(&ions[b].mz));
    let tol = |m: f64| m * ppm * 1e-6;
    let (lo, hi): (Vec<f64>, Vec<f64>) = order.iter().map(|&k| (ions[k].mz - tol(ions[k].mz), ions[k].mz + tol(ions[k].mz))).unzip();
    let mut out = vec![0.0; ions.len()];
    for i in 0..p.mz.len() {
        let m = p.mz[i];
        if !inside(p, i, im) { continue; }
        let mut j = hi.partition_point(|&h| h < m);
        while j < lo.len() && lo[j] <= m { if m <= hi[j] { out[order[j]] += p.int[i] as f64; } j += 1; }
    }
    out
}

fn eligible(s: &ScanMeta, t: &Target) -> bool {
    let iso = s.iso.map_or(false, |[a, b]| t.precursor_mz >= a && t.precursor_mz <= b);
    let im = match (t.im, s.im) { (Some([a, b]), Some([c, d])) => c <= b && a <= d, _ => true };
    s.ms == 2 && iso && im
}

/// Traces of the precursor isotopes (MS1) and fragments (MS2) for scans inside the RT range.
/// Every eligible scan gives a point, so a measured zero stays a zero.
fn extract(t: Target) -> Result<Value, String> {
    let mut run = open(&t.path)?;
    let [r0, r1] = t.rt.unwrap_or([f64::NEG_INFINITY, f64::INFINITY]);
    let ms1 = isotopes(t.precursor_mz, t.charge);
    let mut traces: Vec<(Vec<f64>, Vec<f64>)> = vec![(Vec::new(), Vec::new()); ms1.len() + t.fragments.len()];
    let (mut read, n) = (0usize, run.scans().len());
    for i in 0..n {
        let s = run.scans()[i].clone();
        if !(s.rt >= r0 && s.rt <= r1) { continue; }
        let (ions, base) = match s.ms { 1 => (&ms1, 0), 2 if eligible(&s, &t) => (&t.fragments, ms1.len()), _ => continue };
        if read >= 400_000 { return Err("Too many scans in this RT range. Choose a smaller RT window.".into()); }
        let v = sums(&run.read(i)?, ions, t.ppm, t.im);
        read += 1;
        for (k, y) in v.into_iter().enumerate() {
            let (xs, ys) = &mut traces[base + k];
            // .d: several windows of one frame can hold the precursor; add them into one point.
            if xs.last() == Some(&s.rt) { *ys.last_mut().unwrap() += y; } else { xs.push(s.rt); ys.push(y); }
        }
    }
    let out: Vec<Value> = ms1.iter().chain(t.fragments.iter()).zip(traces).enumerate().map(|(k, (ion, (x, y)))| json!({
        "label": ion.label, "mz": ion.mz, "kind": if k < ms1.len() { "ms1" } else { "ms2" }, "x": x, "y": y})).collect();
    Ok(json!({"format": run.format(), "hasIm": run.has_im(), "scansRead": read, "traces": out}))
}

/// The MS1 and MS2 spectra nearest to time `at`, matched ions, and (for .d) mobilograms.
fn scan_at(t: Target) -> Result<Value, String> {
    let at = t.at.ok_or("Missing time")?;
    let mut run = open(&t.path)?;
    let near = |run: &dyn RawRun, ok: &dyn Fn(&ScanMeta) -> bool| run.scans().iter().enumerate().filter(|(_, s)| ok(s))
        .min_by(|a, b| (a.1.rt - at).abs().total_cmp(&(b.1.rt - at).abs())).map(|(i, _)| i);
    let i2 = near(&*run, &|s| eligible(s, &t));
    let i1 = near(&*run, &|s| s.ms == 1);
    let ms1 = isotopes(t.precursor_mz, t.charge);
    let mut mobilograms = Vec::new();
    let mut side = |run: &mut dyn RawRun, i: Option<usize>, ions: &[Ion], im: Option<[f64; 2]>| -> Result<Value, String> {
        let Some(i) = i else { return Ok(Value::Null) };
        let s = run.scans()[i].clone();
        let p = run.read(i)?;
        let (total, peaks) = top_peaks(&p, 1500, im, p.im.is_some());
        let tol = |m: f64| m * t.ppm * 1e-6;
        let matches: Vec<Value> = ions.iter().filter_map(|ion| peaks.iter().filter(|q| (q[0] - ion.mz).abs() <= tol(ion.mz))
            .max_by(|a, b| a[1].total_cmp(&b[1])).map(|q| json!({"label": ion.label, "mz": ion.mz, "observedMz": q[0], "intensity": q[1]}))).collect();
        if let Some(ims) = &p.im {
            // Sum per ion mobility value (one value per TIMS scan); every scan with a peak gives a point.
            let mut grid: Vec<f32> = ims.iter().copied().filter(|&v| im.map_or(true, |[a, b]| (v as f64) >= a && (v as f64) <= b)).collect();
            grid.sort_by(|a, b| a.total_cmp(b));
            grid.dedup();
            let mut ys = vec![vec![0.0f64; grid.len()]; ions.len()];
            for (k, ion) in ions.iter().enumerate() {
                for j in 0..p.mz.len() {
                    if (p.mz[j] - ion.mz).abs() > tol(ion.mz) { continue; }
                    if let Ok(g) = grid.binary_search_by(|v| v.total_cmp(&ims[j])) { ys[k][g] += p.int[j] as f64; }
                }
            }
            for (ion, y) in ions.iter().zip(ys) { mobilograms.push(json!({"label": ion.label, "x": grid, "y": y})); }
        }
        Ok(json!({"scanIndex": i, "rt": s.rt, "nativeId": s.id, "msLevel": s.ms, "totalPeaks": total, "peaks": peaks, "matches": matches,
            "isolation": s.iso, "imRange": s.im}))
    };
    let ms2v = side(&mut *run, i2, &t.fragments, t.im)?;
    // MS1 mobilogram: the peptide's 1/K0 window when known, else the MS2 window's range.
    let ms1_im = t.im.or_else(|| i2.and_then(|i| run.scans()[i].im));
    let ms1v = side(&mut *run, i1, &ms1, ms1_im)?;
    Ok(json!({"ms2": ms2v, "ms1": ms1v, "mobilograms": if run.has_im() { json!(mobilograms) } else { Value::Null }}))
}

fn arg<'a>(a: &'a Value, k: &str) -> Result<&'a Value, String> { a.get(k).ok_or(format!("Missing {k}")) }
fn uint(a: &Value, k: &str) -> Result<usize, String> { arg(a, k)?.as_u64().map(|v| v as usize).ok_or(format!("Invalid {k}")) }
fn text<'a>(a: &'a Value, k: &str) -> Result<&'a str, String> { arg(a, k)?.as_str().ok_or(format!("Invalid {k}")) }

pub fn execute(command: &str, a: &Value) -> Result<Value, String> {
    let parse = || serde_json::from_value::<Target>(a.clone()).map_err(|e| format!("Invalid request: {e}"));
    match command {
        "overview" => overview(&mut *open(text(a, "path")?)?),
        "spectrum" => spectrum(&mut *open(text(a, "path")?)?, uint(a, "scanIndex")?),
        "scheme" => scheme(&*open(text(a, "path")?)?, uint(a, "scanIndex")?, uint(a, "before")?, uint(a, "after")?),
        "extract" => extract(parse()?),
        "scan_at" => scan_at(parse()?),
        "peptide" => peptide::describe(text(a, "sequence")?, uint(a, "charge")?.clamp(1, 9) as u8),
        "library_search" => library::search(text(a, "path")?, a.get("query").and_then(Value::as_str).unwrap_or(""),
            a.get("charge").and_then(Value::as_i64), a.get("offset").and_then(Value::as_u64).unwrap_or(0) as usize, a.get("limit").and_then(Value::as_u64).unwrap_or(50) as usize),
        "library_precursor" => library::precursor(text(a, "path")?, text(a, "precursorId")?),
        _ => Err("Unknown raw data operation".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    /// MS1, two MS2 windows, repeated; peaks at 500 and 600 m/z.
    struct Fake(Vec<ScanMeta>);
    impl RawRun for Fake {
        fn scans(&self) -> &[ScanMeta] { &self.0 }
        fn format(&self) -> &'static str { "test" }
        fn read(&mut self, i: usize) -> Result<Peaks, String> {
            Ok(Peaks { mz: vec![500.0, 500.004, 600.0], int: vec![10.0 * i as f32 + 1.0, 1.0, 5.0], im: None })
        }
    }
    fn fake() -> Fake {
        let s = |rt: f64, ms: u8, iso: Option<[f64; 2]>| ScanMeta { rt, ms, iso, im: None, id: String::new(), src: 0, end: 0 };
        Fake((0..4).flat_map(|c| { let t = c as f64 * 3.0; [s(t, 1, None), s(t + 1.0, 2, Some([400.0, 450.0])), s(t + 2.0, 2, Some([450.0, 500.0]))] }).collect())
    }
    #[test]
    fn overview_cycle_and_windows() {
        let v = overview(&mut fake()).unwrap();
        assert_eq!(v["ms1Spectra"], 4);
        assert_eq!(v["ms1CycleIntervals"], 3);
        assert_eq!(v["averageMs1CycleTime"], 3.0);
        assert_eq!(v["distinctIsolationWindows"], 2);
    }
    #[test]
    fn scheme_is_exact_and_bounded() {
        let v = scheme(&fake(), 4, 1, 0).unwrap();
        assert_eq!(v["groupIndex"], 1);
        assert_eq!(v["events"].as_array().unwrap().len(), 4);
        assert!(scheme(&fake(), 4, 3, 0).is_err());
    }
    #[test]
    fn sums_use_ppm_and_keep_zeros() {
        let p = Peaks { mz: vec![500.0, 500.004, 600.0], int: vec![1.0, 2.0, 5.0], im: None };
        let ions = [Ion { label: "a".into(), mz: 600.0 }, Ion { label: "b".into(), mz: 500.0 }, Ion { label: "c".into(), mz: 700.0 }];
        assert_eq!(sums(&p, &ions, 20.0, None), vec![5.0, 3.0, 0.0]);
        assert_eq!(sums(&p, &ions, 1.0, None), vec![5.0, 1.0, 0.0]);
        assert_eq!(top_peaks(&p, 2, None, false).1, vec![[500.004, 2.0], [600.0, 5.0]]);
    }
}
