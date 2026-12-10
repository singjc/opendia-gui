//! Operating-system Ollama onboarding. No remote shell scripts, elevation, or silent installation.
//! Every external navigation is an allowlisted official Ollama page. Installer launch needs an
//! explicit file selection and frontend confirmation, followed by native OS installer UI.
use serde::Serialize;
use std::{
    env,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::Duration,
};

const DOWNLOAD_PAGE: &str = "https://ollama.com/download";
const LINUX_INSTRUCTIONS: &str = "https://docs.ollama.com/linux";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OllamaSetupStatus {
    platform: &'static str,
    executable_found: bool,
    server_running: bool,
    version: Option<String>,
}

fn current_platform() -> &'static str {
    match env::consts::OS {
        "windows" => "windows",
        "macos" => "macos",
        "linux" => "linux",
        _ => "unsupported",
    }
}

fn known_binary_locations(platform: &str) -> Vec<PathBuf> {
    let mut candidates: Vec<PathBuf> = env::var_os("PATH")
        .into_iter()
        .flat_map(|value| env::split_paths(&value).collect::<Vec<_>>())
        .map(|parent| {
            parent.join(if platform == "windows" {
                "ollama.exe"
            } else {
                "ollama"
            })
        })
        .collect();
    match platform {
        "windows" => {
            if let Some(local) = env::var_os("LOCALAPPDATA") {
                candidates.push(PathBuf::from(local.clone()).join("Programs/Ollama/ollama.exe"));
                candidates.push(PathBuf::from(local).join("Ollama/ollama.exe"));
            }
        }
        "macos" => {
            candidates.extend(
                [
                    "/Applications/Ollama.app",
                    "/opt/homebrew/bin/ollama",
                    "/usr/local/bin/ollama",
                ]
                .into_iter()
                .map(PathBuf::from),
            );
            if let Some(home) = env::var_os("HOME") {
                candidates.push(PathBuf::from(home).join("Applications/Ollama.app"));
            }
        }
        "linux" => candidates.extend(
            [
                "/usr/bin/ollama",
                "/usr/local/bin/ollama",
                "/opt/ollama/bin/ollama",
            ]
            .into_iter()
            .map(PathBuf::from),
        ),
        _ => {}
    }
    candidates
}

fn executable_detected(platform: &str) -> bool {
    known_binary_locations(platform)
        .iter()
        .any(|p| p.is_file() || (platform == "macos" && p.is_dir()))
}

/// Fixed loopback request; deliberately ignores proxies and redirects.
#[tauri::command]
pub async fn ollama_setup_status() -> Result<OllamaSetupStatus, String> {
    let platform = current_platform();
    let executable_found = executable_detected(platform);
    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(3))
        .build()
        .map_err(|_| "Could not check the local Ollama service.")?;
    let response = client
        .get("http://127.0.0.1:11434/api/version")
        .send()
        .await;
    let (server_running, version) = match response {
        Ok(response) if response.status().is_success() => {
            let value: Option<serde_json::Value> = response.json().await.ok();
            let version = value
                .and_then(|v| v.get("version").and_then(|s| s.as_str()).map(str::to_owned))
                .filter(|v| !v.is_empty() && v.len() <= 60 && !v.chars().any(char::is_control));
            (version.is_some(), version)
        }
        _ => (false, None),
    };
    Ok(OllamaSetupStatus {
        platform,
        executable_found,
        server_running,
        version,
    })
}

fn official_url(target: &str, platform: &str) -> Result<&'static str, String> {
    match target {
        "download" => Ok(DOWNLOAD_PAGE),
        "instructions" if platform == "linux" => Ok(LINUX_INSTRUCTIONS),
        "instructions" => Ok(DOWNLOAD_PAGE),
        _ => Err("Only official Ollama download or installation pages may be opened.".into()),
    }
}

pub(crate) fn open_system(url: &str) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    let mut command = {
        let mut c = Command::new("explorer.exe");
        c.arg(url);
        c
    };
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut c = Command::new("open");
        c.arg(url);
        c
    };
    #[cfg(target_os = "linux")]
    let mut command = {
        let mut c = Command::new("xdg-open");
        c.arg(url);
        c
    };
    #[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
    {
        let _ = url;
        return Err("The official installer must be opened manually on this platform.".into());
    }
    #[cfg(any(target_os = "linux", target_os = "macos", target_os = "windows"))]
    {
        command
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        command
            .spawn()
            .map_err(|e| format!("Could not open the browser or installer: {e}"))?;
        Ok(())
    }
}

#[tauri::command]
pub fn ollama_setup_open_official(target: String) -> Result<(), String> {
    let url = official_url(&target, current_platform())?;
    open_system(url)
}

/// A web link (http or https) that the desktop window may open in the system browser. The webview cannot open new
/// windows, so links such as "What is new" and "Download" go through here.
pub(crate) fn web_link(url: &str) -> Result<&str, String> {
    let lower = url.to_ascii_lowercase();
    let ok = (lower.starts_with("https://") || lower.starts_with("http://"))
        && url.len() <= 2048
        && !url.chars().any(|c| c.is_control() || c.is_whitespace() || c == '"');
    if ok {
        Ok(url)
    } else {
        Err("Only web links (http or https) can be opened.".into())
    }
}

#[tauri::command]
pub fn open_web_link(url: String) -> Result<(), String> {
    open_system(web_link(&url)?)
}

fn is_expected_installer(platform: &str, path: &Path) -> bool {
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
    match platform {
        "windows" => name.eq_ignore_ascii_case("OllamaSetup.exe"),
        "macos" => name == "Ollama.dmg",
        _ => false,
    }
}

#[tauri::command]
pub fn ollama_setup_open_selected_installer(path: String) -> Result<(), String> {
    let platform = current_platform();
    if !matches!(platform, "windows" | "macos") {
        return Err("On Linux, review and run the official installation command in a terminal; no background elevation is performed.".into());
    }
    if path.len() > 4096 || path.chars().any(char::is_control) {
        return Err("Invalid installer path.".into());
    }
    let installer = PathBuf::from(&path);
    if !installer.is_absolute()
        || !installer.is_file()
        || !is_expected_installer(platform, &installer)
    {
        return Err("Choose the official OllamaSetup.exe (Windows) or Ollama.dmg (macOS) you downloaded from ollama.com.".into());
    }
    // Filename checking does not authenticate a binary: the user must confirm the publisher
    // using OS installer/signature dialogs. We never execute a model-supplied path.
    open_system(
        installer
            .to_str()
            .ok_or("Invalid installer filename encoding.")?,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_web_links_open_in_the_browser() {
        let release = "https://github.com/singjc/opendia-gui/releases/tag/v0.3.0";
        assert_eq!(web_link(release).unwrap(), release);
        assert!(web_link("http://127.0.0.1:8765/").is_ok());
        for bad in ["file:///etc/passwd", "javascript:alert(1)", "/home/user", "https://a b", "https://x\n--flag", "ftp://x"] {
            assert!(web_link(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn only_fixed_official_pages_can_be_opened() {
        assert_eq!(
            official_url("download", "windows").unwrap(),
            "https://ollama.com/download"
        );
        assert_eq!(
            official_url("instructions", "linux").unwrap(),
            "https://docs.ollama.com/linux"
        );
        assert!(official_url("https://example.org", "linux").is_err());
    }

    #[test]
    fn installer_file_allowlist_is_os_specific() {
        assert!(is_expected_installer(
            "windows",
            Path::new("C:/Users/Person/Downloads/OllamaSetup.exe")
        ));
        assert!(is_expected_installer(
            "macos",
            Path::new("/Users/person/Downloads/Ollama.dmg")
        ));
        assert!(!is_expected_installer(
            "linux",
            Path::new("/tmp/install.sh")
        ));
        assert!(!is_expected_installer(
            "windows",
            Path::new("C:/tmp/install.exe")
        ));
        assert!(!is_expected_installer("macos", Path::new("/tmp/other.dmg")));
    }
}
