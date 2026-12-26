import { useEffect, useState } from "react";
import type { FsEntry } from "../contracts/types";
import { api } from "../lib/api";
import { errorMessage, formatBytes, formatDate } from "../lib/format";
import { FilePreviewPanel } from "./FilePreviewPanel";
import { EntryKindBadge } from "./KindBadge";
import { PanelFrame } from "./PanelFrame";
import { ErrorBanner, LoadingRow, type Notify } from "./Toasts";

interface Crumb {
  id: number | null;
  name: string;
}

export function FolderBrowserPanel({
  rootName,
  startFolderId,
  startFolderName,
  onClose,
  notify,
  onOpened,
}: {
  rootName: string;
  startFolderId: number | null;
  startFolderName?: string | null;
  onClose: () => void;
  notify: Notify;
  onOpened?: (entry: FsEntry) => void;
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

  const current = trail[trail.length - 1];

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
  };

  const enterFolder = (folder: FsEntry) => {
    if (folder.id === current.id) return;
    setTrail((prev) => [...prev, { id: folder.id, name: folder.name }]);
    setSelected(null);
  };

  const folders = entries.filter((e) => e.entryType === "folder");
  const files = entries.filter((e) => e.entryType === "file");

  return (
    <>
      <PanelFrame
        title={current.name}
        eyebrow="Archive browser"
        onClose={onClose}
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2 text-[18px] text-ink/60">
            <span>
              {folders.length} folder{folders.length === 1 ? "" : "s"} · {files.length} file
              {files.length === 1 ? "" : "s"}
            </span>
            <span>Click a folder to enter · click a file to preview</span>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="pixel-inset flex flex-wrap items-center gap-1.5 p-2">
            {trail.map((crumb, i) => {
              const isLast = i === trail.length - 1;
              return (
                <span key={`${crumb.id ?? "root"}-${i}`} className="inline-flex items-center gap-1.5">
                  {i > 0 && <span className="font-pixel text-[9px] text-ink/40">/</span>}
                  <button
                    type="button"
                    className={`max-w-[200px] truncate border-2 px-2 py-1 font-pixel text-[9px] uppercase leading-none ${
                      isLast
                        ? "border-ink bg-amber text-deep"
                        : "border-transparent bg-ink/5 text-ink/75 hover:border-ink/40 hover:bg-amber/20"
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

          {loading && <LoadingRow label="Opening the cabinet..." />}

          {!loading && error && (
            <ErrorBanner message={error} onRetry={() => setAttempt((n) => n + 1)} />
          )}

          {!loading && !error && entries.length === 0 && (
            <div className="pixel-inset p-5 text-[21px] leading-tight text-ink/70">
              This folder is empty. There are no files or subfolders inside{" "}
              <span className="font-bold">{current.name}</span>.
            </div>
          )}

          {!loading && !error && entries.length > 0 && (
            <div className="pixel-scroll max-h-[44vh] space-y-1.5 overflow-y-auto pr-1">
              {[...folders, ...files].map((entry) => {
                const isFolder = entry.entryType === "folder";
                return (
                  <div
                    key={entry.id}
                    role="button"
                    tabIndex={0}
                    className={`flex cursor-pointer items-center gap-2.5 border-[3px] px-2.5 py-2 ${
                      selected?.id === entry.id
                        ? "border-ink bg-amber/35"
                        : "border-transparent bg-ink/[0.04] hover:border-ink/25 hover:bg-amber/15"
                    }`}
                    onClick={() => {
                      if (isFolder) enterFolder(entry);
                      else setSelected(entry);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        if (isFolder) enterFolder(entry);
                        else setSelected(entry);
                      }
                    }}
                  >
                    <EntryKindBadge entry={entry} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-pixel text-[10px] leading-relaxed text-ink">
                        {entry.name}
                      </div>
                      <div className="truncate text-[18px] leading-tight text-ink/60">
                        {isFolder ? "Folder" : formatBytes(entry.fileSize)}
                        {!isFolder && entry.modifiedAt != null
                          ? ` · ${formatDate(entry.modifiedAt)}`
                          : ""}
                      </div>
                    </div>
                    <span className="shrink-0 font-pixel text-[8px] uppercase text-ink/45">
                      {isFolder ? "Enter →" : "Preview"}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </PanelFrame>

      {selected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 md:justify-end md:pr-8">
          <div
            className="absolute inset-0 bg-[#0d0812]/70"
            onClick={() => setSelected(null)}
            aria-hidden="true"
          />
          <div className="fade-up relative z-10 w-full max-w-[460px]">
            <FilePreviewPanel
              entryId={selected.id}
              onClose={() => setSelected(null)}
              notify={notify}
              onOpened={onOpened}
            />
          </div>
        </div>
      )}
    </>
  );
}
