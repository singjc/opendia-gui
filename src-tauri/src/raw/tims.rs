//! Bruker timsTOF `.d` reader (timsrust). One scan entry per MS1 frame and per DIA window
//! of each MS2 frame, so a window's peaks are only those in its own ion mobility range.
use super::{Peaks, ScanMeta};
use timsrust::converters::{ConvertableDomain, Scan2ImConverter, Tof2MzConverter};
use timsrust::readers::{FrameReader, MetadataReader};
use timsrust::{Frame, MSLevel};

pub struct Tims { reader: FrameReader, mz: Tof2MzConverter, im: Scan2ImConverter, scans: Vec<ScanMeta>, last: Option<(usize, Frame)> }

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
        Ok(Self { reader, mz: meta.mz_converter, im, scans, last: None })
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
                p.mz.push(self.mz.convert(frame.tof_indices[j] as f64));
                p.int.push(frame.intensities[j] as f32);
                ims.push(k);
            }
        }
        Ok(p)
    }
}
