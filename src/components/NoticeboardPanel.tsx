import { useEffect, useState } from "react";
import type { DuplicateGroup, FsEntry, VirtualCollection, WorldState } from "../contracts/types";
import { api } from "../lib/api";
import { errorMessage, formatDate } from "../lib/format";
import { useDailyQuests } from "../lib/useDailyQuests";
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
  const [duplicates, setDuplicates] = useState<DuplicateGroup[]>([]);
  const [duplicatesLoading, setDuplicatesLoading] = useState(true);
  const [duplicatesError, setDuplicatesError] = useState<string | null>(null);
  const { quests, completed } = useDailyQuests();

  useEffect(() => {
    let alive = true;
    setDuplicatesLoading(true);
    setDuplicatesError(null);
    api
      .find_duplicates()
      .then((groups) => {
        if (alive) setDuplicates(groups);
      })
      .catch((err) => {
        if (alive) setDuplicatesError(errorMessage(err));
      })
      .finally(() => {
        if (alive) setDuplicatesLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const duplicateCount = duplicates.reduce((n, group) => n + group.entries.length, 0);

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

        <div>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <span className="kind-badge" style={{ background: "#c65b6e", color: "#f4e4c1" }}>
              GOAL
            </span>
            <h3 className="font-pixel text-[10px] uppercase text-ink">Daily goals</h3>
            <span className="ml-auto text-[17px] text-ink/65">
              {completed} of {quests.length} done today · resets each morning
            </span>
          </div>
          <div className="space-y-1.5">
            {quests.map((quest) => (
              <div
                key={quest.id}
                className="flex items-center gap-2.5 border-[3px] border-transparent bg-ink/[0.04] px-2.5 py-2"
              >
                <span
                  aria-hidden="true"
                  className={`shrink-0 font-pixel text-[10px] ${
                    quest.done ? "text-moss" : "text-ink/70"
                  }`}
                >
                  {quest.done ? "✓" : "○"}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-pixel text-[10px] leading-relaxed text-ink">
                    {quest.title}
                  </div>
                  <div className="truncate text-[18px] leading-tight text-ink/75">
                    {quest.description}
                  </div>
                </div>
                <span className="shrink-0 font-pixel text-[8px] uppercase text-ink/75">
                  {quest.progress}/{quest.target}
                  {quest.done ? " · Done" : ""}
                </span>
              </div>
            ))}
          </div>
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
                TOPIC
              </span>
              <h3 className="font-pixel text-[10px] uppercase text-ink">Topic collections</h3>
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
            <span className="kind-badge" style={{ background: "#7d5aa8", color: "#f4e4c1" }}>
              DUP
            </span>
            <h3 className="font-pixel text-[10px] uppercase text-ink">Duplicate files</h3>
          </div>
          {duplicatesLoading && (
            <div className="text-[19px] text-ink/75">Comparing indexed documents...</div>
          )}
          {!duplicatesLoading && duplicatesError && (
            <div
              role="alert"
              className="border-2 border-rose bg-rose/10 px-2.5 py-2 text-[18px] leading-tight text-[#7d2a3d]"
            >
              Could not look for duplicates: {duplicatesError}
            </div>
          )}
          {!duplicatesLoading && !duplicatesError && duplicates.length === 0 && (
            <div className="pixel-inset p-3 text-[19px] leading-tight text-ink/75">
              No duplicate documents found. Files with identical extracted text will
              appear here, so you can clean them up.
            </div>
          )}
          {!duplicatesLoading && !duplicatesError && duplicates.length > 0 && (
            <div className="pixel-scroll max-h-[32vh] space-y-2 overflow-y-auto pr-1">
              <div className="text-[18px] leading-tight text-ink/70">
                {duplicates.length} group{duplicates.length === 1 ? "" : "s"} ·{" "}
                {duplicateCount} files share content.
              </div>
              {duplicates.map((group) => (
                <div key={group.entries[0]?.id ?? group.contentHash} className="border-[3px] border-ink/15 bg-ink/[0.03] p-2">
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[18px] leading-tight text-ink/75">
                    <span>
                      {group.entries.length} copies · same text
                    </span>
                    <span>
                      {Math.max(1, Math.round(group.totalBytes / 1024))} KB total
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {group.entries.map((entry) => (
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
              ))}
            </div>
          )}
        </div>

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
