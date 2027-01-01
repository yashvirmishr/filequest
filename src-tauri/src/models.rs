//! Data models shared with the frontend.
//! Every struct mirrors the TypeScript contracts in `src/contracts/types.ts`
//! and uses `#[serde(rename_all = "camelCase")]`.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FsEntry {
    pub id: i64,
    pub parent_id: Option<i64>,
    pub name: String,
    pub relative_path: String,
    pub absolute_path: String,
    pub extension: Option<String>,
    pub entry_type: String,
    pub file_size: Option<i64>,
    pub modified_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FileMetadata {
    pub entry: FsEntry,
    pub exists: bool,
    pub kind: String,
    pub readable: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ScanError {
    pub path: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ScanSummary {
    pub root_path: String,
    pub root_name: String,
    pub folders: u32,
    pub files: u32,
    pub regions: u32,
    pub duration_ms: u64,
    pub errors: Vec<ScanError>,
    /// Incremental rescan counters (0 for a full scan).
    #[serde(default)]
    pub added: u32,
    #[serde(default)]
    pub updated: u32,
    #[serde(default)]
    pub removed: u32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ScanState {
    Idle,
    Scanning,
    Done,
    Error,
    Cancelled,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ScanStatus {
    pub state: ScanState,
    pub root_path: Option<String>,
    pub folders: u32,
    pub files: u32,
    pub current_path: Option<String>,
    pub errors: Vec<ScanError>,
    pub message: Option<String>,
}

impl Default for ScanStatus {
    fn default() -> Self {
        Self {
            state: ScanState::Idle,
            root_path: None,
            folders: 0,
            files: 0,
            current_path: None,
            errors: Vec::new(),
            message: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorldObject {
    pub id: i64,
    pub region_id: i64,
    pub linked_entry_id: Option<i64>,
    pub target_region_id: Option<i64>,
    pub object_type: String,
    pub name: String,
    pub position_x: i32,
    pub position_y: i32,
    pub interaction_type: String,
    pub subtitle: Option<String>,
    pub variant: Option<String>,
    /// For `cabinet_virtual` overlay objects: the virtual collection id.
    #[serde(default)]
    pub collection_id: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorldMapData {
    pub id: i64,
    pub region_id: i64,
    pub width: i32,
    pub height: i32,
    pub tile_data: Vec<u8>,
    pub seed: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorldRegion {
    pub id: i64,
    pub name: String,
    pub theme: String,
    pub description: String,
    pub source_entry_id: Option<i64>,
    pub map_id: i64,
    pub is_overworld: bool,
    pub accent_hue: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RegionDetail {
    pub region: WorldRegion,
    pub map: WorldMapData,
    pub objects: Vec<WorldObject>,
    pub subfolders: Vec<FsEntry>,
    pub files: Vec<FsEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorldState {
    pub root_name: String,
    pub root_path: String,
    pub root_entry_id: i64,
    pub overworld: RegionDetail,
    pub regions: Vec<WorldRegion>,
    pub root_files: Vec<FsEntry>,
    pub seed: i64,
}

// ------------------------------------------------------------------ v0.2.0

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FilePreview {
    pub entry_id: i64,
    pub kind: String,
    pub text: Option<String>,
    pub truncated: bool,
    pub image_data_url: Option<String>,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ContentHit {
    pub entry: FsEntry,
    pub snippet: String,
    pub score: f64,
    pub source: String,
    /// Indexed chunk this hit came from, when it came from FTS/embeddings.
    /// Used only to fuse lexical and semantic hits on the same key in RRF
    /// (research: docs/research/D07) — not part of the frontend contract.
    #[serde(skip)]
    pub chunk_id: Option<i64>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ContentState {
    Idle,
    Indexing,
    Done,
    Error,
    Cancelled,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ContentStatus {
    pub state: ContentState,
    pub total_files: u32,
    pub indexed_files: u32,
    pub skipped_files: u32,
    pub failed_files: u32,
    pub current_path: Option<String>,
    pub errors: Vec<String>,
    pub message: Option<String>,
}

impl Default for ContentStatus {
    fn default() -> Self {
        ContentStatus {
            state: ContentState::Idle,
            total_files: 0,
            indexed_files: 0,
            skipped_files: 0,
            failed_files: 0,
            current_path: None,
            errors: Vec::new(),
            message: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiStatus {
    pub enabled: bool,
    pub provider: String,
    pub endpoint: Option<String>,
    pub model: Option<String>,
    pub has_api_key: bool,
    pub connected: Option<bool>,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiConfig {
    pub enabled: bool,
    pub provider: String,
    pub endpoint: Option<String>,
    pub model: Option<String>,
    pub api_key: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DocumentInsight {
    pub entry_id: i64,
    pub summary: Option<String>,
    pub subject: Option<String>,
    pub doc_type: Option<String>,
    pub topics: Vec<String>,
    pub key_points: Vec<String>,
    pub provider: Option<String>,
    pub generated_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RelatedFile {
    pub entry: FsEntry,
    pub score: f64,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct VirtualCollection {
    pub id: i64,
    pub title: String,
    pub description: String,
    pub entry_ids: Vec<i64>,
    pub model: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AssistantSource {
    pub entry_id: i64,
    pub name: String,
    pub relative_path: String,
    pub snippet: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AssistantAnswer {
    pub answer: String,
    pub sources: Vec<AssistantSource>,
    pub used_ai: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PlayerState {
    pub region_id: Option<i64>,
    pub tile_x: Option<i32>,
    pub tile_y: Option<i32>,
    pub discovered_region_ids: Vec<i64>,
}

impl Default for PlayerState {
    fn default() -> Self {
        PlayerState {
            region_id: None,
            tile_x: None,
            tile_y: None,
            discovered_region_ids: Vec::new(),
        }
    }
}

/* ------------------------------------------------------------------ */
/* v0.2.0 completion: embeddings + assistant conversation history      */
/* ------------------------------------------------------------------ */

/// Status of the vector-embedding index used by hybrid semantic search.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EmbeddingStatus {
    pub state: EmbeddingState,
    pub provider: Option<String>,
    pub model: Option<String>,
    pub total_chunks: u32,
    pub embedded_chunks: u32,
    pub stale: bool,
    pub message: Option<String>,
}

impl Default for EmbeddingStatus {
    fn default() -> Self {
        EmbeddingStatus {
            state: EmbeddingState::Idle,
            provider: None,
            model: None,
            total_chunks: 0,
            embedded_chunks: 0,
            stale: false,
            message: None,
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum EmbeddingState {
    Idle,
    Indexing,
    Done,
    Error,
    Cancelled,
    Unavailable,
}

/// One persisted Archivist conversation turn.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AssistantMessage {
    pub id: i64,
    pub role: String,
    pub content: String,
    pub sources: Vec<AssistantSource>,
    pub used_ai: bool,
    pub created_at: i64,
}

/// Files whose full indexed text is identical.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateGroup {
    pub content_hash: String,
    pub entries: Vec<FsEntry>,
    pub total_bytes: i64,
}

/// Assistant reply that also carries the persisted turn metadata.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AssistantReply {
    pub answer: String,
    pub sources: Vec<AssistantSource>,
    pub used_ai: bool,
    pub message_id: i64,
    /// "ai" when a provider produced the answer, "offline" for the deterministic fallback.
    pub mode: String,
}

/// One file on the personal study list (todo / doing / done + optional note).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StudyItem {
    pub entry_id: i64,
    pub entry: FsEntry,
    /// "todo" | "doing" | "done"
    pub status: String,
    pub note: String,
    pub created_at: i64,
    pub updated_at: i64,
}

/* ------------------------------------------------------------------ */
/* v0.4.0 knowledge loop: one found piece per opened note              */
/* ------------------------------------------------------------------ */

/// One knowledge piece a student found by opening a note.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct KnowledgePiece {
    pub entry_id: i64,
    pub entry: FsEntry,
    pub topic: String,
    pub text: String,
    /// "key_point" | "topic" | "subject" | "opened"
    pub kind: String,
    pub found_at: i64,
    /// Correct practice answers recorded for this note (recall evidence).
    pub recall_count: u32,
    /// First and last correct recall, for the retention (spaced) rung.
    pub first_recalled_at: Option<i64>,
    pub last_recalled_at: Option<i64>,
}

/// One topic section in the Knowledge Journal.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct JournalTopic {
    pub title: String,
    pub total: u32,
    pub found: u32,
    /// Pieces in this topic that have at least one correct recall.
    pub recalled: u32,
    pub pieces: Vec<KnowledgePiece>,
}

/// Everything the student has found, grouped by topic.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct KnowledgeJournal {
    pub topics: Vec<JournalTopic>,
    pub total_found: u32,
    /// Distinct notes with at least one correct recall (what districts count).
    pub total_recalled: u32,
}

/// Found / total counts for one topic (used by future topic displays).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TopicProgress {
    pub title: String,
    pub total: u32,
    pub found: u32,
}

/// Reply from `mark_file_found`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MarkFileFoundResult {
    pub is_new: bool,
    pub piece: KnowledgePiece,
    pub topic: String,
    pub topic_found: u32,
    pub topic_total: u32,
}

/// Reply from `record_recall`: one practice attempt's effect on a note.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RecallResult {
    pub entry_id: i64,
    pub correct: bool,
    pub recall_count: u32,
    pub last_recalled_at: i64,
    pub total_recalled: u32,
}

/// One topic slot on a building's in-world knowledge display.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct KnowledgeSlot {
    pub title: String,
    pub found: u32,
    pub total: u32,
    /// True when at least one piece for this topic is found.
    pub lit: bool,
}

/// Topic slots shown on the knowledge_display object of one building.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct KnowledgeDisplay {
    pub region_id: i64,
    pub region_name: String,
    pub slots: Vec<KnowledgeSlot>,
}
