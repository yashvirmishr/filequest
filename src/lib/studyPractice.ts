/**
 * Deterministic flashcards and quizzes built from study-list files, their
 * extracted preview text, topics and personal notes. No AI is needed.
 */

export interface PracticeItem {
  entryId: number;
  name: string;
  relativePath: string;
  note: string;
}

export interface PracticeSource extends PracticeItem {
  previewText: string | null;
  topics: string[];
}

export interface Flashcard {
  id: string;
  entryId: number;
  front: string;
  back: string;
}

export interface QuizQuestion {
  id: string;
  prompt: string;
  options: string[];
  answerIndex: number;
  explanation: string;
}

function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

/** Pull readable sentences out of extracted document text. */
export function extractSentences(text: string | null | undefined): string[] {
  if (!text) return [];
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#") && !/^path:/i.test(line));
  const sentences: string[] = [];
  for (const rawLine of lines) {
    const line = rawLine.replace(/^[-*•]\s+/, "");
    for (const part of line.split(/(?<=[.!?])\s+/)) {
      const sentence = part.replace(/\s+/g, " ").trim();
      if (sentence.length >= 24 && sentence.length <= 320) sentences.push(sentence);
    }
  }
  const seen = new Set<string>();
  return sentences.filter((sentence) => {
    const key = sentence.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function buildPracticeSources(
  items: PracticeItem[],
  previewTexts: ReadonlyMap<number, string | null>,
  collections: ReadonlyArray<{ title: string; entryIds: number[] }>,
): PracticeSource[] {
  return items.map((item) => ({
    entryId: item.entryId,
    name: item.name,
    relativePath: item.relativePath || item.name,
    note: item.note.trim(),
    previewText: previewTexts.get(item.entryId) ?? null,
    topics: collections
      .filter((collection) => collection.entryIds.includes(item.entryId))
      .map((collection) => collection.title),
  }));
}

export function buildFlashcards(sources: PracticeSource[]): Flashcard[] {
  const cards: Flashcard[] = [];
  for (const source of sources) {
    const before = cards.length;
    const sentences = extractSentences(source.previewText);
    if (sentences.length > 0) {
      cards.push({
        id: `${source.entryId}:overview`,
        entryId: source.entryId,
        front: `What is “${source.name}” about?`,
        back: clip(sentences.slice(0, 2).join(" "), 260),
      });
    }
    if (source.topics.length > 0) {
      cards.push({
        id: `${source.entryId}:topics`,
        entryId: source.entryId,
        front: `Which topics does “${source.name}” cover?`,
        back: source.topics.join(", "),
      });
    }
    if (source.note) {
      cards.push({
        id: `${source.entryId}:note`,
        entryId: source.entryId,
        front: `What did you note down for “${source.name}”?`,
        back: source.note,
      });
    }
    if (cards.length === before) {
      cards.push({
        id: `${source.entryId}:location`,
        entryId: source.entryId,
        front: `Where in your folder is “${source.name}”?`,
        back: source.relativePath,
      });
    }
  }
  return cards;
}

function arrangeQuestion(
  id: string,
  prompt: string,
  correct: string,
  distractors: string[],
  explanation: string,
  seed: number,
): QuizQuestion | null {
  const wrong: string[] = [];
  for (const distractor of distractors) {
    if (distractor && distractor !== correct && !wrong.includes(distractor)) wrong.push(distractor);
    if (wrong.length >= 3) break;
  }
  if (wrong.length === 0) return null;
  const rotation = seed % wrong.length;
  const rotated = [...wrong.slice(rotation), ...wrong.slice(0, rotation)];
  const answerIndex = seed % (rotated.length + 1);
  const options = [...rotated];
  options.splice(answerIndex, 0, correct);
  return { id, prompt, options, answerIndex, explanation };
}

export function buildQuiz(sources: PracticeSource[]): QuizQuestion[] {
  if (sources.length < 2) return [];
  const names = sources.map((source) => source.name);
  const questions: QuizQuestion[] = [];

  sources.forEach((source, index) => {
    const others = names.filter((name) => name !== source.name);
    const sentences = extractSentences(source.previewText);
    if (sentences.length > 0) {
      const question = arrangeQuestion(
        `${source.entryId}:line`,
        `Which file contains this line? “${clip(sentences[0], 140)}”`,
        source.name,
        others,
        `That line is from ${source.name} (${source.relativePath}).`,
        index,
      );
      if (question) questions.push(question);
    }
    if (source.topics.length > 0) {
      const question = arrangeQuestion(
        `${source.entryId}:file-topic`,
        `Which file is about “${source.topics[0]}”?`,
        source.name,
        others,
        `${source.name} is filed under “${source.topics[0]}”.`,
        index + 1,
      );
      if (question) questions.push(question);
    }
  });

  const topicNames = new Set<string>();
  for (const source of sources) for (const topic of source.topics) topicNames.add(topic);
  if (topicNames.size >= 2) {
    sources.forEach((source, index) => {
      if (source.topics.length === 0) return;
      const correct = source.topics[0];
      const wrongTopics = [...topicNames].filter((topic) => !source.topics.includes(topic));
      const question = arrangeQuestion(
        `${source.entryId}:topic`,
        `Which topic fits “${source.name}”?`,
        correct,
        wrongTopics,
        `${source.name} is grouped with “${correct}”.`,
        index + 2,
      );
      if (question) questions.push(question);
    });
  }

  const out: QuizQuestion[] = [];
  const seen = new Set<string>();
  for (const question of questions) {
    const key = `${question.prompt}|${question.options.join("|")}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(question);
    if (out.length >= 8) break;
  }
  return out;
}
