/**
 * Turn a captured note or imported link excerpt into editable drafts:
 * flashcards and multiple-choice quiz questions. No AI: deterministic text
 * rules (definition lines, heading + paragraph, cloze on key terms/numbers).
 * The learner edits, keeps or drops each draft before it becomes a deck.
 */
import { extractSentences } from "./studyPractice";
import { makeReviewItem, type ReviewItem } from "./review";

export interface DraftCard {
  id: string;
  include: boolean;
  front: string;
  back: string;
}

export interface DraftQuiz {
  id: string;
  include: boolean;
  prompt: string;
  options: string[];
  answerIndex: number;
  explanation: string;
}

export interface NoteDraft {
  cards: DraftCard[];
  quiz: DraftQuiz[];
}

const MAX_CARDS = 8;
const MAX_QUIZ = 6;
/** Pronouns and filler words that make useless "What is X?" subjects. */
const BAD_SUBJECTS = new Set([
  "this", "that", "these", "those", "there", "here", "it", "its", "he", "she",
  "they", "them", "we", "you", "i", "which", "what", "who", "one", "some",
  "many", "most", "all", "each", "both", "such", "the", "a", "an",
]);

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

function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

function hashSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function normalizeTerm(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/** Remove the "Source: https://…" line added by link capture. */
function contentLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !/^source:\s*https?:\/\//i.test(line) && !/^https?:\/\/\S+$/i.test(line));
}

function blankOut(sentence: string, term: string): string | null {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(^|[^A-Za-z0-9])${escaped}([^A-Za-z0-9]|$)`, "i");
  const match = sentence.match(re);
  if (!match) return null;
  const full = match[0];
  const at = full.toLowerCase().indexOf(term.toLowerCase());
  if (at < 0) return null;
  const start = (match.index ?? 0) + at;
  return `${sentence.slice(0, start)}____${sentence.slice(start + term.length)}`;
}

function keyTerms(sentence: string): string[] {
  const words = sentence.match(/[A-Za-z][A-Za-z'-]+/g) ?? [];
  const seen = new Map<string, number>();
  for (const word of words) {
    const key = normalizeTerm(word);
    if (key.length < 5) continue;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  const out: string[] = [];
  for (const word of words) {
    const key = normalizeTerm(word);
    if (key.length < 5 || STOPWORDS.has(key)) continue;
    if ((seen.get(key) ?? 0) !== 1) continue;
    if (!out.some((t) => normalizeTerm(t) === key)) out.push(word);
  }
  return out;
}

function arrangeQuiz(
  id: string,
  prompt: string,
  answer: string,
  distractors: string[],
  explanation: string,
  seed: number,
): DraftQuiz | null {
  const wrong: string[] = [];
  for (const d of distractors) {
    if (!d || d === answer) continue;
    if (wrong.some((w) => w.toLowerCase() === d.toLowerCase())) continue;
    wrong.push(d);
    if (wrong.length >= 3) break;
  }
  if (wrong.length < 2) return null;
  const rotation = seed % wrong.length;
  const rotated = [...wrong.slice(rotation), ...wrong.slice(0, rotation)];
  const answerIndex = seed % (rotated.length + 1);
  const options = [...rotated];
  options.splice(answerIndex, 0, answer);
  return { id, include: true, prompt, options, answerIndex, explanation };
}

interface Candidate {
  front: string;
  back: string;
}

/** Generate flashcards + quiz drafts from a note title and its text. */
export function buildNoteDraft(title: string, text: string): NoteDraft {
  const lines = contentLines(text);
  const cards: Candidate[] = [];
  const seenFronts = new Set<string>();

  const pushCard = (front: string, back: string) => {
    const f = front.replace(/\s+/g, " ").trim();
    const b = back.replace(/\s+/g, " ").trim();
    if (f.length < 4 || b.length < 2) return;
    const key = f.toLowerCase();
    if (seenFronts.has(key)) return;
    seenFronts.add(key);
    cards.push({ front: clip(f, 220), back: clip(b, 300) });
  };

  // 1. Heading followed by a paragraph: "# Photosynthesis" + explanation.
  for (let i = 0; i < lines.length; i++) {
    const heading = lines[i].match(/^#{1,4}\s+(.+)$/);
    if (!heading) continue;
    const term = heading[1].replace(/[#*_`]/g, "").trim();
    if (term.split(/\s+/).length > 7) continue;
    if (normalizeTerm(term) === normalizeTerm(title)) continue;
    const next = lines.slice(i + 1).find((l) => !/^#{1,4}\s+/.test(l));
    if (!next) continue;
    const back = next.replace(/^[-*•]\s+/, "");
    if (back.length < 12 || /^https?:\/\//i.test(back)) continue;
    pushCard(term.endsWith("?") ? term : `What is ${term}?`, back);
  }

  // 2. "Term: definition" and "Term – definition" bullets/lines.
  for (const line of lines) {
    if (/^#{1,4}\s+/.test(line)) continue;
    const clean = line.replace(/^[-*•]\s+/, "");
    const pair = clean.match(/^(.{2,60}?)\s*(?::|—|–|\s-\s)\s+(.{8,})$/);
    if (!pair) continue;
    const term = pair[1].replace(/[#*_`]/g, "").trim();
    const def = pair[2].trim();
    if (/^source$/i.test(term) || /^https?:\/\//i.test(def)) continue;
    if (term.includes("://") || term.split(/\s+/).length > 7) continue;
    pushCard(term.endsWith("?") ? term : `What is ${term}?`, def);
  }

  // 3. Definition sentences, numeric cloze and key-term cloze from sentences.
  const sentences = extractSentences(lines.join("\n"));
  for (const sentence of sentences) {
    if (cards.length >= MAX_CARDS) break;
    if (sentence.endsWith("?")) continue;
    // "Term: definition" lines were already turned into cards above.
    if (/^.{2,60}?:\s/.test(sentence)) continue;
    const def = sentence.match(/^(.{3,48}?)\s+(?:is|are|means)\s+(.{6,})$/i);
    if (def) {
      const subject = def[1].trim();
      const words = subject.split(/\s+/);
      const firstWord = normalizeTerm(words[0] ?? "");
      if (words.length <= 6 && !BAD_SUBJECTS.has(firstWord)) {
        pushCard(`What is ${subject}?`, def[2].replace(/[.]$/, "").trim());
        continue;
      }
    }
    const number = sentence.match(/\d+(?:[.,]\d+)?(?:\s?[A-Za-z%°]{1,6})?/);
    if (number) {
      const prompt = blankOut(sentence, number[0].trim());
      if (prompt && prompt.length <= 260) {
        pushCard(prompt, number[0].trim());
        continue;
      }
    }
    const terms = keyTerms(sentence).sort(
      (a, b) => b.length - a.length || a.localeCompare(b),
    );
    for (const term of terms.slice(0, 2)) {
      const prompt = blankOut(sentence, term);
      if (!prompt) continue;
      pushCard(prompt, term);
      break;
    }
  }

  // 4. Fallback: one overview card so the preview is never empty when text exists.
  if (cards.length === 0) {
    if (sentences.length > 0) {
      pushCard(
        `What is “${clip(title, 60)}” about?`,
        clip(sentences.slice(0, 2).join(" "), 260),
      );
    } else if (lines.length > 0) {
      pushCard(`What is “${clip(title, 60)}” about?`, clip(lines.join(" "), 260));
    }
  }

  const limited = cards.slice(0, MAX_CARDS);
  const draftCards: DraftCard[] = limited.map((c, i) => ({
    id: `card-${i + 1}`,
    include: true,
    front: c.front,
    back: c.back,
  }));

  // Quiz questions come from the cards whose answers are short enough to read.
  const quizPool = limited
    .map((c) => c.back.trim())
    .filter((b) => b.length > 0 && b.length <= 90);
  const draftQuiz: DraftQuiz[] = [];
  limited.forEach((c, i) => {
    if (draftQuiz.length >= MAX_QUIZ) return;
    if (c.back.trim().length > 90) return;
    const prompt = c.front;
    if (prompt.length > 220 || prompt.length < 6) return;
    const distractors = quizPool.filter(
      (b) => b.toLowerCase() !== c.back.trim().toLowerCase(),
    );
    const seed = hashSeed(prompt + "|" + c.back);
    const q = arrangeQuiz(
      `quiz-${draftQuiz.length + 1}`,
      prompt,
      c.back.trim(),
      distractors,
      `From your note “${clip(title, 50)}”.`,
      seed,
    );
    if (q) draftQuiz.push(q);
    void i;
  });

  return { cards: draftCards, quiz: draftQuiz };
}

/** Convert the included, filled-in drafts into scheduled review items. */
export function draftToItems(
  deckId: string,
  draft: NoteDraft,
  now = Date.now(),
): ReviewItem[] {
  const items: ReviewItem[] = [];
  draft.cards.forEach((card, index) => {
    if (!card.include) return;
    const front = card.front.trim();
    const back = card.back.trim();
    if (!front || !back) return;
    items.push(
      makeReviewItem(
        {
          id: `${deckId}:card:${index}:${hashSeed(front).toString(36)}`,
          kind: "card",
          prompt: front,
          answer: back,
        },
        now,
      ),
    );
  });
  draft.quiz.forEach((q, index) => {
    if (!q.include) return;
    const prompt = q.prompt.trim();
    const options = q.options.map((o) => o.trim()).filter((o, i, all) => o && all.indexOf(o) === i);
    if (!prompt || options.length < 2) return;
    const correct = (q.options[q.answerIndex] ?? "").trim();
    const answerIndex = options.indexOf(correct);
    if (answerIndex < 0) return;
    items.push(
      makeReviewItem(
        {
          id: `${deckId}:quiz:${index}:${hashSeed(prompt).toString(36)}`,
          kind: "quiz",
          prompt,
          answer: correct,
          options,
          answerIndex,
          explanation: q.explanation.trim(),
        },
        now,
      ),
    );
  });
  return items;
}

/** True when a quiz draft can be saved (prompt, at least two options, valid answer). */
export function quizDraftValid(q: Pick<DraftQuiz, "prompt" | "options" | "answerIndex">): boolean {
  const prompt = q.prompt.trim();
  const filled = q.options.filter((o) => o.trim().length > 0);
  if (!prompt || filled.length < 2) return false;
  const correct = (q.options[q.answerIndex] ?? "").trim();
  return filled.some((o) => o.trim() === correct);
}
