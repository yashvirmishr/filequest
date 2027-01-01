import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  FsEntry,
  StudyItem,
  VirtualCollection,
  WorldState,
} from "../contracts/types";
import { api } from "../lib/api";
import { loadAllEntries } from "../lib/catalog";
import { buildClerkSuggestions, type ClerkSuggestion } from "../lib/clerk";
import { countDue } from "../lib/review";
import { errorMessage } from "../lib/format";
import { loadQuestmasterState } from "../lib/questmaster";
import { loadQuestState } from "../lib/quests";
import { loadRecents } from "../lib/storage";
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
import { useTypewriter } from "./useTypewriter";
import { type Notify } from "./Toasts";

const SUGGESTION_KIND_LABEL: Record<ClerkSuggestion["kind"], string> = {
  review: "DUE REVIEW",
  quest: "QUEST",
  continue: "STUDY LIST",
  collection: "TOPIC",
  recent: "RECENT",
  unread: "LIBRARY",
};

/**
 * Undertale-style Clerk conversation: suggests what to study next from the
 * study list, collections, recents and quest state. Can add a suggested file
 * to the study list through the same API the preview uses, preview it, or
 * point it out in search.
 */
export function ClerkDialogue({
  world,
  onClose,
  onPreviewEntry,
  onOpenSearch,
  onStudyChanged,
  onOpenReview,
  notify,
  onTasksChanged,
}: {
  world: WorldState;
  onClose: () => void;
  onPreviewEntry: (entryId: number) => void;
  onOpenSearch?: (entry: FsEntry | null) => void;
  onStudyChanged?: () => void;
  /** Open the Review cards panel from the due-review suggestion. */
  onOpenReview?: () => void;
  notify: Notify;
  onTasksChanged?: () => void;
}) {
  const [studyItems, setStudyItems] = useState<StudyItem[]>([]);
  const [collections, setCollections] = useState<VirtualCollection[]>([]);
  const [catalog, setCatalog] = useState<FsEntry[]>([]);
  const [recents, setRecents] = useState<FsEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [tasks, setTasks] = useState<NpcTask[]>(() => loadTasks());
  const [now, setNow] = useState(() => Date.now());
  const [phase, setPhase] = useState<"list" | "detail">("list");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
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

  const clerkTasks = viewTasks(tasks, now).filter((task) => task.npc === "clerk");
  const readyTask = clerkTasks.find((task) => task.status === "ready") ?? null;
  const workingTask = clerkTasks.find((task) => task.status === "working") ?? null;

  const sendToWork = (defId: string, units: number) => {
    const next = startTask(tasks, defId, units, Date.now());
    setTasks(next);
    onTasksChanged?.();
    notify("info", `Quill is off to work: ${taskDef(defId)?.title ?? defId}`);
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
        const [items, colls, entries] = await Promise.all([
          api.list_study_items(),
          api.get_virtual_collections().catch(() => []),
          loadAllEntries().catch(() => []),
        ]);
        if (!alive) return;
        const known = new Map<number, FsEntry>();
        for (const entry of [...entries, ...world.rootFiles]) known.set(entry.id, entry);
        for (const item of items) known.set(item.entryId, item.entry);
        const recentList = loadRecents();
        for (const entry of recentList) known.set(entry.id, entry);
        setStudyItems(items);
        setCollections(colls);
        setRecents(recentList);
        setCatalog([...known.values()]);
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

  const suggestions = useMemo(
    () =>
      buildClerkSuggestions({
        studyItems,
        collections,
        recents,
        catalog,
        questmaster: loadQuestmasterState(),
        daily: loadQuestState(),
        dueReviews: countDue(),
        limit: 4,
      }),
    [studyItems, collections, recents, catalog],
  );

  const openCount = studyItems.filter((item) => item.status !== "done").length;
  const selected = selectedId
    ? suggestions.find((s) => s.id === selectedId) ?? null
    : null;
  const selectedEntry = selected?.entry ?? null;

  const greeting =
    studyItems.length === 0 && collections.length === 0 && catalog.length === 0
      ? "* A quiet desk. Once your library has notes, I'll know exactly what to put in front of you."
      : "* Welcome! I keep things in order around here. Here is what I would pick up next.";
  const typedGreeting = useTypewriter(greeting);
  const detailLine = selected
    ? `* ${selected.title}. ${selected.reason}`
    : "";
  const typedDetail = useTypewriter(detailLine);

  const addToStudy = useCallback(
    async (entry: FsEntry) => {
      setBusy(true);
      setMessage(null);
      try {
        const item = await api.set_study_item(entry.id, "todo");
        setStudyItems((prev) => {
          const rest = prev.filter((existing) => existing.entryId !== entry.id);
          return [item, ...rest];
        });
        onStudyChanged?.();
        notify("success", `Added ${entry.name} to your study list.`);
        setMessage(`Added ${entry.name} to your study list.`);
      } catch (err) {
        notify("error", errorMessage(err));
        setMessage(errorMessage(err));
      } finally {
        setBusy(false);
      }
    },
    [notify, onStudyChanged],
  );

  const pointInSearch = (entry: FsEntry | null) => {
    if (entry) {
      notify("info", `Search is open — look for “${entry.name}”.`);
    }
    onOpenSearch?.(entry);
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end justify-center bg-[#0a0610]/70 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Clerk Quill"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="qm-box w-[min(880px,100%)]">
        <div className="flex items-start gap-4">
          <div className="qm-avatar qm-avatar-clerk" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-3">
              <div className="font-pixel text-[9px] uppercase tracking-[0.2em] text-[#ffe066]">
                Clerk Quill
              </div>
              <div className="font-pixel text-[8px] uppercase text-[#ffe066]">
                ✦ {openCount} open on study list
              </div>
            </div>

            {loading && (
              <p className="qm-text mt-2">* Straightening the stacks and checking your list...</p>
            )}

            {!loading && error && (
              <div className="mt-2">
                <p className="qm-text text-[#ff8e9e]">
                  * A ledger fell on my foot: {error}
                </p>
                <div className="mt-3 flex gap-2">
                  <button type="button" className="qm-btn" onClick={() => setAttempt((n) => n + 1)}>
                    Try again
                  </button>
                </div>
              </div>
            )}

            {!loading && !error && readyTask && (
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

            {!loading && !error && phase === "list" && (
              <>
                <p className="qm-text mt-2">{typedGreeting}</p>
                <div className="qm-choices mt-3">
                  {suggestions.map((suggestion, i) => (
                    <button
                      key={suggestion.id}
                      type="button"
                      className="qm-choice"
                      onClick={() => {
                        setSelectedId(suggestion.id);
                        setPhase("detail");
                        setMessage(null);
                      }}
                    >
                      <span className="qm-heart">♥</span>
                      <span className="min-w-0">
                        <span className="font-pixel text-[9px] uppercase">
                          {i + 1}. {suggestion.title}
                        </span>
                        <span className="block text-[18px] leading-tight text-[#d8d0e0]">
                          {suggestion.reason}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
                {workingTask ? (
                  <p className="mt-3 font-pixel text-[9px] uppercase text-[#ffe066]">
                    ⚒ Working: {taskDef(workingTask.id)?.title} ·{" "}
                    {formatRemaining(workingTask.remainingMs)}
                  </p>
                ) : (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {tasksForNpc("clerk").map((def) => (
                      <button
                        key={def.id}
                        type="button"
                        className="qm-btn"
                        onClick={() => sendToWork(def.id, openCount)}
                      >
                        ⚒ Hand Quill the job: {def.title.toLowerCase()}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}

            {!loading && !error && phase === "detail" && selected && (
              <div className="mt-2">
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <span
                    className="kind-badge"
                    style={{
                      background:
                        selected.kind === "quest"
                          ? "#c65b6e"
                          : selected.kind === "collection"
                            ? "#3f6c8e"
                            : selected.kind === "recent"
                              ? "#e08a3c"
                              : "#6b9e5e",
                      color: selected.kind === "recent" ? "#1b1420" : "#f4e4c1",
                    }}
                  >
                    {SUGGESTION_KIND_LABEL[selected.kind]}
                  </span>
                  {selectedEntry && (
                    <span className="text-[17px] leading-tight text-[#9a8fa4]">
                      {selectedEntry.relativePath || selectedEntry.name}
                    </span>
                  )}
                </div>
                <p className="qm-text">{typedDetail}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {selectedEntry && !selected.alreadyStudied && (
                    <button
                      type="button"
                      className="qm-btn qm-btn-primary"
                      disabled={busy}
                      onClick={() => void addToStudy(selectedEntry)}
                    >
                      {busy ? "Adding..." : "Add to study list"}
                    </button>
                  )}
                  {selectedEntry && selected.alreadyStudied && (
                    <span className="font-pixel text-[8px] uppercase text-[#9ee37d]">
                      ✓ Already on your study list
                    </span>
                  )}
                  {selectedEntry && (
                    <>
                      <button
                        type="button"
                        className="qm-btn"
                        onClick={() => onPreviewEntry(selectedEntry.id)}
                      >
                        Preview note
                      </button>
                      <button
                        type="button"
                        className="qm-btn"
                        onClick={() => pointInSearch(selectedEntry)}
                      >
                        Find in search
                      </button>
                    </>
                  )}
                  {selected?.action === "review" && onOpenReview && (
                    <button
                      type="button"
                      className="qm-btn qm-btn-primary"
                      onClick={onOpenReview}
                    >
                      Open review cards
                    </button>
                  )}
                  {!selectedEntry && selected?.action !== "review" && (
                    <button
                      type="button"
                      className="qm-btn qm-btn-primary"
                      onClick={() => pointInSearch(null)}
                    >
                      Open search
                    </button>
                  )}
                  <button
                    type="button"
                    className="qm-btn"
                    onClick={() => {
                      setPhase("list");
                      setMessage(null);
                    }}
                  >
                    Back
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
            Organization only — your files stay put.
          </span>
          <button type="button" className="qm-btn qm-btn-primary" onClick={onClose}>
            Leave
          </button>
        </div>
      </div>
    </div>
  );
}
