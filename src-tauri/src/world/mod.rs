//! Deterministic world generator.
//!
//! Every map tile and object position is derived from an FNV-1a hash of the
//! root path (+ region names) through a small splitmix64 RNG. No `rand`, no
//! `SystemTime` is used for layout, so re-scanning the same root always yields
//! the identical world.

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;

use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::db::{self, Db};
use crate::models::{FsEntry, RegionDetail, WorldObject, WorldRegion, WorldState};

mod biome;
mod districts;
mod interior;
mod layout;
mod overworld;
mod persist;
mod rng;
mod theme;
mod tiles;

#[cfg(test)]
mod tests;

pub use biome::*;
pub use districts::*;
pub use interior::*;
pub use layout::*;
pub use overworld::*;
pub use persist::*;
pub use rng::*;
pub use theme::*;
pub use tiles::*;
