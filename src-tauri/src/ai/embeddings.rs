//! Vector embeddings + genuine hybrid (lexical + semantic) retrieval.
//!
//! Self-contained module: persistence uses the `document_embeddings` table
//! (schema v3) and retrieval fuses FTS results with cosine similarity via
//! Reciprocal Rank Fusion.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use rusqlite::{params, Connection};

use crate::db::{unix_ms, Db};
use crate::models::{ContentHit, EmbeddingState, EmbeddingStatus, FsEntry};

use super::provider::AiProvider;
use super::{build_provider, StoredAiConfig};

const EMBEDDING_BATCH_SIZE: usize = 16;
const MAX_EMBED_CHARS: usize = 2000;
const MAX_CHUNKS_PER_FILE: usize = 64;
const MAX_CHUNKS_PER_ENTRY_RESULT: usize = 2;
/// Minimum cosine similarity for a vector hit to count as a semantic match.
/// Without a floor, every stored chunk would be a "match" and unrelated
/// documents would be promoted into the fused results.
const MIN_SEMANTIC_SIMILARITY: f64 = 0.10;
const RRF_K: f64 = 60.0;

// ------------------------------------------------------------------ config / model selection

fn env_embedding_model() -> Option<String> {
    std::env::var("FILEQUEST_EMBEDDING_MODEL")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn looks_like_embedding_model(model: &str) -> bool {
    let m = model.to_lowercase();
    m.contains("embed")
        || m.contains("bge")
        || m.contains("minilm")
        || m.contains("nomic")
        || m.contains("e5")
        || m.contains("gte")
}

/// Resolve the embedding model name for a provider.
pub fn embedding_model_for(cfg: &StoredAiConfig) -> String {
    match cfg.provider.as_str() {
        "local" => {
            if let Some(model) = cfg
                .model
                .as_deref()
                .map(str::trim)
                .filter(|m| !m.is_empty() && looks_like_embedding_model(m))
            {
                model.to_string()
            } else if let Some(env) = env_embedding_model() {
                env
            } else {
                "nomic-embed-text".to_string()
            }
        }
        // Google retired `text-embedding-004`; `gemini-embedding-001` is the current model.
        "google" => env_embedding_model().unwrap_or_else(|| "gemini-embedding-001".to_string()),
        "openai-compatible" => {
            env_embedding_model().unwrap_or_else(|| "text-embedding-3-small".to_string())
        }
        _ => String::new(),
    }
}

/// Whether the configured provider can serve embeddings.
pub fn provider_supports_embeddings(cfg: &StoredAiConfig) -> bool {
    if !cfg.enabled {
        return false;
    }
    matches!(
        cfg.provider.as_str(),
        "local" | "google" | "openai-compatible"
    )
}

/// Build a provider configured to use the embedding model rather than the
/// chat model (build_provider uses `cfg.model` for both).
fn embedding_provider(cfg: &StoredAiConfig) -> Box<dyn AiProvider> {
    let mut embed_cfg = cfg.clone();
    let model = embedding_model_for(cfg);
    if !model.is_empty() {
        embed_cfg.model = Some(model);
    }
    build_provider(&embed_cfg)
}

// ------------------------------------------------------------------ math / encoding helpers

/// Cosine similarity. Returns 0.0 for mismatched lengths or zero-norm vectors.
pub fn cosine(a: &[f32], b: &[f32]) -> f32 {
    if a.len() != b.len() || a.is_empty() {
        return 0.0;
    }
    let mut dot = 0.0f64;
    let mut na = 0.0f64;
    let mut nb = 0.0f64;
    for (x, y) in a.iter().zip(b.iter()) {
        let xf = *x as f64;
        let yf = *y as f64;
        dot += xf * yf;
        na += xf * xf;
        nb += yf * yf;
    }
    if na <= 0.0 || nb <= 0.0 {
        return 0.0;
    }
    let score = (dot / (na.sqrt() * nb.sqrt())) as f32;
    if score.is_finite() {
        score
    } else {
        0.0
    }
}

/// Serialize an f32 vector to little-endian bytes.
pub fn to_blob(v: &[f32]) -> Vec<u8> {
    let mut out = Vec::with_capacity(v.len() * 4);
    for f in v {
        out.extend_from_slice(&f.to_le_bytes());
    }
    out
}

/// Deserialize little-endian bytes back to an f32 vector.
pub fn from_blob(b: &[u8]) -> Vec<f32> {
    let mut out = Vec::with_capacity(b.len() / 4);
    for chunk in b.chunks_exact(4) {
        let arr = [chunk[0], chunk[1], chunk[2], chunk[3]];
        out.push(f32::from_le_bytes(arr));
    }
    out
}

/// FNV-1a 64-bit hash rendered as 16 lowercase hex chars.
pub fn content_hash(text: &str) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in text.as_bytes() {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{:016x}", hash)
}

fn truncate_chars(s: &str, max: usize) -> String {
    s.chars().take(max).collect()
}

fn snippet_from_text(text: &str) -> String {
    text.trim().chars().take(240).collect()
}

// ------------------------------------------------------------------ status

fn update_status<F: FnOnce(&mut EmbeddingStatus)>(status: &Arc<Mutex<EmbeddingStatus>>, f: F) {
    if let Ok(mut guard) = status.lock() {
        f(&mut guard);
    }
}

/// Compute the current embedding index status from the database.
pub fn get_embedding_status_conn(
    conn: &Connection,
    cfg: &StoredAiConfig,
) -> Result<EmbeddingStatus, String> {
    let model = embedding_model_for(cfg);
    let supported = provider_supports_embeddings(cfg);

    // The index target set is the same one the background job embeds: non-empty
    // chunks capped at MAX_CHUNKS_PER_FILE per file. Counting it here keeps the
    // progress denominator reachable (state 'done') even for very long files.
    let target_ids: std::collections::HashSet<i64> = load_target_chunks(conn)
        .map(|rows| rows.into_iter().map(|c| c.id).collect())
        .unwrap_or_default();
    let total_chunks: i64 = target_ids.len() as i64;

    let embedded_chunks: i64 = {
        let mut stmt = conn
            .prepare(
                "SELECT chunk_id FROM document_embeddings WHERE model = ?1 AND chunk_id IS NOT NULL",
            )
            .map_err(|e| format!("Could not count document embeddings: {}", e))?;
        let rows = stmt
            .query_map(params![model], |row| row.get::<_, i64>(0))
            .map_err(|e| format!("Could not count document embeddings: {}", e))?;
        let mut n: i64 = 0;
        for id in rows.flatten() {
            if target_ids.contains(&id) {
                n += 1;
            }
        }
        n
    };

    let different_model: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM document_embeddings WHERE model != ?1",
            params![model],
            |row| row.get(0),
        )
        .map_err(|e| format!("Could not count stale embeddings: {}", e))?;

    let state = if !supported {
        EmbeddingState::Unavailable
    } else if total_chunks > 0 && embedded_chunks == total_chunks {
        EmbeddingState::Done
    } else {
        EmbeddingState::Idle
    };

    Ok(EmbeddingStatus {
        state,
        provider: Some(cfg.provider.clone()),
        model: if model.is_empty() { None } else { Some(model) },
        total_chunks: total_chunks.max(0) as u32,
        embedded_chunks: embedded_chunks.max(0) as u32,
        stale: different_model > 0,
        message: if supported {
            None
        } else {
            Some("Embeddings are not supported by the configured provider.".to_string())
        },
    })
}

// ------------------------------------------------------------------ indexing job

struct ChunkRow {
    id: i64,
    entry_id: i64,
    #[allow(dead_code)]
    chunk_index: i64,
    text: String,
}

fn load_target_chunks(conn: &Connection) -> Result<Vec<ChunkRow>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, entry_id, chunk_index, text
             FROM document_chunks
             ORDER BY entry_id, chunk_index, id",
        )
        .map_err(|e| format!("Could not prepare chunk query: {}", e))?;
    let rows = stmt
        .query_map([], |row| {
            Ok(ChunkRow {
                id: row.get(0)?,
                entry_id: row.get(1)?,
                chunk_index: row.get(2)?,
                text: row.get(3)?,
            })
        })
        .map_err(|e| format!("Could not load chunks: {}", e))?;

    let mut out = Vec::new();
    let mut per_entry: HashMap<i64, usize> = HashMap::new();
    for row in rows {
        let chunk = row.map_err(|e| format!("Could not read chunk: {}", e))?;
        if chunk.text.trim().is_empty() {
            continue;
        }
        let count = per_entry.entry(chunk.entry_id).or_insert(0);
        if *count >= MAX_CHUNKS_PER_FILE {
            continue;
        }
        *count += 1;
        out.push(chunk);
    }
    Ok(out)
}

fn load_existing_hashes(conn: &Connection, model: &str) -> Result<HashMap<i64, String>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT chunk_id, content_hash FROM document_embeddings
             WHERE model = ?1 AND chunk_id IS NOT NULL",
        )
        .map_err(|e| format!("Could not prepare embedding lookup: {}", e))?;
    let rows = stmt
        .query_map(params![model], |row| {
            Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(|e| format!("Could not load existing embeddings: {}", e))?;

    let mut out = HashMap::new();
    for row in rows {
        let (chunk_id, hash) = row.map_err(|e| format!("Could not read embedding row: {}", e))?;
        out.insert(chunk_id, hash);
    }
    Ok(out)
}

/// Background embedding job. Never panics; provider/DB errors are reflected in
/// the shared status while preserving rows already written.
pub fn run_embedding_index(
    db: &Db,
    cfg: StoredAiConfig,
    status: Arc<Mutex<EmbeddingStatus>>,
    cancel: Arc<AtomicBool>,
) {
    if let Err(message) = run_embedding_index_inner(db, &cfg, &status, &cancel) {
        update_status(&status, |s| {
            s.state = EmbeddingState::Error;
            s.message = Some(message);
        });
    }
}

fn run_embedding_index_inner(
    db: &Db,
    cfg: &StoredAiConfig,
    status: &Arc<Mutex<EmbeddingStatus>>,
    cancel: &Arc<AtomicBool>,
) -> Result<(), String> {
    let model = embedding_model_for(cfg);
    if !provider_supports_embeddings(cfg) || model.is_empty() {
        update_status(status, |s| {
            s.state = EmbeddingState::Unavailable;
            s.provider = Some(cfg.provider.clone());
            s.model = if model.is_empty() {
                None
            } else {
                Some(model.clone())
            };
            s.message =
                Some("Embeddings are not supported by the configured provider.".to_string());
        });
        return Ok(());
    }

    let provider = embedding_provider(cfg);

    update_status(status, |s| {
        s.state = EmbeddingState::Indexing;
        s.provider = Some(cfg.provider.clone());
        s.model = Some(model.clone());
        s.message = None;
    });

    let (chunks, existing) = db.with_connection_mut(|conn| -> Result<_, String> {
        let chunks = load_target_chunks(conn)?;
        // Drop stale rows from other models while reindexing this model.
        conn.execute(
            "DELETE FROM document_embeddings WHERE model != ?1",
            params![model],
        )
        .map_err(|e| format!("Could not clear stale embeddings: {}", e))?;
        // Rows whose chunk no longer exists (content re-extracted / wiped) are purged.
        conn.execute(
            "DELETE FROM document_embeddings WHERE chunk_id IS NOT NULL AND chunk_id NOT IN (SELECT id FROM document_chunks)",
            [],
        )
        .map_err(|e| format!("Could not purge orphan embeddings: {}", e))?;
        let existing = load_existing_hashes(conn, &model)?;
        Ok((chunks, existing))
    })?;

    let total = chunks.len();
    let total_u32 = total as u32;

    let mut embedded: u32 = 0;
    let mut pending: Vec<(ChunkRow, String)> = Vec::new();
    for chunk in chunks {
        let hash = content_hash(&chunk.text);
        match existing.get(&chunk.id) {
            Some(existing_hash) if existing_hash == &hash => {
                embedded += 1;
            }
            _ => pending.push((chunk, hash)),
        }
    }

    update_status(status, |s| {
        s.state = EmbeddingState::Indexing;
        s.total_chunks = total_u32;
        s.embedded_chunks = embedded;
    });

    if cancel.load(Ordering::SeqCst) {
        update_status(status, |s| {
            s.state = EmbeddingState::Cancelled;
            s.total_chunks = total_u32;
            s.embedded_chunks = embedded;
            s.message = Some("Embedding indexing was cancelled.".to_string());
        });
        return Ok(());
    }

    let mut index = 0usize;
    while index < pending.len() {
        if cancel.load(Ordering::SeqCst) {
            update_status(status, |s| {
                s.state = EmbeddingState::Cancelled;
                s.total_chunks = total_u32;
                s.embedded_chunks = embedded;
                s.message = Some("Embedding indexing was cancelled.".to_string());
            });
            return Ok(());
        }

        let end = (index + EMBEDDING_BATCH_SIZE).min(pending.len());
        let batch = &pending[index..end];
        let texts: Vec<String> = batch
            .iter()
            .map(|(chunk, _)| truncate_chars(&chunk.text, MAX_EMBED_CHARS))
            .collect();

        let vectors = provider.embed(&texts)?;
        if vectors.len() != batch.len() {
            return Err(format!(
                "Embedding provider returned {} vectors for {} chunks.",
                vectors.len(),
                batch.len()
            ));
        }
        if vectors.iter().any(|v| v.is_empty()) {
            return Err("Embedding provider returned an empty vector.".to_string());
        }

        let created_at = unix_ms();
        db.with_connection_mut(|conn| -> Result<(), String> {
            let tx = conn
                .transaction()
                .map_err(|e| format!("Could not start embedding transaction: {}", e))?;
            for ((chunk, hash), vector) in batch.iter().zip(vectors.iter()) {
                tx.execute(
                    "DELETE FROM document_embeddings WHERE chunk_id = ?1 AND model = ?2",
                    params![chunk.id, model],
                )
                .map_err(|e| format!("Could not replace embedding: {}", e))?;
                tx.execute(
                    "DELETE FROM document_embeddings WHERE chunk_id = ?1 AND model != ?2",
                    params![chunk.id, model],
                )
                .map_err(|e| format!("Could not clear old embedding: {}", e))?;
                let blob = to_blob(vector);
                tx.execute(
                    "INSERT INTO document_embeddings
                        (entry_id, chunk_id, model, dim, vector, content_hash, created_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                    params![
                        chunk.entry_id,
                        chunk.id,
                        model,
                        vector.len() as i64,
                        blob,
                        hash,
                        created_at
                    ],
                )
                .map_err(|e| format!("Could not store embedding: {}", e))?;
            }
            tx.commit()
                .map_err(|e| format!("Could not commit embeddings: {}", e))?;
            Ok(())
        })?;

        embedded += batch.len() as u32;
        update_status(status, |s| {
            s.total_chunks = total_u32;
            s.embedded_chunks = embedded;
        });
        index = end;
    }

    update_status(status, |s| {
        s.total_chunks = total_u32;
        s.embedded_chunks = embedded;
        s.state = if total_u32 > 0 && embedded >= total_u32 {
            EmbeddingState::Done
        } else {
            EmbeddingState::Idle
        };
        s.message = None;
    });
    Ok(())
}

// ------------------------------------------------------------------ hybrid search

struct SemanticRow {
    entry: FsEntry,
    text: String,
    vector: Vec<f32>,
    chunk_id: i64,
}

fn load_semantic_rows(conn: &Connection, model: &str) -> Result<Vec<SemanticRow>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT e.id, e.parent_id, e.name, e.relative_path, e.absolute_path, e.extension,
                    e.entry_type, e.file_size, e.modified_at,
                    c.text, emb.vector, emb.chunk_id
             FROM document_embeddings emb
             JOIN document_chunks c ON c.id = emb.chunk_id
             JOIN filesystem_entries e ON e.id = emb.entry_id
             WHERE emb.model = ?1",
        )
        .map_err(|e| format!("Could not prepare semantic query: {}", e))?;
    let rows = stmt
        .query_map(params![model], |row| {
            let entry = FsEntry {
                id: row.get(0)?,
                parent_id: row.get(1)?,
                name: row.get(2)?,
                relative_path: row.get(3)?,
                absolute_path: row.get(4)?,
                extension: row.get(5)?,
                entry_type: row.get(6)?,
                file_size: row.get(7)?,
                modified_at: row.get(8)?,
            };
            let text: String = row.get(9)?;
            let blob: Vec<u8> = row.get(10)?;
            let chunk_id: i64 = row.get(11)?;
            Ok(SemanticRow {
                entry,
                text,
                vector: from_blob(&blob),
                chunk_id,
            })
        })
        .map_err(|e| format!("Could not load semantic rows: {}", e))?;

    let mut out = Vec::new();
    for row in rows {
        out.push(row.map_err(|e| format!("Could not read semantic row: {}", e))?);
    }
    Ok(out)
}

struct RrfEntry {
    entry_id: i64,
    score: f64,
    semantic: bool,
    order: usize,
}

/// RRF key shared by both retrievers. It MUST be the same shape on both sides
/// or the same passage can never agree with itself (research: docs/research/D07).
/// A chunk-backed hit keys on the indexed chunk id; the name-only fallback
/// (no chunk) keys on its entry id.
fn rrf_key(chunk_id: Option<i64>, entry_id: i64) -> String {
    match chunk_id {
        Some(chunk_id) => format!("c:{}", chunk_id),
        None => format!("e:{}", entry_id),
    }
}

/// Pure Reciprocal Rank Fusion helper. Inputs are ranked `(dedupe_key, entry_id)`
/// lists; returns `(key, entry_id, fused_score, semantic_origin)` sorted by
/// score descending with at most `max_per_entry` results per entry.
fn rrf_fuse(
    lexical: Vec<(String, i64)>,
    semantic: Vec<(String, i64)>,
    limit: usize,
    max_per_entry: usize,
) -> Vec<(String, i64, f64, bool)> {
    if limit == 0 {
        return Vec::new();
    }
    let mut combined: HashMap<String, RrfEntry> = HashMap::new();
    let mut order: usize = 0;

    for (idx, (key, entry_id)) in lexical.into_iter().enumerate() {
        let rank = idx as f64 + 1.0;
        let entry = combined.entry(key).or_insert_with(|| {
            let current = order;
            order += 1;
            RrfEntry {
                entry_id,
                score: 0.0,
                semantic: false,
                order: current,
            }
        });
        entry.score += 1.0 / (RRF_K + rank);
    }

    for (idx, (key, entry_id)) in semantic.into_iter().enumerate() {
        let rank = idx as f64 + 1.0;
        let entry = combined.entry(key).or_insert_with(|| {
            let current = order;
            order += 1;
            RrfEntry {
                entry_id,
                score: 0.0,
                semantic: true,
                order: current,
            }
        });
        entry.score += 1.0 / (RRF_K + rank);
        entry.semantic = true;
    }

    let mut list: Vec<(String, RrfEntry)> = combined.into_iter().collect();
    list.sort_by(|a, b| {
        b.1.score
            .partial_cmp(&a.1.score)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.1.order.cmp(&b.1.order))
    });

    let mut per_entry: HashMap<i64, usize> = HashMap::new();
    let mut out = Vec::new();
    for (key, entry) in list {
        let count = per_entry.entry(entry.entry_id).or_insert(0);
        if *count >= max_per_entry {
            continue;
        }
        *count += 1;
        out.push((key, entry.entry_id, entry.score, entry.semantic));
        if out.len() >= limit {
            break;
        }
    }
    out
}

/// Hybrid retrieval: FTS lexical candidates fused with semantic (vector)
/// candidates via Reciprocal Rank Fusion. Falls back to lexical results only
/// when AI/embeddings are unavailable or the query cannot be embedded.
/// Embed a search query using the active provider. Call this OUTSIDE any DB lock:
/// the HTTP request can take seconds and must never hold the connection mutex.
pub fn embed_query_text(cfg: &StoredAiConfig, query: &str) -> Option<Vec<f32>> {
    if !provider_supports_embeddings(cfg) {
        return None;
    }
    let provider = embedding_provider(cfg);
    match provider.embed(&[query.to_string()]) {
        Ok(mut vectors) if !vectors.is_empty() => Some(vectors.remove(0)),
        _ => None,
    }
}

/// True when the index has at least one vector for the active embedding model.
pub fn has_embeddings_conn(conn: &Connection, cfg: &StoredAiConfig) -> bool {
    if !provider_supports_embeddings(cfg) {
        return false;
    }
    let model = embedding_model_for(cfg);
    if model.is_empty() {
        return false;
    }
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM document_embeddings WHERE model = ?1)",
        params![model],
        |row| row.get::<_, i64>(0),
    )
    .map(|v| v != 0)
    .unwrap_or(false)
}

/// Hybrid retrieval that never performs network I/O while holding the DB lock:
/// optionally embeds the query first (outside the lock), then runs the fused search.
pub fn hybrid_search_db(
    db: &Db,
    query: &str,
    limit: u32,
    cfg: &StoredAiConfig,
) -> Result<Vec<ContentHit>, String> {
    let can_semantic = db.with_connection_mut(|conn| Ok(has_embeddings_conn(conn, cfg)))?;
    let query_vec = if can_semantic {
        embed_query_text(cfg, query)
    } else {
        None
    };
    db.with_connection_mut(|conn| {
        hybrid_search_with_vec(conn, query, limit, cfg, query_vec.as_deref())
    })
}

/// Hybrid retrieval using an already-computed query vector (or none for lexical-only).
pub fn hybrid_search_with_vec(
    conn: &Connection,
    query: &str,
    limit: u32,
    cfg: &StoredAiConfig,
    precomputed: Option<&[f32]>,
) -> Result<Vec<ContentHit>, String> {
    if let Some(vec) = precomputed {
        return hybrid_search_core(conn, query, limit, cfg, Some(vec.to_vec()));
    }
    hybrid_search_conn(conn, query, limit, cfg)
}

/// Hybrid retrieval: FTS lexical candidates fused with semantic (vector) candidates via RRF.
/// Convenience wrapper that embeds the query here; prefer hybrid_search_db so the HTTP call
/// does not block the DB mutex.
pub fn hybrid_search_conn(
    conn: &Connection,
    query: &str,
    limit: u32,
    cfg: &StoredAiConfig,
) -> Result<Vec<ContentHit>, String> {
    let has_vec = has_embeddings_conn(conn, cfg);
    let query_vec = if has_vec {
        embed_query_text(cfg, query)
    } else {
        None
    };
    hybrid_search_core(conn, query, limit, cfg, query_vec)
}

fn hybrid_search_core(
    conn: &Connection,
    query: &str,
    limit: u32,
    cfg: &StoredAiConfig,
    query_vec: Option<Vec<f32>>,
) -> Result<Vec<ContentHit>, String> {
    if limit == 0 {
        return Ok(Vec::new());
    }
    let limit_usize = limit as usize;
    let candidate_limit = limit.saturating_mul(3).max(1);

    let lexical = crate::content::search_content_conn(conn, query, candidate_limit)?;

    let lexical_fallback = {
        let mut hits = lexical.clone();
        hits.truncate(limit_usize);
        hits
    };

    let model = embedding_model_for(cfg);
    if model.is_empty() {
        return Ok(lexical_fallback);
    }
    let query_vec = match query_vec {
        Some(v) if !v.is_empty() => v,
        _ => return Ok(lexical_fallback),
    };

    let rows = match load_semantic_rows(conn, &model) {
        Ok(rows) => rows,
        Err(_) => return Ok(lexical_fallback),
    };
    if rows.is_empty() {
        return Ok(lexical_fallback);
    }

    let mut scored: Vec<(f64, ContentHit, i64)> = Vec::new();
    for row in rows {
        let chunk_id = row.chunk_id;
        let similarity = cosine(&query_vec, &row.vector) as f64;
        if !similarity.is_finite() || similarity < MIN_SEMANTIC_SIMILARITY {
            continue;
        }
        let hit = ContentHit {
            entry: row.entry,
            snippet: snippet_from_text(&row.text),
            score: similarity,
            source: "semantic".to_string(),
            chunk_id: Some(chunk_id),
        };
        scored.push((similarity, hit, chunk_id));
    }
    if scored.is_empty() {
        return Ok(lexical_fallback);
    }
    scored.sort_by(|a, b| {
        b.0.partial_cmp(&a.0)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.2.cmp(&b.2))
    });
    scored.truncate(candidate_limit as usize);

    // RRF keys MUST be the same on both sides or the same passage can never
    // agree with itself. Both retrievers key on the indexed chunk id; the
    // lexical-only name fallback (no chunk) keys on its entry
    // (research: docs/research/D07).
    let mut keys_lex: Vec<(String, i64)> = Vec::with_capacity(lexical.len());
    let mut hit_map: HashMap<String, ContentHit> = HashMap::new();
    for hit in lexical.iter() {
        let key = rrf_key(hit.chunk_id, hit.entry.id);
        keys_lex.push((key.clone(), hit.entry.id));
        hit_map.insert(key, hit.clone());
    }

    let mut keys_sem: Vec<(String, i64)> = Vec::with_capacity(scored.len());
    for (_sim, hit, chunk_id) in scored.iter() {
        let key = rrf_key(Some(*chunk_id), hit.entry.id);
        keys_sem.push((key.clone(), hit.entry.id));
        // Semantic hit replaces any identical key with the richer snippet.
        hit_map.insert(key, hit.clone());
    }

    let fused = rrf_fuse(keys_lex, keys_sem, limit_usize, MAX_CHUNKS_PER_ENTRY_RESULT);

    let mut out = Vec::with_capacity(fused.len());
    for (key, _entry_id, score, semantic) in fused {
        if let Some(mut hit) = hit_map.remove(&key) {
            hit.score = score;
            hit.source = if semantic {
                "semantic".to_string()
            } else {
                "content".to_string()
            };
            out.push(hit);
        }
    }
    Ok(out)
}

// ------------------------------------------------------------------ tests

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cosine_handles_normal_and_degenerate_inputs() {
        let a = [1.0f32, 0.0, 0.0];
        let b = [1.0f32, 0.0, 0.0];
        let c = [0.0f32, 1.0, 0.0];
        assert!((cosine(&a, &b) - 1.0).abs() < 1e-6);
        assert!(cosine(&a, &c).abs() < 1e-6);
        assert_eq!(cosine(&a, &[1.0f32, 0.0]), 0.0);
        assert_eq!(cosine(&a, &[0.0f32, 0.0, 0.0]), 0.0);
        assert_eq!(cosine(&[], &[]), 0.0);
        let d = [-1.0f32, 0.0, 0.0];
        assert!((cosine(&a, &d) + 1.0).abs() < 1e-6);
    }

    #[test]
    fn blob_round_trip() {
        let v = vec![0.0f32, -1.5, 3.25, 123.456, f32::MIN_POSITIVE];
        let bytes = to_blob(&v);
        assert_eq!(bytes.len(), v.len() * 4);
        assert_eq!(from_blob(&bytes), v);
        assert!(from_blob(&[]).is_empty());
        assert!(from_blob(&[1, 2, 3]).is_empty());
    }

    #[test]
    fn content_hash_is_deterministic_fnv1a() {
        let h1 = content_hash("FileQuest hybrid search");
        let h2 = content_hash("FileQuest hybrid search");
        assert_eq!(h1, h2);
        assert_eq!(h1.len(), 16);
        assert!(h1.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(h1, content_hash("FileQuest hybrid search!"));
        assert_eq!(content_hash("hello"), "a430d84680aabd0b");
    }

    #[test]
    fn rrf_keys_agree_between_lexical_and_semantic_hits() {
        // Same chunk found by FTS and by embeddings must produce one key so RRF
        // counts the agreement instead of shuffling two disjoint lists.
        assert_eq!(rrf_key(Some(42), 7), "c:42");
        assert_eq!(rrf_key(Some(42), 7), rrf_key(Some(42), 999));
        // Name-only fallback has no chunk and keys on its entry.
        assert_eq!(rrf_key(None, 7), "e:7");
        assert_ne!(rrf_key(None, 7), rrf_key(Some(42), 7));
    }

    #[test]
    fn rrf_fusion_combines_and_orders() {
        let lexical = vec![("a".to_string(), 1i64), ("b".to_string(), 2i64)];
        let semantic = vec![("b".to_string(), 2i64), ("c".to_string(), 3i64)];
        let fused = rrf_fuse(lexical, semantic, 10, 2);
        assert_eq!(fused.len(), 3);
        // "b" appears in both lists and therefore ranks first.
        assert_eq!(fused[0].0, "b");
        assert!(fused[0].3);
        let expected_b = 1.0 / 62.0 + 1.0 / 61.0;
        assert!((fused[0].2 - expected_b).abs() < 1e-9);
        assert_eq!(fused[1].0, "a");
        assert!(!fused[1].3);
        assert_eq!(fused[2].0, "c");
        assert!(fused[2].3);
    }

    #[test]
    fn rrf_fusion_caps_chunks_per_entry() {
        let lexical = vec![
            ("a".to_string(), 7i64),
            ("b".to_string(), 7i64),
            ("c".to_string(), 7i64),
            ("d".to_string(), 8i64),
        ];
        let fused = rrf_fuse(lexical, Vec::new(), 10, 2);
        assert_eq!(fused.len(), 3);
        assert_eq!(fused[0].0, "a");
        assert_eq!(fused[1].0, "b");
        assert_eq!(fused[2].0, "d");
        assert_eq!(fused.iter().filter(|f| f.1 == 7).count(), 2);
    }
}
