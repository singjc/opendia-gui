//! Sends one anonymous usage record for each finished analysis. The app builds the record (src/telemetry.ts);
//! this file only checks the environment and forwards the JSON. See docs/TELEMETRY.md.
use serde::Serialize;
use std::time::Duration;

/// The Cloudflare Worker that stores the records (telemetry/). Empty: nothing is sent.
const TELEMETRY_URL: &str = "https://opendia-telemetry.opendia.workers.dev/";

/// DO_NOT_TRACK=1 or OPENDIA_TELEMETRY=0 turns the statistics off for this computer.
pub fn disabled_by_env() -> bool {
    let on = |name: &str, values: &[&str]| std::env::var(name).is_ok_and(|v| values.contains(&v.trim().to_lowercase().as_str()));
    on("DO_NOT_TRACK", &["1", "true", "yes"]) || on("OPENDIA_TELEMETRY", &["0", "false", "off", "no"])
}

fn endpoint() -> Option<String> {
    let url = std::env::var("OPENDIA_TELEMETRY_URL").unwrap_or_else(|_| TELEMETRY_URL.to_string());
    (!url.is_empty()).then_some(url)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TelemetryInfo {
    os: &'static str,
    arch: &'static str,
    disabled: bool,
}

#[tauri::command]
pub fn telemetry_info() -> TelemetryInfo {
    let arch = match std::env::consts::ARCH {
        "x86_64" => "x64",
        "aarch64" => "arm64",
        other => other,
    };
    TelemetryInfo { os: std::env::consts::OS, arch, disabled: disabled_by_env() }
}

#[tauri::command]
pub async fn send_telemetry(record: serde_json::Value) -> Result<bool, String> {
    if disabled_by_env() {
        return Ok(false);
    }
    let Some(url) = endpoint() else { return Ok(false) };
    let body = serde_json::to_vec(&record).map_err(|e| e.to_string())?;
    if !record.is_object() || body.len() > 4096 {
        return Err("The usage record is not a small JSON object.".into());
    }
    let client = reqwest::Client::builder().timeout(Duration::from_secs(10)).build().map_err(|e| e.to_string())?;
    let response = client.post(url).header("content-type", "application/json").body(body).send().await.map_err(|e| e.to_string())?;
    response.error_for_status().map_err(|e| e.to_string())?;
    Ok(true)
}
