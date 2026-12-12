mod assistant;
mod assistant_agent;
mod assistant_tools;
mod biology;
mod calibration;
pub mod mcp;
mod numpress;
mod prediction_store;
mod raw;
mod ollama_setup;
mod runner;
mod scoring;
mod system;
mod telemetry;
mod traces;
mod uniprot;

use assistant::{assistant_ollama_models, assistant_ollama_pull};
use assistant_agent::{
    assistant_agent_cancel, assistant_agent_chat, assistant_cloud_models, assistant_mcp_command,
    AgentState,
};
use ollama_setup::{
    ollama_setup_open_official, ollama_setup_open_selected_installer, ollama_setup_status,
    open_web_link,
};
use runner::{
    cancel_analysis, discover_result_artifacts, export_log, get_bundled_opendia, get_opendia_help,
    load_manifest, load_profile, read_result_artifact, save_profile, start_analysis, AppState,
};
use scoring::{
    discover_scoring_workflows, query_scored_features, read_scored_fdr, read_workflow_scores,
};
use calibration::discover_calibration;
use system::{system_usage, SystemState};
use telemetry::{send_telemetry, telemetry_info};
use traces::{discover_saved_traces, read_linked_traces, read_peak_map, read_saved_traces};
use uniprot::{
    uniprot_default_folder, uniprot_fasta_cancel, uniprot_fasta_counts, uniprot_fasta_download,
    uniprot_taxonomy_search, FastaDownloadState,
};

/// Raw data reader for the Raw data tab (same operations as `opendia-science --raw`).
#[tauri::command]
async fn raw_call(command: String, args: serde_json::Value) -> Result<serde_json::Value, String> {
    tokio::task::spawn_blocking(move || raw::execute(&command, &args)).await.map_err(|e| e.to_string())?
}

/// Write only an explicitly requested SVG/PNG export to a user-chosen absolute path.
/// No filesystem plugin with broad frontend permissions is required.
#[tauri::command]
fn save_plot_file(path: String, format: String, bytes: Vec<u8>) -> Result<(), String> {
    let output = std::path::Path::new(&path);
    if !output.is_absolute() || !output.parent().is_some_and(|p| p.is_dir()) {
        return Err("Choose a valid absolute export destination".into());
    }
    let suffix = output.extension().and_then(|e| e.to_str()).unwrap_or("");
    if !matches!(format.as_str(), "png" | "svg") || !suffix.eq_ignore_ascii_case(&format) {
        return Err("Plot format must match the selected .svg or .png extension".into());
    }
    if bytes.is_empty() || bytes.len() > 20 * 1024 * 1024 {
        return Err("Plot export must contain nonempty data under 20 MiB".into());
    }
    let valid = match format.as_str() {
        "png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
        "svg" => {
            std::str::from_utf8(&bytes).is_ok_and(|s| s.contains("<svg") && s.contains("</svg>"))
        }
        _ => false,
    };
    if !valid {
        return Err("Invalid image payload".into());
    }
    std::fs::write(output, bytes).map_err(|e| format!("Cannot save plot: {e}"))
}

/// The app can install its own update: Windows installer, macOS app and Linux AppImage. A .deb install is updated
/// with the package manager, so it keeps the Download link.
#[tauri::command]
fn app_update_supported() -> bool {
    !cfg!(target_os = "linux") || std::env::var_os("APPIMAGE").is_some()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(AppState::default())
        .manage(AgentState::default())
        .manage(FastaDownloadState::default())
        .manage(SystemState::default())
        .setup(|app| {
            use tauri::Manager;
            if let Ok(dir) = app.path().resource_dir() {
                let _ = runner::RESOURCE_DIR.set(dir);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            start_analysis,
            cancel_analysis,
            load_manifest,
            load_profile,
            save_profile,
            export_log,
            get_opendia_help,
            get_bundled_opendia,
            prediction_store::prediction_store_status,
            prediction_store::install_prediction_store,
            discover_result_artifacts,
            read_result_artifact,
            discover_scoring_workflows,
            read_workflow_scores,
            query_scored_features,
            read_scored_fdr,
            read_saved_traces,
            read_linked_traces,
            read_peak_map,
            discover_saved_traces,
            discover_calibration,
            system_usage,
            telemetry_info,
            send_telemetry,
            save_plot_file,
            raw_call,
            assistant_agent_chat,
            assistant_agent_cancel,
            assistant_cloud_models,
            assistant_mcp_command,
            assistant_ollama_models,
            assistant_ollama_pull,
            ollama_setup_status,
            ollama_setup_open_official,
            open_web_link,
            app_update_supported,
            ollama_setup_open_selected_installer,
            uniprot_taxonomy_search,
            uniprot_fasta_counts,
            uniprot_default_folder,
            uniprot_fasta_download,
            uniprot_fasta_cancel
        ])
        .run(tauri::generate_context!())
        .expect("Error starting OpenDIA GUI");
}

#[cfg(test)]
mod plot_export_tests {
    use super::save_plot_file;

    #[test]
    fn saves_real_svg_and_rejects_invalid_png() {
        let dir = tempfile::tempdir().unwrap();
        let svg = dir.path().join("trace.svg");
        let content = b"<svg xmlns=\"http://www.w3.org/2000/svg\"><path/></svg>";
        save_plot_file(
            svg.to_string_lossy().into_owned(),
            "svg".into(),
            content.to_vec(),
        )
        .unwrap();
        assert_eq!(std::fs::read(&svg).unwrap(), content);
        let png = dir.path().join("trace.png");
        assert!(save_plot_file(
            png.to_string_lossy().into_owned(),
            "png".into(),
            b"text".to_vec(),
        )
        .is_err());
        assert!(!png.exists());
    }
}
