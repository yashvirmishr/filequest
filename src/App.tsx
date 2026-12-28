import { useCallback, useEffect, useRef, useState } from "react";
import type { ScreenId, WorldState } from "./contracts/types";
import { GeneratingScreen } from "./components/GeneratingScreen";
import { ScanningScreen } from "./components/ScanningScreen";
import { SelectScreen } from "./components/SelectScreen";
import { Sparkles } from "./components/Sparkles";
import { PixelBook } from "./components/PixelArt";
import { Toasts, type Notify, type ToastItem } from "./components/Toasts";
import { WelcomeScreen } from "./components/WelcomeScreen";
import { WorldScreen } from "./components/WorldScreen";
import { api } from "./lib/api";
import { errorMessage } from "./lib/format";

export default function App() {
  const [booted, setBooted] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);
  const [screen, setScreen] = useState<ScreenId>("welcome");

  const [world, setWorld] = useState<WorldState | null>(null);
  const [persistedWorld, setPersistedWorld] = useState<WorldState | null>(null);
  const [worldRev, setWorldRev] = useState(0);
  const [resumeRegionId, setResumeRegionId] = useState<number | null>(null);
  const [lastRoot, setLastRoot] = useState<string | null>(null);

  const [chosenPath, setChosenPath] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [selectError, setSelectError] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);

  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastSeq = useRef(0);
  const scanRunRef = useRef(0);
  const autoSyncRef = useRef(false);
  const lastAutoSyncRef = useRef(0);
  const currentRegionRef = useRef<number | null>(null);
  const panelOpenRef = useRef(false);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback<Notify>((kind, message) => {
    const id = ++toastSeq.current;
    setToasts((prev) => [...prev.filter((t) => t.message !== message).slice(-3), { id, kind, message }]);
    const ttl = kind === "error" ? 6000 : 3500;
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, ttl);
  }, []);

  // Boot: check for an existing persisted world.
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [ws, last] = await Promise.all([
          api.get_world_state(),
          api.get_last_root().catch(() => null),
        ]);
        if (!alive) return;
        setPersistedWorld(ws);
        setLastRoot(last ?? ws?.rootPath ?? null);
      } catch (err) {
        if (!alive) return;
        setBootError(errorMessage(err));
        notify("error", errorMessage(err));
      } finally {
        if (alive) setBooted(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [notify]);

  const chooseFolder = useCallback(async () => {
    setPicking(true);
    setSelectError(null);
    try {
      const picked = await api.select_root_directory();
      if (picked) {
        setChosenPath(picked);
        setScanError(null);
      }
    } catch (err) {
      const msg = errorMessage(err);
      setSelectError(msg);
      notify("error", msg);
    } finally {
      setPicking(false);
    }
  }, [notify]);

  const startScan = useCallback(
    async (path: string) => {
      const runId = ++scanRunRef.current;
      setScanError(null);
      setChosenPath(path);
      setScreen("scanning");
      try {
        await api.scan_directory(path);
        if (runId !== scanRunRef.current) return;
        const status = await api.get_scan_status().catch(() => null);
        if (runId !== scanRunRef.current) return;
        if (status?.state === "cancelled") {
          setScreen("select");
          return;
        }
        if (status?.state === "error") {
          setScanError(status.message ?? "The scan failed.");
          return;
        }
        const ws = await api.get_world_state();
        if (runId !== scanRunRef.current) return;
        if (!ws) {
          const msg = "The scan finished, but no world was generated. Try scanning again.";
          setScanError(msg);
          notify("error", msg);
          return;
        }
        // A new folder starts fresh: do not resume a region from the old world.
        setResumeRegionId(null);
        setWorld(ws);
        setPersistedWorld(ws);
        setLastRoot(path);
        setScreen("generating");
      } catch (err) {
        if (runId !== scanRunRef.current) return;
        const msg = errorMessage(err);
        setScanError(msg);
        notify("error", msg);
      }
    },
    [notify],
  );

  const cancelScan = useCallback(async () => {
    scanRunRef.current++;
    try {
      await api.cancel_scan();
    } catch (err) {
      notify("error", errorMessage(err));
    }
    setScanError(null);
    setScreen("select");
  }, [notify]);

  // Incremental rescan: pick up added/changed/removed files and refresh the
  // world view in place.
  const rescanWorld = useCallback(async () => {
    const summary = await api.rescan_directory();
    const ws = await api.get_world_state();
    if (ws) {
      setWorld(ws);
      setPersistedWorld(ws);
      setWorldRev((v) => v + 1);
    }
    return summary;
  }, []);

  // World screen tells us where the player is and if a panel is open, so a
  // rebuild can return to the same region and never interrupts a panel.
  const handleSessionChange = useCallback(
    (session: { regionId: number; panelOpen: boolean }) => {
      currentRegionRef.current = session.regionId;
      panelOpenRef.current = session.panelOpen;
    },
    [],
  );

  const clearIndex = useCallback(async () => {
    const previousRoot = lastRoot ?? chosenPath ?? null;
    try {
      await api.clear_index();
    } catch (err) {
      const msg = errorMessage(err);
      notify("error", msg);
      throw err;
    }
    const retainedRoot = (await api.get_last_root().catch(() => null)) ?? previousRoot;
    setResumeRegionId(null);
    setWorld(null);
    setPersistedWorld(null);
    // Keep the last folder around so "Change folder" lands on Select prefilled.
    setLastRoot(retainedRoot);
    setChosenPath(retainedRoot);
    setScanError(null);
    setSelectError(null);
    setScreen("select");
    notify("success", "Index cleared. Your files are untouched.");
  }, [chosenPath, lastRoot, notify]);

  // Automatic change detection: quietly rescan when the window is focused again
  // (or every two minutes) and refresh the world only when files changed.
  useEffect(() => {
    if (screen !== "world" || !world) return;
    const MIN_INTERVAL_MS = 30_000;

    const runAutoSync = async () => {
      if (autoSyncRef.current || document.visibilityState === "hidden") return;
      // Do not rebuild the world under an open panel or sub-panel.
      if (panelOpenRef.current) return;
      const now = Date.now();
      if (now - lastAutoSyncRef.current < MIN_INTERVAL_MS) return;
      lastAutoSyncRef.current = now;
      autoSyncRef.current = true;
      try {
        const summary = await api.rescan_directory();
        const changed =
          (summary.added ?? 0) + (summary.updated ?? 0) + (summary.removed ?? 0);
        if (changed === 0) return;
        const ws = await api.get_world_state();
        if (!ws) return;
        // Remember the region before the rebuild so the player stays there.
        setResumeRegionId(currentRegionRef.current);
        setWorld(ws);
        setPersistedWorld(ws);
        setWorldRev((v) => v + 1);
        notify(
          "info",
          `Synced changes: ${summary.added ?? 0} added, ${summary.updated ?? 0} changed, ${summary.removed ?? 0} removed.`,
        );
      } catch {
        // A manual scan may be running; the next focus will try again.
      } finally {
        autoSyncRef.current = false;
      }
    };

    const onFocus = () => void runAutoSync();
    const onVisibility = () => {
      if (document.visibilityState === "visible") void runAutoSync();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    const timer = window.setInterval(() => void runAutoSync(), 120_000);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearInterval(timer);
    };
  }, [screen, world, notify]);

  if (!booted) {
    return (
      <div className="screen-bg scanlines vignette relative flex h-full w-full items-center justify-center overflow-hidden">
        <Sparkles />
        <div className="fade-up relative z-10 flex flex-col items-center gap-5">
          <div className="title-float">
            <PixelBook pixel={6} />
          </div>
          <div className="pixel-logo text-[28px]">FileQuest</div>
          <div className="font-pixel text-[9px] uppercase tracking-widest text-amber blink-slow">
            Loading your world...
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="scanlines vignette relative h-full w-full overflow-hidden bg-deep text-parchment">
      {screen === "welcome" && (
        <WelcomeScreen
          persistedWorld={persistedWorld}
          lastRoot={lastRoot}
          bootError={bootError}
          onContinue={() => {
            if (persistedWorld) {
              setWorld(persistedWorld);
              setScreen("world");
            }
          }}
          onCreate={() => {
            setSelectError(null);
            setScanError(null);
            setScreen("select");
          }}
        />
      )}

      {screen === "select" && (
        <SelectScreen
          chosenPath={chosenPath}
          lastRoot={lastRoot}
          picking={picking}
          error={selectError}
          onChoose={() => void chooseFolder()}
          onUseLastRoot={() => {
            if (lastRoot) setChosenPath(lastRoot);
          }}
          onScan={() => {
            if (chosenPath) void startScan(chosenPath);
          }}
          onBack={() => setScreen("welcome")}
        />
      )}

      {screen === "scanning" && (
        <ScanningScreen
          rootPath={chosenPath ?? ""}
          error={scanError}
          onCancel={() => void cancelScan()}
          onRetry={() => {
            if (chosenPath) void startScan(chosenPath);
          }}
          onBack={() => void cancelScan()}
        />
      )}

      {screen === "generating" && world && (
        <GeneratingScreen world={world} onEnter={() => setScreen("world")} />
      )}

      {screen === "world" && world && (
        <WorldScreen
          key={`${world.rootPath}:${world.seed}:${worldRev}`}
          world={world}
          onClearIndex={clearIndex}
          onRescan={rescanWorld}
          notify={notify}
          initialRegionId={resumeRegionId}
          onSessionChange={handleSessionChange}
        />
      )}

      <Toasts toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
