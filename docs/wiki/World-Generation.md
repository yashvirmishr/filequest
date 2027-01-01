# World Generation

Every folder in your chosen directory becomes a place you can walk through. The whole world is generated in Rust (`src-tauri/src/world.rs`) from a deterministic seed and stored in SQLite, so restarting the app shows the exact same map.

## Overworld (40 × 28 tiles)

- Outer 2-tile water border and a forest edge just inside it.
- Four seeded **biome** bands: `meadow` (centre/south-east), `autumn-woods` (north-west), `lakeside` (west/south-west around the pond) and `snowfield` (north-east). The north band is split along a seeded wavy line, so the same root always yields the same layout.
- Biome-themed ground tiles and scatter (flowers, bushes) plus an edge ring of trees, bushes and rocks. Blocking decoration only ever sits on the outermost walkable ring, so it can never seal off the interior.
- Dirt roads with three path variants linking the plaza to every building entrance.
- A central plaza with the **noticeboard**, the **search terminal (computer)**, the fountain, the **Archivist NPC** and signposts.
- Two ponds, scattered trees, bushes, rocks, flowers, lamps and district dressing themed to the nearby building.
- **Four knowledge-gated district plots** (see below) reserved before any dressing so they never collide with buildings, ponds or decorations.
- One **building** per top-level folder (up to 12). Each building is 3×3 tiles; its entrance tile triggers `enter_region`. Extra top-level folders beyond 12 remain reachable from the noticeboard and the browser panel.
- A readable signpost beside every building.

## Knowledge-gated districts

Every plot starts as a locked, overgrown patch with a readable sign and develops into a themed mini-district (shrine, lantern, bench, flowers, sign) once you have found enough knowledge pieces. Plots are 4 × 4 tiles and are reserved at generation time.

| District | Biome | Pieces | Blurb |
|---|---|---|---|
| Meadow Commons | meadow | 1 | A sunny commons where the first note blossoms into a gathering place. |
| Autumn Grove | autumn-woods | 3 | A russet grove of leaf-strewn paths and warm reading lamps. |
| Lakeside Landing | lakeside | 6 | A quiet wooden landing beside the water for slow afternoon study. |
| Frostpeak Terrace | snowfield | 10 | A bright stone terrace on the snowy ridge above the campus. |

The overworld HUD shows a small `unlocked/total` pip and the next district line (e.g. *"Next district: Autumn Grove — 2 more knowledge pieces"*). The thresholds live in `src-tauri/src/world.rs` (`DISTRICTS`) and are mirrored in `src/lib/districts.ts` for the HUD — keep both in sync.

## Interiors (28 × 20 tiles)

- Wall border (with windows), themed floor pattern, a themed rug, a carpet strip at the entrance and a `portal` tile back to the overworld.
- **Nested folders become rooms**: one `door` per direct subfolder (max 8, ordered alphabetically) along the top wall, labelled `Room · N notes` with the note count inside. Opening it (`open_folder`) browses that subfolder.
- `book` objects for files directly in the region folder or its first subfolders (max 12) — each linked to a real file entry id.
- Themed wall furniture: star lanterns and meteorites in observatories, herb planters in laboratories, reading lamps in archives, flower beds in gardens.
- An empty region gets a `sign` saying the folder is empty.
- Files deeper than the book limit stay accessible through the browser panel and search.

## Themes

The folder name is matched case-insensitively:

| Folder name contains | Theme | Label suffix |
|---|---|---|
| `math`, `phys`, `astron` | `observatory` | Observatory |
| `chem`, `bio`, `sci`, `lab` | `laboratory` | Laboratory |
| `psych`, `history`, `geo`, `philo`, `archive` | `archive` | Archive |
| `lang`, `garden`, `hindi`, `sanskrit` | `garden` | Garden |
| `art`, `music`, `drama`, `eng`, `liter`, `read`, `writ`, … | `district` | District |
| anything else | `village` | District / Village |

Region display name = `<Folder name> <suffix>` (e.g. "Mathematics Observatory"). `accentHue` is derived deterministically from the folder name.

## Tiles

| id | meaning | walkable |
|---|---|---|
| 0 | grass | yes |
| 1 | grass_alt | yes |
| 2 | path | yes |
| 3 | path_alt | yes |
| 4 | water (animated 4-frame overlay) | **no** |
| 5 | sand | yes |
| 6 | plank floor (interior) | yes |
| 7 | stone floor (interior) | yes |
| 8 | interior wall | **no** |
| 9 | interior wall with window | **no** |
| 10 | doorway (interior exit / entrance mat) | yes |
| 11 | carpet | yes |
| 12 | void/black (outside bounds) | **no** |
| 13 | grass with tufts | yes |
| 14 | grass with pebbles | yes |
| 15 | path_alt2 (worn stone) | yes |

## Objects & interactions

`objectType` ∈ `building · portal · bookshelf · book · cabinet · noticeboard · computer · tree · bush · rock · lantern · fountain · sign · flower · bench`
(plus `door` for interior rooms)
(plus the v0.2 overlay: `npc`, `cabinet_virtual`, `study_desk`)

`interactionType` ∈ `enter_region · enter_overworld · open_file · open_folder · open_noticeboard · open_search · inspect`
(plus v0.2: `open_assistant`, `open_collection`, `open_study_desk`)

| Object | Interaction | Notes |
|---|---|---|
| building | `enter_region` | `targetRegionId` set |
| portal | `enter_overworld` | return to the overworld |
| bookshelf / cabinet | `open_folder` | `linkedEntryId` = subfolder |
| book | `open_file` | `linkedEntryId` = a real file entry (never faked) |
| noticeboard | `open_noticeboard` | noticeboard panel, duplicates, virtual collections |
| computer | `open_search` | search palette |
| decoration | `inspect` | flavour text, `linkedEntryId: null` |
| npc | `open_assistant` | the Archivist, **Janitor Juniper** (`variant: "janitor"`) and **Clerk Quill** (`variant: "clerk"`). The Janitor and Clerk are injected client-side on free plaza tiles by `src/lib/villageCharacters.ts`; they are tinted and labelled in-world |
| cabinet_virtual | `open_collection` | `collectionId` set |
| study_desk | `open_study_desk` | one per region and in the overworld |

## Determinism & persistence

- World seed = FNV-1a hash of the root path, persisted in `app_state`.
- No RNG from the clock: re-scanning the same root keeps identical coordinates.
- Player region, tile position and discovered regions persist between sessions (`get_player_state` / `save_player_state`).
- `world_layout_version` in `app_state` lets an outdated world rebuild once after a layout change while keeping region ids, discovered regions and the saved player position.
- An **incremental rescan** updates the world in place: unchanged entries keep their ids and existing regions keep their coordinates.

See [Architecture](Architecture) for the data model and [Controls](Controls) for how to move around.
