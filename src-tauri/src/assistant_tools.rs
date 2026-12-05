//! Read-only tools the assistant (and MCP clients) use to look at one OpenDIA results folder.
//! Tools only open fixed OpenDIA output names inside that folder, never arbitrary paths,
//! and every result is plain text capped in size so it fits a small model's context.
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};

/// Documentation bundled into the binary for `search_docs`.
const DOCS: &[(&str, &str)] = &[
    ("How OpenDIA works", include_str!("../../docs/opendia/OpenDIA_explained.md")),
    ("Using the OpenDIA app", include_str!("../../docs/GUI.md")),
];

/// What the tools may look at.
#[derive(Default, Clone)]
pub struct Workspace {
    /// The results folder of the analysis being discussed.
    pub dir: Option<PathBuf>,
    /// Log lines the app showed (used when the folder has no `opendia.log`).
    pub session_log: Vec<String>,
    /// The settings currently on screen, as text (used when the folder has no `parameters.ini`).
    pub draft_settings: String,
    /// Whether tools may send protein accessions to UniProt and STRING.
    pub online: bool,
}

pub struct ToolSpec {
    pub name: &'static str,
    pub description: &'static str,
    /// Reads the results folder.
    pub analysis: bool,
    /// Contacts UniProt/STRING.
    pub online: bool,
}

pub const TOOLS: &[ToolSpec] = &[
    ToolSpec { name: "analysis_overview", analysis: true, online: false,
        description: "Summary of the analysis: input runs, library or FASTA, identifications per run, failed runs, run time and memory. Call this first for questions about the results." },
    ToolSpec { name: "count_identifications", analysis: true, online: false,
        description: "Count identified precursors, peptides or protein groups per run at a q-value cutoff." },
    ToolSpec { name: "find_protein", analysis: true, online: false,
        description: "Look up a protein (UniProt accession or gene name) in the results: q-values, quantity and its best peptides per run." },
    ToolSpec { name: "find_peptide", analysis: true, online: false,
        description: "Look up a peptide sequence in the results: charge states, retention time, quantity and q-values per run." },
    ToolSpec { name: "top_proteins", analysis: true, online: false,
        description: "List the most abundant identified protein groups." },
    ToolSpec { name: "get_settings", analysis: true, online: false,
        description: "Settings (parameters) used by the analysis. Give a search word to see matching settings with their descriptions." },
    ToolSpec { name: "read_log", analysis: true, online: false,
        description: "Read the analysis log: the last lines, or lines matching a search word such as error or warning." },
    ToolSpec { name: "calibration", analysis: true, online: false,
        description: "Retention time and mass calibration report of a run." },
    ToolSpec { name: "search_docs", analysis: false, online: false,
        description: "Search the OpenDIA documentation (how the method works, scores, FDR, the app)." },
    ToolSpec { name: "protein_info", analysis: false, online: true,
        description: "Look up a protein online in UniProt (name, function, organism), optionally with STRING interaction partners." },
];

fn schema(name: &str) -> Value {
    let q = |d: &str| json!({"type":"number","description":d});
    let s = |d: &str| json!({"type":"string","description":d});
    match name {
        "count_identifications" => json!({"type":"object","properties":{
            "level": {"type":"string","enum":["precursor","peptide","protein"],"description":"What to count (default precursor)"},
            "q_value": q("q-value cutoff, default 0.01"),
            "scope": {"type":"string","enum":["run","global"],"description":"Run-specific or global q-values (default run)"}}}),
        "find_protein" => json!({"type":"object","properties":{"query": s("UniProt accession (e.g. P02768) or gene name")},"required":["query"]}),
        "find_peptide" => json!({"type":"object","properties":{"sequence": s("Peptide sequence, modifications optional")},"required":["sequence"]}),
        "top_proteins" => json!({"type":"object","properties":{"count": q("How many, default 10, max 25")}}),
        "get_settings" => json!({"type":"object","properties":{"search": s("Optional word to filter settings, e.g. fdr, enzyme, mass")}}),
        "read_log" => json!({"type":"object","properties":{"search": s("Optional word to find, e.g. error, warning, calibration"),
            "lines": q("How many lines, default 40")}}),
        "calibration" => json!({"type":"object","properties":{"run": s("Optional part of the run name")}}),
        "search_docs" => json!({"type":"object","properties":{"query": s("What to look up")},"required":["query"]}),
        "protein_info" => json!({"type":"object","properties":{"accession": s("UniProt accession, e.g. P02768"),
            "interactions": {"type":"boolean","description":"Also list STRING interaction partners"},
            "taxon": q("NCBI taxonomy ID for interactions, default 9606 (human)")},"required":["accession"]}),
        _ => json!({"type":"object","properties":{}}),
    }
}

/// Tools offered for the given permissions.
pub fn offered(read_analysis: bool, online: bool) -> Vec<&'static ToolSpec> {
    TOOLS.iter().filter(|t| (read_analysis || !t.analysis) && (online || !t.online)).collect()
}

/// `(name, description, JSON schema)` for each offered tool.
pub fn definitions(tools: &[&'static ToolSpec]) -> Vec<(&'static str, &'static str, Value)> {
    tools.iter().map(|t| (t.name, t.description, schema(t.name))).collect()
}

/// Plain-language description of a call, shown in the chat.
pub fn label(name: &str, args: &Value) -> String {
    let arg = |k: &str| args.get(k).and_then(|v| v.as_str().map(str::to_string).or_else(|| v.as_f64().map(|n| n.to_string())));
    let quoted = |k: &str| arg(k).filter(|s| !s.trim().is_empty()).map(|s| format!(" “{}”", s.chars().take(40).collect::<String>())).unwrap_or_default();
    match name {
        "analysis_overview" => "Read the analysis summary".into(),
        "count_identifications" => format!("Counted {}s at q ≤ {}", arg("level").unwrap_or("precursor".into()), arg("q_value").unwrap_or("0.01".into())),
        "find_protein" => format!("Looked up protein{}", quoted("query")),
        "find_peptide" => format!("Looked up peptide{}", quoted("sequence")),
        "top_proteins" => "Listed the most abundant proteins".into(),
        "get_settings" => format!("Read the settings{}", quoted("search")),
        "read_log" => format!("Read the log{}", quoted("search")),
        "calibration" => format!("Read the calibration report{}", quoted("run")),
        "search_docs" => format!("Searched the documentation{}", quoted("query")),
        "protein_info" => format!("Looked up{} on UniProt", quoted("accession")),
        _ => format!("Used {name}"),
    }
}

pub struct ToolOutput {
    pub text: String,
    pub sources: Vec<String>,
}

/// Run one tool. Errors are returned as text for the model, not as failures.
pub async fn run(ws: &Workspace, name: &str, args: &Value, max_chars: usize) -> ToolOutput {
    let mut sources = Vec::new();
    let result = match name {
        "search_docs" => Ok(search_docs(str_arg(args, "query").unwrap_or_default())),
        "protein_info" if ws.online => protein_info(args, &mut sources).await,
        "protein_info" => Err("Online lookups are turned off in the assistant settings.".into()),
        _ if !TOOLS.iter().any(|t| t.name == name) => Err(format!("There is no tool called {name}.")),
        _ => match ws.dir.as_deref() {
            None => match name {
                "get_settings" if !ws.draft_settings.is_empty() => Ok(format!(
                    "No finished analysis is open. These are the settings currently on screen:\n{}", ws.draft_settings)),
                "read_log" if !ws.session_log.is_empty() => Ok(read_log(None, &ws.session_log, args)),
                _ => Err("No finished analysis is open, so there are no results to read yet.".into()),
            },
            Some(dir) => match name {
                "analysis_overview" => overview(dir, &ws.session_log),
                "count_identifications" => count_identifications(dir, args),
                "find_protein" => find_protein(dir, str_arg(args, "query").unwrap_or_default()),
                "find_peptide" => find_peptide(dir, str_arg(args, "sequence").unwrap_or_default()),
                "top_proteins" => top_proteins(dir, num_arg(args, "count").unwrap_or(10.0) as usize),
                "get_settings" => settings(dir, str_arg(args, "search"), &ws.draft_settings),
                "read_log" => Ok(read_log(Some(dir), &ws.session_log, args)),
                "calibration" => calibration(dir, str_arg(args, "run")),
                _ => Err(format!("There is no tool called {name}.")),
            },
        },
    };
    let text = match result {
        Ok(t) => t,
        Err(e) => format!("Not available: {e}"),
    };
    ToolOutput { text: cap(&text, max_chars), sources }
}

fn str_arg<'a>(args: &'a Value, key: &str) -> Option<&'a str> {
    args.get(key).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty())
}

fn num_arg(args: &Value, key: &str) -> Option<f64> {
    let v = args.get(key)?;
    v.as_f64().or_else(|| v.as_str().and_then(|s| s.trim().parse().ok())).filter(|n: &f64| n.is_finite())
}

/// Cut text to `max` characters on a line boundary.
pub fn cap(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        return text.to_string();
    }
    let mut cut: String = text.chars().take(max.saturating_sub(60)).collect();
    if let Some(pos) = cut.rfind('\n') {
        if pos > cut.len() / 2 {
            cut.truncate(pos);
        }
    }
    cut.push_str("\n… (cut to save space; ask a narrower question for more)");
    cut
}

fn file_name(path: &str) -> String {
    path.rsplit(['/', '\\']).next().unwrap_or(path).to_string()
}

fn short(x: f64) -> String {
    if x == 0.0 {
        "0".into()
    } else if x.abs() >= 1e5 || x.abs() < 1e-3 {
        format!("{x:.2e}")
    } else if x.abs() >= 100.0 || x.fract() == 0.0 {
        format!("{x:.0}")
    } else {
        format!("{x:.3}")
    }
}

fn num(s: &str) -> Option<f64> {
    s.parse::<f64>().ok().filter(|v| v.is_finite())
}

// ---------------------------------------------------------------- tables

struct Table {
    reader: BufReader<File>,
    cols: HashMap<String, usize>,
}

impl Table {
    fn open(dir: &Path, name: &str) -> Result<Table, String> {
        let path = dir.join(name);
        let file = File::open(&path).map_err(|_| {
            if dir.join("qpx").is_dir() && !path.exists() {
                format!("{name} was not written (this analysis saved Parquet tables only).")
            } else {
                format!("{name} is missing from the results folder.")
            }
        })?;
        let mut reader = BufReader::new(file);
        let mut header = String::new();
        reader.read_line(&mut header).map_err(|_| format!("Cannot read {name}."))?;
        let cols = header.trim_end().split('\t').enumerate().map(|(i, c)| (c.to_string(), i)).collect();
        Ok(Table { reader, cols })
    }
    fn col(&self, name: &str) -> Option<usize> {
        self.cols.get(name).copied()
    }
    /// Calls `f` with each row's fields until it returns false.
    fn each(mut self, mut f: impl FnMut(&[&str]) -> bool) {
        let mut line = String::new();
        loop {
            line.clear();
            match self.reader.read_line(&mut line) {
                Ok(0) | Err(_) => break,
                Ok(_) => {
                    let fields: Vec<&str> = line.trim_end_matches(['\n', '\r']).split('\t').collect();
                    if !f(&fields) {
                        break;
                    }
                }
            }
        }
    }
}

fn get<'a>(row: &[&'a str], col: Option<usize>) -> &'a str {
    col.and_then(|i| row.get(i).copied()).unwrap_or("")
}

// ---------------------------------------------------------------- overview

fn log_lines(dir: Option<&Path>, session: &[String]) -> Vec<String> {
    let from_file = dir
        .and_then(|d| std::fs::read(d.join("opendia.log")).ok())
        .map(|bytes| String::from_utf8_lossy(&bytes[bytes.len().saturating_sub(4_000_000)..]).into_owned());
    let lines: Vec<String> = match from_file {
        Some(text) => text.lines().map(str::to_string).collect(),
        None => session.to_vec(),
    };
    lines
        .into_iter()
        .map(|l| {
            let l = l.strip_prefix("[stdout] ").or_else(|| l.strip_prefix("[stderr] ")).unwrap_or(&l).to_string();
            l
        })
        .collect()
}

fn duration(seconds: f64) -> String {
    let s = seconds.round() as u64;
    match s {
        0..=59 => format!("{s} s"),
        60..=3599 => format!("{} min {} s", s / 60, s % 60),
        _ => format!("{} h {} min", s / 3600, (s % 3600) / 60),
    }
}

/// `Run X.d precursors=1 peptides=2 proteins=3 seconds=4` in words.
fn run_summary(line: &str) -> String {
    let field = |k: &str| line.split_whitespace().find_map(|w| w.strip_prefix(k)).unwrap_or("?");
    let label = if line.starts_with("Overall") {
        "All runs together".to_string()
    } else {
        line.trim_start_matches("Run ").split(" precursors=").next().unwrap_or("").to_string()
    };
    let time = num(field("seconds=")).or_else(|| num(field("run_seconds="))).map(|s| format!(", search time {}", duration(s))).unwrap_or_default();
    format!("{label}: {} precursors, {} peptides, {} protein groups{time}", field("precursors="), field("peptides="), field("proteins="))
}

/// OpenMS prints `OpenDIA took 08:53 m (wall), …; Peak Memory Usage: 4059 MB.` (mm:ss m or hh:mm:ss h).
fn wall_time(line: &str) -> String {
    let after = line.trim_start_matches("OpenDIA took ");
    let first = after.split(" (wall)").next().unwrap_or("");
    let parts: Vec<f64> = first.split_whitespace().next().unwrap_or("").split(':').filter_map(num).collect();
    let unit = first.split_whitespace().nth(1).unwrap_or("");
    let seconds = match (parts.as_slice(), unit) {
        ([m, s], "m") => Some(m * 60.0 + s),
        ([h, m, s], _) => Some(h * 3600.0 + m * 60.0 + s),
        ([s], "s") => Some(*s),
        _ => None,
    };
    let memory = line.split("Peak Memory Usage: ").nth(1).map(|m| format!("; peak memory {}", m.trim_end_matches('.'))).unwrap_or_default();
    match seconds {
        Some(s) => format!("Total run time: {}{memory}", duration(s)),
        None => line.to_string(),
    }
}

fn overview(dir: &Path, session: &[String]) -> Result<String, String> {
    let mut out = vec![format!("Results folder: {}", dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default())];
    let params = read_params(dir).unwrap_or_default();
    let value = |n: &str| params.iter().find(|p| p.name == n).map(|p| p.value.clone()).unwrap_or_default();
    let inputs: Vec<String> = value("in").split('\n').filter(|s| !s.is_empty()).map(file_name).collect();
    if !inputs.is_empty() {
        out.push(format!("Input runs ({}): {}", inputs.len(), inputs.join(", ")));
    }
    match (value("lib"), value("fasta")) {
        (lib, _) if !lib.is_empty() => out.push(format!("Spectral library: {}", file_name(&lib))),
        (_, fasta) if !fasta.is_empty() => out.push(format!("Protein database (FASTA, library predicted by OpenDIA): {}", file_name(&fasta))),
        _ => {}
    }
    let log = log_lines(Some(dir), session);
    let pick = |prefixes: &[&str]| -> Vec<String> {
        log.iter().filter(|l| prefixes.iter().any(|p| l.starts_with(p))).cloned().collect()
    };
    let runs = pick(&["Run ", "Overall:"]);
    let runs: Vec<String> = runs.into_iter().filter(|l| l.contains("precursors=")).collect();
    if !runs.is_empty() {
        out.push("Identifications at 1% FDR reported by OpenDIA:".into());
        out.extend(runs.iter().map(|l| format!("  {}", run_summary(l))));
    }
    out.extend(pick(&["OpenDIA took"]).iter().map(|l| wall_time(l)));
    let problems = log.iter().filter(|l| {
        let lower = l.to_lowercase();
        lower.contains("error") || lower.contains("warning") || lower.contains("failed")
    });
    let problems: Vec<&String> = problems.collect();
    if !problems.is_empty() {
        out.push(format!("Log lines mentioning errors or warnings: {} (use read_log to see them)", problems.len()));
    }
    if let Some(code) = log.iter().rev().find_map(|l| l.strip_prefix("[worker] Process exited with code ")) {
        out.push(format!("Engine exit: code {code}"));
    }
    if let Ok(t) = Table::open(dir, "failed_runs.tsv") {
        let (run, reason) = (t.col("run"), t.col("reason"));
        let mut failed = Vec::new();
        t.each(|r| {
            failed.push(format!("  {}: {}", get(r, run), get(r, reason)));
            failed.len() < 20
        });
        out.push(if failed.is_empty() { "Failed runs: none".into() } else { format!("Failed runs ({}):", failed.len()) });
        out.extend(failed);
    }
    let known = ["precursors.tsv", "peptides.tsv", "protein_groups.tsv", "precursor_matrix.tsv", "peptide_matrix.tsv", "protein_group_matrix.tsv", "parameters.ini", "opendia.log"];
    let present: Vec<&str> = known.iter().copied().filter(|n| dir.join(n).is_file()).collect();
    let extras = std::fs::read_dir(dir).map(|rd| rd.filter_map(Result::ok).filter_map(|e| {
        let n = e.file_name().to_string_lossy().into_owned();
        (crate::calibration::is_report_file(&n) || n.ends_with(".xipm")).then_some(n)
    }).count()).unwrap_or(0);
    out.push(format!("Files: {}{}{}", present.join(", "),
        if dir.join("qpx").is_dir() { ", qpx/ (Parquet)" } else { "" },
        if extras > 0 { format!(", {extras} calibration/peak-map files") } else { String::new() }));
    if runs.is_empty() && !dir.join("precursors.tsv").is_file() {
        out.push("No results tables yet: the analysis may still be running, or it failed (check the log).".into());
    }
    Ok(out.join("\n"))
}

// ---------------------------------------------------------------- counts

fn level_table(level: &str) -> Result<(&'static str, &'static str), String> {
    match level {
        "precursor" | "precursors" => Ok(("precursors.tsv", "precursor_id")),
        "peptide" | "peptides" => Ok(("peptides.tsv", "modified_sequence")),
        "protein" | "proteins" | "protein_group" | "protein_groups" => Ok(("protein_groups.tsv", "protein_group")),
        _ => Err("level must be precursor, peptide or protein.".into()),
    }
}

fn count_identifications(dir: &Path, args: &Value) -> Result<String, String> {
    let level = str_arg(args, "level").unwrap_or("precursor").to_lowercase();
    let (file, key) = level_table(&level)?;
    let q = num_arg(args, "q_value").unwrap_or(0.01).clamp(0.0, 1.0);
    let scope = if str_arg(args, "scope") == Some("global") { "global" } else { "run" };
    let t = Table::open(dir, file)?;
    let (run_c, key_c, decoy_c, q_c) = (t.col("run"), t.col(key), t.col("decoy"), t.col(&format!("{scope}_q_value")));
    if q_c.is_none() {
        return Err(format!("{file} has no {scope}_q_value column."));
    }
    let pass_c = t.col("pass").or_else(|| t.col("pass_peakgroup"));
    let mut per_run: BTreeMap<String, (HashSet<String>, usize, usize)> = BTreeMap::new();
    let mut union = HashSet::new();
    t.each(|r| {
        let Some(qv) = num(get(r, q_c)) else { return true };
        let entry = per_run.entry(get(r, run_c).to_string()).or_default();
        let decoy = get(r, decoy_c) == "true";
        if qv <= q {
            if decoy {
                entry.1 += 1;
            } else {
                entry.0.insert(get(r, key_c).to_string());
                union.insert(get(r, key_c).to_string());
            }
        }
        if !decoy && get(r, pass_c) == "true" {
            entry.2 += 1;
        }
        true
    });
    let mut out = vec![format!("{} with {scope} q-value ≤ {q} (targets; decoys counted separately):", match level.as_str() {
        "peptide" | "peptides" => "Peptides",
        "precursor" | "precursors" => "Precursors",
        _ => "Protein groups",
    })];
    for (run, (ids, decoys, passed)) in &per_run {
        out.push(format!("  {run}: {} (decoys {decoys}; rows passing the report cut: {passed})", ids.len()));
    }
    if per_run.len() > 1 {
        out.push(format!("  Across all runs (distinct): {}", union.len()));
    }
    if per_run.is_empty() {
        out.push("  (the table is empty)".into());
    }
    Ok(out.join("\n"))
}

// ---------------------------------------------------------------- lookups

fn tokens(field: &str) -> impl Iterator<Item = &str> {
    field.split([';', ',', '/', ' ']).filter(|s| !s.is_empty())
}

fn matches_protein(field: &str, query: &str) -> bool {
    tokens(field).any(|t| {
        let t = t.to_uppercase();
        // sp|P02768|ALBU_HUMAN style entries carry the accession in the middle.
        t == query || t.split('|').any(|p| p == query) || t.strip_prefix(query).is_some_and(|rest| rest.starts_with('-'))
    })
}

fn find_protein(dir: &Path, query: &str) -> Result<String, String> {
    let query = query.trim().to_uppercase();
    if query.len() < 2 || query.len() > 40 {
        return Err("Give a UniProt accession or gene name.".into());
    }
    // Gene names are only in the precursor table; map them to accessions first.
    let mut accessions: HashSet<String> = HashSet::from([query.clone()]);
    if let Ok(t) = Table::open(dir, "precursors.tsv") {
        let (genes, proteins) = (t.col("genes"), t.col("proteins"));
        if genes.is_some() {
            t.each(|r| {
                if tokens(get(r, genes)).any(|g| g.eq_ignore_ascii_case(&query)) {
                    accessions.extend(tokens(get(r, proteins)).map(str::to_uppercase));
                }
                accessions.len() < 20
            });
        }
    }
    let t = Table::open(dir, "protein_groups.tsv")?;
    let c = |n: &str| t.col(n);
    let (group, members, run, rq, gq, area, pass, decoy) =
        (c("protein_group"), c("proteins"), c("run"), c("run_q_value"), c("global_q_value"), c("area"), c("pass"), c("decoy"));
    let mut rows = Vec::new();
    let mut groups = HashSet::new();
    t.each(|r| {
        let hit = accessions.iter().any(|a| matches_protein(get(r, members), a) || matches_protein(get(r, group), a));
        if hit && rows.len() < 30 {
            groups.insert(get(r, group).to_string());
            rows.push(format!("  {} | run {} | run q {} | global q {} | quantity {} | passes report cut: {}{}",
                get(r, group), get(r, run), num(get(r, rq)).map(short).unwrap_or("NA".into()),
                num(get(r, gq)).map(short).unwrap_or("NA".into()), num(get(r, area)).map(short).unwrap_or("NA".into()),
                get(r, pass), if get(r, decoy) == "true" { " | DECOY" } else { "" }));
        }
        true
    });
    if rows.is_empty() {
        return Ok(format!("{query} is not among the protein groups in this analysis (not identified, or not in the library/FASTA)."));
    }
    let mut out = vec![format!("Protein groups containing {query}:")];
    out.extend(rows);
    // Best peptides from the peptide table.
    if let Ok(t) = Table::open(dir, "peptides.tsv") {
        let (seq, prot, run, q, decoy) = (t.col("modified_sequence"), t.col("proteins"), t.col("run"), t.col("run_q_value"), t.col("decoy"));
        let mut peptides: Vec<(f64, String, String)> = Vec::new();
        t.each(|r| {
            if get(r, decoy) != "true" && accessions.iter().any(|a| matches_protein(get(r, prot), a)) {
                if let Some(qv) = num(get(r, q)) {
                    peptides.push((qv, get(r, seq).to_string(), get(r, run).to_string()));
                }
            }
            true
        });
        let passing = peptides.iter().filter(|p| p.0 <= 0.01).count();
        peptides.sort_by(|a, b| a.0.total_cmp(&b.0));
        out.push(format!("Peptides: {} rows, {passing} with run q ≤ 0.01. Best:", peptides.len()));
        for (qv, s, r) in peptides.iter().take(8) {
            out.push(format!("  {s} (run {r}, q {})", short(*qv)));
        }
    }
    Ok(out.join("\n"))
}

fn plain_sequence(s: &str) -> String {
    // Drop bracketed modifications such as (UniMod:35) or [+15.99] and keep residues.
    let mut out = String::new();
    let mut depth = 0;
    for ch in s.chars() {
        match ch {
            '(' | '[' => depth += 1,
            ')' | ']' => depth = (depth - 1).max(0),
            c if depth == 0 && c.is_ascii_alphabetic() => out.push(c.to_ascii_uppercase()),
            _ => {}
        }
    }
    out
}

fn find_peptide(dir: &Path, sequence: &str) -> Result<String, String> {
    let query = plain_sequence(sequence);
    if query.len() < 4 {
        return Err("Give a peptide sequence of at least 4 residues.".into());
    }
    let t = Table::open(dir, "precursors.tsv")?;
    let c = |n: &str| t.col(n);
    let (seq, plain, charge, run, prot, rt, area, rq, gq, pass, decoy) = (c("sequence"), c("unmodified_sequence"), c("charge"), c("run"),
        c("proteins"), c("rt_apex"), c("area"), c("run_q_value"), c("global_q_value"), c("pass_peakgroup"), c("decoy"));
    let mut hits: Vec<(f64, String)> = Vec::new();
    let mut total = 0;
    t.each(|r| {
        let p = get(r, plain);
        if get(r, decoy) != "true" && (p == query || (query.len() >= 6 && p.contains(&query))) {
            total += 1;
            let qv = num(get(r, rq)).unwrap_or(1.0);
            let rt_s = num(get(r, rt));
            hits.push((qv, format!("  {} charge {} | run {} | protein {} | RT {} | quantity {} | run q {} | global q {} | passes: {}",
                get(r, seq), get(r, charge), get(r, run), get(r, prot),
                rt_s.map(|s| format!("{:.2} min", s / 60.0)).unwrap_or("NA".into()),
                num(get(r, area)).map(short).unwrap_or("NA".into()), short(qv),
                num(get(r, gq)).map(short).unwrap_or("NA".into()), get(r, pass))));
        }
        hits.len() < 2000
    });
    if hits.is_empty() {
        return Ok(format!("No precursor of {query} was scored in this analysis."));
    }
    hits.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut out = vec![format!("{total} precursor rows for {query} (best first):")];
    out.extend(hits.into_iter().take(12).map(|h| h.1));
    Ok(out.join("\n"))
}

fn top_proteins(dir: &Path, count: usize) -> Result<String, String> {
    let count = count.clamp(1, 25);
    let t = Table::open(dir, "protein_groups.tsv")?;
    let (group, run, area, pass, decoy, q) = (t.col("protein_group"), t.col("run"), t.col("area"), t.col("pass"), t.col("decoy"), t.col("run_q_value"));
    let mut by_group: HashMap<String, (Vec<f64>, f64)> = HashMap::new();
    let mut runs = HashSet::new();
    t.each(|r| {
        runs.insert(get(r, run).to_string());
        if get(r, decoy) != "true" && get(r, pass) == "true" {
            if let Some(a) = num(get(r, area)).filter(|a| *a > 0.0) {
                let e = by_group.entry(get(r, group).to_string()).or_insert((Vec::new(), 1.0));
                e.0.push(a);
                e.1 = e.1.min(num(get(r, q)).unwrap_or(1.0));
            }
        }
        true
    });
    if by_group.is_empty() {
        return Ok("No protein group passes the report cut with a quantity.".into());
    }
    let mut ranked: Vec<(String, f64, usize, f64)> = by_group
        .into_iter()
        .map(|(g, (mut areas, q))| {
            areas.sort_by(f64::total_cmp);
            let mid = areas.len() / 2;
            let median = if areas.len() % 2 == 0 { (areas[mid - 1] + areas[mid]) / 2.0 } else { areas[mid] };
            (g, median, areas.len(), q)
        })
        .collect();
    ranked.sort_by(|a, b| b.1.total_cmp(&a.1));
    let mut out = vec![format!("Most abundant protein groups (median quantity over the {} run(s) where they pass):", runs.len())];
    for (i, (g, med, n, q)) in ranked.iter().take(count).enumerate() {
        out.push(format!("  {}. {g}: {} (in {n} run(s), best run q {})", i + 1, short(*med), short(*q)));
    }
    out.push(format!("{} protein groups pass the report cut in total.", ranked.len()));
    Ok(out.join("\n"))
}

// ---------------------------------------------------------------- settings

pub struct Param {
    pub name: String,
    pub value: String,
    pub description: String,
}

fn unescape(s: &str) -> String {
    s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&amp;", "&")
}

fn attr(tag: &str, name: &str) -> Option<String> {
    let key = format!(" {name}=\"");
    let start = tag.find(&key)? + key.len();
    let end = tag[start..].find('"')? + start;
    Some(unescape(&tag[start..end]))
}

/// Minimal reader for OpenMS `.ini` (ParamXML): ITEM, ITEMLIST/LISTITEM and nested NODEs.
pub fn parse_params(xml: &str) -> Vec<Param> {
    let mut out: Vec<Param> = Vec::new();
    let mut nodes: Vec<String> = Vec::new();
    let mut list: Option<Param> = None;
    for tag in xml.split('<').skip(1) {
        let tag = tag.split('>').next().unwrap_or("");
        let full = |n: String| if nodes.is_empty() { n } else { format!("{}:{n}", nodes.join(":")) };
        if tag.starts_with("NODE ") {
            nodes.push(attr(tag, "name").unwrap_or_default());
            if tag.ends_with('/') {
                nodes.pop();
            }
        } else if tag.starts_with("/NODE") {
            nodes.pop();
        } else if tag.starts_with("ITEMLIST ") {
            let p = Param { name: full(attr(tag, "name").unwrap_or_default()), value: String::new(), description: attr(tag, "description").unwrap_or_default() };
            if tag.ends_with('/') {
                out.push(p);
            } else {
                list = Some(p);
            }
        } else if tag.starts_with("LISTITEM ") {
            if let (Some(p), Some(v)) = (list.as_mut(), attr(tag, "value")) {
                if !p.value.is_empty() {
                    p.value.push('\n');
                }
                p.value.push_str(&v);
            }
        } else if tag.starts_with("/ITEMLIST") {
            out.extend(list.take());
        } else if tag.starts_with("ITEM ") {
            out.push(Param { name: full(attr(tag, "name").unwrap_or_default()), value: attr(tag, "value").unwrap_or_default(), description: attr(tag, "description").unwrap_or_default() });
        }
    }
    out
}

fn read_params(dir: &Path) -> Option<Vec<Param>> {
    let text = std::fs::read_to_string(dir.join("parameters.ini")).ok()?;
    Some(parse_params(&text))
}

fn looks_like_path(v: &str) -> bool {
    v.starts_with('/') || v.starts_with('~') || v.contains('\\') || v.get(1..3) == Some(":/")
}

fn shown_value(p: &Param) -> String {
    let parts: Vec<String> = p.value.split('\n').map(|v| if looks_like_path(v) { file_name(v) } else { v.to_string() }).collect();
    parts.join(", ")
}

fn settings(dir: &Path, search: Option<&str>, draft: &str) -> Result<String, String> {
    let Some(params) = read_params(dir) else {
        return if draft.is_empty() {
            Err("parameters.ini is missing from the results folder.".into())
        } else {
            Ok(format!("parameters.ini is missing; these are the settings currently on screen:\n{draft}"))
        };
    };
    let skip = ["log", "debug", "no_progress", "force", "test", "out_dir", "ini", "write_ini"];
    match search.map(str::to_lowercase) {
        None => {
            let mut out = vec!["Settings used (name = value). Ask with a search word for descriptions.".to_string()];
            out.extend(params.iter().filter(|p| !p.value.is_empty() && !skip.contains(&p.name.as_str())).map(|p| format!("{} = {}", p.name, shown_value(p))));
            Ok(out.join("\n"))
        }
        Some(word) => {
            // People ask about "FDR"; OpenDIA's settings speak of q-values and decoys.
            let mut terms: Vec<String> = word.split_whitespace().map(str::to_string).collect();
            if terms.iter().any(|t| t == "fdr") {
                terms.extend(["q-value", "q_value", "qvalue", "decoy"].map(String::from));
            }
            let hits: Vec<String> = params
                .iter()
                .filter(|p| {
                    let hay = format!("{} {} {}", p.name, p.description, p.value).to_lowercase();
                    terms.iter().any(|t| hay.contains(t.as_str()))
                })
                .take(15)
                .map(|p| format!("{} = {}\n  {}", p.name, if p.value.is_empty() { "(empty)".into() } else { shown_value(p) }, p.description.chars().take(400).collect::<String>()))
                .collect();
            Ok(if hits.is_empty() { format!("No setting matches “{word}”.") } else { hits.join("\n") })
        }
    }
}

// ---------------------------------------------------------------- log

fn read_log(dir: Option<&Path>, session: &[String], args: &Value) -> String {
    let lines = log_lines(dir, session);
    if lines.is_empty() {
        return "The log is empty.".into();
    }
    let want = num_arg(args, "lines").unwrap_or(40.0).clamp(5.0, 80.0) as usize;
    let clip = |l: &str| l.chars().take(300).collect::<String>();
    match str_arg(args, "search").map(str::to_lowercase) {
        Some(word) => {
            let hits: Vec<String> = lines
                .iter()
                .enumerate()
                .filter(|(_, l)| l.to_lowercase().contains(&word))
                .map(|(i, l)| format!("{}: {}", i + 1, clip(l)))
                .collect();
            if hits.is_empty() {
                return format!("No log line contains “{word}” ({} lines searched).", lines.len());
            }
            let shown = hits.len().min(want);
            format!("{} of {} matching lines (of {} in the log):\n{}", shown, hits.len(), lines.len(), hits[hits.len() - shown..].join("\n"))
        }
        None => {
            let start = lines.len().saturating_sub(want);
            format!("Last {} of {} log lines:\n{}", lines.len() - start, lines.len(),
                lines[start..].iter().enumerate().map(|(i, l)| format!("{}: {}", start + i + 1, clip(l))).collect::<Vec<_>>().join("\n"))
        }
    }
}

// ---------------------------------------------------------------- calibration

fn summarize_json(v: &Value, depth: usize, out: &mut String, indent: &str) {
    match v {
        Value::Object(map) => {
            for (k, val) in map {
                if depth >= 3 && (val.is_object() || val.is_array()) {
                    out.push_str(&format!("{indent}{k}: …\n"));
                    continue;
                }
                match val {
                    Value::Object(_) => {
                        out.push_str(&format!("{indent}{k}:\n"));
                        summarize_json(val, depth + 1, out, &format!("{indent}  "));
                    }
                    _ => {
                        let mut line = String::new();
                        summarize_json(val, depth + 1, &mut line, "");
                        out.push_str(&format!("{indent}{k}: {}\n", line.trim_end()));
                    }
                }
            }
        }
        Value::Array(items) => {
            let nums: Vec<f64> = items.iter().filter_map(Value::as_f64).collect();
            if !items.is_empty() && nums.len() == items.len() {
                if nums.len() <= 6 {
                    out.push_str(&nums.iter().map(|n| short(*n)).collect::<Vec<_>>().join(", "));
                } else {
                    let (lo, hi) = nums.iter().fold((f64::MAX, f64::MIN), |(a, b), &x| (a.min(x), b.max(x)));
                    out.push_str(&format!("{} values from {} to {}", nums.len(), short(lo), short(hi)));
                }
            } else if items.len() <= 4 && items.iter().all(|i| !i.is_object() && !i.is_array()) {
                out.push_str(&items.iter().map(|i| i.to_string()).collect::<Vec<_>>().join(", "));
            } else {
                out.push_str(&format!("list of {} entries", items.len()));
            }
        }
        Value::Number(n) => out.push_str(&n.as_f64().map(short).unwrap_or_else(|| n.to_string())),
        other => out.push_str(&other.to_string()),
    }
}

fn calibration(dir: &Path, run: Option<&str>) -> Result<String, String> {
    let mut files: Vec<String> = std::fs::read_dir(dir)
        .map_err(|_| "Cannot list the results folder.")?
        .filter_map(Result::ok)
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| crate::calibration::is_report_file(n))
        .collect();
    files.sort();
    // A run re-analysed with a newer OpenDIA can have both formats; keep the Parquet report.
    let parquet: HashSet<String> = files.iter().filter_map(|f| f.strip_suffix(".calibration.parquet")).map(str::to_string).collect();
    files.retain(|f| f.strip_suffix(".calibration.json").is_none_or(|run| !parquet.contains(run)));
    if files.is_empty() {
        return Err("No calibration report in this results folder.".into());
    }
    let chosen = match run {
        Some(r) => files.iter().find(|f| f.to_lowercase().contains(&r.to_lowercase())).ok_or(format!("No calibration report matches “{r}”."))?,
        None => &files[0],
    };
    let value = crate::calibration::read_report_models(&dir.join(chosen)).map_err(|e| format!("Cannot read the calibration report: {e}"))?;
    let mut out = format!("Calibration report {chosen}");
    if files.len() > 1 {
        out.push_str(&format!(" ({} runs have reports; pass run=… for another)", files.len()));
    }
    out.push('\n');
    summarize_json(&value, 0, &mut out, "");
    Ok(out)
}

// ---------------------------------------------------------------- docs

const STOP: &[&str] = &["the", "and", "for", "what", "how", "does", "why", "with", "this", "that", "are", "is", "can", "you", "about", "opendia", "explain", "mean", "means", "my"];

pub fn search_docs(query: &str) -> String {
    let terms: Vec<String> = query
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric() && c != '-')
        .filter(|t| t.len() >= 2 && !STOP.contains(t))
        .map(str::to_string)
        .collect();
    if terms.is_empty() {
        return "Give a few words to search for.".into();
    }
    let mut sections: Vec<(usize, &str, String, String)> = Vec::new();
    for (title, text) in DOCS {
        let mut heading = String::from("Introduction");
        let mut body = String::new();
        let flush = |heading: &str, body: &str, sections: &mut Vec<(usize, &str, String, String)>| {
            if body.trim().is_empty() {
                return;
            }
            let (h, b) = (heading.to_lowercase(), body.to_lowercase());
            let score: usize = terms.iter().map(|t| b.matches(t.as_str()).count() + 5 * h.matches(t.as_str()).count()).sum();
            if score > 0 {
                sections.push((score, title, heading.to_string(), body.trim().to_string()));
            }
        };
        for line in text.lines() {
            if line.starts_with("## ") || line.starts_with("### ") {
                flush(&heading, &body, &mut sections);
                heading = line.trim_start_matches('#').trim().to_string();
                body.clear();
            } else if !line.trim_start().starts_with("![") && !line.trim_start().starts_with("<img") {
                body.push_str(line);
                body.push('\n');
            }
        }
        flush(&heading, &body, &mut sections);
    }
    if sections.is_empty() {
        return format!("Nothing in the OpenDIA documentation matches “{query}”.");
    }
    sections.sort_by(|a, b| b.0.cmp(&a.0));
    sections
        .iter()
        .take(2)
        .map(|(_, title, heading, body)| format!("[{title} › {heading}]\n{}", cap(body, 2400)))
        .collect::<Vec<_>>()
        .join("\n\n")
}

// ---------------------------------------------------------------- online

async fn protein_info(args: &Value, sources: &mut Vec<String>) -> Result<String, String> {
    let accession = str_arg(args, "accession").ok_or("Give a UniProt accession.")?.to_uppercase();
    let uniprot = crate::biology::assistant_biology_lookup("uniprot".into(), accession.clone(), None).await?;
    sources.extend(uniprot.source_urls.clone());
    let mut text = uniprot.text;
    if args.get("interactions").and_then(Value::as_bool) == Some(true) {
        let taxon = num_arg(args, "taxon").unwrap_or(9606.0) as u32;
        match crate::biology::assistant_biology_lookup("string".into(), accession, Some(taxon)).await {
            Ok(string) => {
                sources.extend(string.source_urls.clone());
                text.push_str("\n\n");
                text.push_str(&string.text);
            }
            Err(e) => text.push_str(&format!("\n\nSTRING lookup failed: {e}")),
        }
    }
    Ok(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let w = |n: &str, s: &str| std::fs::write(dir.path().join(n), s).unwrap();
        w("precursors.tsv", "feature_id\trun\tprecursor_id\tsequence\tunmodified_sequence\tcharge\tproteins\tgenes\trt_apex\tarea\trun_q_value\tglobal_q_value\tdecoy\tpass_peakgroup\n\
1\tA\t10\tPEPTIDEK\tPEPTIDEK\t2\tP02768\tALB\t600\t1000\t0.001\t0.002\tfalse\ttrue\n\
2\tA\t11\tM(UniMod:35)ASSIVEK\tMASSIVEK\t3\tP12345\tNA\t700\t50\t0.5\t0.6\tfalse\tfalse\n\
3\tA\t12\tKEDITPEP\tKEDITPEP\t2\tDECOY_P02768\tNA\t650\t10\t0.004\t0.01\ttrue\tfalse\n\
4\tB\t10\tPEPTIDEK\tPEPTIDEK\t2\tP02768\tALB\t610\t900\t0.002\t0.002\tfalse\ttrue\n");
        w("peptides.tsv", "modified_sequence\tproteins\trun\trun_q_value\tglobal_q_value\tdecoy\tpass\nPEPTIDEK\tP02768\tA\t0.001\t0.002\tfalse\ttrue\nMASSIVEK\tP12345\tA\t0.5\t0.6\tfalse\tfalse\n");
        w("protein_groups.tsv", "protein_group\tproteins\trun\trun_q_value\tglobal_q_value\tdecoy\tarea\tpass\nP02768\tP02768\tA\t0.001\t0.001\tfalse\t5000\ttrue\nP02768\tP02768\tB\t0.001\t0.001\tfalse\t3000\ttrue\nP12345\tP12345\tA\t0.4\t0.4\tfalse\t20\tfalse\n");
        w("failed_runs.tsv", "run\tfile\treason\n");
        w("opendia.log", "[stdout] Run A.d precursors=2 peptides=1 proteins=1 seconds=5\n[stdout] Overall: precursors=2 peptides=1 proteins=1\n[stderr] Warning: something odd\n[stdout] OpenDIA took 00:05 m (wall)\n");
        w("parameters.ini", r#"<PARAMETERS><ITEMLIST name="in" type="input-file" description="DIA runs"><LISTITEM value="/data/A.d"/><LISTITEM value="/data/B.d"/></ITEMLIST>
<ITEM name="lib" value="" description="Library"/><ITEM name="fasta" value="/db/human.fasta" description="Instead of -lib: build one fixed library &amp; more"/>
<NODE name="fasta_library" description="x"><ITEM name="enzyme" value="Trypsin/P" description="Digestion enzyme"/></NODE></PARAMETERS>"#);
        w("A.calibration.json", r#"{"version":1,"stage1":{"targets":9802,"sigma_s":2.5,"knots":[1,2,3,4,5,6,7,8]}}"#);
        dir
    }

    fn ws(dir: &Path) -> Workspace {
        Workspace { dir: Some(dir.to_path_buf()), ..Default::default() }
    }

    fn run_tool(w: &Workspace, name: &str, args: Value) -> String {
        tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(run(w, name, &args, 4000)).text
    }

    #[test]
    fn overview_reads_log_settings_and_files() {
        let d = fixture();
        let t = run_tool(&ws(d.path()), "analysis_overview", json!({}));
        assert!(t.contains("Input runs (2): A.d, B.d"), "{t}");
        assert!(t.contains("human.fasta"));
        assert!(t.contains("All runs together: 2 precursors, 1 peptides, 1 protein groups"), "{t}");
        assert!(t.contains("A.d: 2 precursors") && t.contains("search time 5 s"));
        assert!(t.contains("Total run time: 5 s"));
        assert_eq!(wall_time("OpenDIA took 08:53 m (wall), 09:44 m (CPU); Peak Memory Usage: 4059 MB."), "Total run time: 8 min 53 s; peak memory 4059 MB");
        assert_eq!(wall_time("OpenDIA took 01:02:03 h (wall)"), "Total run time: 1 h 2 min");
        assert!(t.contains("errors or warnings: 1"));
        assert!(t.contains("Failed runs: none"));
    }

    #[test]
    fn counts_targets_per_run_and_excludes_decoys() {
        let d = fixture();
        let t = run_tool(&ws(d.path()), "count_identifications", json!({"level":"precursor","q_value":0.01}));
        assert!(t.contains("A: 1 (decoys 1"), "{t}");
        assert!(t.contains("B: 1 (decoys 0"));
        assert!(t.contains("Across all runs (distinct): 1"));
        let p = run_tool(&ws(d.path()), "count_identifications", json!({"level":"protein","q_value":"0.5"}));
        assert!(p.contains("A: 2"), "{p}");
    }

    #[test]
    fn protein_and_peptide_lookup_by_accession_gene_and_modified_sequence() {
        let d = fixture();
        let w = ws(d.path());
        let by_gene = run_tool(&w, "find_protein", json!({"query":"alb"}));
        assert!(by_gene.contains("run A") && by_gene.contains("run B") && by_gene.contains("PEPTIDEK"), "{by_gene}");
        assert!(run_tool(&w, "find_protein", json!({"query":"Q99999"})).contains("is not among"));
        let pep = run_tool(&w, "find_peptide", json!({"sequence":"M[+16]ASSIVEK"}));
        assert!(pep.contains("charge 3") && pep.contains("11.67 min"), "{pep}");
        let top = run_tool(&w, "top_proteins", json!({"count":5}));
        assert!(top.contains("1. P02768: 4000") && !top.contains("P12345"), "{top}");
    }

    #[test]
    fn settings_log_and_calibration_are_compact() {
        let d = fixture();
        let w = ws(d.path());
        let all = run_tool(&w, "get_settings", json!({}));
        assert!(all.contains("fasta_library:enzyme = Trypsin/P") && all.contains("in = A.d, B.d") && !all.contains("/data/"), "{all}");
        let found = run_tool(&w, "get_settings", json!({"search":"digestion"}));
        assert!(found.contains("Digestion enzyme"));
        assert!(run_tool(&w, "get_settings", json!({"search":"fixed library"})).contains("& more"));
        let log = run_tool(&w, "read_log", json!({"search":"warning"}));
        assert!(log.contains("3: Warning: something odd"), "{log}");
        let cal = run_tool(&w, "calibration", json!({}));
        assert!(cal.contains("targets: 9802") && cal.contains("8 values from 1 to 8") && cal.contains("version: 1\n"), "{cal}");
    }

    #[test]
    fn no_analysis_and_permissions_fail_gently() {
        let w = Workspace { draft_settings: "Threads: 4".into(), ..Default::default() };
        assert!(run_tool(&w, "find_protein", json!({"query":"P02768"})).starts_with("Not available: No finished analysis"));
        assert!(run_tool(&w, "get_settings", json!({})).contains("Threads: 4"));
        assert!(run_tool(&w, "protein_info", json!({"accession":"P02768"})).contains("turned off"));
        assert!(run_tool(&w, "rm_rf", json!({})).contains("no tool called"));
        assert_eq!(offered(false, false).iter().map(|t| t.name).collect::<Vec<_>>(), vec!["search_docs"]);
        assert_eq!(offered(true, true).len(), TOOLS.len());
    }

    #[test]
    fn docs_search_finds_relevant_sections_and_caps_output() {
        let t = search_docs("how is the FDR estimated with decoys");
        assert!(t.contains("[How OpenDIA works ›"), "{t}");
        assert!(t.len() < 6000);
        assert!(cap(&"line\n".repeat(2000), 500).chars().count() <= 500);
    }
}
