import { useEffect, useState } from "react";
import type { FsEntry, StudyItem, StudyStatus, VirtualCollection } from "../../contracts/types";
import { api } from "../../lib/api";
import { errorMessage, formatBytes, formatDate } from "../../lib/format";
import { recordQuestEvent } from "../../lib/quests";
import { loadRecents } from "../../lib/storage";
import { PanelFrame } from "../PanelFrame";
import { ErrorBanner, LoadingRow } from "../Toasts";
import { StudyPractice } from "./StudyPractice";

/**
 * World-styled focused study workspace opened by the `study_desk` object.
 * Shows real data only: virtual collection "topics" and locally recorded
 * recent documents, plus quick jumps to search / the Archivist.
 */
export function StudyDeskOverlay({
  onClose,
  onOpenCollection,
  onPreviewEntry,
  onOpenSearch,
  onOpenAssistant,
  onStudyChanged,
}: {
  onClose: () => void;
  onOpenCollection: (collectionId: number) => void;
  onPreviewEntry: (entryId: number) => void;
  onOpenSearch: () => void;
  onOpenAssistant: () => void;
  /** Called after the study list changes so the world HUD can refresh its count. */
  onStudyChanged?: () => void;
}) {
  const [items, setItems] = useState<StudyItem[]>([]);
  const [itemsLoading, setItemsLoading] = useState(true);
  const [itemsError, setItemsError] = useState<string | null>(null);
  const [itemsAttempt, setItemsAttempt] = useState(0);
  const [busyEntryId, setBusyEntryId] = useState<number | null>(null);
  const [tab, setTab] = useState<"desk" | "cards" | "quiz">("desk");

  useEffect(() => {
    let alive = true;
    setItemsLoading(true);
    setItemsError(null);
    api
      .list_study_items()
      .then((list) => {
        if (alive) setItems(list);
      })
      .catch((err) => {
        if (alive) setItemsError(errorMessage(err));
      })
      .finally(() => {
        if (alive) setItemsLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [itemsAttempt]);

  const nextStatusFor = (status: StudyStatus): StudyStatus =>
    status === "todo" ? "doing" : status === "doing" ? "done" : "todo";

  const advanceItem = async (item: StudyItem): Promise<void> => {
    setBusyEntryId(item.entryId);
    const nextStatus = nextStatusFor(item.status);
    try {
      await api.set_study_item(item.entryId, nextStatus, null);
      if (nextStatus === "done") {
        recordQuestEvent({ type: "study_done", entryId: item.entryId });
      }
      setItemsAttempt((n) => n + 1);
      onStudyChanged?.();
    } catch (err) {
      setItemsError(errorMessage(err));
    } finally {
      setBusyEntryId(null);
    }
  };

  const openCount = items.filter((i) => i.status !== "done").length;
  const doneCount = items.filter((i) => i.status === "done").length;
  const [collections, setCollections] = useState<VirtualCollection[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [recent, setRecent] = useState<FsEntry[]>(() =>
    loadRecents().filter((entry) => entry.entryType === "file"),
  );

  useEffect(() => {
    setRecent(loadRecents().filter((entry) => entry.entryType === "file"));
  }, []);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    api
      .get_virtual_collections()
      .then((list) => {
        if (alive) setCollections(list);
      })
      .catch((err) => {
        if (alive) setError(errorMessage(err));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [attempt]);

  return (
    <PanelFrame
      title="Study Desk"
      eyebrow="Revision workspace"
      onClose={onClose}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2 text-[18px] text-ink/75">
          <span>
            {recent.length} recent document{recent.length === 1 ? "" : "s"} ·{" "}
            {collections.length} topic{collections.length === 1 ? "" : "s"}
          </span>
          <span>Esc closes the desk</span>
        </div>
      }
    >
      <div
        className="mb-4 flex flex-wrap items-center gap-2"
        role="group"
        aria-label="Study desk views"
      >
        {(
          [
            ["desk", "Desk"],
            ["cards", "Flashcards"],
            ["quiz", "Quiz"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`border-[3px] px-3 py-1.5 font-pixel text-[9px] uppercase leading-none ${
              tab === id
                ? "border-ink bg-amber text-deep"
                : "border-ink/40 bg-ink/5 text-ink/85 hover:bg-amber/20"
            }`}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "desk" && (
      <div className="space-y-5">
        <section aria-labelledby="study-list-heading">
          <div className="mb-2 flex items-baseline justify-between gap-2">
            <h3
              id="study-list-heading"
              className="font-pixel text-[10px] uppercase leading-relaxed text-ink"
            >
              Study list
            </h3>
            <span className="text-[17px] text-ink/65">
              {openCount} to go · {doneCount} done
            </span>
          </div>

          {itemsLoading && <LoadingRow label="Opening your study list..." />}

          {!itemsLoading && itemsError && (
            <ErrorBanner message={itemsError} onRetry={() => setItemsAttempt((n) => n + 1)} />
          )}

          {!itemsLoading && !itemsError && items.length === 0 && (
            <div className="pixel-inset p-4 text-[19px] leading-tight text-ink/75">
              Your study list is empty. Open any book or preview a file and choose
              <span className="font-semibold"> Add to study list</span> to queue it here.
            </div>
          )}

          {!itemsLoading && !itemsError && items.length > 0 && (
            <div className="pixel-scroll max-h-[30vh] space-y-1.5 overflow-y-auto pr-1">
              {items.map((item) => (
                <div
                  key={item.entryId}
                  className="flex items-center gap-2 border-[3px] border-transparent bg-ink/[0.04] px-2.5 py-2"
                >
                  <button
                    type="button"
                    className="min-w-0 flex-1 text-left hover:text-ink focus-visible:outline-none"
                    aria-label={`Preview ${item.entry.name}`}
                    onClick={() => onPreviewEntry(item.entryId)}
                  >
                    <span className="block truncate font-pixel text-[10px] leading-relaxed text-ink">
                      {item.entry.name}
                    </span>
                    <span className="block truncate text-[18px] leading-tight text-ink/75">
                      {item.entry.relativePath || item.entry.name}
                      {item.note ? ` · ${item.note}` : ""}
                    </span>
                  </button>
                  <span
                    className="shrink-0 border-2 border-ink/40 px-1.5 py-0.5 font-pixel text-[8px] uppercase text-ink/80"
                  >
                    {item.status === "todo" ? "To study" : item.status === "doing" ? "Studying" : "Done"}
                  </span>
                  <button
                    type="button"
                    className="px-btn px-btn-xs shrink-0"
                    disabled={busyEntryId === item.entryId}
                    onClick={() => void advanceItem(item)}
                  >
                    {item.status === "todo" ? "Start" : item.status === "doing" ? "Done" : "Reopen"}
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        <section aria-labelledby="study-revise-heading">
          <div className="mb-2 flex items-baseline justify-between gap-2">
            <h3
              id="study-revise-heading"
              className="font-pixel text-[10px] uppercase leading-relaxed text-ink"
            >
              What to revise
            </h3>
            <span className="text-[17px] text-ink/65">Grouped automatically from document text</span>
          </div>

          {loading && <LoadingRow label="Gathering topics..." />}

          {!loading && error && (
            <ErrorBanner message={error} onRetry={() => setAttempt((n) => n + 1)} />
          )}

          {!loading && !error && collections.length === 0 && (
            <div className="pixel-inset p-4 text-[19px] leading-tight text-ink/75">
              No revision topics yet. Topics are grouped automatically from the text of
              indexed documents and appear when a few files share a theme. No AI is needed.
            </div>
          )}

          {!loading && !error && collections.length > 0 && (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Revision topics">
              {collections.slice(0, 10).map((collection) => (
                <button
                  key={collection.id}
                  type="button"
                  className="px-btn px-btn-xs px-btn-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                  title={collection.description || collection.title}
                  aria-label={`Open ${collection.title} collection`}
                  onClick={() => onOpenCollection(collection.id)}
                >
                  {collection.title}
                  <span className="ml-1.5 font-pixel text-[8px] opacity-75">
                    {collection.entryIds.length}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>

        <section aria-labelledby="study-recent-heading">
          <div className="mb-2 flex items-baseline justify-between gap-2">
            <h3
              id="study-recent-heading"
              className="font-pixel text-[10px] uppercase leading-relaxed text-ink"
            >
              Recent documents
            </h3>
            <span className="text-[17px] text-ink/65">Pick up where you left off</span>
          </div>

          {recent.length === 0 ? (
            <div className="pixel-inset p-4 text-[19px] leading-tight text-ink/75">
              No recent documents yet. Open a book in the world or search the archive and
              your latest files will be waiting here.
            </div>
          ) : (
            <div className="pixel-scroll max-h-[34vh] space-y-1.5 overflow-y-auto pr-1">
              {recent.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  className="flex w-full items-center gap-2.5 border-[3px] border-transparent bg-ink/[0.04] px-2.5 py-2 text-left hover:border-ink/25 hover:bg-amber/15 focus-visible:border-ink/50 focus-visible:outline-none"
                  aria-label={`Preview ${entry.name}`}
                  onClick={() => onPreviewEntry(entry.id)}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-pixel text-[10px] leading-relaxed text-ink">
                      {entry.name}
                    </span>
                    <span className="block truncate text-[18px] leading-tight text-ink/75">
                      {entry.relativePath || entry.name}
                      {entry.modifiedAt != null ? ` · ${formatDate(entry.modifiedAt)}` : ""}
                      {entry.fileSize != null ? ` · ${formatBytes(entry.fileSize)}` : ""}
                    </span>
                  </span>
                  <span className="shrink-0 font-pixel text-[8px] uppercase text-ink/65">
                    Preview
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>

        <section aria-labelledby="study-actions-heading">
          <h3
            id="study-actions-heading"
            className="mb-2 font-pixel text-[10px] uppercase leading-relaxed text-ink"
          >
            Quick actions
          </h3>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="px-btn px-btn-sm px-btn-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
              onClick={onOpenSearch}
            >
              Open search
            </button>
            <button
              type="button"
              className="px-btn px-btn-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
              onClick={onOpenAssistant}
            >
              Ask the Archivist
            </button>
          </div>
        </section>
      </div>
      )}

      {tab !== "desk" && (
        <StudyPractice key={tab} mode={tab} items={items} collections={collections} />
      )}
    </PanelFrame>
  );
}
