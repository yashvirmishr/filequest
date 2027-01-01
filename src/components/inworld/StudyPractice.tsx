import { useEffect, useMemo, useState } from "react";
import type { StudyItem, VirtualCollection } from "../../contracts/types";
import { api } from "../../lib/api";
import { errorMessage } from "../../lib/format";
import {
  buildFlashcards,
  buildPracticeSources,
  buildQuiz,
  type PracticeSource,
} from "../../lib/studyPractice";
import { ErrorBanner, LoadingRow } from "../Toasts";

const MAX_PRACTICE_ITEMS = 12;

/** Flashcards and multiple-choice quiz built from the study list. Works offline. */
export function StudyPractice({
  mode,
  items,
  collections,
}: {
  mode: "cards" | "quiz";
  items: StudyItem[];
  collections: VirtualCollection[];
}) {
  const practiceItems = useMemo(
    () =>
      items.slice(0, MAX_PRACTICE_ITEMS).map((item) => ({
        entryId: item.entryId,
        name: item.entry.name,
        relativePath: item.entry.relativePath || item.entry.name,
        note: item.note,
      })),
    [items],
  );
  const itemKey = practiceItems.map((item) => item.entryId).join(",");

  const [texts, setTexts] = useState<Map<number, string | null>>(new Map());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    if (practiceItems.length === 0) {
      setTexts(new Map());
      setLoading(false);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    Promise.all(
      practiceItems.map(async (item) => {
        try {
          const preview = await api.get_file_preview(item.entryId);
          return [item.entryId, preview.kind === "error" ? null : preview.text] as const;
        } catch {
          return [item.entryId, null] as const;
        }
      }),
    )
      .then((rows) => {
        if (alive) setTexts(new Map(rows));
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
    // Reload previews only when the set of study items changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemKey, attempt]);

  const sources: PracticeSource[] = useMemo(
    () => buildPracticeSources(practiceItems, texts, collections),
    [practiceItems, texts, collections],
  );
  const cards = useMemo(() => buildFlashcards(sources), [sources]);
  const quiz = useMemo(() => buildQuiz(sources), [sources]);

  const [cardIndex, setCardIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  useEffect(() => {
    setCardIndex(0);
    setRevealed(false);
  }, [cards]);

  const [questionIndex, setQuestionIndex] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [correctCount, setCorrectCount] = useState(0);
  const [finished, setFinished] = useState(false);
  useEffect(() => {
    setQuestionIndex(0);
    setSelected(null);
    setCorrectCount(0);
    setFinished(false);
  }, [quiz]);

  if (items.length === 0) {
    return (
      <div className="pixel-inset p-4 text-[19px] leading-tight text-ink/75">
        Your study list is empty. Add files from their preview panel, then come back to
        revise with flashcards or try a quiz.
      </div>
    );
  }
  if (loading) return <LoadingRow label="Building practice from your files..." />;
  if (error) return <ErrorBanner message={error} onRetry={() => setAttempt((n) => n + 1)} />;

  if (mode === "cards") {
    if (cards.length === 0) {
      return (
        <div className="pixel-inset p-4 text-[19px] leading-tight text-ink/75">
          No flashcards yet. Add files with readable text to your study list.
        </div>
      );
    }
    const card = cards[Math.min(cardIndex, cards.length - 1)];
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[18px] text-ink/70">
          <span>
            Card {cardIndex + 1} of {cards.length}
          </span>
          <span>Made from your study list · no AI needed</span>
        </div>
        <div className="pixel-inset p-4">
          <div className="font-pixel text-[8px] uppercase tracking-wider text-ink/65">
            Question
          </div>
          <p className="mt-1.5 text-[23px] leading-tight text-ink">{card.front}</p>
        </div>
        {revealed ? (
          <div className="paper-note p-4">
            <div className="font-pixel text-[8px] uppercase tracking-wider text-[#7a4a1c]">
              Answer
            </div>
            <p className="mt-1.5 text-[22px] leading-tight text-ink/90">{card.back}</p>
          </div>
        ) : (
          <div className="text-[19px] text-ink/70">
            Try to recall it before you flip the card.
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="px-btn px-btn-sm px-btn-primary"
            onClick={() => setRevealed(true)}
            disabled={revealed}
          >
            {revealed ? "Answer shown" : "Show answer"}
          </button>
          {revealed && (
            <>
              <button
                type="button"
                className="px-btn px-btn-sm px-btn-primary"
                onClick={() => {
                  // Self-grade is recall evidence (research: docs/research/D06).
                  void api
                    .record_recall(card.entryId, true)
                    .then(() => window.dispatchEvent(new Event("filequest:recall")))
                    .catch(() => {});
                  if (cardIndex < cards.length - 1) {
                    setCardIndex((i) => Math.min(cards.length - 1, i + 1));
                    setRevealed(false);
                  }
                }}
              >
                Got it
              </button>
              <button
                type="button"
                className="px-btn px-btn-sm"
                onClick={() => {
                  void api.record_recall(card.entryId, false).catch(() => {});

                  // Wrong answers are kept for honesty but never mark recall.
                }}
              >
                Missed it
              </button>
            </>
          )}
          <button
            type="button"
            className="px-btn px-btn-sm"
            disabled={cardIndex === 0}
            onClick={() => {
              setCardIndex((i) => Math.max(0, i - 1));
              setRevealed(false);
            }}
          >
            Previous card
          </button>
          <button
            type="button"
            className="px-btn px-btn-sm"
            disabled={cardIndex >= cards.length - 1}
            onClick={() => {
              setCardIndex((i) => Math.min(cards.length - 1, i + 1));
              setRevealed(false);
            }}
          >
            Next card
          </button>
        </div>
      </div>
    );
  }

  if (quiz.length === 0) {
    return (
      <div className="pixel-inset p-4 text-[19px] leading-tight text-ink/75">
        A quiz needs at least two files on your study list with readable text, so it can
        offer answer choices. Add another file and try again.
      </div>
    );
  }

  if (finished) {
    return (
      <div className="space-y-4">
        <div className="paper-note p-4">
          <div className="font-pixel text-[9px] uppercase tracking-wider text-[#7a4a1c]">
            Quiz complete
          </div>
          <p className="mt-2 text-[24px] leading-tight text-ink">
            You scored {correctCount} / {quiz.length}.
          </p>
        </div>
        <button
          type="button"
          className="px-btn px-btn-sm px-btn-primary"
          onClick={() => {
            setQuestionIndex(0);
            setSelected(null);
            setCorrectCount(0);
            setFinished(false);
          }}
        >
          Try again
        </button>
      </div>
    );
  }

  const question = quiz[Math.min(questionIndex, quiz.length - 1)];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[18px] text-ink/70">
        <span>
          Question {questionIndex + 1} of {quiz.length}
        </span>
        <span>Score: {correctCount}</span>
      </div>
      <div className="pixel-inset p-4">
        <p className="text-[22px] leading-tight text-ink">{question.prompt}</p>
      </div>
      <div className="space-y-1.5" role="group" aria-label="Quiz answers">
        {question.options.map((option, i) => {
          const isCorrect = i === question.answerIndex;
          const picked = selected === i;
          const stateClass =
            selected == null
              ? "hover:border-ink/25 hover:bg-amber/15"
              : isCorrect
                ? "border-moss bg-moss/20"
                : picked
                  ? "border-rose bg-rose/15"
                  : "opacity-70";
          return (
            <button
              key={`${question.id}:${option}`}
              type="button"
              disabled={selected != null}
              className={`flex w-full items-center gap-2.5 border-[3px] border-transparent bg-ink/[0.04] px-2.5 py-2 text-left text-[20px] leading-tight text-ink ${stateClass}`}
              onClick={() => {
                if (selected != null) return;
                setSelected(i);
                if (isCorrect) setCorrectCount((n) => n + 1);
                // Answer = recall evidence; districts unlock from recalled notes.
                void api
                  .record_recall(question.entryId, isCorrect)
                  .then(() => {
                    if (isCorrect) window.dispatchEvent(new Event("filequest:recall"));
                  })
                  .catch(() => {});
              }}
            >
              <span aria-hidden="true" className="font-pixel text-[9px] text-ink/55">
                {String.fromCharCode(65 + i)}
              </span>
              <span className="min-w-0 flex-1">{option}</span>
            </button>
          );
        })}
      </div>
      {selected != null && (
        <div className="space-y-3" aria-live="polite">
          <div
            className={`border-[3px] px-3 py-2 text-[20px] leading-tight ${
              selected === question.answerIndex
                ? "border-moss bg-moss/15 text-ink"
                : "border-rose bg-rose/15 text-[#7d2a3d]"
            }`}
          >
            <span className="font-pixel text-[9px] uppercase">
              {selected === question.answerIndex ? "Correct!" : "Not quite."}
            </span>
            <p className="mt-1">{question.explanation}</p>
          </div>
          <button
            type="button"
            className="px-btn px-btn-sm px-btn-primary"
            onClick={() => {
              if (questionIndex + 1 >= quiz.length) {
                setFinished(true);
                return;
              }
              setQuestionIndex((n) => n + 1);
              setSelected(null);
            }}
          >
            {questionIndex + 1 >= quiz.length ? "See result" : "Next question"}
          </button>
        </div>
      )}
    </div>
  );
}
