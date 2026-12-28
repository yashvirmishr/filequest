import { useEffect, useState } from "react";
import type { FsEntry, VirtualCollection } from "../contracts/types";
import { api } from "../lib/api";
import { errorMessage, formatBytes } from "../lib/format";
import { FilePreviewPanel } from "./FilePreviewPanel";
import { EntryKindBadge } from "./KindBadge";
import { ModalShell, PanelFrame } from "./PanelFrame";
import { ErrorBanner, LoadingRow, type Notify } from "./Toasts";

function groupingLabel(model: string): string {
  return model === "deterministic" || model === ""
    ? "grouped from document text"
    : `grouped by ${model}`;
}

export function VirtualCollectionPanel({
  collectionId,
  onClose,
  notify,
  onOpened,
  onKnowledgeFound,
}: {
  collectionId?: number | null;
  onClose: () => void;
  notify: Notify;
  onOpened?: (entry: FsEntry) => void;
  /** Called when opening a preview gave a new knowledge piece. */
  onKnowledgeFound?: () => void;
}) {
  const [collections, setCollections] = useState<VirtualCollection[]>([]);
  const [entries, setEntries] = useState<FsEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [entriesLoading, setEntriesLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<FsEntry | null>(null);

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

  const active =
    collectionId != null
      ? collections.find((c) => c.id === collectionId) ?? null
      : collections[0] ?? null;

  useEffect(() => {
    let alive = true;
    if (!active) {
      setEntries([]);
      return;
    }
    setEntriesLoading(true);
    const cache = new Map<number, FsEntry>();
    Promise.all(
      active.entryIds.map((id) =>
        api
          .get_file_metadata(id)
          .then((meta) => {
            if (meta.entry.entryType === "file") cache.set(id, meta.entry);
          })
          .catch(() => {
            /* skip entries that disappeared */
          }),
      ),
    )
      .then(() => {
        if (!alive) return;
        const ordered = active.entryIds
          .map((id) => cache.get(id))
          .filter((e): e is FsEntry => Boolean(e));
        setEntries(ordered);
      })
      .finally(() => {
        if (alive) setEntriesLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [active]);

  return (
    <>
      <PanelFrame
        title={active?.title ?? "Collection"}
        eyebrow="Virtual collection"
        onClose={onClose}
        footer={
          active ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[18px] text-ink/75">
              <span>
                {entries.length} file{entries.length === 1 ? "" : "s"} ·{" "}
                {groupingLabel(active.model)}
              </span>
              <span>Click a file to preview it</span>
            </div>
          ) : undefined
        }
      >
        {loading && <LoadingRow label="Loading collections..." />}

        {!loading && error && (
          <ErrorBanner message={error} onRetry={() => setAttempt((n) => n + 1)} />
        )}

        {!loading && !error && !active && (
          <div className="pixel-inset p-4 text-[21px] leading-tight text-ink/80">
            <div className="font-pixel text-[10px] uppercase text-ink">No collections yet</div>
            <p className="mt-2">
              Collections group related documents from your archive by topic. They are
              built automatically from indexed document text during a scan, so they
              appear here without any AI provider enabled.
            </p>
          </div>
        )}

        {!loading && !error && active && (
          <div className="space-y-4">
            <div className="paper-note p-3 text-[20px] leading-tight text-ink/85">
              <div className="font-pixel text-[8px] uppercase text-[#7a4a1c]">
                About this collection
              </div>
              <p className="mt-1">{active.description || "A group of related documents."}</p>
            </div>

            {entriesLoading ? (
              <LoadingRow label="Gathering files..." />
            ) : entries.length === 0 ? (
              <div className="pixel-inset p-4 text-[20px] leading-tight text-ink/75">
                This collection is empty, or its files are no longer in the index.
              </div>
            ) : (
              <div className="pixel-scroll max-h-[46vh] space-y-1.5 overflow-y-auto pr-1">
                {entries.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    className="flex w-full items-center gap-2.5 border-[3px] border-transparent bg-ink/[0.04] px-2.5 py-2 text-left hover:border-ink/25 hover:bg-amber/15"
                    onClick={() => setSelected(entry)}
                  >
                    <EntryKindBadge entry={entry} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-pixel text-[10px] leading-relaxed text-ink">
                        {entry.name}
                      </span>
                      <span className="block truncate text-[18px] leading-tight text-ink/75">
                        {entry.relativePath} · {formatBytes(entry.fileSize)}
                      </span>
                    </span>
                    <span className="shrink-0 font-pixel text-[8px] uppercase text-ink/65">
                      Preview
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </PanelFrame>

      {selected && (
        <ModalShell
          align="right"
          label={`Preview ${selected.name}`}
          onBackdrop={() => setSelected(null)}
          onEscape={() => setSelected(null)}
        >
          <FilePreviewPanel
            entryId={selected.id}
            onClose={() => setSelected(null)}
            notify={notify}
            onOpened={onOpened}
            onKnowledgeFound={onKnowledgeFound}
          />
        </ModalShell>
      )}
    </>
  );
}
