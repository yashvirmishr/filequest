import { useEffect, useMemo, useState } from "react";
import type { FsEntry, WorldRegion } from "../../contracts/types";
import { api } from "../../lib/api";
import { errorMessage } from "../../lib/format";
import {
  buildLesson,
  explanationFor,
  hintFor,
  type LessonQuestion,
  type LessonSource,
} from "../../lib/lesson";
import { tutorForTheme, type TutorSpec } from "../../lib/regionTutors";
import { loadDecks } from "../../lib/review";
import { loadTutorSources, tutorBatch } from "../../lib/tutorNotes";
import { PanelFrame } from "../PanelFrame";
import { LoadingRow } from "../Toasts";

const KIND_LABEL: Record<LessonQuestion["kind"], string> = {
  cloze: "FILL THE BLANK",
  numeric: "NUMBER",
  define: "DEFINE",
};

/** Split the note into the explanation sentence and everything around it. */
function splitNote(text: string, explanation: string): { before: string; hit: string; after: string } {
  const idx = explanation ? text.toLowerCase().indexOf(explanation.toLowerCase()) : -1;
  if (idx < 0) return { before: text, hit: "", after: "" };
  return {
    before: text.slice(0, idx),
    hit: text.slice(idx, idx + explanation.length),
    after: text.slice(idx + explanation.length),
  };
}

/**
 * The high-resolution tutor screen: the note on the left, the question on the
 * right. Everything is generated locally from the extracted note text, and the
 * explanation after each answer is the real sentence the question was cut from.
 */
export function TutorStudyScreen({
  region,
  files,
  onClose,
  onPreviewEntry,
  onOpenReview,
}: {
  region: WorldRegion;
  files: FsEntry[];
  onClose: () => void;
  onPreviewEntry: (entryId: number) => void;
  onOpenReview?: (deckId?: string) => void;
}) {
  const spec: TutorSpec = useMemo(() => tutorForTheme(region.theme), [region.theme]);
  const [sources, setSources] = useState<LessonSource[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [correct, setCorrect] = useState(0);
  const [hint, setHint] = useState<string | null>(null);
  const [peek, setPeek] = useState(true);
  const [shownNote, setShownNote] = useState<number | null>(null);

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
  const current = questions[index] ?? null;
  const finished = questions.length > 0 && index >= questions.length;

  const explanation = useMemo(
    () => (current ? explanationFor(current, sources) : ""),
    [current, sources],
  );

  // Follow the question's own note unless the learner picked another one.
  const noteId = shownNote ?? current?.entryId ?? sources[0]?.entryId ?? null;
  const note = sources.find((s) => s.entryId === noteId) ?? sources[0] ?? null;

  // Spaced review: decks whose note lives in this building and are due now.
  const dueDecks = useMemo(() => {
    const ids = new Set(files.map((f) => f.id));
    const now = Date.now();
    return loadDecks()
      .filter((d) => d.entryId != null && ids.has(d.entryId))
      .map((d) => ({ deck: d, due: d.items.filter((it) => it.dueAt <= now).length }))
      .filter((row) => row.due > 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [files]);

  const answer = (i: number) => {
    if (selected !== null || !current) return;
    setSelected(i);
    const ok = i === current.answerIndex;
    if (ok) setCorrect((c) => c + 1);
    void api
      .record_recall(current.entryId, ok)
      .then(() => {
        if (ok) window.dispatchEvent(new Event("filequest:recall"));
      })
      .catch(() => {});
  };

  const next = () => {
    setIndex((n) => n + 1);
    setSelected(null);
    setHint(null);
    setShownNote(null);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") return;
      if (selected === null && /^[1-4]$/.test(event.key)) {
        const i = Number(event.key) - 1;
        if (current && i < current.options.length) {
          event.preventDefault();
          answer(i);
        }
      } else if (selected !== null && (event.key === "Enter" || event.key === " ")) {
        event.preventDefault();
        next();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <PanelFrame
      title={spec.name}
      eyebrow={`${region.name} · ${spec.role}`}
      onClose={onClose}
      className="w-[min(1180px,100%)]"
    >
      <div data-testid="tutor-study" className="min-h-[420px]">
        {loading && <LoadingRow label={`${spec.name} is opening the notes...`} />}

        {!loading && error && (
          <p className="text-[20px] text-[#a3243a]">* The pages stuck together: {error}</p>
        )}

        {!loading && !error && questions.length === 0 && (
          <p className="text-[20px] text-[#2b1d2a]">
            * There are no readable notes on this shelf yet. Bring me a folder with text files and
            we'll study them together.
          </p>
        )}

        {!loading && !error && questions.length > 0 && (
          <div>
            {/* Progress line */}
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <span className="font-pixel text-[8px] uppercase tracking-wider text-[#6b5a66]">
                {finished ? "Session complete" : `Question ${index + 1} of ${questions.length}`}
              </span>
              <div className="h-[10px] min-w-[140px] flex-1 border-2 border-[#2b1d2a] bg-[#e2cfa6]">
                <div
                  className="h-full bg-[#6b9e5e]"
                  style={{ width: `${Math.round((Math.min(index, questions.length) / questions.length) * 100)}%` }}
                />
              </div>
              <span className="font-pixel text-[8px] uppercase text-[#2f6b2f]">
                {correct} right
              </span>
            </div>

            <div className="grid gap-4 lg:grid-cols-[1.05fr_1fr]">
              {/* ---- Left: the note ---- */}
              <section className="flex min-h-[300px] flex-col border-[3px] border-[#2b1d2a] bg-[#efe0bb]">
                <div className="flex items-center justify-between gap-2 border-b-[2px] border-[#2b1d2a]/40 px-3 py-2">
                  <div className="min-w-0">
                    <div className="font-pixel text-[8px] uppercase tracking-wider text-[#6b5a66]">
                      Your note
                    </div>
                    <div className="truncate text-[19px] text-[#2b1d2a]">
                      {note?.name ?? "—"}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="px-btn px-btn-xs"
                    onClick={() => setPeek((p) => !p)}
                  >
                    {peek ? "Hide note" : "Peek"}
                  </button>
                </div>
                <div className="pixel-scroll max-h-[320px] overflow-y-auto px-3 py-2 text-[19px] leading-snug text-[#2b1d2a]">
                  {note && peek ? (
                    (() => {
                      const parts = splitNote(note.text, selected !== null ? explanation : "");
                      return (
                        <p className="whitespace-pre-wrap">
                          {parts.before}
                          {parts.hit && (
                            <mark className="bg-[#ffe066] px-1 text-[#2b1d2a]">{parts.hit}</mark>
                          )}
                          {parts.after}
                        </p>
                      );
                    })()
                  ) : (
                    <span className="text-[#6b5a66]">
                      {note ? "The note is covered — answer from memory." : "No note loaded."}
                    </span>
                  )}
                </div>
                {sources.length > 1 && (
                  <div className="flex flex-wrap gap-1 border-t-[2px] border-[#2b1d2a]/40 px-3 py-2">
                    {sources.map((s) => (
                      <button
                        key={s.entryId}
                        type="button"
                        className={`px-btn px-btn-xs ${s.entryId === noteId ? "px-btn-primary" : ""}`}
                        onClick={() => setShownNote(s.entryId)}
                      >
                        {s.name.length > 22 ? `${s.name.slice(0, 21)}…` : s.name}
                      </button>
                    ))}
                  </div>
                )}
              </section>

              {/* ---- Right: the question ---- */}
              <section className="flex min-h-[300px] flex-col">
                {!finished && current && (
                  <>
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <span
                        className="kind-badge"
                        style={{ background: "#3f6c8e", color: "#f4e4c1" }}
                      >
                        {KIND_LABEL[current.kind]}
                      </span>
                      <span className="text-[17px] text-[#6b5a66]">from {current.sourceName}</span>
                    </div>

                    <p className="text-[26px] leading-snug text-[#2b1d2a]">{current.prompt}</p>

                    <div className="mt-3 flex flex-col gap-2">
                      {current.options.map((option, i) => {
                        const chosen = selected === i;
                        const isAnswer = i === current.answerIndex;
                        const tone =
                          selected === null
                            ? "border-[#2b1d2a]/25 bg-[#f4e4c1] hover:border-[#b3651f]"
                            : isAnswer
                              ? "border-[#2f6b2f] bg-[#d7ecd0]"
                              : chosen
                                ? "border-[#a3243a] bg-[#f3d3d6]"
                                : "border-[#2b1d2a]/15 bg-[#f4e4c1] opacity-70";
                        return (
                          <button
                            key={`${current.id}:${i}`}
                            type="button"
                            disabled={selected !== null}
                            onClick={() => answer(i)}
                            className={`flex w-full items-start gap-2 border-[3px] px-3 py-2 text-left text-[21px] text-[#2b1d2a] ${tone}`}
                          >
                            <span className="font-pixel text-[9px] text-[#6b5a66]">
                              {i + 1}.
                            </span>
                            <span className="min-w-0 flex-1">{option}</span>
                          </button>
                        );
                      })}
                    </div>

                    {hint && selected === null && (
                      <p className="mt-2 text-[19px] text-[#8a5a00]">* Hint: {hint}</p>
                    )}

                    {selected !== null && (
                      <div
                        data-testid="tutor-feedback"
                        className={`mt-3 border-[3px] px-3 py-2 ${
                          selected === current.answerIndex
                            ? "border-[#2f6b2f] bg-[#d7ecd0]"
                            : "border-[#a3243a] bg-[#f3d3d6]"
                        }`}
                      >
                        <div
                          className="font-pixel text-[9px] uppercase"
                          style={{
                            color: selected === current.answerIndex ? "#2f6b2f" : "#a3243a",
                          }}
                        >
                          {selected === current.answerIndex ? "✓ Correct" : "* Not quite"}
                        </div>
                        {explanation && (
                          <p className="mt-1 text-[19px] text-[#2b1d2a]">{explanation}</p>
                        )}
                      </div>
                    )}

                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      {selected === null ? (
                        <button
                          type="button"
                          className="px-btn px-btn-sm"
                          onClick={() => setHint(hintFor(current))}
                        >
                          Ask {spec.name.split(" ")[0]} for a hint
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="px-btn px-btn-sm px-btn-primary"
                          onClick={next}
                        >
                          {index + 1 >= questions.length ? "See result" : "Next question"}
                        </button>
                      )}
                      <button
                        type="button"
                        className="px-btn px-btn-sm"
                        onClick={() => onPreviewEntry(current.entryId)}
                      >
                        Open the note
                      </button>
                      <span className="ml-auto text-[16px] text-[#6b5a66]">
                        1–4 to answer · Enter for next
                      </span>
                    </div>
                  </>
                )}

                {finished && (
                  <div>
                    <p className="text-[26px] text-[#2b1d2a]">
                      * That's the lot — {correct} of {questions.length} right.
                    </p>
                    <p className="mt-2 text-[19px] text-[#5c4a56]">
                      The notes stay on the left; come back tomorrow and the same shelf will test
                      you again.
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        className="px-btn px-btn-sm px-btn-primary"
                        onClick={() => {
                          setIndex(0);
                          setSelected(null);
                          setCorrect(0);
                          setHint(null);
                          setShownNote(null);
                        }}
                      >
                        Run it again
                      </button>
                      <button type="button" className="px-btn px-btn-sm" onClick={onClose}>
                        Back to the village
                      </button>
                    </div>
                  </div>
                )}
              </section>
            </div>

            {/* ---- Spaced review strip ---- */}
            {dueDecks.length > 0 && onOpenReview && (
              <div className="mt-4 flex flex-wrap items-center gap-2 border-t-[2px] border-[#2b1d2a]/30 pt-3">
                <span className="font-pixel text-[8px] uppercase text-[#6b5a66]">
                  Due for review
                </span>
                {dueDecks.map(({ deck, due }) => (
                  <button
                    key={deck.id}
                    type="button"
                    className="px-btn px-btn-xs"
                    onClick={() => onOpenReview(deck.id)}
                  >
                    {deck.title} · {due} due
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </PanelFrame>
  );
}
