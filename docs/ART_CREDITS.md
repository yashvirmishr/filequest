# FileQuest — Art Credits

FileQuest's base art comes from free **Kenney** asset packs released under the
**Creative Commons Zero (CC0 1.0)** licence. CC0 places the work in the public domain, so
attribution is not required, but we gladly credit Kenney here. The world-gen-2 environment
artwork (biome ground tiles, additional buildings, prop/particle/waterfall atlases) is
original AI-generated art made for this project and released under **Original-CC0** — see
the section at the bottom of this file.

> **World Gen 2.0 policy note (planned):** the sheets described below are unchanged and remain
> Kenney CC0 + programmatic originals. `docs/WORLD_GEN_2.0_PLAN.md` §3.2.1 extends this policy
> to extra CC0 packs, CC-BY-4.0 packs (only with in-app attribution) and disclosed AI-assisted
> originals. That extension takes effect only in the PR that adds the first non-Kenney asset;
> no such asset ships before this file's credits tables and the in-app credits overlay exist.

## Source packs (kept unmodified in `assets_raw/kenney/`)

| Pack | Folder | Licence | Source / credit |
|---|---|---|---|
| Tiny Town (1.1) | `assets_raw/kenney/tiny-town/` | CC0-1.0 | Kenney — www.kenney.nl |
| Tiny Dungeon | `assets_raw/kenney/tiny-dungeon/` | CC0-1.0 | Kenney — www.kenney.nl |
| Roguelike/RPG Pack | `assets_raw/kenney/roguelike-rpg-pack/` | CC0-1.0 | Kenney — www.kenney.nl |
| Micro Roguelike | `assets_raw/kenney/micro-roguelike/` | CC0-1.0 | Kenney — www.kenney.nl |

The licence text shipped with each pack is included unchanged in its raw folder
(`License.txt`). No other third-party art, fonts, or icon assets are used in the generated
game sheets today (see the World Gen 2.0 policy note above for the planned extension).

## How the game art was produced

The raw packs are **never modified**. `tools/process_assets.mjs` (Node + `pngjs`) composes
the final asset sheets under `public/assets/` using nearest-neighbour pixel operations only
(no smoothing, no anti-aliasing, 16px grid aligned):

| Output | Composition |
|---|---|
| `public/assets/tiles/terrain.png` | 23 frames: grass/sand/stone/wood walls from Kenney Tiny Town frames 0, 2, 40, 48, 72; path variants, water, plank floor, window wall, doorway, carpet, void, grass tufts and grass pebbles composed in the FileQuest palette (water palette informed by Micro Roguelike frames 30–31). Frames 13–15 add grass tufts, grass pebbles and a third path variant. |
| `public/assets/sprites/water.png` | 4-frame 16×16 animated water shimmer composed programmatically in the same palette as terrain frame 4 (5 fps in `manifest.json`). |
| `public/assets/sprites/player.png` | Original pixel adventurer composed programmatically; 4 directions (right derived by horizontal flip of left) × 4 walk frames (idle, step-left, idle, step-right). Walk frames now use a 1px arm swing, 2px leg stride and 1px body bob. |
| `public/assets/sprites/buildings.png` | Six original 48×48 building sprites (observatory, laboratory, archive, district, garden, village) composed programmatically in the warm FileQuest palette, inspired by Tiny Town's building tiles. |
| `public/assets/sprites/objects.png` | 28 frames: tree, bush, noticeboard and sign from Tiny Town frames 4, 5, 71, 83; cabinet and computer terminal from Tiny Dungeon frames 75, 65; rock, flower and bench from the Kenney Roguelike/RPG Pack sheet frames 750, 543, 82; frames 0, 2, 5, 9, 10 composed programmatically, plus v0.2 additions 14 npc_archivist (robed Archivist holding a book), 15 study_desk, 16 shrine (amber altar) and 17 cabinet_virtual (teal-glow AI collection shelf) composed programmatically. |
| `src-tauri/icons/*` | Original FileQuest compass + "F" emblem drawn at 32×32 and upscaled nearest-neighbour to 128/256/512; `icon.ico` embeds the 256×256 PNG. |
| `public/assets/tiles/terrain.png` frames 23–56 | World-gen-2 biome tiles appended after the 23 Kenney-composed frames (see "World-gen-2 environment art" below). |
| `public/assets/sprites/buildings.png` frames 6–15 | World-gen-2 landmark buildings appended after the 6 Kenney-composed frames (see below). |

## World-gen-2 environment art

The biome environment sheets are **original AI-generated images** produced for FileQuest
(no third-party sprites, characters or maps are copied or traced). The raw sheets live in
`assets_raw/New Generated/` and are never shipped or modified. They were supplied without
prompt logs, so the manifest records the provenance honestly as
`ai:unrecorded-tool unrecorded-date raw:<filename>` (set in `tools/world_assets.config.mjs`,
`AI_SOURCE_PREFIX`). Before shipping a public release the team should fill in the exact tool
and generation IDs there and re-run `node tools/emit_world_manifest.mjs`.

`tools/extract_world_assets.mjs` (Node + `pngjs`, deterministic) crops each chosen sprite
from the raw sheet by connected component index (alpha ≥ 200, area ≥ 200, bbox area > 400,
sorted by `(y0, x0)`; the cut-list is `tools/world_assets.config.mjs`), cuts alpha at 0.35,
scales with nearest-neighbour to logical pixel heights and palette-quantises (tile 16,
building 32, prop 28, particle 10, waterfall 24 colours). Frame indexes and layout are
validated by `tools/validate_assets.mjs` (run in `npm test`).

| Output | Licence | Contents |
|---|---|---|
| `public/assets/tiles/terrain.png` (frames 23–56) | `Original-CC0` | 34 biome ground/transition tiles: meadow grass/flowers/dirt, autumn grass/leaves/dirt/path, lakeside grass/flowers/sand/cobble, snowfield snow/ice/cobble, campus cobble/plaza, grass/sand edges and two bridge tiles. See the `tileset` / `tileRoles` fields of the manifest `terrain` entry. |
| `public/assets/sprites/buildings.png` (frames 6–15) | `Original-CC0` | 10 landmark buildings (48×48): academy, hall, sanctum, observatory_dome, alchemy, shop, market, cottage, inn, greenhouse. |
| `public/assets/sprites/props.png` + `props.json` | `Original-CC0` | 98-frame atlas (Phaser JSONHash, packed height-desc then name): trees, bushes, undergrowth, rocks, logs, flowers, lamps, benches, fences, gates, signs, fountains, statues, market stall, well, pavilion, gazebo, ruin, snowman. Blocking footprints are listed in the manifest `propSpecs`. |
| `public/assets/sprites/particles.png` + `particles.json` | `Original-CC0` | 14-frame ambient particle atlas: fireflies, autumn leaves, green leaves, snow, sparkles. |
| `public/assets/sprites/waterfall.png` + `waterfall.json` | `Original-CC0` | 5-frame animated cliff waterfall (56×72 cells, 6 fps). |

Raw AI sheets used (all under `assets_raw/New Generated/`):

- `Autumn Forest Pixel Art Tileset.png`
- `Colourful 16-Bit Terrain Tileset.png`
- `Enchanted Forest Sprite Sheet-1.png`
- `Fantasy Academy Landmark Sprite Sheet.png`
- `Fantasy Town Building Sprite Sheet.png`
- `Fantasy Town RPG Tileset Sprite Sheet.png`
- `Lakeside Fantasy Pixel Art Tileset.png`
- `Pastel Meadow RPG Sprite Atlas-2.png`
- `Pixel Art Meadow Tileset Collection-1.png`
- `Pixel Art RPG Environmental Sprite Sheet.png`
- `Pixel Art Woodland Asset Sheet-2.png`
- `Winter Fantasy Pixel Art Asset Sheet.png`

## Licence

The Kenney-derived sheets are derivative compositions of CC0-1.0 source material and are
released under **CC0-1.0**. The world-gen-2 AI-generated sheets are original work released
under **Original-CC0** (CC0-1.0-equivalent, dedicated to the public domain by the project).
No licence is fabricated or implied beyond what the sources state. You can view the
upstream Kenney packs at https://kenney.nl/assets.
