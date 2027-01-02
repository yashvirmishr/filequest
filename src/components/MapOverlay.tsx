import { useEffect, useRef, useState, type RefObject } from "react";
import type { GameController } from "../contracts/game";
import type { RegionDetail, WorldState } from "../contracts/types";
import { PanelFrame } from "./PanelFrame";
import { ThemeBadge } from "./ThemeBadge";

const TILE_PX = 12;

const TILE_COLORS = [
  "#6b9e5e", // 0 grass
  "#5d8f52", // 1 grass_alt
  "#d9b982", // 2 path
  "#c9a76a", // 3 path_alt
  "#3f6c8e", // 4 water
  "#e6cfa0", // 5 sand
  "#b0784a", // 6 plank
  "#8a8092", // 7 stone
  "#4a3a52", // 8 wall
  "#6a5a72", // 9 wall_window
  "#e08a3c", // 10 doorway
  "#c65b6e", // 11 carpet
  "#1b1420", // 12 void
  "#7cb069", // 13 grass_tufts — distinct so biomes read differently on the map
  "#87b56e", // 14 grass_pebbles
  "#d9b982", // 15 path_alt2
  "#c4a882", // 16 checker_floor
  "#8a6248", // 17 plank_floor_dark
  "#ac3e3e", // 18 rug_red
  "#2e7a74", // 19 rug_teal
  "#4a3a52", // 20 wall_art
  "#e4ce a2".replace(" ", ""), // 21 rug_cream
  "#c48a5a", // 22 plank_floor_alt
  // ---- World Gen 2.0 biome ground (terrain.png frames 23..56) ----
  "#7fbe68", // 23 meadow_grass
  "#8ecb73", // 24 meadow_grass_alt
  "#93c96a", // 25 meadow_flowers
  "#a4d47c", // 26 meadow_flowers_lush
  "#c7a86c", // 27 meadow_dirt
  "#bb9b62", // 28 meadow_dirt_alt
  "#b8862f", // 29 autumn_grass
  "#c29441", // 30 autumn_grass_alt
  "#c96a2e", // 31 autumn_leaves
  "#d47d35", // 32 autumn_leaves_alt
  "#9a6a3c", // 33 autumn_dirt
  "#a67443", // 34 autumn_path
  "#4f9c8a", // 35 lakeside_grass
  "#5aab97", // 36 lakeside_grass_alt
  "#66b3a0", // 37 lakeside_flowers
  "#e3d3a4", // 38 lakeside_sand
  "#eddfb6", // 39 lakeside_sand_alt
  "#8d9a9e", // 40 lakeside_cobble
  "#e7eef5", // 41 snow_ground
  "#f2f7fb", // 42 snow_ground_alt
  "#dbe6ef", // 43 snow_plain
  "#eef4f8", // 44 snow_sprigs
  "#a9d8ea", // 45 snow_ice
  "#b9c4cc", // 46 snow_cobble
  "#c8d3da", // 47 snow_cobble_alt
  "#a9a49b", // 48 campus_cobble
  "#b4afa6", // 49 campus_cobble_alt
  "#c9c2b4", // 50 plaza_tile
  "#d6cfc0", // 51 plaza_tile_alt
  "#8e8a83", // 52 campus_cobble_dark
  "#9aa093", // 53 stone_grass_edge
  "#d7c69c", // 54 sand_grass_edge
  "#b8a06a", // 55 bridge_h
  "#a8905a", // 56 bridge_v
];

const OBJECT_COLORS: Record<string, string> = {
  building: "#e08a3c",
  portal: "#f4e4c1",
  bookshelf: "#8fbf6a",
  cabinet: "#8fbf6a",
  book: "#f4e4c1",
  noticeboard: "#c65b6e",
  computer: "#7fb3d1",
  knowledge_display: "#ffe066",
  table: "#b87a4c",
  chair: "#b87a4c",
  plant: "#6b9e5e",
  lamp: "#f7b765",
  bed: "#ac3e3e",
  counter: "#8a8092",
  wardrobe: "#8a6248",
  painting: "#7fb3d1",
  shelf_decor: "#8fbf6a",
  stool: "#b87a4c",
};

export function MapOverlay({
  world,
  detail,
  controllerRef,
  onTravel,
  onClose,
}: {
  world: WorldState;
  detail: RegionDetail;
  controllerRef: RefObject<GameController | null>;
  onTravel: (target: number | "overworld") => Promise<void>;
  onClose: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [playerPos, setPlayerPos] = useState<{ x: number; y: number } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    const readPos = () => {
      const pos = controllerRef.current?.getPlayerTile() ?? null;
      setPlayerPos((prev) => {
        if (prev && pos && prev.x === pos.x && prev.y === pos.y) return prev;
        if (!prev && !pos) return prev;
        return pos;
      });
    };
    readPos();
    const iv = setInterval(readPos, 250);
    return () => clearInterval(iv);
  }, [controllerRef]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { map, objects } = detail;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    canvas.width = map.width * TILE_PX;
    canvas.height = map.height * TILE_PX;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const id = map.tileData[y * map.width + x] ?? 12;
        ctx.fillStyle = TILE_COLORS[id] ?? "#1b1420";
        ctx.fillRect(x * TILE_PX, y * TILE_PX, TILE_PX, TILE_PX);
      }
    }

    // subtle tile grid for readability
    ctx.fillStyle = "rgba(13, 8, 18, 0.12)";
    for (let x = 0; x <= map.width; x++) {
      ctx.fillRect(x * TILE_PX, 0, 1, canvas.height);
    }
    for (let y = 0; y <= map.height; y++) {
      ctx.fillRect(0, y * TILE_PX, canvas.width, 1);
    }

    for (const obj of objects) {
      if (obj.regionId !== detail.region.id) continue;
      const color = OBJECT_COLORS[obj.objectType] ?? "#2b1d2a";
      if (obj.objectType === "building") {
        // positionX/positionY is the entrance tile (bottom-centre of the 3x3 footprint).
        const px = (obj.positionX - 1) * TILE_PX;
        const py = (obj.positionY - 2) * TILE_PX;
        ctx.fillStyle = "#1b1420";
        ctx.fillRect(px - 1, py - 1, 3 * TILE_PX + 2, 3 * TILE_PX + 2);
        ctx.fillStyle = color;
        ctx.fillRect(px + 1, py + 1, 3 * TILE_PX - 2, 3 * TILE_PX - 2);
        ctx.fillStyle = "#1b1420";
        ctx.fillRect(obj.positionX * TILE_PX, obj.positionY * TILE_PX, TILE_PX, TILE_PX);
      } else {
        const cx = (obj.positionX + 0.5) * TILE_PX;
        const cy = (obj.positionY + 0.5) * TILE_PX;
        const size = obj.objectType === "portal" || obj.objectType === "noticeboard" ? 8 : 6;
        ctx.fillStyle = "#1b1420";
        ctx.fillRect(cx - size / 2 - 1, cy - size / 2 - 1, size + 2, size + 2);
        ctx.fillStyle = color;
        ctx.fillRect(cx - size / 2, cy - size / 2, size, size);
      }
    }

    if (playerPos) {
      const cx = (playerPos.x + 0.5) * TILE_PX;
      const cy = (playerPos.y + 0.5) * TILE_PX;
      ctx.fillStyle = "#1b1420";
      ctx.fillRect(cx - 6, cy - 6, 12, 12);
      ctx.fillStyle = "#f4e4c1";
      ctx.fillRect(cx - 4, cy - 4, 8, 8);
      ctx.fillStyle = "#c65b6e";
      ctx.fillRect(cx - 2, cy - 2, 4, 4);
    }
  }, [detail, playerPos]);

  const travel = async (target: number | "overworld") => {
    if (busy) return;
    const key = target === "overworld" ? "overworld" : String(target);
    setBusy(key);
    try {
      await onTravel(target);
      onClose();
    } catch {
      // Parent surfaces the error toast.
    } finally {
      setBusy(null);
    }
  };

  const allRegions = [world.overworld.region, ...world.regions];

  return (
    <PanelFrame
      title="World Map"
      eyebrow={detail.region.name}
      onClose={onClose}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2 text-[18px] text-ink/75">
          <span>Travel is always allowed — pick any charted region.</span>
          <span>
            Player tile:{" "}
            <span className="font-pixel text-[9px] text-ink">
              {playerPos ? `${playerPos.x}, ${playerPos.y}` : "…"}
            </span>
          </span>
        </div>
      }
    >
      <div className="flex flex-col gap-4 lg:flex-row">
        <div className="flex min-w-0 flex-1 flex-col items-center gap-3">
          <div className="pixel-inset-dark w-full p-2">
            <canvas
              ref={canvasRef}
              className="mx-auto block h-auto max-w-full"
              style={{ imageRendering: "pixelated" }}
              aria-label={`Map of ${detail.region.name}`}
            />
          </div>
          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[17px] text-ink/70">
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-3 w-3 border-2 border-ink bg-[#c65b6e]" /> You
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-3 w-3 border-2 border-ink bg-[#e08a3c]" /> Building
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-3 w-3 border-2 border-ink bg-[#8fbf6a]" /> Shelf
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-3 w-3 border-2 border-ink bg-[#f4e4c1]" /> Book / Portal
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-3 w-3 border-2 border-ink bg-[#7fb3d1]" /> Terminal
            </span>
          </div>
          <div className="text-[19px] leading-tight text-ink/75">
            {detail.region.description}
          </div>
        </div>

        <div className="flex w-full flex-col gap-2 lg:w-[300px]">
          <div className="font-pixel text-[9px] uppercase tracking-wider text-ink/75">
            Regions &amp; travel
          </div>
          <div className="pixel-scroll flex max-h-[46vh] flex-col gap-2 overflow-y-auto pr-1">
            {allRegions.map((region) => {
              const isHere = region.id === detail.region.id;
              const key = region.isOverworld ? "overworld" : String(region.id);
              const isBusy = busy === key;
              return (
                <div
                  key={region.id}
                  className={`border-[3px] p-2.5 ${
                    isHere ? "border-ink bg-amber/25" : "border-ink/25 bg-ink/[0.04]"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate font-pixel text-[10px] leading-relaxed text-ink">
                        {region.name}
                      </div>
                      <div className="mt-1">
                        <ThemeBadge theme={region.theme} />
                      </div>
                    </div>
                    {isHere ? (
                      <span className="shrink-0 border-2 border-ink bg-ink px-2 py-1 font-pixel text-[8px] uppercase text-parchment">
                        Here
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="px-btn px-btn-xs px-btn-primary shrink-0"
                        disabled={busy != null}
                        onClick={() => void travel(region.isOverworld ? "overworld" : region.id)}
                      >
                        {isBusy ? "..." : "Travel"}
                      </button>
                    )}
                  </div>
                  <div className="mt-1 line-clamp-2 text-[18px] leading-tight text-ink/75">
                    {region.description}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </PanelFrame>
  );
}
