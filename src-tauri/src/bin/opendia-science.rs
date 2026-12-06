#![allow(dead_code)] // The shared modules also carry desktop-only commands.
//! Read-only OpenDIA science bridge. No web server or arbitrary command execution.
//! The localhost Node worker authorizes paths before invoking this executable.
#[path = "../scoring.rs"] mod scoring;
#[path = "../traces.rs"] mod traces;
#[path = "../numpress.rs"] mod numpress;
#[path = "../uniprot.rs"] mod uniprot;
#[path = "../biology.rs"] mod biology;
#[path = "../calibration.rs"] mod calibration;
#[path = "../assistant_tools.rs"] mod assistant_tools;
#[path = "../assistant_agent.rs"] mod assistant_agent;
#[path = "../mcp.rs"] mod mcp;
#[path = "../raw/mod.rs"] mod raw;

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
        "discover_calibration" => {
            let a: RootArg = parse(args)?;
            Ok(json!(calibration::discover_calibration(a.output_dir)?))
        },
        _ => Err("Unknown science operation".into()),
    }
}
/// `opendia-science --uniprot`: UniProt FASTA download for the localhost worker.
/// stdin: one JSON request line, then optionally `cancel`; closing stdin also cancels a download.
/// stdout: `{"progress":...}` lines, then one `{"ok":...}` line.
async fn uniprot_main() -> Value {
    use std::io::BufRead;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    let mut first = String::new();
    let mut stdin = std::io::stdin().lock();
    if stdin.by_ref().take(65_536).read_line(&mut first).is_err() {
        return json!({"ok":false,"error":"Invalid request"});
    }
    drop(stdin);
    let request: Value = match serde_json::from_str(&first) {
        Ok(v) => v,
        Err(_) => return json!({"ok":false,"error":"Invalid JSON"}),
    };
    let command = request.get("command").and_then(Value::as_str).unwrap_or("").to_string();
    let args = request.get("args").cloned().unwrap_or(Value::Null);
    let result: Result<Value, String> = match command.as_str() {
        "taxonomy_search" => match args.get("query").and_then(Value::as_str) {
            Some(q) => uniprot::taxonomy_search(q.to_string()).await.map(|v| json!(v)),
            None => Err("Missing query".into()),
        },
        "fasta_counts" => match parse::<uniprot::FastaOptions>(args.get("options").cloned().unwrap_or(Value::Null)) {
            Ok(options) => uniprot::fasta_counts(options).await.map(|v| json!(v)),
            Err(e) => Err(e),
        },
        "default_folder" => Ok(json!(uniprot::default_fasta_folder())),
        "fasta_download" => {
            let options = parse::<uniprot::FastaOptions>(args.get("options").cloned().unwrap_or(Value::Null));
            let folder = args.get("folder").and_then(Value::as_str).map(str::to_string);
            match (options, folder) {
                (Ok(options), Some(folder)) => {
                    let cancel = Arc::new(AtomicBool::new(false));
                    let watcher = cancel.clone();
                    std::thread::spawn(move || {
                        for line in std::io::stdin().lock().lines() {
                            match line {
                                Ok(l) if l.trim() == "cancel" => break,
                                Ok(_) => continue,
                                Err(_) => break,
                            }
                        }
                        watcher.store(true, Ordering::SeqCst);
                    });
                    let mut report = |p: uniprot::FastaProgress| println!("{}", json!({"progress":p}));
                    uniprot::download_fasta(options, folder, &cancel, &mut report).await.map(|v| json!(v))
                }
                _ => Err("Invalid download request".into()),
            }
        }
        _ => Err("Unknown UniProt operation".into()),
    };
    match result { Ok(value) => json!({"ok":true,"result":value}), Err(error) => json!({"ok":false,"error":error}) }
}

/// `opendia-science --assistant`: the assistant chat for the localhost worker.
/// stdin: one JSON request line (`{"command":"chat","args":{"request":…}}` or `cloud_models`),
/// then optionally `cancel`; closing stdin also stops a chat.
/// stdout: `{"event":…}` lines, then one `{"ok":…}` line.
async fn assistant_main() -> Value {
    use std::io::BufRead;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    let mut first = String::new();
    let mut stdin = std::io::stdin().lock();
    if stdin.by_ref().take(2 * 1024 * 1024).read_line(&mut first).is_err() {
        return json!({"ok":false,"error":"Invalid request"});
    }
    drop(stdin);
    let request: Value = match serde_json::from_str(&first) {
        Ok(v) => v,
        Err(_) => return json!({"ok":false,"error":"Invalid JSON"}),
    };
    let args = request.get("args").cloned().unwrap_or(Value::Null);
    let text = |k: &str| args.get(k).and_then(Value::as_str).map(str::to_string);
    let result: Result<Value, String> = match request.get("command").and_then(Value::as_str).unwrap_or("") {
        "cloud_models" => assistant_agent::cloud_models(&text("provider").unwrap_or_default(), text("endpoint").as_deref(), text("apiKey").as_deref())
            .await
            .map(|v| json!(v)),
        "chat" => match parse::<assistant_agent::AgentRequest>(args.get("request").cloned().unwrap_or(Value::Null)) {
            Ok(chat) => {
                let cancel = Arc::new(AtomicBool::new(false));
                let watcher = cancel.clone();
                std::thread::spawn(move || {
                    for line in std::io::stdin().lock().lines() {
                        match line {
                            Ok(l) if l.trim() == "cancel" => break,
                            Ok(_) => continue,
                            Err(_) => break,
                        }
                    }
                    watcher.store(true, Ordering::SeqCst);
                });
                let mut emit = |event: assistant_agent::AgentEvent| println!("{}", json!({"event":event}));
                assistant_agent::run_agent(chat, &cancel, &mut emit).await.map(|v| json!(v))
            }
            Err(e) => Err(e),
        },
        _ => Err("Unknown assistant operation".into()),
    };
    match result { Ok(value) => json!({"ok":true,"result":value}), Err(error) => json!({"ok":false,"error":error}) }
}

fn main() {
    // `--mcp` runs its own single-threaded loop on stdin.
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().map(String::as_str) == Some("--mcp") {
        std::process::exit(mcp::serve(&args));
    }
    let runtime = tokio::runtime::Builder::new_multi_thread().enable_all().build().expect("async runtime");
    runtime.block_on(async_main());
}

async fn async_main() {
    if std::env::args().nth(1).as_deref() == Some("--assistant") {
        println!("{}", assistant_main().await);
        return;
    }
    let raw_mode = std::env::args().nth(1).as_deref() == Some("--raw");
    if std::env::args().nth(1).as_deref() == Some("--uniprot") {
        println!("{}", uniprot_main().await);
        return;
    }
    let result: Result<Value, String> = async {
        let mut source = std::io::stdin().take(65_537);
        let mut bytes = Vec::new();
        source.read_to_end(&mut bytes).map_err(|e|e.to_string())?;
        if bytes.len() > 65_536 { return Err("Science request too large".into()); }
        let input: Value = serde_json::from_slice(&bytes).map_err(|_| "Invalid JSON".to_string())?;
        let command = input.get("command").and_then(Value::as_str).ok_or("Missing command")?;
        let args = input.get("args").cloned().unwrap_or(Value::Null);
        // `--raw`: read-only raw data operations for the Raw data tab (blocking file reads).
        if raw_mode { return raw::execute(command, &args); }
        execute(command, args).await
    }.await;
    let response = match result { Ok(value) => json!({"ok":true,"result":value}), Err(error) => json!({"ok":false,"error":error}) };
    println!("{}", response);
}
