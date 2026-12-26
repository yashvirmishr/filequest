import { useEffect, useState, type ReactNode } from "react";
import type { FileMetadata, FsEntry } from "../contracts/types";
import { api } from "../lib/api";
import {
  displayExtension,
  errorMessage,
  formatBytes,
  formatDateTime,
  KIND_META,
  kindForEntry,
  kindFromApi,
} from "../lib/format";
import { KindBadge } from "./KindBadge";
import { PanelFrame } from "./PanelFrame";
import { ErrorBanner, LoadingRow, type Notify } from "./Toasts";

export function FilePreviewPanel({
  entryId,
  onClose,
  notify,
  onOpened,
  onBrowseFolder,
  isFavourite = false,
  onToggleFavourite,
}: {
  entryId: number;
  onClose: () => void;
  notify: Notify;
  onOpened?: (entry: FsEntry) => void;
  onBrowseFolder?: (entry: FsEntry) => void;
  isFavourite?: boolean;
  onToggleFavourite?: (entry: FsEntry) => void;
}) {
  const [meta, setMeta] = useState<FileMetadata | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState<"open" | "reveal" | "copy" | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    setMeta(null);
    api
      .get_file_metadata(entryId)
      .then((m) => {
        if (!alive) return;
        setMeta(m);
      })
      .catch((err) => {
        if (!alive) return;
        setError(errorMessage(err));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [entryId, attempt]);

  const entry = meta?.entry ?? null;
  const isFolder = entry?.entryType === "folder";
  // Prefer the backend's classify_kind result when it is present.
  const kind = meta ? (kindFromApi(meta.kind) ?? (entry ? kindForEntry(entry) : null)) : entry ? kindForEntry(entry) : null;
  const kindMeta = kind ? KIND_META[kind] : null;

  const handleOpen = async () => {
    if (!entry) return;
    setBusy("open");
    try {
      if (entry.entryType === "folder") {
        onBrowseFolder?.(entry);
        return;
      }
      await api.open_file(entry.id);
      onOpened?.(entry);
      notify("success", `Opened ${entry.name} with your default app.`);
    } catch (err) {
      notify("error", errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const handleReveal = async () => {
    if (!entry) return;
    setBusy("reveal");
    try {
      await api.reveal_file(entry.id);
      notify("info", `Revealed ${entry.name} in your file manager.`);
    } catch (err) {
      notify("error", errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const handleCopyPath = async () => {
    if (!entry) return;
    setBusy("copy");
    try {
      const path = entry.absolutePath || entry.relativePath || entry.name;
      if (!navigator.clipboard || typeof navigator.clipboard.writeText !== "function") {
        throw new Error("Clipboard is not available in this window.");
      }
      await navigator.clipboard.writeText(path);
      notify("success", "Path copied to clipboard.");
    } catch (err) {
      notify("error", `Could not copy path: ${errorMessage(err)}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <PanelFrame
      title={entry?.name ?? "File details"}
      eyebrow={isFolder ? "Folder preview" : "File preview"}
      onClose={onClose}
    >
      {loading && <LoadingRow label="Reading the scroll..." />}

      {!loading && error && (
        <ErrorBanner message={error} onRetry={() => setAttempt((n) => n + 1)} />
      )}

      {!loading && !error && meta && entry && (
        <div className="space-y-4">
          <div className="flex items-start gap-3">
            {kind && <KindBadge kind={kind} />}
            <div className="min-w-0 flex-1">
              <div className="break-all font-pixel text-[11px] leading-relaxed text-ink">
                {entry.name}
              </div>
              <div className="mt-0.5 break-all text-[19px] leading-tight text-ink/75">
                {entry.relativePath || entry.name}
              </div>
            </div>
          </div>

          {!meta.exists && (
            <div className="border-[3px] border-rose bg-rose/15 px-3 py-2 text-[19px] leading-tight text-[#7d2a3d]">
              This item is listed in the index, but it is missing on disk now. Re-scan the
              folder to refresh the world.
            </div>
          )}
          {meta.exists && !meta.readable && (
            <div className="border-[3px] border-amber bg-amber/15 px-3 py-2 text-[19px] leading-tight text-ink">
              This file may not be readable by FileQuest.
            </div>
          )}

          <div className="pixel-inset grid grid-cols-1 gap-x-4 gap-y-2 p-3 sm:grid-cols-2">
            <InfoRow label="Kind">
              <span className="inline-flex items-center gap-2">
                {kindMeta && (
                  <span
                    className="inline-block h-3 w-3 border-2 border-ink"
                    style={{ background: kindMeta.bg }}
                  />
                )}
                {meta.kind || kindMeta?.label || "File"}
              </span>
            </InfoRow>
            <InfoRow label="Extension">{displayExtension(entry)}</InfoRow>
            <InfoRow label="Size">{formatBytes(entry.fileSize)}</InfoRow>
            <InfoRow label="Modified">{formatDateTime(entry.modifiedAt)}</InfoRow>
            <div className="sm:col-span-2">
              <InfoRow label="Relative path">
                <span className="break-all">{entry.relativePath || "(root)"}</span>
              </InfoRow>
            </div>
            <InfoRow label="On disk">{meta.exists ? "Found" : "Missing"}</InfoRow>
            <InfoRow label="Readable">{meta.readable ? "Yes" : "No"}</InfoRow>
          </div>

          <div className="flex flex-wrap gap-3">
            {isFolder ? (
              <button
                type="button"
                className="px-btn px-btn-primary"
                onClick={handleOpen}
                disabled={busy != null || !meta.exists}
              >
                Browse folder
              </button>
            ) : (
              <button
                type="button"
                className="px-btn px-btn-primary"
                onClick={handleOpen}
                disabled={busy != null || !meta.exists}
              >
                {busy === "open" ? "Opening..." : "Open with OS"}
              </button>
            )}
            <button
              type="button"
              className="px-btn"
              onClick={handleReveal}
              disabled={busy != null || !meta.exists}
            >
              {busy === "reveal" ? "Revealing..." : "Reveal in file manager"}
            </button>
            <button
              type="button"
              className="px-btn"
              onClick={() => void handleCopyPath()}
              disabled={busy != null}
            >
              {busy === "copy" ? "Copying..." : "Copy path"}
            </button>
            {onToggleFavourite && (
              <button
                type="button"
                className="px-btn"
                onClick={() => {
                  const wasFavourite = isFavourite;
                  onToggleFavourite(entry);
                  notify(
                    "info",
                    wasFavourite
                      ? `Removed ${entry.name} from favourites.`
                      : `Added ${entry.name} to favourites.`,
                  );
                }}
              >
                {isFavourite ? "Remove favourite" : "Add to favourites"}
              </button>
            )}
          </div>
        </div>
      )}
    </PanelFrame>
  );
}

function InfoRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <div className="font-pixel text-[8px] uppercase tracking-wider text-ink/75">
        {label}
      </div>
      <div className="break-words text-[20px] leading-tight text-ink/90">{children}</div>
    </div>
  );
}
