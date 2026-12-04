//! Read-only OpenDIA science bridge. No web server or arbitrary command execution.
//! The localhost Node worker authorizes paths before invoking this executable.
#[path = "../scoring.rs"] mod scoring;
#[path = "../traces.rs"] mod traces;
#[path = "../numpress.rs"] mod numpress;

use serde::de::DeserializeOwned;
use serde::Deserialize;
use serde_json::{json, Value};
use std::io::Read;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PathArg { path: String }
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RootArg { output_dir: String }
#[derive(Deserialize)]
struct QueryArg { query: scoring::ScoredQuery }
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TraceArg { path: String, query: String, limit: Option<usize> }
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LinkedArg {
    path: String, run: String, precursor_id: Option<i64>, precursor_id_text: Option<String>,
    modified_sequence: Option<String>, precursor_charge: Option<i64>,
    feature_id: Option<String>, limit: Option<usize>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PeakMapArg {
    path: String, run: String, precursor_id_text: Option<String>, modified_sequence: Option<String>,
    precursor_charge: Option<i64>, feature_id: Option<String>, limit: Option<usize>,
}
fn parse<T: DeserializeOwned>(args: Value) -> Result<T, String> {
    serde_json::from_value(args).map_err(|_| "Invalid science request arguments".into())
}
async fn execute(command: &str, args: Value) -> Result<Value, String> {
    match command {
        "discover_scoring_workflows" => {
            let a: RootArg = parse(args)?;
            Ok(json!(scoring::discover_scoring_workflows(a.output_dir)?))
        },
        "read_workflow_scores" => {
            let a: PathArg = parse(args)?;
            Ok(json!(scoring::read_workflow_scores(a.path).await?))
        },
        "read_scored_fdr" => {
            let a: PathArg = parse(args)?;
            Ok(json!(scoring::read_scored_fdr(a.path).await?))
        },
        "query_scored_features" => {
            let a: QueryArg = parse(args)?;
            Ok(json!(scoring::query_scored_features(a.query).await?))
        },
        "discover_saved_traces" => {
            let a: RootArg = parse(args)?;
            Ok(json!(traces::discover_saved_traces(a.output_dir)?))
        },
        "read_saved_traces" => {
            let a: TraceArg = parse(args)?;
            Ok(json!(traces::read_saved_traces(a.path, a.query, a.limit).await?))
        },
        "read_linked_traces" => {
            let a: LinkedArg = parse(args)?;
            Ok(json!(traces::read_linked_traces(
                a.path, a.run, a.precursor_id, a.precursor_id_text, a.modified_sequence,
                a.precursor_charge, a.feature_id, a.limit,
            ).await?))
        },
        "read_peak_map" => {
            let a: PeakMapArg = parse(args)?;
            Ok(json!(traces::read_peak_map(
                a.path, a.run, a.precursor_id_text, a.modified_sequence, a.precursor_charge, a.feature_id, a.limit,
            ).await?))
        },
        _ => Err("Unknown science operation".into()),
    }
}
#[tokio::main]
async fn main() {
    let result: Result<Value, String> = async {
        let mut source = std::io::stdin().take(65_537);
        let mut bytes = Vec::new();
        source.read_to_end(&mut bytes).map_err(|e|e.to_string())?;
        if bytes.len() > 65_536 { return Err("Science request too large".into()); }
        let input: Value = serde_json::from_slice(&bytes).map_err(|_| "Invalid JSON".to_string())?;
        let command = input.get("command").and_then(Value::as_str).ok_or("Missing command")?;
        execute(command, input.get("args").cloned().unwrap_or(Value::Null)).await
    }.await;
    let response = match result { Ok(value) => json!({"ok":true,"result":value}), Err(error) => json!({"ok":false,"error":error}) };
    println!("{}", response);
}
