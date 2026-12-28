# FileQuest — Art Credits

All raw art used by FileQuest comes from free **Kenney** asset packs released under the
**Creative Commons Zero (CC0 1.0)** licence. CC0 places the work in the public domain, so
attribution is not required, but we gladly credit Kenney here.

## Source packs (kept unmodified in `assets_raw/kenney/`)

| Pack | Folder | Licence | Source / credit |
|---|---|---|---|
| Tiny Town (1.1) | `assets_raw/kenney/tiny-town/` | CC0-1.0 | Kenney — www.kenney.nl |
| Tiny Dungeon | `assets_raw/kenney/tiny-dungeon/` | CC0-1.0 | Kenney — www.kenney.nl |
| Roguelike/RPG Pack | `assets_raw/kenney/roguelike-rpg-pack/` | CC0-1.0 | Kenney — www.kenney.nl |
| Micro Roguelike | `assets_raw/kenney/micro-roguelike/` | CC0-1.0 | Kenney — www.kenney.nl |

The licence text shipped with each pack is included unchanged in its raw folder
(`License.txt`). No other third-party art, fonts, or icon assets are used in the generated
game sheets.

## How the game art was produced

The raw packs are **never modified**. `tools/process_assets.mjs` (Node + `pngjs`) composes
the final asset sheets under `public/assets/` using nearest-neighbour pixel operations only
(no smoothing, no anti-aliasing, 16px grid aligned):

| Output | Composition |
|---|---|
| `public/assets/tiles/terrain.png` | 16 frames: grass/sand/stone/wood walls from Kenney Tiny Town frames 0, 2, 40, 48, 72; path variants, water, plank floor, window wall, doorway, carpet, void, grass tufts and grass pebbles composed in the FileQuest palette (water palette informed by Micro Roguelike frames 30–31). Frames 13–15 add grass tufts, grass pebbles and a third path variant. |
| `public/assets/sprites/water.png` | 4-frame 16×16 animated water shimmer composed programmatically in the same palette as terrain frame 4 (5 fps in `manifest.json`). |
| `public/assets/sprites/player.png` | Original pixel adventurer composed programmatically; 4 directions (right derived by horizontal flip of left) × 4 walk frames (idle, step-left, idle, step-right). Walk frames now use a 1px arm swing, 2px leg stride and 1px body bob. |
| `public/assets/sprites/buildings.png` | Six original 48×48 building sprites (observatory, laboratory, archive, district, garden, village) composed programmatically in the warm FileQuest palette, inspired by Tiny Town's building tiles. |
| `public/assets/sprites/objects.png` | 18 frames: tree, bush, noticeboard and sign from Tiny Town frames 4, 5, 71, 83; cabinet and computer terminal from Tiny Dungeon frames 75, 65; rock, flower and bench from the Kenney Roguelike/RPG Pack sheet frames 750, 543, 82; frames 0, 2, 5, 9, 10 composed programmatically, plus v0.2 additions 14 npc_archivist (robed Archivist holding a book), 15 study_desk, 16 shrine (amber altar) and 17 cabinet_virtual (teal-glow AI collection shelf) composed programmatically. |
| `src-tauri/icons/*` | Original FileQuest compass + "F" emblem drawn at 32×32 and upscaled nearest-neighbour to 128/256/512; `icon.ico` embeds the 256×256 PNG. |

## Candidate sources (not used yet)

Shared as options for future art. Nothing from these sites is included in the build yet, and
any future addition must check the licence of the individual asset before use:

- Pixel-Deck — https://pixel-deck.com/free-pixel-art-assets (each uploader chooses its own licence: CC0, free commercial, attribution, or personal use only; see https://pixel-deck.com/licensing).
- itch.io free pixel art assets — https://itch.io/game-assets/free/tag-pixel-art (licences vary per asset; check each asset page).

## Licence

All generated assets are derivative compositions of CC0-1.0 source material and are likewise
released under **CC0-1.0**. No licence is fabricated or implied beyond what the source packs
state. You can view the upstream packs at https://kenney.nl/assets.
