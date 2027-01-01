# D12 — Art direction, game feel & audio

> Research brief for the "keeps the promise of cozy" layer: visual system, sound cues, asset pipeline.
> No code changed by this brief.

## 1. What the evidence and craft say

**Game feel (Swink, *Game Feel*, 2009).** Feel = real-time control (responsiveness, motion, framerate)
+ simulated space (collision, kinetics) + polish (audiovisual feedback) + metaphor (input↦imagined
action). Feel is dominated by *latency and continuity of control*, not art volume; and polish is cheap
and multiplicative — the same input re-read as more physical reads as "better" with no new content.
*Confidence: high.*

**Juice (Jonasson & Purho, "Juice it or lose it", 2012; Nijman/Vlambeer, "The Art of Screenshake",
2013).** Every action should produce an immediate, perceivable, *proportionate* response that varies
so it does not become wallpaper; both talks warn that juice applied to everything hides information.
So reward *"you know this now"* with a rare, earned cue — a cue that fires on every click teaches the
player to ignore it. *Confidence: high* principle, *medium* for parameters (craft, not measurement).

**Feedback timing.** Nielsen: ~0.1 s feels instant, 1 s keeps flow. 60 fps = 16.7 ms/frame; 80–150 ms
reads as anticipation, >250 ms as lag. Transitions want a short entrance and a longer, quieter exit,
and quantised easing (`steps()`) matches pixel art and hides in-between frames. *Confidence: high.*

**Animation (Thomas & Johnston, *The Illusion of Life*, 1981 + Lospec / Derek Yu pixel craft).** At 16
px: anticipation, squash/stretch, follow-through, timing; 1 px grid, no anti-aliasing, **selective
outlining** (silhouette only), **hue-shifted ramps** (shadows drift cool/plum, lights warm), value-
first composition (squint test), silhouette over detail; a legible walk needs ≥2 px displacement.
*Confidence: high* craft rules.

**Palette & contrast.** Closed palette (8–32 colours per game; 3–8 per sprite). Contrast is measurable
— WCAG 2.2 SC 1.4.3 **4.5:1** for text, **3:1** for large text/non-text UI; an 8 px pixel font is
*not* large text. Cozy games spend saturation on light sources and interactables, keeping terrain
low-saturation so the interactive layer wins the eye. *Confidence: high* (contrast), *medium*
(saturation heuristic). **Cozy mood** is an affordance, not a colour: predictability + softness + no
threat — low-contrast warm backgrounds, slow ambient motion, no sudden loud cues. *Confidence: medium.*

**Audio (Sonnenschein, *Sound Design*, 2001 + practice).** Distinctness lives in timbre and register,
not loudness; mix is relative; no clicks (ramp from/to ~0); always an instant, persisted toggle;
repeated cues need ±5–10 % pitch jitter. *Confidence: high* (mix, toggle, envelopes), *medium* (jitter).

**CC0 & reproducibility.** CC0 waives attribution, not record-keeping: keep per-output provenance and
never claim a licence a pack does not state. Reproducible = raw sources vendored (no network at
build time), pinned versions, no clock/RNG in the generator, byte-stable outputs, manifest matching
the generator. *Confidence: high.*

## 2. Current implementation audit

### 2.1 Palette — five sources of truth

| Where | Form | Holds |
|---|---|---|
| `tools/process_assets.mjs` `const P` | ~40 RGB tuples | compose palette |
| same file, inline literals | `[224,160,96]` dirt, `[172,66,62]` carpet | ad-hoc per-tile colours |
| `src/styles.css` `:root` + `@theme` | `--fq-*` / `--color-*` | ink, deep, parchment, amber, moss, water, rose |
| `src/lib/worldTheme.ts` `THEMES` | hex pairs | observatory `#e08a3c`, laboratory `#6b9e5e`, archive `#c65b6e`, district `#3f6c8e`, garden `#8fbf6a`, village `#d9b25f` |
| `Sparkles.tsx` / `PixelArt.tsx` | inline hex | motes, ground strip, `BOOK_PALETTE` |

Measured on the shipped sheets: **terrain 79 unique colours, objects 74, buildings 38** — far past a
16–32 colour 8-bit budget. Part of it is not FileQuest's palette at all: Kenney tiny-town
grass/sand/stone pixels are blitted 1:1 with cooler, greener hues, so one screen can hold two colour
languages. `buildArchive()` also reads `P.plum || [88,60,100]` — `P.plum` does not exist.

### 2.2 Tiles — `terrain.png` 368×16, 23 frames

0–15 world set (grass, grass_alt, path ×3, water, sand, plank, stone, wall, window wall, doorway,
carpet, void, tufts, pebbles); 16–22 the v0.5 interior kit (checker, dark plank, rugs red/teal/cream,
wall art, plank alt) — **already wired** in `src-tauri/src/world.rs` as `TILE_CHECKER …
TILE_PLANK_ALT`. `NON_WALKABLE_TILE_IDS = [4,8,9,12]` (`src/game/tiles.ts`) matches the wiki.

**Largest visual finding — biomes are invisible.** `biome_for_tile` / `biome_ground_tile`
(`world.rs:161, 663`) build all four biomes (`meadow`, `autumn-woods`, `lakeside`, `snowfield`)
**only from the grass family** (0, 1, 13, 14) with different noise thresholds. There is no snow,
leaf-litter or lakeshore tile, so "a vast world with multiple biomes" reads as one green field with
different speckle density. The `world.rs:663` comment explains why (it fixed a "corrupted" look) —
the fix is new *grass-family* tiles, not asphalt.

### 2.3 Sprites, rendering, scale

`player.png` 64×96: 16×24 frames, 4 directions × 4-frame cycle, **8 fps** walk, `PLAYER_SPEED =
150`, right = flip of left, 1 px arm swing / 2 px stride / 1 px bob — good craft at this size.
`buildings.png` 288×48 (6 × 48×48). `objects.png` 448×16 (28 frames) mixes 9 Kenney frames with 19
composed ones; the seam shows where outline weight and shadow conventions differ. `TILE_SIZE = 16`
and `pixelArt/roundPixels/antialias:false` in `createGame.ts` are correct — but
`updateCameraZoom()` uses `Math.max(CAMERA_ZOOM, viewW/mapPixelWidth, …)`, so effective zoom can be
**non-integer** (e.g. 2.37): uneven pixel widths and shimmer while panning.

### 2.4 Characters and decor

Janitor/Clerk are the *same* Archivist sprite with `setTint(0xa8e6a1)` / `setTint(0x9cc7ff)`; shop
outfits tint the player from an arbitrary `outfit.swatch.slice(1)` hex. Tint is multiplicative over a
warm ramp, so swatches go muddy and the NPCs read as one person in different light. Derelict
buildings tinted `0x8f8794` is the opposite: cheap, semantic, correct.

`src/lib/villageDecor.ts` hard-codes absolute overworld coordinates (`[31,25]`, `[36,25]`,
`[36,32]` …) that assume the 40×28 map and its plaza; the guard checks only *other objects*
(`occupied`), **not** `tileData` — decor can land on water (id 4) or on a path. Under v0.5's "vast
world + districts" these constants break silently first.

### 2.5 Particles, title cards, sound

`spawnMotes`: 18 motes, 2×2 px `0xffe066` at 0.25 alpha, yoyo sine 2.2–4.2 s, overworld only
(interiors deliberately calm — good). `createDustEmitter`: 3×3 `#f4e4c1`, `frequency 140`,
`lifespan 520`, `depth 999_000` — dust draws above *everything*, including roofs.

`region-title`: in over the first 10 % of 2 s (~200 ms), hold to 82 %, out over the last 360 ms,
`steps(12)` easing (pixel-consistent — good). Card is `.pixel-frame` (parchment) with
`hsl(hue 45% 40%)` border; the sub-line `text-ink/60` measures **3.96:1** — below 4.5:1 at 8 px.

`src/lib/sound.ts`: five cues, WebAudio envelope-only, persisted `filequest.sound.enabled` (default
on), failures swallowed. Registers are properly separated: `select` 520 square, `open` 440→660
square, `enter` 392/523/659 triangle, `exit` 523→392 triangle, `error` 220/165 sawtooth
(deliberately sour); peaks 0.025–0.04. **`playSound("open")` is defined but never called** (only
`select/enter/exit/error` appear in `WorldScreen.tsx`), and there is **no cue for knowledge gained or
quest complete** — the two reward moments the product promises.

### 2.6 Asset entry path

`node tools/fetch_assets.mjs` (4 Kenney packs → `assets_raw/kenney/`, skips if `license.txt` present)
→ `node tools/process_assets.mjs` (composes sheets, writes `public/assets/manifest.json`,
`docs/ART_CREDITS.md`, icons). The manifest carries per-sheet `source` prose and `licence: CC0-1.0` —
good provenance discipline. **Drift:** the header comment still documents `terrain.png (208x16, 13
frames)` and `objects.png (224x16, 14 frames)`; actual outputs are 368×16/23 and 448×16/28.

### 2.7 Measured WCAG contrast (current tokens)

| Pair | Ratio | Verdict |
|---|---|---|
| parchment `#f4e4c1` on ink / deep; amber, moss on deep | 12.74 / 14.32 / 6.74 / 5.72 | pass |
| rose `#c65b6e` on deep | **4.39** | fail as body text |
| water `#3f6c8e` on deep | **3.21** | fail as a text colour |
| ThemeBadge fg on archive `#c65b6e` / district `#3f6c8e` | **3.26** / 4.46 | fail / borderline at 8 px |
| title-card sub-line `text-ink/60` on parchment | **3.96** | fail at 8 px |

## 3. Deep-rooted suggestions (prioritised)

**[H] 1. Single-source the palette.** Add `tools/palette.mjs` (name → hex); `process_assets.mjs` imports
it instead of `const P` + inline literals; emit a `palette` block into
`public/assets/manifest.json` so `styles.css`, `worldTheme.ts` and `PixelArt.tsx` can be *tested*
against it. Delete the dead `P.plum || …`.

**[H] 2. Add per-biome ground tiles (grass-family only).** ~4 new `terrain.png` frames (leaf-litter,
pale frost, lakeshore sand-grass, clover) composed in palette; point `biome_ground_tile`
(`world.rs:663`) at them, keeping the "no road/stone/sand as base ground" invariant documented there.

**[H] 3. Snap camera zoom to whole numbers** in `WorldScene.updateCameraZoom` (`Math.ceil` or nearest
0.5) so the 16 px grid never lands on fractional pixels.

**[H] 4. Light the missing cues.** Call `playSound("open")` on `open_file`; add `learn` (587→784
triangle) for a knowledge piece and `complete` (three-note resolve) for quest completion, wired beside
the existing calls in `WorldScreen.tsx`.

**[H] 5. Fix failing contrast.** Archive theme fg → ink (or bg `#c65b6e` → `#d4697c`, ~5.6:1);
`text-ink/60` → `text-ink/80`; stop using `--fq-water` for text. Encode §2.7 as a test.

**[N] 6. Validate decor placement.** `withVillageDecor` should take the region `map` and reject
out-of-bounds / non-walkable (`isWalkableTileId`) / occupied tiles, or search for free tiles beside
the plaza instead of hard-coding.

**[N] 7. Real character distinction, not tints.** Add `npc_janitor` / `npc_clerk` frames with different
silhouettes (apron+broom, satchel); constrain shop outfit swatches to 4–6 palette-legal ramps.

**[N] 8. Kill the asset-doc drift.** Update the `process_assets.mjs` header and `ART_CREDITS.md` (frame
counts + 16–22 kit); add a test asserting `manifest.frames × frameWidth === manifest.width` and
`frameNames.length === frames`.

**[N] 9. Weight particle depth.** Drop `createDustEmitter` depth from `999_000` to the actor's feet
depth + 1 so dust rises in world order.

**[N] 10. Cue-variation policy.** `playSound(cue, { jitter })` with ±5 % detune for repeated
`select`/`open`; document a "no cue louder than the loudest one" ceiling.

**[L] 11. Palette-budget CI check.** Unique-colour count per sheet with a ceiling (e.g. 48) that fails
when a new frame smuggles a hue; ratchet down as Kenney-blitted frames get repainted.

**[L] 12. Docs and registry.** Add ids 16–22 to `docs/wiki/World-Generation.md`; add one feedback
registry (`src/lib/feedback.ts`) mapping event → (sound, scale-pop, mote burst) so features cannot
invent a sixth inconsistent cue.


## 4. Grounding comments (exact text, paste as-is)

`tools/process_assets.mjs` — above `const P = {`:
```js
// CANONICAL PALETTE — the only place colour may be invented. To add a colour:
// add it here, then re-run `node tools/process_assets.mjs` so manifest.json and
// docs/ART_CREDITS.md stay in step. src/styles.css tokens must be a subset of it.
```
`tools/process_assets.mjs` — above `buildTerrain()`:
```js
// Tile ids are a contract with world.rs (TILE_*) and src/game/tiles.ts
// (NON_WALKABLE_TILE_IDS). Never reorder frames: append only, then bump the manifest.
```
`src/lib/worldTheme.ts` — above `const THEMES`:
```ts
// Theme colours are chosen for 4.5:1 contrast against their own `fg` (ThemeBadge renders at 8px).
```
`src/lib/villageDecor.ts` — above `withVillageDecor`:
```ts
// These coordinates assume the 40x28 overworld and its fixed plaza. If the map or
// plaza moves, place decor by search, not by constants — see D12-art-game-feel.md §3.6.
```
`src/game/scenes/WorldScene.ts` — in `updateCameraZoom` / `createDustEmitter`:
```ts
// Whole-number zoom only: a fractional camera scale puts the 16px grid on fractional device pixels.
// Dust is world-layer, not overlay-layer: keep its depth just above the actor, never 999_000.
```
`src/lib/sound.ts` — above `export type SoundCue`:
```ts
// Each cue owns a distinct pitch register so cues stay tellable apart at 0.03 gain: select 520,
// open 440-660, enter 392/523/659, exit 523-392, error 220/165. Never reuse a register.
```

## 5. Checks & metrics

**A. Contrast / brightness audit (`tools/audit_palette.mjs`).** Parse `tools/palette.mjs`, `styles.css
--fq-*`, `worldTheme.THEMES`; assert every token and theme colour exists in the canonical palette
(fails on an invented hex); compute §2.7 ratios and assert text ≥ 4.5, non-text UI ≥ 3.0; report mean
luminance per biome ground tile (adjacent-biome Δ 0.06–0.35); count unique colours per sheet.

**B. First-impression playtest (3-minute demo, 5–8 people).** 1) In one sentence, what is this?
2) Where is the nearest thing you can interact with? 3) After a knowledge piece: what just changed?
4) Do the two areas feel like different places? 5) Can you tell the three characters apart? 6) Did
any sound annoy you or repeat too often? 7) Would you show this to a friend — what would you point
at? 8) Anything blurry or misaligned? Score 1–5 plus free text; pass = ≥6/8 say "cozy" unprompted.

**C. Pipeline determinism.** `sha256sum public/assets/**/*.png public/assets/manifest.json > /tmp/a`;
delete those outputs; re-run `node tools/process_assets.mjs`; re-hash and `diff` — byte-identical.
`grep -n "Math.random\|Date.now\|new Date" tools/process_assets.mjs` must be empty (it is today).
Assert `manifest.frames × frameWidth === manifest.width`; run with the network off.

**D. Feel regression (60 s manual).** Hold a direction: steady 8 fps walk, sprite on integer pixels (at
100/125/150 % OS scaling); click far away: marker within one frame, interaction fires once; enter a
region: title card within ~200 ms and never blocks input.

## 6. Open questions & risks

1. **Palette unification cost** — Kenney-blitted frames cannot be in-palette without repainting.
   Accept a two-family sheet, or repaint? Repainting is honest; the risk is scope.
2. **Biome tiles vs the "no corrupted ground" invariant** — new ground must stay in the grass family
   or the old bug returns. Needs a worldgen test.
3. **Non-integer zoom is load-bearing** — it exists so small maps fill the viewport; snapping may
   letterbox tiny interiors. Decide letterbox vs shimmer.
4. **Tint as identity** — cheap, but caps character count and breaks shop outfits. Is a second NPC
   frame pair affordable this milestone?
5. **No reward cue** — the biggest unmet promise. Does reward live in sound, particles, or only in the
   world visibly changing? (Today: world change only.)
6. **Docs as fixture** — three docs (pipeline header, `ART_CREDITS.md`, wiki tile table) are already
   stale against the code; without a manifest-consistency test this recurs after every asset change.
8. **Cozy vs legible** — raising contrast for SC 1.4.3 slightly fights the cozy look. Keep terrain
   low-contrast, push contrast on text and interactables only — and test it with a playtest.
