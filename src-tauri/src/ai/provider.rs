//! AI provider trait + implementations. HTTP is blocking (ureq) and always
//! called from Tauri command handlers / background threads, never the UI loop.

use std::time::Duration;

use serde_json::{json, Value};

pub trait AiProvider {
    fn id(&self) -> &str;
    fn is_local(&self) -> bool;
    fn embed(&self, texts: &[String]) -> Result<Vec<Vec<f32>>, String>;
    fn complete_json(&self, system: &str, user: &str) -> Result<Value, String>;
}

/// Default provider: never touches the network.
pub struct NoopProvider;

const NOOP_MSG: &str = "AI is disabled. Enable a provider in Settings.";

impl AiProvider for NoopProvider {
    fn id(&self) -> &str {
        "none"
    }
    fn is_local(&self) -> bool {
        false
    }
    fn embed(&self, _texts: &[String]) -> Result<Vec<Vec<f32>>, String> {
        Err(NOOP_MSG.to_string())
    }
    fn complete_json(&self, _system: &str, _user: &str) -> Result<Value, String> {
        Err(NOOP_MSG.to_string())
    }
}

/// OpenAI-compatible chat/embeddings provider (works with OpenAI, Ollama,
/// LM Studio, OpenRouter and any compatible gateway).
pub struct OpenAiCompatibleProvider {
    id: String,
    endpoint: String,
    model: String,
    api_key: Option<String>,
    local: bool,
}

impl OpenAiCompatibleProvider {
    pub fn new(
        id: &str,
        endpoint: &str,
        model: &str,
        api_key: Option<String>,
        local: bool,
    ) -> Self {
        OpenAiCompatibleProvider {
            id: id.to_string(),
            endpoint: endpoint.trim_end_matches('/').to_string(),
            model: model.to_string(),
            api_key: api_key.filter(|k| !k.trim().is_empty()),
            local,
        }
    }

    fn request(&self) -> ureq::Request {
        ureq::post(&format!("{}/chat/completions", self.endpoint))
            .timeout(Duration::from_secs(60))
            .set("Content-Type", "application/json")
    }

    fn auth_request(&self, req: ureq::Request) -> ureq::Request {
        match &self.api_key {
            Some(key) => req.set("Authorization", &format!("Bearer {}", key)),
            None => req,
        }
    }
}

fn strip_code_fence(content: &str) -> String {
    let t = content.trim();
    let t = t
        .strip_prefix("```json")
        .or_else(|| t.strip_prefix("```"))
        .unwrap_or(t);
    let t = t.strip_suffix("```").unwrap_or(t);
    t.trim().to_string()
}

impl AiProvider for OpenAiCompatibleProvider {
    fn id(&self) -> &str {
        &self.id
    }

    fn is_local(&self) -> bool {
        self.local
    }

    fn embed(&self, texts: &[String]) -> Result<Vec<Vec<f32>>, String> {
        let url = format!("{}/embeddings", self.endpoint);
        let body = json!({ "model": self.model, "input": texts });
        let req = self.auth_request(ureq::post(&url).timeout(Duration::from_secs(60)));
        let resp = req
            .send_json(body)
            .map_err(|e| format!("Embedding request failed: {}", e))?;
        let value: Value = resp
            .into_json()
            .map_err(|e| format!("Embedding response was not JSON: {}", e))?;
        let data = value["data"]
            .as_array()
            .ok_or_else(|| "Embedding response missing data.".to_string())?;
        let mut out = Vec::new();
        for item in data {
            let arr = item["embedding"]
                .as_array()
                .ok_or_else(|| "Embedding item missing vector.".to_string())?;
            let vec: Vec<f32> = arr
                .iter()
                .filter_map(|v| v.as_f64().map(|f| f as f32))
                .collect();
            out.push(vec);
        }
        Ok(out)
    }

    fn complete_json(&self, system: &str, user: &str) -> Result<Value, String> {
        let body = json!({
            "model": self.model,
            "temperature": 0.2,
            "response_format": { "type": "json_object" },
            "messages": [
                { "role": "system", "content": system },
                { "role": "user", "content": user }
            ]
        });
        let resp = self
            .auth_request(self.request())
            .send_json(body)
            .map_err(|e| match e {
                // Surface the provider's own error message (bad model, quota, key)
                // instead of a bare status code.
                ureq::Error::Status(code, response) => {
                    let detail = response.into_string().unwrap_or_default();
                    let detail = detail.trim().chars().take(400).collect::<String>();
                    format!("AI request failed (HTTP {}): {}", code, detail)
                }
                other => format!("AI request failed: {}", other),
            })?;
        let value: Value = resp
            .into_json()
            .map_err(|e| format!("AI response was not JSON: {}", e))?;
        let content = value["choices"][0]["message"]["content"]
            .as_str()
            .ok_or_else(|| "AI response missing message content.".to_string())?;
        let cleaned = strip_code_fence(content);
        serde_json::from_str(&cleaned).map_err(|e| format!("AI did not return valid JSON: {}", e))
    }
}
