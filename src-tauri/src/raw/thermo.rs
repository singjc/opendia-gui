//! Thermo `.raw` reader (thermorawfilereader, Thermo RawFileReader on a .NET 8 runtime).
use super::{Peaks, ScanMeta};
use thermorawfilereader::RawFileReader;

pub struct Thermo { reader: RawFileReader, scans: Vec<ScanMeta> }

/// Use a user-level .NET install when DOTNET_ROOT is not set.
fn find_dotnet() {
    if std::env::var_os("DOTNET_ROOT").is_some() { return; }
    let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(std::path::PathBuf::from) else { return };
    if let Some(root) = [home.join(".dotnet"), home.join(".dotnet/runtime8")].into_iter().find(|p| p.join("host/fxr").is_dir()) {
        std::env::set_var("DOTNET_ROOT", root);
    }
}

impl Thermo {
    pub fn open(path: &str) -> Result<Self, String> {
        find_dotnet();
        let mut reader = RawFileReader::open(path)
            .map_err(|e| format!("Cannot open the Thermo file. Reading .raw files needs the .NET 8 runtime ({e})."))?;
        let scans = super::cached(path, || {
            reader.set_signal_loading(false);
            let scans = reader.iter().enumerate().map(|(i, s)| ScanMeta {
                rt: s.time() * 60.0, ms: s.ms_level(), im: None, id: s.native_id(), src: i as u64, end: 0,
                iso: if s.ms_level() > 1 { s.precursor().map(|p| { let w = p.isolation_window(); [w.lower(), w.upper()] }) } else { None },
            }).collect();
            reader.set_signal_loading(true);
            Ok(scans)
        })?;
        Ok(Self { reader, scans })
    }
}

impl super::RawRun for Thermo {
    fn scans(&self) -> &[ScanMeta] { &self.scans }
    fn format(&self) -> &'static str { "Thermo .raw" }
    fn read(&mut self, i: usize) -> Result<Peaks, String> {
        let s = self.scans.get(i).ok_or("Scan index outside file")?;
        let d = self.reader.get_spectrum_data(s.src as usize, true).ok_or("Cannot read this spectrum")?;
        Ok(Peaks { mz: d.mz().into_owned(), int: d.intensity().into_owned(), im: None })
    }
}
