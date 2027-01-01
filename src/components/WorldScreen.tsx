import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GameController, GameEvent, ZoneRef } from "../contracts/game";
import type { FsEntry, RegionDetail, ScanSummary, VirtualCollection, WorldObject, WorldState } from "../contracts/types";
import { api } from "../lib/api";
import { errorMessage } from "../lib/format";
import { playSound } from "../lib/sound";
import { addRecent, loadFavourites, loadRecents, toggleFavouriteEntry } from "../lib/storage";
import { useDailyQuests } from "../lib/useDailyQuests";
import { flavourForObject } from "../lib/worldTheme";
import { PhaserGame } from "../game/PhaserGame";
import { AiSettingsPanel } from "./AiSettingsPanel";
import { GoogleLinkPanel } from "./GoogleLinkPanel";
import { AssistantPanel } from "./AssistantPanel";
import { FilePreviewPanel } from "./FilePreviewPanel";
import { FolderBrowserPanel } from "./FolderBrowserPanel";
import { KnowledgeJournalPanel } from "./KnowledgeJournalPanel";
import { MapOverlay } from "./MapOverlay";
import { NoticeboardPanel } from "./NoticeboardPanel";
import { ModalShell } from "./PanelFrame";
import { NoteCapturePanel } from "./NoteCapturePanel";
import { PauseMenu } from "./PauseMenu";
import { ProfilePanel } from "./ProfilePanel";
import { YourDataPanel } from "./YourDataPanel";
import { ReviewPanel } from "./ReviewPanel";
import { countDue } from "../lib/review";
import { ArchivistTutorial, tutorialSeen } from "./ArchivistTutorial";
import { ClerkDialogue } from "./ClerkDialogue";
import { JanitorDialogue } from "./JanitorDialogue";
import { QuestMasterDialogue } from "./QuestMasterDialogue";
import { ShopPanel } from "./ShopPanel";
import { withVillageDecor } from "../lib/villageDecor";
import { withRegionTutor } from "../lib/regionTutors";
import { TutorDialogue } from "./inworld/TutorDialogue";
import { TutorStudyScreen } from "./inworld/TutorStudyScreen";
import { characterKindForObject, withVillageCharacters } from "../lib/villageCharacters";
import { districtProgress } from "../lib/districts";
import { learnFromNote } from "../lib/learnerProfile";
import { TRIAL_STEPS, loadTrial, markTrialStep, trialProgress, type TrialState, type TrialStepId } from "../lib/trial";
import {
  formatRemaining,
  isNpcWorking,
  loadTasks,
  taskDef,
  viewTasks,
  type NpcTask,
} from "../lib/npcTasks";
import { SearchPalette } from "./SearchPalette";
import { ThemeBadge } from "./ThemeBadge";
import { type Notify } from "./Toasts";
import { VirtualCollectionPanel } from "./VirtualCollectionPanel";
import { StudyDeskOverlay } from "./inworld/StudyDeskOverlay";

type ChildOverlay =
  | { kind: "file"; entryId: number }
  | { kind: "folder"; parentId: number | null; folderName: string };

/** Add village decor plus the in-world Janitor and Clerk NPCs. */
function prepareOverworld(detail: RegionDetail): RegionDetail {
  return withVillageCharacters(withVillageDecor(detail));
}

/** Region interiors gain their resident tutor NPC (client-side, non-mutating). */
function prepareDetail(detail: RegionDetail): RegionDetail {
  return withRegionTutor(detail);
}

type Overlay =
  | { kind: "search"; child: ChildOverlay | null }
  | { kind: "map" }
  | { kind: "pause" }
  | { kind: "data" }
  | { kind: "ai" }
  | { kind: "google" }
  | { kind: "assistant" }
  | { kind: "questmaster" }
  | { kind: "janitor" }
  | { kind: "clerk" }
  | { kind: "shop" }
  | { kind: "profile" }
  | { kind: "note" }
  | { kind: "review"; deckId?: string }
  | { kind: "collection"; collectionId: number | null }
  | { kind: "study_desk" }
  | { kind: "tutor"; regionId: number }
  | { kind: "tutor_study"; regionId: number }
  | { kind: "file"; entryId: number }
  | { kind: "folder"; parentId: number | null; folderName: string }
  | { kind: "noticeboard" }
  | {
      kind: "journal";
      /** Set when opened from a building's topic display: show that building's topics. */
      focus?: { regionId: number; regionName: string; titles: string[] } | null;
    }
  | null;

export function WorldScreen({
  world,
  onWorldChange,
  onClearIndex,
  onRescan,
  notify,
}: {
  world: WorldState;
  /** Push a refreshed world in place when new knowledge unlocks map changes. */
  onWorldChange?: (world: WorldState) => void;
  onClearIndex: () => Promise<void>;
  onRescan: () => Promise<ScanSummary>;
  notify: Notify;
}) {
  const controllerRef = useRef<GameController | null>(null);

  const [detail, setDetail] = useState<RegionDetail>(() => prepareOverworld(world.overworld));
  const [zone, setZone] = useState<ZoneRef>({
    kind: "overworld",
    regionId: world.overworld.region.id,
  });
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [activeObject, setActiveObject] = useState<WorldObject | null>(null);
  const [recent, setRecent] = useState<FsEntry[]>(() => loadRecents());
  const [favourites, setFavourites] = useState<FsEntry[]>(() => loadFavourites());
  const [collections, setCollections] = useState<VirtualCollection[]>([]);
  const [travelling, setTravelling] = useState(false);
  const [studyOpen, setStudyOpen] = useState(0);
  // Village NPC jobs: they walk off to work and report back when done.
  const [npcTasks, setNpcTasks] = useState<NpcTask[]>(() => loadTasks());
  const [clock, setClock] = useState(() => Date.now());
  const [foundCount, setFoundCount] = useState(0);
  // Districts gate on recalled notes (docs/research/D06), not on opened files.
  const [recalledCount, setRecalledCount] = useState(0);
  const [trial, setTrial] = useState<TrialState>(() => loadTrial());
  const { quests, completed: questsDone } = useDailyQuests();
  const [tutorialOpen, setTutorialOpen] = useState(() => !tutorialSeen());
  const [titleCard, setTitleCard] = useState<{
    id: number;
    name: string;
    hue: number;
    overworld: boolean;
  } | null>(null);
  const lastTitleRegion = useRef<number>(detail.region.id);

  // Show a short title card whenever the player arrives somewhere new.
  useEffect(() => {
    if (detail.region.id === lastTitleRegion.current) return;
    lastTitleRegion.current = detail.region.id;
    setTitleCard({
      id: detail.region.id,
      name: detail.region.name,
      hue: detail.region.accentHue,
      overworld: detail.region.isOverworld,
    });
    const timer = window.setTimeout(() => setTitleCard(null), 2000);
    return () => window.clearTimeout(timer);
  }, [detail.region]);

  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const npcTaskViews = useMemo(
    () => viewTasks(npcTasks, clock),
    [npcTasks, clock],
  );

  // Tell the scene which NPCs are out working (walk + sweeping dust).
  useEffect(() => {
    controllerRef.current?.setNpcActivity({
      janitor: isNpcWorking(npcTasks, "janitor", clock),
      clerk: isNpcWorking(npcTasks, "clerk", clock),
    });
  }, [npcTasks, clock]);

  const syncNpcTasks = useCallback(() => {
    setNpcTasks(loadTasks());
    setClock(Date.now());
  }, []);

  const refreshStudy = useCallback(() => {
    api
      .list_study_items()
      .then((items) => setStudyOpen(items.filter((item) => item.status !== "done").length))
      .catch(() => {
        // The study list is optional; a failure just hides the counter.
      });
  }, []);

  useEffect(() => {
    refreshStudy();
  }, [refreshStudy]);

  const overlayRef = useRef<Overlay>(null);
  const detailRef = useRef<RegionDetail>(detail);
  const zoneRef = useRef<ZoneRef>(zone);
  const travellingRef = useRef(false);
  const playerPosRef = useRef<{ tileX: number; tileY: number } | null>(null);
  const discoveredRef = useRef<Set<number>>(new Set([world.overworld.region.id]));
  const saveTimerRef = useRef<number | null>(null);

  useEffect(() => {
    overlayRef.current = overlay;
  }, [overlay]);

  useEffect(() => {
    detailRef.current = detail;
    zoneRef.current = zone;
  }, [detail, zone]);

  /** Push the current building's topic display into the Phaser scene. */
  const loadKnowledgeDisplay = useCallback(() => {
    const region = detailRef.current.region;
    if (region.isOverworld) {
      controllerRef.current?.setKnowledgeDisplay(null);
      return;
    }
    api
      .get_knowledge_display(region.id)
      .then((display) => {
        if (detailRef.current.region.id !== region.id) return;
        controllerRef.current?.setKnowledgeDisplay(display);
      })
      .catch(() => {
        if (detailRef.current.region.id === region.id) {
          controllerRef.current?.setKnowledgeDisplay(null);
        }
      });
  }, []);

  useEffect(() => {
    loadKnowledgeDisplay();
  }, [detail.region, loadKnowledgeDisplay]);

  /** Tick one step of the first-run trial and celebrate the finish once. */
  const tickTrial = useCallback(
    (step: TrialStepId) => {
      const result = markTrialStep(step);
      if (!result.changed) return;
      setTrial(result.state);
      if (result.completed) {
        notify("success", "Trial of the First Note complete! The village will remember your first day.");
      } else {
        const progress = trialProgress(result.state);
        const label = TRIAL_STEPS.find((s) => s.id === step)?.label ?? step;
        if (progress.next) {
          notify("info", `Trial: ${label} done. Next: ${progress.next.label}.`);
        }
      }
    },
    [notify],
  );

  useEffect(() => {
    const refresh = () => setTrial(loadTrial());
    window.addEventListener("filequest:trial", refresh);
    return () => window.removeEventListener("filequest:trial", refresh);
  }, []);

  // Entering a building and talking to a villager are trial steps too.
  useEffect(() => {
    if (zone.kind === "region") tickTrial("region");
  }, [zone, tickTrial]);

  useEffect(() => {
    if (
      overlay &&
      (overlay.kind === "janitor" ||
        overlay.kind === "clerk" ||
        overlay.kind === "questmaster" ||
        overlay.kind === "assistant")
    ) {
      tickTrial("villager");
    }
  }, [overlay, tickTrial]);

  const refreshKnowledge = useCallback(() => {
    api
      .get_knowledge_journal()
      .then((journal) => {
        setFoundCount(journal.totalFound);
        setRecalledCount(journal.totalRecalled);
        // The local learner engine learns subjects from the topics that appear.
        if (journal.topics.length > 0) {
          learnFromNote({
            name: world.rootName,
            text: journal.topics.map((t) => t.title).join(" "),
          });
        }
        // A new piece can light up a slot on the current building's display.
        loadKnowledgeDisplay();
        // ...and can unlock an overworld district, so pull the fresh world map.
        if (onWorldChange) {
          api
            .get_world_state()
            .then((ws) => {
              if (ws) onWorldChange(ws);
            })
            .catch(() => {
              /* keeping the current map is fine if the refresh fails */
            });
        }
      })
      .catch(() => {
        // The journal is optional; a failure just hides the counter.
      });
  }, [loadKnowledgeDisplay, onWorldChange]);

  const handleKnowledgeFound = useCallback(() => {
    refreshKnowledge();
    tickTrial("note");
  }, [refreshKnowledge, tickTrial]);

  useEffect(() => {
    refreshKnowledge();
  }, [refreshKnowledge]);

  // A correct practice answer (recall evidence) can unlock a district plot.
  useEffect(() => {
    const onRecall = () => refreshKnowledge();
    window.addEventListener("filequest:recall", onRecall);
    return () => window.removeEventListener("filequest:recall", onRecall);
  }, [refreshKnowledge]);

  /** Open the Knowledge Journal at one building's topics (from its display). */
  const openJournalForBuilding = useCallback((regionId: number) => {
    api
      .get_knowledge_display(regionId)
      .then((display) => {
        if (detailRef.current.region.id === regionId) {
          controllerRef.current?.setKnowledgeDisplay(display);
        }
        setOverlay({
          kind: "journal",
          focus: {
            regionId,
            regionName: display.regionName,
            titles: display.slots.map((slot) => slot.title),
          },
        });
      })
      .catch(() => setOverlay({ kind: "journal", focus: null }));
  }, []);

  const closeOverlay = useCallback(() => {
    setOverlay(null);
  }, []);

  const closeSearchChild = useCallback(() => {
    setOverlay((prev) =>
      prev && prev.kind === "search" && prev.child ? { kind: "search", child: null } : prev,
    );
  }, []);

  const pushRecent = useCallback((entry: FsEntry) => {
    setRecent(addRecent(entry));
  }, []);

  const toggleFavourite = useCallback((entry: FsEntry) => {
    setFavourites(toggleFavouriteEntry(entry));
  }, []);

  const saveStateNow = useCallback(() => {
    if (saveTimerRef.current != null) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pos = playerPosRef.current;
    const state = {
      regionId: zoneRef.current.regionId,
      tileX: pos?.tileX ?? null,
      tileY: pos?.tileY ?? null,
      discoveredRegionIds: Array.from(discoveredRef.current),
    };
    void api.save_player_state(state).catch(() => {
      /* persistence is best-effort */
    });
  }, []);

  const scheduleSave = useCallback(() => {
    if (saveTimerRef.current != null) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      saveStateNow();
    }, 1000);
  }, [saveStateNow]);

  const applyOverworld = useCallback(async (keepOverlay = false) => {
    const overworld = prepareOverworld(world.overworld);
    const target: ZoneRef = { kind: "overworld", regionId: overworld.region.id };
    if (!keepOverlay) {
      setActiveObject(null);
      setOverlay(null);
    }
    discoveredRef.current.add(overworld.region.id);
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
    async (regionId: number, keepOverlay = false) => {
      if (travellingRef.current) return;
      travellingRef.current = true;
      setTravelling(true);
      try {
        if (regionId === world.overworld.region.id) {
          await applyOverworld(keepOverlay);
          return;
        }
        if (!keepOverlay) {
          setActiveObject(null);
          setOverlay(null);
        }
        const next = prepareDetail(await api.get_region(regionId));
        const target: ZoneRef = { kind: "region", regionId };
        discoveredRef.current.add(regionId);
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

  const revealInWorld = useCallback(
    async (entryId: number) => {
      const containsEntry = (d: RegionDetail) =>
        d.files.some((f) => f.id === entryId) ||
        d.objects.some((o) => o.linkedEntryId === entryId);
      const highlight = () => controllerRef.current?.highlightEntry?.(entryId) ?? false;
      try {
        if (containsEntry(detailRef.current)) {
          const ok = highlight();
          notify(
            "info",
            ok
              ? "Highlighted in the world."
              : "This item is in the current region, but not placed on its map.",
          );
          return;
        }
        if (containsEntry(world.overworld)) {
          if (detailRef.current.region.id !== world.overworld.region.id) {
            await goToRegion(world.overworld.region.id, true);
          }
          const ok = highlight();
          notify(
            "info",
            ok
              ? "Highlighted at the campus."
              : "This item lives at the campus — check the noticeboard or browser.",
          );
          return;
        }
        for (const region of world.regions) {
          let regionDetail: RegionDetail;
          try {
            regionDetail = await api.get_region(region.id);
          } catch {
            continue;
          }
          if (containsEntry(regionDetail)) {
            if (detailRef.current.region.id !== region.id) {
              await goToRegion(region.id, true);
            }
            const ok = highlight();
            notify(
              "info",
              ok
                ? `Highlighted in ${region.name}.`
                : `Travelled to ${region.name}. This item is not placed on its map.`,
            );
            return;
          }
        }
        notify("info", "This item is not placed on any map yet. You can still preview it.");
      } catch (err) {
        notify("error", errorMessage(err));
      }
    },
    [world, goToRegion, notify],
  );

  const handleEvent = (ev: GameEvent) => {
    switch (ev.type) {
      case "ready":
        break;
      case "interact": {
        const obj = ev.object;
        playSound("select");
        setActiveObject(obj);
        // `open_study_desk` is a v0.2.0 interaction; cast so this switch keeps
        // working even when the shared contracts types lag behind the backend.
        const character = characterKindForObject(obj);
        if (character === "janitor") {
          setOverlay({ kind: "janitor" });
          break;
        }
        if (character === "clerk") {
          setOverlay({ kind: "clerk" });
          break;
        }
        const interaction = obj.interactionType as string;
        switch (interaction) {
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
            setOverlay({ kind: "search", child: null });
            break;
          case "open_assistant":
            setOverlay({ kind: "questmaster" });
            break;
          case "open_collection":
            setOverlay({ kind: "collection", collectionId: obj.collectionId ?? null });
            break;
          case "open_study_desk":
            setOverlay({ kind: "study_desk" });
            break;
          case "open_tutor":
            setOverlay({ kind: "tutor", regionId: obj.regionId });
            break;
          case "open_journal":
            openJournalForBuilding(obj.regionId);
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
        playSound("enter");
        void enterRegionSafe(ev.regionId);
        break;
      case "exit_region":
        if (travellingRef.current) break;
        playSound("exit");
        void goToOverworld();
        break;
      case "zone_changed": {
        setZone(ev.zone);
        discoveredRef.current.add(ev.zone.regionId);
        // Our own setZone calls update zoneRef before switching, so this is only a
        // redundant echo of a transition we already applied.
        if (zoneRef.current.regionId === ev.zone.regionId) {
          zoneRef.current = ev.zone;
          break;
        }
        zoneRef.current = ev.zone;
        if (ev.zone.kind === "overworld") {
          const nextOverworld = prepareOverworld(world.overworld);
          detailRef.current = nextOverworld;
          setDetail(nextOverworld);
        } else {
          api
            .get_region(ev.zone.regionId)
            .then((raw) => {
              const next = prepareDetail(raw);
              detailRef.current = next;
              setDetail(next);
            })
            .catch((err) => notify("error", errorMessage(err)));
        }
        break;
      }
      case "hotkey": {
        if (overlayRef.current) break;
        if (ev.key === "search") setOverlay({ kind: "search", child: null });
        else if (ev.key === "map") setOverlay({ kind: "map" });
        else if (ev.key === "pause") setOverlay({ kind: "pause" });
        break;
      }
      case "player_moved": {
        playerPosRef.current = { tileX: ev.tileX, tileY: ev.tileY };
        discoveredRef.current.add(zoneRef.current.regionId);
        scheduleSave();
        break;
      }
      case "error":
        playSound("error");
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

  // Restore the saved region (and discovered set) when the screen opens.
  useEffect(() => {
    let alive = true;
    api
      .get_player_state()
      .then(async (st) => {
        if (!alive) return;
        for (const id of st.discoveredRegionIds ?? []) discoveredRef.current.add(id);
        if (st.tileX != null && st.tileY != null) {
          playerPosRef.current = { tileX: st.tileX, tileY: st.tileY };
        }
        const wanted = st.regionId ?? null;
        if (wanted != null && wanted !== zoneRef.current.regionId) {
          const known =
            wanted === world.overworld.region.id || world.regions.some((r) => r.id === wanted);
          if (known) await goToRegion(wanted, true);
        }
      })
      .catch(() => {
        /* no saved state yet */
      });
    return () => {
      alive = false;
    };
    // Mount only: the screen remounts for a different world; syncs keep it open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A sync or manual rescan passes a new `world` prop. Refresh the current map
  // in place so the player and any open panel stay where they are.
  const lastWorldRef = useRef(world);
  useEffect(() => {
    if (lastWorldRef.current === world) return;
    lastWorldRef.current = world;
    const current = zoneRef.current;
    if (current.kind === "overworld") {
      const nextOverworld = prepareOverworld(world.overworld);
      detailRef.current = nextOverworld;
      controllerRef.current?.loadDetail(nextOverworld);
      setDetail(nextOverworld);
      return;
    }
    if (!world.regions.some((r) => r.id === current.regionId)) {
      // The region's folder is gone: return to the campus.
      void applyOverworld(true);
      return;
    }
    let alive = true;
    api
      .get_region(current.regionId)
      .then((raw) => {
        if (!alive) return;
        const next = prepareDetail(raw);
        detailRef.current = next;
        controllerRef.current?.loadDetail(next);
        setDetail(next);
      })
      .catch(() => {
        /* keep the current map if the refresh fails */
      });
    return () => {
      alive = false;
    };
  }, [world, applyOverworld]);

  // Persist player state on unmount.
  useEffect(() => {
    return () => {
      saveStateNow();
    };
  }, [saveStateNow]);

  // Refresh AI collections whenever the noticeboard is opened.
  useEffect(() => {
    if (overlay?.kind !== "noticeboard") return;
    let alive = true;
    api
      .get_virtual_collections()
      .then((list) => {
        if (alive) setCollections(list);
      })
      .catch(() => {
        /* collections are optional */
      });
    return () => {
      alive = false;
    };
  }, [overlay?.kind]);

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
        // Only treat Tab as the search hotkey when the game viewport itself has focus.
        // Inside modals/panels or on HUD buttons, let the browser move focus normally.
        const target = e.target as HTMLElement | null;
        const isGameTarget =
          !target ||
          target === document.body ||
          target === document.documentElement ||
          target.tagName === "CANVAS" ||
          Boolean(target.closest?.(".filequest-phaser-root"));
        if (!ov && isGameTarget) e.preventDefault();
        return;
      }
      if (e.key === "Escape") {
        // ModalShell's capture handler owns Escape when a modal is open; this is a fallback.
        if (ov) {
          e.preventDefault();
          if (ov.kind === "search" && ov.child) closeSearchChild();
          else closeOverlay();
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
  }, [closeOverlay, closeSearchChild]);

  const objective = detail.region.isOverworld
    ? "Explore the campus. Step into a building to enter a region, or use the search terminal."
    : detail.region.description;

  // Every building has a resident tutor; the HUD names them so nobody misses one.
  const tutorObject = detail.region.isOverworld
    ? null
    : (detail.objects.find((o) => o.interactionType === "open_tutor") ?? null);
  const tutorName = tutorObject?.name ?? null;

  // What the next knowledge-gated district needs, shown only on the overworld.
  const district = districtProgress(recalledCount);
  const trialStep = trialProgress(trial);

  const promptPrimary = () => {
    if (!activeObject) return null;
    const character = characterKindForObject(activeObject);
    if (character === "janitor") {
      return (
        <button
          type="button"
          className="px-btn px-btn-sm px-btn-primary"
          onClick={() => setOverlay({ kind: "janitor" })}
        >
          Talk to {activeObject.name}
        </button>
      );
    }
    if (character === "clerk") {
      return (
        <button
          type="button"
          className="px-btn px-btn-sm px-btn-primary"
          onClick={() => setOverlay({ kind: "clerk" })}
        >
          Talk to {activeObject.name}
        </button>
      );
    }
    const interaction = activeObject.interactionType as string;
    switch (interaction) {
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
            onClick={() => setOverlay({ kind: "search", child: null })}
          >
            Use terminal
          </button>
        );
      case "open_assistant":
        return (
          <button
            type="button"
            className="px-btn px-btn-sm px-btn-primary"
            onClick={() => setOverlay({ kind: "questmaster" })}
          >
            Talk to {activeObject.name}
          </button>
        );
      case "open_collection":
        return (
          <button
            type="button"
            className="px-btn px-btn-sm px-btn-primary"
            onClick={() =>
              setOverlay({ kind: "collection", collectionId: activeObject.collectionId ?? null })
            }
          >
            Browse collection
          </button>
        );
      case "open_study_desk":
        return (
          <button
            type="button"
            className="px-btn px-btn-sm px-btn-primary"
            onClick={() => setOverlay({ kind: "study_desk" })}
          >
            Open study desk
          </button>
        );
      case "open_tutor":
        return (
          <button
            type="button"
            className="px-btn px-btn-sm px-btn-primary"
            onClick={() => setOverlay({ kind: "tutor", regionId: activeObject.regionId })}
          >
            Study with {activeObject.name}
          </button>
        );
      case "open_journal":
        return (
          <button
            type="button"
            className="px-btn px-btn-sm px-btn-primary"
            onClick={() => openJournalForBuilding(activeObject.regionId)}
          >
            Open journal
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

  const searchChildFile =
    overlay?.kind === "search" && overlay.child?.kind === "file" ? overlay.child : null;
  const searchChildFolder =
    overlay?.kind === "search" && overlay.child?.kind === "folder" ? overlay.child : null;

  return (
    <div className="relative h-full w-full overflow-hidden bg-deep text-parchment">
      {/* Phaser viewport — always mounted, panels overlay it. Zone changes and map
          refreshes are applied imperatively through the controller; the detail
          prop only seeds the initial map. */}
      <div className="absolute inset-0">
        <PhaserGame
          detail={prepareOverworld(world.overworld)}
          onEvent={onEvent}
          controllerRef={controllerRef}
          inputEnabled={overlay == null && !travelling}
        />
      </div>

      {/* Region title card on zone changes */}
      {titleCard && (
        <div
          key={titleCard.id}
          className="region-title-card pointer-events-none absolute inset-x-0 top-[26%] z-30 flex justify-center"
        >
          <div
            className="pixel-frame px-6 py-3 text-center"
            style={{ borderColor: `hsl(${titleCard.hue} 45% 40%)` }}
          >
            <div className="font-pixel text-[8px] uppercase tracking-wider text-ink/75">
              {titleCard.overworld ? "Back on campus" : "Now entering"}
            </div>
            <div className="mt-1.5 font-pixel text-[14px] uppercase leading-relaxed text-ink">
              {titleCard.name}
            </div>
          </div>
        </div>
      )}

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
          {tutorName && (
            <div
              className="tutor-hint mt-2 flex items-center gap-2 border-t border-parchment/15 pt-2 text-[18px] leading-tight text-parchment/85"
              data-testid="tutor-hint"
              title={`${tutorName} teaches from the notes in this building.`}
            >
              <span
                className="shrink-0 font-pixel text-[8px] uppercase tracking-wider text-amber"
                aria-hidden="true"
              >
                TUTOR
              </span>
              <span className="min-w-0 truncate">
                {tutorName} — walk up and press E for a lesson
              </span>
            </div>
          )}
          {detail.region.isOverworld && (
            <div
              className="district-hint mt-2 flex items-center gap-2 border-t border-parchment/15 pt-2 text-[18px] leading-tight text-parchment/85"
              data-testid="district-hint"
              title={district.next?.blurb ?? "All districts are built."}
            >
              <span
                className="district-pip shrink-0 font-pixel text-[8px] uppercase tracking-wider text-amber"
                aria-hidden="true"
              >
                {district.next ? `${district.unlocked}/${district.total}` : "DONE"}
              </span>
              <span className="min-w-0 truncate">{district.hint}</span>
            </div>
          )}
          {detail.region.isOverworld && !trial.done && trialStep.next && (
            <div
              className="trial-hint mt-2 border-t border-parchment/15 pt-2 text-[18px] leading-tight text-parchment/85"
              data-testid="trial-hint"
              title={trialStep.next.hint}
            >
              <div className="flex items-center gap-2">
                <span className="trial-pip shrink-0 font-pixel text-[8px] uppercase tracking-wider text-amber" aria-hidden="true">
                  TRIAL {trialStep.doneCount}/{trialStep.total}
                </span>
                <span className="min-w-0 truncate">
                  Next: {trialStep.next.label}
                </span>
              </div>
              <div className="mt-0.5 text-[17px] leading-tight text-parchment/65">
                {trialStep.next.hint}
              </div>
            </div>
          )}
        </div>
        {travelling && (
          <div className="hud-chip blink-slow w-fit px-2.5 py-1 font-pixel text-[8px] uppercase text-amber">
            Travelling...
          </div>
        )}
      </div>

      {/* Top-right HUD: single menu button (everything else lives inside it) */}
      <div className="absolute right-3 top-3 z-10 flex flex-col items-end gap-2">
        <button
          type="button"
          className="world-hud-btn"
          onClick={() => setOverlay({ kind: "pause" })}
          aria-label="Menu"
        >
          Menu <span className="keycap">Esc</span>
        </button>
        {npcTaskViews.length > 0 && (
          <div className="flex flex-col items-end gap-1" data-testid="npc-tasks">
            {npcTaskViews.map((task) => {
              const def = taskDef(task.id);
              if (!def) return null;
              const working = task.status === "working";
              return (
                <div
                  key={task.id}
                  className="hud-chip px-2.5 py-1 font-pixel text-[8px] uppercase text-amber"
                  title={working ? "Working on it..." : "Report ready — talk to them"}
                >
                  {working ? "⚒ " : "✓ "}
                  {def.title}
                  {working ? ` · ${formatRemaining(task.remainingMs)}` : " · report ready"}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Bottom-center contextual interaction prompt */}
      {activeObject && (
        <div className="fade-up pointer-events-none absolute bottom-4 left-1/2 z-20 w-[min(640px,calc(100vw-2rem))] -translate-x-1/2">
          <div className="pixel-frame pointer-events-auto px-4 py-3">
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <div className="font-pixel text-[8px] uppercase tracking-wider text-ink/75">
                  {activeObject.variant === "derelict"
                    ? "Closed"
                    : characterKindForObject(activeObject) === "janitor"
                      ? "Janitor"
                      : characterKindForObject(activeObject) === "clerk"
                      ? "Clerk"
                      : activeObject.interactionType === "open_file"
                    ? "Book"
                    : activeObject.interactionType === "open_folder"
                      ? activeObject.objectType === "door"
                        ? "Room"
                        : "Shelf"
                      : (activeObject.interactionType as string) === "open_study_desk"
                        ? "Study desk"
                        : (activeObject.interactionType as string) === "open_journal"
                          ? "Journal"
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
                {activeObject.interactionType === "inspect" &&
                  activeObject.variant !== "derelict" && (
                    <span className="text-[18px] leading-tight text-ink/75">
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
        <ModalShell
          label="Search the archive"
          onBackdrop={overlay.child ? closeSearchChild : closeOverlay}
          onEscape={overlay.child ? closeSearchChild : closeOverlay}
        >
          <SearchPalette
            onClose={closeOverlay}
            notify={notify}
            onOpened={pushRecent}
            onRevealInWorld={(entryId) => void revealInWorld(entryId)}
            onViewEntry={(entry) =>
              setOverlay({
                kind: "search",
                child:
                  entry.entryType === "folder"
                    ? { kind: "folder", parentId: entry.id, folderName: entry.name }
                    : { kind: "file", entryId: entry.id },
              })
            }
          />
        </ModalShell>
      )}

      {searchChildFile && (
        <ModalShell
          align="right"
          showBackdrop={false}
          label={`Preview ${searchChildFile.entryId}`}
          onEscape={closeSearchChild}
        >
          <FilePreviewPanel
            entryId={searchChildFile.entryId}
            onClose={closeSearchChild}
            notify={notify}
            onOpened={pushRecent}
            isFavourite={favourites.some((f) => f.id === searchChildFile.entryId)}
            onToggleFavourite={toggleFavourite}
            onStudyChanged={refreshStudy}
            onKnowledgeFound={handleKnowledgeFound}
            onOpenEntry={(entryId) =>
              setOverlay({ kind: "search", child: { kind: "file", entryId } })
            }
            onBrowseFolder={(entry) =>
              setOverlay({
                kind: "search",
                child: { kind: "folder", parentId: entry.id, folderName: entry.name },
              })
            }
          />
        </ModalShell>
      )}

      {searchChildFolder && (
        <ModalShell
          label="Folder browser"
          onBackdrop={closeSearchChild}
          onEscape={closeSearchChild}
        >
          <FolderBrowserPanel
            key={`${searchChildFolder.parentId ?? "root"}:${searchChildFolder.folderName}`}
            rootName={world.rootName}
            startFolderId={searchChildFolder.parentId}
            startFolderName={searchChildFolder.folderName}
            onClose={closeSearchChild}
            notify={notify}
            onOpened={pushRecent}
            recents={recent}
            favourites={favourites}
            onToggleFavourite={toggleFavourite}
            onKnowledgeFound={handleKnowledgeFound}
          />
        </ModalShell>
      )}

      {overlay?.kind === "file" && (
        <ModalShell
          align="right"
          showBackdrop={false}
          label="File preview"
          onEscape={closeOverlay}
        >
          <FilePreviewPanel
            entryId={overlay.entryId}
            onClose={closeOverlay}
            notify={notify}
            onOpened={pushRecent}
            isFavourite={favourites.some((f) => f.id === overlay.entryId)}
            onToggleFavourite={toggleFavourite}
            onStudyChanged={refreshStudy}
            onKnowledgeFound={handleKnowledgeFound}
            onOpenEntry={(entryId) => setOverlay({ kind: "file", entryId })}
            onBrowseFolder={(entry) =>
              setOverlay({ kind: "folder", parentId: entry.id, folderName: entry.name })
            }
          />
        </ModalShell>
      )}

      {overlay?.kind === "folder" && (
        <ModalShell label="Folder browser" onBackdrop={closeOverlay} onEscape={closeOverlay}>
          <FolderBrowserPanel
            key={`${overlay.parentId ?? "root"}:${overlay.folderName}`}
            rootName={world.rootName}
            startFolderId={overlay.parentId}
            startFolderName={overlay.folderName}
            onClose={closeOverlay}
            notify={notify}
            onOpened={pushRecent}
            recents={recent}
            favourites={favourites}
            onToggleFavourite={toggleFavourite}
            onKnowledgeFound={handleKnowledgeFound}
          />
        </ModalShell>
      )}

      {overlay?.kind === "noticeboard" && (
        <ModalShell label="Campus noticeboard" onBackdrop={closeOverlay} onEscape={closeOverlay}>
          <NoticeboardPanel
            world={world}
            recent={recent}
            favourites={favourites}
            collections={collections}
            onOpenCollection={(collectionId) =>
              setOverlay({ kind: "collection", collectionId })
            }
            onClose={closeOverlay}
            notify={notify}
            onOpened={pushRecent}
            onViewEntry={viewEntry}
            onToggleFavourite={toggleFavourite}
          />
        </ModalShell>
      )}

      {overlay?.kind === "journal" && (
        <ModalShell label="Knowledge Journal" onBackdrop={closeOverlay} onEscape={closeOverlay}>
          <KnowledgeJournalPanel
            rootName={world.rootName}
            focus={overlay.focus ?? null}
            onClose={closeOverlay}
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
        <ModalShell onBackdrop={closeOverlay} onEscape={closeOverlay} label="Paused">
          <PauseMenu
            onResume={closeOverlay}
            onClear={onClearIndex}
            onRescan={onRescan}
            onOpenAi={() => setOverlay({ kind: "ai" })}
            onOpenGoogle={() => setOverlay({ kind: "google" })}
            onOpenSearch={() => setOverlay({ kind: "search", child: null })}
            onOpenMap={() => setOverlay({ kind: "map" })}
            onOpenFiles={() =>
              setOverlay({ kind: "folder", parentId: null, folderName: world.rootName })
            }
            onOpenJournal={() => setOverlay({ kind: "journal" })}
            onOpenStudyDesk={() => setOverlay({ kind: "study_desk" })}
            onOpenNoticeboard={() => setOverlay({ kind: "noticeboard" })}
            onReplayTutorial={() => setTutorialOpen(true)}
            onOpenShop={() => setOverlay({ kind: "shop" })}
            onOpenProfile={() => setOverlay({ kind: "profile" })}
            onOpenNote={() => setOverlay({ kind: "note" })}
            onOpenReview={() => setOverlay({ kind: "review" })}
            onOpenData={() => setOverlay({ kind: "data" })}
            reviewDue={countDue()}
            studyOpen={studyOpen}
            journalFound={foundCount}
            questsDone={questsDone}
            questsTotal={quests.length}
            notify={notify}
          />
        </ModalShell>
      )}

      {overlay?.kind === "shop" && (
        <ModalShell label="Village Shop" onBackdrop={closeOverlay} onEscape={closeOverlay}>
          <ShopPanel onClose={closeOverlay} notify={notify} />
        </ModalShell>
      )}

      {overlay?.kind === "profile" && (
        <ModalShell label="Learner Profile" onBackdrop={closeOverlay} onEscape={closeOverlay}>
          <ProfilePanel onClose={closeOverlay} />
        </ModalShell>
      )}

      {overlay?.kind === "data" && (
        <ModalShell label="Your data" onBackdrop={closeOverlay} onEscape={closeOverlay}>
          <YourDataPanel onClose={closeOverlay} />
        </ModalShell>
      )}

      {overlay?.kind === "google" && (
        <ModalShell label="Google (experiment)" onBackdrop={closeOverlay} onEscape={closeOverlay}>
          <GoogleLinkPanel
            onClose={closeOverlay}
            notify={notify}
            onImported={() => {
              void (async () => {
                await onRescan().catch(() => null);
                const ws = await api.get_world_state().catch(() => null);
                if (ws) onWorldChange?.(ws);
              })();
            }}
          />
        </ModalShell>
      )}

      {overlay?.kind === "note" && (
        <ModalShell label="Add a note" onBackdrop={closeOverlay} onEscape={closeOverlay}>
          <NoteCapturePanel
            onClose={closeOverlay}
            notify={notify}
            onSaved={async () => {
              const ws = await api.get_world_state().catch(() => null);
              if (ws) onWorldChange?.(ws);
            }}
            onStartReview={(deckId) => setOverlay({ kind: "review", deckId })}
          />
        </ModalShell>
      )}

      {overlay?.kind === "review" && (
        <ModalShell label="Review cards" onBackdrop={closeOverlay} onEscape={closeOverlay}>
          <ReviewPanel
            onClose={closeOverlay}
            notify={notify}
            initialDeckId={overlay.deckId ?? null}
          />
        </ModalShell>
      )}

      {tutorialOpen && <ArchivistTutorial onFinish={() => setTutorialOpen(false)} />}

      {overlay?.kind === "questmaster" && (
        <QuestMasterDialogue
          onClose={closeOverlay}
          onOpenAssistant={() => setOverlay({ kind: "assistant" })}
          onOpenReview={() => setOverlay({ kind: "review" })}
        />
      )}

      {overlay?.kind === "janitor" && (
        <JanitorDialogue
          world={world}
          onClose={closeOverlay}
          notify={notify}
          onPreviewEntry={(entryId) => setOverlay({ kind: "file", entryId })}
          onTasksChanged={syncNpcTasks}
        />
      )}

      {overlay?.kind === "clerk" && (
        <ClerkDialogue
          world={world}
          onClose={closeOverlay}
          notify={notify}
          onPreviewEntry={(entryId) => setOverlay({ kind: "file", entryId })}
          onOpenSearch={() => setOverlay({ kind: "search", child: null })}
          onStudyChanged={refreshStudy}
          onOpenReview={() => setOverlay({ kind: "review" })}
          onTasksChanged={syncNpcTasks}
        />
      )}

      {overlay?.kind === "ai" && (
        <ModalShell label="AI Settings" onBackdrop={closeOverlay} onEscape={closeOverlay}>
          <AiSettingsPanel onClose={closeOverlay} notify={notify} />
        </ModalShell>
      )}

      {overlay?.kind === "assistant" && (
        <ModalShell label="Archivist Wren" onBackdrop={closeOverlay} onEscape={closeOverlay}>
          <AssistantPanel
            onClose={closeOverlay}
            notify={notify}
            onOpenEntry={(entryId) => setOverlay({ kind: "file", entryId })}
          />
        </ModalShell>
      )}

      {overlay?.kind === "collection" && (
        <ModalShell
          label="Virtual collection"
          onBackdrop={closeOverlay}
          onEscape={closeOverlay}
        >
          <VirtualCollectionPanel
            collectionId={overlay.collectionId}
            onClose={closeOverlay}
            notify={notify}
            onOpened={pushRecent}
            onKnowledgeFound={handleKnowledgeFound}
          />
        </ModalShell>
      )}

      {overlay?.kind === "tutor" && (
        <ModalShell label="Tutor" onBackdrop={closeOverlay} onEscape={closeOverlay}>
          <TutorDialogue
            region={detail.region}
            files={detail.files}
            onClose={closeOverlay}
            onPreviewEntry={(entryId) => setOverlay({ kind: "file", entryId })}
            onOpenStudyScreen={() =>
              setOverlay({ kind: "tutor_study", regionId: overlay.regionId })
            }
          />
        </ModalShell>
      )}

      {overlay?.kind === "tutor_study" && (
        <ModalShell
          label="Study screen"
          onBackdrop={closeOverlay}
          onEscape={closeOverlay}
          widthClass="max-w-[1200px]"
        >
          <TutorStudyScreen
            region={detail.region}
            files={detail.files}
            onClose={closeOverlay}
            onPreviewEntry={(entryId) => setOverlay({ kind: "file", entryId })}
            onOpenReview={(deckId) => setOverlay({ kind: "review", deckId })}
          />
        </ModalShell>
      )}

      {overlay?.kind === "study_desk" && (
        <ModalShell label="Study desk" onBackdrop={closeOverlay} onEscape={closeOverlay}>
          <StudyDeskOverlay
            onClose={closeOverlay}
            onOpenCollection={(collectionId) =>
              setOverlay({ kind: "collection", collectionId })
            }
            onPreviewEntry={(entryId) => setOverlay({ kind: "file", entryId })}
            onOpenSearch={() => setOverlay({ kind: "search", child: null })}
            onOpenAssistant={() => setOverlay({ kind: "assistant" })}
            onStudyChanged={refreshStudy}
          />
        </ModalShell>
      )}
    </div>
  );
}
