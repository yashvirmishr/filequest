/**
 * WorldScene — renders any RegionDetail (overworld or region interior).
 *
 * ANCHOR CONVENTION (kept consistent with the backend/contracts):
 *  - building: `positionX`/`positionY` are the ENTRANCE tile, i.e. the
 *    bottom-centre of a 3x3 footprint spanning x-1..x+1, y-2..y. The 48x48
 *    building sprite is drawn with origin (0.5, 1) at
 *    ((positionX + 0.5) * 16, (positionY + 1) * 16).
 *    The entrance/interaction tile is (positionX, positionY) itself.
 *    The 3x2 tiles above the entrance row (y-2, y-1) are solid; the bottom row
 *    stays walkable.
 *  - every other object: `positionX`/`positionY` is the single 16x16 tile it occupies.
 *
 * One scene handles both overworld and interiors; `loadDetail`/`setZone` rebuild
 * the tilemap/objects in place without restarting the Phaser scene.
 */
import Phaser from "phaser";
import {
  ASSET_KEYS,
  BUILDING_FRAMES,
  OBJECT_FRAMES,
  TILE_SIZE,
  type GameEvent,
  type ZoneRef,
} from "../../contracts/game";
import type { KnowledgeDisplay, RegionDetail, WorldObject } from "../../contracts/types";
import type { GameBridge } from "../createGame";
import { equippedOutfit } from "../../lib/shop";
import { loadRecents } from "../../lib/storage";
import { characterKindForObject } from "../../lib/villageCharacters";
import { isTutorObject } from "../../lib/regionTutors";
import {
  INTERACT_RANGE_TILES,
  NON_WALKABLE_TILE_IDS,
  collectBlockedTiles,
  findObjectAtTile,
  findPathToInteractionTile,
  findSpawnTile,
  findTilePath,
  getBlockedTiles,
  getInteractionTile,
  isWalkableTileId,
  type TilePoint,
} from "../tiles";

const PLAYER_SPEED = 150;
/** Zoomed out a little so the bigger world feels open to explore. */
const CAMERA_ZOOM = 2.0;
const FACING_BONUS = 0.35;
const PLAYER_BODY_WIDTH = 12;
const PLAYER_BODY_HEIGHT = 10;
const PLAYER_FRAME_WIDTH = 16;
const PLAYER_FRAME_HEIGHT = 24;
/** Distance from the sprite's bottom origin to the physics body's centre. */
const PLAYER_BODY_CENTER_FROM_BOTTOM =
  PLAYER_FRAME_HEIGHT - (PLAYER_FRAME_HEIGHT - PLAYER_BODY_HEIGHT + PLAYER_BODY_HEIGHT / 2);

/** Sensible existing frame to use if the object sheet lacks the new 14..17 frames. */
const OBJECT_FALLBACK_FRAMES: Partial<Record<WorldObject["objectType"], number>> = {
  npc: 12,
  study_desk: 13,
  shrine: 3,
  cabinet_virtual: 1,
};

const DIR_ANIM = {
  down: "player-walk-down",
  left: "player-walk-left",
  right: "player-walk-right",
  up: "player-walk-up",
} as const;

type DirectionName = keyof typeof DIR_ANIM;

/** The four ambient weather kinds an overworld region can have. */
type AmbientKind = "autumn" | "snowfield" | "lakeside" | "meadow";

/**
 * A walking villager. Every villager strolls around its home area and drifts
 * toward the player when close. The Janitor and Clerk also walk to a work
 * spot (and back home) when handed a task.
 */
interface NpcActor {
  key: string;
  kind: "janitor" | "clerk" | "villager";
  obj: WorldObject;
  sprite: Phaser.GameObjects.Sprite;
  label: Phaser.GameObjects.Text | null;
  home: TilePoint;
  work: TilePoint | null;
  working: boolean;
  dust: Phaser.GameObjects.Particles.ParticleEmitter | null;
  path: TilePoint[];
  nextThinkAt: number;
  labelOffset: number;
  speed: number;
}

const DIR_ROW: Record<DirectionName, number> = {
  down: 0,
  left: 1,
  right: 2,
  up: 3,
};

interface MoveKeys {
  w: Phaser.Input.Keyboard.Key;
  a: Phaser.Input.Keyboard.Key;
  s: Phaser.Input.Keyboard.Key;
  d: Phaser.Input.Keyboard.Key;
  up: Phaser.Input.Keyboard.Key;
  down: Phaser.Input.Keyboard.Key;
  left: Phaser.Input.Keyboard.Key;
  right: Phaser.Input.Keyboard.Key;
}

export class WorldScene extends Phaser.Scene {
  private bridge!: GameBridge;

  private detail: RegionDetail | null = null;
  private zone: ZoneRef | null = null;

  private player!: Phaser.Physics.Arcade.Sprite;
  private keys: MoveKeys | null = null;
  private facing: Phaser.Math.Vector2 = new Phaser.Math.Vector2(0, 1);
  private lastDirection: DirectionName = "down";
  private inputEnabled = true;

  private tilemap: Phaser.Tilemaps.Tilemap | null = null;
  private tileLayer: Phaser.Tilemaps.TilemapLayer | null = null;
  private tileCollider: Phaser.Physics.Arcade.Collider | null = null;

  private objectSprites: Phaser.GameObjects.Sprite[] = [];
  private solids: Phaser.Physics.Arcade.StaticGroup | null = null;
  private solidCollider: Phaser.Physics.Arcade.Collider | null = null;

  private marker!: Phaser.GameObjects.Text;
  private currentTarget: WorldObject | null = null;
  private highlightRing!: Phaser.GameObjects.Ellipse;
  private highlightLabel!: Phaser.GameObjects.Text;
  private highlightTarget: WorldObject | null = null;
  private ambientTweens: Phaser.Tweens.Tween[] = [];
  private ambientOverlay: Phaser.GameObjects.Rectangle | null = null;
  private npcActors: NpcActor[] = [];
  /** Original home tile per villager, kept so a map refresh does not move it. */
  private npcHomeTiles = new Map<string, TilePoint>();
  private npcBlocked: Set<string> | null = null;
  private lastEmittedTile: { x: number; y: number } | null = null;
  private frameCache: Map<string, Set<string>> = new Map();
  private keyBindings: Array<{ event: string; handler: (event: KeyboardEvent) => void }> = [];
  private transitioning = false;
  private pendingTransition: { detail: RegionDetail; zone?: ZoneRef } | null = null;

  // Pointer / click-to-move state.
  private clickPath: TilePoint[] = [];
  private clickedObject: WorldObject | null = null;
  private clickMarker!: Phaser.GameObjects.Ellipse;
  private clickTween: Phaser.Tweens.Tween | null = null;

  // Animated water overlay + building name labels.
  private waterSprites: Phaser.GameObjects.Sprite[] = [];
  private buildingLabels: Phaser.GameObjects.Text[] = [];
  // Warm drifting motes over the overworld (fireflies at dusk).
  private motes: Phaser.GameObjects.Rectangle[] = [];
  /** True when the OS asks for reduced motion (docs/research/D04, D11). */
  private reduceMotion = false;
  /** World Gen 2.0 biome weather emitters (one per region kind). */
  private ambientEmitters: Partial<
    Record<"autumn" | "snowfield" | "lakeside" | "meadow", Phaser.GameObjects.Particles.ParticleEmitter>
  > = {};

  // In-world topic display (§2.6): slot board on the building's knowledge_display.
  private knowledgeDisplay: KnowledgeDisplay | null = null;
  private knowledgeBoard: Phaser.GameObjects.Container | null = null;

  private npcActivity: { janitor: boolean; clerk: boolean } = {
    janitor: false,
    clerk: false,
  };

  constructor() {
    super("World");
  }

  /** Tint the player to match the currently equipped shop outfit, if any. */
  private applyOutfit(): void {
    if (!this.player) return;
    this.player.clearTint();
    const outfit = equippedOutfit();
    if (!outfit) return;
    this.player.setTint(Number.parseInt(outfit.swatch.slice(1), 16) || 0xffffff);
  }

  create(): void {
    const bridge = this.registry.get("bridge") as GameBridge | undefined;
    if (!bridge) {
      console.error("[FileQuest] WorldScene started without a bridge.");
      return;
    }
    this.bridge = bridge;
    this.inputEnabled = bridge.getInputEnabled();
    this.reduceMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // Dev-only handle so automated tests can read the live player position.
    if (import.meta.env.DEV) {
      (window as unknown as { __fqScene?: WorldScene }).__fqScene = this;
    }

    // --- Player sprite (physics body is set to a feet box below) ---
    this.player = this.physics.add.sprite(0, 0, ASSET_KEYS.player, 0);
    this.player.setOrigin(0.5, 1);
    this.player.setDepth(0);
    this.applyOutfit();
    const onOutfit = () => this.applyOutfit();
    window.addEventListener("filequest:outfit", onOutfit);
    const body = this.player.body as Phaser.Physics.Arcade.Body;
    body.setSize(PLAYER_BODY_WIDTH, PLAYER_BODY_HEIGHT);
    body.setOffset(
      (PLAYER_FRAME_WIDTH - PLAYER_BODY_WIDTH) / 2,
      PLAYER_FRAME_HEIGHT - PLAYER_BODY_HEIGHT,
    );
    body.setCollideWorldBounds(true);

    // --- Static solids group + collider (rebuilt contents per map) ---
    this.solids = this.physics.add.staticGroup();
    this.solidCollider = this.physics.add.collider(this.player, this.solids);

    // --- Interaction prompt marker ---
    // Text is rasterised at 3x resolution because the camera is zoomed 2.5x:
    // without it a 7-8px glyph texture gets upscaled and the outline smears.
    const TEXT_RES = Math.max(2, Math.ceil((window.devicePixelRatio || 1) * CAMERA_ZOOM));
    this.marker = this.add
      .text(0, 0, "[E]", {
        fontFamily: "VT323, monospace",
        fontSize: "11px",
        color: "#fff6df",
        backgroundColor: "#2b1d2a",
        padding: { x: 2, y: 1 },
      })
      .setOrigin(0.5, 1)
      .setDepth(1_000_000)
      .setResolution(TEXT_RES)
      .setVisible(false);


    // --- highlightEntry marker (ring + label) ---
    this.highlightRing = this.add
      .ellipse(0, 0, 20, 12, 0x000000, 0)
      .setStrokeStyle(1, 0xffe066, 1)
      .setDepth(999_998)
      .setVisible(false);

    this.highlightLabel = this.add
      .text(0, 0, "", {
        fontFamily: "VT323, monospace",
        fontSize: "11px",
        color: "#fff6df",
        backgroundColor: "#2b1d2a",
        padding: { x: 2, y: 1 },
        align: "center",
      })
      .setOrigin(0.5, 1)
      .setDepth(1_000_002)
      .setResolution(TEXT_RES)
      .setVisible(false);

    // --- Click-to-move destination marker ---
    this.clickMarker = this.add
      .ellipse(0, 0, 14, 8, 0xffe066, 0.3)
      .setStrokeStyle(1, 0xffe066, 0.95)
      .setDepth(999_997)
      .setVisible(false);

    // --- Camera ---
    this.cameras.main.setZoom(CAMERA_ZOOM);
    this.cameras.main.setRoundPixels(true);
    this.cameras.main.setBackgroundColor("#1b1420");
    this.cameras.main.startFollow(this.player, true, 0.12, 0.12);

    this.scale.on(Phaser.Scale.Events.RESIZE, this.updateCameraZoom, this);

    this.setupInput();
    this.input.on(Phaser.Input.Events.POINTER_DOWN, this.handlePointerDown, this);

    // --- Initial map (pick up whatever detail React has right now) ---
    const initialDetail = this.bridge.getDetail();
    if (initialDetail) {
      this.applyDetail(initialDetail, true);
    } else {
      this.player.setVisible(false);
    }

    // Tell the React wrapper the scene is live; this flushes any queued commands.
    this.bridge.registerScene(this);

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.scale.off(Phaser.Scale.Events.RESIZE, this.updateCameraZoom, this);
      this.input.off(Phaser.Input.Events.POINTER_DOWN, this.handlePointerDown, this);
      window.removeEventListener("filequest:outfit", onOutfit);
      this.clickTween?.stop();
      this.clickTween = null;
      this.removeKeyboardBindings();
      this.bridge?.registerScene(null);
    });

    this.bridge.emit({ type: "ready" });
  }

  // ---------------------------------------------------------------------------
  // Input
  // ---------------------------------------------------------------------------

  private setupInput(): void {
    const kb = this.input.keyboard;
    if (!kb) return;

    const Codes = Phaser.Input.Keyboard.KeyCodes;
    this.keys = {
      w: kb.addKey(Codes.W),
      a: kb.addKey(Codes.A),
      s: kb.addKey(Codes.S),
      d: kb.addKey(Codes.D),
      up: kb.addKey(Codes.UP),
      down: kb.addKey(Codes.DOWN),
      left: kb.addKey(Codes.LEFT),
      right: kb.addKey(Codes.RIGHT),
    };

    // Stop arrows / space from scrolling. TAB is deliberately NOT captured
    // globally so it still works inside React inputs.
    kb.addCapture([Codes.UP, Codes.DOWN, Codes.LEFT, Codes.RIGHT, Codes.SPACE]);

    this.bindKey(kb, "keydown-E", (event: KeyboardEvent) => {
      if (event?.repeat) return;
      if (!this.inputEnabled || this.isTypingInField()) return;
      event?.preventDefault?.();
      this.handleInteract();
    });

    this.bindKey(kb, "keydown-TAB", (event: KeyboardEvent) => {
      if (!this.inputEnabled || this.isTypingInField()) return;
      event?.preventDefault?.();
      this.emitHotkey("search");
    });

    this.bindKey(kb, "keydown-F", () => {
      if (!this.inputEnabled || this.isTypingInField()) return;
      this.emitHotkey("search");
    });

    this.bindKey(kb, "keydown-M", () => {
      if (!this.inputEnabled || this.isTypingInField()) return;
      this.emitHotkey("map");
    });

    this.bindKey(kb, "keydown-ESC", () => {
      if (!this.inputEnabled || this.isTypingInField()) return;
      this.emitHotkey("pause");
    });
  }

  private bindKey(
    kb: Phaser.Input.Keyboard.KeyboardPlugin,
    event: string,
    handler: (event: KeyboardEvent) => void,
  ): void {
    const wrapped = (e: KeyboardEvent): void => handler(e);
    kb.on(event, wrapped);
    this.keyBindings.push({ event, handler: wrapped });
  }

  private removeKeyboardBindings(): void {
    const kb = this.input.keyboard;
    if (kb) {
      for (const binding of this.keyBindings) {
        kb.off(binding.event, binding.handler);
      }
    }
    this.keyBindings = [];
  }

  private isTypingInField(): boolean {
    const active = document.activeElement;
    if (!active) return false;
    if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) return true;
    if (active instanceof HTMLElement && active.isContentEditable) return true;
    return false;
  }

  private emitHotkey(key: "search" | "map" | "pause"): void {
    this.emit({ type: "hotkey", key });
  }

  private emit(event: GameEvent): void {
    this.bridge?.emit(event);
  }

  // ---------------------------------------------------------------------------
  // Public scene API (used by GameController)
  // ---------------------------------------------------------------------------

  loadDetail(detail: RegionDetail): void {
    if (!this.player || !this.sys.settings.active) return;
    const sameRegion = this.detail !== null && this.detail.region.id === detail.region.id;
    this.applyDetail(detail, !sameRegion);
  }

  setZone(zone: ZoneRef, detail: RegionDetail): void {
    if (!this.player || !this.sys.settings.active) return;
    this.zone = zone;
    this.applyDetail(detail, true, zone);
  }

  setInputEnabled(enabled: boolean): void {
    this.inputEnabled = enabled;
    if (!enabled) {
      this.cancelClickMove();
      this.currentTarget = null;
      if (this.marker) this.marker.setVisible(false);
      if (this.player && this.player.body) {
        this.player.setVelocity(0, 0);
        this.player.anims.stop();
      }
    }
  }

  getPlayerTile(): { x: number; y: number } | null {
    if (!this.detail || !this.player) return null;
    const p = this.getPlayerTilePoint();
    return { x: p.x, y: p.y };
  }

  highlightEntry(entryId: number): boolean {
    if (!this.detail) return false;
    const obj = this.detail.objects.find((o) => o.linkedEntryId === entryId);
    if (!obj) return false;
    this.highlightTarget = obj;
    const center = this.objectCenter(obj);
    const markerPos = this.markerPosition(obj);
    this.highlightRing.setPosition(center.x, center.y).setVisible(true);
    this.highlightLabel
      .setText(obj.name)
      .setPosition(markerPos.x, markerPos.y - 19)
      .setVisible(true);

    const cam = this.cameras.main;
    cam.stopFollow();
    if (this.reduceMotion) {
      cam.centerOn(center.x, center.y);
    } else {
      cam.pan(center.x, center.y, 350, "Sine.easeInOut", true);
    }
    this.time.delayedCall(this.reduceMotion ? 0 : 380, () => {
      if (this.player && this.scene.isActive()) {
        this.cameras.main.startFollow(this.player, true, 0.12, 0.12);
      }
    });
    return true;
  }

  clearHighlight(): void {
    this.highlightTarget = null;
    if (this.highlightRing) this.highlightRing.setVisible(false);
    if (this.highlightLabel) this.highlightLabel.setVisible(false);
    if (this.player && this.scene.isActive()) {
      this.cameras.main.startFollow(this.player, true, 0.12, 0.12);
    }
  }

  /** Which village NPCs are out working — drives the walk + sweeping dust. */
  setNpcActivity(activity: { janitor: boolean; clerk: boolean }): void {
    this.npcActivity = { ...activity };
    if (this.detail && this.player && this.sys.settings.active) {
      this.applyNpcActivity();
    }
  }

  /** Topic slots shown on the current building's knowledge_display (null clears it). */
  setKnowledgeDisplay(display: KnowledgeDisplay | null): void {
    this.knowledgeDisplay = display;
    if (this.detail && this.player && this.sys.settings.active) {
      this.renderKnowledgeDisplay(this.detail);
    }
  }

  // ---------------------------------------------------------------------------
  // Map construction
  // ---------------------------------------------------------------------------

  private updateCameraZoom(): void {
    if (!this.detail) return;
    const mapPixelWidth = Math.max(1, this.detail.map.width * TILE_SIZE);
    const mapPixelHeight = Math.max(1, this.detail.map.height * TILE_SIZE);
    const viewW = this.scale.width || this.cameras.main.width;
    const viewH = this.scale.height || this.cameras.main.height;
    const zoom = Math.max(CAMERA_ZOOM, viewW / mapPixelWidth, viewH / mapPixelHeight);
    this.cameras.main.setZoom(zoom);
  }

  private applyDetail(detail: RegionDetail, teleport: boolean, zoneOverride?: ZoneRef): void {
    if (this.transitioning) {
      this.pendingTransition = { detail, zone: zoneOverride };
      return;
    }

    const previousZone = this.zone;
    const nextZone: ZoneRef = zoneOverride ?? {
      kind: detail.region.isOverworld ? "overworld" : "region",
      regionId: detail.region.id,
    };
    const zoneChanged =
      previousZone === null ||
      previousZone.kind !== nextZone.kind ||
      previousZone.regionId !== nextZone.regionId;

    // Fade out -> rebuild -> fade in on real zone changes.
    if (previousZone !== null && zoneChanged) {
      this.transitioning = true;
      if (this.player?.body) {
        this.player.setVelocity(0, 0);
      }
      const cam = this.cameras.main;
      cam.once(Phaser.Cameras.Scene2D.Events.FADE_OUT_COMPLETE, () => {
        if (!this.player || !this.scene.isActive()) {
          this.transitioning = false;
          return;
        }
        this.rebuildDetail(detail, teleport, nextZone, previousZone, zoneChanged);
        cam.fadeIn(160, 27, 20, 32);
        this.transitioning = false;
        const pending = this.pendingTransition;
        this.pendingTransition = null;
        if (pending) {
          this.applyDetail(pending.detail, true, pending.zone);
        }
      });
      cam.fadeOut(160, 27, 20, 32);
      return;
    }

    this.rebuildDetail(detail, teleport, nextZone, previousZone, zoneChanged);
  }

  private rebuildDetail(
    detail: RegionDetail,
    teleport: boolean,
    nextZone: ZoneRef,
    previousZone: ZoneRef | null,
    zoneChanged: boolean,
  ): void {
    this.detail = detail;
    this.zone = nextZone;
    this.player.setVisible(true);

    this.clearMap();
    this.buildTilemap(detail);
    this.buildObjects(detail);
    this.applyNpcActivity();
    this.renderKnowledgeDisplay(detail);
    this.spawnMotes(detail);
    this.buildAmbientParticles(detail);

    const mapW = detail.map.width * TILE_SIZE;
    const mapH = detail.map.height * TILE_SIZE;
    this.physics.world.setBounds(0, 0, mapW, mapH);
    (this.player.body as Phaser.Physics.Arcade.Body).setCollideWorldBounds(true);
    this.cameras.main.setBounds(0, 0, mapW, mapH);
    this.cameras.main.startFollow(this.player, true, 0.12, 0.12);
    this.updateCameraZoom();

    const blockedTiles = collectBlockedTiles(detail.objects);
    if (teleport || !this.isPlayerPositionValid(blockedTiles)) {
      this.teleportToSpawn(detail, blockedTiles);
    } else {
      // Same region refresh: keep the player where they are, just re-sync depth.
      this.player.setDepth(this.player.y);
    }

    this.currentTarget = null;
    this.marker.setVisible(false);

    if (zoneChanged) {
      this.highlightTarget = null;
      this.highlightRing?.setVisible(false);
      this.highlightLabel?.setVisible(false);
    }
    this.lastEmittedTile = null;
    this.buildAmbientOverlay(detail);

    if (zoneChanged) {
      this.emit({
        type: "zone_changed",
        zone: this.zone,
      });
    }
  }

  private clearMap(): void {
    if (this.tileCollider) {
      this.tileCollider.destroy();
      this.tileCollider = null;
    }
    if (this.tileLayer) {
      this.tileLayer.destroy();
      this.tileLayer = null;
    }
    if (this.tilemap) {
      this.tilemap.destroy();
      this.tilemap = null;
    }
    for (const tween of this.ambientTweens) {
      tween.stop();
    }
    this.ambientTweens = [];
    if (this.ambientOverlay) {
      this.ambientOverlay.destroy();
      this.ambientOverlay = null;
    }
    for (const sprite of this.objectSprites) {
      sprite.destroy();
    }
    this.objectSprites = [];
    this.npcBlocked = null;
    for (const sprite of this.waterSprites) {
      sprite.destroy();
    }
    this.waterSprites = [];
    for (const label of this.buildingLabels) {
      label.destroy();
    }
    this.buildingLabels = [];
    if (this.knowledgeBoard) {
      this.knowledgeBoard.destroy(true);
      this.knowledgeBoard = null;
    }
    for (const mote of this.motes) {
      mote.destroy();
    }
    this.motes = [];
    this.clearAmbientParticles();
    this.cancelClickMove();
    if (this.solids) {
      this.solids.clear(true, true);
    }
  }

  private buildAmbientOverlay(detail: RegionDetail): void {
    const mapW = detail.map.width * TILE_SIZE;
    const mapH = detail.map.height * TILE_SIZE;
    if (mapW <= 0 || mapH <= 0) return;
    const hue = ((detail.region.accentHue % 360) + 360) % 360;
    const rgb = Phaser.Display.Color.HSVToRGB(hue / 360, 0.6, 1);
    this.ambientOverlay = this.add
      .rectangle(mapW / 2, mapH / 2, mapW, mapH, rgb.color, 0.06)
      .setDepth(1000);
  }

  /**
   * World Gen 2.0 ambient weather: falling leaves over Autumn Woods, snow over
   * the Snowfield, fireflies by the Lakeside and drifting pollen over the
   * Meadow. One emitter per kind, all parked at the camera and only the emitter
   * matching the region under the camera centre is left emitting — so nothing
   * is animated outside the view.
   */
  private buildAmbientParticles(detail: RegionDetail): void {
    this.clearAmbientParticles();
    if (this.reduceMotion) return;
    if (!detail.region.isOverworld) return;
    if (!this.textures.exists(ASSET_KEYS.particles)) return;

    // A camera-sized rectangle: the emitter is parked on the camera's world
    // origin each frame, so particles spawn across the visible view only.
    const zone = {
      type: "random" as const,
      source: {
        getRandomPoint: (point: Phaser.Types.Math.Vector2Like) => {
          point.x = Math.random() * 1400;
          point.y = Math.random() * 900;
        },
      },
    };
    const mk = (config: Phaser.Types.GameObjects.Particles.ParticleEmitterConfig) =>
      this.add.particles(0, 0, ASSET_KEYS.particles, { ...config, emitZone: zone }).setDepth(985);

    this.ambientEmitters = {
      autumn: mk({
        frame: ["leaf_autumn_0", "leaf_autumn_1", "leaf_autumn_2", "leaf_autumn_3"],
        lifespan: 4600,
        frequency: 240,
        quantity: 1,
        speedX: { min: -22, max: -2 },
        speedY: { min: 10, max: 28 },
        rotate: { min: 0, max: 360 },
        alpha: { start: 0.95, end: 0 },
        scale: { min: 0.55, max: 1 },
      }),
      snowfield: mk({
        frame: ["snow_0", "snow_1", "snow_2"],
        lifespan: 5600,
        frequency: 110,
        quantity: 1,
        speedX: { min: -8, max: 8 },
        speedY: { min: 14, max: 36 },
        alpha: { start: 0.9, end: 0 },
        scale: { min: 0.45, max: 0.95 },
      }),
      lakeside: mk({
        frame: ["firefly_0", "firefly_1", "firefly_2"],
        lifespan: 3000,
        frequency: 380,
        quantity: 1,
        speedX: { min: -10, max: 10 },
        speedY: { min: -12, max: 4 },
        alpha: { start: 0.85, end: 0 },
        scale: { min: 0.5, max: 0.9 },
      }),
      meadow: mk({
        frame: ["sparkle_0", "sparkle_1"],
        lifespan: 3600,
        frequency: 300,
        quantity: 1,
        speedX: { min: -6, max: 6 },
        speedY: { min: -14, max: -2 },
        alpha: { start: 0.65, end: 0 },
        scale: { min: 0.35, max: 0.7 },
      }),
    };
    for (const emitter of Object.values(this.ambientEmitters)) {
      emitter?.stop();
    }
  }

  private clearAmbientParticles(): void {
    for (const emitter of Object.values(this.ambientEmitters)) {
      emitter?.destroy();
    }
    this.ambientEmitters = {};
  }

  /** Which ambient weather a tile id implies (campus paving and paths have none). */
  private ambientKindForTile(id: number): AmbientKind | null {
    if (id >= 23 && id <= 28) return "meadow";
    if (id >= 29 && id <= 34) return "autumn";
    if (id >= 35 && id <= 40) return "lakeside";
    if (id >= 41 && id <= 47) return "snowfield";
    return null;
  }

  /** Keep the emitter matching the region under the camera centre running. */
  private updateAmbientParticles(): void {
    const kinds = Object.keys(this.ambientEmitters) as AmbientKind[];
    if (kinds.length === 0) return;
    const detail = this.detail;
    if (!detail || !detail.region.isOverworld) return;
    const view = this.cameras.main.worldView;
    const { width, height, tileData } = detail.map;
    const tx = width > 0 ? Math.floor((view.x + view.width / 2) / TILE_SIZE) : -1;
    const ty = height > 0 ? Math.floor((view.y + view.height / 2) / TILE_SIZE) : -1;
    let kind: AmbientKind | null = null;
    if (tx >= 0 && ty >= 0 && tx < width && ty < height) {
      kind = this.ambientKindForTile(tileData[ty * width + tx] ?? 0);
    }
    for (const k of kinds) {
      const emitter = this.ambientEmitters[k];
      if (!emitter) continue;
      if (k === kind) {
        emitter.setPosition(view.x, view.y);
        emitter.start();
      } else if (emitter.emitting) {
        emitter.stop();
      }
    }
  }

  /** Warm motes drifting over the overworld. Purely cosmetic; interiors stay calm. */
  private spawnMotes(detail: RegionDetail): void {
    if (!detail.region.isOverworld) return;
    if (this.reduceMotion) return;
    const mapW = detail.map.width * TILE_SIZE;
    const mapH = detail.map.height * TILE_SIZE;
    if (mapW <= 32 || mapH <= 32) return;
    for (let i = 0; i < 18; i++) {
      const x = 16 + Math.random() * (mapW - 32);
      const y = 16 + Math.random() * (mapH - 32);
      const mote = this.add.rectangle(x, y, 2, 2, 0xffe066, 0.25).setDepth(980);
      this.motes.push(mote);
      this.ambientTweens.push(
        this.tweens.add({
          targets: mote,
          x: x + Phaser.Math.Between(-16, 16),
          y: y - Phaser.Math.Between(8, 22),
          alpha: { from: 0.12, to: 0.7 },
          duration: Phaser.Math.Between(2200, 4200),
          delay: Phaser.Math.Between(0, 2000),
          yoyo: true,
          repeat: -1,
          ease: "Sine.easeInOut",
        }),
      );
    }
  }

  private buildTilemap(detail: RegionDetail): void {
    const { width, height, tileData } = detail.map;
    if (width <= 0 || height <= 0) return;

    const rows: number[][] = [];
    for (let y = 0; y < height; y++) {
      const row: number[] = [];
      for (let x = 0; x < width; x++) {
        const value = tileData[y * width + x];
        row.push(typeof value === "number" && Number.isFinite(value) ? value : 0);
      }
      rows.push(row);
    }

    const map = this.make.tilemap({
      data: rows,
      tileWidth: TILE_SIZE,
      tileHeight: TILE_SIZE,
    });
    const tileset = map.addTilesetImage("terrain", ASSET_KEYS.terrain, TILE_SIZE, TILE_SIZE);
    if (tileset) {
      const layer = map.createLayer(0, tileset, 0, 0);
      if (layer) {
        layer.setDepth(-100);
        layer.setCollision([...NON_WALKABLE_TILE_IDS]);
        // World Gen 2.0: each region has its own ground tile family now, so the
        // old per-tile biome tint is gone — the artwork carries the climate.
        this.tileLayer = layer;
        this.tileCollider = this.physics.add.collider(this.player, layer);
      }
    }
    this.tilemap = map;

    // Animated water on top of the static water tiles (if the sheet loaded).
    if (this.textures.exists(ASSET_KEYS.water)) {
      const frames = this.textures.get(ASSET_KEYS.water).frames as Record<string, unknown>;
      if (frames["3"] !== undefined) {
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            if (tileData[y * width + x] !== 4) continue;
            const sprite = this.add
              .sprite(x * TILE_SIZE + TILE_SIZE / 2, y * TILE_SIZE + TILE_SIZE / 2, ASSET_KEYS.water, (x + y) % 4)
              .setDepth(-99);
            if (this.anims.exists("water-shimmer")) sprite.play("water-shimmer");
            this.waterSprites.push(sprite);
          }
        }
      }
    }
  }

  private buildObjects(detail: RegionDetail): void {
    const solids = this.solids;
    if (!solids) return;
    this.clearNpcActors();
    // "Opened notes glow" (scope §4): recents are the cheap already-read signal.
    const recentIds = new Set(loadRecents().map((entry) => entry.id));

    for (const obj of detail.objects) {
      if (obj.objectType === "building") {
        const derelict = obj.variant === "derelict";
        const frame = this.safeFrame(ASSET_KEYS.buildings, this.buildingFrame(obj, detail.region.theme));
        // positionX/positionY is the entrance tile (bottom-centre of the 3x3).
        const x = (obj.positionX + 0.5) * TILE_SIZE;
        const y = (obj.positionY + 1) * TILE_SIZE;
        // Depth slightly above the doorway bottom so the player standing on the
        // entrance tile renders in front of the building sprite.
        const sprite = this.add
          .sprite(x, y, ASSET_KEYS.buildings, frame)
          .setOrigin(0.5, 1)
          .setDepth((obj.positionY + 1) * TILE_SIZE - 2);
        // A retired folder keeps its house as a cold, boarded-up shell.
        if (derelict) sprite.setTint(0x8f8794);
        this.objectSprites.push(sprite);

        // Name plaque above the roof on the overworld map.
        const labelName = obj.name.length > 24 ? `${obj.name.slice(0, 23)}…` : obj.name;
        const res = Math.max(2, Math.ceil((window.devicePixelRatio || 1) * CAMERA_ZOOM));
        const label = this.add
          .text(x, y - 50, derelict ? `† ${labelName}` : labelName, {
            fontFamily: "VT323, monospace",
            fontSize: "9px",
            color: derelict ? "#b8acb6" : "#fff6df",
            backgroundColor: "#2b1d2ae6",
            padding: { x: 2, y: 1 },
          })
          .setOrigin(0.5, 1)
          .setDepth(999_990)
          .setResolution(res);
        this.buildingLabels.push(label);
      } else {
        const desiredFrame = OBJECT_FRAMES[obj.objectType] ?? 0;
        const fallbackFrame = OBJECT_FALLBACK_FRAMES[obj.objectType] ?? 0;
        const frame = this.safeFrame(ASSET_KEYS.objects, desiredFrame, fallbackFrame);
        const x = (obj.positionX + 0.5) * TILE_SIZE;
        const y = (obj.positionY + 1) * TILE_SIZE;
        // World Gen 2.0: `variant` can name a frame in the props atlas (a tree,
        // a lantern, a fountain…). When it does, that artwork replaces the
        // generic 16x16 objects.png glyph. Depth still keys off the object's
        // feet (`y`), so a tall tree sorts correctly against the player.
        const prop = this.propFrame(obj.variant);
        const sprite = prop
          ? this.add.sprite(x, y, ASSET_KEYS.props, prop).setOrigin(0.5, 1).setDepth(y - 1)
          : this.add.sprite(x, y, ASSET_KEYS.objects, frame).setOrigin(0.5, 1).setDepth(y - 1);
        if (
          obj.objectType === "book" &&
          obj.linkedEntryId != null &&
          recentIds.has(obj.linkedEntryId)
        ) {
          sprite.setTint(0xffe9a8);
        }
        this.objectSprites.push(sprite);

        // Cheap ambient motion for the new interactive object types.
        if (obj.objectType === "npc") {
          const character = characterKindForObject(obj);
          const kind: NpcActor["kind"] = character ?? "villager";
          if (character === "janitor") {
            sprite.setTint(0xa8e6a1);
          } else if (character === "clerk") {
            sprite.setTint(0x9cc7ff);
          }
          let npcLabel: Phaser.GameObjects.Text | null = null;
          if (character) {
            const res = Math.max(2, Math.ceil((window.devicePixelRatio || 1) * CAMERA_ZOOM));
            const label = this.add
              .text(x, y - 18, character === "janitor" ? "Janitor" : "Clerk", {
                fontFamily: "VT323, monospace",
                fontSize: "8px",
                color: character === "janitor" ? "#c9f5c4" : "#c7dcff",
                backgroundColor: "#2b1d2ae6",
                padding: { x: 2, y: 1 },
              })
              .setOrigin(0.5, 1)
              .setDepth(999_990)
              .setResolution(res);
            this.buildingLabels.push(label);
            npcLabel = label;
          } else if (isTutorObject(obj)) {
            // A building's resident tutor wears their name so they are easy to find.
            const res = Math.max(2, Math.ceil((window.devicePixelRatio || 1) * CAMERA_ZOOM));
            const label = this.add
              .text(x, y - 18, obj.name, {
                fontFamily: "VT323, monospace",
                fontSize: "8px",
                color: "#ffe066",
                backgroundColor: "#2b1d2ae6",
                padding: { x: 2, y: 1 },
              })
              .setOrigin(0.5, 1)
              .setDepth(999_990)
              .setResolution(res);
            this.buildingLabels.push(label);
            npcLabel = label;
          }
          // Subtle idle breathing on scaleY so it never fights walking motion.
          if (!this.reduceMotion) {
            this.ambientTweens.push(
              this.tweens.add({
                targets: sprite,
                scaleY: { from: 1, to: 0.95 },
                duration: 720,
                yoyo: true,
                repeat: -1,
                ease: "Sine.easeInOut",
              }),
            );
          }

          const key = character ?? `npc-${obj.id}`;
          const homeKey = `${detail.region.id}:${key}`;
          const stored = this.npcHomeTiles.get(homeKey);
          const home = stored ?? { x: obj.positionX, y: obj.positionY };
          this.npcHomeTiles.set(homeKey, home);
          // Tutors hold their post (they are the room's teacher, not a strolling
          // villager) so "walk up and press E" is always reliable.
          if (!isTutorObject(obj)) {
            this.npcActors.push({
              key,
              kind,
              obj,
              sprite,
              label: npcLabel,
              home,
              work: character ? this.pickWorkTile(home, character === "janitor" ? 1 : -1) : null,
              working: false,
              dust: null,
              path: [],
              nextThinkAt: this.time.now + Phaser.Math.Between(800, 2600),
              labelOffset: 18,
              speed: 36,
            });
          }
        } else if (obj.objectType === "cabinet_virtual") {
          if (!this.reduceMotion) {
            this.ambientTweens.push(
              this.tweens.add({
                targets: sprite,
                alpha: 0.75,
                duration: 900,
                yoyo: true,
                repeat: -1,
                ease: "Sine.easeInOut",
              }),
            );
          }
        } else if (obj.objectType === "lantern") {
          // Gentle lamp flicker.
          if (!this.reduceMotion) {
            this.ambientTweens.push(
              this.tweens.add({
                targets: sprite,
                alpha: 0.82,
                duration: 320 + Math.floor(Math.random() * 260),
                yoyo: true,
                repeat: -1,
                ease: "Sine.easeInOut",
              }),
            );
          }
        }
      }

      // Static collision boxes for solid footprints. Villagers move around,
      // so they never add a permanent collider.
      if (obj.objectType !== "npc") {
        for (const tile of getBlockedTiles(obj)) {
          this.addSolid(solids, tile);
        }
      }
    }
  }

  /**
   * Draw the topic board that hangs above the building's knowledge_display
   * object. Filled slots show the topic name on a warm lit tile; empty slots
   * stay a dim frame. Lit topics come first so found pieces stay visible past
   * the six-slot cap.
   */
  // ---------------------------------------------------------------------------
  // Village NPC motion (task in progress)
  // ---------------------------------------------------------------------------

  private clearNpcActors(): void {
    for (const actor of this.npcActors) {
      actor.dust?.destroy();
      actor.dust = null;
    }
    this.npcActors = [];
    this.npcBlocked = null;
  }

  /** Start walking (and the dust puff) when a task begins; walk home when done. */
  private applyNpcActivity(): void {
    if (!this.detail) return;
    for (const actor of this.npcActors) {
      if (!actor.work) continue;
      const working =
        actor.kind === "janitor" ? this.npcActivity.janitor : this.npcActivity.clerk;
      if (working === actor.working) continue;
      actor.working = working;
      if (working) {
        actor.dust = this.reduceMotion ? null : this.createDustEmitter(actor.sprite);
        actor.label?.setText(actor.kind === "janitor" ? "Janitor ⚒" : "Clerk ⚒");
      } else {
        actor.dust?.destroy();
        actor.dust = null;
        actor.label?.setText(actor.kind === "janitor" ? "Janitor" : "Clerk");
      }
      const target = working ? actor.work : actor.home;
      actor.path = this.findNpcPath(actor, target);
      actor.nextThinkAt = 0;
    }
  }

  private createDustEmitter(
    sprite: Phaser.GameObjects.Sprite,
  ): Phaser.GameObjects.Particles.ParticleEmitter {
    if (!this.textures.exists("fq-dust")) {
      const gfx = this.make.graphics({ x: 0, y: 0 }, false);
      gfx.fillStyle(0xf4e4c1, 1);
      gfx.fillRect(0, 0, 3, 3);
      gfx.generateTexture("fq-dust", 3, 3);
      gfx.destroy();
    }
    const emitter = this.add.particles(0, 0, "fq-dust", {
      speed: { min: 4, max: 18 },
      angle: { min: 200, max: 340 },
      lifespan: 520,
      gravityY: 40,
      alpha: { start: 0.9, end: 0 },
      scale: { start: 1, end: 0.4 },
      frequency: 140,
      quantity: 1,
    });
    emitter.startFollow(sprite, 0, 12);
    emitter.setDepth(999_000);
    return emitter;
  }

  /** Walkable tile for a villager: in bounds, walkable and not a solid object. */
  private isNpcTileFree(x: number, y: number): boolean {
    if (!this.detail) return false;
    const { width, height, tileData } = this.detail.map;
    if (x < 0 || y < 0 || x >= width || y >= height) return false;
    const t = tileData[y * width + x];
    return (
      typeof t === "number" &&
      isWalkableTileId(t) &&
      !this.getNpcBlocked().has(`${x},${y}`)
    );
  }

  /** Nearest free tile to a preferred work spot (Janitor east, Clerk west). */
  private pickWorkTile(home: TilePoint, dir: number): TilePoint | null {
    const origin = { x: home.x + dir * 5, y: home.y - 4 };
    for (let r = 0; r <= 5; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = origin.x + dx;
          const y = origin.y + dy;
          if (x === home.x && y === home.y) continue;
          if (this.isNpcTileFree(x, y)) return { x, y };
        }
      }
    }
    return null;
  }

  private findNpcPath(actor: NpcActor, target: TilePoint | null): TilePoint[] {
    if (!this.detail || !target) return [];
    const current = { x: actor.obj.positionX, y: actor.obj.positionY };
    return (
      findTilePath(this.detail, current, target, this.getNpcBlocked()) ?? []
    );
  }

  private renderKnowledgeDisplay(detail: RegionDetail): void {
    if (this.knowledgeBoard) {
      this.knowledgeBoard.destroy(true);
      this.knowledgeBoard = null;
    }
    const display = this.knowledgeDisplay;
    if (!display || display.regionId !== detail.region.id) return;
    const obj = detail.objects.find((o) => o.objectType === "knowledge_display");
    if (!obj) return;

    const slots = display.slots;
    const litCount = slots.filter((s) => s.lit).length;
    const W = 216;
    const PAD = 4;
    const HEADER_H = 10;
    const GAP = 2;
    const COLS = 3;
    const ROWS = 2;
    const MAX_SLOTS = COLS * ROWS;
    const slotW = Math.floor((W - PAD * 2 - GAP * (COLS - 1)) / COLS);
    const slotH = 13;
    const H = PAD + HEADER_H + ROWS * slotH + (ROWS - 1) * GAP + PAD;
    const mapW = detail.map.width * TILE_SIZE;
    const centerX = (obj.positionX + 0.5) * TILE_SIZE;
    const left = Math.max(2, Math.min(centerX - W / 2, mapW - W - 2));
    const top = Math.max(2, obj.positionY * TILE_SIZE - H + 10);
    const board = this.add.container(left, top).setDepth(999_500);
    this.knowledgeBoard = board;

    const textRes = Math.max(2, Math.ceil((window.devicePixelRatio || 1) * CAMERA_ZOOM));
    const addRect = (
      x: number,
      y: number,
      w: number,
      h: number,
      fill: number,
      alpha: number,
      stroke?: number,
    ): void => {
      const rect = this.add.rectangle(x, y, w, h, fill, alpha).setOrigin(0, 0);
      if (stroke !== undefined) rect.setStrokeStyle(1, stroke);
      board.add(rect);
    };
    const addText = (
      x: number,
      y: number,
      value: string,
      size: number,
      color: string,
      originX = 0,
    ): Phaser.GameObjects.Text => {
      const text = this.add
        .text(x, y, value, {
          fontFamily: "VT323, monospace",
          fontSize: `${size}px`,
          color,
        })
        .setOrigin(originX, 0)
        .setResolution(textRes);
      board.add(text);
      return text;
    };

    // Board frame: dark board with an amber pixel border.
    addRect(0, 0, W, H, 0x241a26, 0.97);
    addRect(0, 0, W, 2, 0xe08a3c, 1);
    addRect(0, H - 2, W, 2, 0xe08a3c, 1);
    addRect(0, 0, 2, H, 0xe08a3c, 1);
    addRect(W - 2, 0, 2, H, 0xe08a3c, 1);

    // Header.
    addText(PAD + 2, PAD - 1, "TOPIC DISPLAY", 7, "#f4e4c1");
    addText(W - PAD - 1, PAD - 1, `${litCount}/${slots.length} lit`, 7, "#ffe066", 1);

    if (slots.length === 0) {
      addText(W / 2, PAD + HEADER_H + 9, "No topics in this building yet", 7, "#9a879c", 0.5);
      return;
    }

    const ordered = [...slots.filter((s) => s.lit), ...slots.filter((s) => !s.lit)];
    const overflow = Math.max(0, ordered.length - MAX_SLOTS);
    const shown = overflow > 0 ? ordered.slice(0, MAX_SLOTS - 1) : ordered;
    const gridTop = PAD + HEADER_H;

    shown.forEach((slot, index) => {
      const col = index % COLS;
      const row = Math.floor(index / COLS);
      const sx = PAD + col * (slotW + GAP);
      const sy = gridTop + row * (slotH + GAP);
      if (slot.lit) {
        addRect(sx, sy, slotW, slotH, 0xffd873, 1, 0xfff3c4);
        addRect(sx, sy, slotW, 2, 0xfff8dd, 1);
        const label = addText(sx + 4, sy + 2, "", 7, "#2b1d2a");
        label.setText(this.fitBoardText(label, slot.title, slotW - 8));
      } else {
        addRect(sx, sy, slotW, slotH, 0x1b1420, 0.9, 0x5a4a60);
      }
    });

    if (overflow > 0) {
      const index = MAX_SLOTS - 1;
      const col = index % COLS;
      const row = Math.floor(index / COLS);
      const sx = PAD + col * (slotW + GAP);
      const sy = gridTop + row * (slotH + GAP);
      addRect(sx, sy, slotW, slotH, 0x1b1420, 0.9, 0x5a4a60);
      addText(sx + 4, sy + 2, `+${overflow + 1} more`, 7, "#9a879c");
    }
  }

  /** Shorten a topic name until it fits in a board slot. */
  private fitBoardText(text: Phaser.GameObjects.Text, value: string, maxWidth: number): string {
    if (text.setText(value).width <= maxWidth) return value;
    let cut = value;
    while (cut.length > 1) {
      cut = cut.slice(0, -1);
      if (text.setText(`${cut}…`).width <= maxWidth) return `${cut}…`;
    }
    return "…";
  }

  private addSolid(group: Phaser.Physics.Arcade.StaticGroup, tile: TilePoint): void {
    const rect = this.add
      .rectangle(
        tile.x * TILE_SIZE + TILE_SIZE / 2,
        tile.y * TILE_SIZE + TILE_SIZE / 2,
        TILE_SIZE,
        TILE_SIZE,
        0x000000,
        0,
      )
      .setVisible(false);
    group.add(rect);
  }

  private buildingFrame(obj: WorldObject, theme: string): number {
    if (obj.variant && BUILDING_FRAMES[obj.variant] !== undefined) {
      return BUILDING_FRAMES[obj.variant];
    }
    if (BUILDING_FRAMES[theme] !== undefined) {
      return BUILDING_FRAMES[theme];
    }
    return BUILDING_FRAMES.generic ?? 0;
  }

  private safeFrame(key: string, frame: number, fallback = 0): number {
    let available = this.frameCache.get(key);
    if (!available) {
      available = new Set<string>();
      const texture = this.textures.get(key);
      if (texture) {
        const frames = texture.frames as Record<string, Phaser.Textures.Frame>;
        for (const name of Object.keys(frames)) available.add(name);
      }
      this.frameCache.set(key, available);
    }
    if (available.has(String(frame))) return frame;
    if (available.has(String(fallback))) return fallback;
    return 0;
  }

  /**
   * Resolve an object `variant` to a frame name in the props atlas, or null
   * when the variant is not a prop (legacy `biome:…` / theme variants fall back
   * to the 16x16 objects.png sheet).
   */
  private propFrame(name: string | null | undefined): string | null {
    if (!name) return null;
    if (!this.textures.exists(ASSET_KEYS.props)) return null;
    let available = this.frameCache.get(ASSET_KEYS.props);
    if (!available) {
      available = new Set<string>();
      const texture = this.textures.get(ASSET_KEYS.props);
      const frames = (texture?.frames ?? {}) as Record<string, Phaser.Textures.Frame>;
      for (const key of Object.keys(frames)) available.add(key);
      this.frameCache.set(ASSET_KEYS.props, available);
    }
    return available.has(name) ? name : null;
  }

  // ---------------------------------------------------------------------------
  // Spawn / teleport
  // ---------------------------------------------------------------------------

  private teleportToSpawn(detail: RegionDetail, blockedTiles?: ReadonlySet<string>): void {
    const spawn = findSpawnTile(detail, blockedTiles);
    const x = spawn.x * TILE_SIZE + TILE_SIZE / 2;
    const y = (spawn.y + 1) * TILE_SIZE - 1;
    this.player.setPosition(x, y);
    const body = this.player.body as Phaser.Physics.Arcade.Body;
    body.reset(x, y);
    this.player.setDepth(y);
    this.facing.set(0, 1);
    this.lastDirection = "down";
    this.applyIdleFrame("down");
  }

  private isPlayerPositionValid(blockedTiles: ReadonlySet<string>): boolean {
    if (!this.detail) return false;
    const { width, height, tileData } = this.detail.map;
    const tile = this.getPlayerTilePoint();
    if (tile.x < 0 || tile.y < 0 || tile.x >= width || tile.y >= height) return false;
    const id = tileData[tile.y * width + tile.x] ?? 0;
    if (!isWalkableTileId(id)) return false;
    return !blockedTiles.has(`${tile.x},${tile.y}`);
  }

  private getPlayerTilePoint(): TilePoint {
    const body = this.player.body as Phaser.Physics.Arcade.Body;
    return {
      x: Math.floor(body.center.x / TILE_SIZE),
      y: Math.floor(body.center.y / TILE_SIZE),
    };
  }

  // ---------------------------------------------------------------------------
  // Update loop
  // ---------------------------------------------------------------------------

  update(time: number, delta: number): void {
    if (!this.detail || !this.player) return;

    const keys = this.keys;
    let vx = 0;
    let vy = 0;
    let keyboardMoving = false;

    if (this.inputEnabled && keys) {
      const left = keys.a.isDown || keys.left.isDown;
      const right = keys.d.isDown || keys.right.isDown;
      const up = keys.w.isDown || keys.up.isDown;
      const down = keys.s.isDown || keys.down.isDown;

      if (left) vx -= 1;
      if (right) vx += 1;
      if (up) vy -= 1;
      if (down) vy += 1;

      if (vx !== 0 || vy !== 0) {
        keyboardMoving = true;
        const len = Math.hypot(vx, vy);
        vx = (vx / len) * PLAYER_SPEED;
        vy = (vy / len) * PLAYER_SPEED;
      }
    }

    if (keyboardMoving) {
      // Manual input cancels any click-to-move route.
      this.cancelClickMove();
    } else if (this.inputEnabled && this.clickPath.length > 0) {
      const step = this.clickPath[0];
      const targetX = step.x * TILE_SIZE + TILE_SIZE / 2;
      const targetY = step.y * TILE_SIZE + TILE_SIZE / 2;
      const currentBodyY = this.player.y - PLAYER_BODY_CENTER_FROM_BOTTOM;
      const dx = targetX - this.player.x;
      const dy = targetY - currentBodyY;
      const dist = Math.hypot(dx, dy);
      const maxStep = Math.max(2, (PLAYER_SPEED * Math.max(delta, 1)) / 1000);
      if (dist <= maxStep) {
        this.clickPath.shift();
        if (this.clickPath.length === 0) {
          const targetObj = this.clickedObject;
          this.clickedObject = null;
          this.hideClickMarker();
          if (targetObj) this.triggerObject(targetObj);
        }
      } else {
        vx = (dx / dist) * PLAYER_SPEED;
        vy = (dy / dist) * PLAYER_SPEED;
      }
    }

    this.player.setVelocity(vx, vy);

    // Depth sort by feet Y so the player walks behind/in front of objects.
    this.player.setDepth(this.player.y);

    // Emit player_moved only when the player's tile actually changes.
    const playerTile = this.getPlayerTilePoint();
    if (
      !this.lastEmittedTile ||
      this.lastEmittedTile.x !== playerTile.x ||
      this.lastEmittedTile.y !== playerTile.y
    ) {
      this.lastEmittedTile = { x: playerTile.x, y: playerTile.y };
      this.emit({ type: "player_moved", tileX: playerTile.x, tileY: playerTile.y });
    }

    // Animation + facing.
    if (vx !== 0 || vy !== 0) {
      const moving = this.directionFromVelocity(vx, vy);
      this.lastDirection = moving;
      this.facing.set(
        moving === "left" ? -1 : moving === "right" ? 1 : 0,
        moving === "up" ? -1 : moving === "down" ? 1 : 0,
      );
      this.playWalk(moving);
    } else {
      this.player.anims.stop();
      this.applyIdleFrame(this.lastDirection);
    }

    // Villagers stroll about and drift toward the player when close.
    this.updateNpcs(time, delta);

    // Regional weather (leaves / snow / fireflies / pollen) follows the camera.
    this.updateAmbientParticles();

    // Interaction target + pulsing marker.
    if (this.inputEnabled) {
      this.currentTarget = this.findInteractable();
    } else {
      this.currentTarget = null;
    }

    if (this.currentTarget && this.marker) {
      const pos = this.markerPosition(this.currentTarget);
      this.marker.setPosition(pos.x, pos.y);
      this.marker.setVisible(true);
      const pulse = 0.7 + 0.3 * Math.sin(time / 180);
      this.marker.setAlpha(pulse);
    } else {
      if (this.marker) this.marker.setVisible(false);
    }

    // Highlight ring: explicit highlightEntry() wins; otherwise gently pulse
    // around the currently focused interactable (no floating name label).
    if (this.highlightTarget) {
      const center = this.objectCenter(this.highlightTarget);
      const pulse = Math.sin(time / 160);
      this.highlightRing.setPosition(center.x, center.y);
      this.highlightRing.setScale(1 + 0.12 * pulse);
      this.highlightRing.setAlpha(0.6 + 0.35 * pulse);
      this.highlightRing.setVisible(true);
      const mp = this.markerPosition(this.highlightTarget);
      this.highlightLabel.setPosition(mp.x, mp.y - 19).setVisible(true);
    } else if (this.currentTarget && this.inputEnabled) {
      const center = this.objectCenter(this.currentTarget);
      const pulse = 0.5 + 0.5 * Math.sin(time / 260);
      this.highlightRing.setPosition(center.x, center.y);
      this.highlightRing.setScale(0.9 + 0.1 * pulse);
      this.highlightRing.setAlpha(0.22 + 0.28 * pulse);
      this.highlightRing.setVisible(true);
      this.highlightLabel.setVisible(false);
    } else {
      this.highlightRing.setVisible(false);
      this.highlightLabel.setVisible(false);
    }
  }

  /** Blocked tiles that villagers must avoid (everything except NPCs). */
  private getNpcBlocked(): Set<string> {
    if (this.npcBlocked) return this.npcBlocked;
    const objects = (this.detail?.objects ?? []).filter((o) => o.objectType !== "npc");
    this.npcBlocked = collectBlockedTiles(objects);
    return this.npcBlocked;
  }

  /** Pick the next tile a villager wants to walk to. */
  private pickNpcTarget(
    actor: NpcActor,
    current: TilePoint,
    playerTile: TilePoint,
  ): TilePoint | null {
    const blocked = this.getNpcBlocked();
    const isFree = (x: number, y: number): boolean => {
      if (!this.detail) return false;
      const { width, height, tileData } = this.detail.map;
      if (x < 0 || y < 0 || x >= width || y >= height) return false;
      if (x === current.x && y === current.y) return false;
      if (x === playerTile.x && y === playerTile.y) return false;
      const t = tileData[y * width + x];
      return typeof t === "number" && isWalkableTileId(t) && !blocked.has(`${x},${y}`);
    };

    const distToPlayer = Math.hypot(playerTile.x - current.x, playerTile.y - current.y);
    if (distToPlayer <= 5.5) {
      // Drift toward the player and stop on an adjacent tile, as if noticing them.
      const neighbours: TilePoint[] = [
        { x: playerTile.x + 1, y: playerTile.y },
        { x: playerTile.x - 1, y: playerTile.y },
        { x: playerTile.x, y: playerTile.y + 1 },
        { x: playerTile.x, y: playerTile.y - 1 },
        { x: playerTile.x + 1, y: playerTile.y + 1 },
        { x: playerTile.x - 1, y: playerTile.y + 1 },
        { x: playerTile.x + 1, y: playerTile.y - 1 },
        { x: playerTile.x - 1, y: playerTile.y - 1 },
      ];
      neighbours.sort(
        (a, b) =>
          Math.hypot(a.x - current.x, a.y - current.y) -
          Math.hypot(b.x - current.x, b.y - current.y),
      );
      for (const n of neighbours) {
        if (isFree(n.x, n.y)) return n;
      }
      return null;
    }

    // Otherwise take a short stroll around home.
    for (let attempt = 0; attempt < 6; attempt++) {
      const x = actor.home.x + Phaser.Math.Between(-4, 4);
      const y = actor.home.y + Phaser.Math.Between(-3, 3);
      if (!isFree(x, y)) continue;
      if (Math.hypot(x - actor.home.x, y - actor.home.y) < 1.5) continue;
      return { x, y };
    }
    return null;
  }

  /** Move every villager: along a work trip, or an idle stroll / approach. */
  private updateNpcs(time: number, delta: number): void {
    if (!this.detail || this.npcActors.length === 0) return;
    const dt = Math.min(Math.max(delta, 1), 64) / 1000;
    const playerTile = this.getPlayerTilePoint();

    for (const actor of this.npcActors) {
      const sprite = actor.sprite;
      if (actor.path.length > 0) {
        const step = actor.path[0];
        const tx = (step.x + 0.5) * TILE_SIZE;
        const ty = (step.y + 1) * TILE_SIZE;
        const dx = tx - sprite.x;
        const dy = ty - sprite.y;
        const dist = Math.hypot(dx, dy);
        const moveStep = actor.speed * dt;
        if (dist <= moveStep + 0.5) {
          sprite.setPosition(tx, ty).setDepth(ty - 1);
          actor.obj.positionX = step.x;
          actor.obj.positionY = step.y;
          actor.path.shift();
          if (actor.path.length === 0) {
            actor.nextThinkAt = time + Phaser.Math.Between(1200, 3200);
          }
        } else {
          const nx = sprite.x + (dx / dist) * moveStep;
          const ny = sprite.y + (dy / dist) * moveStep;
          sprite.setPosition(nx, ny).setDepth(ny - 1);
          if (Math.abs(dx) > 0.2) sprite.setFlipX(dx < 0);
        }
        actor.label?.setPosition(sprite.x, sprite.y - actor.labelOffset);
        continue;
      }

      // At the work spot: stay there and keep sweeping until the task ends.
      if (actor.working || !this.inputEnabled || time < actor.nextThinkAt) {
        actor.label?.setPosition(sprite.x, sprite.y - actor.labelOffset);
        continue;
      }

      const current = { x: actor.obj.positionX, y: actor.obj.positionY };
      const target = this.pickNpcTarget(actor, current, playerTile);
      const path = this.findNpcPath(actor, target);
      if (path.length > 0) {
        // Keep strolls short; the next decision happens once this one ends.
        actor.path = path.slice(0, 5);
        actor.nextThinkAt = time + Phaser.Math.Between(900, 1800);
      } else {
        actor.nextThinkAt = time + Phaser.Math.Between(1200, 2800);
      }
      actor.label?.setPosition(sprite.x, sprite.y - actor.labelOffset);
    }
  }

  private objectCenter(obj: WorldObject): { x: number; y: number } {
    // positionX/positionY is the entrance tile for buildings, the tile otherwise.
    return {
      x: (obj.positionX + 0.5) * TILE_SIZE,
      y: (obj.positionY + 0.5) * TILE_SIZE,
    };
  }

  private directionFromVelocity(vx: number, vy: number): DirectionName {
    if (vx < 0) return "left";
    if (vx > 0) return "right";
    if (vy < 0) return "up";
    return "down";
  }

  private playWalk(dir: DirectionName): void {
    const animKey = DIR_ANIM[dir];
    if (this.anims.exists(animKey)) {
      this.player.anims.play(animKey, true);
    } else {
      this.player.setFrame(DIR_ROW[dir] * 4);
    }
  }

  private applyIdleFrame(dir: DirectionName): void {
    const frame = DIR_ROW[dir] * 4;
    const frames = this.player.texture.frames as Record<string, Phaser.Textures.Frame>;
    if (frames[String(frame)] !== undefined) {
      this.player.setFrame(frame);
    }
  }

  // ---------------------------------------------------------------------------
  // Interaction
  // ---------------------------------------------------------------------------

  private findInteractable(): WorldObject | null {
    if (!this.detail) return null;
    const playerTile = this.getPlayerTilePoint();
    let best: WorldObject | null = null;
    let bestScore = Number.POSITIVE_INFINITY;

    for (const obj of this.detail.objects) {
      // Purely decorative furniture never grabs the interaction prompt.
      if ((obj.interactionType as string) === "decor") continue;
      const interactTile = getInteractionTile(obj);
      const dx = interactTile.x - playerTile.x;
      const dy = interactTile.y - playerTile.y;
      const dist = Math.hypot(dx, dy);
      if (dist > INTERACT_RANGE_TILES) continue;

      let score = dist;
      if (dist > 0.001) {
        const dot = (dx / dist) * this.facing.x + (dy / dist) * this.facing.y;
        score -= dot * FACING_BONUS;
      }
      // The resident tutor is the room's main verb: prefer them whenever in
      // range so a walk-over book on the player's tile cannot steal the prompt.
      if (obj.interactionType === "open_tutor") score -= 2;
      if (score < bestScore) {
        bestScore = score;
        best = obj;
      }
    }
    return best;
  }

  private markerPosition(obj: WorldObject): { x: number; y: number } {
    if (obj.objectType === "building") {
      return {
        x: (obj.positionX + 0.5) * TILE_SIZE,
        y: (obj.positionY - 2) * TILE_SIZE - 3,
      };
    }
    return {
      x: (obj.positionX + 0.5) * TILE_SIZE,
      y: obj.positionY * TILE_SIZE - 3,
    };
  }

  private handleInteract(): void {
    if (!this.detail || !this.inputEnabled) return;
    const target = this.findInteractable();
    if (!target) return;
    this.triggerObject(target);
  }

  private triggerObject(target: WorldObject): void {
    if (target.objectType === "building") {
      if (target.targetRegionId !== null && target.targetRegionId !== undefined) {
        this.emit({ type: "enter_region", regionId: target.targetRegionId });
        return;
      }
    }
    if (target.objectType === "portal") {
      this.emit({ type: "exit_region" });
      return;
    }
    this.emit({ type: "interact", object: target });
  }

  // ---------------------------------------------------------------------------
  // Click-to-move
  // ---------------------------------------------------------------------------

  private handlePointerDown(pointer: Phaser.Input.Pointer): void {
    if (!this.inputEnabled || !this.detail || !this.player || this.transitioning) return;
    if (pointer.rightButtonDown()) return;
    const worldPoint = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
    const tx = Math.floor(worldPoint.x / TILE_SIZE);
    const ty = Math.floor(worldPoint.y / TILE_SIZE);
    const { width, height } = this.detail.map;
    if (tx < 0 || ty < 0 || tx >= width || ty >= height) return;

    this.cancelClickMove();
    const blocked = collectBlockedTiles(this.detail.objects);
    const from = this.getPlayerTilePoint();
    const clicked = findObjectAtTile(this.detail, tx, ty);
    let path: TilePoint[] | null;
    if (clicked) {
      path = findPathToInteractionTile(this.detail, clicked, from, blocked);
      this.clickedObject = path !== null ? clicked : null;
    } else {
      path = findTilePath(this.detail, from, { x: tx, y: ty }, blocked);
    }
    if (path === null) {
      this.clickedObject = null;
      return;
    }
    if (path.length === 0) {
      if (clicked) this.triggerObject(clicked);
      return;
    }
    this.clickPath = path;
    const last = path[path.length - 1];
    this.showClickMarker(last.x, last.y);
  }

  private showClickMarker(tileX: number, tileY: number): void {
    if (!this.clickMarker) return;
    this.clickTween?.stop();
    this.clickMarker
      .setPosition(tileX * TILE_SIZE + TILE_SIZE / 2, tileY * TILE_SIZE + TILE_SIZE / 2)
      .setScale(1)
      .setVisible(true);
    this.clickTween = this.tweens.add({
      targets: this.clickMarker,
      scaleX: 0.6,
      scaleY: 0.6,
      alpha: 0.35,
      duration: 420,
      yoyo: true,
      repeat: -1,
      ease: "Sine.easeInOut",
    });
  }

  private hideClickMarker(): void {
    this.clickTween?.stop();
    this.clickTween = null;
    if (this.clickMarker) {
      this.clickMarker.setVisible(false).setAlpha(1).setScale(1);
    }
  }

  private cancelClickMove(): void {
    this.clickPath = [];
    this.clickedObject = null;
    this.hideClickMarker();
  }
}
