//! Download a protein database (FASTA) from UniProt for an analysis.
//!
//! Only fixed UniProt REST endpoints are contacted. The caller chooses organisms (taxonomy IDs)
//! and options, never a URL. Optionally appends common contaminants (fetched from UniProt by
//! accession, `Cont_` prefix) and the Biognosys iRT peptides.
use reqwest::{redirect::Policy, Client, Response, Url};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::hash_map::DefaultHasher;
use std::collections::HashSet;
use std::hash::{Hash, Hasher};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const UNIPROT: &str = "https://rest.uniprot.org";
const MAX_ORGANISMS: usize = 20;
/// Larger downloads are almost always a mistake (for example all bacteria, unreviewed).
const MAX_PROTEINS: u64 = 1_500_000;
const CONTAMINANT_LIST: &str = include_str!("contaminants.txt");
const CONTAMINANT_BATCH: usize = 100;
/// Biognosys iRT Kit peptides. Each ends in K/R and none starts with P, so a tryptic digest of
/// the concatenated sequence gives back exactly these peptides.
pub const IRT_PEPTIDES: [&str; 11] = [
    "LGGNEQVTR",
    "GAGSSEPVTGLDAK",
    "VEATFGVDESNAK",
    "YILAGVENSK",
    "TPVISGGPYEYR",
    "TPVITGAPYEYR",
    "DGLDAASYYAPVR",
    "ADVTPADFSEWSK",
    "GTFIIDPGGVIR",
    "GTFIIDPAAVIR",
    "LFLQFGAQGSPFLK",
];
const IRT_HEADER: &str =
    "sp|Biognosys_iRT|iRT_BIOGNOSYS Biognosys iRT Kit retention time peptides, concatenated";

#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Organism {
    pub taxon_id: u32,
    pub name: String,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FastaOptions {
    pub organisms: Vec<Organism>,
    pub reviewed_only: bool,
    pub isoforms: bool,
    pub contaminants: bool,
    pub irt: bool,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Taxon {
    pub taxon_id: u32,
    pub scientific_name: String,
    pub common_name: Option<String>,
    pub rank: String,
    pub reviewed: u64,
    pub unreviewed: u64,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct OrganismCount {
    pub taxon_id: u32,
    pub proteins: u64,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FastaCounts {
    pub organisms: Vec<OrganismCount>,
    pub contaminants: usize,
    pub release: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FastaProgress {
    /// counting, proteins, contaminants or finishing
    pub phase: String,
    pub label: String,
    pub done: u64,
    pub total: u64,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FastaDownloadResult {
    pub path: String,
    pub proteins: u64,
    pub contaminants: u64,
    pub contaminants_skipped: u64,
    pub irt: bool,
    pub release: String,
    pub bytes: u64,
}

pub fn contaminant_accessions() -> Vec<&'static str> {
    CONTAMINANT_LIST
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with('#'))
        .collect()
}

fn client() -> Result<Client, String> {
    Client::builder()
        .redirect(Policy::none())
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(90))
        .user_agent(concat!(
            "OpenDIA-GUI/",
            env!("CARGO_PKG_VERSION"),
            " (FASTA download)"
        ))
        .build()
        .map_err(|_| "Cannot start the UniProt connection.".to_string())
}

fn url(path: &str, params: &[(&str, String)]) -> Result<Url, String> {
    Url::parse_with_params(&format!("{UNIPROT}{path}"), params)
        .map_err(|_| "Invalid UniProt request.".to_string())
}

async fn get(client: &Client, url: Url) -> Result<Response, String> {
    let response = client.get(url).send().await.map_err(|e| {
        if e.is_timeout() {
            "UniProt did not answer in time. Try again later.".to_string()
        } else {
            "Cannot reach UniProt. Check the internet connection.".to_string()
        }
    })?;
    if !response.status().is_success() {
        return Err(format!(
            "UniProt answered with an error (HTTP {}). Try again later.",
            response.status().as_u16()
        ));
    }
    Ok(response)
}

fn header(response: &Response, name: &str) -> String {
    response
        .headers()
        .get(name)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string()
}

/// Query for the proteins of one taxon (including strains and subspecies below it).
pub fn organism_query(taxon_id: u32, reviewed_only: bool) -> String {
    if reviewed_only {
        format!("(taxonomy_id:{taxon_id}) AND (reviewed:true)")
    } else {
        format!("(taxonomy_id:{taxon_id})")
    }
}

/// UniProt taxonomy query for what the user typed: a taxonomy ID or the start of a name.
pub fn taxonomy_query(text: &str) -> Result<String, String> {
    let text = text.trim();
    if text.is_empty() || text.len() > 80 {
        return Err("Type part of a species name or a taxonomy ID.".into());
    }
    if text.bytes().all(|b| b.is_ascii_digit()) {
        let id: u32 = text
            .parse()
            .map_err(|_| "Taxonomy IDs are whole numbers.".to_string())?;
        return Ok(format!("tax_id:{id}"));
    }
    let words: Vec<String> = text
        .split(|c: char| !(c.is_alphanumeric() || c == '-' || c == '.'))
        .map(|w| {
            w.trim_matches(|c: char| c == '-' || c == '.')
                .to_lowercase()
        })
        .filter(|w| !w.is_empty())
        .take(5)
        .collect();
    if words.is_empty() {
        return Err("Type part of a species name or a taxonomy ID.".into());
    }
    let field = |name: &str| {
        let last = words.len() - 1;
        words
            .iter()
            .enumerate()
            .map(|(i, w)| {
                if i == last {
                    format!("{name}:{w}*")
                } else {
                    format!("{name}:{w}")
                }
            })
            .collect::<Vec<_>>()
            .join(" AND ")
    };
    Ok(format!(
        "({}) OR ({})",
        field("scientific"),
        field("common")
    ))
}

pub async fn taxonomy_search(text: String) -> Result<Vec<Taxon>, String> {
    let query = taxonomy_query(&text)?;
    let client = client()?;
    let response = get(
        &client,
        url(
            "/taxonomy/search",
            &[
                ("query", query),
                (
                    "fields",
                    "id,scientific_name,common_name,rank,statistics".into(),
                ),
                ("size", "50".into()),
                ("format", "json".into()),
            ],
        )?,
    )
    .await?;
    let body: Value = response
        .json()
        .await
        .map_err(|_| "UniProt sent an unreadable answer.".to_string())?;
    let mut taxa: Vec<Taxon> = body
        .get("results")
        .and_then(Value::as_array)
        .map(|items| items.iter().filter_map(parse_taxon).collect())
        .unwrap_or_default();
    // Species and strains before broader groups (a genus includes every species below it),
    // then organisms with many reviewed proteins: those are what people analyse.
    taxa.sort_by(|a, b| {
        broad_rank(&a.rank)
            .cmp(&broad_rank(&b.rank))
            .then(b.reviewed.cmp(&a.reviewed))
            .then(b.unreviewed.cmp(&a.unreviewed))
    });
    taxa.truncate(12);
    Ok(taxa)
}

fn broad_rank(rank: &str) -> bool {
    !matches!(
        rank.to_ascii_lowercase().as_str(),
        "species"
            | "subspecies"
            | "strain"
            | "varietas"
            | "isolate"
            | "serotype"
            | "forma"
            | "no rank"
            | ""
    )
}

fn parse_taxon(item: &Value) -> Option<Taxon> {
    let stats = item.get("statistics");
    let count = |key: &str| {
        stats
            .and_then(|s| s.get(key))
            .and_then(Value::as_u64)
            .unwrap_or(0)
    };
    Some(Taxon {
        taxon_id: u32::try_from(item.get("taxonId")?.as_u64()?).ok()?,
        scientific_name: item.get("scientificName")?.as_str()?.to_string(),
        common_name: item
            .get("commonName")
            .and_then(Value::as_str)
            .map(str::to_string),
        rank: item
            .get("rank")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string(),
        reviewed: count("reviewedProteinCount"),
        unreviewed: count("unreviewedProteinCount"),
    })
}

fn check_options(options: &FastaOptions) -> Result<(), String> {
    if options.organisms.is_empty() {
        return Err("Choose at least one organism.".into());
    }
    if options.organisms.len() > MAX_ORGANISMS {
        return Err(format!("Choose at most {MAX_ORGANISMS} organisms."));
    }
    if options
        .organisms
        .iter()
        .any(|o| o.taxon_id == 0 || o.name.len() > 200)
    {
        return Err("Invalid organism.".into());
    }
    Ok(())
}

fn stream_params(query: String, isoforms: bool) -> Vec<(&'static str, String)> {
    let mut params = vec![("query", query), ("format", "fasta".into())];
    if isoforms {
        params.push(("includeIsoform", "true".into()));
    }
    params
}

async fn count(client: &Client, query: String, isoforms: bool) -> Result<(u64, String), String> {
    let mut params = stream_params(query, isoforms);
    params.push(("size", "0".into()));
    let response = get(client, url("/uniprotkb/search", &params)?).await?;
    let total = header(&response, "x-total-results")
        .parse::<u64>()
        .unwrap_or(0);
    Ok((total, header(&response, "x-uniprot-release")))
}

/// Number of proteins each organism adds with the chosen options, before downloading.
pub async fn fasta_counts(options: FastaOptions) -> Result<FastaCounts, String> {
    check_options(&options)?;
    let client = client()?;
    let mut organisms = Vec::new();
    let mut release = String::new();
    for organism in &options.organisms {
        let (proteins, r) = count(
            &client,
            organism_query(organism.taxon_id, options.reviewed_only),
            options.isoforms,
        )
        .await?;
        release = r;
        organisms.push(OrganismCount {
            taxon_id: organism.taxon_id,
            proteins,
        });
    }
    let contaminants = if options.contaminants {
        contaminant_accessions().len()
    } else {
        0
    };
    Ok(FastaCounts {
        organisms,
        contaminants,
        release,
    })
}

/// Splits streamed FASTA text into records.
#[derive(Default)]
pub struct FastaReader {
    pending: Vec<u8>,
    header: Option<String>,
    sequence: String,
}

pub struct FastaRecord {
    pub header: String,
    pub sequence: String,
}

impl FastaReader {
    pub fn push(&mut self, chunk: &[u8], records: &mut Vec<FastaRecord>) {
        self.pending.extend_from_slice(chunk);
        let mut start = 0;
        while let Some(offset) = self.pending[start..].iter().position(|&b| b == b'\n') {
            let line = String::from_utf8_lossy(&self.pending[start..start + offset]).into_owned();
            self.line(line.trim_end_matches('\r'), records);
            start += offset + 1;
        }
        self.pending.drain(..start);
    }

    pub fn finish(&mut self, records: &mut Vec<FastaRecord>) {
        if !self.pending.is_empty() {
            let line = String::from_utf8_lossy(&std::mem::take(&mut self.pending)).into_owned();
            self.line(line.trim_end_matches('\r'), records);
        }
        self.flush(records);
    }

    fn line(&mut self, line: &str, records: &mut Vec<FastaRecord>) {
        if let Some(header) = line.strip_prefix('>') {
            self.flush(records);
            self.header = Some(header.trim().to_string());
        } else if self.header.is_some() {
            self.sequence
                .extend(line.chars().filter(|c| !c.is_whitespace()));
        }
    }

    fn flush(&mut self, records: &mut Vec<FastaRecord>) {
        if let Some(header) = self.header.take() {
            records.push(FastaRecord {
                header,
                sequence: std::mem::take(&mut self.sequence),
            });
        }
    }
}

/// `sp|P31946-2|1433B_HUMAN ...` -> `P31946-2`.
pub fn accession(header: &str) -> &str {
    let first = header.split_whitespace().next().unwrap_or("");
    first.split('|').nth(1).unwrap_or(first)
}

/// Marks a contaminant: `sp|P00761|TRYP_PIG ...` -> `sp|Cont_P00761|TRYP_PIG ...`.
pub fn contaminant_header(header: &str) -> String {
    let mut parts = header.splitn(3, '|');
    match (parts.next(), parts.next(), parts.next()) {
        (Some(db), Some(acc), Some(rest)) => format!("{db}|Cont_{acc}|{rest}"),
        _ => format!("Cont_{header}"),
    }
}

fn sequence_hash(sequence: &str) -> u64 {
    let mut hasher = DefaultHasher::new();
    sequence.hash(&mut hasher);
    hasher.finish()
}

fn write_record(out: &mut impl Write, header: &str, sequence: &str) -> std::io::Result<()> {
    writeln!(out, ">{header}")?;
    for line in sequence.as_bytes().chunks(60) {
        out.write_all(line)?;
        out.write_all(b"\n")?;
    }
    Ok(())
}

fn slug(text: &str) -> String {
    let mut out = String::new();
    for c in text.chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c.to_ascii_lowercase());
        } else if !out.ends_with('-') && !out.is_empty() {
            out.push('-');
        }
    }
    out.trim_end_matches('-')
        .chars()
        .take(30)
        .collect::<String>()
        .trim_end_matches('-')
        .to_string()
}

/// For example `uniprot_human+yeast_reviewed_contaminants_irt_2026_04.fasta`.
pub fn fasta_file_name(options: &FastaOptions, release: &str) -> String {
    let organisms = if options.organisms.len() > 3 {
        format!("{}-organisms", options.organisms.len())
    } else {
        options
            .organisms
            .iter()
            .map(|o| match slug(&o.name) {
                s if s.is_empty() => o.taxon_id.to_string(),
                s => s,
            })
            .collect::<Vec<_>>()
            .join("+")
    };
    let mut name = format!(
        "uniprot_{organisms}_{}",
        if options.reviewed_only {
            "reviewed"
        } else {
            "all"
        }
    );
    if options.isoforms {
        name.push_str("_isoforms");
    }
    if options.contaminants {
        name.push_str("_contaminants");
    }
    if options.irt {
        name.push_str("_irt");
    }
    let release = slug(release).replace('-', "_");
    if !release.is_empty() {
        name.push('_');
        name.push_str(&release);
    }
    name + ".fasta"
}

struct Reporter<'a> {
    report: &'a mut (dyn FnMut(FastaProgress) + Send),
    last: Instant,
}

impl Reporter<'_> {
    fn send(&mut self, phase: &str, label: &str, done: u64, total: u64, force: bool) {
        if force || self.last.elapsed() >= Duration::from_millis(200) {
            self.last = Instant::now();
            (self.report)(FastaProgress {
                phase: phase.into(),
                label: label.into(),
                done,
                total,
            });
        }
    }
}

/// Downloads the database into `folder` and returns where it was written. The file appears only
/// when complete (written to `.part` first). Setting `cancel` stops the download.
pub async fn download_fasta(
    options: FastaOptions,
    folder: String,
    cancel: &AtomicBool,
    report: &mut (dyn FnMut(FastaProgress) + Send),
) -> Result<FastaDownloadResult, String> {
    check_options(&options)?;
    let folder = PathBuf::from(folder.trim());
    if !folder.is_absolute() {
        return Err("Choose a folder to save the FASTA file in.".into());
    }
    std::fs::create_dir_all(&folder)
        .map_err(|e| format!("Cannot create {}: {e}", folder.display()))?;
    let mut reporter = Reporter {
        report,
        last: Instant::now(),
    };
    let client = client()?;

    reporter.send(
        "counting",
        "Asking UniProt how many proteins match",
        0,
        0,
        true,
    );
    let mut counts = Vec::new();
    let mut release = String::new();
    for organism in &options.organisms {
        let (total, r) = count(
            &client,
            organism_query(organism.taxon_id, options.reviewed_only),
            options.isoforms,
        )
        .await?;
        if total == 0 {
            return Err(format!(
                "UniProt has no {}proteins for {} (taxonomy ID {}).{}",
                if options.reviewed_only {
                    "reviewed "
                } else {
                    ""
                },
                organism.name,
                organism.taxon_id,
                if options.reviewed_only {
                    " Turn off \"Reviewed only\" to include unreviewed proteins."
                } else {
                    ""
                }
            ));
        }
        release = r;
        counts.push(total);
    }
    let contaminants = if options.contaminants {
        contaminant_accessions()
    } else {
        Vec::new()
    };
    let expected = counts.iter().sum::<u64>();
    if expected > MAX_PROTEINS {
        return Err(format!(
            "That is {expected} proteins, more than the {MAX_PROTEINS} OpenDIA can sensibly search. Choose fewer or more specific organisms, or keep \"Reviewed only\" on."
        ));
    }
    let total = expected + contaminants.len() as u64;

    let path = folder.join(fasta_file_name(&options, &release));
    let partial = path.with_extension("fasta.part");
    let result = async {
        let file = std::fs::File::create(&partial)
            .map_err(|e| format!("Cannot write {}: {e}", partial.display()))?;
        let mut out = std::io::BufWriter::new(file);
        let io = |e: std::io::Error| format!("Cannot write the FASTA file: {e}");
        let mut accessions = HashSet::new();
        let mut sequences = HashSet::new();
        let mut done = 0u64;
        let mut proteins = 0u64;

        for organism in &options.organisms {
            let label = format!("Downloading {}", organism.name);
            reporter.send("proteins", &label, done, total, true);
            let query = stream_params(
                organism_query(organism.taxon_id, options.reviewed_only),
                options.isoforms,
            );
            let mut response = get(&client, url("/uniprotkb/stream", &query)?).await?;
            let mut reader = FastaReader::default();
            let mut records = Vec::new();
            loop {
                if cancel.load(Ordering::Relaxed) {
                    return Err("Download cancelled.".to_string());
                }
                let chunk = response.chunk().await.map_err(|_| {
                    "The download from UniProt was interrupted. Try again.".to_string()
                })?;
                match &chunk {
                    Some(bytes) => reader.push(bytes, &mut records),
                    None => reader.finish(&mut records),
                }
                for record in records.drain(..) {
                    done += 1;
                    // Overlapping organisms (a species and one of its strains) share entries.
                    if !accessions.insert(accession(&record.header).to_string()) {
                        continue;
                    }
                    sequences.insert(sequence_hash(&record.sequence));
                    write_record(&mut out, &record.header, &record.sequence).map_err(io)?;
                    proteins += 1;
                }
                reporter.send("proteins", &label, done, total, false);
                if chunk.is_none() {
                    break;
                }
            }
        }

        let mut added = 0u64;
        let mut skipped = 0u64;
        for batch in contaminants.chunks(CONTAMINANT_BATCH) {
            reporter.send(
                "contaminants",
                "Adding common contaminants",
                done,
                total,
                true,
            );
            if cancel.load(Ordering::Relaxed) {
                return Err("Download cancelled.".to_string());
            }
            let query = batch
                .iter()
                .map(|a| format!("accession:{a}"))
                .collect::<Vec<_>>()
                .join(" OR ");
            let text = get(
                &client,
                url("/uniprotkb/stream", &stream_params(query, false))?,
            )
            .await?
            .text()
            .await
            .map_err(|_| "The download from UniProt was interrupted. Try again.".to_string())?;
            let mut reader = FastaReader::default();
            let mut records = Vec::new();
            reader.push(text.as_bytes(), &mut records);
            reader.finish(&mut records);
            done += batch.len() as u64;
            for record in records {
                // A contaminant that is also a protein of the sample (human keratins in a human
                // database) stays a normal protein instead of appearing twice.
                if !sequences.insert(sequence_hash(&record.sequence)) {
                    skipped += 1;
                    continue;
                }
                write_record(
                    &mut out,
                    &contaminant_header(&record.header),
                    &record.sequence,
                )
                .map_err(io)?;
                added += 1;
            }
        }

        if options.irt {
            write_record(&mut out, IRT_HEADER, &IRT_PEPTIDES.concat()).map_err(io)?;
        }
        reporter.send("finishing", "Saving", total, total, true);
        out.flush().map_err(io)?;
        drop(out);
        std::fs::rename(&partial, &path)
            .map_err(|e| format!("Cannot save {}: {e}", path.display()))?;
        let bytes = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        write_provenance(&path, &options, &release, proteins, added, skipped);
        Ok(FastaDownloadResult {
            path: path.to_string_lossy().into_owned(),
            proteins,
            contaminants: added,
            contaminants_skipped: skipped,
            irt: options.irt,
            release: release.clone(),
            bytes,
        })
    }
    .await;
    if result.is_err() {
        let _ = std::fs::remove_file(&partial);
    }
    result
}

/// What was downloaded, next to the FASTA, for methods sections and reproducibility.
fn write_provenance(
    path: &Path,
    options: &FastaOptions,
    release: &str,
    proteins: u64,
    contaminants: u64,
    skipped: u64,
) {
    let seconds = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let info = serde_json::json!({
        "source": "UniProtKB",
        "release": release,
        "downloadedAtUnixSeconds": seconds,
        "organisms": options.organisms.iter().map(|o| serde_json::json!({
            "name": o.name, "taxonId": o.taxon_id,
            "query": organism_query(o.taxon_id, options.reviewed_only),
        })).collect::<Vec<_>>(),
        "reviewedOnly": options.reviewed_only,
        "isoforms": options.isoforms,
        "proteins": proteins,
        "contaminants": if options.contaminants { serde_json::json!({
            "source": "Frankenfield et al., J. Proteome Res. 2022, https://doi.org/10.1021/acs.jproteome.2c00145",
            "accessionPrefix": "Cont_",
            "added": contaminants,
            "alreadyInDatabase": skipped,
        }) } else { Value::Null },
        "irtPeptides": if options.irt { serde_json::json!(IRT_PEPTIDES) } else { Value::Null },
    });
    let sidecar = path.with_extension("fasta.json");
    let _ = std::fs::write(
        sidecar,
        serde_json::to_vec_pretty(&info).unwrap_or_default(),
    );
}

/// Where downloaded databases go unless the user picks another folder.
pub fn default_fasta_folder() -> String {
    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    home.join("OpenDIA-databases")
        .to_string_lossy()
        .into_owned()
}

/// Desktop app: one download at a time, cancellable from the UI.
#[derive(Default)]
pub struct FastaDownloadState {
    running: AtomicBool,
    cancel: std::sync::Arc<AtomicBool>,
}

#[tauri::command]
pub async fn uniprot_taxonomy_search(query: String) -> Result<Vec<Taxon>, String> {
    taxonomy_search(query).await
}

#[tauri::command]
pub async fn uniprot_fasta_counts(options: FastaOptions) -> Result<FastaCounts, String> {
    fasta_counts(options).await
}

#[tauri::command]
pub fn uniprot_default_folder() -> String {
    default_fasta_folder()
}

/// Progress goes to the `fasta-download-progress` event.
#[tauri::command]
pub async fn uniprot_fasta_download(
    app: tauri::AppHandle,
    state: tauri::State<'_, FastaDownloadState>,
    options: FastaOptions,
    folder: String,
) -> Result<FastaDownloadResult, String> {
    use tauri::Emitter;
    if state.running.swap(true, Ordering::SeqCst) {
        return Err("A FASTA download is already running.".into());
    }
    state.cancel.store(false, Ordering::SeqCst);
    let cancel = state.cancel.clone();
    let mut report = move |progress: FastaProgress| {
        let _ = app.emit("fasta-download-progress", progress);
    };
    let result = download_fasta(options, folder, &cancel, &mut report).await;
    state.running.store(false, Ordering::SeqCst);
    result
}

#[tauri::command]
pub fn uniprot_fasta_cancel(state: tauri::State<'_, FastaDownloadState>) {
    state.cancel.store(true, Ordering::SeqCst);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn options(names: &[&str]) -> FastaOptions {
        FastaOptions {
            organisms: names
                .iter()
                .enumerate()
                .map(|(i, n)| Organism {
                    taxon_id: 9606 + i as u32,
                    name: n.to_string(),
                })
                .collect(),
            reviewed_only: true,
            isoforms: false,
            contaminants: true,
            irt: true,
        }
    }

    #[test]
    fn reads_fasta_split_across_chunks() {
        let mut reader = FastaReader::default();
        let mut records = Vec::new();
        for chunk in [
            ">sp|P1|A_HUMAN One\nMKT",
            "LL\r\nAA\n>sp|P2-2|B_",
            "HUMAN Two\nGG",
        ] {
            reader.push(chunk.as_bytes(), &mut records);
        }
        reader.finish(&mut records);
        assert_eq!(records.len(), 2);
        assert_eq!(records[0].header, "sp|P1|A_HUMAN One");
        assert_eq!(records[0].sequence, "MKTLLAA");
        assert_eq!(accession(&records[1].header), "P2-2");
        assert_eq!(records[1].sequence, "GG");
    }

    #[test]
    fn marks_contaminants() {
        assert_eq!(
            contaminant_header("sp|P00761|TRYP_PIG Trypsin OS=Sus scrofa"),
            "sp|Cont_P00761|TRYP_PIG Trypsin OS=Sus scrofa"
        );
        assert_eq!(contaminant_header("custom"), "Cont_custom");
        let list = contaminant_accessions();
        assert_eq!(list.len(), 379);
        assert!(list.contains(&"P00761"));
    }

    #[test]
    fn irt_digest_gives_the_kit_peptides() {
        let protein = IRT_PEPTIDES.concat();
        let mut peptides = Vec::new();
        let mut start = 0;
        let bytes = protein.as_bytes();
        for i in 0..bytes.len() {
            if matches!(bytes[i], b'K' | b'R') && bytes.get(i + 1) != Some(&b'P') {
                peptides.push(&protein[start..=i]);
                start = i + 1;
            }
        }
        assert_eq!(peptides, IRT_PEPTIDES);
    }

    #[test]
    fn builds_queries_and_names() {
        assert_eq!(
            organism_query(9606, true),
            "(taxonomy_id:9606) AND (reviewed:true)"
        );
        assert_eq!(organism_query(559292, false), "(taxonomy_id:559292)");
        assert_eq!(taxonomy_query(" 9606 ").unwrap(), "tax_id:9606");
        assert_eq!(
            taxonomy_query("Fruit fly").unwrap(),
            "(scientific:fruit AND scientific:fly*) OR (common:fruit AND common:fly*)"
        );
        assert_eq!(
            taxonomy_query("e. coli)").unwrap(),
            "(scientific:e AND scientific:coli*) OR (common:e AND common:coli*)"
        );
        assert!(taxonomy_query("  ").is_err());
        assert!(taxonomy_query("()").is_err());
        assert_eq!(
            fasta_file_name(&options(&["Human", "Yeast (S288c)"]), "2026_04"),
            "uniprot_human+yeast-s288c_reviewed_contaminants_irt_2026_04.fasta"
        );
        let mut many = options(&["a", "b", "c", "d"]);
        many.reviewed_only = false;
        many.isoforms = true;
        many.contaminants = false;
        many.irt = false;
        assert_eq!(
            fasta_file_name(&many, ""),
            "uniprot_4-organisms_all_isoforms.fasta"
        );
    }

    #[test]
    fn rejects_bad_options() {
        assert!(check_options(&options(&[])).is_err());
        assert!(check_options(&options(&["x"; 21])).is_err());
        assert!(check_options(&options(&["Human"])).is_ok());
    }

    #[test]
    fn refuses_relative_folders() {
        let cancel = AtomicBool::new(false);
        let mut report = |_: FastaProgress| {};
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let error = runtime
            .block_on(download_fasta(
                options(&["Human"]),
                "relative/dir".into(),
                &cancel,
                &mut report,
            ))
            .unwrap_err();
        assert!(error.contains("folder"));
    }
}
