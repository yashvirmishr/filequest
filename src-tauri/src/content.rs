//! Deterministic, offline content pipeline: extraction, chunking, FTS indexing,
//! deterministic classification, virtual collections, search and previews.

use std::collections::HashMap;
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::Engine;
use rusqlite::{params, Connection, OptionalExtension};

use crate::chunk::chunk_text;
use crate::db::{self, unix_ms, Db};
use crate::extract::{self, MAX_EXTRACT_BYTES};
use crate::models::{
    ContentHit, ContentState, ContentStatus, DocumentInsight, FsEntry, VirtualCollection,
};

pub const MAX_INDEX_FILES: usize = 500;
pub const MAX_PREVIEW_CHARS: usize = 8000;
pub const MAX_IMAGE_BYTES: u64 = 1_500_000;
pub const COLLECTION_MODEL: &str = "deterministic";

/// Version of the content indexing algorithm. Bumping this makes the next
/// content index run wipe and rebuild all derived content tables.
pub const CONTENT_INDEX_VERSION: i64 = 4;
pub const CONTENT_INDEX_VERSION_KEY: &str = "content_index_version";

/// TF-IDF topic selection constants.
pub const TOPIC_DF_MIN: usize = 2;
pub const TOPIC_DF_MAX_FRACTION: f64 = 0.35;
pub const MAX_TOPICS_PER_DOC: usize = 5;
/// Virtual collection thresholds (as a fraction of all indexed documents).
pub const COLLECTION_DF_MIN: usize = 3;
pub const COLLECTION_DF_MAX_FRACTION: f64 = 0.20;
pub const MAX_COLLECTIONS: usize = 6;
/// At most this many chunks of one document are returned by content search.
pub const MAX_CHUNKS_PER_ENTRY: usize = 2;

const STOPWORDS: &[&str] = &[
    "about",
    "above",
    "after",
    "again",
    "against",
    "because",
    "before",
    "being",
    "below",
    "between",
    "could",
    "doing",
    "during",
    "every",
    "further",
    "having",
    "there",
    "these",
    "their",
    "those",
    "through",
    "under",
    "until",
    "where",
    "which",
    "while",
    "would",
    "should",
    "other",
    "still",
    "whose",
    "might",
    "shall",
    "here",
    "from",
    "that",
    "this",
    "with",
    "have",
    "will",
    "your",
    "what",
    "when",
    "them",
    "then",
    "than",
    "some",
    "into",
    "over",
    "also",
    "such",
    "only",
    "more",
    "most",
    "very",
    "much",
    "many",
    "each",
    "both",
    "does",
    "done",
    "make",
    "made",
    "used",
    "using",
    "were",
    "been",
    "itself",
    "yourself",
    "ourselves",
    "themselves",
    "however",
    "therefore",
    "without",
    "within",
    "along",
    "across",
    "among",
    "around",
    "since",
    "though",
    "although",
    "cannot",
    "been",
    "being",
    "will",
];

/// Common code identifiers / language keywords that carry no topical signal.
/// These otherwise dominate source-code corpora (they repeat in every file).
const CODE_IDENTIFIERS: &[&str] = &[
    "self",
    "none",
    "true",
    "false",
    "null",
    "undefined",
    "len",
    "print",
    "println",
    "printf",
    "import",
    "return",
    "class",
    "const",
    "function",
    "void",
    "int",
    "integer",
    "str",
    "string",
    "def",
    "var",
    "let",
    "console",
    "typeof",
    "public",
    "private",
    "protected",
    "static",
    "final",
    "float",
    "double",
    "bool",
    "boolean",
    "else",
    "elif",
    "lambda",
    "async",
    "await",
    "export",
    "default",
    "struct",
    "impl",
    "match",
    "enum",
    "trait",
    "uint",
    "include",
    "define",
    "endif",
    "using",
    "namespace",
    "template",
    "typename",
    "assert",
    "panic",
    "unwrap",
    "clone",
    "derive",
    "todo",
    "pass",
    "raise",
    "yield",
    "break",
    "continue",
    "while",
    "for",
    "foreach",
    "switch",
    "case",
    "catch",
    "throw",
    "throws",
    "sizeof",
    "extern",
    "inline",
    "args",
    "kwargs",
    "props",
    "render",
    "module",
    "exports",
    "require",
    "package",
    "version",
    "config",
    "init",
    "main",
    "test",
    "tests",
    "debug",
    "info",
    "warn",
    "trace",
    "logger",
    "http",
    "https",
    "json",
    "util",
    "utils",
    "helper",
    "helpers",
    "repo",
    "file",
    "files",
    "line",
    "lines",
    "text",
    "data",
];

pub fn supported_extension(ext: &str) -> bool {
    matches!(
        ext.to_lowercase().as_str(),
        "txt"
            | "md"
            | "markdown"
            | "rs"
            | "ts"
            | "tsx"
            | "js"
            | "jsx"
            | "py"
            | "java"
            | "c"
            | "cpp"
            | "h"
            | "hpp"
            | "cs"
            | "go"
            | "json"
            | "yaml"
            | "yml"
            | "toml"
            | "xml"
            | "html"
            | "htm"
            | "csv"
            | "log"
            | "css"
            | "scss"
            | "sql"
            | "sh"
            | "bat"
            | "docx"
            | "pdf"
    )
}

pub fn doc_type_for(ext: &str) -> &'static str {
    match ext.to_lowercase().as_str() {
        "txt" | "md" | "markdown" | "log" => "notes",
        "csv" => "spreadsheet",
        "json" | "yaml" | "yml" | "toml" | "xml" => "data",
        "rs" | "ts" | "tsx" | "js" | "jsx" | "py" | "java" | "c" | "cpp" | "h" | "hpp" | "cs"
        | "go" | "css" | "scss" | "sql" | "sh" | "bat" | "html" | "htm" => "code",
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" | "svg" => "image",
        "docx" | "pdf" => "document",
        _ => "other",
    }
}

/// Short scientific acronyms that still make useful topic terms even though
/// they are shorter than the usual 4-character minimum (docs/research/D05).
const SHORT_TOPIC_TERMS: &[&str] = &["atp", "adp", "dna", "rna", "ph", "gdp"];

/// A candidate topic term starts with a letter and is at least four characters
/// long, or is a known short acronym. Unicode-aware (and accepts caseless
/// scripts like Devanagari) so non-Latin terms can become topics too.
fn is_topic_term(word: &str) -> bool {
    let mut chars = word.chars();
    match chars.next() {
        Some(c) if c.is_alphabetic() && !c.is_uppercase() => {}
        _ => return false,
    }
    let rest: Vec<char> = chars.collect();
    (rest.len() >= 3 || SHORT_TOPIC_TERMS.contains(&word))
        && rest
            .iter()
            .all(|c| c.is_alphanumeric() || *c == '_' || *c == '-')
}

fn is_stopword(word: &str) -> bool {
    STOPWORDS.contains(&word) || CODE_IDENTIFIERS.contains(&word)
}

/// Tokenise document text into lowercase topic-candidate terms
/// (`^[a-z][a-z0-9_-]{3,}$`), dropping stopwords and code identifiers.
pub(crate) fn tokenize_terms(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let flush = |cur: &mut String, out: &mut Vec<String>| {
        if !cur.is_empty() {
            if is_topic_term(cur) && !is_stopword(cur) {
                out.push(cur.clone());
            }
            cur.clear();
        }
    };
    for ch in text.chars() {
        let lower: String = ch.to_lowercase().collect();
        if lower
            .chars()
            .all(|c| c.is_alphanumeric() || c == '_' || c == '-')
        {
            cur.push_str(&lower);
        } else {
            flush(&mut cur, &mut out);
        }
    }
    flush(&mut cur, &mut out);
    out
}

// ------------------------------------------------------------------ TF-IDF

/// Corpus-wide TF-IDF model of the indexed documents.
pub struct TopicModel {
    /// Number of indexed documents in the corpus.
    pub n_docs: usize,
    /// Document frequency per term.
    pub df: HashMap<String, usize>,
    /// entry_id -> `(term, score)` sorted best-first. Only terms that survive
    /// the `df >= 2` and `df <= 35% of N` filter are present.
    pub scores: HashMap<i64, Vec<(String, f64)>>,
}

impl TopicModel {
    /// The top terms for one document (plain lowercase words), best first.
    pub fn topics_for(&self, entry_id: i64, max: usize) -> Vec<String> {
        self.scores
            .get(&entry_id)
            .map(|s| s.iter().take(max).map(|(t, _)| t.clone()).collect())
            .unwrap_or_default()
    }
}

/// Compute document frequency over every indexed document, then score each
/// document's terms with `tf * ln(N / df)`. Only terms with `df >= 2` and
/// `df <= 35% of N` are kept, so boilerplate shared by the whole corpus
/// (or by a single file) is ignored.
fn compute_topic_model(conn: &Connection) -> Result<TopicModel, String> {
    let mut stmt = conn
        .prepare("SELECT entry_id, text FROM document_content")
        .map_err(|e| format!("Could not read document text: {}", e))?;
    let rows = stmt
        .query_map([], |row| {
            let entry_id: i64 = row.get(0)?;
            let text: Option<String> = row.get(1)?;
            Ok((entry_id, text.unwrap_or_default()))
        })
        .map_err(|e| format!("Could not read document text: {}", e))?;

    let mut docs: Vec<(i64, HashMap<String, usize>)> = Vec::new();
    let mut df: HashMap<String, usize> = HashMap::new();
    for row in rows {
        let (entry_id, text) = row.map_err(|e| format!("Could not read document row: {}", e))?;
        let mut counts: HashMap<String, usize> = HashMap::new();
        for term in tokenize_terms(&text) {
            *counts.entry(term).or_insert(0) += 1;
        }
        for term in counts.keys() {
            *df.entry(term.clone()).or_insert(0) += 1;
        }
        docs.push((entry_id, counts));
    }

    let n_docs = docs.len();
    let max_df = ((n_docs as f64) * TOPIC_DF_MAX_FRACTION).floor() as usize;
    let mut scores: HashMap<i64, Vec<(String, f64)>> = HashMap::new();
    if n_docs >= TOPIC_DF_MIN + 1 && max_df >= TOPIC_DF_MIN {
        let n_f = n_docs as f64;
        for (entry_id, counts) in docs {
            let mut terms: Vec<(String, f64)> = Vec::new();
            for (term, tf) in counts {
                let d = df.get(&term).copied().unwrap_or(0);
                if d < TOPIC_DF_MIN || d > max_df {
                    continue;
                }
                let score = (tf as f64) * (n_f / (d as f64)).ln();
                if score > 0.0 {
                    terms.push((term, score));
                }
            }
            // Highest score first; alphabetical tie-break keeps this deterministic.
            terms.sort_by(|a, b| {
                b.1.partial_cmp(&a.1)
                    .unwrap_or(std::cmp::Ordering::Equal)
                    .then_with(|| a.0.cmp(&b.0))
            });
            terms.truncate(MAX_TOPICS_PER_DOC);
            if !terms.is_empty() {
                scores.insert(entry_id, terms);
            }
        }
    }
    Ok(TopicModel { n_docs, df, scores })
}

/// Recompute `document_classifications.topics_json` for every indexed document
/// with a corpus-wide TF-IDF pass. Must run after the indexing loop so document
/// frequency is global. Idempotent.
pub fn recompute_topics_conn(conn: &Connection) -> Result<(), String> {
    let model = compute_topic_model(conn)?;
    let tx = conn
        .unchecked_transaction()
        .map_err(|e| format!("Could not start topic transaction: {}", e))?;
    // Every document gets rewritten, including ones with no surviving topics.
    let entry_ids: Vec<i64> = {
        let mut stmt = tx
            .prepare("SELECT entry_id FROM document_content")
            .map_err(|e| format!("Could not read document ids: {}", e))?;
        let rows = stmt
            .query_map([], |row| row.get::<_, i64>(0))
            .map_err(|e| format!("Could not read document ids: {}", e))?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| format!("Could not read document id: {}", e))?);
        }
        out
    };
    let now = unix_ms();
    for entry_id in entry_ids {
        let topics = model.topics_for(entry_id, MAX_TOPICS_PER_DOC);
        let json = serde_json::to_string(&topics).unwrap_or_else(|_| "[]".to_string());
        tx.execute(
            "INSERT INTO document_classifications
                (entry_id, topics_json, provider, generated_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(entry_id) DO UPDATE SET topics_json = excluded.topics_json",
            params![entry_id, json, COLLECTION_MODEL, now],
        )
        .map_err(|e| format!("Could not save topics: {}", e))?;
    }
    tx.commit()
        .map_err(|e| format!("Could not commit topics: {}", e))?;
    Ok(())
}

fn first_sentence(text: &str, max_chars: usize) -> String {
    let flat: String = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.len() <= max_chars {
        return flat;
    }
    let mut end = max_chars;
    while end > 0 && !flat.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}…", &flat[..end])
}

/// Pick an informative opening sentence for the deterministic summary.
/// PDFs often begin with exam/paper headers ("Page No:1 Name: ____ Subject: Chemistry"),
/// so header-like and symbol-heavy lines are skipped when real prose exists.
fn best_excerpt(text: &str, max_chars: usize) -> String {
    for line in text
        .lines()
        .map(|l| l.trim())
        .filter(|l| !l.is_empty())
        .take(240)
    {
        let words = line.split_whitespace().count();
        if words < 5 {
            continue;
        }
        let lower = line.to_ascii_lowercase();
        let headerish = [
            "page no",
            "name:",
            "subject:",
            "version",
            "date:",
            "total marks",
            "marks:",
            "class:",
            "candidate",
            "session:",
            "duration",
            "answer all questions",
            "©",
            "copyright",
            "turn over",
            "do not write",
        ]
        .iter()
        .any(|h| lower.contains(h));
        if headerish {
            continue;
        }
        let total = line.chars().count().max(1);
        let alpha = line.chars().filter(|c| c.is_alphabetic()).count();
        if (alpha as f64) < (total as f64) * 0.55 {
            continue;
        }
        return first_sentence(line, max_chars);
    }
    first_sentence(text, max_chars)
}

// ------------------------------------------------------------------ status

fn set_status(status: &Arc<Mutex<ContentStatus>>, f: impl FnOnce(&mut ContentStatus)) {
    if let Ok(mut guard) = status.lock() {
        f(&mut guard);
    }
}

// ------------------------------------------------------------------ preview

/// Build a FilePreview for an entry (reads the file from disk).
pub fn build_preview(entry: &FsEntry) -> crate::models::FilePreview {
    use crate::models::FilePreview;
    let path = Path::new(&entry.absolute_path);
    let ext = entry.extension.clone().unwrap_or_default().to_lowercase();
    let base = |kind: &str| FilePreview {
        entry_id: entry.id,
        kind: kind.to_string(),
        text: None,
        truncated: false,
        image_data_url: None,
        message: None,
    };
    if entry.entry_type == "folder" {
        let mut p = base("error");
        p.message = Some("Folders cannot be previewed as files.".to_string());
        return p;
    }
    if !path.exists() {
        let mut p = base("error");
        p.message = Some("The file no longer exists on disk.".to_string());
        return p;
    }
    let size = entry.file_size.unwrap_or(0).max(0) as u64;

    if matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "webp" | "gif") {
        if size > MAX_IMAGE_BYTES {
            let mut p = base("too_large");
            p.message = Some("Image is too large to preview (over 1.5 MB).".to_string());
            return p;
        }
        let mut buf = Vec::new();
        let read = File::open(path).and_then(|f| f.take(MAX_IMAGE_BYTES + 1).read_to_end(&mut buf));
        match read {
            Ok(_) if buf.len() as u64 <= MAX_IMAGE_BYTES => {
                let mime = match ext.as_str() {
                    "png" => "image/png",
                    "webp" => "image/webp",
                    "gif" => "image/gif",
                    _ => "image/jpeg",
                };
                let b64 = base64::engine::general_purpose::STANDARD.encode(&buf);
                let mut p = base("image");
                p.image_data_url = Some(format!("data:{};base64,{}", mime, b64));
                p
            }
            _ => {
                let mut p = base("error");
                p.message = Some("Could not read image file.".to_string());
                p
            }
        }
    } else if ext == "pdf" {
        match extract::extract_text(path, "pdf") {
            Ok(ex) => {
                let mut text = ex.text;
                let mut truncated = ex.truncated;
                if text.chars().count() > MAX_PREVIEW_CHARS {
                    text = text.chars().take(MAX_PREVIEW_CHARS).collect();
                    truncated = true;
                }
                let mut p = base("pdf");
                p.text = Some(text);
                p.truncated = truncated;
                p
            }
            Err(e) => {
                let mut p = base("pdf");
                p.message = Some(format!("Could not extract PDF text: {}", e));
                p
            }
        }
    } else if ext == "docx" || extract::is_text_extension(&ext) {
        let kind = if ext == "docx" { "docx" } else { "text" };
        match extract::extract_text(path, &ext) {
            Ok(ex) => {
                let mut text = ex.text;
                let mut truncated = ex.truncated;
                if text.chars().count() > MAX_PREVIEW_CHARS {
                    text = text.chars().take(MAX_PREVIEW_CHARS).collect();
                    truncated = true;
                }
                let mut p = base(kind);
                p.text = Some(text);
                p.truncated = truncated;
                p
            }
            Err(e) => {
                let mut p = base("error");
                p.message = Some(e);
                p
            }
        }
    } else {
        let mut p = base("binary");
        p.message = Some("No inline preview is available for this file type.".to_string());
        p
    }
}

// ------------------------------------------------------------------ classification

/// Derive the document subject from the *second* path segment of the relative
/// path, e.g. `Textbooks/Computer_Science/ia.py` -> `Computer Science` and
/// `IB Y1/Physics/notes.md` -> `Physics`. Underscores become spaces. A relative
/// path with only two segments uses the first segment; the scan root's own
/// folder name is never used as a subject.
pub fn subject_for(relative_path: &str) -> String {
    let segments: Vec<&str> = relative_path
        .split(['/', '\\'])
        .filter(|s| !s.is_empty())
        .collect();
    let raw = match segments.len() {
        // A file sitting directly in the root has no subject folder.
        0 | 1 => return String::new(),
        2 => segments[0],
        _ => segments[1],
    };
    raw.replace('_', " ").trim().to_string()
}

/// Upsert a deterministic classification (used during indexing).
///
/// `_root_name` is kept for signature compatibility but is deliberately unused:
/// the subject comes from the relative path only. Topics are left empty here and
/// filled in by the corpus-wide TF-IDF pass (`recompute_topics_conn`).
pub fn deterministic_classification(
    entry: &FsEntry,
    text: &str,
    _root_name: &str,
) -> DocumentInsight {
    let ext = entry.extension.clone().unwrap_or_default();
    let doc_type = doc_type_for(&ext).to_string();
    let subject = subject_for(&entry.relative_path);
    let summary = if text.trim().is_empty() {
        None
    } else {
        Some(best_excerpt(text, 180))
    };
    DocumentInsight {
        entry_id: entry.id,
        summary,
        subject: if subject.is_empty() {
            None
        } else {
            Some(subject)
        },
        doc_type: Some(doc_type),
        topics: Vec::new(),
        key_points: Vec::new(),
        provider: Some(COLLECTION_MODEL.to_string()),
        generated_at: Some(unix_ms()),
    }
}

pub fn save_insight_conn(conn: &Connection, insight: &DocumentInsight) -> Result<(), String> {
    let topics = serde_json::to_string(&insight.topics).unwrap_or_else(|_| "[]".to_string());
    let key_points =
        serde_json::to_string(&insight.key_points).unwrap_or_else(|_| "[]".to_string());
    conn.execute(
        "INSERT INTO document_classifications
            (entry_id, doc_type, subject, topics_json, summary, key_points_json, provider, generated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(entry_id) DO UPDATE SET
            doc_type = excluded.doc_type,
            subject = excluded.subject,
            topics_json = excluded.topics_json,
            summary = excluded.summary,
            key_points_json = excluded.key_points_json,
            provider = excluded.provider,
            generated_at = excluded.generated_at",
        params![
            insight.entry_id,
            insight.doc_type,
            insight.subject,
            topics,
            insight.summary,
            key_points,
            insight.provider,
            insight.generated_at
        ],
    )
    .map_err(|e| format!("Could not save classification: {}", e))?;
    Ok(())
}

pub fn get_insight_conn(
    conn: &Connection,
    entry_id: i64,
) -> Result<Option<DocumentInsight>, String> {
    conn.query_row(
        "SELECT entry_id, summary, subject, doc_type, topics_json, key_points_json,
                provider, generated_at
         FROM document_classifications WHERE entry_id = ?1",
        params![entry_id],
        |row| {
            let topics_json: Option<String> = row.get(4)?;
            let key_points_json: Option<String> = row.get(5)?;
            Ok(DocumentInsight {
                entry_id: row.get(0)?,
                summary: row.get(1)?,
                subject: row.get(2)?,
                doc_type: row.get(3)?,
                topics: topics_json
                    .and_then(|j| serde_json::from_str(&j).ok())
                    .unwrap_or_default(),
                key_points: key_points_json
                    .and_then(|j| serde_json::from_str(&j).ok())
                    .unwrap_or_default(),
                provider: row.get(6)?,
                generated_at: row.get(7)?,
            })
        },
    )
    .optional()
    .map_err(|e| format!("Could not load classification: {}", e))
}

// ------------------------------------------------------------------ FTS search

/// Common English question/filler words that wreck natural-language search:
/// without this filter the OR fallback matches on “what/do/my/about”
/// and returns unrelated books.
const FTS_STOPWORDS: &[&str] = &[
    "a",
    "an",
    "the",
    "and",
    "or",
    "but",
    "if",
    "then",
    "of",
    "to",
    "in",
    "on",
    "at",
    "by",
    "for",
    "with",
    "from",
    "into",
    "onto",
    "about",
    "as",
    "is",
    "are",
    "was",
    "were",
    "be",
    "been",
    "being",
    "am",
    "do",
    "does",
    "did",
    "doing",
    "done",
    "have",
    "has",
    "had",
    "having",
    "i",
    "me",
    "my",
    "mine",
    "we",
    "us",
    "our",
    "ours",
    "you",
    "your",
    "yours",
    "he",
    "him",
    "his",
    "she",
    "her",
    "hers",
    "it",
    "its",
    "they",
    "them",
    "their",
    "theirs",
    "this",
    "that",
    "these",
    "those",
    "there",
    "here",
    "who",
    "whom",
    "whose",
    "which",
    "what",
    "when",
    "where",
    "why",
    "how",
    "can",
    "could",
    "should",
    "would",
    "will",
    "shall",
    "may",
    "might",
    "must",
    "not",
    "no",
    "yes",
    "so",
    "than",
    "too",
    "very",
    "just",
    "also",
    "any",
    "some",
    "all",
    "each",
    "every",
    "more",
    "most",
    "much",
    "many",
    "such",
    "only",
    "own",
    "same",
    "other",
    "another",
    "please",
    "tell",
    "show",
    "find",
    "give",
    "list",
    "explain",
    "say",
    "says",
    "said",
    "mention",
    "mentions",
    "discuss",
    "discusses",
    "about",
    "lets",
    "let",
    "again",
    "over",
    "under",
    "up",
    "down",
    "out",
    "off",
    "between",
    "through",
    "during",
    "before",
    "after",
    "above",
    "below",
];

/// Reduce a plural token to a likely singular so “catalysts” still finds
/// documents that only say “catalyst” (FTS5 has no stemming).
fn singular_candidate(token: &str) -> Option<String> {
    let n = token.chars().count();
    if n >= 5 && token.ends_with("ies") {
        return Some(format!("{}y", &token[..token.len() - 3]));
    }
    if n >= 4
        && token.ends_with("s")
        && !token.ends_with("ss")
        && !token.ends_with("us")
        && !token.ends_with("is")
    {
        return Some(token[..token.len() - 1].to_string());
    }
    None
}

/// One FTS group per meaningful token: `"catalysts" OR "catalyst"`.
fn fts_token_group(token: &str) -> String {
    match singular_candidate(token) {
        Some(stem) if stem != token => format!("(\"{}\" OR \"{}\")", token, stem),
        _ => format!("\"{}\"", token),
    }
}

fn sanitize_fts_tokens(query: &str) -> Vec<String> {
    let raw: Vec<String> = query
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.len() >= 2)
        .take(16)
        .map(|w| w.to_lowercase())
        .collect();
    let filtered: Vec<String> = raw
        .iter()
        .filter(|w| !FTS_STOPWORDS.contains(&w.as_str()))
        .cloned()
        .collect();
    if filtered.is_empty() {
        raw
    } else {
        filtered
    }
}

/// Pull "quoted phrases" out of a query. Returns the normalised phrases
/// (lowercase, single-spaced) and the remaining text. A quoted phrase is matched
/// as an FTS5 phrase so "activation energy" requires the words to be adjacent.
fn extract_quoted_phrases(query: &str) -> (Vec<String>, String) {
    let mut phrases = Vec::new();
    let mut rest = String::new();
    let mut in_quote = false;
    let mut buf = String::new();
    for ch in query.chars() {
        if ch == '"' {
            if in_quote {
                let words: Vec<String> = buf
                    .split(|c: char| !c.is_alphanumeric())
                    .filter(|w| w.len() >= 2)
                    .map(|w| w.to_lowercase())
                    .collect();
                if words.len() >= 2 {
                    phrases.push(words.join(" "));
                } else if words.len() == 1 {
                    // A one-word quoted string is just a term.
                    rest.push(' ');
                    rest.push_str(&words[0]);
                }
                buf.clear();
            }
            in_quote = !in_quote;
            rest.push(' ');
        } else if in_quote {
            buf.push(ch);
        } else {
            rest.push(ch);
        }
    }
    if in_quote && !buf.trim().is_empty() {
        // Unterminated quote: fall back to ordinary terms.
        rest.push(' ');
        rest.push_str(&buf);
    }
    (phrases, rest)
}

fn fts_phrase(phrase: &str) -> String {
    format!("\"{}\"", phrase)
}

/// True when any *folder* component of the relative path is a dot-folder such
/// as `.cloud-attachments`. Such folders hold machine-generated scrapes that
/// otherwise dominate content search.
fn is_dot_folder_path(relative_path: &str) -> bool {
    let segments: Vec<&str> = relative_path.split(['/', '\\']).collect();
    let folder_count = segments.len().saturating_sub(1);
    segments
        .iter()
        .take(folder_count)
        .any(|s| s.starts_with('.') && *s != "." && *s != "..")
}

fn fts_query(conn: &Connection, match_expr: &str, limit: u32) -> Result<Vec<ContentHit>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT e.id, e.parent_id, e.name, e.relative_path, e.absolute_path, e.extension,
                    e.entry_type, e.file_size, e.modified_at,
                    snippet(document_chunks_fts, 0, '[', ']', '…', 14) AS snip,
                    bm25(document_chunks_fts) AS rank,
                    c.id AS chunk_id
             FROM document_chunks_fts
             JOIN document_chunks c ON c.id = document_chunks_fts.rowid
             JOIN filesystem_entries e ON e.id = c.entry_id
             WHERE document_chunks_fts MATCH ?1
               AND e.relative_path NOT LIKE '%/.%'
             ORDER BY rank ASC
             LIMIT ?2",
        )
        .map_err(|e| format!("Could not prepare content search: {}", e))?;
    // Fetch a generous pool so the per-entry chunk cap and dot-folder filter can
    // be applied without a single huge document starving the result list.
    let pool = std::cmp::max((limit as i64) * 50, 500);
    let rows = stmt
        .query_map(params![match_expr, pool], |row| {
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
            let snippet: String = row.get(9)?;
            let rank: f64 = row.get(10)?;
            let chunk_id: i64 = row.get(11)?;
            Ok(ContentHit {
                entry,
                snippet,
                score: -rank,
                source: "content".to_string(),
                chunk_id: Some(chunk_id),
            })
        })
        .map_err(|e| format!("Could not run content search: {}", e))?;
    let mut out: Vec<ContentHit> = Vec::new();
    let mut per_entry: HashMap<i64, usize> = HashMap::new();
    for row in rows {
        let hit = row.map_err(|e| format!("Could not read content hit: {}", e))?;
        if is_dot_folder_path(&hit.entry.relative_path) {
            continue;
        }
        let seen = per_entry.entry(hit.entry.id).or_insert(0);
        if *seen >= MAX_CHUNKS_PER_ENTRY {
            continue;
        }
        *seen += 1;
        out.push(hit);
        if out.len() >= limit as usize {
            break;
        }
    }
    Ok(out)
}

/// FTS search over indexed document chunks. Falls back to name LIKE search.
pub fn search_content_conn(
    conn: &Connection,
    query: &str,
    limit: u32,
) -> Result<Vec<ContentHit>, String> {
    if limit == 0 {
        return Ok(Vec::new());
    }
    let limit = limit.clamp(1, 50);
    let (phrases, rest) = extract_quoted_phrases(query);
    let parsed = sanitize_fts_tokens(&rest);
    if phrases.is_empty() && parsed.is_empty() {
        return Ok(Vec::new());
    }
    // AND first: quoted phrases are mandatory and each term expands to its
    // plural/singular group. If that is too strict we broaden to OR.
    let mut clauses: Vec<String> = phrases.iter().map(|p| fts_phrase(p)).collect();
    clauses.extend(parsed.iter().map(|t| fts_token_group(t)));
    let and_expr = clauses.join(" AND ");
    let mut hits = fts_query(conn, &and_expr, limit)?;
    if hits.is_empty() {
        let or_expr = if phrases.is_empty() {
            parsed
                .iter()
                .map(|t| fts_token_group(t))
                .collect::<Vec<_>>()
                .join(" OR ")
        } else if parsed.is_empty() {
            phrases
                .iter()
                .map(|p| fts_phrase(p))
                .collect::<Vec<_>>()
                .join(" OR ")
        } else {
            // Keep the phrase requirement, relax the loose terms.
            let p = phrases
                .iter()
                .map(|p| fts_phrase(p))
                .collect::<Vec<_>>()
                .join(" AND ");
            let t = parsed
                .iter()
                .map(|t| fts_token_group(t))
                .collect::<Vec<_>>()
                .join(" OR ");
            format!("({}) AND ({})", p, t)
        };
        hits = fts_query(conn, &or_expr, limit)?;
        if hits.is_empty() && !phrases.is_empty() && !parsed.is_empty() {
            // The phrase alone is still a better answer than unrelated term matches.
            let p = phrases
                .iter()
                .map(|p| fts_phrase(p))
                .collect::<Vec<_>>()
                .join(" AND ");
            hits = fts_query(conn, &p, limit)?;
        }
    }
    if !hits.is_empty() {
        return Ok(hits);
    }
    // Fallback: case-insensitive name LIKE.
    let name_hits = db::search_conn(conn, query, limit)?;
    Ok(name_hits
        .into_iter()
        .filter(|entry| !is_dot_folder_path(&entry.relative_path))
        .map(|entry| ContentHit {
            entry,
            snippet: String::new(),
            score: 0.1,
            source: "name".to_string(),
            chunk_id: None,
        })
        .collect())
}

// ------------------------------------------------------------------ virtual collections

/// Turn a lowercase topic term into a display title: `kinetics` -> `Kinetics`,
/// `cell_division` -> `Cell Division`.
fn topic_title(topic: &str) -> String {
    topic
        .split(['_', '-'])
        .filter(|w| !w.is_empty())
        .map(|w| {
            let mut chars = w.chars();
            match chars.next() {
                Some(c) => format!("{}{}", c.to_uppercase(), chars.as_str()),
                None => String::new(),
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// Deterministic topic clustering from the TF-IDF model.
///
/// One collection per topic whose document frequency is between 3 and 20% of
/// the indexed documents (minimum 3 files). Each document joins the collection
/// of its highest-scoring qualifying topic. Rebuilds the stored
/// `virtual_collections` + items tables (model 'deterministic') and deletes
/// stale collections, so repeated runs are idempotent.
pub fn rebuild_virtual_collections_conn(
    conn: &Connection,
) -> Result<Vec<VirtualCollection>, String> {
    let model = compute_topic_model(conn)?;
    let n_docs = model.n_docs;
    let max_df = ((n_docs as f64) * COLLECTION_DF_MAX_FRACTION).floor() as usize;
    let qualifies = |term: &str| -> bool {
        let d = model.df.get(term).copied().unwrap_or(0);
        d >= COLLECTION_DF_MIN && d <= max_df
    };

    // Source-code files are indexed for search, but their identifiers
    // ('client', 'cursor', 'endblock') make poor collection names: keep
    // collections to prose/notes/data documents when possible.
    let mut doc_types: HashMap<i64, String> = HashMap::new();
    if let Ok(mut stmt) = conn.prepare("SELECT entry_id, doc_type FROM document_classifications") {
        if let Ok(rows) = stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))
        {
            for row in rows.flatten() {
                doc_types.insert(row.0, row.1);
            }
        }
    }

    let mut topic_docs: HashMap<String, Vec<i64>> = HashMap::new();
    let mut entry_ids: Vec<&i64> = model.scores.keys().collect();
    entry_ids.sort_unstable();
    for entry_id in entry_ids {
        if doc_types
            .get(entry_id)
            .map(|t| t == "code")
            .unwrap_or(false)
        {
            continue;
        }
        let scores = match model.scores.get(entry_id) {
            Some(s) => s,
            None => continue,
        };
        // Group by the document's highest-scoring topic that qualifies.
        if let Some((term, _)) = scores.iter().find(|(t, _)| qualifies(t)) {
            topic_docs.entry(term.clone()).or_default().push(*entry_id);
        }
    }

    let mut clusters: Vec<(String, Vec<i64>)> = topic_docs
        .into_iter()
        .filter(|(_, docs)| docs.len() >= COLLECTION_DF_MIN)
        .collect();
    for (_, docs) in clusters.iter_mut() {
        docs.sort_unstable();
        docs.dedup();
    }
    clusters.sort_by(|a, b| b.1.len().cmp(&a.1.len()).then_with(|| a.0.cmp(&b.0)));
    clusters.truncate(MAX_COLLECTIONS);

    let now = unix_ms();
    let tx = conn
        .unchecked_transaction()
        .map_err(|e| format!("Could not start collection transaction: {}", e))?;
    // Drop every previously generated collection (and its items) so stale
    // "Topic: <word>" collections from older versions disappear.
    tx.execute(
        "DELETE FROM virtual_collections WHERE model = ?1 OR title LIKE 'Topic: %'",
        params![COLLECTION_MODEL],
    )
    .map_err(|e| format!("Could not clear virtual collections: {}", e))?;

    let mut out = Vec::new();
    for (topic, entry_ids) in clusters {
        let title = format!("{} Notes", topic_title(&topic));
        let description = format!("{} documents about {}", entry_ids.len(), topic);
        tx.execute(
            "INSERT INTO virtual_collections (title, description, model, created_at)
             VALUES (?1, ?2, ?3, ?4)",
            params![title, description, COLLECTION_MODEL, now],
        )
        .map_err(|e| format!("Could not insert collection: {}", e))?;
        let id = tx.last_insert_rowid();
        for entry_id in &entry_ids {
            tx.execute(
                "INSERT OR IGNORE INTO virtual_collection_items (collection_id, entry_id)
                 VALUES (?1, ?2)",
                params![id, entry_id],
            )
            .map_err(|e| format!("Could not insert collection item: {}", e))?;
        }
        out.push(VirtualCollection {
            id,
            title,
            description,
            entry_ids,
            model: COLLECTION_MODEL.to_string(),
            created_at: now,
        });
    }
    tx.commit()
        .map_err(|e| format!("Could not commit virtual collections: {}", e))?;
    Ok(out)
}

pub fn list_virtual_collections_conn(conn: &Connection) -> Result<Vec<VirtualCollection>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, title, description, model, created_at
             FROM virtual_collections ORDER BY id ASC",
        )
        .map_err(|e| format!("Could not read collections: {}", e))?;
    let rows = stmt
        .query_map([], |row| {
            Ok(VirtualCollection {
                id: row.get(0)?,
                title: row.get(1)?,
                description: row.get(2)?,
                entry_ids: Vec::new(),
                model: row.get(3)?,
                created_at: row.get(4)?,
            })
        })
        .map_err(|e| format!("Could not read collections: {}", e))?;
    let mut out = Vec::new();
    for row in rows {
        let mut coll = row.map_err(|e| format!("Could not read collection: {}", e))?;
        let mut item_stmt = conn
            .prepare(
                "SELECT entry_id FROM virtual_collection_items
                 WHERE collection_id = ?1 ORDER BY entry_id ASC",
            )
            .map_err(|e| format!("Could not read collection items: {}", e))?;
        let items = item_stmt
            .query_map(params![coll.id], |row| row.get::<_, i64>(0))
            .map_err(|e| format!("Could not read collection items: {}", e))?;
        for item in items {
            coll.entry_ids
                .push(item.map_err(|e| format!("Could not read collection item: {}", e))?);
        }
        out.push(coll);
    }
    Ok(out)
}

/// Load collections, rebuilding them from classifications if none are stored yet.
pub fn get_virtual_collections(db: &Db) -> Result<Vec<VirtualCollection>, String> {
    let existing = db.with_connection_mut(|conn| list_virtual_collections_conn(conn))?;
    if !existing.is_empty() {
        return Ok(existing);
    }
    db.with_connection_mut(|conn| {
        let has_classifications: i64 = conn
            .query_row("SELECT COUNT(*) FROM document_classifications", [], |row| {
                row.get(0)
            })
            .unwrap_or(0);
        if has_classifications == 0 {
            return Ok(Vec::new());
        }
        let collections = rebuild_virtual_collections_conn(conn)?;
        let _ = crate::world::sync_overlay_conn(conn);
        Ok(collections)
    })
}

// ------------------------------------------------------------------ indexing job

struct IndexFile {
    entry: FsEntry,
}

fn open_worker_conn(db_path: &Path) -> Result<Connection, String> {
    let conn =
        Connection::open(db_path).map_err(|e| format!("Could not open content DB: {}", e))?;
    conn.busy_timeout(Duration::from_secs(5))
        .map_err(|e| format!("Could not set busy timeout: {}", e))?;
    conn.pragma_update(None, "journal_mode", "WAL")
        .map_err(|e| format!("Could not enable WAL: {}", e))?;
    conn.pragma_update(None, "foreign_keys", "ON")
        .map_err(|e| format!("Could not enable foreign keys: {}", e))?;
    db::ensure_schema(&conn)?;
    Ok(conn)
}

fn load_root_name(conn: &Connection) -> String {
    conn.query_row(
        "SELECT name FROM filesystem_entries WHERE relative_path = '' AND entry_type = 'folder' LIMIT 1",
        [],
        |row| row.get::<_, String>(0),
    )
    .optional()
    .ok()
    .flatten()
    .unwrap_or_else(|| "Root".to_string())
}

/// Cap on files that enter the content index. `FILEQUEST_MAX_INDEX_FILES`
/// overrides it at runtime. When the cap is hit, `content_index_truncated` is
/// recorded in app_state so the fact is visible rather than silently dropping
/// every file after the 500th alphabetically (research: docs/research/D07).
fn max_index_files() -> usize {
    std::env::var("FILEQUEST_MAX_INDEX_FILES")
        .ok()
        .and_then(|value| value.trim().parse::<usize>().ok())
        .filter(|count| *count > 0)
        .unwrap_or(MAX_INDEX_FILES)
}

fn load_indexable_files(conn: &Connection) -> Result<Vec<IndexFile>, String> {
    let cap = max_index_files();
    let mut truncated = false;
    let mut stmt = conn
        .prepare(
            "SELECT id, parent_id, name, relative_path, absolute_path, extension,
                    entry_type, file_size, modified_at
             FROM filesystem_entries
             WHERE entry_type = 'file'
             ORDER BY relative_path COLLATE NOCASE ASC, id ASC",
        )
        .map_err(|e| format!("Could not list files: {}", e))?;
    let rows = stmt
        .query_map([], |row| {
            Ok(FsEntry {
                id: row.get(0)?,
                parent_id: row.get(1)?,
                name: row.get(2)?,
                relative_path: row.get(3)?,
                absolute_path: row.get(4)?,
                extension: row.get(5)?,
                entry_type: row.get(6)?,
                file_size: row.get(7)?,
                modified_at: row.get(8)?,
            })
        })
        .map_err(|e| format!("Could not list files: {}", e))?;
    let mut out = Vec::new();
    for row in rows {
        let entry = row.map_err(|e| format!("Could not read file row: {}", e))?;
        if let Some(ext) = entry.extension.as_deref() {
            if supported_extension(ext) {
                out.push(IndexFile { entry });
                if out.len() >= cap {
                    truncated = true;
                    break;
                }
            }
        }
    }
    db::set_state_conn(
        conn,
        "content_index_truncated",
        if truncated { "1" } else { "0" },
    )?;
    Ok(out)
}

/// Wipe every derived content table when the stored algorithm version differs
/// from `CONTENT_INDEX_VERSION`, so stale junk from an older algorithm is
/// rebuilt by the normal run. Returns true when a wipe happened.
fn ensure_index_version(conn: &Connection) -> Result<bool, String> {
    let stored = db::get_state_conn(conn, CONTENT_INDEX_VERSION_KEY)?
        .and_then(|v| v.trim().parse::<i64>().ok());
    if stored == Some(CONTENT_INDEX_VERSION) {
        return Ok(false);
    }
    conn.execute_batch(
        "DELETE FROM document_chunks;
         DELETE FROM document_content;
         DELETE FROM document_classifications;
         DELETE FROM virtual_collections;",
    )
    .map_err(|e| format!("Could not reset content index: {}", e))?;
    Ok(true)
}

fn mark_index_version(conn: &Connection) -> Result<(), String> {
    db::set_state_conn(
        conn,
        CONTENT_INDEX_VERSION_KEY,
        &CONTENT_INDEX_VERSION.to_string(),
    )
}

fn already_indexed(conn: &Connection, entry: &FsEntry) -> Result<bool, String> {
    let row: Option<(Option<i64>, Option<i64>)> = conn
        .query_row(
            "SELECT file_size, modified_at FROM document_content WHERE entry_id = ?1",
            params![entry.id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(|e| format!("Could not check content cache: {}", e))?;
    Ok(matches!(row, Some((fs, ma)) if fs == entry.file_size && ma == entry.modified_at))
}

fn index_one(conn: &Connection, entry: &FsEntry, root_name: &str) -> Result<(), String> {
    let ext = entry.extension.clone().unwrap_or_default();
    let extracted = extract::extract_text(Path::new(&entry.absolute_path), &ext)?;
    let text = extracted.text;
    let chunks = chunk_text(&text, 1000, 150);
    let insight = deterministic_classification(entry, &text, root_name);
    let content_hash = format!(
        "{:x}",
        crate::world::fnv1a(&text.chars().take(4096).collect::<String>())
    );

    let tx = conn
        .unchecked_transaction()
        .map_err(|e| format!("Could not start index transaction: {}", e))?;
    tx.execute(
        "DELETE FROM document_chunks WHERE entry_id = ?1",
        params![entry.id],
    )
    .map_err(|e| format!("Could not clear old chunks: {}", e))?;
    tx.execute(
        "INSERT INTO document_content
            (entry_id, content_hash, mime, text, char_count, file_size, modified_at, extracted_at, state)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'ok')
         ON CONFLICT(entry_id) DO UPDATE SET
            content_hash = excluded.content_hash,
            mime = excluded.mime,
            text = excluded.text,
            char_count = excluded.char_count,
            file_size = excluded.file_size,
            modified_at = excluded.modified_at,
            extracted_at = excluded.extracted_at,
            state = excluded.state",
        params![
            entry.id,
            content_hash,
            extracted.mime,
            text,
            text.chars().count() as i64,
            entry.file_size,
            entry.modified_at,
            unix_ms()
        ],
    )
    .map_err(|e| format!("Could not store extracted content: {}", e))?;
    {
        let mut stmt = tx
            .prepare(
                "INSERT INTO document_chunks (entry_id, chunk_index, text)
                 VALUES (?1, ?2, ?3)",
            )
            .map_err(|e| format!("Could not prepare chunk insert: {}", e))?;
        for (i, chunk) in chunks.iter().enumerate() {
            stmt.execute(params![entry.id, i as i64, chunk])
                .map_err(|e| format!("Could not store chunk: {}", e))?;
        }
    }
    save_insight_conn(&tx, &insight)?;
    tx.commit()
        .map_err(|e| format!("Could not commit document index: {}", e))?;
    Ok(())
}

/// Run the content indexing job on its own SQLite connection.
pub fn run_content_index(
    db_path: PathBuf,
    status: Arc<Mutex<ContentStatus>>,
    cancel: Arc<AtomicBool>,
) {
    let conn = match open_worker_conn(&db_path) {
        Ok(c) => c,
        Err(e) => {
            set_status(&status, |s| {
                s.state = ContentState::Error;
                s.message = Some(e.clone());
                s.errors.push(e);
            });
            return;
        }
    };

    // Rebuild derived data when the indexing algorithm has changed.
    if let Err(e) = ensure_index_version(&conn) {
        set_status(&status, |s| {
            s.state = ContentState::Error;
            s.message = Some(e.clone());
            s.errors.push(e);
        });
        return;
    }

    let files = match load_indexable_files(&conn) {
        Ok(f) => f,
        Err(e) => {
            set_status(&status, |s| {
                s.state = ContentState::Error;
                s.message = Some(e.clone());
                s.errors.push(e);
            });
            return;
        }
    };
    let root_name = load_root_name(&conn);
    let total = files.len() as u32;
    set_status(&status, |s| {
        s.state = ContentState::Indexing;
        s.total_files = total;
        s.indexed_files = 0;
        s.skipped_files = 0;
        s.failed_files = 0;
        s.current_path = None;
        s.errors.clear();
        s.message = Some(format!("Indexing {} files...", total));
    });

    let mut indexed = 0u32;
    let mut skipped = 0u32;
    let mut failed = 0u32;
    let started = std::time::Instant::now();

    for item in &files {
        if cancel.load(Ordering::SeqCst) {
            set_status(&status, |s| {
                s.state = ContentState::Cancelled;
                s.current_path = None;
                s.message = Some("Content indexing cancelled.".to_string());
            });
            return;
        }
        if started.elapsed().as_secs() > 300 {
            set_status(&status, |s| {
                s.message = Some("Content indexing stopped after 5 minutes.".to_string());
            });
            break;
        }
        let entry = &item.entry;
        set_status(&status, |s| {
            s.current_path = Some(entry.relative_path.clone());
        });
        match already_indexed(&conn, entry) {
            Ok(true) => {
                skipped += 1;
            }
            Ok(false) => match index_one(&conn, entry, &root_name) {
                Ok(()) => indexed += 1,
                Err(e) => {
                    failed += 1;
                    set_status(&status, |s| {
                        if s.errors.len() < 50 {
                            s.errors.push(format!("{}: {}", entry.relative_path, e));
                        }
                    });
                }
            },
            Err(e) => {
                failed += 1;
                set_status(&status, |s| {
                    if s.errors.len() < 50 {
                        s.errors.push(format!("{}: {}", entry.relative_path, e));
                    }
                });
            }
        }
        set_status(&status, |s| {
            s.indexed_files = indexed;
            s.skipped_files = skipped;
            s.failed_files = failed;
        });
    }

    if cancel.load(Ordering::SeqCst) {
        set_status(&status, |s| {
            s.state = ContentState::Cancelled;
            s.current_path = None;
            s.message = Some("Content indexing cancelled.".to_string());
        });
        return;
    }

    // Corpus-wide TF-IDF topics: needs the whole corpus, so it runs after the
    // indexing loop. Then rebuild collections from the fresh topics.
    if let Err(e) = recompute_topics_conn(&conn) {
        set_status(&status, |s| {
            s.errors.push(format!("Topics: {}", e));
        });
    }
    match rebuild_virtual_collections_conn(&conn) {
        Ok(_) => {}
        Err(e) => {
            set_status(&status, |s| {
                s.errors.push(format!("Collections: {}", e));
            });
        }
    }
    if let Err(e) = crate::world::sync_overlay_conn(&conn) {
        set_status(&status, |s| {
            s.errors.push(format!("World overlay: {}", e));
        });
    }
    if let Err(e) = mark_index_version(&conn) {
        set_status(&status, |s| {
            s.errors.push(format!("Index version: {}", e));
        });
    }

    set_status(&status, |s| {
        s.state = ContentState::Done;
        s.total_files = total;
        s.indexed_files = indexed;
        s.skipped_files = skipped;
        s.failed_files = failed;
        s.current_path = None;
        s.message = Some(format!(
            "Indexed {} files ({} skipped, {} failed).",
            indexed, skipped, failed
        ));
    });
}

/// Ensure max preview image size constant is visible to tests.
pub fn max_extract_bytes() -> u64 {
    MAX_EXTRACT_BYTES
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    // ---------------------------------------------------------- subject

    #[test]
    fn subject_comes_from_the_second_path_segment() {
        assert_eq!(
            subject_for("Textbooks/Computer_Science/ia.py"),
            "Computer Science"
        );
        assert_eq!(subject_for("IB Y1/Physics/notes.md"), "Physics");
        assert_eq!(
            subject_for("Textbooks/Computer_Science/Unit_1/ia.py"),
            "Computer Science"
        );
        // Two segments: use the first segment.
        assert_eq!(subject_for("Bio/plant_0.txt"), "Bio");
        // A file directly in the root has no subject folder.
        assert_eq!(subject_for("readme.md"), "");
        assert_eq!(subject_for(""), "");
    }

    #[test]
    fn classification_never_uses_the_root_folder_name() {
        let entry = FsEntry {
            id: 7,
            parent_id: None,
            name: "ia.py".to_string(),
            relative_path: "Textbooks/Computer_Science/ia.py".to_string(),
            absolute_path: "C:/root/Textbooks/Computer_Science/ia.py".to_string(),
            extension: Some("py".to_string()),
            entry_type: "file".to_string(),
            file_size: Some(10),
            modified_at: Some(0),
        };
        let insight = deterministic_classification(&entry, "def solve(): pass", "Textbooks");
        assert_eq!(insight.subject.as_deref(), Some("Computer Science"));
        assert_ne!(insight.subject.as_deref(), Some("Textbooks"));
        // Topics are filled in by the corpus-wide TF-IDF pass, not here.
        assert!(insight.topics.is_empty());
    }

    // ---------------------------------------------------------- tokenizer

    #[test]
    fn tokenizer_keeps_only_topic_like_terms() {
        let text = "Kinetics, thermodynamics! 4score ab abc abcd cell_division \
                    self None True False len print import return class const \
                    function void int str def var let console typeof assert unwrap";
        let terms = tokenize_terms(text);
        assert!(terms.contains(&"kinetics".to_string()));
        assert!(terms.contains(&"thermodynamics".to_string()));
        assert!(terms.contains(&"abcd".to_string()));
        assert!(terms.contains(&"cell_division".to_string()));
        // Rejected shapes.
        assert!(!terms.contains(&"4score".to_string()));
        assert!(!terms.contains(&"ab".to_string()));
        assert!(!terms.contains(&"abc".to_string()));
        // Stopwords / code identifiers.
        for banned in [
            "self", "none", "true", "false", "len", "print", "import", "return", "class", "const",
            "function", "void", "int", "str", "def", "var", "let", "console", "typeof", "assert",
            "unwrap",
        ] {
            assert!(
                !terms.contains(&banned.to_string()),
                "'{}' should have been dropped",
                banned
            );
        }
    }

    // ---------------------------------------------------------- TF-IDF

    fn memory_db() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        db::ensure_schema(&conn).unwrap();
        conn
    }

    fn insert_doc(conn: &Connection, rel: &str, text: &str) -> i64 {
        let name = rel.rsplit('/').next().unwrap_or(rel);
        conn.execute(
            "INSERT INTO filesystem_entries
                (parent_id, name, relative_path, absolute_path, extension, entry_type,
                 file_size, modified_at, last_scanned_at)
             VALUES (NULL, ?1, ?2, ?3, 'txt', 'file', ?4, 0, 0)",
            params![name, rel, format!("C:/root/{}", rel), text.len() as i64],
        )
        .unwrap();
        let id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO document_content
                (entry_id, content_hash, mime, text, char_count, file_size, modified_at,
                 extracted_at, state)
             VALUES (?1, 'h', 'text/plain', ?2, ?3, ?3, 0, 0, 'ok')",
            params![id, text, text.chars().count() as i64],
        )
        .unwrap();
        id
    }

    /// 20 documents: `kinetics` in 4 (df=4 -> 20%), `titration` in 2 (df=2),
    /// `archive` in 14 (> 35%, boilerplate) and a one-off word (df=1).
    fn seed_corpus(conn: &Connection) -> Vec<i64> {
        let mut ids = Vec::new();
        for i in 0..20 {
            let rel = format!("Textbooks/Physics/doc_{}.txt", i);
            let text = if i < 4 {
                format!("kinetics {}", "kinetics ".repeat(30))
            } else if i < 6 {
                "titration burette titration burette".to_string()
            } else {
                format!(
                    "archive archive archive {}",
                    if i == 19 { "solo999" } else { "archive" }
                )
            };
            ids.push(insert_doc(conn, &rel, &text));
        }
        ids
    }

    fn topics_of(conn: &Connection, entry_id: i64) -> Vec<String> {
        let json: String = conn
            .query_row(
                "SELECT topics_json FROM document_classifications WHERE entry_id = ?1",
                params![entry_id],
                |row| row.get(0),
            )
            .unwrap_or_else(|_| "[]".to_string());
        serde_json::from_str(&json).unwrap_or_default()
    }

    #[test]
    fn tfidf_topic_filter_drops_boilerplate_and_singletons() {
        let conn = memory_db();
        let ids = seed_corpus(&conn);
        let model = compute_topic_model(&conn).unwrap();
        assert_eq!(model.n_docs, 20);
        assert_eq!(model.df.get("kinetics"), Some(&4));
        assert_eq!(model.df.get("titration"), Some(&2));
        assert_eq!(model.df.get("archive"), Some(&14));

        // df=4 and df=2 are kept; boilerplate (df=14 > 35%) and singletons are not.
        let kinetic_topics = model.topics_for(ids[0], MAX_TOPICS_PER_DOC);
        assert_eq!(kinetic_topics, vec!["kinetics".to_string()]);
        assert_eq!(model.df.get("burette"), Some(&2));
        let titration_topics = model.topics_for(ids[4], MAX_TOPICS_PER_DOC);
        assert!(titration_topics.contains(&"titration".to_string()));
        assert!(titration_topics.contains(&"burette".to_string()));
        for id in &ids[6..] {
            let topics = model.topics_for(*id, MAX_TOPICS_PER_DOC);
            assert!(
                !topics.contains(&"archive".to_string()),
                "boilerplate leaked"
            );
            assert!(!topics.contains(&"solo999".to_string()), "singleton leaked");
        }
        // Never more than five topics per document.
        for id in &ids {
            assert!(model.topics_for(*id, MAX_TOPICS_PER_DOC).len() <= MAX_TOPICS_PER_DOC);
        }
    }

    #[test]
    fn recompute_topics_merges_document_frequency_across_the_corpus() {
        let conn = memory_db();
        let ids = seed_corpus(&conn);
        recompute_topics_conn(&conn).unwrap();
        // Idempotent.
        recompute_topics_conn(&conn).unwrap();

        assert_eq!(topics_of(&conn, ids[0]), vec!["kinetics".to_string()]);
        assert!(topics_of(&conn, ids[4]).contains(&"titration".to_string()));
        assert!(topics_of(&conn, ids[10]).is_empty());
    }

    #[test]
    fn virtual_collections_are_titled_from_tfidf_topics() {
        let conn = memory_db();
        let ids = seed_corpus(&conn);
        recompute_topics_conn(&conn).unwrap();
        let collections = rebuild_virtual_collections_conn(&conn).unwrap();
        assert_eq!(collections.len(), 1);
        let c = &collections[0];
        assert_eq!(c.title, "Kinetics Notes");
        assert_eq!(c.description, "4 documents about kinetics");
        let mut got = c.entry_ids.clone();
        got.sort_unstable();
        assert_eq!(got, ids[0..4].to_vec());
        assert!(collections.iter().all(|c| !c.title.starts_with("Topic: ")));

        // Rebuilding again is idempotent and leaves no stale rows.
        let again = rebuild_virtual_collections_conn(&conn).unwrap();
        assert_eq!(again.len(), 1);
        assert_eq!(again[0].title, "Kinetics Notes");
        let stored = list_virtual_collections_conn(&conn).unwrap();
        assert_eq!(stored.len(), 1);
    }

    #[test]
    fn stale_topic_collections_are_removed_on_recompute() {
        let conn = memory_db();
        seed_corpus(&conn);
        conn.execute(
            "INSERT INTO virtual_collections (title, description, model, created_at)
             VALUES ('Topic: member', 'stale junk', 'deterministic', 0)",
            [],
        )
        .unwrap();
        recompute_topics_conn(&conn).unwrap();
        rebuild_virtual_collections_conn(&conn).unwrap();
        let titles: Vec<String> = list_virtual_collections_conn(&conn)
            .unwrap()
            .into_iter()
            .map(|c| c.title)
            .collect();
        assert!(!titles.iter().any(|t| t == "Topic: member"), "{:?}", titles);
        assert!(titles.contains(&"Kinetics Notes".to_string()));
    }

    #[test]
    fn index_version_wipe_is_detected_and_recorded() {
        let conn = memory_db();
        let ids = seed_corpus(&conn);
        assert_eq!(ids.len(), 20);
        recompute_topics_conn(&conn).unwrap();
        assert!(ensure_index_version(&conn).unwrap(), "first run wipes");
        let remaining: i64 = conn
            .query_row("SELECT COUNT(*) FROM document_content", [], |r| r.get(0))
            .unwrap();
        assert_eq!(remaining, 0);
        let classifications: i64 = conn
            .query_row("SELECT COUNT(*) FROM document_classifications", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(classifications, 0);

        mark_index_version(&conn).unwrap();
        assert!(
            !ensure_index_version(&conn).unwrap(),
            "same version keeps data"
        );
    }

    #[test]
    fn dot_folder_paths_are_recognised() {
        assert!(is_dot_folder_path(".cloud-attachments/scrape.json"));
        assert!(is_dot_folder_path(
            "Textbooks/.cloud-attachments/scrape.json"
        ));
        assert!(is_dot_folder_path("a/.hidden/b/c.txt"));
        assert!(!is_dot_folder_path("Textbooks/Computer_Science/ia.py"));
        // A dot *file* inside a normal folder is not a dot-folder path.
        assert!(!is_dot_folder_path("Textbooks/notes/.env"));
        assert!(!is_dot_folder_path("notes.txt"));
    }

    #[test]
    fn topic_titles_are_human_readable() {
        assert_eq!(topic_title("kinetics"), "Kinetics");
        assert_eq!(topic_title("cell_division"), "Cell Division");
        assert_eq!(topic_title("half-life"), "Half Life");
    }

    #[test]
    fn content_search_caps_chunks_per_entry_and_skips_dot_folders() {
        let conn = memory_db();
        let name = |rel: &str| rel.rsplit('/').next().unwrap_or(rel).to_string();
        // One huge scraped document with 20 matching chunks.
        conn.execute(
            "INSERT INTO filesystem_entries
                (parent_id, name, relative_path, absolute_path, extension, entry_type,
                 file_size, modified_at, last_scanned_at)
             VALUES (NULL, ?1, ?2, ?3, 'json', 'file', 1, 0, 0)",
            params![
                name("Textbooks/scrape.json"),
                "Textbooks/scrape.json",
                "C:/root/Textbooks/scrape.json"
            ],
        )
        .unwrap();
        let big = conn.last_insert_rowid();
        // One normal note with a single matching chunk.
        conn.execute(
            "INSERT INTO filesystem_entries
                (parent_id, name, relative_path, absolute_path, extension, entry_type,
                 file_size, modified_at, last_scanned_at)
             VALUES (NULL, ?1, ?2, ?3, 'txt', 'file', 1, 0, 0)",
            params![
                name("Textbooks/notes.txt"),
                "Textbooks/notes.txt",
                "C:/root/Textbooks/notes.txt"
            ],
        )
        .unwrap();
        let note = conn.last_insert_rowid();
        // One document inside a dot-folder that must never be returned.
        conn.execute(
            "INSERT INTO filesystem_entries
                (parent_id, name, relative_path, absolute_path, extension, entry_type,
                 file_size, modified_at, last_scanned_at)
             VALUES (NULL, ?1, ?2, ?3, 'json', 'file', 1, 0, 0)",
            params![
                name(".cloud-attachments/hidden.json"),
                ".cloud-attachments/hidden.json",
                "C:/root/.cloud-attachments/hidden.json"
            ],
        )
        .unwrap();
        let hidden = conn.last_insert_rowid();

        for i in 0..20 {
            conn.execute(
                "INSERT INTO document_chunks (entry_id, chunk_index, text) VALUES (?1, ?2, ?3)",
                params![big, i as i64, "needle in the scraped haystack"],
            )
            .unwrap();
        }
        conn.execute(
            "INSERT INTO document_chunks (entry_id, chunk_index, text) VALUES (?1, 0, ?2)",
            params![note, "a note about a needle"],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO document_chunks (entry_id, chunk_index, text) VALUES (?1, 0, ?2)",
            params![hidden, "needle in a dot folder"],
        )
        .unwrap();

        let hits = search_content_conn(&conn, "needle", 10).unwrap();
        let for_big = hits.iter().filter(|h| h.entry.id == big).count();
        assert!(
            for_big <= MAX_CHUNKS_PER_ENTRY,
            "{} chunks of one file",
            for_big
        );
        assert!(
            !hits.iter().any(|h| h.entry.id == hidden),
            "dot-folder document leaked into results"
        );
        assert!(hits.iter().any(|h| h.entry.id == note));
    }

    #[test]
    fn quoted_phrases_require_adjacent_words() {
        let conn = memory_db();
        let make = |name: &str, text: &str| {
            conn.execute(
                "INSERT INTO filesystem_entries
                    (parent_id, name, relative_path, absolute_path, extension, entry_type,
                     file_size, modified_at, last_scanned_at)
                 VALUES (NULL, ?1, ?2, ?3, 'txt', 'file', 1, 0, 0)",
                params![
                    name,
                    format!("Textbooks/Chemistry/{}", name),
                    format!("C:/root/{}", name)
                ],
            )
            .unwrap();
            let id = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO document_chunks (entry_id, chunk_index, text) VALUES (?1, 0, ?2)",
                params![id, text],
            )
            .unwrap();
            id
        };
        let adjacent = make(
            "rates.txt",
            "The rate constant depends on activation energy of the reaction.",
        );
        let separated = make(
            "other.txt",
            "Activation happens slowly; the energy of the rate constant differs.",
        );

        let hits = search_content_conn(&conn, "\"activation energy\"", 10).unwrap();
        assert!(
            hits.iter().any(|h| h.entry.id == adjacent),
            "phrase hit missing"
        );
        assert!(
            !hits.iter().any(|h| h.entry.id == separated),
            "phrase must not match words that are not adjacent"
        );

        // Phrase + extra term: the phrase stays mandatory, the term narrows.
        let hits = search_content_conn(&conn, "\"activation energy\" reaction", 10).unwrap();
        assert!(hits.iter().any(|h| h.entry.id == adjacent));
        assert!(!hits.iter().any(|h| h.entry.id == separated));

        // Unterminated quote falls back to ordinary terms instead of failing.
        let hits = search_content_conn(&conn, "\"activation energy", 10).unwrap();
        assert!(hits.iter().any(|h| h.entry.id == adjacent));
    }
}
