import { useState } from "react";
import { api } from "../lib/api";
import { errorMessage } from "../lib/format";
import {
  buildNoteDraft,
  draftToItems,
  quizDraftValid,
  type DraftCard,
  type DraftQuiz,
  type NoteDraft,
} from "../lib/noteDeck";
import { addDeck, pickNoteEntry, type NoteDeck } from "../lib/review";
import { safeGet } from "../lib/storage";
import { PanelFrame } from "./PanelFrame";
import { type Notify } from "./Toasts";

const INBOX_KEY = "filequest.inbox.v1";
const NOTE_TYPES: Array<{ id: "note" | "link"; label: string }> = [
  { id: "note", label: "Paste a note" },
  { id: "link", label: "Save a link" },
];

interface Payload {
  cleanTitle: string;
  content: string;
  cleanUrl: string | null;
  folder: string;
}

/**
 * Capture a new note straight into the Inbox folder, then preview and edit
 * the flashcards and quiz questions generated from it before saving.
 * FileQuest never fetches web pages; you always decide what text to keep.
 */
export function NoteCapturePanel({
  onClose,
  notify,
  onSaved,
  onStartReview,
}: {
  onClose: () => void;
  notify: Notify;
  /** Called after the note is written and the index is refreshed. */
  onSaved?: () => void | Promise<void>;
  /** Open the review session for the deck that was just saved. */
  onStartReview?: (deckId: string) => void;
}) {
  const [step, setStep] = useState<"edit" | "preview">("edit");
  const [mode, setMode] = useState<"note" | "link">("note");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [url, setUrl] = useState("");
  const [excerpt, setExcerpt] = useState("");
  const [inbox, setInbox] = useState(() => safeGet(INBOX_KEY) ?? "Inbox");
  const [draft, setDraft] = useState<NoteDraft | null>(null);
  const [payload, setPayload] = useState<Payload | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const buildPayload = (): Payload | null => {
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError("Give the note a title first.");
      return null;
    }
    let content = body.trim();
    let cleanUrl: string | null = null;
    if (mode === "link") {
      const candidate = url.trim();
      if (!/^https?:\/\/\S+$/i.test(candidate)) {
        setError("Enter a full link starting with http:// or https://");
        return null;
      }
      cleanUrl = candidate;
      const notes = excerpt.trim();
      content = `Source: ${candidate}${notes ? `\n\n${notes}` : ""}`;
    }
    if (!content) {
      setError(
        mode === "link"
          ? "Paste the part of the page you want to keep."
          : "Write something to save.",
      );
      return null;
    }
    return { cleanTitle, content, cleanUrl, folder: inbox.trim() || "Inbox" };
  };

  const goPreview = () => {
    setError(null);
    const next = buildPayload();
    if (!next) return;
    setPayload(next);
    setDraft(buildNoteDraft(next.cleanTitle, next.content));
    setStep("preview");
  };

  const updateDraft = (fn: (current: NoteDraft) => NoteDraft) => {
    setDraft((current) => (current ? fn(current) : current));
  };

  const patchCard = (id: string, patch: Partial<DraftCard>) =>
    updateDraft((d) => ({
      ...d,
      cards: d.cards.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    }));

  const patchQuiz = (id: string, patch: Partial<DraftQuiz>) =>
    updateDraft((d) => ({
      ...d,
      quiz: d.quiz.map((q) => (q.id === id ? { ...q, ...patch } : q)),
    }));

  const addCard = () =>
    updateDraft((d) => ({
      ...d,
      cards: [
        ...d.cards,
        { id: `card-new-${Date.now().toString(36)}`, include: true, front: "", back: "" },
      ],
    }));

  const addQuiz = () =>
    updateDraft((d) => ({
      ...d,
      quiz: [
        ...d.quiz,
        {
          id: `quiz-new-${Date.now().toString(36)}`,
          include: true,
          prompt: "",
          options: ["", "", "", ""],
          answerIndex: 0,
          explanation: "",
        },
      ],
    }));

  const save = async (startReview: boolean) => {
    if (!draft) return;
    const data = payload ?? buildPayload();
    if (!data) return;
    const deckId = `deck-${Date.now().toString(36)}`;
    const items = draftToItems(deckId, draft);
    if (startReview && items.length === 0) {
      setError("Keep at least one card or question to start a review.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const notePath = await api.create_note(data.cleanTitle, data.content, data.folder);
      // Refresh the index so the new note appears in the world right away.
      await api.rescan_directory().catch(() => undefined);
      // Link the deck to the note's index entry so ratings count as recall
      // evidence for mastery and district progress.
      let entryId: number | null = null;
      try {
        const fileName = notePath.split(/[\\/]/).pop() ?? "";
        if (fileName) {
          const hits = await api.search_files(fileName, 20);
          entryId = pickNoteEntry(notePath, hits)?.id ?? null;
        }
      } catch {
        entryId = null;
      }
      if (items.length > 0) {
        const linkedItems = items.map((item) => ({ ...item, entryId }));
        const deck: NoteDeck = {
          id: deckId,
          entryId,
          title: data.cleanTitle,
          kind: mode,
          sourceUrl: data.cleanUrl,
          folder: data.folder,
          notePath,
          createdAt: Date.now(),
          items: linkedItems,
        };
        addDeck(deck);
      }
      await onSaved?.();
      const savedCount = items.length;
      notify(
        "success",
        savedCount > 0
          ? `Saved “${data.cleanTitle}” · ${savedCount} review item${savedCount === 1 ? "" : "s"} ready.`
          : `Saved “${data.cleanTitle}” to ${data.folder}.`,
      );
      if (startReview && savedCount > 0 && onStartReview) {
        onStartReview(deckId);
      } else {
        onClose();
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (step === "preview" && draft) {
    const includedCards = draft.cards.filter((c) => c.include && c.front.trim() && c.back.trim()).length;
    const includedQuiz = draft.quiz.filter((q) => q.include && quizDraftValid(q)).length;
    const total = includedCards + includedQuiz;

    return (
      <PanelFrame
        title="Preview & Edit"
        eyebrow={`${includedCards} card${includedCards === 1 ? "" : "s"} · ${includedQuiz} quiz question${includedQuiz === 1 ? "" : "s"} from “${payload?.cleanTitle ?? title.trim()}”`}
        onClose={onClose}
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2 text-[18px] text-ink/75">
            <span>Edit any card or question. Untick what you do not want to keep.</span>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="px-btn px-btn-sm"
                onClick={() => {
                  setStep("edit");
                  setError(null);
                }}
                disabled={busy}
              >
                Back
              </button>
              <button
                type="button"
                className="px-btn px-btn-sm"
                onClick={() => void save(false)}
                disabled={busy}
              >
                {busy ? "Saving..." : total > 0 ? "Save note + deck" : "Save note"}
              </button>
              {total > 0 && onStartReview && (
                <button
                  type="button"
                  className="px-btn px-btn-sm px-btn-primary"
                  onClick={() => void save(true)}
                  disabled={busy}
                >
                  {busy ? "Saving..." : "Save & start review"}
                </button>
              )}
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          {payload?.cleanUrl && (
            <div className="paper-note p-2 text-[18px] leading-tight text-ink/80">
              <span className="font-pixel text-[8px] uppercase text-[#7a4a1c]">Source link</span>
              <div className="mt-0.5 break-all">{payload.cleanUrl}</div>
            </div>
          )}

          <div className="paper-note p-3 text-[18px] leading-tight text-ink/85">
            After you save, you review these items and rate each one{" "}
            <strong>Again</strong>, <strong>Hard</strong>, <strong>Good</strong> or{" "}
            <strong>Easy</strong>. That rating sets the next-review date.
          </div>

          <section aria-label="Flashcards">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-pixel text-[10px] uppercase tracking-wider text-ink">
                Flashcards ({draft.cards.length})
              </h3>
              <button type="button" className="px-btn px-btn-sm" onClick={addCard}>
                + Add card
              </button>
            </div>
            {draft.cards.length === 0 && (
              <p className="mt-2 text-[19px] text-ink/70">
                No cards yet. Add one by hand, or go Back and add more text.
              </p>
            )}
            <div className="mt-2 space-y-2">
              {draft.cards.map((card, index) => (
                <div key={card.id} className="pixel-inset p-3">
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-2 font-pixel text-[8px] uppercase tracking-wider text-ink/75">
                      <input
                        type="checkbox"
                        checked={card.include}
                        onChange={(e) => patchCard(card.id, { include: e.target.checked })}
                        aria-label={`Include flashcard ${index + 1}`}
                      />
                      Card {index + 1}
                    </label>
                    <button
                      type="button"
                      className="px-btn px-btn-xs"
                      onClick={() =>
                        updateDraft((d) => ({
                          ...d,
                          cards: d.cards.filter((c) => c.id !== card.id),
                        }))
                      }
                      aria-label={`Remove flashcard ${index + 1}`}
                    >
                      Remove
                    </button>
                  </div>
                  <div className="mt-2 grid gap-2 md:grid-cols-2">
                    <label className="block">
                      <span className="font-pixel text-[8px] uppercase tracking-wider text-ink/70">
                        Front
                      </span>
                      <textarea
                        className="pixel-input pixel-scroll mt-1 min-h-[64px] w-full resize-y text-[19px]"
                        aria-label={`Card ${index + 1} front`}
                        value={card.front}
                        onChange={(e) => patchCard(card.id, { front: e.target.value })}
                        maxLength={300}
                      />
                    </label>
                    <label className="block">
                      <span className="font-pixel text-[8px] uppercase tracking-wider text-ink/70">
                        Back
                      </span>
                      <textarea
                        className="pixel-input pixel-scroll mt-1 min-h-[64px] w-full resize-y text-[19px]"
                        aria-label={`Card ${index + 1} back`}
                        value={card.back}
                        onChange={(e) => patchCard(card.id, { back: e.target.value })}
                        maxLength={500}
                      />
                    </label>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section aria-label="Quiz questions">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-pixel text-[10px] uppercase tracking-wider text-ink">
                Quiz questions ({draft.quiz.length})
              </h3>
              <button type="button" className="px-btn px-btn-sm" onClick={addQuiz}>
                + Add question
              </button>
            </div>
            {draft.quiz.length === 0 && (
              <p className="mt-2 text-[19px] text-ink/70">
                No quiz questions yet. Add one by hand, or add more cards first so
                there are enough answers for wrong choices.
              </p>
            )}
            <div className="mt-2 space-y-2">
              {draft.quiz.map((q, qIndex) => (
                <div key={q.id} className="pixel-inset p-3">
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-2 font-pixel text-[8px] uppercase tracking-wider text-ink/75">
                      <input
                        type="checkbox"
                        checked={q.include}
                        onChange={(e) => patchQuiz(q.id, { include: e.target.checked })}
                        aria-label={`Include quiz question ${qIndex + 1}`}
                      />
                      Question {qIndex + 1}
                    </label>
                    <button
                      type="button"
                      className="px-btn px-btn-xs"
                      onClick={() =>
                        updateDraft((d) => ({
                          ...d,
                          quiz: d.quiz.filter((item) => item.id !== q.id),
                        }))
                      }
                      aria-label={`Remove quiz question ${qIndex + 1}`}
                    >
                      Remove
                    </button>
                  </div>
                  <label className="mt-2 block">
                    <span className="font-pixel text-[8px] uppercase tracking-wider text-ink/70">
                      Question
                    </span>
                    <textarea
                      className="pixel-input pixel-scroll mt-1 min-h-[52px] w-full resize-y text-[19px]"
                      aria-label={`Question ${qIndex + 1} prompt`}
                      value={q.prompt}
                      onChange={(e) => patchQuiz(q.id, { prompt: e.target.value })}
                      maxLength={300}
                    />
                  </label>
                  <div className="mt-2 space-y-1.5">
                    <span className="font-pixel text-[8px] uppercase tracking-wider text-ink/70">
                      Options (pick the correct one)
                    </span>
                    {q.options.map((option, optionIndex) => (
                      <div key={optionIndex} className="flex items-center gap-2">
                        <input
                          type="radio"
                          name={`correct-${q.id}`}
                          checked={q.answerIndex === optionIndex}
                          onChange={() => patchQuiz(q.id, { answerIndex: optionIndex })}
                          aria-label={`Mark option ${optionIndex + 1} correct`}
                        />
                        <input
                          className="pixel-input w-full text-[19px]"
                          aria-label={`Question ${qIndex + 1} option ${optionIndex + 1}`}
                          value={option}
                          onChange={(e) => {
                            const next = [...q.options];
                            next[optionIndex] = e.target.value;
                            patchQuiz(q.id, { options: next });
                          }}
                          maxLength={160}
                        />
                        {q.options.length > 2 && (
                          <button
                            type="button"
                            className="px-btn px-btn-xs shrink-0"
                            onClick={() => {
                              const next = q.options.filter((_, i) => i !== optionIndex);
                              const nextAnswer =
                                q.answerIndex === optionIndex
                                  ? 0
                                  : optionIndex < q.answerIndex
                                    ? q.answerIndex - 1
                                    : q.answerIndex;
                              patchQuiz(q.id, {
                                options: next,
                                answerIndex: Math.min(Math.max(0, nextAnswer), next.length - 1),
                              });
                            }}
                            aria-label={`Remove question ${qIndex + 1} option ${optionIndex + 1}`}
                          >
                            ×
                          </button>
                        )}
                      </div>
                    ))}
                    {q.options.length < 5 && (
                      <button
                        type="button"
                        className="px-btn px-btn-xs"
                        onClick={() => patchQuiz(q.id, { options: [...q.options, ""] })}
                      >
                        + Add option
                      </button>
                    )}
                  </div>
                  <label className="mt-2 block">
                    <span className="font-pixel text-[8px] uppercase tracking-wider text-ink/70">
                      Why (shown after answering)
                    </span>
                    <input
                      className="pixel-input mt-1 w-full text-[19px]"
                      aria-label={`Question ${qIndex + 1} explanation`}
                      value={q.explanation}
                      onChange={(e) => patchQuiz(q.id, { explanation: e.target.value })}
                      maxLength={220}
                    />
                  </label>
                  {q.include && !quizDraftValid(q) && (
                    <p className="mt-1.5 text-[18px] leading-tight text-[#7d2a3d]">
                      Fill in the question, at least two options, and pick the correct one
                      to keep this question.
                    </p>
                  )}
                </div>
              ))}
            </div>
          </section>

          {error && (
            <div className="border-[3px] border-rose bg-rose/10 px-3 py-2 text-[19px] leading-tight text-[#7d2a3d]">
              {error}
            </div>
          )}
        </div>
      </PanelFrame>
    );
  }

  return (
    <PanelFrame
      title="Add a Note"
      eyebrow={`Saved as a markdown file in ${inbox.trim() || "Inbox"}`}
      onClose={onClose}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2 text-[18px] text-ink/75">
          <span>Nothing is uploaded. The note stays in your school folder.</span>
          <button type="button" className="px-btn px-btn-sm" onClick={onClose}>
            Cancel
          </button>
        </div>
      }
    >
      <div className="space-y-3">
        <div className="paper-note p-3 text-[19px] leading-tight text-ink/85">
          <span className="font-pixel text-[9px] uppercase text-[#7a4a1c]">
            Why add a note here?
          </span>
          <p className="mt-1">
            Every note you save becomes a place in your world and a page in your journal.
            Next you preview the flashcards and quiz questions made from it, edit them, and
            review them with ratings that set the next-review date.
          </p>
        </div>

        <div className="flex flex-wrap gap-2" role="group" aria-label="Note type">
          {NOTE_TYPES.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`border-[3px] px-3 py-1.5 font-pixel text-[9px] uppercase leading-none ${
                mode === t.id
                  ? "border-ink bg-amber text-deep"
                  : "border-ink/40 bg-ink/5 text-ink/85 hover:bg-amber/20"
              }`}
              onClick={() => {
                setMode(t.id);
                setError(null);
              }}
            >
              {t.label}
            </button>
          ))}
        </div>

        <label className="block">
          <span className="font-pixel text-[8px] uppercase tracking-wider text-ink/75">
            Title
          </span>
          <input
            className="pixel-input mt-1.5 w-full"
            aria-label="Note title"
            placeholder={mode === "link" ? "e.g. Cell structure — BBC Bitesize" : "e.g. Photosynthesis summary"}
            maxLength={100}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>

        {mode === "link" && (
          <label className="block">
            <span className="font-pixel text-[8px] uppercase tracking-wider text-ink/75">
              Link
            </span>
            <input
              className="pixel-input mt-1.5 w-full"
              aria-label="Note link"
              placeholder="https://..."
              maxLength={500}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          </label>
        )}

        <label className="block">
          <span className="font-pixel text-[8px] uppercase tracking-wider text-ink/75">
            {mode === "link" ? "Excerpt you want to learn" : "Note text"}
          </span>
          <textarea
            className="pixel-input pixel-scroll mt-1.5 min-h-[160px] w-full resize-y"
            aria-label={mode === "link" ? "Note excerpt" : "Note text"}
            placeholder={
              mode === "link"
                ? "Paste the important paragraphs here..."
                : "Type or paste your notes. Use - for bullet points, # for headings, and Term: definition for cards."
            }
            maxLength={20000}
            value={mode === "link" ? excerpt : body}
            onChange={(e) => (mode === "link" ? setExcerpt(e.target.value) : setBody(e.target.value))}
          />
        </label>

        <label className="block max-w-[260px]">
          <span className="font-pixel text-[8px] uppercase tracking-wider text-ink/75">
            Folder in your school folder
          </span>
          <input
            className="pixel-input mt-1.5 w-full"
            aria-label="Note folder"
            maxLength={40}
            value={inbox}
            onChange={(e) => setInbox(e.target.value)}
          />
        </label>

        {error && (
          <div className="border-[3px] border-rose bg-rose/10 px-3 py-2 text-[19px] leading-tight text-[#7d2a3d]">
            {error}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="px-btn px-btn-primary" onClick={goPreview}>
            Preview cards →
          </button>
        </div>
      </div>
    </PanelFrame>
  );
}
