import { useEffect, useMemo, useState } from "react";
import type { FsEntry, WorldRegion } from "../../contracts/types";
import { api } from "../../lib/api";
import { errorMessage } from "../../lib/format";
import { buildLesson, hintFor, type LessonQuestion, type LessonSource } from "../../lib/lesson";
import { tutorForTheme, type TutorSpec } from "../../lib/regionTutors";
import { loadTutorSources, tutorBatch } from "../../lib/tutorNotes";
import { buildFlashcards, buildPracticeSources } from "../../lib/studyPractice";
import { PanelFrame } from "../PanelFrame";
import { LoadingRow } from "../Toasts";

type Mode = "menu" | "quiz" | "cards";

const KIND_LABEL: Record<LessonQuestion["kind"], string> = {
  cloze: "FILL THE BLANK",
  numeric: "NUMBER",
  define: "DEFINE",
};

/**
 * The in-building tutor: an 8-bit lesson screen that drills the notes stored
 * in this region. Everything is generated locally from the extracted text —
 * no AI provider is required.
 */
export function TutorDialogue({
  region,
  files,
  onClose,
  onPreviewEntry,
  onOpenStudyScreen,
}: {
  region: WorldRegion;
  files: FsEntry[];
  onClose: () => void;
  onPreviewEntry: (entryId: number) => void;
  /** Switch to the high-resolution study screen (note + question side by side). */
  onOpenStudyScreen?: () => void;
}) {
  const spec: TutorSpec = useMemo(() => tutorForTheme(region.theme), [region.theme]);
  const [sources, setSources] = useState<LessonSource[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("menu");
  const [questionIndex, setQuestionIndex] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [correct, setCorrect] = useState(0);
  const [hint, setHint] = useState<string | null>(null);
  const [cardIndex, setCardIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);

  const batch = useMemo(() => tutorBatch(files), [files]);
  const fileKey = batch.map((f) => f.id).join(",");

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    if (batch.length === 0) {
      setSources([]);
      setLoading(false);
      return;
    }
    void loadTutorSources(batch, (entryId) => api.get_file_preview(entryId))
      .then((rows) => {
        if (alive) setSources(rows);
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileKey]);

  const questions = useMemo(() => buildLesson(sources, 10), [sources]);
  const cards = useMemo(() => {
    const practice = sources.map((s) => ({
      entryId: s.entryId,
      name: s.name,
      relativePath: s.name,
      note: "",
    }));
    const texts = new Map<number, string | null>(sources.map((s) => [s.entryId, s.text]));
    return buildFlashcards(buildPracticeSources(practice, texts, []));
  }, [sources]);

  const current = questions[questionIndex] ?? null;
  const finished = questions.length > 0 && questionIndex >= questions.length;

  const startQuiz = (only?: LessonQuestion["kind"]) => {
    if (only) {
      const filtered = questions.filter((q) => q.kind === only);
      if (filtered.length > 0) {
        setMode("quiz");
        setQuestionIndex(0);
        setSelected(null);
        setCorrect(0);
        setHint(null);
        return;
      }
    }
    setMode("quiz");
    setQuestionIndex(0);
    setSelected(null);
    setCorrect(0);
    setHint(null);
  };

  const answers = selected !== null && current ? selected === current.answerIndex : false;

  return (
    <PanelFrame
      title={spec.name}
      eyebrow={`${region.name} · ${spec.role}`}
      onClose={onClose}
      className="w-[min(880px,100%)]"
    >
      <div className="min-h-[320px] overflow-y-auto px-4 py-4">
        {loading && <LoadingRow label={`${spec.name} is opening the notes...`} />}

        {!loading && error && (
          <p className="tutor-text text-[#a3243a]">* The pages stuck together: {error}</p>
        )}

        {!loading && !error && sources.length === 0 && (
          <div>
            <p className="tutor-text">
              * There are no readable notes on this shelf yet. Bring me a folder with text files
              and we'll study them together.
            </p>
          </div>
        )}

        {!loading && !error && sources.length > 0 && mode === "menu" && (
          <div>
            <p className="tutor-text">{spec.greeting}</p>
            <p className="mt-2 text-[17px] text-[#6b5a66]">
              {questions.length} questions ready from {sources.length} note
              {sources.length === 1 ? "" : "s"} in this building.
            </p>
            <div className="qm-choices mt-4">
              <button
                type="button"
                className="tutor-choice"
                onClick={() => startQuiz()}
                disabled={questions.length === 0}
              >
                <span className="tutor-marker">♥</span>
                <span>
                  <span className="font-pixel text-[9px] uppercase">1. Quiz me</span>
                  <span className="block text-[18px] text-[#5c4a56]">
                    Mixed questions from every note on this shelf
                  </span>
                </span>
              </button>
              <button
                type="button"
                className="tutor-choice"
                onClick={() => startQuiz("cloze")}
                disabled={!questions.some((q) => q.kind === "cloze")}
              >
                <span className="tutor-marker">♥</span>
                <span>
                  <span className="font-pixel text-[9px] uppercase">2. Fill the blanks</span>
                  <span className="block text-[18px] text-[#5c4a56]">
                    Key terms missing from real sentences
                  </span>
                </span>
              </button>
              <button
                type="button"
                className="tutor-choice"
                onClick={() => {
                  setMode("cards");
                  setCardIndex(0);
                  setFlipped(false);
                }}
                disabled={cards.length === 0}
              >
                <span className="tutor-marker">♥</span>
                <span>
                  <span className="font-pixel text-[9px] uppercase">3. Flashcards</span>
                  <span className="block text-[18px] text-[#5c4a56]">
                    Read the front, recall the back
                  </span>
                </span>
              </button>
              {onOpenStudyScreen && questions.length > 0 && (
                <button type="button" className="tutor-choice" onClick={onOpenStudyScreen}>
                  <span className="tutor-marker">♥</span>
                  <span>
                    <span className="font-pixel text-[9px] uppercase">
                      4. Full-screen study
                    </span>
                    <span className="block text-[18px] text-[#5c4a56]">
                      Note on one side, question on the other
                    </span>
                  </span>
                </button>
              )}
            </div>
          </div>
        )}

        {!loading && !error && mode === "quiz" && current && (
          <div>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <span className="font-pixel text-[8px] uppercase tracking-wider text-[#6b5a66]">
                Question {questionIndex + 1} of {questions.length}
              </span>
              <span className="kind-badge" style={{ background: "#3f6c8e", color: "#f4e4c1" }}>
                {KIND_LABEL[current.kind]}
              </span>
              <span className="font-pixel text-[8px] uppercase text-[#2f6b2f]">
                ✓ {correct} right
              </span>
            </div>

            <p className="tutor-text">{current.prompt}</p>

            <div className="qm-choices mt-3">
              {current.options.map((option, i) => {
                const chosen = selected === i;
                const isAnswer = i === current.answerIndex;
                const state =
                  selected === null
                    ? ""
                    : isAnswer
                      ? " outline outline-2 outline-[#9ee37d]"
                      : chosen
                        ? " outline outline-2 outline-[#ff8e9e]"
                        : "";
                return (
                  <button
                    key={`${current.id}:${i}`}
                    type="button"
                    className={`tutor-choice${state}`}
                    disabled={selected !== null}
                    onClick={() => {
                      setSelected(i);
                      if (isAnswer) setCorrect((c) => c + 1);
                      // Answer = recall evidence for this note (docs/research/D06).
                      void api
                        .record_recall(current.entryId, isAnswer)
                        .then(() => {
                          if (isAnswer) window.dispatchEvent(new Event("filequest:recall"));
                        })
                        .catch(() => {});
                    }}
                  >
                    <span className="tutor-marker">{String.fromCharCode(65 + i)}.</span>
                    <span className="min-w-0 text-[19px] text-[#2b1d2a]">{option}</span>
                  </button>
                );
              })}
            </div>

            {hint && selected === null && (
              <p className="tutor-text mt-2 text-[#8a5a00]">* Hint: {hint}</p>
            )}

            <div className="mt-3 flex flex-wrap items-center gap-2">
              {selected === null && (
                <button
                  type="button"
                  className="qm-btn"
                  onClick={() => setHint(hintFor(current))}
                >
                  Ask {spec.name.split(" ")[0]} for a hint
                </button>
              )}
              {selected !== null && (
                <>
                  <span
                    className="font-pixel text-[9px] uppercase"
                    style={{ color: answers ? "#2f6b2f" : "#a3243a" }}
                  >
                    {answers ? "✓ Correct" : "* Not quite"}
                  </span>
                  <span className="text-[18px] text-[#5c4a56]">
                    From {current.sourceName}
                  </span>
                  <button
                    type="button"
                    className="qm-btn"
                    onClick={() => onPreviewEntry(current.entryId)}
                  >
                    Read the note
                  </button>
                  <button
                    type="button"
                    className="qm-btn qm-btn-primary"
                    onClick={() => {
                      setQuestionIndex((n) => n + 1);
                      setSelected(null);
                      setHint(null);
                    }}
                  >
                    {questionIndex + 1 >= questions.length ? "See result" : "Next question"}
                  </button>
                </>
              )}
              <button type="button" className="qm-btn" onClick={() => setMode("menu")}>
                Back to menu
              </button>
            </div>
          </div>
        )}

        {!loading && !error && mode === "quiz" && finished && (
          <div>
            <p className="tutor-text">
              * That's the lot — you answered {correct} of {questions.length} correctly.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className="qm-btn qm-btn-primary" onClick={() => startQuiz()}>
                Run it again
              </button>
              <button type="button" className="qm-btn" onClick={() => setMode("menu")}>
                Back to menu
              </button>
            </div>
          </div>
        )}

        {!loading && !error && mode === "quiz" && !current && !finished && (
          <p className="tutor-text">* No questions from these notes yet.</p>
        )}

        {!loading && !error && mode === "cards" && (
          <div>
            {cards.length === 0 ? (
              <p className="tutor-text">* Nothing to put on a card yet.</p>
            ) : (
              <>
                <div className="mb-2 font-pixel text-[8px] uppercase text-[#6b5a66]">
                  Card {cardIndex + 1} of {cards.length}
                </div>
                <div className="border-2 border-[#2b1d2a40] px-4 py-6">
                  <div className="font-pixel text-[11px] uppercase leading-relaxed text-[#2b1d2a]">
                    {cards[cardIndex].front}
                  </div>
                  {flipped && (
                    <p className="qm-text mt-3">{cards[cardIndex].back}</p>
                  )}
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="qm-btn qm-btn-primary"
                    onClick={() => setFlipped((f) => !f)}
                  >
                    {flipped ? "Hide answer" : "Show answer"}
                  </button>
                  <button
                    type="button"
                    className="qm-btn"
                    onClick={() => {
                      setCardIndex((i) => (i - 1 + cards.length) % cards.length);
                      setFlipped(false);
                    }}
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    className="qm-btn"
                    onClick={() => {
                      setCardIndex((i) => (i + 1) % cards.length);
                      setFlipped(false);
                    }}
                  >
                    Next card
                  </button>
                  <button type="button" className="qm-btn" onClick={() => setMode("menu")}>
                    Back to menu
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </PanelFrame>
  );
}
