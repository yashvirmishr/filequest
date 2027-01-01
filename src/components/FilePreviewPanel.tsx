import { useEffect, useRef, useState, type ReactNode } from "react";
import type {
  DocumentInsight,
  FileMetadata,
  FilePreview,
  FsEntry,
  KnowledgePiece,
  RelatedFile,
  StudyItem,
  StudyStatus,
} from "../contracts/types";
import { api } from "../lib/api";
import { learnFromNote } from "../lib/learnerProfile";
import { recordQuestEvent } from "../lib/quests";
import {
  displayExtension,
  errorMessage,
  formatBytes,
  formatDateTime,
  KIND_META,
  kindForEntry,
  kindFromApi,
} from "../lib/format";
import { EntryKindBadge, KindBadge } from "./KindBadge";
import { FileReader } from "./FileReader";
import { PanelFrame } from "./PanelFrame";
import { ErrorBanner, LoadingRow, type Notify } from "./Toasts";

const PREVIEW_CHAR_LIMIT = 8000;

export function FilePreviewPanel({
  entryId,
  onClose,
  notify,
  onOpened,
  onBrowseFolder,
  isFavourite = false,
  onToggleFavourite,
  onOpenEntry,
  onStudyChanged,
  onKnowledgeFound,
}: {
  entryId: number;
  onClose: () => void;
  notify: Notify;
  onOpened?: (entry: FsEntry) => void;
  onBrowseFolder?: (entry: FsEntry) => void;
  isFavourite?: boolean;
  onToggleFavourite?: (entry: FsEntry) => void;
  onOpenEntry?: (entryId: number) => void;
  /** Called after the study list entry for this file changes. */
  onStudyChanged?: () => void;
  /** Called when opening the note gave a new knowledge piece. */
  onKnowledgeFound?: () => void;
}) {
  const [activeId, setActiveId] = useState(entryId);
  const [localFav, setLocalFav] = useState(false);
  const [meta, setMeta] = useState<FileMetadata | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState<"open" | "reveal" | "copy" | null>(null);

  const [preview, setPreview] = useState<FilePreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const [insight, setInsight] = useState<DocumentInsight | null>(null);
  const [insightLoading, setInsightLoading] = useState(false);
  const [insightError, setInsightError] = useState<string | null>(null);
  const [related, setRelated] = useState<RelatedFile[]>([]);
  const [relatedLoading, setRelatedLoading] = useState(false);
  const [relatedError, setRelatedError] = useState<string | null>(null);
  const [aiEnabled, setAiEnabled] = useState(false);
  const [summarising, setSummarising] = useState(false);

  // --- Study list state (per file: todo / doing / done + note) ---
  const [study, setStudy] = useState<StudyItem | null>(null);
  const [studyNote, setStudyNote] = useState("");
  const [studyBusy, setStudyBusy] = useState(false);

  // --- Knowledge piece found by opening this note (v0.4.0) ---
  const [knowledge, setKnowledge] = useState<KnowledgePiece | null>(null);

  // --- Clean in-app reader overlay (v0.5.0) ---
  const [readerOpen, setReaderOpen] = useState(false);

  // The local learner engine learns about the learner from every opened note.
  const learnedForRef = useRef<number | null>(null);
  useEffect(() => {
    if (!preview || preview.kind === "error" || learnedForRef.current === activeId) return;
    learnedForRef.current = activeId;
    const result = learnFromNote({
      name: meta?.entry.name ?? "",
      relativePath: meta?.entry.relativePath ?? "",
      text: preview.text,
    });
    if (result.learned.length > 0) {
      notify("info", `Learner profile updated: ${result.learned.slice(0, 2).join(", ")}`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview, meta, activeId]);
  const onKnowledgeFoundRef = useRef(onKnowledgeFound);
  useEffect(() => {
    onKnowledgeFoundRef.current = onKnowledgeFound;
  }, [onKnowledgeFound]);

  useEffect(() => {
    setActiveId(entryId);
    setLocalFav(false);
  }, [entryId]);

  // Load the study-list state for the current file.
  useEffect(() => {
    let alive = true;
    setStudy(null);
    setStudyNote("");
    setKnowledge(null);
    api
      .list_study_items()
      .then((items) => {
        if (!alive) return;
        const mine = items.find((i) => i.entryId === activeId) ?? null;
        setStudy(mine);
        setStudyNote(mine?.note ?? "");
      })
      .catch(() => {
        if (alive) setStudy(null);
      });
    return () => {
      alive = false;
    };
  }, [activeId, attempt]);

  const applyStudy = (item: StudyItem | null): void => {
    setStudy(item);
    setStudyNote(item?.note ?? "");
    onStudyChanged?.();
  };

  const handleStudyStatus = async (status: StudyStatus): Promise<void> => {
    setStudyBusy(true);
    try {
      const draft = studyNote.trim();
      // Send the note only when it differs, so an untouched note is never clobbered.
      const item = await api.set_study_item(activeId, status, draft !== (study?.note ?? "") ? draft : null);
      applyStudy(item);
      if (status === "done") {
        recordQuestEvent({ type: "study_done", entryId: activeId });
      }
      const label = status === "doing" ? "studying" : status;
      notify("info", `${item.entry.name} is now ${label} on your study list.`);
    } catch (err) {
      notify("error", errorMessage(err));
    } finally {
      setStudyBusy(false);
    }
  };

  const handleStudyRemove = async (): Promise<void> => {
    setStudyBusy(true);
    try {
      await api.remove_study_item(activeId);
      applyStudy(null);
      notify("info", "Removed from your study list.");
    } catch (err) {
      notify("error", errorMessage(err));
    } finally {
      setStudyBusy(false);
    }
  };

  const handleStudyNoteBlur = async (): Promise<void> => {
    if (!study) return;
    const draft = studyNote.trim();
    if (draft === study.note) return;
    try {
      const item = await api.set_study_item(activeId, study.status, draft);
      setStudy(item);
      onStudyChanged?.();
    } catch (err) {
      notify("error", errorMessage(err));
    }
  };

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    setMeta(null);
    api
      .get_file_metadata(activeId)
      .then((m) => {
        if (alive) setMeta(m);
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
  }, [activeId, attempt]);

  useEffect(() => {
    let alive = true;
    setPreviewLoading(true);
    setPreview(null);
    api
      .get_file_preview(activeId)
      .then((p) => {
        if (!alive) return;
        setPreview(p);
        if (p.kind !== "error") {
          recordQuestEvent({ type: "review_file", entryId: activeId });
          // Opening a note gives one knowledge piece the first time only.
          void api
            .mark_file_found(activeId)
            .then((result) => {
              if (!alive) return;
              setKnowledge(result.piece);
              if (result.isNew) {
                notify("success", `Knowledge found: ${result.piece.text}`);
                onKnowledgeFoundRef.current?.();
              }
            })
            .catch(() => {
              /* the knowledge loop is optional; the preview still works */
            });
        }
      })
      .catch((err) => {
        if (alive) {
          setPreview({
            entryId: activeId,
            kind: "error",
            text: null,
            truncated: false,
            imageDataUrl: null,
            message: errorMessage(err),
          });
        }
      })
      .finally(() => {
        if (alive) setPreviewLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [activeId, attempt]);

  useEffect(() => {
    let alive = true;
    setInsight(null);
    setInsightError(null);
    setRelated([]);
    setRelatedError(null);
    setInsightLoading(true);
    setRelatedLoading(true);
    api
      .get_document_insight(activeId)
      .then((ins) => {
        if (alive) setInsight(ins);
      })
      .catch((err) => {
        if (alive) setInsightError(errorMessage(err));
      })
      .finally(() => {
        if (alive) setInsightLoading(false);
      });
    api
      .get_related_files(activeId, 5)
      .then((rel) => {
        if (alive) setRelated(rel);
      })
      .catch((err) => {
        if (alive) setRelatedError(errorMessage(err));
      })
      .finally(() => {
        if (alive) setRelatedLoading(false);
      });
    api
      .get_ai_status()
      .then((st) => {
        if (alive) setAiEnabled(st.enabled);
      })
      .catch(() => {
        if (alive) setAiEnabled(false);
      });
    return () => {
      alive = false;
    };
  }, [activeId, attempt]);

  const entry = meta?.entry ?? null;
  const isFolder = entry?.entryType === "folder";
  // Prefer the backend's classify_kind result when it is present.
  const kind = meta
    ? kindFromApi(meta.kind) ?? (entry ? kindForEntry(entry) : null)
    : entry
      ? kindForEntry(entry)
      : null;
  const kindMeta = kind ? KIND_META[kind] : null;
  const isFav = activeId === entryId ? isFavourite : localFav;

  const navigateTo = (id: number) => {
    if (id === activeId) return;
    if (onOpenEntry) onOpenEntry(id);
    else setActiveId(id);
  };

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

  const handleSummarise = async () => {
    setSummarising(true);
    try {
      const result = await api.summarize_file(activeId);
      setInsight(result);
      setInsightError(null);
      notify("success", "Document insight generated.");
    } catch (err) {
      notify("error", errorMessage(err));
    } finally {
      setSummarising(false);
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

          {!isFolder && (
            <div>
              <div className="mb-1.5 font-pixel text-[9px] uppercase text-ink/80">
                Preview
              </div>
              <PreviewBody preview={preview} loading={previewLoading} />
            </div>
          )}

          {!isFolder && knowledge && (
            <div className="border-[3px] border-moss bg-moss/10 px-3 py-2">
              <div className="font-pixel text-[8px] uppercase tracking-wider text-ink/75">
                Knowledge piece · {knowledge.topic}
              </div>
              <div className="mt-1 break-words text-[21px] leading-tight text-ink">
                {knowledge.text}
              </div>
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
              <>
                {(preview?.text || preview?.kind === "image") && (
                  <button
                    type="button"
                    className="px-btn px-btn-primary"
                    onClick={() => setReaderOpen(true)}
                    disabled={!meta.exists}
                  >
                    Read
                  </button>
                )}
                <button
                  type="button"
                  className={preview?.text || preview?.kind === "image" ? "px-btn" : "px-btn px-btn-primary"}
                  onClick={handleOpen}
                  disabled={busy != null || !meta.exists}
                >
                  {busy === "open" ? "Opening..." : "Open with OS"}
                </button>
              </>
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
                  const wasFavourite = isFav;
                  if (activeId !== entryId) setLocalFav(!wasFavourite);
                  onToggleFavourite(entry);
                  notify(
                    "info",
                    wasFavourite
                      ? `Removed ${entry.name} from favourites.`
                      : `Added ${entry.name} to favourites.`,
                  );
                }}
              >
                {isFav ? "Remove favourite" : "Add to favourites"}
              </button>
            )}
          </div>

          {!isFolder && (
            <div className="border-t-[3px] border-ink/30 pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-pixel text-[9px] uppercase text-ink">Study list</div>
                {study && (
                  <span className="font-pixel text-[8px] uppercase text-ink/65">
                    {study.status === "doing"
                      ? "Studying"
                      : study.status === "todo"
                        ? "To study"
                        : "Done"}
                  </span>
                )}
              </div>

              {!study ? (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="px-btn px-btn-sm px-btn-primary"
                    onClick={() => void handleStudyStatus("todo")}
                    disabled={studyBusy}
                  >
                    Add to study list
                  </button>
                  <span className="text-[18px] leading-tight text-ink/70">
                    Queue this file to revise later — it shows on your Study Desk.
                  </span>
                </div>
              ) : (
                <div className="mt-2 space-y-2">
                  <div className="flex flex-wrap gap-2">
                    {(["todo", "doing", "done"] as StudyStatus[]).map((status) => (
                      <button
                        key={status}
                        type="button"
                        aria-pressed={study.status === status}
                        className={`px-btn px-btn-xs ${study.status === status ? "px-btn-primary" : ""}`}
                        onClick={() => void handleStudyStatus(status)}
                        disabled={studyBusy}
                      >
                        {status === "todo" ? "To study" : status === "doing" ? "Studying" : "Done"}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="px-btn px-btn-xs"
                      onClick={() => void handleStudyRemove()}
                      disabled={studyBusy}
                    >
                      Remove
                    </button>
                  </div>
                  <label className="block">
                    <span className="font-pixel text-[8px] uppercase text-ink/65">Note</span>
                    <textarea
                      value={studyNote}
                      onChange={(e) => setStudyNote(e.target.value)}
                      onBlur={() => void handleStudyNoteBlur()}
                      rows={2}
                      maxLength={500}
                      placeholder="What do you need from this file?"
                      className="pixel-input mt-1 resize-y"
                    />
                  </label>
                </div>
              )}
            </div>
          )}

          {!isFolder && (
            <div className="border-t-[3px] border-ink/30 pt-3">
              <div className="flex items-center justify-between gap-2">
                <div className="font-pixel text-[9px] uppercase text-ink">Insight</div>
                {insight?.provider && (
                  <span className="text-[16px] text-ink/75">via {insight.provider}</span>
                )}
              </div>

              {insightLoading && (
                <div className="mt-2 text-[19px] text-ink/75">Checking for insight...</div>
              )}

              {!insightLoading && !insight && insightError && (
                <div
                  role="alert"
                  className="mt-2 flex flex-wrap items-center justify-between gap-2 border-2 border-rose bg-rose/10 px-2.5 py-2 text-[18px] leading-tight text-[#7d2a3d]"
                >
                  <span className="min-w-0 flex-1 break-words">
                    Could not check for an existing insight: {insightError}
                  </span>
                  <button
                    type="button"
                    className="px-btn px-btn-xs shrink-0"
                    onClick={() => setAttempt((n) => n + 1)}
                  >
                    Retry
                  </button>
                </div>
              )}

              {!insightLoading && insight && <InsightView insight={insight} />}

              {!insightLoading && !insight && !insightError && (
                <div className="mt-2 space-y-2">
                  {aiEnabled ? (
                    <>
                      <p className="text-[19px] leading-tight text-ink/80">
                        No insight has been generated for this document yet.
                      </p>
                      <button
                        type="button"
                        className="px-btn px-btn-sm px-btn-primary"
                        onClick={() => void handleSummarise()}
                        disabled={summarising}
                      >
                        {summarising ? "Summarising..." : "Summarise this document"}
                      </button>
                    </>
                  ) : (
                    <p className="text-[19px] leading-tight text-ink/75">
                      AI insights are off. Enable AI features in AI Settings to summarise
                      this document.
                    </p>
                  )}
                </div>
              )}

              {relatedLoading && (
                <div className="mt-4 text-[19px] text-ink/75">
                  Finding related documents...
                </div>
              )}

              {!relatedLoading && relatedError && (
                <div
                  role="alert"
                  className="mt-4 flex flex-wrap items-center justify-between gap-2 border-2 border-rose bg-rose/10 px-2.5 py-2 text-[18px] leading-tight text-[#7d2a3d]"
                >
                  <span className="min-w-0 flex-1 break-words">
                    Could not load related documents: {relatedError}
                  </span>
                  <button
                    type="button"
                    className="px-btn px-btn-xs shrink-0"
                    onClick={() => setAttempt((n) => n + 1)}
                  >
                    Retry
                  </button>
                </div>
              )}

              {!relatedLoading && related.length > 0 && (
                <div className="mt-4">
                  <div className="mb-1.5 font-pixel text-[8px] uppercase tracking-wider text-ink/80">
                    Related documents
                  </div>
                  <div className="space-y-1.5">
                    {related.map((rel) => (
                      <button
                        key={rel.entry.id}
                        type="button"
                        className="flex w-full items-center gap-2 border-2 border-ink/25 bg-ink/[0.04] px-2 py-1.5 text-left hover:border-ink/50 hover:bg-amber/20"
                        onClick={() => navigateTo(rel.entry.id)}
                        title={rel.reason}
                      >
                        <EntryKindBadge entry={rel.entry} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-pixel text-[9px] leading-relaxed text-ink">
                            {rel.entry.name}
                          </span>
                          <span className="block truncate text-[17px] leading-tight text-ink/75">
                            {rel.reason}
                          </span>
                        </span>
                        <span className="shrink-0 font-pixel text-[8px] uppercase text-ink/65">
                          Open →
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
      {readerOpen && entry && (
        <FileReader
          title={entry.name}
          pathLabel={entry.relativePath}
          preview={preview}
          loading={previewLoading}
          onClose={() => setReaderOpen(false)}
          onOpenExternal={() => void handleOpen()}
          onReveal={() => void handleReveal()}
        />
      )}
    </PanelFrame>
  );
}

function PreviewBody({
  preview,
  loading,
}: {
  preview: FilePreview | null;
  loading: boolean;
}) {
  if (loading) {
    return <div className="text-[19px] text-ink/75">Preparing preview...</div>;
  }
  if (!preview) return null;

  const text = preview.text;
  if ((preview.kind === "text" || preview.kind === "pdf" || preview.kind === "docx") && text) {
    const clipped = text.slice(0, PREVIEW_CHAR_LIMIT);
    const wasCut = preview.truncated || text.length > PREVIEW_CHAR_LIMIT;
    return (
      <div>
        <pre className="pixel-scroll pixel-inset max-h-56 overflow-auto whitespace-pre-wrap break-words p-3 text-[17px] leading-snug text-ink/90">
          <code style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" }}>
            {clipped}
          </code>
        </pre>
        {wasCut && (
          <div className="mt-1 text-[17px] text-ink/75">
            Preview truncated to the first {PREVIEW_CHAR_LIMIT.toLocaleString()} characters.
          </div>
        )}
      </div>
    );
  }

  if (preview.kind === "image") {
    if (preview.imageDataUrl) {
      return (
        <img
          src={preview.imageDataUrl}
          alt="File preview"
          className="max-h-56 w-auto border-[3px] border-ink bg-deep object-contain"
          style={{ imageRendering: "pixelated" }}
        />
      );
    }
    return (
      <div className="pixel-inset p-3 text-[19px] leading-tight text-ink/80">
        {preview.message ?? "Image preview is not available."}
      </div>
    );
  }

  const fallback =
    preview.kind === "too_large"
      ? "This file is too large to preview inline. Open it with your system app instead."
      : preview.kind === "error"
        ? "This file could not be previewed."
        : "No inline preview is available for this file type. Open it with your system app instead.";
  return (
    <div className="pixel-inset p-3 text-[19px] leading-tight text-ink/80">
      {preview.message ?? fallback}
    </div>
  );
}

function InsightView({ insight }: { insight: DocumentInsight }) {
  return (
    <div className="mt-2 space-y-2.5">
      {insight.summary && (
        <p className="paper-note p-2.5 text-[20px] leading-tight text-ink/90">
          {insight.summary}
        </p>
      )}
      <div className="flex flex-wrap gap-1.5">
        {insight.subject && (
          <span className="border-2 border-ink/50 bg-water/20 px-2 py-0.5 font-pixel text-[8px] uppercase text-ink">
            {insight.subject}
          </span>
        )}
        {insight.docType && (
          <span className="border-2 border-ink/50 bg-amber/25 px-2 py-0.5 font-pixel text-[8px] uppercase text-ink">
            {insight.docType}
          </span>
        )}
        {insight.topics.map((topic) => (
          <span
            key={topic}
            className="border-2 border-ink/40 bg-ink/5 px-2 py-0.5 text-[17px] leading-tight text-ink"
          >
            {topic}
          </span>
        ))}
      </div>
      {insight.keyPoints.length > 0 && (
        <ul className="space-y-1">
          {insight.keyPoints.map((point, i) => (
            <li key={i} className="flex items-start gap-2 text-[19px] leading-tight text-ink/85">
              <span className="mt-1 inline-block h-2 w-2 shrink-0 bg-amber" />
              <span>{point}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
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
