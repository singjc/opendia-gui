//! Opt-in annotations from fixed public scientific endpoints.
//! No arbitrary URL fetching, search engine, raw-file access, or model-driven actions.
use reqwest::{redirect::Policy, Client, Url};
use serde::Serialize;
use serde_json::Value;
use std::time::Duration;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BiologyEvidence {
    pub text: String,
    pub source_urls: Vec<String>,
}

fn valid_identifier(value: &str) -> bool {
    // Fixed lookup services accept a limited accession/gene-symbol alphabet.
    !value.is_empty()
        && value.len() <= 20
        && value.as_bytes()[0].is_ascii_alphanumeric()
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
}

fn checked_identifiers(input: &str, mode: &str) -> Result<Vec<String>, String> {
    let values: Vec<String> = input
        .split([',', ';', '\n', '\r', ' ', '\t'])
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .collect();
    let max = if mode == "uniprot" { 1 } else { 10 };
    if values.is_empty() || values.len() > max || values.iter().any(|s| !valid_identifier(s)) {
        return Err(format!(
            "Enter 1–{max} valid protein accessions or gene symbols (letters, numbers, . _ -)."
        ));
    }
    if mode == "uniprot" {
        let accession = &values[0];
        // UniProtKB accession, not an unrestricted search string.
        let len = accession.len();
        if !matches!(len, 6 | 10)
            || !accession
                .bytes()
                .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit())
        {
            return Err(
                "UniProt annotation requires a 6- or 10-character uppercase accession.".into(),
            );
        }
    }
    Ok(values)
}

fn field<'a>(v: &'a Value, path: &[&str]) -> Option<&'a str> {
    path.iter()
        .try_fold(v, |acc, key| acc.get(*key))
        .and_then(Value::as_str)
}

async fn load_fixed_json(url: Url) -> Result<Value, String> {
    let client = Client::builder()
        .redirect(Policy::none())
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(25))
        .build()
        .map_err(|_| "Cannot initialize biology lookup client.")?;
    let mut response = client
        .get(url)
        .header("Accept", "application/json")
        .header(
            "User-Agent",
            "OpenDIA-GUI/0.1 (scientific annotation lookup)",
        )
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() {
                "Scientific lookup timed out after 25 seconds.".to_string()
            } else {
                "Unable to contact the selected scientific database.".to_string()
            }
        })?;
    if !response.status().is_success() {
        return Err(format!(
            "Scientific database returned HTTP {}.",
            response.status().as_u16()
        ));
    }
    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "Scientific database response interrupted.")?
    {
        if body.len() + chunk.len() > 256 * 1024 {
            return Err("Scientific response exceeded 256 KiB limit.".into());
        }
        body.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&body).map_err(|_| "Scientific database returned invalid JSON.".into())
}

fn uniprot_evidence(accession: &str, response: &Value) -> BiologyEvidence {
    let primary = field(response, &["primaryAccession"]).unwrap_or(accession);
    let name = field(
        response,
        &["proteinDescription", "recommendedName", "fullName", "value"],
    )
    .or_else(|| {
        field(
            response,
            &[
                "proteinDescription",
                "submissionNames",
                "0",
                "fullName",
                "value",
            ],
        )
    })
    .unwrap_or("Not provided");
    let organism = field(response, &["organism", "scientificName"]).unwrap_or("Not provided");
    let gene = response
        .get("genes")
        .and_then(Value::as_array)
        .and_then(|xs| xs.first())
        .and_then(|g| field(g, &["geneName", "value"]))
        .unwrap_or("Not provided");
    let function = response
        .get("comments")
        .and_then(Value::as_array)
        .and_then(|cs| {
            cs.iter()
                .find(|c| field(c, &["commentType"]) == Some("FUNCTION"))
        })
        .and_then(|c| c.get("texts"))
        .and_then(Value::as_array)
        .and_then(|xs| xs.first())
        .and_then(|x| field(x, &["value"]))
        .unwrap_or("No function annotation in the returned entry");
    let source = format!("https://www.uniprot.org/uniprotkb/{accession}/entry");
    BiologyEvidence {
        text: format!("UNIPROT ANNOTATION (independent public database; not evidence of detection or protein-level FDR)\nAccession: {primary}\nName: {name}\nGene: {gene}\nOrganism: {organism}\nAnnotated function: {}\nSource: {source}", function.chars().take(1700).collect::<String>()),
        source_urls: vec![source],
    }
}

fn string_evidence(
    identifiers: &[String],
    species: u32,
    response: &Value,
    partners: bool,
) -> BiologyEvidence {
    let mut lines = vec![format!(
        "STRING v12 functional ASSOCIATIONS (predicted and/or evidence-supported, NOT necessarily physical binding; species taxon {species})."),
        format!("Requested identifiers: {}", identifiers.join(", ")),
        if partners { "Mode: interaction partners of the requested protein (external proteins may appear).".into() }
        else { "Mode: network among the requested protein set, without adding new nodes.".into() },
    ];
    if let Some(edges) = response.as_array() {
        for edge in edges.iter().take(25) {
            let left = field(edge, &["preferredName_A"]).unwrap_or("unknown");
            let right = field(edge, &["preferredName_B"]).unwrap_or("unknown");
            let score = edge.get("score").and_then(Value::as_f64);
            lines.push(format!(
                "{} — {}: combined association score {}",
                left,
                right,
                score
                    .map(|s| format!("{s:.3}"))
                    .unwrap_or_else(|| "unavailable".into())
            ));
        }
        lines.push(format!("Returned edges: {} (displaying up to 25); scores describe STRING association confidence, not DIA FDR.", edges.len()));
        if edges.is_empty() {
            lines.push("No edges returned for this query; this does not establish biological absence of interactions.".into());
        }
    } else {
        lines.push("No interpretable interaction list returned.".into());
    }
    let source = "https://string-db.org".to_owned();
    lines.push(format!(
        "Source: {source}; see STRING for evidence channels and network details."
    ));
    BiologyEvidence {
        text: lines.join("\n"),
        source_urls: vec![source],
    }
}

/// UniProt or STRING evidence for the assistant's `protein_info` tool.
pub async fn assistant_biology_lookup(
    mode: String,
    identifiers: String,
    species: Option<u32>,
) -> Result<BiologyEvidence, String> {
    if !matches!(mode.as_str(), "uniprot" | "string") {
        return Err("Unsupported scientific lookup.".into());
    }
    let ids = checked_identifiers(&identifiers, &mode)?;
    if mode == "uniprot" {
        let mut url = Url::parse("https://rest.uniprot.org/uniprotkb/").expect("valid fixed host");
        url.path_segments_mut()
            .map_err(|_| "Invalid UniProt URL")?
            .push(&format!("{}.json", ids[0]));
        let response = load_fixed_json(url).await?;
        return Ok(uniprot_evidence(&ids[0], &response));
    }
    let species = species.ok_or("Specify the NCBI taxonomy ID before a STRING lookup.")?;
    if species == 0 || species > 100_000_000 {
        return Err("Invalid taxonomy ID.".into());
    }
    let partners = ids.len() == 1;
    let url_text = if partners {
        "https://string-db.org/api/json/interaction_partners"
    } else {
        "https://string-db.org/api/json/network"
    };
    let mut url = Url::parse(url_text).expect("valid fixed host");
    {
        let mut q = url.query_pairs_mut();
        q.append_pair("identifiers", &ids.join("\r"))
            .append_pair("species", &species.to_string())
            .append_pair("required_score", "400")
            .append_pair("network_type", "functional")
            .append_pair("caller_identity", "OpenDIA-GUI");
        if partners {
            q.append_pair("limit", "10");
        } else {
            q.append_pair("add_nodes", "0");
        }
    }
    let request_url = url.to_string();
    let response = load_fixed_json(url).await?;
    let mut evidence = string_evidence(&ids, species, &response, partners);
    evidence.source_urls = vec![request_url];
    Ok(evidence)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_bounded_accessions_and_identifiers_are_accepted() {
        assert_eq!(
            checked_identifiers("A0AVT1", "uniprot").unwrap(),
            vec!["A0AVT1"]
        );
        assert!(checked_identifiers("A0AVT1/../../", "uniprot").is_err());
        assert!(checked_identifiers("A0AVT1, P05067", "uniprot").is_err());
        assert_eq!(
            checked_identifiers("A0AVT1, P05067", "string")
                .unwrap()
                .len(),
            2
        );
        assert!(checked_identifiers(&vec!["P05067"; 11].join(","), "string").is_err());
        assert!(!valid_identifier("x&species=1"));
    }
    #[test]
    fn annotated_function_and_associations_preserve_source_semantics() {
        let u: Value = serde_json::from_str(r#"{"primaryAccession":"A0AVT1","proteinDescription":{"recommendedName":{"fullName":{"value":"Example protein"}}},"comments":[{"commentType":"FUNCTION","texts":[{"value":"Test function"}]}]}"#).unwrap();
        let result = uniprot_evidence("A0AVT1", &u);
        assert!(result.text.contains("Test function"));
        assert!(result.text.contains("not evidence of detection"));
        let edges: Value = serde_json::from_str(
            r#"[{"preferredName_A":"AAA","preferredName_B":"BBB","score":0.76}]"#,
        )
        .unwrap();
        let result = string_evidence(&["AAA".into(), "BBB".into()], 9606, &edges, false);
        assert!(result.text.contains("0.760"));
        assert!(result.text.contains("NOT necessarily physical"));
    }
}
