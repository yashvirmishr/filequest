import { useEffect, useState } from "react";
import type { FsEntry } from "../contracts/types";
import { api } from "../lib/api";
import {
  errorMessage,
  formatBytes,
  formatDate,
  KIND_META,
  kindForEntry,
  type FileKind,
} from "../lib/format";
import { FilePreviewPanel } from "./FilePreviewPanel";
import { EntryKindBadge } from "./KindBadge";
import { ModalShell, PanelFrame } from "./PanelFrame";
import { ErrorBanner, LoadingRow, type Notify } from "./Toasts";
import { VirtualList } from "./VirtualList";

const ROW_HEIGHT = 68;

interface Crumb {
  id: number | null;
  name: string;
}

type SortKey = "name" | "size" | "modified";

const SORT_LABELS: Record<SortKey, string> = {
  name: "Name",
  size: "Size",
  modified: "Modified",
};

export function FolderBrowserPanel({
  rootName,
  startFolderId,
  startFolderName,
  onClose,
  notify,
  onOpened,
  recents = [],
  favourites = [],
  onToggleFavourite,
  onKnowledgeFound,
}: {
  rootName: string;
  startFolderId: number | null;
  startFolderName?: string | null;
  onClose: () => void;
  notify: Notify;
  onOpened?: (entry: FsEntry) => void;
  recents?: FsEntry[];
  favourites?: FsEntry[];
  onToggleFavourite?: (entry: FsEntry) => void;
  /** Called when opening a preview gave a new knowledge piece. */
  onKnowledgeFound?: () => void;
}) {
  const [trail, setTrail] = useState<Crumb[]>(() => {
    const crumbs: Crumb[] = [{ id: null, name: rootName }];
    if (startFolderId != null) {
      crumbs.push({ id: startFolderId, name: startFolderName ?? rootName });
    }
    return crumbs;
  });
  const [entries, setEntries] = useState<FsEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<FsEntry | null>(null);
  const [sortBy, setSortBy] = useState<SortKey>("name");
  const [sortAsc, setSortAsc] = useState(true);
  const [kindFilter, setKindFilter] = useState<FileKind | "all">("all");

  const current = trail[trail.length - 1];

  // Build the full ancestor chain for the folder this panel was opened at.
  useEffect(() => {
    let alive = true;
    if (startFolderId == null) {
      setTrail([{ id: null, name: rootName }]);
      return;
    }
    (async () => {
      try {
        const chain: Crumb[] = [];
        let id: number | null = startFolderId;
        let guard = 0;
        while (id != null && guard < 64) {
          guard++;
          const meta = await api.get_file_metadata(id);
          if (meta.entry.parentId == null) break;
          chain.unshift({ id: meta.entry.id, name: meta.entry.name });
          id = meta.entry.parentId;
        }
        chain.unshift({ id: null, name: rootName });
        if (alive) setTrail(chain);
      } catch {
        if (alive) {
          setTrail([
            { id: null, name: rootName },
            { id: startFolderId, name: startFolderName ?? rootName },
          ]);
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [startFolderId, startFolderName, rootName]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    api
      .get_directory_tree(current.id)
      .then((res) => {
        if (!alive) return;
        const sorted = [...res].sort((a, b) => {
          if (a.entryType !== b.entryType) return a.entryType === "folder" ? -1 : 1;
          return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
        });
        setEntries(sorted);
      })
      .catch((err) => {
        if (!alive) return;
        setEntries([]);
        setError(errorMessage(err));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [current.id, attempt]);

  const goCrumb = (index: number) => {
    if (index === trail.length - 1) return;
    setTrail((prev) => prev.slice(0, index + 1));
    setSelected(null);
    setKindFilter("all");
  };

  const enterFolder = (folder: FsEntry) => {
    if (folder.id === current.id) return;
    setTrail((prev) => [...prev, { id: folder.id, name: folder.name }]);
    setSelected(null);
    setKindFilter("all");
  };

  const toggleSort = (key: SortKey) => {
    if (key === sortBy) setSortAsc((v) => !v);
    else {
      setSortBy(key);
      setSortAsc(true);
    }
  };

  const folders = entries.filter((e) => e.entryType === "folder");
  const files = entries.filter((e) => e.entryType === "file");
  const presentKinds = Array.from(new Set(files.map((f) => kindForEntry(f))));
  const visibleFiles = files
    .filter((f) => kindFilter === "all" || kindForEntry(f) === kindFilter)
    .sort((a, b) => {
      let cmp = 0;
      if (sortBy === "name") {
        cmp = a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
      } else if (sortBy === "size") {
        cmp = (a.fileSize ?? 0) - (b.fileSize ?? 0);
      } else {
        cmp = (a.modifiedAt ?? 0) - (b.modifiedAt ?? 0);
      }
      return sortAsc ? cmp : -cmp;
    });
  const visibleEntries = [...folders, ...visibleFiles];
  const activeRecents = recents.filter((e) => e.entryType === "file").slice(0, 6);

  return (
    <>
      <PanelFrame
        title={current.name}
        eyebrow="Archive browser"
        onClose={onClose}
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2 text-[18px] text-ink/75">
            <span>
              {folders.length} folder{folders.length === 1 ? "" : "s"} ·{" "}
              {visibleFiles.length} of {files.length} file{files.length === 1 ? "" : "s"}
            </span>
            <span>Click a folder to enter · click a file to preview</span>
          </div>
        }
      >
        <div className="space-y-4">
          {activeRecents.length > 0 && (
            <div className="pixel-inset p-2.5">
              <div className="font-pixel text-[8px] uppercase tracking-wider text-ink/75">
                Recent files
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {activeRecents.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    className="flex max-w-full items-center gap-1.5 border-2 border-ink/40 bg-parchment/70 px-2 py-1 text-left text-[18px] leading-tight text-ink hover:bg-amber/25"
                    onClick={() => setSelected(entry)}
                    title={entry.relativePath || entry.name}
                  >
                    <EntryKindBadge entry={entry} />
                    <span className="max-w-[160px] truncate">{entry.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="pixel-inset flex flex-wrap items-center gap-1.5 p-2">
            {trail.map((crumb, i) => {
              const isLast = i === trail.length - 1;
              return (
                <span key={`${crumb.id ?? "root"}-${i}`} className="inline-flex items-center gap-1.5">
                  {i > 0 && <span className="font-pixel text-[9px] text-ink/75">/</span>}
                  <button
                    type="button"
                    className={`max-w-[200px] truncate border-2 px-2 py-1 font-pixel text-[9px] uppercase leading-none ${
                      isLast
                        ? "border-ink bg-amber text-deep"
                        : "border-transparent bg-ink/5 text-ink/85 hover:border-ink/40 hover:bg-amber/20"
                    }`}
                    onClick={() => goCrumb(i)}
                    disabled={isLast}
                    title={crumb.name}
                  >
                    {crumb.name}
                  </button>
                </span>
              );
            })}
          </div>

          {!loading && !error && entries.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-pixel text-[8px] uppercase tracking-wider text-ink/75">
                  Sort
                </span>
                {(Object.keys(SORT_LABELS) as SortKey[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    className={`border-2 px-2 py-1 font-pixel text-[8px] uppercase leading-none ${
                      sortBy === key
                        ? "border-ink bg-amber text-deep"
                        : "border-ink/40 bg-ink/5 text-ink/85 hover:bg-amber/20"
                    }`}
                    onClick={() => toggleSort(key)}
                  >
                    {SORT_LABELS[key]}
                    {sortBy === key ? (sortAsc ? " ▲" : " ▼") : ""}
                  </button>
                ))}
              </div>
              {presentKinds.length > 1 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-pixel text-[8px] uppercase tracking-wider text-ink/75">
                    Kind
                  </span>
                  <button
                    type="button"
                    className={`border-2 px-2 py-1 font-pixel text-[8px] uppercase leading-none ${
                      kindFilter === "all"
                        ? "border-ink bg-amber text-deep"
                        : "border-ink/40 bg-ink/5 text-ink/85 hover:bg-amber/20"
                    }`}
                    onClick={() => setKindFilter("all")}
                  >
                    All
                  </button>
                  {presentKinds.map((kind) => (
                    <button
                      key={kind}
                      type="button"
                      className={`border-2 px-2 py-1 font-pixel text-[8px] uppercase leading-none ${
                        kindFilter === kind
                          ? "border-ink bg-amber text-deep"
                          : "border-ink/40 bg-ink/5 text-ink/85 hover:bg-amber/20"
                      }`}
                      onClick={() => setKindFilter(kind)}
                      style={
                        kindFilter === kind
                          ? undefined
                          : { borderColor: KIND_META[kind].bg }
                      }
                    >
                      {KIND_META[kind].label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {loading && <LoadingRow label="Opening the cabinet..." />}

          {!loading && error && (
            <ErrorBanner message={error} onRetry={() => setAttempt((n) => n + 1)} />
          )}

          {!loading && !error && entries.length === 0 && (
            <div className="pixel-inset p-5 text-[21px] leading-tight text-ink/75">
              This folder is empty. There are no files or subfolders inside{" "}
              <span className="font-bold">{current.name}</span>.
            </div>
          )}

          {!loading && !error && entries.length > 0 && visibleEntries.length === 0 && (
            <div className="pixel-inset p-5 text-[21px] leading-tight text-ink/75">
              No files match this kind filter in <span className="font-bold">{current.name}</span>.
              Try “All”.
            </div>
          )}

          {!loading && !error && visibleEntries.length > 0 && (
            <VirtualList
              ariaLabel="Folder contents"
              className="max-h-[44vh]"
              items={visibleEntries}
              rowHeight={ROW_HEIGHT}
              resetKey={`${current.id}:${kindFilter}:${sortBy}:${sortAsc}`}
              getKey={(entry) => entry.id}
              renderItem={(entry) => {
                const isFolder = entry.entryType === "folder";
                return (
                  <div className="h-full pb-1.5">
                    <button
                      type="button"
                      className={`flex h-full w-full cursor-pointer items-center gap-2.5 overflow-hidden border-[3px] px-2.5 py-2 text-left ${
                        selected?.id === entry.id
                          ? "border-ink bg-amber/35"
                          : "border-transparent bg-ink/[0.04] hover:border-ink/25 hover:bg-amber/15"
                      }`}
                      onClick={() => {
                        if (isFolder) enterFolder(entry);
                        else setSelected(entry);
                      }}
                    >
                      <EntryKindBadge entry={entry} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-pixel text-[10px] leading-relaxed text-ink">
                          {entry.name}
                        </span>
                        <span className="block truncate text-[18px] leading-tight text-ink/75">
                          {isFolder ? "Folder" : formatBytes(entry.fileSize)}
                          {!isFolder && entry.modifiedAt != null
                            ? ` · ${formatDate(entry.modifiedAt)}`
                            : ""}
                        </span>
                      </span>
                      <span className="shrink-0 font-pixel text-[8px] uppercase text-ink/75">
                        {isFolder ? "Enter →" : "Preview"}
                      </span>
                    </button>
                  </div>
                );
              }}
            />
          )}
        </div>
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
            isFavourite={favourites.some((f) => f.id === selected.id)}
            onToggleFavourite={onToggleFavourite}
            onKnowledgeFound={onKnowledgeFound}
          />
        </ModalShell>
      )}
    </>
  );
}
