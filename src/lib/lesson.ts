/**
 * Deterministic lesson builder — "learn with the tutor" with no AI provider.
 *
 * Turns the extracted text of a building's notes into retrieval-practice
 * questions:
 *   - cloze  : one key term blanked out of a real sentence
 *   - numeric: a number (and unit) blanked out of a real sentence
 *   - define : "X is Y" turned into "What is X?"
 * Every question is a multiple-choice item with plausible distractors drawn
 * from the same notes, so it can be graded offline and instantly.
 */
import { extractSentences } from "./studyPractice";

export interface LessonSource {
  entryId: number;
  name: string;
  text: string;
}

export type LessonKind = "cloze" | "numeric" | "define";

export interface LessonQuestion {
  id: string;
  kind: LessonKind;
  /** The sentence to fill in, or the definition question. */
  prompt: string;
  answer: string;
  options: string[];
  answerIndex: number;
  /** File the blank came from (shown after answering). */
  sourceName: string;
  entryId: number;
}

const STOPWORDS = new Set(
  (
    "about above after again against almost along already although always among another answer " +
    "around because become becomes before being below between beyond both cannot could doing " +
    "during each either enough every first found from further given goes going have having " +
    "here into itself just know known last less like made make many more most much must need " +
    "never next none only other otherwise ought over perhaps rather really said same should " +
    "since some something sometimes still such taken than that their them then there these " +
    "they thing think this those though through thus together under until upon used using " +
    "very want well were what when where whether which while with within without would your " +
    "yours yourself also there's it's don't doesn't isn't wasn't weren't"
  ).split(/\s+/),
);

function hashSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function pickRotation<T>(list: T[], seed: number): T[] {
  if (list.length === 0) return list;
  const k = seed % list.length;
  return [...list.slice(k), ...list.slice(0, k)];
}

function normalizeWord(word: string): string {
  return word.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/gi, "");
}

/** Candidate key terms from one sentence (content words that appear once). */
function keyTerms(sentence: string): string[] {
  const words = sentence.match(/[A-Za-z][A-Za-z'-]+/g) ?? [];
  const seen = new Map<string, number>();
  for (const word of words) {
    const key = normalizeWord(word);
    if (key.length < 4) continue;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  const out: string[] = [];
  for (const word of words) {
    const key = normalizeWord(word);
    if (key.length < 4 || STOPWORDS.has(key)) continue;
    if ((seen.get(key) ?? 0) !== 1) continue;
    if (!out.includes(key)) out.push(key);
  }
  return out;
}

/** All numeric tokens in a sentence that look like real quantities. */
// Units we are willing to swallow after a number. Anything else ("x^3 the …")
// would turn into a nonsense answer, so the number is taken on its own.
const NUMBER_UNITS =
  "hours?|minutes?|seconds?|days?|weeks?|years?|units?|%|°[CF]?|km|kg|cm|mm|ml|ms|m|s|g|h";

function numericTerms(sentence: string): string[] {
  // The lookahead stops a short unit ("h") from matching the start of a longer
  // word ("hours") or an unrelated word ("the").
  const re = new RegExp(`\\d+(?:[.,]\\d+)?(?:\\s?(?:${NUMBER_UNITS})(?![A-Za-z]))?`, "gi");
  return sentence.match(re) ?? [];
}

function blankOut(sentence: string, term: string): string | null {
  const re = new RegExp(`(^|[^A-Za-z0-9])${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^A-Za-z0-9]|$)`, "i");
  if (!re.test(sentence)) return null;
  // Blank the first occurrence only; the second match safeguard keeps it unique.
  const first = sentence.search(re);
  if (first < 0) return null;
  const match = sentence.match(re)?.[0] ?? "";
  const at = match.toLowerCase().indexOf(term.toLowerCase());
  if (at < 0) return null;
  const start = first + at;
  return `${sentence.slice(0, start)}____${sentence.slice(start + term.length)}`;
}

function arrangeOptions(
  answer: string,
  distractors: string[],
  seed: number,
): { options: string[]; answerIndex: number } | null {
  const wrong: string[] = [];
  for (const d of distractors) {
    if (!d || d === answer) continue;
    if (wrong.some((w) => w.toLowerCase() === d.toLowerCase())) continue;
    wrong.push(d);
    if (wrong.length >= 3) break;
  }
  if (wrong.length < 2) return null;
  const rotated = pickRotation(wrong, seed);
  const options = [...rotated];
  const answerIndex = seed % (options.length + 1);
  options.splice(answerIndex, 0, answer);
  return { options, answerIndex };
}

interface RawBlank {
  kind: LessonKind;
  prompt: string;
  answer: string;
  sourceName: string;
  entryId: number;
}

function buildRawBlanks(source: LessonSource, out: RawBlank[]): void {
  const sentences = extractSentences(source.text);
  for (const sentence of sentences) {
    // Numeric blanks first: the best signal-to-noise in STEM notes.
    const numbers = numericTerms(sentence);
    for (const num of numbers.slice(0, 2)) {
      const prompt = blankOut(sentence, num);
      if (prompt && prompt.length <= 320) {
        out.push({
          kind: "numeric",
          prompt,
          answer: num.trim(),
          sourceName: source.name,
          entryId: source.entryId,
        });
        break;
      }
    }

    // Definition pairs: "X is Y" / "X are Y".
    const def = sentence.match(/^(.{3,48}?)\s+(?:is|are)\s+(.{6,})$/i);
    if (def) {
      const rawSubject = def[1].trim();
      // "The gradient of a line is constant" → "What is the gradient of a line?"
      const subject = /^(The|A|An)\s/.test(rawSubject)
        ? rawSubject[0].toLowerCase() + rawSubject.slice(1)
        : rawSubject;
      const predicate = def[2].trim();
      // "This is …" / "It is …" never makes a usable "What is X?" question.
      const pronoun = /^(this|that|it|these|those|there|here|they|we|you|he|she|i|which|what)$/i;
      if (
        subject.split(/\s+/).length <= 6 &&
        !pronoun.test(subject) &&
        !/[?]$/.test(sentence)
      ) {
        out.push({
          kind: "define",
          prompt: `What is ${subject}?`,
          answer: predicate.replace(/[.]$/, "").trim(),
          sourceName: source.name,
          entryId: source.entryId,
        });
      }
    }

    // Cloze: blank the most informative content word.
    const terms = keyTerms(sentence)
      .filter((t) => t.length >= 5)
      .sort((a, b) => b.length - a.length || a.localeCompare(b));
    for (const term of terms.slice(0, 2)) {
      const prompt = blankOut(sentence, term);
      if (!prompt) continue;
      out.push({
        kind: "cloze",
        prompt,
        answer: term,
        sourceName: source.name,
        entryId: source.entryId,
      });
      break;
    }
  }
}

/**
 * Build a deterministic lesson from the notes of one building. Questions are
 * ordered by kind (cloze, numeric, define) and never repeat.
 */
export function buildLesson(
  sources: readonly LessonSource[],
  limit = 12,
): LessonQuestion[] {
  const raw: RawBlank[] = [];
  for (const source of sources) buildRawBlanks(source, raw);

  // Distractor pools: other answers of the same kind (fall back to any kind).
  const termsByKind = new Map<LessonKind, string[]>();
  const allTerms: string[] = [];
  for (const blank of raw) {
    const list = termsByKind.get(blank.kind) ?? [];
    list.push(blank.answer);
    termsByKind.set(blank.kind, list);
    allTerms.push(blank.answer);
  }

  const questions: LessonQuestion[] = [];
  const seen = new Set<string>();
  for (const blank of raw) {
    if (questions.length >= limit) break;
    const key = `${blank.prompt}|${blank.answer.toLowerCase()}`;
    if (seen.has(key)) continue;
    const seed = hashSeed(key);
    const pool = (termsByKind.get(blank.kind) ?? []).filter(
      (t) => t.toLowerCase() !== blank.answer.toLowerCase(),
    );
    const sameLength = pool
      .filter((t) => Math.abs(t.length - blank.answer.length) <= 6)
      .sort((a, b) => a.localeCompare(b));
    const fallback = [...allTerms].filter(
      (t) => t.toLowerCase() !== blank.answer.toLowerCase(),
    );
    const distractors = pickRotation(sameLength.length >= 2 ? sameLength : fallback, seed);
    const arranged = arrangeOptions(blank.answer, distractors, seed);
    if (!arranged) continue;
    seen.add(key);
    questions.push({
      id: `${blank.entryId}:${hashSeed(key)}`,
      kind: blank.kind,
      prompt: blank.prompt,
      answer: blank.answer,
      options: arranged.options,
      answerIndex: arranged.answerIndex,
      sourceName: blank.sourceName,
      entryId: blank.entryId,
    });
  }
  return questions;
}

/** A deterministic hint for the tutor to give without giving the answer away. */export function hintFor(question: LessonQuestion): string {
  const answer = question.answer;
  if (!answer) return "Read it aloud once more — the word is in your notes.";
  const first = answer[0] ?? "?";
  const rest = Math.max(0, answer.trim().split(/\s+/).length - 1);
  if (question.kind === "numeric") {
    return `It is a number with ${answer.length} character${answer.length === 1 ? "" : "s"} — it starts with ${first}.`;
  }
  const shape = answer
    .split(/\s+/)
    .map((word) => word[0] + "_".repeat(Math.max(0, word.length - 1)))
    .join(" ");
  return rest > 0
    ? `Two (or more) words: ${shape}.`
    : `It starts with "${first}" and has ${answer.length} letters: ${shape}.`;
}

function normalizeSentence(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * The full sentence a question was cut from, with the answer put back in.
 * Used as the "why" line on the high-resolution study screen and as the
 * explanation shown after answering in the 8-bit tutor menu.
 */
export function explanationFor(
  question: LessonQuestion,
  sources: readonly LessonSource[],
): string {
  const subject =
    question.kind === "define"
      ? question.prompt.replace(/^What is /i, "").replace(/\?$/, "").trim()
      : "";
  const filled =
    question.kind === "define"
      ? `${subject} is ${question.answer}.`
      : question.prompt.replace("____", question.answer);
  const source = sources.find((s) => s.entryId === question.entryId);
  if (!source) return filled;
  const sentences = extractSentences(source.text);
  const want = normalizeSentence(filled);
  const exact = sentences.find((s) => normalizeSentence(s) === want);
  if (exact) return exact;
  const loose = sentences.find((s) => {
    const n = normalizeSentence(s);
    return n.includes(want) || want.includes(n);
  });
  return loose ?? filled;
}
