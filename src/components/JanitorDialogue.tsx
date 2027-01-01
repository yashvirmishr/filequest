import { useEffect, useMemo, useState } from "react";
import type { WorldState } from "../contracts/types";
import {
  claimTask,
  formatRemaining,
  loadTasks,
  startTask,
  taskDef,
  tasksForNpc,
  viewTasks,
  type NpcTask,
} from "../lib/npcTasks";
import { api } from "../lib/api";
import { loadAllEntries } from "../lib/catalog";
import { errorMessage, formatBytes } from "../lib/format";
import {
  CLUTTER_LABEL,
  buildTidyPlan,
  loadJanitorHandled,
  nextUnhandledItem,
  setClutterHandled,
  summarizeTidyPlan,
  type ClutterItem,
  type HandledMap,
} from "../lib/janitor";
import { useTypewriter } from "./useTypewriter";
import { type Notify } from "./Toasts";

/**
 * Undertale-style Janitor conversation: walks the player through a read-only
 * tidy-up plan. He never deletes or moves files — items can be marked handled
 * (persisted in localStorage) or opened in the read-only file preview.
 */
export function JanitorDialogue({
  world,
  onClose,
  onPreviewEntry,
  notify,
  onTasksChanged,
}: {
  world: WorldState;
  onClose: () => void;
  onPreviewEntry: (entryId: number) => void;
  notify: Notify;
  onTasksChanged?: () => void;
}) {
  const [items, setItems] = useState<ClutterItem[]>([]);
  const [handled, setHandled] = useState<HandledMap>(() => loadJanitorHandled());
  const [tasks, setTasks] = useState<NpcTask[]>(() => loadTasks());
  const [now, setNow] = useState(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [phase, setPhase] = useState<"talk" | "plan" | "done">("talk");
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const janitorTasks = viewTasks(tasks, now).filter((task) => task.npc === "janitor");
  const readyTask = janitorTasks.find((task) => task.status === "ready") ?? null;
  const workingTask = janitorTasks.find((task) => task.status === "working") ?? null;

  const sendToWork = (defId: string, units: number) => {
    const next = startTask(tasks, defId, units, Date.now());
    setTasks(next);
    onTasksChanged?.();
    notify("info", `Juniper is off to work: ${taskDef(defId)?.title ?? defId}`);
  };

  const takeReport = (defId: string) => {
    const next = claimTask(tasks, defId);
    setTasks(next);
    onTasksChanged?.();
  };

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const [entries, duplicates] = await Promise.all([
          loadAllEntries(),
          api.find_duplicates().catch(() => []),
        ]);
        // Include any root files the world state already knows about.
        const known = new Map<number, (typeof entries)[number]>();
        for (const entry of [...entries, ...world.rootFiles]) known.set(entry.id, entry);
        const plan = buildTidyPlan({
          entries: [...known.values()],
          duplicates,
          now: Date.now(),
        });
        if (!alive) return;
        setItems(plan);
        setCurrentId(plan[0]?.id ?? null);
      } catch (err) {
        if (alive) setError(errorMessage(err));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [attempt, world.rootFiles]);

  const summary = useMemo(() => summarizeTidyPlan(items, handled), [items, handled]);
  const currentIndex = currentId
    ? items.findIndex((item) => item.id === currentId)
    : -1;
  const current = currentIndex >= 0 ? items[currentIndex] : null;
  const worst = useMemo(() => nextUnhandledItem(items, handled), [items, handled]);

  const greeting =
    summary.total === 0
      ? "* Spotless! No duplicates, dusty old notes, huge files or empty folders. I'll just sweep the plaza."
      : `* Ah, hello there. I keep the library tidy — and I never touch a single file myself.\n* I found ${summary.total} bit${summary.total === 1 ? "" : "s"} of clutter. Shall we walk through the tidy-up plan?`;
  const typedGreeting = useTypewriter(greeting);
  const typedDetail = useTypewriter(current ? current.detail : "");

  const goToItem = (id: string | null) => {
    setCurrentId(id);
    setMessage(null);
  };

  const toggleHandled = (item: ClutterItem) => {
    const nextHandled = handled[item.id] != null;
    const nextMap = setClutterHandled(handled, item.id, !nextHandled);
    setHandled(nextMap);
    if (!nextHandled) {
      const next = nextUnhandledItem(items, nextMap, item.id);
      if (next) {
        setCurrentId(next.id);
        setMessage(`Handled: ${item.title}`);
      } else {
        setPhase("done");
        setMessage(null);
      }
    } else {
      setMessage(`Marked as still open: ${item.title}`);
    }
  };

  const stepItem = (direction: -1 | 1) => {
    if (items.length === 0) return;
    const idx = currentIndex >= 0 ? currentIndex : 0;
    const nextIdx = (idx + direction + items.length) % items.length;
    goToItem(items[nextIdx].id);
  };

  const preview = (item: ClutterItem) => {
    if (item.previewEntryId == null) {
      notify("info", "This one is a folder, so there is no file to preview.");
      return;
    }
    onPreviewEntry(item.previewEntryId);
  };

  const kindBadge = (item: ClutterItem) => (
    <span
      className="kind-badge"
      style={{
        background:
          item.kind === "duplicate"
            ? "#7d5aa8"
            : item.kind === "huge"
              ? "#c65b6e"
              : item.kind === "stale"
                ? "#e08a3c"
                : "#6b9e5e",
        color: item.kind === "stale" ? "#1b1420" : "#f4e4c1",
      }}
    >
      {CLUTTER_LABEL[item.kind]}
    </span>
  );

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end justify-center bg-[#0a0610]/70 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Janitor Juniper"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="qm-box w-[min(880px,100%)]">
        <div className="flex items-start gap-4">
          <div className="qm-avatar qm-avatar-janitor" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-3">
              <div className="font-pixel text-[9px] uppercase tracking-[0.2em] text-[#ffe066]">
                Janitor Juniper
              </div>
              <div className="font-pixel text-[8px] uppercase text-[#ffe066]">
                ✦ {summary.handled}/{summary.total} tidied
              </div>
            </div>

            {loading && (
              <p className="qm-text mt-2">* Sweeping the plaza and sorting the clutter...</p>
            )}

            {!loading && error && (
              <div className="mt-2">
                <p className="qm-text text-[#ff8e9e]">
                  * My broom got stuck: {error}
                </p>
                <div className="mt-3 flex gap-2">
                  <button type="button" className="qm-btn" onClick={() => setAttempt((n) => n + 1)}>
                    Try again
                  </button>
                </div>
              </div>
            )}

            {!loading && !error && phase === "talk" && readyTask && (
              <div className="mt-2 border-2 border-[#9ee37d55] px-3 py-2">
                <div className="font-pixel text-[8px] uppercase tracking-wider text-[#9ee37d]">
                  Report ready
                </div>
                <p className="qm-text">{taskDef(readyTask.id)?.done}</p>
                <div className="mt-2">
                  <button
                    type="button"
                    className="qm-btn qm-btn-primary"
                    onClick={() => takeReport(readyTask.id)}
                  >
                    Got it
                  </button>
                </div>
              </div>
            )}

            {!loading && !error && phase === "talk" && (
              <>
                <p className="qm-text mt-2">{typedGreeting}</p>
                <p className="mt-2 text-[17px] leading-tight text-[#9a8fa4]">
                  Read-only safety: I only point things out. You decide what to keep,
                  move or delete — FileQuest never touches your files.
                </p>
                {summary.total > 0 && (
                  <div className="qm-choices mt-3">
                    <button
                      type="button"
                      className="qm-choice"
                      onClick={() => {
                        setPhase("plan");
                        setMessage(null);
                      }}
                    >
                      <span className="qm-heart">♥</span>
                      <span>
                        <span className="font-pixel text-[9px] uppercase">
                          1. Walk me through the tidy-up plan
                        </span>
                        <span className="block text-[18px] leading-tight text-[#d8d0e0]">
                          {summary.remaining} open · {summary.handled} handled · about{" "}
                          {formatBytes(summary.reclaimableBytes)} reclaimable
                        </span>
                      </span>
                    </button>
                    {worst?.previewEntryId != null && (
                      <button
                        type="button"
                        className="qm-choice"
                        onClick={() => onPreviewEntry(worst.previewEntryId as number)}
                      >
                        <span className="qm-heart">*</span>
                        <span>
                          <span className="font-pixel text-[9px] uppercase">
                            2. Preview the worst offender
                          </span>
                          <span className="block text-[18px] leading-tight text-[#d8d0e0]">
                            {worst.title}
                          </span>
                        </span>
                      </button>
                    )}
                  </div>
                )}
                {summary.total > 0 && (
                  <div className="mt-3 flex flex-wrap gap-2 text-[17px] text-[#cfc8d6]">
                    <span>Duplicates: {summary.duplicateCount}</span>
                    <span>· Old notes: {summary.staleCount}</span>
                    <span>· Huge files: {summary.hugeCount}</span>
                    <span>· Empty folders: {summary.emptyCount}</span>
                  </div>
                )}

                {workingTask ? (
                  <p className="mt-3 font-pixel text-[9px] uppercase text-[#ffe066]">
                    ⚒ Working: {taskDef(workingTask.id)?.title} ·{" "}
                    {formatRemaining(workingTask.remainingMs)}
                  </p>
                ) : (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {tasksForNpc("janitor").map((def) => (
                      <button
                        key={def.id}
                        type="button"
                        className="qm-btn"
                        onClick={() => sendToWork(def.id, summary.total)}
                      >
                        ⚒ Hand Juniper the job: {def.title.toLowerCase()}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}

            {!loading && !error && phase === "plan" && current && (
              <div className="mt-2">
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <span className="font-pixel text-[8px] uppercase tracking-wider text-[#9a8fa4]">
                    Step {currentIndex + 1} of {items.length}
                  </span>
                  {kindBadge(current)}
                  <span className="font-pixel text-[8px] uppercase text-[#9a8fa4]">
                    {handled[current.id] != null ? "✓ handled" : "open"}
                  </span>
                </div>
                <div className="border-2 border-[#ffffff40] px-3 py-2">
                  <div className="font-pixel text-[10px] uppercase leading-relaxed text-[#ffffff]">
                    {current.title}
                  </div>
                  <p className="qm-text mt-1">{typedDetail}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    {current.previewEntryId != null && (
                      <button
                        type="button"
                        className="qm-btn"
                        onClick={() => preview(current)}
                      >
                        Open preview
                      </button>
                    )}
                    <button
                      type="button"
                      className="qm-btn qm-btn-primary"
                      onClick={() => toggleHandled(current)}
                    >
                      {handled[current.id] != null ? "Mark as open" : "Mark handled"}
                    </button>
                    <button type="button" className="qm-btn" onClick={() => stepItem(-1)}>
                      Previous
                    </button>
                    <button type="button" className="qm-btn" onClick={() => stepItem(1)}>
                      Next
                    </button>
                    <button
                      type="button"
                      className="qm-btn"
                      onClick={() => {
                        setPhase("talk");
                        setMessage(null);
                      }}
                    >
                      Plan summary
                    </button>
                  </div>
                </div>
              </div>
            )}

            {!loading && !error && phase === "done" && (
              <div className="mt-2">
                <p className="qm-text">
                  * All tidy! You worked through {summary.total} item
                  {summary.total === 1 ? "" : "s"} — and not a single file was
                  deleted or moved. That part stays in your hands.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="qm-btn"
                    onClick={() => {
                      setPhase("plan");
                      setCurrentId(items[0]?.id ?? null);
                      setMessage(null);
                    }}
                  >
                    Review the plan
                  </button>
                  <button
                    type="button"
                    className="qm-btn"
                    onClick={() => {
                      setPhase("talk");
                      setMessage(null);
                    }}
                  >
                    Back to the start
                  </button>
                </div>
              </div>
            )}

            {message && (
              <div className="mt-2 font-pixel text-[9px] uppercase text-[#9ee37d]">
                * {message}
              </div>
            )}
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[17px] leading-tight text-[#9a8fa4]">
            Nothing here changes your files.
          </span>
          <button type="button" className="qm-btn qm-btn-primary" onClick={onClose}>
            Leave
          </button>
        </div>
      </div>
    </div>
  );
}
