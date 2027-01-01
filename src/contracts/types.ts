/**
 * FileQuest shared contracts.
 * Rust structs in src-tauri/src/models.rs MUST serialize to exactly these shapes
 * (serde rename_all = "camelCase").
 */

export type EntryType = "file" | "folder";

/** One row of filesystem_entries, as sent to the frontend. */
export interface FsEntry {
  id: number;
  parentId: number | null;
  name: string;
  /** Relative path from the selected root, using forward slashes. "" for the root itself. */
  relativePath: string;
  /** Absolute path on disk (informational; NEVER accepted back as input except where noted). */
  absolutePath: string;
  extension: string | null;
  entryType: EntryType;
  fileSize: number | null;
  /** Unix epoch milliseconds. */
  modifiedAt: number | null;
}

export interface FileMetadata {
  entry: FsEntry;
  exists: boolean;
  kind: string; // "document" | "image" | "audio" | "video" | "archive" | "code" | "other" | "folder"
  readable: boolean;
}

export interface ScanError {
  path: string;
  message: string;
}

export interface ScanSummary {
  rootPath: string;
  rootName: string;
  folders: number;
  files: number;
  regions: number;
  durationMs: number;
  errors: ScanError[];
  /** Incremental rescan counters (0 or absent for a full scan). */
  added?: number;
  updated?: number;
  removed?: number;
}

export type ScanState = "idle" | "scanning" | "done" | "error" | "cancelled";

export interface ScanStatus {
  state: ScanState;
  rootPath: string | null;
  folders: number;
  files: number;
  currentPath: string | null;
  errors: ScanError[];
  message: string | null;
}

/**
 * Object types placed in the world.
 *  - "building"    : overworld landmark that enters a subject region (interaction: "enter_region")
 *  - "portal"      : exit back to the overworld / entrance inside a region ("enter_overworld")
 *  - "bookshelf"   : subfolder collection inside a region ("open_folder")
 *  - "book"        : a file inside a region ("open_file" / "inspect_file")
 *  - "cabinet"     : subfolder collection (alternate look)
 *  - "noticeboard" : recent files in the overworld ("open_noticeboard")
 *  - "computer"    : search terminal ("open_search")
 *  - "tree" | "bush" | "rock" | "lantern" | "fountain" | "sign" | "flower" | "bench" : decoration / interactables
 */
export type ObjectType =
  | "building"
  | "portal"
  | "bookshelf"
  | "door"
  | "book"
  | "cabinet"
  | "noticeboard"
  | "computer"
  | "tree"
  | "bush"
  | "rock"
  | "lantern"
  | "fountain"
  | "sign"
  | "flower"
  | "bench"
  | "npc"
  | "study_desk"
  | "shrine"
  | "cabinet_virtual"
  | "knowledge_display"
  // v0.5.0 cozy interior furniture kit (decor, non-interactive)
  | "table"
  | "chair"
  | "plant"
  | "lamp"
  | "bed"
  | "counter"
  | "wardrobe"
  | "painting"
  | "shelf_decor"
  | "stool";

export type InteractionType =
  | "enter_region"
  | "enter_overworld"
  | "open_file"
  | "open_folder"
  | "open_noticeboard"
  | "open_search"
  | "open_assistant"
  | "open_collection"
  | "open_study_desk"
  | "open_journal"
  | "open_tutor"
  | "inspect"
  | "decor";

export interface WorldObject {
  id: number;
  /** Region this object belongs to. Overworld objects use the overworld region id. */
  regionId: number;
  /** The filesystem_entries row this object represents (null for decoration). */
  linkedEntryId: number | null;
  /** For buildings: the region this building leads to. */
  targetRegionId: number | null;
  objectType: ObjectType;
  name: string;
  /** Tile coordinates (16px tiles) in the containing map. */
  positionX: number;
  positionY: number;
  interactionType: InteractionType;
  /** Optional short label shown in the interaction prompt. */
  subtitle: string | null;
  /** Optional per-object variant/theme token for rendering. */
  variant: string | null;
  /** For `open_collection` objects: the virtual collection they represent. */
  collectionId?: number | null;
}

/** A region map: tiles stored row-major, width * height entries. */
export interface WorldMapData {
  id: number;
  regionId: number;
  width: number;
  height: number;
  /**
   * Tile ids into the terrain tileset:
   * 0 grass, 1 grass_alt, 2 path, 3 path_alt, 4 water, 5 sand,
   * 6 plank_floor, 7 stone_floor, 8 wall, 9 wall_window, 10 doorway, 11 carpet, 12 void
   */
  tileData: number[];
  seed: number;
}

export interface WorldRegion {
  id: number;
  name: string;
  /** Human-readable theme label, e.g. "observatory", "laboratory", "archive", "district", "garden", "village". */
  theme: string;
  description: string;
  /** filesystem_entries id of the folder this region represents (null for the overworld). */
  sourceEntryId: number | null;
  mapId: number;
  isOverworld: boolean;
  /** 0..1 accent colour hue for UI theming (deg). */
  accentHue: number;
}

export interface RegionDetail {
  region: WorldRegion;
  map: WorldMapData;
  objects: WorldObject[];
  /** Direct child folders (for bookshelves / browsing) - folders at depth 1 of this region's folder. */
  subfolders: FsEntry[];
  /** All files belonging to this region (recursive), capped by the backend. */
  files: FsEntry[];
}

export interface WorldState {
  rootName: string;
  rootPath: string;
  rootEntryId: number;
  overworld: RegionDetail;
  regions: WorldRegion[];
  /** Root-level files shown in the central archive/noticeboard. */
  rootFiles: FsEntry[];
  seed: number;
}

export interface WorldStats {
  regions: number;
  objects: number;
  filesIndexed: number;
}

/** Everything the frontend may invoke. Mirrors the #[tauri::command] list in Rust. */
export interface FileQuestApi {
  select_root_directory(): Promise<string | null>;
  scan_directory(rootPath: string): Promise<ScanSummary>;
  get_scan_status(): Promise<ScanStatus>;
  cancel_scan(): Promise<void>;
  get_directory_tree(parentId: number | null): Promise<FsEntry[]>;
  get_file_metadata(entryId: number): Promise<FileMetadata>;
  open_file(entryId: number): Promise<void>;
  reveal_file(entryId: number): Promise<void>;
  search_files(query: string, limit: number): Promise<FsEntry[]>;
  get_world_state(): Promise<WorldState | null>;
  get_region(regionId: number): Promise<RegionDetail>;
  clear_index(): Promise<void>;
  get_last_root(): Promise<string | null>;
}

/* ------------------------------------------------------------------ */
/* v0.2.0 enhancement additions (additive; existing commands unchanged) */
/* ------------------------------------------------------------------ */

/** Inline preview payload for a single file. */
export interface FilePreview {
  entryId: number;
  kind: "text" | "image" | "pdf" | "docx" | "binary" | "too_large" | "error";
  /** Extracted text snippet (text/code/pdf/docx). */
  text: string | null;
  truncated: boolean;
  /** Data URL (base64) for image previews under the size cap. */
  imageDataUrl: string | null;
  message: string | null;
}

/** A content-search hit (FTS5 or semantic). */
export interface ContentHit {
  entry: FsEntry;
  snippet: string;
  score: number;
  source: "content" | "name" | "semantic";
}

export type ContentState = "idle" | "indexing" | "done" | "error" | "cancelled";

/** Live status of the document extraction / content index job. */
export interface ContentStatus {
  state: ContentState;
  totalFiles: number;
  indexedFiles: number;
  skippedFiles: number;
  failedFiles: number;
  currentPath: string | null;
  errors: string[];
  message: string | null;
}

export type AiProviderId = "none" | "local" | "openai-compatible" | "google";

export interface AiStatus {
  enabled: boolean;
  provider: AiProviderId;
  endpoint: string | null;
  model: string | null;
  hasApiKey: boolean;
  connected: boolean | null;
  message: string | null;
}

/** Config sent from the UI. `apiKey` is write-only (never returned). */
export interface AiConfig {
  enabled: boolean;
  provider: AiProviderId;
  endpoint: string | null;
  model: string | null;
  apiKey: string | null;
}

/** Structured understanding of one document (deterministic + optional AI). */
export interface DocumentInsight {
  entryId: number;
  summary: string | null;
  subject: string | null;
  docType: string | null;
  topics: string[];
  keyPoints: string[];
  provider: string | null;
  generatedAt: number | null;
}

export interface RelatedFile {
  entry: FsEntry;
  score: number;
  reason: string;
}

/** Files whose indexed text is identical (same content hash). */
export interface DuplicateGroup {
  contentHash: string;
  entries: FsEntry[];
  totalBytes: number;
}

export interface VirtualCollection {
  id: number;
  title: string;
  description: string;
  entryIds: number[];
  model: string;
  createdAt: number;
}

export interface AssistantSource {
  entryId: number;
  name: string;
  relativePath: string;
  snippet: string;
}

export interface AssistantAnswer {
  answer: string;
  sources: AssistantSource[];
  usedAi: boolean;
}

/** Persisted player/world state (per-root). */
export interface PlayerState {
  regionId: number | null;
  tileX: number | null;
  tileY: number | null;
  discoveredRegionIds: number[];
}

/** One persisted turn in an Archivist conversation (v0.2.0 completion). */
export interface AssistantMessage {
  id: number;
  role: "user" | "assistant";
  content: string;
  sources: AssistantSource[];
  usedAi: boolean;
  createdAt: number;
}

/** Reply returned by `ask_assistant_turn`: the answer plus the persisted turn. */
export interface AssistantReply extends AssistantAnswer {
  messageId: number;
  /** "ai" when a provider produced it, "offline" for the deterministic library fallback. */
  mode: "ai" | "offline";
}

export type EmbeddingState = "idle" | "indexing" | "done" | "error" | "cancelled" | "unavailable";

/** Status of the vector-embedding index used by hybrid semantic search. */
export interface EmbeddingStatus {
  state: EmbeddingState;
  provider: string | null;
  model: string | null;
  totalChunks: number;
  embeddedChunks: number;
  /** True when the active provider/model differs from what the index was built with. */
  stale: boolean;
  message: string | null;
}

/** Study list status for one file (v0.3.0 work workflow). */
export type StudyStatus = "todo" | "doing" | "done";

/** One file on the personal study list, joined with its indexed entry. */
export interface StudyItem {
  entryId: number;
  entry: FsEntry;
  status: StudyStatus;
  note: string;
  createdAt: number;
  updatedAt: number;
}

/** How a knowledge piece was chosen from the note's offline insight (v0.4.0). */
export type KnowledgeKind = "key_point" | "topic" | "subject" | "opened";

/** One knowledge piece a student found by opening a note. */
export interface KnowledgePiece {
  entryId: number;
  entry: FsEntry;
  topic: string;
  text: string;
  kind: KnowledgeKind;
  /** Unix epoch milliseconds. */
  foundAt: number;
  /**
   * Recall evidence — correct practice answers on this note.
   * `foundAt` alone is only "seen"; these fields power the mastery ladder
   * Seen -> Recognised -> Recalled -> Retained (docs/research/D06).
   */
  recallCount: number;
  firstRecalledAt: number | null;
  lastRecalledAt: number | null;
}

/** One topic section in the Knowledge Journal. */
export interface JournalTopic {
  title: string;
  /** Notes in this topic (collections, or files with this subject). */
  total: number;
  /** How many of them have given up their piece. */
  found: number;
  /** Pieces in this topic answered correctly at least once. */
  recalled: number;
  pieces: KnowledgePiece[];
}

/** Everything the student has found, grouped by topic. */
export interface KnowledgeJournal {
  topics: JournalTopic[];
  totalFound: number;
  /** Distinct notes with at least one correct recall (what districts count). */
  totalRecalled: number;
}

/** Found / total counts for one topic (used by future topic displays). */
export interface TopicProgress {
  title: string;
  total: number;
  found: number;
}

/** Reply from `record_recall`: one practice attempt's effect on a note. */
export interface RecallResult {
  entryId: number;
  correct: boolean;
  recallCount: number;
  lastRecalledAt: number;
  totalRecalled: number;
}

/** Reply from `mark_file_found`. */
export interface MarkFileFoundResult {
  isNew: boolean;
  piece: KnowledgePiece;
  topic: string;
  topicFound: number;
  topicTotal: number;
}

/** One topic slot on a building's in-world knowledge display (§2.6). */
export interface KnowledgeSlot {
  title: string;
  found: number;
  total: number;
  /** True when at least one piece for this topic is found. */
  lit: boolean;
}

/** Topic slots shown on the knowledge_display object of one building. */
export interface KnowledgeDisplay {
  regionId: number;
  regionName: string;
  slots: KnowledgeSlot[];
}

/** Additive v0.2.0 commands. All existing FileQuestApi methods stay unchanged. */
export interface FileQuestApiV2 {
  /** Incremental rescan of the current root (add/change/remove detection). */
  rescan_directory(): Promise<ScanSummary>;
  get_file_preview(entryId: number): Promise<FilePreview>;
  search_content(query: string, limit: number): Promise<ContentHit[]>;
  start_content_index(): Promise<void>;
  cancel_content_index(): Promise<void>;
  get_content_status(): Promise<ContentStatus>;
  get_ai_status(): Promise<AiStatus>;
  set_ai_config(config: AiConfig): Promise<AiStatus>;
  test_ai_connection(): Promise<AiStatus>;
  delete_ai_data(): Promise<void>;
  get_document_insight(entryId: number): Promise<DocumentInsight | null>;
  summarize_file(entryId: number): Promise<DocumentInsight>;
  get_related_files(entryId: number, limit: number): Promise<RelatedFile[]>;
  semantic_search(query: string, limit: number): Promise<ContentHit[]>;
  get_virtual_collections(): Promise<VirtualCollection[]>;
  /** Groups of files whose indexed text is identical. */
  find_duplicates(): Promise<DuplicateGroup[]>;
  get_player_state(): Promise<PlayerState>;
  save_player_state(state: PlayerState): Promise<void>;
  /* v0.2.0 completion additions */
  ask_assistant_turn(question: string): Promise<AssistantReply>;
  get_assistant_history(): Promise<AssistantMessage[]>;
  clear_assistant_history(): Promise<void>;
  get_embedding_status(): Promise<EmbeddingStatus>;
  start_embedding_index(): Promise<void>;
  cancel_embedding_index(): Promise<void>;
  /* v0.3.0 study list */
  list_study_items(): Promise<StudyItem[]>;
  /** Add a file to the study list or update its status/note (note omitted = keep existing). */
  set_study_item(entryId: number, status: StudyStatus, note?: string | null): Promise<StudyItem>;
  remove_study_item(entryId: number): Promise<void>;
  /* v0.4.0 knowledge loop */
  /** Record the first open of a note; returns its knowledge piece and topic progress. */
  mark_file_found(entryId: number): Promise<MarkFileFoundResult>;
  get_knowledge_journal(): Promise<KnowledgeJournal>;
  /** Record one practice attempt; correct answers are recall evidence. */
  record_recall(entryId: number, correct: boolean): Promise<RecallResult>;
  get_topic_progress(): Promise<TopicProgress[]>;
  /** Topic slots for one building's in-world knowledge display. */
  get_knowledge_display(regionId: number): Promise<KnowledgeDisplay>;
  /* v0.6.0 note capture */
  /** Save a markdown note into the Inbox folder and return the written path. */
  create_note(title: string, content: string, folderName?: string | null): Promise<string>;
}

export type ScreenId =
  | "welcome"
  | "setup"
  | "select"
  | "scanning"
  | "generating"
  | "world";
