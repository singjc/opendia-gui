//! Bruker timsTOF `.d` reader (timsrust). One scan entry per MS1 frame and per DIA window
//! of each MS2 frame, so a window's peaks are only those in its own ion mobility range.
use super::{Peaks, ScanMeta};
use timsrust::converters::{ConvertableDomain, Scan2ImConverter, Tof2MzConverter};
use timsrust::readers::{FrameReader, MetadataReader};
use timsrust::{Frame, MSLevel};

pub struct Tims { reader: FrameReader, mz: Tof2MzConverter, cal: Vec<Cal>, im: Scan2ImConverter, scans: Vec<ScanMeta>, last: Option<(usize, Frame)> }

impl Tims {
    pub fn open(path: &str) -> Result<Self, String> {
        let meta = MetadataReader::new(path).map_err(|e| format!("Cannot read the .d metadata: {e}"))?;
        let reader = FrameReader::new(path).map_err(|e| format!("Cannot read the .d frames: {e}"))?;
        let im = meta.im_converter;
        let mut scans = Vec::new();
        for f in 0..reader.len() {
            let frame = reader.get_frame_without_coordinates(f).map_err(|e| e.to_string())?;
            let id = format!("frame={}", frame.index);
            match frame.ms_level {
                MSLevel::MS1 => scans.push(ScanMeta { rt: frame.rt_in_seconds, ms: 1, iso: None,
                    im: Some([meta.lower_im, meta.upper_im]), id, src: f as u64, end: u64::MAX }),
                MSLevel::MS2 => {
                    let q = &frame.quadrupole_settings;
                    for w in 0..q.len() {
                        let (a, b) = (im.convert(q.scan_starts[w] as f64), im.convert(q.scan_ends[w] as f64));
                        let half = q.isolation_width[w] / 2.0;
                        scans.push(ScanMeta { rt: frame.rt_in_seconds, ms: 2,
                            iso: Some([q.isolation_mz[w] - half, q.isolation_mz[w] + half]),
                            im: Some([a.min(b), a.max(b)]), id: format!("{id} window={w}"), src: f as u64, end: w as u64 });
                    }
                }
                MSLevel::Unknown => {}
            }
        }
        let cal = load_cal(path).unwrap_or_default();
        Ok(Self { reader, mz: meta.mz_converter, cal, im, scans, last: None })
    }
}

impl super::RawRun for Tims {
    fn scans(&self) -> &[ScanMeta] { &self.scans }
    fn format(&self) -> &'static str { "Bruker .d" }
    fn has_im(&self) -> bool { true }
    fn read(&mut self, i: usize) -> Result<Peaks, String> {
        let s = self.scans.get(i).ok_or("Scan index outside file")?;
        let (f, w) = (s.src as usize, s.end);
        // Windows of one frame are next to each other; keep the last decoded frame.
        if self.last.as_ref().map(|x| x.0) != Some(f) {
            self.last = Some((f, self.reader.get(f).map_err(|e| format!("Cannot read frame {f}: {e}"))?));
        }
        let frame = &self.last.as_ref().unwrap().1;
        let cal = self.cal.get(f);
        let n = frame.scan_offsets.len().saturating_sub(1);
        let (lo, hi) = if w == u64::MAX { (0, n) } else {
            let q = &frame.quadrupole_settings;
            (q.scan_starts[w as usize].min(n), q.scan_ends[w as usize].min(n))
        };
        let mut p = Peaks { mz: Vec::new(), int: Vec::new(), im: Some(Vec::new()) };
        let ims = p.im.as_mut().unwrap();
        for scan in lo..hi {
            let k = self.im.convert(scan as f64) as f32;
            for j in frame.scan_offsets[scan]..frame.scan_offsets[scan + 1] {
                let t = frame.tof_indices[j] as f64;
                p.mz.push(cal.map_or_else(|| self.mz.convert(t), |c| c.mz(t)));
                p.int.push(frame.intensities[j] as f32);
                ims.push(k);
            }
        }
        Ok(p)
    }
}

/// Bruker MzCalibration model for one frame (same maths as OpenMS MzCalibrationTof2MzConverter).
/// The linear timsrust converter is off by tens of ppm, so use this when the table is usable.
#[derive(Clone, Default)]
struct Cal { timebase: f64, delay: f64, c0: f64, b: f64, c2: f64, c3: f64, c4: f64, corr: Option<(f64, f64, Vec<f64>)> }

impl Cal {
    fn mz(&self, tof: f64) -> f64 {
        let t = tof * self.timebase + self.delay;
        let mut s = (t - self.c0) / self.b;
        if self.c3 != 0.0 {
            for _ in 0..8 {
                let f = self.c0 + s * (self.b + s * (self.c2 + s * self.c3)) - t;
                let df = self.b + s * (2.0 * self.c2 + 3.0 * self.c3 * s);
                if df == 0.0 { break; }
                s -= f / df;
                if (f / df).abs() < 1e-12 { break; }
            }
        } else if self.c2 != 0.0 {
            let disc = self.b * self.b - 4.0 * self.c2 * (self.c0 - t);
            if disc >= 0.0 { s = (self.c0 - t) / (-0.5 * (self.b + disc.sqrt())); }
        }
        let mz = s * s - self.c4;
        match &self.corr {
            Some((lo, hi, k)) if mz >= *lo && mz <= *hi => mz - k.iter().rev().fold(0.0, |v, c| v * mz + c),
            _ => mz,
        }
    }
}

/// Per-frame models in FrameReader order, or None to keep the linear converter.
fn load_cal(path: &str) -> Option<Vec<Cal>> {
    use std::collections::HashMap;
    let db = rusqlite::Connection::open_with_flags(std::path::Path::new(path).join("analysis.tdf"), rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).ok()?;
    let mut q = db.prepare("SELECT Id, ModelType, DigitizerTimebase, DigitizerDelay, T1, T2, dC1, dC2, C0, C1, C2, C3, C4 FROM MzCalibration").ok()?;
    let mut base: HashMap<i64, (i64, [f64; 11])> = HashMap::new();
    let rows = q.query_map([], |r| {
        let mut v = [0f64; 11];
        for (k, x) in v.iter_mut().enumerate() { *x = r.get::<_, Option<f64>>(k + 2)?.unwrap_or(f64::NAN); }
        Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, v))
    }).ok()?;
    for row in rows {
        let (id, model, mut v) = row.ok()?;
        if !(model == 1 || model == 2) || v[..9].iter().any(|x| x.is_nan()) || !(v[7] > 0.0 && v[0] > 0.0) { continue; }
        for x in &mut v[9..] { if x.is_nan() { *x = 0.0; } }
        base.insert(id, (model, v));
    }
    // Model 2 adds a polynomial correction in C5..C14 (low, high, n, coefficients).
    let mut corr: HashMap<i64, (f64, f64, Vec<f64>)> = HashMap::new();
    if let Ok(mut q) = db.prepare("SELECT Id, C5, C6, C7, C8, C9, C10, C11, C12, C13, C14 FROM MzCalibration") {
        if let Ok(rows) = q.query_map([], |r| { let mut v = Vec::new(); for k in 1..11 { v.push(r.get::<_, Option<f64>>(k)?); } Ok((r.get::<_, i64>(0)?, v)) }) {
            for (id, v) in rows.flatten() {
                let (Some(lo), Some(hi), Some(n)) = (v[0], v[1], v[2]) else { continue };
                let n = n as usize;
                if !(lo < hi) || n < 1 || n > 7 { continue; }
                let k: Option<Vec<f64>> = v[3..3 + n].iter().copied().collect();
                if let Some(k) = k { corr.insert(id, (lo, hi, k)); }
            }
        }
    }
    let mut q = db.prepare("SELECT MzCalibration, T1, T2 FROM Frames ORDER BY Id").ok()?;
    let rows = q.query_map([], |r| Ok((r.get::<_, Option<i64>>(0)?, r.get::<_, Option<f64>>(1)?, r.get::<_, Option<f64>>(2)?))).ok()?;
    let mut out = Vec::new();
    for row in rows {
        let (id, ft1, ft2) = row.ok()?;
        let id = id?;
        let (model, v) = base.get(&id)?;
        // v: timebase, delay, t1, t2, dc1, dc2, c0, c1, c2, c3, c4
        let tc = 1.0 + (v[4] * (v[2] - ft1.unwrap_or(v[2])) + v[5] * (v[3] - ft2.unwrap_or(v[3]))) / 1.0e6;
        out.push(Cal { timebase: v[0], delay: v[1], c0: v[6], b: (1.0e12 / (v[7] * tc)).sqrt(), c2: v[8] / tc,
            c3: if *model == 1 { v[9] } else { 0.0 }, c4: if *model == 1 { v[10] } else { 0.0 },
            corr: if *model == 2 { corr.get(&id).cloned() } else { None } });
    }
    if out.is_empty() { None } else { Some(out) }
}
