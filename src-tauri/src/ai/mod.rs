//! AI service helpers: config storage, keyring integration, insights,
//! related files, hybrid semantic search and the grounded assistant.

pub mod assistant;
pub mod embeddings;
pub mod provider;

use std::collections::{HashMap, HashSet};

use rusqlite::{params, Connection};
use serde::Deserialize;
use serde_json::json;

use crate::db::{self, unix_ms, Db};
use crate::models::{
    AiConfig, AiStatus, AssistantAnswer, AssistantMessage, AssistantReply, AssistantSource,
    ContentHit, DocumentInsight, EmbeddingStatus, FsEntry, RelatedFile,
};
use crate::world;

use provider::{AiProvider, NoopProvider, OpenAiCompatibleProvider};

const KEYRING_SERVICE: &str = "filequest";
const KEYRING_USER: &str = "ai_api_key";
const ENV_API_KEY: &str = "FILEQUEST_AI_API_KEY";
const DEFAULT_LOCAL_ENDPOINT: &str = "http://localhost:11434/v1";
const DEFAULT_LOCAL_MODEL: &str = "llama3.2";
const DEFAULT_CLOUD_ENDPOINT: &str = "https://api.openai.com/v1";
const DEFAULT_CLOUD_MODEL: &str = "gpt-4o-mini";
// Google Gemini "AI API" is OpenAI-compatible at this endpoint (Bearer API key).
const DEFAULT_GOOGLE_ENDPOINT: &str = "https://generativelanguage.googleapis.com/v1beta/openai";
const DEFAULT_GOOGLE_MODEL: &str = "gemini-3.5-flash-lite";

// ------------------------------------------------------------------ key storage

fn keyring_entry() -> Option<keyring::Entry> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).ok()
}

pub fn store_api_key(key: &str) -> Result<(), String> {
    let key = key.trim();
    if key.is_empty() {
        return Ok(());
    }
    match keyring_entry() {
        Some(entry) => entry
            .set_password(key)
            .map_err(|e| format!("Could not store API key in the system keyring: {}", e)),
        None => Err("System keyring is unavailable.".to_string()),
    }
}

pub fn load_api_key() -> Option<String> {
    if let Some(entry) = keyring_entry() {
        if let Ok(pw) = entry.get_password() {
            if !pw.trim().is_empty() {
                return Some(pw);
            }
        }
    }
    std::env::var(ENV_API_KEY)
        .ok()
        .filter(|k| !k.trim().is_empty())
}

pub fn has_api_key() -> bool {
    load_api_key().is_some()
}

pub fn clear_api_key() {
    if let Some(entry) = keyring_entry() {
        let _ = entry.delete_credential();
    }
}

// ------------------------------------------------------------------ config

#[derive(Debug, Clone)]
pub struct StoredAiConfig {
    pub enabled: bool,
    pub provider: String,
    pub endpoint: Option<String>,
    pub model: Option<String>,
    pub api_key: Option<String>,
}

pub fn read_config(db: &Db) -> Result<StoredAiConfig, String> {
    let enabled = db
        .get_state("ai_enabled")?
        .unwrap_or_else(|| "0".to_string())
        == "1";
    let provider = db
        .get_state("ai_provider")?
        .filter(|p| !p.is_empty())
        .unwrap_or_else(|| "none".to_string());
    let endpoint = db
        .get_state("ai_endpoint")?
        .filter(|e| !e.trim().is_empty());
    let mut model = db.get_state("ai_model")?.filter(|m| !m.trim().is_empty());
    // Google retired `gemini-2.5-flash` for new API keys (404 "no longer available").
    // Saved configs that still point at it transparently use the current default.
    if provider == "google" {
        if let Some(m) = model.as_deref() {
            if matches!(
                m,
                "gemini-2.5-flash" | "gemini-1.5-flash" | "gemini-1.5-pro"
            ) {
                model = Some(DEFAULT_GOOGLE_MODEL.to_string());
            }
        }
    }
    Ok(StoredAiConfig {
        enabled,
        provider,
        endpoint,
        model,
        api_key: load_api_key(),
    })
}

pub fn status_from_config(cfg: &StoredAiConfig) -> AiStatus {
    AiStatus {
        enabled: cfg.enabled,
        provider: cfg.provider.clone(),
        endpoint: cfg.endpoint.clone(),
        model: cfg.model.clone(),
        has_api_key: cfg.api_key.is_some(),
        connected: None,
        message: if cfg.enabled && cfg.provider != "none" {
            Some("Provider configured. Test the connection to verify.".to_string())
        } else {
            Some("AI is disabled.".to_string())
        },
    }
}

pub fn get_ai_status(db: &Db) -> Result<AiStatus, String> {
    let cfg = read_config(db)?;
    Ok(status_from_config(&cfg))
}

pub fn set_ai_config(db: &Db, config: &AiConfig) -> Result<AiStatus, String> {
    let provider = match config.provider.as_str() {
        "none" | "local" | "openai-compatible" | "google" => config.provider.clone(),
        other => return Err(format!("Unknown AI provider '{}'.", other)),
    };
    let enabled = config.enabled && provider != "none";
    db.set_state("ai_enabled", if enabled { "1" } else { "0" })?;
    db.set_state("ai_provider", &provider)?;
    db.set_state(
        "ai_endpoint",
        config.endpoint.as_deref().unwrap_or("").trim(),
    )?;
    db.set_state("ai_model", config.model.as_deref().unwrap_or("").trim())?;
    if let Some(key) = config.api_key.as_deref() {
        if !key.trim().is_empty() {
            store_api_key(key)?;
        }
    }
    get_ai_status(db)
}

/// Build the active provider (Noop when disabled / misconfigured).
pub fn build_provider(cfg: &StoredAiConfig) -> Box<dyn AiProvider> {
    if !cfg.enabled {
        return Box::new(NoopProvider);
    }
    match cfg.provider.as_str() {
        "local" => {
            let endpoint = cfg
                .endpoint
                .clone()
                .unwrap_or_else(|| DEFAULT_LOCAL_ENDPOINT.to_string());
            let model = cfg
                .model
                .clone()
                .unwrap_or_else(|| DEFAULT_LOCAL_MODEL.to_string());
            Box::new(OpenAiCompatibleProvider::new(
                "local", &endpoint, &model, None, true,
            ))
        }
        "openai-compatible" => {
            let endpoint = cfg
                .endpoint
                .clone()
                .unwrap_or_else(|| DEFAULT_CLOUD_ENDPOINT.to_string());
            let model = cfg
                .model
                .clone()
                .unwrap_or_else(|| DEFAULT_CLOUD_MODEL.to_string());
            Box::new(OpenAiCompatibleProvider::new(
                "openai-compatible",
                &endpoint,
                &model,
                cfg.api_key.clone(),
                false,
            ))
        }
        "google" => {
            let endpoint = cfg
                .endpoint
                .clone()
                .unwrap_or_else(|| DEFAULT_GOOGLE_ENDPOINT.to_string());
            let model = cfg
                .model
                .clone()
                .unwrap_or_else(|| DEFAULT_GOOGLE_MODEL.to_string());
            Box::new(OpenAiCompatibleProvider::new(
                "google",
                &endpoint,
                &model,
                cfg.api_key.clone(),
                false,
            ))
        }
        _ => Box::new(NoopProvider),
    }
}

pub fn is_ai_ready(cfg: &StoredAiConfig) -> bool {
    cfg.enabled && cfg.provider != "none"
}

pub fn test_ai_connection(db: &Db) -> Result<AiStatus, String> {
    let cfg = read_config(db)?;
    let mut status = status_from_config(&cfg);
    if !is_ai_ready(&cfg) {
        status.connected = Some(false);
        status.message = Some("AI is disabled. Enable a provider in Settings.".to_string());
        return Ok(status);
    }
    let provider = build_provider(&cfg);
    // Try embeddings first (cheapest), then fall back to a chat completion:
    // some gateways (e.g. Google's OpenAI-compatible endpoint) do not serve
    // embeddings for a chat model name.
    match provider.embed(&["connection test".to_string()]) {
        Ok(_) => {
            status.connected = Some(true);
            status.message = Some("Connected successfully.".to_string());
        }
        Err(embed_err) => match provider
            .complete_json("Reply with a JSON object only.", "Return {\"ok\": true}.")
        {
            Ok(_) => {
                status.connected = Some(true);
                status.message = Some("Connected successfully.".to_string());
            }
            Err(_) => {
                status.connected = Some(false);
                status.message = Some(embed_err);
            }
        },
    }
    Ok(status)
}

pub fn delete_ai_data(db: &Db) -> Result<(), String> {
    db.with_connection_mut(|conn| -> Result<(), String> {
        conn.execute("DELETE FROM document_classifications", [])
            .map_err(|e| format!("Could not delete classifications: {}", e))?;
        conn.execute("DELETE FROM virtual_collections", [])
            .map_err(|e| format!("Could not delete virtual collections: {}", e))?;
        conn.execute("DELETE FROM document_embeddings", [])
            .map_err(|e| format!("Could not delete embeddings: {}", e))?;
        conn.execute("DELETE FROM assistant_messages", [])
            .map_err(|e| format!("Could not delete assistant history: {}", e))?;
        conn.execute("DELETE FROM app_state WHERE key LIKE 'ai_%'", [])
            .map_err(|e| format!("Could not clear AI settings: {}", e))?;
        let _ = world::sync_overlay_conn(conn);
        Ok(())
    })?;
    clear_api_key();
    Ok(())
}

// ------------------------------------------------------------------ helpers

fn entry_by_id(db: &Db, entry_id: i64) -> Result<FsEntry, String> {
    db.get_entry(entry_id)?
        .ok_or_else(|| "The selected entry was not found.".to_string())
}

fn document_text(db: &Db, entry: &FsEntry) -> Result<String, String> {
    let cached: Option<String> = db.with_connection_mut(|conn| {
        let r = conn
            .query_row(
                "SELECT text FROM document_content WHERE entry_id = ?1",
                params![entry.id],
                |row| row.get::<_, Option<String>>(0),
            )
            .ok()
            .flatten();
        Ok(r)
    })?;
    if let Some(text) = cached {
        if !text.trim().is_empty() {
            return Ok(text);
        }
    }
    let ext = entry.extension.clone().unwrap_or_default().to_lowercase();
    // Shared extractor: PDF text layers (and OCR fallback), DOCX and plain text.
    let extracted = crate::extract::extract_text(std::path::Path::new(&entry.absolute_path), &ext)?;
    Ok(extracted.text)
}

#[derive(Debug, Deserialize)]
struct InsightJson {
    summary: String,
    #[serde(default)]
    doc_type: Option<String>,
    #[serde(default)]
    subject: Option<String>,
    #[serde(default)]
    topics: Vec<String>,
    #[serde(default)]
    key_points: Vec<String>,
}

pub fn get_document_insight(db: &Db, entry_id: i64) -> Result<Option<DocumentInsight>, String> {
    db.with_connection_mut(|conn| crate::content::get_insight_conn(conn, entry_id))
}

pub fn summarize_file(db: &Db, entry_id: i64) -> Result<DocumentInsight, String> {
    let cfg = read_config(db)?;
    if !is_ai_ready(&cfg) {
        return Err("AI is disabled. Enable a provider in Settings.".to_string());
    }
    let entry = entry_by_id(db, entry_id)?;
    if entry.entry_type != "file" {
        return Err("Only files can be summarized.".to_string());
    }
    let text = document_text(db, &entry)?;
    let snippet: String = text.chars().take(6000).collect();
    if snippet.trim().is_empty() {
        return Err("This file has no extractable text to summarize.".to_string());
    }
    let provider = build_provider(&cfg);
    let system = "You are a study assistant. Return STRICT JSON only with keys: \
summary (string), doc_type (string), subject (string), topics (array of up to 5 short strings), \
key_points (array of up to 5 short strings). Do not include any extra text.";
    let user = format!(
        "File name: {}\nFolder: {}\n\nContent:\n{}",
        entry.name, entry.relative_path, snippet
    );
    let value = provider.complete_json(system, &user)?;
    let parsed: InsightJson = serde_json::from_value(value)
        .map_err(|e| format!("AI returned an unexpected JSON shape: {}", e))?;
    if parsed.summary.trim().is_empty() {
        return Err("AI returned an empty summary.".to_string());
    }
    let insight = DocumentInsight {
        entry_id,
        summary: Some(parsed.summary.trim().to_string()),
        subject: parsed.subject.filter(|s| !s.trim().is_empty()),
        doc_type: parsed.doc_type.filter(|s| !s.trim().is_empty()),
        topics: parsed
            .topics
            .into_iter()
            .map(|t| t.trim().to_lowercase())
            .filter(|t| !t.is_empty())
            .take(5)
            .collect(),
        key_points: parsed
            .key_points
            .into_iter()
            .map(|k| k.trim().to_string())
            .filter(|k| !k.is_empty())
            .take(5)
            .collect(),
        provider: Some(provider.id().to_string()),
        generated_at: Some(unix_ms()),
    };
    // Persist only after full validation.
    db.with_connection_mut(|conn| crate::content::save_insight_conn(conn, &insight))?;
    Ok(insight)
}

// ------------------------------------------------------------------ related files

struct ClassificationRow {
    entry_id: i64,
    subject: Option<String>,
    topics: Vec<String>,
}

fn load_classifications(conn: &Connection) -> Result<Vec<ClassificationRow>, String> {
    let mut stmt = conn
        .prepare("SELECT entry_id, subject, topics_json FROM document_classifications")
        .map_err(|e| format!("Could not load classifications: {}", e))?;
    let rows = stmt
        .query_map([], |row| {
            let topics_json: Option<String> = row.get(2)?;
            Ok(ClassificationRow {
                entry_id: row.get(0)?,
                subject: row.get(1)?,
                topics: topics_json
                    .and_then(|j| serde_json::from_str(&j).ok())
                    .unwrap_or_default(),
            })
        })
        .map_err(|e| format!("Could not load classifications: {}", e))?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row.map_err(|e| format!("Could not read classification: {}", e))?);
    }
    Ok(out)
}

pub fn get_related_files(db: &Db, entry_id: i64, limit: u32) -> Result<Vec<RelatedFile>, String> {
    let limit = limit.clamp(1, 50) as usize;
    let target = entry_by_id(db, entry_id)?;
    if target.entry_type != "file" {
        return Err("Related files are only available for files.".to_string());
    }
    db.with_connection_mut(|conn| {
        let rows = load_classifications(conn)?;
        let target_row = rows.iter().find(|r| r.entry_id == entry_id);
        let target_topics: HashSet<String> = target_row
            .map(|r| r.topics.iter().map(|t| t.to_lowercase()).collect())
            .unwrap_or_default();
        let target_subject = target_row.and_then(|r| r.subject.clone());

        // FTS similarity: use target topics to find related chunks.
        let mut fts_boost: HashMap<i64, f64> = HashMap::new();
        for topic in target_topics.iter().take(5) {
            if let Ok(hits) = crate::content::search_content_conn(conn, topic, 20) {
                for hit in hits {
                    if hit.entry.id != entry_id {
                        *fts_boost.entry(hit.entry.id).or_insert(0.0) += 0.5;
                    }
                }
            }
        }

        let mut scored: Vec<(i64, f64, String)> = Vec::new();
        for row in &rows {
            if row.entry_id == entry_id {
                continue;
            }
            let mut score = 0.0;
            let mut reasons: Vec<String> = Vec::new();
            let shared: Vec<String> = row
                .topics
                .iter()
                .map(|t| t.to_lowercase())
                .filter(|t| target_topics.contains(t))
                .collect();
            if !shared.is_empty() {
                score += 2.0 * shared.len() as f64;
                reasons.push(format!("Shares topic: {}", shared.join(", ")));
            }
            if let (Some(ts), Some(rs)) = (&target_subject, &row.subject) {
                if !ts.is_empty() && ts.eq_ignore_ascii_case(rs) {
                    score += 2.0;
                    reasons.push(format!("Same subject: {}", rs));
                }
            }
            if let Some(b) = fts_boost.get(&row.entry_id) {
                score += b;
                reasons.push("Similar content".to_string());
            }
            if score > 0.0 {
                scored.push((row.entry_id, score, reasons.join("; ")));
            }
        }
        scored.sort_by(|a, b| {
            b.1.partial_cmp(&a.1)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| a.0.cmp(&b.0))
        });
        let mut out = Vec::new();
        for (id, score, reason) in scored.into_iter().take(limit) {
            if let Ok(Some(entry)) = db::get_entry_conn(conn, id) {
                out.push(RelatedFile {
                    entry,
                    score,
                    reason,
                });
            }
        }
        Ok(out)
    })
}

// ------------------------------------------------------------------ semantic search

/// Pragmatic hybrid semantic search: FTS results re-ranked by topic overlap.
/// Hybrid semantic search: FTS5 lexical candidates fused (RRF) with vector
/// embeddings when an embedding-capable provider is configured and indexed.
/// Falls back to a topic-re-ranked lexical search when embeddings are absent,
/// so search always works offline.
pub fn semantic_search(db: &Db, query: &str, limit: u32) -> Result<Vec<ContentHit>, String> {
    if limit == 0 {
        return Ok(Vec::new());
    }
    let limit = limit.clamp(1, 50);
    let cfg = read_config(db)?;

    // Genuine hybrid retrieval: query embedding is computed outside the DB lock,
    // then fused with FTS5 candidates via RRF inside it.
    let has_vec = db
        .with_connection_mut(|conn| Ok(embeddings::has_embeddings_conn(conn, &cfg)))
        .unwrap_or(false);
    if has_vec {
        let query_vec = embeddings::embed_query_text(&cfg, query);
        if query_vec.is_some() {
            if let Ok(hits) = db.with_connection_mut(|conn| {
                embeddings::hybrid_search_with_vec(conn, query, limit, &cfg, query_vec.as_deref())
            }) {
                if hits.iter().any(|h| h.source == "semantic") {
                    return Ok(hits);
                }
            }
        }
    }

    let query_terms: HashSet<String> = query
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.len() >= 3)
        .map(|w| w.to_lowercase())
        .collect();
    db.with_connection_mut(|conn| {
        let mut hits = crate::content::search_content_conn(conn, query, limit * 3)?;
        let rows = load_classifications(conn)?;
        let topics_by_entry: HashMap<i64, Vec<String>> =
            rows.into_iter().map(|r| (r.entry_id, r.topics)).collect();
        for hit in hits.iter_mut() {
            let overlap = topics_by_entry
                .get(&hit.entry.id)
                .map(|topics| {
                    topics
                        .iter()
                        .filter(|t| query_terms.contains(&t.to_lowercase()))
                        .count()
                })
                .unwrap_or(0);
            hit.score += overlap as f64 * 1.5;
            // Lexical results stay labelled "content" / "name": only real
            // vector matches are allowed to claim the "semantic" source tag.
        }
        hits.sort_by(|a, b| {
            b.score
                .partial_cmp(&a.score)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
        hits.truncate(limit as usize);
        Ok(hits)
    })
}

// ------------------------------------------------------------------ assistant turns

/// Multi-turn, persisted, source-grounded Archivist turn (works offline too).
pub fn ask_assistant_turn(db: &Db, question: &str) -> Result<AssistantReply, String> {
    assistant::ask_turn(db, question)
}

pub fn assistant_history(db: &Db) -> Result<Vec<AssistantMessage>, String> {
    assistant::history(db)
}

pub fn clear_assistant_history(db: &Db) -> Result<(), String> {
    assistant::clear_history(db)
}

// ------------------------------------------------------------------ embeddings

pub fn get_embedding_status(db: &Db) -> Result<EmbeddingStatus, String> {
    let cfg = read_config(db)?;
    db.with_connection_mut(|conn| embeddings::get_embedding_status_conn(conn, &cfg))
}

/// Background embedding index job entry point used by the command layer.
pub fn run_embedding_job(
    db: &Db,
    status: std::sync::Arc<std::sync::Mutex<EmbeddingStatus>>,
    cancel: std::sync::Arc<std::sync::atomic::AtomicBool>,
) {
    match read_config(db) {
        Ok(cfg) => embeddings::run_embedding_index(db, cfg, status, cancel),
        Err(e) => {
            if let Ok(mut s) = status.lock() {
                s.state = crate::models::EmbeddingState::Error;
                s.message = Some(e);
            }
        }
    }
}

// ------------------------------------------------------------------ assistant

pub fn ask_assistant(db: &Db, question: &str) -> Result<AssistantAnswer, String> {
    let cfg = read_config(db)?;
    if !is_ai_ready(&cfg) {
        return Err("AI is disabled. Enable a provider in Settings.".to_string());
    }
    let question = question.trim();
    if question.is_empty() {
        return Err("Please enter a question.".to_string());
    }
    let provider = build_provider(&cfg);

    let (hits, summaries, entries): (Vec<ContentHit>, Vec<(i64, String)>, HashMap<i64, FsEntry>) =
        db.with_connection_mut(|conn| {
            let hits = crate::content::search_content_conn(conn, question, 5)?;
            let mut stmt = conn
                .prepare(
                    "SELECT entry_id, summary FROM document_classifications
                     WHERE summary IS NOT NULL AND summary != ''
                     ORDER BY generated_at DESC LIMIT 12",
                )
                .map_err(|e| format!("Could not load summaries: {}", e))?;
            let rows = stmt
                .query_map([], |row| {
                    Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
                })
                .map_err(|e| format!("Could not load summaries: {}", e))?;
            let mut summaries = Vec::new();
            for row in rows {
                summaries.push(row.map_err(|e| format!("Could not read summary: {}", e))?);
            }
            let mut entries = HashMap::new();
            for hit in &hits {
                entries.insert(hit.entry.id, hit.entry.clone());
            }
            for (id, _) in &summaries {
                if !entries.contains_key(id) {
                    if let Ok(Some(e)) = db::get_entry_conn(conn, *id) {
                        entries.insert(*id, e);
                    }
                }
            }
            Ok((hits, summaries, entries))
        })?;

    let mut context = String::new();
    for hit in &hits {
        context.push_str(&format!(
            "[{}] {} ({})\n{}\n\n",
            hit.entry.id, hit.entry.name, hit.entry.relative_path, hit.snippet
        ));
    }
    for (id, summary) in summaries.iter().take(8) {
        context.push_str(&format!("[{}] summary: {}\n", id, summary));
    }
    if context.trim().is_empty() {
        return Err("No indexed content matches this question yet.".to_string());
    }

    let system = "You answer questions using ONLY the provided library excerpts. \
Return STRICT JSON only: {\"answer\": string, \"used_entry_ids\": array of numeric entry ids}. \
If the excerpts do not contain the answer, say so plainly and return an empty used_entry_ids array.";
    let user = format!("Question: {}\n\nLibrary excerpts:\n{}", question, context);
    let value = provider.complete_json(system, &user)?;
    let answer = value["answer"]
        .as_str()
        .ok_or_else(|| "AI response missing answer.".to_string())?
        .trim()
        .to_string();
    if answer.is_empty() {
        return Err("AI returned an empty answer.".to_string());
    }
    let used_ids: Vec<i64> = value["used_entry_ids"]
        .as_array()
        .map(|arr| arr.iter().filter_map(|v| v.as_i64()).collect())
        .unwrap_or_default();

    let mut sources = Vec::new();
    let mut seen = HashSet::new();
    for id in used_ids {
        if !seen.insert(id) {
            continue;
        }
        // Sources must come from what was retrieved for this question: an id
        // the model invented (even one that exists in the index) is dropped.
        let entry = entries.get(&id).cloned();
        if let Some(entry) = entry {
            let snippet = hits
                .iter()
                .find(|h| h.entry.id == id)
                .map(|h| h.snippet.clone())
                .or_else(|| {
                    summaries
                        .iter()
                        .find(|(sid, _)| *sid == id)
                        .map(|(_, s)| s.clone())
                })
                .unwrap_or_default();
            sources.push(AssistantSource {
                entry_id: entry.id,
                name: entry.name.clone(),
                relative_path: entry.relative_path.clone(),
                snippet,
            });
        }
    }
    // If the model forgot to cite, fall back to the top retrieval hits.
    if sources.is_empty() {
        for hit in hits.iter().take(3) {
            sources.push(AssistantSource {
                entry_id: hit.entry.id,
                name: hit.entry.name.clone(),
                relative_path: hit.entry.relative_path.clone(),
                snippet: hit.snippet.clone(),
            });
        }
    }
    let _ = json!({});
    Ok(AssistantAnswer {
        answer,
        sources,
        used_ai: true,
    })
}
