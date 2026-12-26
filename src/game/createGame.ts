import Phaser from "phaser";
import type { GameEvent } from "../contracts/game";
import type { RegionDetail } from "../contracts/types";
import { BootScene } from "./scenes/BootScene";
import { WorldScene } from "./scenes/WorldScene";

/** Shared bridge between the React wrapper and Phaser scenes. */
export interface GameBridge {
  getDetail: () => RegionDetail | null;
  emit: (event: GameEvent) => void;
  getInputEnabled: () => boolean;
  registerScene: (scene: WorldScene | null) => void;
}

export function createGame(parent: HTMLElement, bridge: GameBridge): Phaser.Game {
  const width = Math.max(1, parent.clientWidth || 800);
  const height = Math.max(1, parent.clientHeight || 600);

  const config: Phaser.Types.Core.GameConfig = {
    type: Phaser.AUTO,
    parent,
    width,
    height,
    backgroundColor: "#1b1420",
    pixelArt: true,
    roundPixels: true,
    scale: {
      mode: Phaser.Scale.RESIZE,
      autoCenter: Phaser.Scale.CENTER_BOTH,
      width,
      height,
    },
    physics: {
      default: "arcade",
      arcade: {
        gravity: { x: 0, y: 0 },
        debug: false,
      },
    },
    render: {
      antialias: false,
      pixelArt: true,
      roundPixels: true,
    },
    audio: { noAudio: true },
    callbacks: {
      preBoot: (game) => {
        game.registry.set("bridge", bridge);
      },
    },
    scene: [BootScene, WorldScene],
  };

  const game = new Phaser.Game(config);
  game.registry.set("bridge", bridge);
  return game;
}
