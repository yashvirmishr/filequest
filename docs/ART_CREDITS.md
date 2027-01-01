# FileQuest — Art Credits

All raw art used by FileQuest comes from free **Kenney** asset packs released under the
**Creative Commons Zero (CC0 1.0)** licence. CC0 places the work in the public domain, so
attribution is not required, but we gladly credit Kenney here.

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

## Licence

All generated assets are derivative compositions of CC0-1.0 source material and are likewise
released under **CC0-1.0**. No licence is fabricated or implied beyond what the source packs
state. You can view the upstream packs at https://kenney.nl/assets.
