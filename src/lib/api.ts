import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type {
  FileMetadata,
  FileQuestApi,
  FsEntry,
  RegionDetail,
  ScanStatus,
  ScanSummary,
  WorldState,
} from "../contracts/types";
import { mockApi } from "./mockApi";

/** True when running inside the Tauri webview; false in a plain browser tab. */
export const isTauri: boolean =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const tauriApi: FileQuestApi = {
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
};

/**
 * The single API entry point used by the UI. In Tauri this invokes the Rust
 * backend; in a plain browser it delegates to the deterministic mock.
 */
export const api: FileQuestApi = isTauri ? tauriApi : mockApi;
