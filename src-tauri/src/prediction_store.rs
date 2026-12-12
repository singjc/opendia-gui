//! The prefilled prediction store of an OpenDIA engine (stored PeptDeep predictions), for the desktop app.
//! Same rules as scripts/engine-install.mjs (the worker's installer): the engine's engine.json names the store
//! (`predictionStore`: release, parts per instrument), each part is one .tar.gz release asset with its segments and
//! their SHA256SUMS, segments are added next to what is there (never replaced), and a part counts as installed while
//! its marker `v1/.opendia-installed-<asset>` and its namespace directories are there.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const REPOSITORY: &str = "singjc/opendia-gui";

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Part {
    id: String,
    instruments: Vec<String>,
    asset: String,
    sha256: String,
    #[serde(default)]
    size: u64,
    #[serde(default)]
    namespaces: Vec<String>,
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Store {
    release: String,
    parts: Vec<Part>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Instrument {
    id: String,
    label: String,
    installed: bool,
    size: u64,
}

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct Install {
    state: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    phase: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    part: Option<String>,
    part_index: usize,
    part_count: usize,
    received: u64,
    total: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    available: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    root: Option<String>,
    instruments: Vec<Instrument>,
    install: Install,
}

static INSTALL: Mutex<Option<Install>> = Mutex::new(None);

const INSTRUMENTS: [(&str, &str); 2] = [("timsTOF", "Bruker timsTOF (.d)"), ("QE", "Thermo Orbitrap (.raw)")];

fn engine_store(engine: &Path) -> Option<Store> {
    let text = std::fs::read_to_string(engine.join("engine.json")).ok()?;
    let value: serde_json::Value = serde_json::from_str(&text).ok()?;
    serde_json::from_value(value.get("predictionStore")?.clone()).ok()
}

/// The store directory OpenDIA uses with this engine (like PredStore::root and the launchers):
/// $OPENDIA_PREDICTION_STORE, else the folder recorded at install (`prediction-store.path`), else the cache folder.
pub fn store_root(engine: Option<&Path>) -> Option<PathBuf> {
    if let Some(value) = std::env::var_os("OPENDIA_PREDICTION_STORE").filter(|v| !v.is_empty()) {
        return (value != "none").then(|| PathBuf::from(value));
    }
    if let Some(recorded) = engine
        .and_then(|e| std::fs::read_to_string(e.join("prediction-store.path")).ok())
        .map(|text| text.trim().to_string())
        .filter(|text| !text.is_empty())
    {
        return Some(PathBuf::from(recorded));
    }
    let env = |key: &str| std::env::var_os(key).filter(|v| !v.is_empty()).map(PathBuf::from);
    if cfg!(windows) {
        return env("LOCALAPPDATA").map(|dir| dir.join("OpenDIA").join("predictions"));
    }
    let home = env("HOME")?;
    if cfg!(target_os = "macos") {
        return Some(home.join("Library/Caches/OpenDIA/predictions"));
    }
    Some(env("XDG_CACHE_HOME").unwrap_or_else(|| home.join(".cache")).join("OpenDIA").join("predictions"))
}

fn marker(part: &Part) -> String {
    format!(".opendia-installed-{}", part.asset.trim_end_matches(".tar.gz").trim_end_matches(".tgz"))
}

fn installed(part: &Part, root: &Path) -> bool {
    root.join("v1").join(marker(part)).is_file() && part.namespaces.iter().all(|ns| root.join("v1").join(ns).is_dir())
}

fn parts_for<'a>(store: &'a Store, instruments: &[String]) -> Vec<&'a Part> {
    store
        .parts
        .iter()
        .filter(|p| p.instruments.iter().any(|i| i == "all" || instruments.contains(i)))
        .collect()
}

fn status_of(engine: Option<&Path>) -> Status {
    let install = INSTALL.lock().map(|g| g.clone().unwrap_or_default()).unwrap_or_default();
    let install = Install { state: if install.state.is_empty() { "idle".into() } else { install.state }, ..install };
    let (Some(store), root) = (engine.and_then(engine_store), store_root(engine)) else {
        return Status { available: false, root: None, instruments: Vec::new(), install };
    };
    let Some(root) = root else {
        return Status { available: false, root: None, instruments: Vec::new(), install };
    };
    let instruments = INSTRUMENTS
        .iter()
        .map(|(id, label)| {
            let missing: Vec<&Part> = parts_for(&store, &[id.to_string()]).into_iter().filter(|p| !installed(p, &root)).collect();
            Instrument {
                id: id.to_string(),
                label: label.to_string(),
                installed: missing.is_empty(),
                size: missing.iter().map(|p| p.size).sum(),
            }
        })
        .collect();
    Status { available: true, root: Some(root.to_string_lossy().into_owned()), instruments, install }
}

#[tauri::command]
pub fn prediction_store_status(executable: String) -> Status {
    status_of(crate::runner::engine_root(&executable).as_deref())
}

fn set_install(update: impl FnOnce(&mut Install)) {
    if let Ok(mut guard) = INSTALL.lock() {
        let mut current = guard.clone().unwrap_or_default();
        update(&mut current);
        *guard = Some(current);
    }
}

fn help(root: &Path, what: &str) -> String {
    format!(
        "{what} OpenDIA still works without it, but predicts every peptide in the first FASTA search. To use another \
         folder, set OPENDIA_PREDICTION_STORE to a folder that you can write to and that has 2 GB free, restart the app \
         and install again. Current folder: {}",
        root.display()
    )
}

fn write_error(root: &Path, error: &std::io::Error) -> String {
    let why = match error.raw_os_error() {
        Some(13) | Some(1) => "you have no permission to write there".to_string(),
        Some(30) => "the file system is read-only".to_string(),
        Some(28) => "the disk is full".to_string(),
        Some(122) => "your disk quota is full".to_string(),
        _ if error.kind() == std::io::ErrorKind::PermissionDenied => "you have no permission to write there".to_string(),
        _ => error.to_string(),
    };
    help(root, &format!("The prediction store cannot be written to {} ({why}).", root.display()))
}

#[tauri::command]
pub fn install_prediction_store(executable: String, instruments: Vec<String>) -> Result<(), String> {
    let engine = crate::runner::engine_root(&executable).ok_or("No OpenDIA engine was found.")?;
    let store = engine_store(&engine).ok_or("This OpenDIA has no prediction store to download.")?;
    let root = store_root(Some(&engine)).ok_or("No prediction store (OPENDIA_PREDICTION_STORE=none).")?;
    if instruments.is_empty() {
        return Err("Choose at least one instrument.".into());
    }
    {
        let mut guard = INSTALL.lock().map_err(|_| "Busy.")?;
        if guard.as_ref().is_some_and(|i| i.state == "working") {
            return Err("The prediction store is already being installed.".into());
        }
        *guard = Some(Install { state: "working".into(), phase: Some("checking".into()), ..Default::default() });
    }
    tauri::async_runtime::spawn(async move {
        let result = install_parts(&store, &root, &instruments).await;
        set_install(|i| {
            i.phase = None;
            match result {
                Ok(()) => {
                    i.state = "done".into();
                    i.message = None;
                }
                Err(message) => {
                    i.state = "failed".into();
                    i.message = Some(message);
                }
            }
        });
    });
    Ok(())
}

async fn install_parts(store: &Store, root: &Path, instruments: &[String]) -> Result<(), String> {
    let missing: Vec<Part> = parts_for(store, instruments).into_iter().filter(|p| !installed(p, root)).cloned().collect();
    let v1 = root.join("v1");
    std::fs::create_dir_all(&v1).map_err(|e| write_error(root, &e))?;
    let probe = v1.join(format!(".tmp-write-check-{}", std::process::id()));
    std::fs::write(&probe, b"").map_err(|e| write_error(root, &e))?;
    let _ = std::fs::remove_file(&probe);
    let client = reqwest::Client::builder().build().map_err(|e| e.to_string())?;
    for (index, part) in missing.iter().enumerate() {
        set_install(|i| {
            i.phase = Some("store-downloading".into());
            i.part = Some(part.id.clone());
            i.part_index = index + 1;
            i.part_count = missing.len();
            i.received = 0;
            i.total = part.size;
        });
        let archive = root.join(format!(".opendia-download-{}-{}.tar.gz", std::process::id(), part.id));
        let result = download_part(&client, store, part, root, &archive).await;
        let _ = std::fs::remove_file(&archive);
        result?;
    }
    Ok(())
}

async fn download_part(client: &reqwest::Client, store: &Store, part: &Part, root: &Path, archive: &Path) -> Result<(), String> {
    let url = format!("https://github.com/{REPOSITORY}/releases/download/{}/{}", store.release, part.asset);
    let mut response = client
        .get(&url)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| format!("Could not download the prediction store ({}): {e}", part.id))?;
    let mut file = std::fs::File::create(archive).map_err(|e| write_error(root, &e))?;
    let mut hash = Sha256::new();
    let mut received = 0u64;
    while let Some(chunk) = response.chunk().await.map_err(|e| format!("The download stopped: {e}. Try again."))? {
        hash.update(&chunk);
        file.write_all(&chunk).map_err(|e| write_error(root, &e))?;
        received += chunk.len() as u64;
        set_install(|i| i.received = received);
    }
    file.flush().map_err(|e| write_error(root, &e))?;
    drop(file);
    if hex::encode(hash.finalize()) != part.sha256 {
        return Err(format!("The downloaded prediction store ({}) is damaged (checksum mismatch). Try again.", part.id));
    }
    set_install(|i| i.phase = Some("store-unpacking".into()));
    let (archive, root, part) = (archive.to_path_buf(), root.to_path_buf(), part.clone());
    tauri::async_runtime::spawn_blocking(move || add_part(&archive, &root, &part))
        .await
        .map_err(|e| e.to_string())?
}

/// Unpacks a downloaded part next to the store, checks each segment against its SHA256SUMS and adds what is not there
/// yet (temporary name, then rename: readers never see a partial file), then writes the part's marker.
pub(crate) fn add_part_archive(archive: &Path, root: &Path, asset: &str, sha256: &str) -> Result<usize, String> {
    let unpack = root.join(format!(".opendia-unpack-{}-{}", std::process::id(), asset));
    let _ = std::fs::remove_dir_all(&unpack);
    let result = (|| {
        let file = std::fs::File::open(archive).map_err(|e| e.to_string())?;
        tar::Archive::new(flate2::read::GzDecoder::new(file)).unpack(&unpack).map_err(|e| format!("Could not unpack the prediction store: {e}"))?;
        let sums: HashMap<String, String> = std::fs::read_to_string(unpack.join("SHA256SUMS"))
            .map_err(|e| format!("The prediction store has no SHA256SUMS: {e}"))?
            .lines()
            .filter_map(|line| {
                let mut it = line.split_whitespace();
                let sum = it.next()?;
                Some((it.next()?.trim_start_matches("./").to_string(), sum.to_string()))
            })
            .collect();
        let mut files = Vec::new();
        collect(&unpack.join("v1"), "v1", &mut files);
        let is_namespace = |s: &str| s.len() == 32 && s.chars().all(|c| c.is_ascii_hexdigit());
        let mut wanted = Vec::new();
        for rel in files {
            let parts: Vec<&str> = rel.split('/').collect();
            if parts.len() < 3 || !is_namespace(parts[1]) {
                continue;
            }
            let segment = parts.len() == 4 && parts[3].starts_with("seg-") && parts[3].ends_with(".odps");
            if !segment && parts.len() != 3 {
                continue;
            }
            if segment {
                let bytes = std::fs::read(unpack.join(&rel)).map_err(|e| e.to_string())?;
                if sums.get(&rel).map(String::as_str) != Some(hex::encode(Sha256::digest(&bytes)).as_str()) {
                    return Err(format!("The prediction store segment {rel} is damaged."));
                }
            }
            wanted.push((rel, segment));
        }
        let mut added = 0;
        for (rel, segment) in wanted {
            let dest = root.join(&rel);
            if dest.exists() {
                continue;
            }
            let dir = dest.parent().ok_or("bad path")?;
            std::fs::create_dir_all(dir).map_err(|e| write_error(root, &e))?;
            let temporary = dir.join(format!(".tmp-{}", dest.file_name().unwrap_or_default().to_string_lossy()));
            std::fs::rename(unpack.join(&rel), &temporary).map_err(|e| write_error(root, &e))?;
            std::fs::rename(&temporary, &dest).map_err(|e| write_error(root, &e))?;
            if segment {
                added += 1;
            }
        }
        let name = format!(".opendia-installed-{}", asset.trim_end_matches(".tar.gz").trim_end_matches(".tgz"));
        std::fs::write(root.join("v1").join(name), format!("{sha256}\n")).map_err(|e| write_error(root, &e))?;
        Ok(added)
    })();
    let _ = std::fs::remove_dir_all(&unpack);
    result
}

fn add_part(archive: &Path, root: &Path, part: &Part) -> Result<(), String> {
    add_part_archive(archive, root, &part.asset, &part.sha256).map(|_| ())
}

fn collect(dir: &Path, prefix: &str, out: &mut Vec<String>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let rel = format!("{prefix}/{}", entry.file_name().to_string_lossy());
        match entry.file_type() {
            Ok(kind) if kind.is_dir() => collect(&entry.path(), &rel, out),
            Ok(kind) if kind.is_file() => out.push(rel),
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tar_gz(src: &Path, out: &Path) {
        let file = std::fs::File::create(out).unwrap();
        let mut builder = tar::Builder::new(flate2::write::GzEncoder::new(file, flate2::Compression::fast()));
        builder.append_dir_all("v1", src.join("v1")).unwrap();
        builder.append_path_with_name(src.join("SHA256SUMS"), "SHA256SUMS").unwrap();
        builder.into_inner().unwrap().finish().unwrap();
    }

    #[test]
    fn a_part_is_added_next_to_existing_segments_and_damage_is_refused() {
        let temp = std::env::temp_dir().join(format!("opendia-store-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&temp);
        let ns = "a".repeat(32);
        let src = temp.join("src");
        std::fs::create_dir_all(src.join("v1").join(&ns).join("ms2")).unwrap();
        std::fs::write(src.join("v1").join(&ns).join("ms2/seg-1-h-1-1.odps"), b"one").unwrap();
        std::fs::write(src.join("v1").join(&ns).join("ms2/seg-2-h-1-2.odps"), b"two").unwrap();
        std::fs::write(src.join("v1").join(&ns).join("NAMESPACE.json"), b"{}").unwrap();
        let sum = |b: &[u8]| hex::encode(Sha256::digest(b));
        std::fs::write(
            src.join("SHA256SUMS"),
            format!("{}  v1/{ns}/ms2/seg-1-h-1-1.odps\n{}  v1/{ns}/ms2/seg-2-h-1-2.odps\n", sum(b"one"), sum(b"two")),
        )
        .unwrap();
        let archive = temp.join("part.tar.gz");
        tar_gz(&src, &archive);
        // A store that a run already wrote to: its segment stays.
        let root = temp.join("store");
        std::fs::create_dir_all(root.join("v1").join(&ns).join("ms2")).unwrap();
        std::fs::write(root.join("v1").join(&ns).join("ms2/seg-1-h-1-1.odps"), b"run").unwrap();
        assert_eq!(add_part_archive(&archive, &root, "store-ms2-qe.tar.gz", "abc").unwrap(), 1);
        assert_eq!(std::fs::read(root.join("v1").join(&ns).join("ms2/seg-1-h-1-1.odps")).unwrap(), b"run");
        assert_eq!(std::fs::read(root.join("v1").join(&ns).join("ms2/seg-2-h-1-2.odps")).unwrap(), b"two");
        let part = Part {
            id: "ms2-qe".into(),
            instruments: vec!["QE".into()],
            asset: "store-ms2-qe.tar.gz".into(),
            sha256: "abc".into(),
            size: 1,
            namespaces: vec![ns.clone()],
        };
        assert!(installed(&part, &root));
        assert!(std::fs::read_dir(&root).unwrap().flatten().all(|e| !e.file_name().to_string_lossy().starts_with(".opendia-")));
        // A damaged segment never enters the store.
        std::fs::write(src.join("v1").join(&ns).join("ms2/seg-2-h-1-2.odps"), b"bad").unwrap();
        tar_gz(&src, &archive);
        let other = temp.join("other");
        assert!(add_part_archive(&archive, &other, "x.tar.gz", "abc").unwrap_err().contains("damaged"));
        assert!(!other.join("v1").join(&ns).join("ms2/seg-2-h-1-2.odps").exists());
        let _ = std::fs::remove_dir_all(&temp);
    }
}
