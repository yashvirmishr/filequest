import { useCallback, useMemo, useState } from "react";
import { api } from "../lib/api";
import {
  answerFor,
  deckNextReview,
  dueReviewItems,
  formatDueDate,
  formatDueLabel,
  loadDecks,
  RATINGS,
  rateItem,
  ratingScheduleLabel,
  recordReviewAttempt,
  type NoteDeck,
  type ReviewItem,
  type ReviewRating,
} from "../lib/review";
import { PanelFrame } from "./PanelFrame";
import { type Notify } from "./Toasts";

const RATING_LABEL: Record<ReviewRating, string> = {
  again: "Again",
  hard: "Hard",
  good: "Good",
  easy: "Easy",
};

interface Session {
  deckId: string | null;
  deckTitle: string;
  queue: Array<{ deckId: string; itemId: string }>;
  index: number;
  reviewed: number;
  againCount: number;
}

/**
 * Spaced review: shows due flashcards and quiz questions, reveals the answer,
 * then takes one of four ratings (Again / Hard / Good / Easy). Each button
 * shows the next-review date it will set.
 */
export function ReviewPanel({
  onClose,
  notify,
  initialDeckId,
}: {
  onClose: () => void;
  notify: Notify;
  initialDeckId?: string | null;
}) {
  const [decks, setDecks] = useState<NoteDeck[]>(() => loadDecks());
  const [session, setSession] = useState<Session | null>(() => {
    if (!initialDeckId) return null;
    const all = loadDecks();
    const deck = all.find((d) => d.id === initialDeckId);
    if (!deck) return null;
    const due = dueReviewItems(all, Date.now(), initialDeckId);
    if (due.length === 0) return null;
    return {
      deckId: deck.id,
      deckTitle: deck.title,
      queue: due.map((d) => ({ deckId: d.deckId, itemId: d.item.id })),
      index: 0,
      reviewed: 0,
      againCount: 0,
    };
  });
  const [revealed, setRevealed] = useState(false);
  const [pickedOption, setPickedOption] = useState<number | null>(null);
  const [lastRated, setLastRated] = useState<{
    rating: ReviewRating;
    dueAt: number;
  } | null>(null);
  const [now] = useState(() => Date.now());

  const allDue = useMemo(() => dueReviewItems(decks, Date.now()), [decks]);

  const findItem = useCallback(
    (deckId: string, itemId: string): ReviewItem | null => {
      const deck = decks.find((d) => d.id === deckId);
      return deck?.items.find((it) => it.id === itemId) ?? null;
    },
    [decks],
  );

  const startSession = (deckId?: string, title?: string) => {
    const fresh = loadDecks();
    setDecks(fresh);
    const due = dueReviewItems(fresh, Date.now(), deckId ?? null);
    if (due.length === 0) {
      notify("info", "Nothing is due right now. Come back at the next review date.");
      return;
    }
    setSession({
      deckId: deckId ?? null,
      deckTitle: title ?? "All decks",
      queue: due.map((d) => ({ deckId: d.deckId, itemId: d.item.id })),
      index: 0,
      reviewed: 0,
      againCount: 0,
    });
    setRevealed(false);
    setPickedOption(null);
    setLastRated(null);
  };

  const rate = (rating: ReviewRating) => {
    if (!session) return;
    const current = session.queue[session.index];
    if (!current) return;
    const at = Date.now();
    const item = findItem(current.deckId, current.itemId);
    if (!item) return;
    const updated = rateItem(current.deckId, current.itemId, rating, at);
    if (!updated) {
      notify("error", "That card could not be saved. Try again.");
      return;
    }
    setDecks(loadDecks());
    setLastRated({ rating, dueAt: updated.dueAt });
    // Recall evidence: link each rating back to the note the deck came from.
    // The WorldScreen listens for `filequest:recall` and refreshes the journal
    // and overworld (districts unlock from recalled notes).
    const picked = item.kind === "quiz" ? pickedOption : null;
    void recordReviewAttempt(api, item, rating, picked)
      .then((attempt) => {
        if (attempt?.correct) {
          window.dispatchEvent(new Event("filequest:recall"));
        }
      })
      .catch(() => {
        // The rating is already saved locally; mastery refresh is best effort.
      });

    const queue = [...session.queue];
    // "Again" comes back once more before the session ends.
    if (rating === "again") queue.push(current);
    setSession({
      ...session,
      queue,
      index: session.index + 1,
      reviewed: session.reviewed + 1,
      againCount: session.againCount + (rating === "again" ? 1 : 0),
    });
    setRevealed(false);
    setPickedOption(null);
  };

  const closeSession = () => {
    setSession(null);
    setRevealed(false);
    setPickedOption(null);
    setLastRated(null);
  };

  // ---- Active review session -------------------------------------------------
  if (session) {
    const currentRef = session.queue[session.index];
    const current = currentRef ? findItem(currentRef.deckId, currentRef.itemId) : null;

    if (!current) {
      const nextOverall =
        deckNextReview(
          {
            id: "",
            entryId: null,
            title: "",
            kind: "note",
            sourceUrl: null,
            folder: "",
            notePath: null,
            createdAt: 0,
            items: decks.flatMap((d) => d.items),
          },
          Date.now(),
        ) ?? null;
      return (
        <PanelFrame
          title="Session Complete"
          eyebrow={session.deckTitle}
          onClose={onClose}
          footer={
            <div className="flex flex-wrap items-center justify-between gap-2 text-[18px] text-ink/75">
              <span>Ratings save on this device and set the next-review date.</span>
              <div className="flex gap-2">
                <button type="button" className="px-btn px-btn-sm" onClick={closeSession}>
                  Back to decks
                </button>
                <button type="button" className="px-btn px-btn-sm px-btn-primary" onClick={onClose}>
                  Close
                </button>
              </div>
            </div>
          }
        >
          <div className="space-y-3">
            <div className="paper-note p-3 text-[20px] leading-tight text-ink/85">
              <div className="font-pixel text-[10px] uppercase text-[#7a4a1c]">
                Reviewed {session.reviewed} item{session.reviewed === 1 ? "" : "s"}
              </div>
              <p className="mt-1">
                {session.againCount > 0
                  ? `${session.againCount} card${session.againCount === 1 ? "" : "s"} went back to “Again” and will return soon.`
                  : "Every item got a pass rating. Well done."}
              </p>
              {nextOverall !== null && (
                <p className="mt-1">
                  Next review: {formatDueDate(nextOverall)} ({formatDueLabel(nextOverall)}).
                </p>
              )}
            </div>
          </div>
        </PanelFrame>
      );
    }

    const quiz = current.kind === "quiz";
    const chosenCorrect = quiz && pickedOption !== null && pickedOption === current.answerIndex;

    return (
      <PanelFrame
        title="Review"
        eyebrow={`${session.deckTitle} · item ${session.index + 1} of ${session.queue.length} (${session.reviewed} rated)`}
        onClose={onClose}
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2 text-[18px] text-ink/75">
            <span>
              {quiz
                ? "Pick an option, then rate how easy it was."
                : "Try to recall the answer, then reveal it and rate yourself."}
            </span>
            <button type="button" className="px-btn px-btn-sm" onClick={closeSession}>
              Stop review
            </button>
          </div>
        }
      >
        <div className="space-y-3">
          {lastRated && (
            <div
              className="paper-note px-3 py-2 text-[18px] leading-tight text-ink/80"
              role="status"
              data-testid="review-last-rated"
            >
              Rated <strong>{RATING_LABEL[lastRated.rating]}</strong> · Next review:{" "}
              {formatDueDate(lastRated.dueAt)} ({formatDueLabel(lastRated.dueAt, Date.now())})
            </div>
          )}

          <div className="pixel-inset p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="font-pixel text-[8px] uppercase tracking-wider text-[#7a4a1c]">
                {quiz ? "Quiz question" : "Flashcard"}
              </span>
              <span className="text-[17px] text-ink/60">
                Box {current.box + 1} of 5 · next: {formatDueLabel(current.dueAt, Date.now())}
              </span>
            </div>
            <p className="mt-2 text-[24px] leading-snug text-ink" data-testid="review-prompt">
              {current.prompt}
            </p>

            {quiz ? (
              <div className="mt-3 space-y-2" role="group" aria-label="Quiz options">
                {current.options.map((option, index) => {
                  const isPicked = pickedOption === index;
                  const isAnswer = index === current.answerIndex;
                  const style =
                    revealed && isAnswer
                      ? "border-[#3d7a33] bg-[#dff2d8] text-[#234a1c]"
                      : revealed && isPicked && !isAnswer
                        ? "border-rose bg-rose/10 text-[#7d2a3d]"
                        : isPicked
                          ? "border-ink bg-amber/40"
                          : "border-ink/40 bg-ink/5 hover:bg-amber/20";
                  return (
                    <button
                      key={index}
                      type="button"
                      className={`block w-full border-[3px] px-3 py-2 text-left text-[20px] leading-tight ${style}`}
                      disabled={revealed}
                      onClick={() => {
                        setPickedOption(index);
                        setRevealed(true);
                      }}
                    >
                      {option}
                    </button>
                  );
                })}
                {revealed && (
                  <div className="mt-2 border-l-4 border-ink/40 pl-3 text-[19px] leading-tight text-ink/85">
                    <div className="font-pixel text-[8px] uppercase tracking-wider text-ink/70">
                      {chosenCorrect ? "Correct" : "Not quite"}
                    </div>
                    <p className="mt-1">
                      Answer: <strong>{answerFor(current)}</strong>
                    </p>
                    {current.explanation && <p className="mt-0.5">{current.explanation}</p>}
                  </div>
                )}
              </div>
            ) : revealed ? (
              <div className="mt-3 border-t-2 border-ink/15 pt-3 text-[22px] leading-snug text-ink/90">
                <div className="font-pixel text-[8px] uppercase tracking-wider text-ink/60">
                  Answer
                </div>
                <p className="mt-1" data-testid="review-answer">
                  {current.answer}
                </p>
              </div>
            ) : (
              <button
                type="button"
                className="px-btn px-btn-primary mt-4"
                onClick={() => setRevealed(true)}
              >
                Show answer
              </button>
            )}
          </div>

          {revealed && (
            <div className="space-y-2">
              <div className="font-pixel text-[8px] uppercase tracking-wider text-ink/75">
                How did it go? This sets the next-review date.
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="group" aria-label="Ratings">
                {RATINGS.map((rating) => (
                  <button
                    key={rating}
                    type="button"
                    className={`px-btn flex flex-col items-center gap-0.5 ${
                      rating === "good" ? "px-btn-primary" : ""
                    }`}
                    onClick={() => rate(rating)}
                    aria-label={`Rate ${RATING_LABEL[rating]} — next review ${ratingScheduleLabel(current, rating)}`}
                  >
                    <span>{RATING_LABEL[rating]}</span>
                    <span className="text-[15px] normal-case opacity-80">
                      {ratingScheduleLabel(current, rating)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </PanelFrame>
    );
  }

  // ---- Deck overview ---------------------------------------------------------
  return (
    <PanelFrame
      title="Review Cards"
      eyebrow={`${allDue.length} item${allDue.length === 1 ? "" : "s"} due now`}
      onClose={onClose}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2 text-[18px] text-ink/75">
          <span>
            {allDue.length > 0
              ? "Rate each item to set its next-review date."
              : "New cards come from notes you save with “Preview cards”."}
          </span>
          {allDue.length > 0 && (
            <button
              type="button"
              className="px-btn px-btn-sm px-btn-primary"
              onClick={() => startSession()}
            >
              Start review · {allDue.length} due
            </button>
          )}
        </div>
      }
    >
      {decks.length === 0 ? (
        <div className="paper-note p-3 text-[19px] leading-tight text-ink/85">
          <div className="font-pixel text-[9px] uppercase text-[#7a4a1c]">No decks yet</div>
          <p className="mt-1">
            Open Menu → Add a note, paste a note or link excerpt, then choose “Preview
            cards →”. Keep the cards and quiz questions you like and save them as a deck.
            They will show up here, due for your first review right away.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {decks.map((deck) => {
            const due = dueReviewItems([deck], Date.now()).length;
            const nextAt = deckNextReview(deck);
            const cards = deck.items.filter((it) => it.kind === "card").length;
            const quiz = deck.items.length - cards;
            return (
              <div key={deck.id} className="pixel-inset p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-pixel text-[11px] uppercase leading-relaxed text-ink">
                      {deck.title}
                    </div>
                    <div className="mt-0.5 text-[18px] leading-tight text-ink/70">
                      {cards} card{cards === 1 ? "" : "s"} · {quiz} quiz question
                      {quiz === 1 ? "" : "s"}
                      {deck.kind === "link" && deck.sourceUrl ? " · saved link" : ""}
                    </div>
                    {deck.kind === "link" && deck.sourceUrl && (
                      <div className="mt-0.5 truncate text-[17px] text-ink/55">{deck.sourceUrl}</div>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {due > 0 ? (
                      <button
                        type="button"
                        className="px-btn px-btn-sm px-btn-primary"
                        onClick={() => startSession(deck.id, deck.title)}
                      >
                        Review · {due} due
                      </button>
                    ) : (
                      <span className="text-[18px] text-ink/70">
                        {nextAt !== null
                          ? `Next review: ${formatDueDate(nextAt)} (${formatDueLabel(nextAt)})`
                          : "No items"}
                      </span>
                    )}
                  </div>
                </div>
                {due > 0 && nextAt !== null && (
                  <div className="mt-1.5 text-[17px] leading-tight text-ink/60">
                    {due} of {deck.items.length} due now · full deck next:{" "}
                    {formatDueDate(nextAt)} ({formatDueLabel(nextAt)})
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </PanelFrame>
  );
}
