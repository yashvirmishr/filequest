import { useEffect, useRef } from "react";
import type { MutableRefObject } from "react";
import Phaser from "phaser";
import type { GameController, GameEvent } from "../contracts/game";
import type { RegionDetail } from "../contracts/types";
import { createGame, type GameBridge } from "./createGame";
import type { WorldScene } from "./scenes/WorldScene";

export interface PhaserGameProps {
  detail: RegionDetail | null;
  onEvent: (e: GameEvent) => void;
  controllerRef: MutableRefObject<GameController | null>;
  inputEnabled?: boolean;
}

interface SceneHolder {
  scene: WorldScene | null;
  queue: Array<(scene: WorldScene) => void>;
}

/**
 * React wrapper around the Phaser game. Owns the Phaser.Game lifecycle, keeps
 * the latest `onEvent` callback in a ref, and exposes an imperative
 * GameController through `controllerRef`.
 */
export function PhaserGame({
  detail,
  onEvent,
  controllerRef,
  inputEnabled = true,
}: PhaserGameProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onEventRef = useRef(onEvent);
  const detailRef = useRef<RegionDetail | null>(detail);
  const inputEnabledRef = useRef(inputEnabled);
  const skipFirstDetailSync = useRef(true);

  // Always keep the latest callback / data available to the Phaser scene.
  onEventRef.current = onEvent;
  detailRef.current = detail;

  // Mount/unmount the Phaser game (StrictMode-safe: fully destroys + removes canvas).
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let alive = true;
    let game: ReturnType<typeof createGame> | null = null;
    let gameReady = false;
    let pendingDestroy = false;
    let resizeObserver: ResizeObserver | null = null;

    // Destroying a Phaser game mid-boot/preload can throw; defer until READY.
    const destroyGame = (): void => {
      if (!game) return;
      if (!gameReady && !game.isBooted) {
        pendingDestroy = true;
        return;
      }
      const g = game;
      game = null;
      try {
        g.destroy(true);
      } catch {
        // ignore destroy errors during teardown
      }
    };

    const holder: SceneHolder = { scene: null, queue: [] };

    const bridge: GameBridge = {
      getDetail: () => detailRef.current,
      emit: (event: GameEvent) => {
        if (alive) onEventRef.current(event);
      },
      getInputEnabled: () => inputEnabledRef.current,
      registerScene: (scene: WorldScene | null) => {
        holder.scene = scene;
        if (scene) {
          const queued = holder.queue.splice(0);
          for (const fn of queued) fn(scene);
        }
      },
    };

    const withScene = (fn: (scene: WorldScene) => void): void => {
      if (holder.scene) fn(holder.scene);
      else holder.queue.push(fn);
    };

    const controller: GameController = {
      loadDetail: (d: RegionDetail) => withScene((scene) => scene.loadDetail(d)),
      setZone: (zone, d) => withScene((scene) => scene.setZone(zone, d)),
      getPlayerTile: () => holder.scene?.getPlayerTile() ?? null,
      highlightEntry: (entryId: number) => holder.scene?.highlightEntry(entryId) ?? false,
      clearHighlight: () => {
        holder.scene?.clearHighlight();
      },
      setInputEnabled: (enabled: boolean) => {
        inputEnabledRef.current = enabled;
        holder.scene?.setInputEnabled(enabled);
      },
      destroy: () => {
        holder.scene = null;
        holder.queue.length = 0;
        destroyGame();
      },
    };

    controllerRef.current = controller;

    // Ensure no stale canvas from a previous mount remains.
    el.innerHTML = "";
    try {
      game = createGame(el, bridge);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      game = null;
      if (alive) {
        onEventRef.current({ type: "error", message: `Failed to start game: ${message}` });
      }
      console.error("[FileQuest] createGame failed", err);
    }

    if (game) {
      const created = game;
      created.events.once(Phaser.Core.Events.READY, () => {
        if (game !== created) return;
        gameReady = true;
        if (pendingDestroy) {
          pendingDestroy = false;
          destroyGame();
        }
      });

      resizeObserver = new ResizeObserver(() => {
        if (!game || !alive) return;
        const w = Math.max(1, el.clientWidth);
        const h = Math.max(1, el.clientHeight);
        game.scale.resize(w, h);
      });
      resizeObserver.observe(el);
    }

    return () => {
      alive = false;
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }
      holder.scene = null;
      holder.queue.length = 0;
      destroyGame();
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
      el.innerHTML = "";
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Refresh the current region when the detail prop changes.
  useEffect(() => {
    if (skipFirstDetailSync.current) {
      skipFirstDetailSync.current = false;
      return;
    }
    if (detail) {
      controllerRef.current?.loadDetail(detail);
    }
  }, [detail, controllerRef]);

  // Sync the input-enabled flag with the React shell (modals etc).
  useEffect(() => {
    inputEnabledRef.current = inputEnabled;
    controllerRef.current?.setInputEnabled(inputEnabled);
  }, [inputEnabled, controllerRef]);

  return (
    <div
      ref={containerRef}
      className="filequest-phaser-root"
      style={{
        width: "100%",
        height: "100%",
        position: "relative",
        overflow: "hidden",
        background: "#1b1420",
      }}
    />
  );
}

export default PhaserGame;
