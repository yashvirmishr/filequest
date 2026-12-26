import { useState } from "react";
import type { FsEntry, VirtualCollection, WorldState } from "../contracts/types";
import { api } from "../lib/api";
import { errorMessage, formatDate } from "../lib/format";
import { EntryKindBadge } from "./KindBadge";
import { PanelFrame } from "./PanelFrame";
import { type Notify } from "./Toasts";

function FileRow({
  entry,
  onOpen,
  onView,
  onRemove,
  removeLabel,
}: {
  entry: FsEntry;
  onOpen: () => void;
  onView: () => void;
  onRemove?: () => void;
  removeLabel?: string;
}) {
  return (
    <div className="flex items-center gap-2.5 border-[3px] border-transparent bg-ink/[0.04] px-2.5 py-2 hover:border-ink/25 hover:bg-amber/15">
      <EntryKindBadge entry={entry} />
      <div className="min-w-0 flex-1">
        <div className="truncate font-pixel text-[10px] leading-relaxed text-ink">
          {entry.name}
        </div>
        <div className="truncate text-[18px] leading-tight text-ink/75">
          {entry.relativePath || entry.name}
          {entry.modifiedAt != null ? ` · ${formatDate(entry.modifiedAt)}` : ""}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <button type="button" className="px-btn px-btn-xs px-btn-primary" onClick={onOpen}>
          Open
        </button>
        <button type="button" className="px-btn px-btn-xs" onClick={onView}>
          View
        </button>
        {onRemove && (
          <button type="button" className="px-btn px-btn-xs" onClick={onRemove}>
            {removeLabel ?? "Remove"}
          </button>
        )}
      </div>
    </div>
  );
}

export function NoticeboardPanel({
  world,
  recent,
  favourites,
  collections = [],
  onOpenCollection,
  onClose,
  notify,
  onOpened,
  onViewEntry,
  onToggleFavourite,
}: {
  world: WorldState;
  recent: FsEntry[];
  favourites: FsEntry[];
  collections?: VirtualCollection[];
  onOpenCollection?: (collectionId: number) => void;
  onClose: () => void;
  notify: Notify;
  onOpened?: (entry: FsEntry) => void;
  onViewEntry: (entry: FsEntry) => void;
  onToggleFavourite?: (entry: FsEntry) => void;
}) {
  const [busyId, setBusyId] = useState<number | null>(null);

  const openEntry = async (entry: FsEntry) => {
    setBusyId(entry.id);
    try {
      await api.open_file(entry.id);
      onOpened?.(entry);
      notify("success", `Opened ${entry.name} with your default app.`);
    } catch (err) {
      notify("error", errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const rootFiles = [...world.rootFiles].sort(
    (a, b) => (b.modifiedAt ?? 0) - (a.modifiedAt ?? 0),
  );

  return (
    <PanelFrame
      title="Campus Noticeboard"
      eyebrow={`${world.rootName} · pinned notes`}
      onClose={onClose}
      footer={
        <div className="text-[18px] text-ink/75">
          {rootFiles.length} root file{rootFiles.length === 1 ? "" : "s"} ·{" "}
          {world.regions.length} region{world.regions.length === 1 ? "" : "s"} charted
        </div>
      }
    >
      <div className="space-y-4">
        <div className="paper-note p-3 text-[20px] leading-tight text-ink/85">
          <span className="font-pixel text-[9px] uppercase text-[#7a4a1c]">
            Notice to travellers
          </span>
          <p className="mt-1">
            Welcome to <span className="font-bold">{world.rootName}</span>. Loose papers
            pinned here are the files sitting at the top of your folder. Step into a
            building to explore its region, or use the terminal to search everything.
          </p>
        </div>

        {favourites.length > 0 && (
          <div>
            <div className="mb-2 flex items-center gap-2">
              <span className="kind-badge" style={{ background: "#e08a3c", color: "#1b1420" }}>
                FAV
              </span>
              <h3 className="font-pixel text-[10px] uppercase text-ink">Favourites</h3>
            </div>
            <div className="space-y-1.5">
              {favourites.map((entry) => (
                <div key={entry.id} className={busyId === entry.id ? "opacity-60" : ""}>
                  <FileRow
                    entry={entry}
                    onOpen={() => void openEntry(entry)}
                    onView={() => onViewEntry(entry)}
                    onRemove={
                      onToggleFavourite ? () => onToggleFavourite(entry) : undefined
                    }
                    removeLabel="Unstar"
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        {recent.length > 0 && (
          <div>
            <div className="mb-2 flex items-center gap-2">
              <span className="kind-badge" style={{ background: "#6b9e5e", color: "#1b1420" }}>
                REC
              </span>
              <h3 className="font-pixel text-[10px] uppercase text-ink">Recently opened</h3>
            </div>
            <div className="space-y-1.5">
              {recent.map((entry) => (
                <div key={entry.id} className={busyId === entry.id ? "opacity-60" : ""}>
                  <FileRow
                    entry={entry}
                    onOpen={() => void openEntry(entry)}
                    onView={() => onViewEntry(entry)}
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        {collections.length > 0 && (
          <div>
            <div className="mb-2 flex items-center gap-2">
              <span className="kind-badge" style={{ background: "#3f6c8e", color: "#f4e4c1" }}>
                AI
              </span>
              <h3 className="font-pixel text-[10px] uppercase text-ink">AI Collections</h3>
            </div>
            <div className="space-y-1.5">
              {collections.map((collection) => (
                <div
                  key={collection.id}
                  className="flex items-center gap-2.5 border-[3px] border-transparent bg-ink/[0.04] px-2.5 py-2 hover:border-ink/25 hover:bg-amber/15"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-pixel text-[10px] leading-relaxed text-ink">
                      {collection.title}
                    </div>
                    <div className="line-clamp-2 text-[18px] leading-tight text-ink/75">
                      {collection.description || `${collection.entryIds.length} files`}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="px-btn px-btn-xs px-btn-primary shrink-0"
                    onClick={() => onOpenCollection?.(collection.id)}
                  >
                    Open
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <div>
          <div className="mb-2 flex items-center gap-2">
            <span className="kind-badge" style={{ background: "#e08a3c", color: "#1b1420" }}>
              PIN
            </span>
            <h3 className="font-pixel text-[10px] uppercase text-ink">Pinned at the plaza</h3>
          </div>
          {rootFiles.length === 0 ? (
            <div className="pixel-inset p-4 text-[21px] leading-tight text-ink/75">
              Nothing is pinned here yet. Root-level files from your chosen folder will
              appear on this board.
            </div>
          ) : (
            <div className="pixel-scroll max-h-[34vh] space-y-1.5 overflow-y-auto pr-1">
              {rootFiles.map((entry) => (
                <div key={entry.id} className={busyId === entry.id ? "opacity-60" : ""}>
                  <FileRow
                    entry={entry}
                    onOpen={() => void openEntry(entry)}
                    onView={() => onViewEntry(entry)}
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </PanelFrame>
  );
}
