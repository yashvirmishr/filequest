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
  | "bench";

export type InteractionType =
  | "enter_region"
  | "enter_overworld"
  | "open_file"
  | "open_folder"
  | "open_noticeboard"
  | "open_search"
  | "inspect";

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

export type ScreenId =
  | "welcome"
  | "select"
  | "scanning"
  | "generating"
  | "world";
