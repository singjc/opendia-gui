//! mzML reader. One pass records where each spectrum starts and ends plus its header
//! (RT, MS level, isolation window). Later reads decode only the requested spectrum.
use super::{Peaks, ScanMeta};
use base64::Engine;
use memchr::memmem;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};

pub struct MzML { file: File, scans: Vec<ScanMeta> }

impl MzML {
    pub fn open(path: &str) -> Result<Self, String> {
        let scans = super::cached(path, || index(path))?;
        Ok(Self { file: File::open(path).map_err(|e| e.to_string())?, scans })
    }
}

impl super::RawRun for MzML {
    fn scans(&self) -> &[ScanMeta] { &self.scans }
    fn format(&self) -> &'static str { "mzML" }
    fn has_im(&self) -> bool { self.scans.iter().any(|s| s.im.is_some_and(|[a, b]| b > a)) }
    fn read(&mut self, i: usize) -> Result<Peaks, String> {
        let s = self.scans.get(i).ok_or("Scan index outside file")?;
        let len = (s.end - s.src) as usize;
        if len > 256 << 20 { return Err("Spectrum is larger than 256 MB".into()); }
        let mut buf = vec![0u8; len];
        self.file.seek(SeekFrom::Start(s.src)).map_err(|e| e.to_string())?;
        self.file.read_exact(&mut buf).map_err(|e| e.to_string())?;
        decode(&buf).map_err(|e| format!("{e} (spectrum {i})"))
    }
}

/// Streaming byte buffer over the file. Positions are relative to `pos`; `base + pos` is the file offset.
struct Stream { file: File, buf: Vec<u8>, pos: usize, base: u64, eof: bool }
impl Stream {
    fn view(&self) -> &[u8] { &self.buf[self.pos..] }
    fn fill(&mut self) -> Result<(), String> {
        // Drop consumed bytes only when refilling, so each byte moves at most once.
        self.buf.drain(..self.pos);
        self.base += self.pos as u64;
        self.pos = 0;
        let mut chunk = vec![0u8; 8 << 20];
        let n = self.file.read(&mut chunk).map_err(|e| e.to_string())?;
        if n == 0 { self.eof = true; } else { self.buf.extend_from_slice(&chunk[..n]); }
        Ok(())
    }
    fn find(&mut self, pat: &[u8], from: usize) -> Result<Option<usize>, String> {
        let mut at = from;
        loop {
            let hay = self.view();
            if at <= hay.len() {
                if let Some(p) = memmem::find(&hay[at..], pat) { return Ok(Some(at + p)); }
            }
            if self.eof { return Ok(None); }
            at = hay.len().saturating_sub(pat.len()).max(from);
            self.fill()?;
        }
    }
}

fn index(path: &str) -> Result<Vec<ScanMeta>, String> {
    let mut s = Stream { file: File::open(path).map_err(|e| e.to_string())?, buf: Vec::new(), pos: 0, base: 0, eof: false };
    let mut out = Vec::new();
    while let Some(start) = s.find(b"<spectrum ", 0)? {
        s.pos += start;
        let end = s.find(b"</spectrum>", 0)?.ok_or("mzML ends inside a spectrum")? + 11;
        let at = s.base + s.pos as u64;
        let head_end = memmem::find(&s.view()[..end], b"<binaryDataArrayList").unwrap_or(end);
        out.push(header(&String::from_utf8_lossy(&s.view()[..head_end]), at, at + end as u64));
        s.pos += end;
    }
    if out.is_empty() { return Err("No spectra found in this mzML file".into()); }
    Ok(out)
}

fn attr<'a>(tag: &'a str, name: &str) -> Option<&'a str> {
    let key = format!(" {name}=\"");
    let i = tag.find(&key)? + key.len();
    Some(&tag[i..i + tag[i..].find('"')?])
}
/// The full `<cvParam .../>` tag with this accession, if any.
fn cv<'a>(h: &'a str, acc: &str) -> Option<&'a str> {
    let i = h.find(&format!("accession=\"{acc}\""))?;
    Some(&h[h[..i].rfind('<')?..i + h[i..].find('>')?])
}
fn cvf(h: &str, acc: &str) -> Option<f64> { attr(cv(h, acc)?, "value")?.trim().parse().ok() }
/// Value of a `<userParam name="..." value="..."/>`.
fn userf(h: &str, name: &str) -> Option<f64> {
    let i = h.find(&format!("name=\"{name}\""))?;
    attr(&h[h[..i].rfind('<')?..i + h[i..].find('>')?], "value")?.trim().parse().ok()
}

fn header(h: &str, src: u64, end: u64) -> ScanMeta {
    let tag = &h[..h.find('>').unwrap_or(h.len())];
    let id = attr(tag, "id").unwrap_or("").replace("&quot;", "\"").replace("&amp;", "&");
    let ms = cvf(h, "MS:1000511").map(|v| v as u8).unwrap_or(if h.contains("MS:1000579") { 1 } else { 2 });
    let rt = cv(h, "MS:1000016").map(|t| {
        let v: f64 = attr(t, "value").and_then(|v| v.trim().parse().ok()).unwrap_or(f64::NAN);
        if t.contains("UO:0000031") || t.contains("unitName=\"minute\"") { v * 60.0 } else { v }
    }).unwrap_or(f64::NAN);
    let target = cvf(h, "MS:1000827").or_else(|| cvf(h, "MS:1000744"));
    let iso = match (target, cvf(h, "MS:1000828"), cvf(h, "MS:1000829")) {
        (Some(t), Some(lo), Some(hi)) if lo > 0.0 && hi > 0.0 => Some([t - lo, t + hi]),
        _ => None,
    };
    // diaPASEF mzML (e.g. from timsconvert): each window scan names its 1/K0 range in userParams.
    let im = match (userf(h, "ion mobility lower limit"), userf(h, "ion mobility upper limit")) {
        (Some(lo), Some(hi)) => Some([lo.min(hi), lo.max(hi)]),
        _ => cvf(h, "MS:1002815").or_else(|| cvf(h, "MS:1002476")).map(|v| [v, v]),
    };
    ScanMeta { rt, ms, iso, im, id, src, end }
}

fn decode(b: &[u8]) -> Result<Peaks, String> {
    let (mut mz, mut int, mut im) = (None, None, None);
    let mut pos = 0;
    while let Some(p) = memmem::find(&b[pos..], b"<binaryDataArray ") {
        let s = pos + p;
        let e = s + memmem::find(&b[s..], b"</binaryDataArray>").ok_or("Truncated binary array")?;
        let block = &b[s..e];
        pos = e;
        let open = memmem::find(block, b"<binary>").map(|i| i + 8);
        let (Some(bs), Some(be)) = (open, memmem::find(block, b"</binary>")) else { continue };
        let h = String::from_utf8_lossy(&block[..bs]);
        let slot = if h.contains("MS:1000514") { &mut mz } else if h.contains("MS:1000515") { &mut int }
            else if ["MS:1002816", "MS:1003006", "MS:1003008", "value=\"Ion Mobility\""].iter().any(|k| h.contains(k)) { &mut im } else { continue };
        *slot = Some(array(&h, &block[bs..be])?);
    }
    let mz = mz.ok_or("Spectrum has no m/z array")?;
    let int: Vec<f64> = int.ok_or("Spectrum has no intensity array")?;
    if mz.len() != int.len() { return Err("m/z and intensity arrays differ in length".into()); }
    let im = im.filter(|v: &Vec<f64>| v.len() == mz.len()).map(|v| v.into_iter().map(|x| x as f32).collect());
    Ok(Peaks { mz, int: int.into_iter().map(|x| x as f32).collect(), im })
}

fn array(h: &str, data: &[u8]) -> Result<Vec<f64>, String> {
    let text: Vec<u8> = data.iter().copied().filter(|c| !c.is_ascii_whitespace()).collect();
    let mut raw = base64::engine::general_purpose::STANDARD.decode(&text).map_err(|_| "Invalid base64 in mzML")?;
    if raw.is_empty() { return Ok(Vec::new()); }
    let has = |a: &str| h.contains(a);
    if has("MS:1000574") || has("MS:1002746") || has("MS:1002747") || has("MS:1002748") {
        let mut out = Vec::new();
        flate2::read::ZlibDecoder::new(&raw[..]).read_to_end(&mut out).map_err(|_| "Invalid zlib data in mzML")?;
        raw = out;
    }
    // `numpress::decode` kinds: 2 linear, 3 short logged float (SLOF), 4 positive integer (PIC).
    let numpress = if has("MS:1002312") || has("MS:1002746") { 2 } else if has("MS:1002314") || has("MS:1002748") { 3 }
        else if has("MS:1002313") || has("MS:1002747") { 4 } else { 0 };
    if numpress > 0 { return crate::numpress::decode(&raw, numpress); }
    let chunks = |n: usize| raw.chunks_exact(n);
    Ok(if has("MS:1000523") { chunks(8).map(|c| f64::from_le_bytes(c.try_into().unwrap())).collect() }
        else if has("MS:1000521") { chunks(4).map(|c| f32::from_le_bytes(c.try_into().unwrap()) as f64).collect() }
        else if has("MS:1000522") { chunks(8).map(|c| i64::from_le_bytes(c.try_into().unwrap()) as f64).collect() }
        else if has("MS:1000519") { chunks(4).map(|c| i32::from_le_bytes(c.try_into().unwrap()) as f64).collect() }
        else { return Err("Unknown binary data type in mzML".into()) })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn numpress_slof_and_ion_mobility_header() {
        // SLOF: big-endian scale, then little-endian u16 codes; value = exp(code / scale) - 1.
        let mut raw = 1000f64.to_be_bytes().to_vec();
        for code in [0u16, 693] { raw.extend(code.to_le_bytes()); }
        let text = base64::engine::general_purpose::STANDARD.encode(&raw);
        let v = array(r#"<cvParam accession="MS:1000523"/><cvParam accession="MS:1002314"/>"#, text.as_bytes()).unwrap();
        assert_eq!(v.len(), 2);
        assert!(v[0].abs() < 1e-12 && (v[1] - 1.0).abs() < 1e-3);
        let h = r#"<spectrum id="frame=2_scan=1052" index="1"><cvParam accession="MS:1000511" value="2"/><userParam name="ion mobility lower limit" type="xsd:double" value="0.84"/><userParam name="ion mobility upper limit" type="xsd:double" value="0.64"/>"#;
        assert_eq!(header(h, 0, 1).im, Some([0.64, 0.84]));
    }
}
