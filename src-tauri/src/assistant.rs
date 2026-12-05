//! Ollama model discovery and explicit model download on the fixed loopback API.
//! The chat itself lives in `assistant_agent`.
use crate::assistant_agent::valid_ollama_model;
use reqwest::{redirect::Policy, Client};
use serde_json::{json, Value};
use std::time::Duration;

// Ollama discovery and explicit model download are confined to the fixed loopback API.
fn parse_model_names(body: &[u8]) -> Result<Vec<String>, String> {
    let payload: Value =
        serde_json::from_slice(body).map_err(|_| "Ollama returned invalid model metadata.")?;
    let entries = payload
        .get("models")
        .and_then(Value::as_array)
        .ok_or("Ollama model list does not contain models.")?;
    let mut names: Vec<String> = entries
        .iter()
        .filter_map(|entry| {
            entry
                .get("name")
                .and_then(Value::as_str)
                .filter(|name| valid_ollama_model(name))
                .map(str::to_owned)
        })
        .take(500)
        .collect();
    names.sort();
    names.dedup();
    Ok(names)
}

#[tauri::command]
pub async fn assistant_ollama_models() -> Result<Vec<String>, String> {
    let client = Client::builder()
        .no_proxy()
        .redirect(Policy::none())
        .timeout(Duration::from_secs(8))
        .build()
        .map_err(|_| "Cannot open Ollama connection.")?;
    let response = client
        .get("http://127.0.0.1:11434/api/tags")
        .send()
        .await
        .map_err(|_| "Ollama is not reachable at 127.0.0.1:11434.")?;
    if !response.status().is_success() {
        return Err(format!(
            "Ollama model listing returned HTTP {}.",
            response.status()
        ));
    }
    let body = response
        .bytes()
        .await
        .map_err(|_| "Cannot read Ollama model list.")?;
    if body.len() > 256 * 1024 {
        return Err("Ollama model list exceeds size limit.".into());
    }
    parse_model_names(&body)
}

#[tauri::command]
pub async fn assistant_ollama_pull(model: String) -> Result<(), String> {
    if !valid_ollama_model(&model) {
        return Err("Enter a valid Ollama model name.".into());
    }
    // Only the user's explicit Download action reaches the daemon. It performs the actual pull.
    let client = Client::builder()
        .no_proxy()
        .redirect(Policy::none())
        .timeout(Duration::from_secs(3600))
        .build()
        .map_err(|_| "Cannot initialize Ollama download.")?;
    let response = client
        .post("http://127.0.0.1:11434/api/pull")
        .json(&json!({"name":model,"stream":false}))
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() {
                String::from("Ollama download exceeded 60 minutes.")
            } else {
                String::from("Cannot reach Ollama to download the model.")
            }
        })?;
    if !response.status().is_success() {
        return Err(format!(
            "Ollama model download returned HTTP {}.",
            response.status()
        ));
    }
    let body = response
        .bytes()
        .await
        .map_err(|_| "Cannot read Ollama download result.")?;
    if body.len() > 64 * 1024 {
        return Err("Ollama download response exceeded limit.".into());
    }
    let reply: Value =
        serde_json::from_slice(&body).map_err(|_| "Ollama download returned invalid JSON.")?;
    if reply.get("status").and_then(Value::as_str) != Some("success") {
        return Err(format!(
            "Ollama did not confirm success: {}",
            reply
                .get("error")
                .and_then(Value::as_str)
                .unwrap_or("unknown status")
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn model_metadata_parsing_and_download_names_are_bounded() {
        let models = parse_model_names(
            br#"{"models":[{"name":"qwen2.5:7b"},{"name":"gemma3:4b"},{"name":"../../bad?name"}]}"#,
        )
        .unwrap();
        assert_eq!(models, vec!["gemma3:4b", "qwen2.5:7b"]);
        assert!(!valid_ollama_model("../outside"));
        assert!(!valid_ollama_model("x\nInjected"));
        assert!(valid_ollama_model("someorg/model:latest"));
    }
}
