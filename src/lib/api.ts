import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type {
  AiConfig,
  AiStatus,
  AssistantMessage,
  AssistantReply,
  ContentHit,
  ContentStatus,
  DocumentInsight,
  DuplicateGroup,
  EmbeddingStatus,
  FileMetadata,
  FilePreview,
  FileQuestApi,
  FileQuestApiV2,
  FsEntry,
  KnowledgeDisplay,
  KnowledgeJournal,
  MarkFileFoundResult,
  PlayerState,
  RecallResult,
  RegionDetail,
  RelatedFile,
  ScanStatus,
  ScanSummary,
  StudyItem,
  StudyStatus,
  TopicProgress,
  VirtualCollection,
  WorldState,
} from "../contracts/types";
/** True when running inside the Tauri webview; false in a plain browser tab. */
export const isTauri: boolean =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export type FileQuestApiFull = FileQuestApi & FileQuestApiV2;

const tauriApi: FileQuestApiFull = {
  async select_root_directory(): Promise<string | null> {
    const selected = await open({
      directory: true,
      multiple: false,
      title: "Choose your school folder",
    });
    if (typeof selected === "string") return selected;
    if (Array.isArray(selected) && typeof selected[0] === "string") return selected[0];
    return null;
  },

  scan_directory(rootPath: string): Promise<ScanSummary> {
    return invoke<ScanSummary>("scan_directory", { rootPath });
  },

  get_scan_status(): Promise<ScanStatus> {
    return invoke<ScanStatus>("get_scan_status");
  },

  cancel_scan(): Promise<void> {
    return invoke<void>("cancel_scan");
  },

  get_directory_tree(parentId: number | null): Promise<FsEntry[]> {
    return invoke<FsEntry[]>("get_directory_tree", { parentId });
  },

  get_file_metadata(entryId: number): Promise<FileMetadata> {
    return invoke<FileMetadata>("get_file_metadata", { entryId });
  },

  open_file(entryId: number): Promise<void> {
    return invoke<void>("open_file", { entryId });
  },

  reveal_file(entryId: number): Promise<void> {
    return invoke<void>("reveal_file", { entryId });
  },

  search_files(query: string, limit: number): Promise<FsEntry[]> {
    return invoke<FsEntry[]>("search_files", { query, limit });
  },

  get_world_state(): Promise<WorldState | null> {
    return invoke<WorldState | null>("get_world_state");
  },

  get_region(regionId: number): Promise<RegionDetail> {
    return invoke<RegionDetail>("get_region", { regionId });
  },

  clear_index(): Promise<void> {
    return invoke<void>("clear_index");
  },

  get_last_root(): Promise<string | null> {
    return invoke<string | null>("get_last_root");
  },

  // --- v0.2.0 intelligence commands ---

  rescan_directory(): Promise<ScanSummary> {
    return invoke<ScanSummary>("rescan_directory");
  },

  get_file_preview(entryId: number): Promise<FilePreview> {
    return invoke<FilePreview>("get_file_preview", { entryId });
  },

  search_content(query: string, limit: number): Promise<ContentHit[]> {
    return invoke<ContentHit[]>("search_content", { query, limit });
  },

  start_content_index(): Promise<void> {
    return invoke<void>("start_content_index");
  },

  cancel_content_index(): Promise<void> {
    return invoke<void>("cancel_content_index");
  },

  get_content_status(): Promise<ContentStatus> {
    return invoke<ContentStatus>("get_content_status");
  },

  get_ai_status(): Promise<AiStatus> {
    return invoke<AiStatus>("get_ai_status");
  },

  set_ai_config(config: AiConfig): Promise<AiStatus> {
    return invoke<AiStatus>("set_ai_config", { config });
  },

  test_ai_connection(): Promise<AiStatus> {
    return invoke<AiStatus>("test_ai_connection");
  },

  delete_ai_data(): Promise<void> {
    return invoke<void>("delete_ai_data");
  },

  get_document_insight(entryId: number): Promise<DocumentInsight | null> {
    return invoke<DocumentInsight | null>("get_document_insight", { entryId });
  },

  summarize_file(entryId: number): Promise<DocumentInsight> {
    return invoke<DocumentInsight>("summarize_file", { entryId });
  },

  get_related_files(entryId: number, limit: number): Promise<RelatedFile[]> {
    return invoke<RelatedFile[]>("get_related_files", { entryId, limit });
  },

  semantic_search(query: string, limit: number): Promise<ContentHit[]> {
    return invoke<ContentHit[]>("semantic_search", { query, limit });
  },

  get_virtual_collections(): Promise<VirtualCollection[]> {
    return invoke<VirtualCollection[]>("get_virtual_collections");
  },

  find_duplicates(): Promise<DuplicateGroup[]> {
    return invoke<DuplicateGroup[]>("find_duplicates");
  },

  get_player_state(): Promise<PlayerState> {
    return invoke<PlayerState>("get_player_state");
  },

  save_player_state(state: PlayerState): Promise<void> {
    return invoke<void>("save_player_state", { state });
  },

  // --- v0.2.0 completion additions ---

  ask_assistant_turn(question: string): Promise<AssistantReply> {
    return invoke<AssistantReply>("ask_assistant_turn", { question });
  },

  get_assistant_history(): Promise<AssistantMessage[]> {
    return invoke<AssistantMessage[]>("get_assistant_history");
  },

  clear_assistant_history(): Promise<void> {
    return invoke<void>("clear_assistant_history");
  },

  get_embedding_status(): Promise<EmbeddingStatus> {
    return invoke<EmbeddingStatus>("get_embedding_status");
  },

  start_embedding_index(): Promise<void> {
    return invoke<void>("start_embedding_index");
  },

  cancel_embedding_index(): Promise<void> {
    return invoke<void>("cancel_embedding_index");
  },

  // --- v0.3.0 study list ---

  list_study_items(): Promise<StudyItem[]> {
    return invoke<StudyItem[]>("list_study_items");
  },

  set_study_item(entryId: number, status: StudyStatus, note?: string | null): Promise<StudyItem> {
    return invoke<StudyItem>("set_study_item", { entryId, status, note: note ?? null });
  },

  remove_study_item(entryId: number): Promise<void> {
    return invoke<void>("remove_study_item", { entryId });
  },

  // --- v0.4.0 knowledge loop ---

  mark_file_found(entryId: number): Promise<MarkFileFoundResult> {
    return invoke<MarkFileFoundResult>("mark_file_found", { entryId });
  },

  get_knowledge_journal(): Promise<KnowledgeJournal> {
    return invoke<KnowledgeJournal>("get_knowledge_journal");
  },

  record_recall(entryId: number, correct: boolean): Promise<RecallResult> {
    return invoke<RecallResult>("record_recall", { entryId, correct });
  },

  get_topic_progress(): Promise<TopicProgress[]> {
    return invoke<TopicProgress[]>("get_topic_progress");
  },

  get_knowledge_display(regionId: number): Promise<KnowledgeDisplay> {
    return invoke<KnowledgeDisplay>("get_knowledge_display", { regionId });
  },

  // --- v0.6.0 note capture ---

  create_note(title: string, content: string, folderName?: string | null): Promise<string> {
    return invoke<string>("create_note", { title, content, folderName: folderName ?? null });
  },
};

/**
 * The single API entry point used by the UI. FileQuest is a desktop app: this
 * always talks to the Rust backend. A plain browser tab shows the
 * "desktop app required" screen in `main.tsx` and never boots the UI.
 */
export const api: FileQuestApiFull = tauriApi;
