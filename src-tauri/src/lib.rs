mod numpress;
mod runner;
mod scoring;
mod traces;

use runner::{
    cancel_analysis, discover_result_artifacts, export_log, get_bundled_opendia, get_opendia_help,
    load_manifest, load_profile, read_result_artifact, save_profile, start_analysis, AppState,
};
use scoring::{discover_scoring_workflows, read_workflow_scores};
use traces::{discover_saved_traces, read_linked_traces, read_saved_traces};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![
            start_analysis,
            cancel_analysis,
            load_manifest,
            load_profile,
            save_profile,
            export_log,
            get_opendia_help,
            get_bundled_opendia,
            discover_result_artifacts,
            read_result_artifact,
            discover_scoring_workflows,
            read_workflow_scores,
            read_saved_traces,
            read_linked_traces,
            discover_saved_traces
        ])
        .run(tauri::generate_context!())
        .expect("Error starting OpenDIA GUI");
}
