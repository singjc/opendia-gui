//! `--mcp`: a Model Context Protocol server on stdin/stdout that offers the assistant's read-only
//! tools to AI apps such as Claude Desktop, Cursor or jcode.
//!
//! Usage: `opendia-gui --mcp [--dir <results folder>] [--online]` (or `opendia-science --mcp …`).
//! `--dir` may be one analysis' results folder or a folder of several; `--online` adds UniProt lookups.
use crate::assistant_tools::{self as tools, Workspace};
use serde_json::{json, Value};
use std::io::{BufRead, Write};
use std::path::{Path, PathBuf};

const VERSIONS: &[&str] = &["2025-06-18", "2025-03-26", "2024-11-05"];

fn has_results(dir: &Path) -> bool {
    ["parameters.ini", "precursors.tsv", "opendia.log", "protein_groups.tsv"].iter().any(|f| dir.join(f).is_file())
}

/// Result folders inside `root` (or `root` itself), newest first.
fn analyses(root: &Path) -> Vec<(PathBuf, std::time::SystemTime)> {
    let mut found = Vec::new();
    if has_results(root) {
        found.push((root.to_path_buf(), modified(root)));
    }
    if let Ok(entries) = std::fs::read_dir(root) {
        for entry in entries.filter_map(Result::ok) {
            let path = entry.path();
            if path.is_dir() && has_results(&path) {
                found.push((path.clone(), modified(&path)));
            }
        }
    }
    found.sort_by(|a, b| b.1.cmp(&a.1));
    found
}

fn modified(dir: &Path) -> std::time::SystemTime {
    std::fs::metadata(dir).and_then(|m| m.modified()).unwrap_or(std::time::UNIX_EPOCH)
}

struct Server {
    root: Option<PathBuf>,
    online: bool,
}

impl Server {
    fn tool_list(&self) -> Vec<Value> {
        let mut list = vec![json!({
            "name": "list_analyses",
            "description": "List OpenDIA results folders (newest first). Pass one as `folder` to the other tools.",
            "inputSchema": {"type":"object","properties":{"folder":{"type":"string","description":"Folder to search; default: the folder OpenDIA was started with"}}},
        })];
        for (name, description, mut schema) in tools::definitions(&tools::offered(true, self.online)) {
            let spec = tools::TOOLS.iter().find(|t| t.name == name);
            if spec.is_some_and(|t| t.analysis) {
                schema["properties"]["folder"] = json!({"type":"string","description":"Absolute path of the OpenDIA results folder; default: the newest analysis"});
            }
            list.push(json!({"name":name,"description":description,"inputSchema":schema}));
        }
        list
    }

    fn folder(&self, args: &Value) -> Result<Option<PathBuf>, String> {
        if let Some(text) = args.get("folder").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) {
            let path = PathBuf::from(text);
            if !path.is_absolute() || !path.is_dir() {
                return Err(format!("{text} is not a folder (give an absolute path)."));
            }
            return Ok(Some(path));
        }
        Ok(self.root.as_deref().and_then(|root| analyses(root).into_iter().next().map(|(p, _)| p)))
    }

    async fn call(&self, name: &str, args: &Value) -> Result<String, String> {
        if name == "list_analyses" {
            let root = match args.get("folder").and_then(Value::as_str).filter(|s| !s.trim().is_empty()) {
                Some(f) => PathBuf::from(f.trim()),
                None => self.root.clone().ok_or("No folder given. Pass `folder`, or start the server with --dir.")?,
            };
            let found = analyses(&root);
            if found.is_empty() {
                return Ok(format!("No OpenDIA results in {}.", root.display()));
            }
            return Ok(found
                .iter()
                .take(50)
                .map(|(p, t)| {
                    let age = t.elapsed().map(|d| d.as_secs() / 3600).unwrap_or(0);
                    format!("{} (changed {} hours ago)", p.display(), age)
                })
                .collect::<Vec<_>>()
                .join("\n"));
        }
        if !tools::TOOLS.iter().any(|t| t.name == name) || (name == "protein_info" && !self.online) {
            return Err(format!("Unknown tool {name}."));
        }
        let ws = Workspace { dir: self.folder(args)?, online: self.online, ..Default::default() };
        let out = tools::run(&ws, name, args, 12_000).await;
        let mut text = out.text;
        if !out.sources.is_empty() {
            text.push_str(&format!("\n\nSources: {}", out.sources.join(", ")));
        }
        Ok(text)
    }

    /// Handles one JSON-RPC message; `None` for notifications.
    async fn handle(&self, message: &Value) -> Option<Value> {
        let id = message.get("id").cloned()?;
        let method = message.get("method").and_then(Value::as_str).unwrap_or("");
        let params = message.get("params").cloned().unwrap_or(json!({}));
        let result = match method {
            "initialize" => {
                let asked = params.get("protocolVersion").and_then(Value::as_str).unwrap_or(VERSIONS[0]);
                let version = if VERSIONS.contains(&asked) { asked } else { VERSIONS[0] };
                Ok(json!({
                    "protocolVersion": version,
                    "capabilities": {"tools": {"listChanged": false}},
                    "serverInfo": {"name": "opendia", "title": "OpenDIA results", "version": env!("CARGO_PKG_VERSION")},
                    "instructions": "Read-only access to OpenDIA (DIA proteomics) analyses: summaries, identification counts, proteins, peptides, settings, logs, calibration and the OpenDIA documentation. Start with list_analyses or analysis_overview.",
                }))
            }
            "ping" => Ok(json!({})),
            "tools/list" => Ok(json!({"tools": self.tool_list()})),
            "tools/call" => {
                let name = params.get("name").and_then(Value::as_str).unwrap_or("");
                let args = params.get("arguments").cloned().unwrap_or(json!({}));
                Ok(match self.call(name, &args).await {
                    Ok(text) => json!({"content":[{"type":"text","text":text}],"isError":false}),
                    Err(e) => json!({"content":[{"type":"text","text":e}],"isError":true}),
                })
            }
            _ => Err(json!({"code":-32601,"message":format!("Method not found: {method}")})),
        };
        Some(match result {
            Ok(r) => json!({"jsonrpc":"2.0","id":id,"result":r}),
            Err(e) => json!({"jsonrpc":"2.0","id":id,"error":e}),
        })
    }
}

/// Runs the server until stdin closes. Returns the process exit code.
pub fn serve(args: &[String]) -> i32 {
    let mut root = None;
    let mut online = false;
    let mut it = args.iter();
    while let Some(arg) = it.next() {
        match arg.as_str() {
            "--dir" => root = it.next().map(PathBuf::from),
            "--online" => online = true,
            "--mcp" => {}
            other => {
                eprintln!("Unknown option {other}. Usage: --mcp [--dir <results folder>] [--online]");
                return 2;
            }
        }
    }
    if let Some(r) = &root {
        if !r.is_dir() {
            eprintln!("{} is not a folder.", r.display());
            return 2;
        }
    }
    let server = Server { root, online };
    let runtime = match tokio::runtime::Builder::new_current_thread().enable_all().build() {
        Ok(rt) => rt,
        Err(_) => return 1,
    };
    let stdin = std::io::stdin();
    let mut stdout = std::io::stdout();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let reply = match serde_json::from_str::<Value>(&line) {
            Ok(message) => runtime.block_on(server.handle(&message)),
            Err(_) => Some(json!({"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error"}})),
        };
        if let Some(reply) = reply {
            if writeln!(stdout, "{reply}").and_then(|_| stdout.flush()).is_err() {
                break;
            }
        }
    }
    0
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rt() -> tokio::runtime::Runtime {
        tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap()
    }

    #[test]
    fn handshake_listing_and_calls_follow_json_rpc() {
        let root = tempfile::tempdir().unwrap();
        let job = root.path().join("job1");
        std::fs::create_dir(&job).unwrap();
        std::fs::write(job.join("opendia.log"), "[stdout] Overall: precursors=5 peptides=4 proteins=3\n").unwrap();
        let server = Server { root: Some(root.path().to_path_buf()), online: false };
        let rt = rt();
        let init = rt.block_on(server.handle(&json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26"}}))).unwrap();
        assert_eq!(init["result"]["protocolVersion"], "2025-03-26");
        assert!(rt.block_on(server.handle(&json!({"jsonrpc":"2.0","method":"notifications/initialized"}))).is_none());
        let list = rt.block_on(server.handle(&json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}))).unwrap();
        let names: Vec<&str> = list["result"]["tools"].as_array().unwrap().iter().map(|t| t["name"].as_str().unwrap()).collect();
        assert!(names.contains(&"list_analyses") && names.contains(&"find_protein") && !names.contains(&"protein_info"));
        let found = rt.block_on(server.handle(&json!({"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"list_analyses","arguments":{}}}))).unwrap();
        assert!(found["result"]["content"][0]["text"].as_str().unwrap().contains("job1"));
        let overview = rt.block_on(server.handle(&json!({"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"analysis_overview","arguments":{}}}))).unwrap();
        assert!(overview["result"]["content"][0]["text"].as_str().unwrap().contains("All runs together: 5 precursors"));
        let bad = rt.block_on(server.handle(&json!({"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"protein_info","arguments":{}}}))).unwrap();
        assert_eq!(bad["result"]["isError"], true);
        let missing = rt.block_on(server.handle(&json!({"jsonrpc":"2.0","id":6,"method":"resources/list"}))).unwrap();
        assert_eq!(missing["error"]["code"], -32601);
        let relative = rt.block_on(server.handle(&json!({"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"read_log","arguments":{"folder":"relative/path"}}}))).unwrap();
        assert_eq!(relative["result"]["isError"], true);
    }
}
