# Tiled world experiment (EXPERIMENT ONLY)

> **This is an experiment. Nothing here is wired into FileQuest.**
> Nothing in this folder ships in the app, nothing loads `out/overworld.tmj`,
> and no file under `src/`, `src-tauri/` or `public/assets/manifest.json`
> was changed for it. It exists to answer one question: *can Tiled author
> large, detailed overworld maps for World Gen 2.0?*

## What this does

`generate_overworld.js` runs **inside Tiled** (via `tiled.exe -e`), builds a
**144×104** tile map (a **2× scale** showcase of the existing 72×52 overworld
layout) and saves it as `out/overworld.tmj`. It re-implements, in plain
JavaScript, the deterministic rules from `src-tauri/src/world.rs`: island
shape, biome regions, ponds, plaza, district plots, 16 building slots, roads,
fixtures and scatter props. The result is a **simulated layout**: deterministic
and seed-based, but *not* bit-identical to the Rust generator (32-bit FNV hash
mirror, different scale, extra biome tiles).

`run.mjs` drives Tiled, validates the generated map, and renders a PNG
preview with Tiled's `tmxrasterizer.exe`.

`make_biome_extra.mjs` builds `assets/biome_extra.png` (16 new 16×16 tiles:
autumn, snow, water variants, meadow flowers/clover) by recolouring and
stamping pixels from the existing CC0 `public/assets/tiles/terrain.png`.
Because the source sheet is CC0, these derivatives are recorded here as
`Original-CC0`. The sheet is **not** in `public/assets/manifest.json` yet.

## Requirements

- **Node.js** (uses `node:zlib` only; no npm packages).
- **Tiled 1.11.2** — use the desktop build; point `TILED_EXE` at its `tiled.exe`.

### Why 1.11.2 and not 1.12.x

On the development machine, **Tiled 1.12.2's CLI scripting (`-e`) crashes**
in `Qt6Qml.dll` (`0xc0000005`, exit `-1073741819`). **1.11.2 works.** The
runner warns if it detects a 1.12.x build.

### Tiled scripting caveats (learned the hard way)

- Tiled's script engine has **no `console`/`tiled.log()` output**, and on a
  runtime error the script **stops silently** — and `tiled.exe` still exits
  **0**. `run.mjs` therefore deletes the old map before each run, checks that
  `overworld.tmj` was actually rewritten, and validates its contents.
- **Back-to-back launches race**: launching `tiled.exe -e` immediately after
  the previous run can write nothing. `run.mjs` pauses briefly before each
  launch and retries (default 3 retries).
- Use **inline/embedded tilesets** in the map (this generator does). External
  `.tsj` references via `tiled.open()` were unreliable in CLI scripting.

## Quick start

```bash
# regenerate the experimental tilesheet (writes tools/tiled/assets/biome_extra.png)
node tools/tiled/make_biome_extra.mjs

# generate out/overworld.tmj, validate it, and render out/overworld.png
node tools/tiled/run.mjs
```

Options for `run.mjs`:

| Flag | Default | Meaning |
| --- | --- | --- |
| `--no-preview` | off | Skip the PNG preview. |
| `--preview-scale N` | `1` | Rasterizer scale (e.g. `2` for a 4608×3328 PNG). |
| `--retries N` | `3` | Extra launch attempts if Tiled writes no map. |
| `--help`, `-h` | | Usage. |

### Locating Tiled

`run.mjs` looks for `tiled.exe` in this order:

1. `TILED_EXE` environment variable (full path to `tiled.exe`) — preferred.
2. `TILED_HOME` environment variable (folder containing `tiled.exe`).
3. `tiled.exe` on `PATH`.
4. Local dev extract `<temp>/opencode/tiled/v11/PFiles/Tiled/tiled.exe`.

`tmxrasterizer.exe` must sit next to `tiled.exe` for previews; if missing,
the preview is skipped with a warning.

```powershell
# example
$env:TILED_EXE = "C:\Tools\Tiled-1.11.2\tiled.exe"
node tools/tiled/run.mjs
```

## Output

Committed deliberately as the experiment's evidence:

- `out/overworld.tmj` — the 144×104 map (Tiled JSON format, zlib+base64 tile
  layers, embedded tilesets). Tile image paths are **relative**
  (`../../../public/assets/tiles/terrain.png`, `../assets/biome_extra.png`),
  so the map opens in Tiled from this folder as committed.
- `out/overworld.png` — preview rendered by `tmxrasterizer.exe` (scale 1,
  nearest-neighbour). Point markers are hidden in the preview only; they are
  still in the map.
- `out/_launcher.js` — generated on every run with absolute machine paths;
  **ignored** by git and never committed.

Both outputs are deterministic: with seed `20260107`, two consecutive runs
produce byte-identical `overworld.tmj` and `biome_extra.png`.

## Map schema

- **Size**: 144×104 tiles at 16×16 px (2304×1664 px).
- **Map properties**:
  - `fq_experiment = "tiled-world-v1"`
  - `fq_simulated = true`
  - `fq_scale = 2`
  - `fq_width = 144`, `fq_height = 104`
  - `fq_seed = 20260107`
  - `fq_mirrors_layout = "8"` (the Rust `WORLD_LAYOUT_VERSION`)
  - `fq_generator = "tools/tiled/generate_overworld.js"`
- **Tilesets** (embedded, in add order):

  | Name | First GID | Tiles | Tile size | Image |
  | --- | --- | --- | --- | --- |
  | `terrain` | 1 | 23 | 16×16 | `public/assets/tiles/terrain.png` |
  | `biome_extra` | 24 | 16 | 16×16 | `tools/tiled/assets/biome_extra.png` |
  | `objects` | 40 | 28 | 16×16 | `public/assets/sprites/objects.png` |
  | `buildings` | 68 | 6 | 48×48 | `public/assets/sprites/buildings.png` |

  Note Tiled's firstgid starts at 1; map gid = `firstgid + frame index`
  (e.g. deep water `biome_extra` frame 11 → gid 35).

- **Layers** (bottom to top):
  1. `Ground` (tile layer) — full 144×104 terrain: deep/shallow water, sand
     shore, biome ground (meadow, autumn, snow, lakeside), ponds with
     lilypads/reeds.
  2. `Paths` (tile layer) — roads, plaza paving, district plots.
  3. `Props` (tile layer) — trees, bushes, rocks, flowers, lanterns, signs
     and plaza/district fixtures from `objects.png`.
  4. `Landmarks` (object group) — **16 building objects** (48×48, positioned
     at top-left of a 3×3 footprint) with properties `kind=building`, `slot`,
     `theme`, `sprite`, `entrance_x`, `entrance_y`; plus point markers:
     `player_spawn` (1), `plaza_center` (1) and `district:<key>` (4:
     `meadow-commons`, `autumn-grove`, `lakeside-landing`,
     `frostpeak-terrace`) each with a `kind` property
     (`spawn`/`plaza`/`district`).

`run.mjs` validates all of the above (size, tile size, properties, tileset
order and relative image paths, embedded tilesets, layer order, zlib data
lengths, gid ranges per layer, a deep-water corner tile, 16 buildings with
required properties and marker counts) and exits non-zero on any mismatch.

## What the preview shows

- Irregular water → sand → biome bands around the island; north-west autumn
  (golden with rust patches), north-east snowfield (white grass with lighter
  blue-grey alt slabs), south-west lakeside, south-east meadow.
- Two ponds with sand rings, lilypads and reeds.
- The central plaza: stone border, checker block, interior path, fountain,
  noticeboard, computer, benches, lanterns, sign.
- Four 8×8 district plots with themed borders, interiors and props.
- 16 buildings at their 2× slot positions, connected by L-shaped roads to the
  plaza, with themed dressing and coastal/belt scatter.

Known visual quirk: the existing `terrain` frame 1 (`grass_alt`) is a
flower-dotted grass tile, so meadow bloom patches (`broad < 0.32` in
`world.rs`) look dense with flowers. That comes from the existing app art
and Rust rule, not from the new tilesheet.

Point markers render as oversized grey pins in `tmxrasterizer`, which is why
the preview hides them (`--hide-object`). They remain visible in Tiled's
editor.

## Tilesheet layout — `assets/biome_extra.png`

256×16 px, 16 tiles of 16×16:

| Frame | Name | Frame | Name |
| --- | --- | --- | --- |
| 0 | `autumn_grass` | 8 | `snow_pebbles` |
| 1 | `autumn_alt` | 9 | `snow_flowers` |
| 2 | `autumn_tufts` | 10 | `shallow_water` |
| 3 | `autumn_leaves` | 11 | `deep_water` |
| 4 | `autumn_flowers` | 12 | `lilypad` |
| 5 | `snow_grass` | 13 | `reed_water` |
| 6 | `snow_alt` | 14 | `meadow_flowers` |
| 7 | `snow_tufts` | 15 | `meadow_clover` |

## Not done / not in scope

- Not wired into the app: no `tileData`, no `WorldPlan`, no manifest entry,
  no SQLite or save changes, no `WORLD_LAYOUT_VERSION` bump.
- Run from the repo checkout; `run.mjs` derives the repo root from its own
  location. (The committed `out/` files already use relative image paths.)

## Possible next steps (outside this experiment)

1. Treat hand-authored Tiled maps as **landmark templates** layered into the
   procedural overworld (consistent with the World Gen 2.0 hybrid plan).
2. Or export a standalone map as `tileData` and feed it into `WorldPlan`.
3. Register `biome_extra.png` in `public/assets/manifest.json` (with source,
   licence, dimensions, tileset, biome compatibility, animation, collision)
   and extend `world.rs` tile IDs (append-only, 23+) if the palette is adopted.
