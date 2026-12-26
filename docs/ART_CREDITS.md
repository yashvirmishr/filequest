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
| `public/assets/tiles/terrain.png` | Grass/sand/stone/wood walls from Kenney Tiny Town frames 0, 2, 40, 48, 72; path, water, plank floor, window wall, doorway, carpet and void tiles composed in the FileQuest palette (water palette informed by Micro Roguelike frames 30–31). |
| `public/assets/sprites/player.png` | Original pixel adventurer composed programmatically; 4 directions (right derived by horizontal flip of left) × 4 walk frames (idle, step-left, idle, step-right). |
| `public/assets/sprites/buildings.png` | Six original 48×48 building sprites (observatory, laboratory, archive, district, garden, village) composed programmatically in the warm FileQuest palette, inspired by Tiny Town's building tiles. |
| `public/assets/sprites/objects.png` | Tree, bush and sign from Tiny Town frames 4, 5, 83; cabinet and computer terminal from Tiny Dungeon frames 75, 65; the remaining 9 objects composed programmatically. |
| `src-tauri/icons/*` | Original FileQuest compass + "F" emblem drawn at 32×32 and upscaled nearest-neighbour to 128/256/512; `icon.ico` embeds the 256×256 PNG. |

## Licence

All generated assets are derivative compositions of CC0-1.0 source material and are likewise
released under **CC0-1.0**. No licence is fabricated or implied beyond what the source packs
state. You can view the upstream packs at https://kenney.nl/assets.
