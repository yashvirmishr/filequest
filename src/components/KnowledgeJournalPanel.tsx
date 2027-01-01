import { useEffect, useState } from "react";
import type { FsEntry, JournalTopic, KnowledgeJournal, KnowledgePiece } from "../contracts/types";
import { api } from "../lib/api";
import { errorMessage, formatDate } from "../lib/format";
import { MASTERY_LEVEL_LABEL, masteryLevel } from "../lib/mastery";
import { PanelFrame } from "./PanelFrame";
import { ErrorBanner, LoadingRow } from "./Toasts";

const KIND_META: Record<string, { label: string; bg: string; fg: string }> = {
  key_point: { label: "POINT", bg: "#e08a3c", fg: "#1b1420" },
  topic: { label: "TOPIC", bg: "#3f6c8e", fg: "#f4e4c1" },
  subject: { label: "SUBJ", bg: "#6b9e5e", fg: "#1b1420" },
  opened: { label: "NOTE", bg: "#7d5aa8", fg: "#f4e4c1" },
};

function kindMeta(kind: string): { label: string; bg: string; fg: string } {
  return KIND_META[kind] ?? KIND_META.opened;
}

function PieceRow({
  piece,
  onViewEntry,
}: {
  piece: KnowledgePiece;
  onViewEntry: (entry: FsEntry) => void;
}) {
  const meta = kindMeta(piece.kind);
  return (
    <div className="flex items-start gap-2.5 border-[3px] border-transparent bg-ink/[0.04] px-2.5 py-2">
      <span
        className="kind-badge mt-1 shrink-0"
        style={{ background: meta.bg, color: meta.fg }}
      >
        {meta.label}
      </span>
      <div className="min-w-0 flex-1">
        <div className="break-words text-[20px] leading-tight text-ink">{piece.text}</div>
        <div className="mt-0.5 truncate text-[17px] leading-tight text-ink/70">
          {piece.entry.name}
          {piece.foundAt > 0 ? ` · found ${formatDate(piece.foundAt)}` : ""}
          {piece.recallCount > 0
            ? ` · ${MASTERY_LEVEL_LABEL[masteryLevel(piece)]} ×${piece.recallCount}`
            : ""}
        </div>
      </div>
      <button
        type="button"
        className="px-btn px-btn-xs shrink-0"
        onClick={() => onViewEntry(piece.entry)}
      >
        Read note
      </button>
    </div>
  );
}

function TopicSection({
  topic,
  onViewEntry,
}: {
  topic: JournalTopic;
  onViewEntry: (entry: FsEntry) => void;
}) {
  const ratio = topic.total > 0 ? Math.min(1, topic.found / topic.total) : 0;
  return (
    <section className="border-[3px] border-ink/15 bg-ink/[0.02] p-2.5">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h3 className="min-w-0 flex-1 truncate font-pixel text-[10px] uppercase text-ink">
          {topic.title}
        </h3>
        <span className="shrink-0 font-pixel text-[8px] uppercase text-ink/75">
          {topic.found} of {topic.total} found
        </span>
      </div>
      <div className="mb-2 h-2 w-full border-2 border-ink/40 bg-ink/10" aria-hidden="true">
        <div className="h-full bg-moss" style={{ width: `${Math.round(ratio * 100)}%` }} />
      </div>
      {topic.pieces.length === 0 ? (
        <div className="pixel-inset p-3 text-[19px] leading-tight text-ink/65">
          Not explored yet. Open any of the {topic.total} note{topic.total === 1 ? "" : "s"} in
          this topic to find your first piece.
        </div>
      ) : (
        <div className="space-y-1.5">
          {topic.pieces.map((piece) => (
            <PieceRow key={piece.entryId} piece={piece} onViewEntry={onViewEntry} />
          ))}
        </div>
      )}
    </section>
  );
}

export function KnowledgeJournalPanel({
  rootName,
  focus,
  onClose,
  onViewEntry,
}: {
  rootName: string;
  /** Set when opened from a building's topic display: start on that building's topics. */
  focus?: { regionName: string; titles: string[] } | null;
  onClose: () => void;
  onViewEntry: (entry: FsEntry) => void;
}) {
  const [journal, setJournal] = useState<KnowledgeJournal | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [showAll, setShowAll] = useState(false);

  // A new building focus always starts on that building's topics.
  const focusKey = focus ? `${focus.regionName}:${focus.titles.join("|")}` : "";
  useEffect(() => {
    setShowAll(false);
  }, [focusKey]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    api
      .get_knowledge_journal()
      .then((j) => {
        if (alive) setJournal(j);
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

  const focusTitles = focus ? focus.titles.map((t) => t.toLowerCase()) : [];
  const focusMatches =
    journal && focusTitles.length > 0
      ? journal.topics.filter((t) => focusTitles.includes(t.title.toLowerCase()))
      : [];
  const showingBuilding = !!(focus && !showAll && focusMatches.length > 0);
  const topics = showingBuilding ? focusMatches : journal?.topics ?? [];
  const started = topics.filter((t) => t.found > 0).length;
  const foundShown = topics.reduce((sum, t) => sum + t.found, 0);

  return (
    <PanelFrame
      title="Knowledge Journal"
      eyebrow={
        showingBuilding && focus
          ? `${rootName} · ${focus.regionName} topics`
          : `${rootName} · found pieces`
      }
      onClose={onClose}
      footer={
        journal ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[18px] text-ink/75">
            <span>
              {foundShown} piece{foundShown === 1 ? "" : "s"} found
            </span>
            <span>
              {started} of {topics.length} topic
              {topics.length === 1 ? "" : "s"} started
            </span>
          </div>
        ) : undefined
      }
    >
      <div className="space-y-4">
        <div className="paper-note p-3 text-[20px] leading-tight text-ink/85">
          <span className="font-pixel text-[9px] uppercase text-[#7a4a1c]">How this works</span>
          <p className="mt-1">
            Every note you open gives one piece: a key point, a topic or its subject. Pieces
            fill topics as you explore, so you can see what you know and what is still
            unopened.
          </p>
          {focus && (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t-2 border-ink/15 pt-2">
              <span className="text-[18px] leading-tight text-ink/75">
                {focus.titles.length === 0
                  ? `${focus.regionName} has no topics yet. Showing all topics.`
                  : showingBuilding
                    ? `Showing the topics of ${focus.regionName}.`
                    : showAll
                      ? "Showing all topics."
                      : `No journal topics match ${focus.regionName} yet. Showing all topics.`}
              </span>
              {focus.titles.length > 0 && (
                <button
                  type="button"
                  className="px-btn px-btn-xs"
                  onClick={() => setShowAll((v) => !v)}
                >
                  {showAll ? `Back to ${focus.regionName}` : "Show all topics"}
                </button>
              )}
            </div>
          )}
        </div>

        {loading && <LoadingRow label="Opening the journal..." />}
        {!loading && error && (
          <ErrorBanner message={error} onRetry={() => setAttempt((n) => n + 1)} />
        )}
        {!loading && !error && journal && journal.topics.length === 0 && (
          <div className="pixel-inset p-4 text-[21px] leading-tight text-ink/75">
            No topics yet. Open a note from the world or search; the first piece you find
            will start your journal.
          </div>
        )}
        {!loading && !error && journal && topics.length > 0 && (
          <div className="space-y-3">
            {topics.map((topic) => (
              <TopicSection key={topic.title} topic={topic} onViewEntry={onViewEntry} />
            ))}
          </div>
        )}
      </div>
    </PanelFrame>
  );
}
