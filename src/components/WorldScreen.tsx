import { useCallback, useEffect, useRef, useState } from "react";
import type { GameController, GameEvent, ZoneRef } from "../contracts/game";
import type { FsEntry, RegionDetail, WorldObject, WorldState } from "../contracts/types";
import { api } from "../lib/api";
import { errorMessage } from "../lib/format";
import { flavourForObject } from "../lib/worldTheme";
import { PhaserGame } from "../game/PhaserGame";
import { FilePreviewPanel } from "./FilePreviewPanel";
import { FolderBrowserPanel } from "./FolderBrowserPanel";
import { MapOverlay } from "./MapOverlay";
import { NoticeboardPanel } from "./NoticeboardPanel";
import { ModalShell } from "./PanelFrame";
import { PauseMenu } from "./PauseMenu";
import { SearchPalette } from "./SearchPalette";
import { ThemeBadge } from "./ThemeBadge";
import { type Notify } from "./Toasts";

type Overlay =
  | { kind: "search" }
  | { kind: "map" }
  | { kind: "pause" }
  | { kind: "file"; entryId: number }
  | { kind: "folder"; parentId: number | null; folderName: string }
  | { kind: "noticeboard" }
  | null;

const LEGEND: Array<{ key: string; label: string }> = [
  { key: "WASD", label: "Move" },
  { key: "E", label: "Interact" },
  { key: "Tab", label: "Search" },
  { key: "M", label: "Map" },
  { key: "Esc", label: "Menu" },
];

export function WorldScreen({
  world,
  onClearIndex,
  notify,
}: {
  world: WorldState;
  onClearIndex: () => Promise<void>;
  notify: Notify;
}) {
  const controllerRef = useRef<GameController | null>(null);

  const [detail, setDetail] = useState<RegionDetail>(world.overworld);
  const [zone, setZone] = useState<ZoneRef>({
    kind: "overworld",
    regionId: world.overworld.region.id,
  });
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [activeObject, setActiveObject] = useState<WorldObject | null>(null);
  const [recent, setRecent] = useState<FsEntry[]>([]);
  const [travelling, setTravelling] = useState(false);

  const overlayRef = useRef<Overlay>(null);
  const detailRef = useRef<RegionDetail>(detail);
  const zoneRef = useRef<ZoneRef>(zone);
  const travellingRef = useRef(false);

  useEffect(() => {
    overlayRef.current = overlay;
  }, [overlay]);

  useEffect(() => {
    detailRef.current = detail;
    zoneRef.current = zone;
  }, [detail, zone]);

  const closeOverlay = useCallback(() => {
    setOverlay(null);
  }, []);

  const pushRecent = useCallback((entry: FsEntry) => {
    setRecent((prev) => [entry, ...prev.filter((e) => e.id !== entry.id)].slice(0, 6));
  }, []);

  const applyOverworld = useCallback(async () => {
    const overworld = world.overworld;
    const target: ZoneRef = { kind: "overworld", regionId: overworld.region.id };
    setActiveObject(null);
    setOverlay(null);
    detailRef.current = overworld;
    zoneRef.current = target;
    controllerRef.current?.setZone(target, overworld);
    setDetail(overworld);
    setZone(target);
  }, [world]);

  const goToOverworld = useCallback(async () => {
    if (travellingRef.current) return;
    travellingRef.current = true;
    setTravelling(true);
    try {
      await applyOverworld();
    } finally {
      travellingRef.current = false;
      setTravelling(false);
    }
  }, [applyOverworld]);

  const goToRegion = useCallback(
    async (regionId: number) => {
      if (travellingRef.current) return;
      travellingRef.current = true;
      setTravelling(true);
      try {
        if (regionId === world.overworld.region.id) {
          await applyOverworld();
          return;
        }
        setActiveObject(null);
        setOverlay(null);
        const next = await api.get_region(regionId);
        const target: ZoneRef = { kind: "region", regionId };
        detailRef.current = next;
        zoneRef.current = target;
        controllerRef.current?.setZone(target, next);
        setDetail(next);
        setZone(target);
      } finally {
        travellingRef.current = false;
        setTravelling(false);
      }
    },
    [world, applyOverworld],
  );

  const travel = useCallback(
    async (target: number | "overworld") => {
      if (travellingRef.current) return;
      try {
        if (target === "overworld") await goToOverworld();
        else await goToRegion(target);
      } catch (err) {
        notify("error", errorMessage(err));
        throw err;
      }
    },
    [goToOverworld, goToRegion, notify],
  );

  const enterRegionSafe = useCallback(
    async (regionId: number) => {
      if (travellingRef.current) return;
      try {
        await goToRegion(regionId);
      } catch (err) {
        notify("error", errorMessage(err));
      }
    },
    [goToRegion, notify],
  );

  const openEntryById = useCallback(
    async (entryId: number) => {
      try {
        await api.open_file(entryId);
        notify("success", "Opened with your default app.");
      } catch (err) {
        notify("error", errorMessage(err));
      }
    },
    [notify],
  );

  const viewEntry = useCallback((entry: FsEntry) => {
    if (entry.entryType === "folder") {
      setOverlay({ kind: "folder", parentId: entry.id, folderName: entry.name });
    } else {
      setOverlay({ kind: "file", entryId: entry.id });
    }
  }, []);

  const handleEvent = (ev: GameEvent) => {
    switch (ev.type) {
      case "ready":
        break;
      case "interact": {
        const obj = ev.object;
        setActiveObject(obj);
        switch (obj.interactionType) {
          case "open_file":
            if (obj.linkedEntryId != null) {
              setOverlay({ kind: "file", entryId: obj.linkedEntryId });
            } else {
              notify("info", flavourForObject(obj));
            }
            break;
          case "open_folder":
            if (obj.linkedEntryId != null) {
              setOverlay({ kind: "folder", parentId: obj.linkedEntryId, folderName: obj.name });
            } else {
              notify("error", "That shelf is not linked to a folder.");
            }
            break;
          case "open_noticeboard":
            setOverlay({ kind: "noticeboard" });
            break;
          case "open_search":
            setOverlay({ kind: "search" });
            break;
          case "inspect":
            notify("info", flavourForObject(obj));
            break;
          case "enter_region":
          case "enter_overworld":
            break;
        }
        break;
      }
      case "enter_region":
        if (travellingRef.current) break;
        void enterRegionSafe(ev.regionId);
        break;
      case "exit_region":
        if (travellingRef.current) break;
        void goToOverworld();
        break;
      case "zone_changed": {
        setZone(ev.zone);
        // Our own setZone calls update zoneRef before switching, so this is only a
        // redundant echo of a transition we already applied.
        if (zoneRef.current.regionId === ev.zone.regionId) {
          zoneRef.current = ev.zone;
          break;
        }
        zoneRef.current = ev.zone;
        if (ev.zone.kind === "overworld") {
          detailRef.current = world.overworld;
          setDetail(world.overworld);
        } else {
          api
            .get_region(ev.zone.regionId)
            .then((next) => {
              detailRef.current = next;
              setDetail(next);
            })
            .catch((err) => notify("error", errorMessage(err)));
        }
        break;
      }
      case "hotkey": {
        if (overlayRef.current) break;
        if (ev.key === "search") setOverlay({ kind: "search" });
        else if (ev.key === "map") setOverlay({ kind: "map" });
        else if (ev.key === "pause") setOverlay({ kind: "pause" });
        break;
      }
      case "error":
        notify("error", ev.message);
        break;
    }
  };

  const handlerRef = useRef<(ev: GameEvent) => void>(() => {});
  handlerRef.current = handleEvent;
  const onEvent = useCallback((ev: GameEvent) => handlerRef.current(ev), []);

  useEffect(() => {
    controllerRef.current?.setInputEnabled(overlay == null && !travelling);
  }, [overlay, travelling]);

  // Dismiss a stale interaction prompt once the player walks away from the object.
  useEffect(() => {
    if (!activeObject) return;
    const ox = activeObject.positionX;
    const oy = activeObject.positionY;
    const iv = window.setInterval(() => {
      const pos = controllerRef.current?.getPlayerTile();
      if (!pos) return;
      const dx = pos.x - ox;
      const dy = pos.y - oy;
      if (dx * dx + dy * dy > 2.75 * 2.75) {
        setActiveObject(null);
      }
    }, 250);
    return () => clearInterval(iv);
  }, [activeObject]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const ov = overlayRef.current;
      if (e.key === "Tab") {
        e.preventDefault();
        if (ov?.kind === "search") closeOverlay();
        return;
      }
      if (e.key === "Escape") {
        if (ov) {
          e.preventDefault();
          closeOverlay();
        }
        return;
      }
      if ((e.key === "m" || e.key === "M") && ov?.kind === "map") {
        e.preventDefault();
        closeOverlay();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [closeOverlay]);

  const objective = detail.region.isOverworld
    ? "Explore the campus. Step into a building to enter a region, or use the search terminal."
    : detail.region.description;

  const promptPrimary = () => {
    if (!activeObject) return null;
    switch (activeObject.interactionType) {
      case "open_file":
        return activeObject.linkedEntryId != null ? (
          <>
            <button
              type="button"
              className="px-btn px-btn-sm px-btn-primary"
              onClick={() => void openEntryById(activeObject.linkedEntryId as number)}
            >
              Open file
            </button>
            <button
              type="button"
              className="px-btn px-btn-sm"
              onClick={() =>
                setOverlay({ kind: "file", entryId: activeObject.linkedEntryId as number })
              }
            >
              Inspect
            </button>
          </>
        ) : null;
      case "open_folder":
        return activeObject.linkedEntryId != null ? (
          <button
            type="button"
            className="px-btn px-btn-sm px-btn-primary"
            onClick={() =>
              setOverlay({
                kind: "folder",
                parentId: activeObject.linkedEntryId as number,
                folderName: activeObject.name,
              })
            }
          >
            Browse folder
          </button>
        ) : null;
      case "open_noticeboard":
        return (
          <button
            type="button"
            className="px-btn px-btn-sm px-btn-primary"
            onClick={() => setOverlay({ kind: "noticeboard" })}
          >
            Read noticeboard
          </button>
        );
      case "open_search":
        return (
          <button
            type="button"
            className="px-btn px-btn-sm px-btn-primary"
            onClick={() => setOverlay({ kind: "search" })}
          >
            Use terminal
          </button>
        );
      case "enter_region":
        return activeObject.targetRegionId != null ? (
          <button
            type="button"
            className="px-btn px-btn-sm px-btn-primary"
            onClick={() => {
              if (activeObject.targetRegionId != null) {
                void enterRegionSafe(activeObject.targetRegionId);
              }
            }}
          >
            Enter {activeObject.name}
          </button>
        ) : null;
      case "enter_overworld":
        return (
          <button
            type="button"
            className="px-btn px-btn-sm px-btn-primary"
            onClick={() => void goToOverworld()}
          >
            Return to campus
          </button>
        );
      default:
        return null;
    }
  };

  const promptSubtitle = activeObject
    ? activeObject.interactionType === "inspect"
      ? flavourForObject(activeObject)
      : activeObject.subtitle ?? "A point of interest."
    : "";

  return (
    <div className="relative h-full w-full overflow-hidden bg-deep text-parchment">
      {/* Phaser viewport — always mounted, panels overlay it. Zone changes are applied
          imperatively via controller.setZone so the detail prop stays stable; this avoids
          PhaserGame's prop-driven loadDetail firing a second time for the same region. */}
      <div className="absolute inset-0">
        <PhaserGame
          detail={world.overworld}
          onEvent={onEvent}
          controllerRef={controllerRef}
          inputEnabled={overlay == null && !travelling}
        />
      </div>

      {/* Top-left HUD: zone, theme, objective */}
      <div className="pointer-events-none absolute left-3 top-3 z-10 flex max-w-[min(460px,calc(100vw-320px))] flex-col gap-2">
        <div className="hud-chip pointer-events-auto px-3 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-pixel text-[11px] uppercase leading-relaxed text-parchment text-shadow-ink">
              {detail.region.name}
            </span>
            <ThemeBadge theme={detail.region.theme} />
          </div>
          <div className="mt-1.5 text-[19px] leading-tight text-parchment/80">{objective}</div>
        </div>
        {travelling && (
          <div className="hud-chip blink-slow w-fit px-2.5 py-1 font-pixel text-[8px] uppercase text-amber">
            Travelling...
          </div>
        )}
      </div>

      {/* Top-right HUD: buttons */}
      <div className="absolute right-3 top-3 z-10 flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          className="world-hud-btn"
          onClick={() => setOverlay({ kind: "search" })}
        >
          Search <span className="keycap">Tab</span>
        </button>
        <button
          type="button"
          className="world-hud-btn"
          onClick={() => setOverlay({ kind: "map" })}
        >
          Map <span className="keycap">M</span>
        </button>
        <button
          type="button"
          className="world-hud-btn"
          onClick={() =>
            setOverlay({ kind: "folder", parentId: null, folderName: world.rootName })
          }
        >
          Files
        </button>
        <button
          type="button"
          className="world-hud-btn"
          onClick={() => setOverlay({ kind: "pause" })}
        >
          Pause <span className="keycap">Esc</span>
        </button>
      </div>

      {/* Bottom-left: controls legend */}
      <div className="pointer-events-none absolute bottom-3 left-3 z-10 hidden flex-col gap-1 sm:flex">
        <div className="hud-chip px-3 py-2">
          <div className="flex flex-wrap gap-x-3 gap-y-1.5 font-pixel text-[8px] uppercase text-parchment/85">
            {LEGEND.map((item) => (
              <span key={item.key} className="inline-flex items-center gap-1.5">
                <span className="keycap">{item.key}</span>
                {item.label}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* Bottom-center contextual interaction prompt */}
      {activeObject && (
        <div className="fade-up pointer-events-none absolute bottom-4 left-1/2 z-20 w-[min(640px,calc(100vw-2rem))] -translate-x-1/2">
          <div className="pixel-frame pointer-events-auto px-4 py-3">
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <div className="font-pixel text-[8px] uppercase tracking-wider text-ink/55">
                  {activeObject.interactionType === "open_file"
                    ? "Book"
                    : activeObject.interactionType === "open_folder"
                      ? "Shelf"
                      : activeObject.interactionType === "enter_region"
                        ? "Landmark"
                        : activeObject.interactionType === "enter_overworld"
                          ? "Waystone"
                          : activeObject.objectType === "sign"
                            ? "Sign"
                            : "Curiosity"}
                </div>
                <div className="truncate font-pixel text-[11px] uppercase leading-relaxed text-ink">
                  {activeObject.name}
                </div>
                <div className="mt-1 text-[19px] leading-tight text-ink/70">
                  {promptSubtitle}
                </div>
              </div>
              <button
                type="button"
                className="px-btn px-btn-xs shrink-0"
                onClick={() => {
                  setActiveObject(null);
                  setOverlay(null);
                }}
              >
                Dismiss
              </button>
            </div>
            {(promptPrimary() != null || activeObject.interactionType === "inspect") && (
              <div className="mt-3 flex flex-wrap gap-2">
                {promptPrimary()}
                {activeObject.interactionType === "inspect" && (
                  <span className="text-[18px] leading-tight text-ink/55">
                    Just a quiet detail of the world.
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Overlays */}
      {overlay?.kind === "search" && (
        <ModalShell onBackdrop={closeOverlay}>
          <SearchPalette
            onClose={closeOverlay}
            notify={notify}
            onOpened={pushRecent}
            onViewEntry={viewEntry}
          />
        </ModalShell>
      )}

      {overlay?.kind === "file" && (
        <ModalShell align="right" showBackdrop={false}>
          <FilePreviewPanel
            entryId={overlay.entryId}
            onClose={closeOverlay}
            notify={notify}
            onOpened={pushRecent}
            onBrowseFolder={(entry) =>
              setOverlay({ kind: "folder", parentId: entry.id, folderName: entry.name })
            }
          />
        </ModalShell>
      )}

      {overlay?.kind === "folder" && (
        <ModalShell onBackdrop={closeOverlay}>
          <FolderBrowserPanel
            key={`${overlay.parentId ?? "root"}:${overlay.folderName}`}
            rootName={world.rootName}
            startFolderId={overlay.parentId}
            startFolderName={overlay.folderName}
            onClose={closeOverlay}
            notify={notify}
            onOpened={pushRecent}
          />
        </ModalShell>
      )}

      {overlay?.kind === "noticeboard" && (
        <ModalShell onBackdrop={closeOverlay}>
          <NoticeboardPanel
            world={world}
            recent={recent}
            onClose={closeOverlay}
            notify={notify}
            onOpened={pushRecent}
            onViewEntry={viewEntry}
          />
        </ModalShell>
      )}

      {overlay?.kind === "map" && (
        <ModalShell onBackdrop={closeOverlay}>
          <MapOverlay
            world={world}
            detail={detail}
            controllerRef={controllerRef}
            onTravel={travel}
            onClose={closeOverlay}
          />
        </ModalShell>
      )}

      {overlay?.kind === "pause" && (
        <ModalShell onBackdrop={closeOverlay}>
          <PauseMenu onResume={closeOverlay} onClear={onClearIndex} notify={notify} />
        </ModalShell>
      )}
    </div>
  );
}
