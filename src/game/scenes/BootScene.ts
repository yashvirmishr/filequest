import Phaser from "phaser";
import { ASSET_KEYS } from "../../contracts/game";

/** Width/height (in frames) needed by the rest of the game. */
const TERRAIN_FRAMES = 57; // 0..22 legacy + 23..56 World Gen 2.0 biome tiles
const PLAYER_FRAMES = 16; // 4 columns x 4 rows
const BUILDING_FRAMES_COUNT = 16;
const OBJECT_FRAMES_COUNT = 28;

const TILE_COLORS: Record<number, string> = {
  0: "#6b9e5e", // grass
  1: "#5c8a52", // grass_alt
  2: "#d8b184", // path
  3: "#c49a6c", // path_alt
  4: "#3f6c8e", // water
  5: "#e3cf9b", // sand
  6: "#a9744f", // plank
  7: "#9a8f86", // stone
  8: "#4a3b47", // wall
  9: "#4a3b47", // wall_window
  10: "#7a5b3a", // doorway
  11: "#b0524a", // carpet
  12: "#120d16", // void
  13: "#6b9e5e", // grass_tufts
  14: "#6b9e5e", // grass_pebbles
  15: "#c49a6c", // path_alt2
};

const BUILDING_ROOFS = ["#6c5b9e", "#4f8a8b", "#a9744f", "#b0524a", "#6b9e5e", "#c98a3c"];
const OBJECT_COLORS = [
  "#8a6a4f", // building
  "#a9744f", // cabinet
  "#e8d8a8", // book
  "#c9a24a", // noticeboard
  "#6b8fa3", // computer
  "#8f6bd6", // portal
  "#3f7a4a", // tree
  "#5c8a52", // bush
  "#8a8a8f", // rock
  "#e0b24a", // lantern
  "#5aa6c9", // fountain
  "#d9c7a0", // sign
  "#d97a9e", // flower
  "#b07a4a", // bench
  "#b48ad9", // npc
  "#c98a3c", // study_desk
  "#e0b24a", // shrine
  "#6b9fd6", // cabinet_virtual
];

/**
 * Boot scene: loads the processed sprite sheets from /public/assets and, if any
 * of them are missing or invalid, generates simple pixel-art fallbacks so the
 * world always renders.
 */
export class BootScene extends Phaser.Scene {
  constructor() {
    super("Boot");
  }

  preload(): void {
    this.load.on(Phaser.Loader.Events.FILE_LOAD_ERROR, (file: Phaser.Loader.File) => {
      console.warn(
        `[FileQuest] Failed to load asset "${file.key}" from ${file.url}; using generated fallback.`,
      );
    });

    this.load.spritesheet(ASSET_KEYS.terrain, "/assets/tiles/terrain.png", {
      frameWidth: 16,
      frameHeight: 16,
    });
    this.load.spritesheet(ASSET_KEYS.water, "/assets/sprites/water.png", {
      frameWidth: 16,
      frameHeight: 16,
    });
    this.load.spritesheet(ASSET_KEYS.player, "/assets/sprites/player.png", {
      frameWidth: 16,
      frameHeight: 24,
    });
    this.load.spritesheet(ASSET_KEYS.buildings, "/assets/sprites/buildings.png", {
      frameWidth: 48,
      frameHeight: 48,
    });
    this.load.spritesheet(ASSET_KEYS.objects, "/assets/sprites/objects.png", {
      frameWidth: 16,
      frameHeight: 16,
    });
    // World Gen 2.0 atlases. The props atlas is a TexturePacker hash atlas with
    // per-frame sizes (a tree is 48px tall, a flower 10px), so objects are
    // placed by frame *name* rather than by a fixed grid index.
    this.load.atlas(
      ASSET_KEYS.props,
      "/assets/sprites/props.png",
      "/assets/sprites/props.json",
    );
    this.load.atlas(
      ASSET_KEYS.particles,
      "/assets/sprites/particles.png",
      "/assets/sprites/particles.json",
    );
    this.load.spritesheet(ASSET_KEYS.waterfall, "/assets/sprites/waterfall.png", {
      frameWidth: 56,
      frameHeight: 72,
    });
  }

  create(): void {
    this.ensureFallbackAssets();
    this.createPlayerAnimations();
    this.createWaterAnimation();
    this.createWaterfallAnimation();
    this.scene.start("World");
  }

  /** The waterfall landmark loops down its 5 frames. */
  private createWaterfallAnimation(): void {
    if (!this.textures.exists(ASSET_KEYS.waterfall)) return;
    if (this.anims.exists("waterfall-flow")) return;
    const frames: Phaser.Types.Animations.AnimationFrame[] = [];
    for (let i = 0; i < 5; i++) {
      frames.push({ key: ASSET_KEYS.waterfall, frame: i });
    }
    this.anims.create({
      key: "waterfall-flow",
      frames,
      frameRate: 6,
      repeat: -1,
    });
  }

  private textureHasFrame(key: string, frameIndex: number): boolean {
    if (!this.textures.exists(key)) return false;
    const tex = this.textures.get(key);
    const frames = tex.frames as Record<string, Phaser.Textures.Frame>;
    return frames[String(frameIndex)] !== undefined;
  }

  private ensureFallbackAssets(): void {
    if (!this.textureHasFrame(ASSET_KEYS.terrain, TERRAIN_FRAMES - 1)) {
      this.createFallbackSheet(
        ASSET_KEYS.terrain,
        TERRAIN_FRAMES,
        16,
        16,
        13,
        (ctx, i, x, y) => this.drawFallbackTerrain(ctx, i, x, y),
      );
    }
    if (!this.textureHasFrame(ASSET_KEYS.player, PLAYER_FRAMES - 1)) {
      this.createFallbackSheet(
        ASSET_KEYS.player,
        PLAYER_FRAMES,
        16,
        24,
        4,
        (ctx, i, x, y) => this.drawFallbackPlayer(ctx, i, x, y),
      );
    }
    if (!this.textureHasFrame(ASSET_KEYS.buildings, BUILDING_FRAMES_COUNT - 1)) {
      this.createFallbackSheet(
        ASSET_KEYS.buildings,
        BUILDING_FRAMES_COUNT,
        48,
        48,
        6,
        (ctx, i, x, y) => this.drawFallbackBuilding(ctx, i, x, y),
      );
    }
    if (!this.textureHasFrame(ASSET_KEYS.objects, OBJECT_FRAMES_COUNT - 1)) {
      this.createFallbackSheet(
        ASSET_KEYS.objects,
        OBJECT_FRAMES_COUNT,
        16,
        16,
        14,
        (ctx, i, x, y) => this.drawFallbackObject(ctx, i, x, y),
      );
    }
  }

  private createFallbackSheet(
    key: string,
    frameCount: number,
    frameWidth: number,
    frameHeight: number,
    columns: number,
    drawFrame: (ctx: CanvasRenderingContext2D, index: number, x: number, y: number) => void,
  ): void {
    if (this.textures.exists(key)) {
      this.textures.remove(key);
    }

    const rows = Math.max(1, Math.ceil(frameCount / columns));
    const canvas = document.createElement("canvas");
    canvas.width = columns * frameWidth;
    canvas.height = rows * frameHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    for (let i = 0; i < frameCount; i++) {
      const col = i % columns;
      const row = Math.floor(i / columns);
      drawFrame(ctx, i, col * frameWidth, row * frameHeight);
    }

    // Cast: Phaser accepts an HTMLCanvasElement here at runtime.
    this.textures.addSpriteSheet(key, canvas as unknown as HTMLImageElement, {
      frameWidth,
      frameHeight,
    });
  }

  private drawFallbackTerrain(ctx: CanvasRenderingContext2D, index: number, x: number, y: number): void {
    ctx.fillStyle = TILE_COLORS[index] ?? "#ff00ff";
    ctx.fillRect(x, y, 16, 16);

    // Small deterministic detail speckles so tiles read as pixel art.
    const dark = "rgba(0,0,0,0.16)";
    const light = "rgba(255,255,255,0.14)";
    ctx.fillStyle = dark;
    ctx.fillRect(x + ((index * 5) % 11) + 1, y + ((index * 3) % 10) + 2, 2, 1);
    ctx.fillRect(x + ((index * 7) % 9) + 2, y + 11, 1, 2);
    ctx.fillStyle = light;
    ctx.fillRect(x + 9, y + 3, 1, 1);
    ctx.fillRect(x + 3, y + 8, 2, 1);

    if (index === 4) {
      // water waves
      ctx.fillStyle = "rgba(255,255,255,0.25)";
      ctx.fillRect(x + 2, y + 4, 5, 1);
      ctx.fillRect(x + 8, y + 10, 5, 1);
    } else if (index === 8 || index === 9) {
      // brick lines
      ctx.fillStyle = "rgba(0,0,0,0.25)";
      ctx.fillRect(x, y + 7, 16, 1);
      ctx.fillRect(x, y + 15, 16, 1);
      ctx.fillRect(x + 7, y, 1, 7);
      ctx.fillRect(x + 3, y + 8, 1, 7);
      ctx.fillRect(x + 12, y + 8, 1, 7);
      if (index === 9) {
        ctx.fillStyle = "#9fd4e8";
        ctx.fillRect(x + 4, y + 2, 8, 5);
        ctx.fillStyle = "#4a3b47";
        ctx.fillRect(x + 7, y + 2, 2, 5);
        ctx.fillRect(x + 4, y + 4, 8, 1);
      }
    } else if (index === 10) {
      // doorway mat
      ctx.fillStyle = "rgba(0,0,0,0.28)";
      ctx.fillRect(x + 2, y + 2, 12, 12);
      ctx.fillStyle = "#c9a24a";
      ctx.fillRect(x + 7, y + 7, 2, 2);
    } else if (index === 11) {
      ctx.fillStyle = "rgba(255,255,255,0.18)";
      ctx.fillRect(x + 2, y + 2, 12, 12);
    } else if (index === 6) {
      ctx.fillStyle = "rgba(0,0,0,0.18)";
      ctx.fillRect(x, y + 4, 16, 1);
      ctx.fillRect(x, y + 10, 16, 1);
    } else if (index === 7) {
      ctx.fillStyle = "rgba(0,0,0,0.14)";
      ctx.fillRect(x + 4, y, 1, 16);
      ctx.fillRect(x + 11, y + 4, 1, 12);
    } else if (index === 13) {
      // grass tufts
      ctx.fillStyle = "#4f7d46";
      ctx.fillRect(x + 3, y + 5, 1, 3);
      ctx.fillRect(x + 5, y + 4, 1, 4);
      ctx.fillRect(x + 10, y + 9, 1, 3);
      ctx.fillRect(x + 12, y + 8, 1, 4);
    } else if (index === 14) {
      // grass pebbles
      ctx.fillStyle = "#a7a49a";
      ctx.fillRect(x + 4, y + 6, 2, 2);
      ctx.fillRect(x + 9, y + 11, 3, 2);
      ctx.fillStyle = "rgba(0,0,0,0.25)";
      ctx.fillRect(x + 4, y + 8, 2, 1);
      ctx.fillRect(x + 9, y + 13, 3, 1);
    } else if (index === 15) {
      // path_alt2: a lighter worn stone patch
      ctx.fillStyle = "rgba(255,255,255,0.12)";
      ctx.fillRect(x + 2, y + 3, 5, 4);
      ctx.fillStyle = "rgba(0,0,0,0.12)";
      ctx.fillRect(x + 9, y + 9, 4, 3);
    }
  }

  private drawFallbackPlayer(ctx: CanvasRenderingContext2D, index: number, x: number, y: number): void {
    const dir = Math.floor(index / 4); // 0 down, 1 left, 2 right, 3 up
    const frame = index % 4;
    const bob = frame === 1 || frame === 3 ? 1 : 0;

    // legs
    ctx.fillStyle = "#3a2f4a";
    const legOffset = frame === 0 || frame === 2 ? 0 : 1;
    ctx.fillRect(x + 4, y + 18 - bob, 3, 5);
    ctx.fillRect(x + 9, y + 18 - bob + legOffset, 3, 5);
    // torso
    ctx.fillStyle = "#c98a3c";
    ctx.fillRect(x + 3, y + 10 - bob, 10, 9);
    // arms
    ctx.fillStyle = "#e8b06a";
    ctx.fillRect(x + 1, y + 11 - bob, 2, 5);
    ctx.fillRect(x + 13, y + 11 - bob, 2, 5);
    // head
    ctx.fillStyle = "#f0c9a0";
    ctx.fillRect(x + 4, y + 3 - bob, 8, 8);
    // hair / hat
    ctx.fillStyle = "#4a3b47";
    ctx.fillRect(x + 3, y + 1 - bob, 10, 4);
    if (dir === 3) {
      // facing up: hair covers back of head
      ctx.fillRect(x + 4, y + 3 - bob, 8, 5);
    } else {
      // eyes
      ctx.fillStyle = "#2b1d2a";
      if (dir === 0) {
        ctx.fillRect(x + 6, y + 6 - bob, 1, 2);
        ctx.fillRect(x + 10, y + 6 - bob, 1, 2);
      } else if (dir === 1) {
        ctx.fillRect(x + 5, y + 6 - bob, 1, 2);
      } else {
        ctx.fillRect(x + 11, y + 6 - bob, 1, 2);
      }
    }
  }

  private drawFallbackBuilding(ctx: CanvasRenderingContext2D, index: number, x: number, y: number): void {
    const roof = BUILDING_ROOFS[index % BUILDING_ROOFS.length];
    // walls
    ctx.fillStyle = "#e8d8b8";
    ctx.fillRect(x + 6, y + 18, 36, 30);
    // roof
    ctx.fillStyle = roof;
    ctx.fillRect(x + 4, y + 6, 40, 14);
    ctx.fillRect(x + 10, y + 2, 28, 6);
    // roof trim
    ctx.fillStyle = "rgba(0,0,0,0.22)";
    ctx.fillRect(x + 4, y + 19, 40, 2);
    // door (bottom centre)
    ctx.fillStyle = "#5a3b2a";
    ctx.fillRect(x + 20, y + 34, 8, 14);
    ctx.fillStyle = "#e0b24a";
    ctx.fillRect(x + 26, y + 41, 1, 2);
    // windows
    ctx.fillStyle = "#6b8fa3";
    ctx.fillRect(x + 10, y + 26, 8, 8);
    ctx.fillRect(x + 30, y + 26, 8, 8);
    ctx.fillStyle = "#9fd4e8";
    ctx.fillRect(x + 11, y + 27, 6, 3);
    ctx.fillRect(x + 31, y + 27, 6, 3);
  }

  private drawFallbackObject(ctx: CanvasRenderingContext2D, index: number, x: number, y: number): void {
    const color = OBJECT_COLORS[index] ?? "#ff00ff";
    ctx.fillStyle = "rgba(0,0,0,0.3)";
    ctx.fillRect(x + 2, y + 13, 12, 2);
    ctx.fillStyle = color;
    ctx.fillRect(x + 2, y + 3, 12, 10);
    ctx.fillStyle = "rgba(255,255,255,0.22)";
    ctx.fillRect(x + 3, y + 4, 4, 2);
    ctx.fillStyle = "rgba(0,0,0,0.35)";
    ctx.fillRect(x + 2, y + 3, 12, 1);
    ctx.fillRect(x + 2, y + 12, 12, 1);
    ctx.fillRect(x + 2, y + 3, 1, 10);
    ctx.fillRect(x + 13, y + 3, 1, 10);

    if (index === 5) {
      // portal: glowing diamond
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(x + 7, y + 5, 2, 6);
      ctx.fillRect(x + 5, y + 7, 6, 2);
    } else if (index === 6) {
      // tree: trunk + canopy
      ctx.fillStyle = "#6a4a2f";
      ctx.fillRect(x + 7, y + 10, 2, 5);
      ctx.fillStyle = "#3f7a4a";
      ctx.fillRect(x + 3, y + 2, 10, 9);
    } else if (index === 0) {
      // bookshelf shelves
      ctx.fillStyle = "rgba(0,0,0,0.3)";
      ctx.fillRect(x + 3, y + 6, 10, 1);
      ctx.fillRect(x + 3, y + 9, 10, 1);
    }
  }

  private createWaterAnimation(): void {
    if (!this.textures.exists(ASSET_KEYS.water)) return;
    if (this.anims.exists("water-shimmer")) return;
    const frames: Phaser.Types.Animations.AnimationFrame[] = [];
    for (let i = 0; i < 4; i++) {
      frames.push({ key: ASSET_KEYS.water, frame: i });
    }
    this.anims.create({
      key: "water-shimmer",
      frames,
      frameRate: 5,
      repeat: -1,
    });
  }

  private createPlayerAnimations(): void {
    const dirs = ["down", "left", "right", "up"];
    const playerKey = ASSET_KEYS.player;
    if (!this.textures.exists(playerKey)) return;
    const tex = this.textures.get(playerKey);
    const frames = tex.frames as Record<string, Phaser.Textures.Frame>;
    if (frames["15"] === undefined) return;

    for (let dir = 0; dir < dirs.length; dir++) {
      const animKey = `player-walk-${dirs[dir]}`;
      if (this.anims.exists(animKey)) continue;
      const frames: Phaser.Types.Animations.AnimationFrame[] = [];
      for (let f = 0; f < 4; f++) {
        frames.push({ key: playerKey, frame: dir * 4 + f });
      }
      this.anims.create({
        key: animKey,
        frames,
        frameRate: 8,
        repeat: -1,
      });
    }
  }
}
