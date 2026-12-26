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
