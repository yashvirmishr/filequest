/**
 * Local learner profile engine — learns about the learner from their notes and
 * keeps a small profile on this computer only. Nothing leaves the device.
 *
 * The profile is a suggestion, never a verdict: curriculum/grade are asked
 * once, then notes can refine subjects and (only while the learner has not
 * chosen one) suggest a curriculum. Every signal is shown so the learner can
 * change it at any time.
 */
import type { KnowledgeJournal } from "../contracts/types";
import { safeGet, safeSet } from "./storage";

export const PROFILE_KEY = "filequest.profile.v1";
export const PROFILE_EVENT = "filequest:profile";

export const CURRICULA = ["IB", "IGCSE", "CBSE", "ICSE", "A-Level", "Other"] as const;
export type Curriculum = (typeof CURRICULA)[number];

export const GRADE_OPTIONS: Record<Curriculum, readonly string[]> = {
  IB: ["MYP 1", "MYP 2", "MYP 3", "MYP 4", "MYP 5", "DP 1", "DP 2"],
  IGCSE: ["Year 9", "Year 10", "Year 11"],
  CBSE: ["Class 8", "Class 9", "Class 10", "Class 11", "Class 12"],
  ICSE: ["Class 8", "Class 9", "Class 10", "Class 11", "Class 12"],
  "A-Level": ["AS", "A2"],
  Other: ["School", "College", "Self-study"],
};

export interface ProfileSignal {
  text: string;
  source: string;
  at: number;
}

export interface LearnerProfile {
  curriculum: Curriculum;
  grade: string;
  subjects: string[];
  goal: string;
  /** True once the learner picked a curriculum/grade themselves. */
  chosen: boolean;
  /** Things the local engine noticed in notes (newest first). */
  signals: ProfileSignal[];
  updatedAt: number;
}

export const SUBJECT_PATTERNS: ReadonlyArray<{ subject: string; pattern: RegExp }> = [
  {
    subject: "Mathematics",
    pattern: /\b(math|maths|mathematics|algebra|calculus|geometry|trigonometry|statistics|vectors)\b/i,
  },
  {
    subject: "Physics",
    pattern: /\b(physics|mechanics|electromagnetism|thermodynamics|kinematics|optics)\b/i,
  },
  {
    // "acid" / "base" alone false-positive on "base and height" and similar.
    subject: "Chemistry",
    pattern:
      /\b(chemistry|organic chemistry|titration|mole|electrolysis|alkane|stoichiometry|periodic table|molar)\b/i,
  },
  {
    subject: "Biology",
    pattern: /\b(biology|genetics|photosynthesis|ecosystem|enzyme|cell division|respiration)\b/i,
  },
  {
    subject: "Computer Science",
    pattern: /\b(computer science|programming|python|java|coding|algorithm|data structure|computational)\b/i,
  },
  {
    // "essay" alone pulled in "economics essay" — leave it to document type.
    subject: "English",
    pattern: /\b(english|literature|poetry|poem|grammar|shakespeare|comprehension)\b/i,
  },
  // No `\b`: JS word boundaries are ASCII-only, so `\bहिंदी\b` never matches.
  { subject: "Hindi", pattern: /hindi|sanskrit|हिंदी/i },
  {
    subject: "History",
    pattern: /\b(history|revolution|empire|medieval|world war|civilisation|civilization)\b/i,
  },
  {
    subject: "Geography",
    pattern: /\b(geography|climate|river|plate tectonics|population|urbanisation|urbanization)\b/i,
  },
  {
    subject: "Psychology",
    pattern: /\b(psychology|cognitive|behaviour|behavior|memory|conditioning)\b/i,
  },
  {
    // "micro"/"supply"/"demand" alone matched "micro_organisms" and similar.
    subject: "Economics",
    pattern: /\b(economics|inflation|gdp|monetary policy|fiscal policy|market failure)\b/i,
  },
  { subject: "Business", pattern: /\b(business|marketing|finance|accounting|entrepreneur)\b/i },
];

export interface CurriculumHint {
  curriculum: Curriculum;
  grade: string | null;
  reasons: string[];
}

const CURRICULUM_RULES: ReadonlyArray<{
  curriculum: Curriculum;
  pattern: RegExp;
  weight: number;
  reason: string;
}> = [
  {
    curriculum: "IGCSE",
    pattern: /\b(igcse|gcse|cambridge|0610|0620|0580|0625|0478|mark scheme|paper 4)\b/i,
    weight: 3,
    reason: "Cambridge / IGCSE wording",
  },
  {
    curriculum: "A-Level",
    pattern: /\b(a[- ]?level|as level|a2|9702|9701|9700|9709|paper 5)\b/i,
    weight: 3,
    reason: "A-Level wording",
  },
  {
    curriculum: "IB",
    pattern: /\b(ib|myp|diploma programme|tok|theory of knowledge|internal assessment|extended essay|ib dp)\b/i,
    weight: 2,
    reason: "IB wording",
  },
  {
    curriculum: "CBSE",
    pattern: /\b(cbse|ncert|class 10|class 12|class 9|board exam)\b/i,
    weight: 2,
    reason: "CBSE / NCERT wording",
  },
  {
    curriculum: "ICSE",
    pattern: /\b(icse|isc|cisce)\b/i,
    weight: 3,
    reason: "ICSE / ISC wording",
  },
];

/**
 * Cambridge syllabus codes are unambiguous: 9702 is A-Level Physics, 0610 is
 * IGCSE Biology. A code beats any keyword tie ("A Level Physics 9702 Paper 4"
 * used to resolve to IGCSE because "paper 4" matched first).
 */
const SYLLABUS_CODES: Record<string, Curriculum> = {
  "0610": "IGCSE",
  "0620": "IGCSE",
  "0625": "IGCSE",
  "0580": "IGCSE",
  "0478": "IGCSE",
  "9700": "A-Level",
  "9701": "A-Level",
  "9702": "A-Level",
  "9709": "A-Level",
};

const GRADE_RULES: ReadonlyArray<{ pattern: RegExp; grade: string }> = [
  { pattern: /\b(myp\s*[1-5])\b/i, grade: "MYP" },
  { pattern: /\b(dp\s*[12]|ib\s*dp\s*[12])\b/i, grade: "DP" },
  { pattern: /\byear\s*(9|10|11)\b/i, grade: "Year" },
  { pattern: /\bclass\s*(6|7|8|9|10|11|12)\b/i, grade: "Class" },
  { pattern: /\b(a2|as level)\b/i, grade: "A-Level" },
];

function detectGrade(hay: string): string | null {
  for (const rule of GRADE_RULES) {
    const match = hay.match(rule.pattern);
    if (!match) continue;
    if (rule.grade === "Year") return `Year ${match[1]}`;
    if (rule.grade === "Class") return `Class ${match[1]}`;
    if (rule.grade === "MYP" || rule.grade === "DP") {
      return match[1].toUpperCase().replace(/\s+/g, " ");
    }
    if (rule.grade === "A-Level") {
      // Must match GRADE_OPTIONS["A-Level"] exactly: "AS" or "A2".
      return /^a2$/i.test(match[1]) ? "A2" : "AS";
    }
    return match[0];
  }
  return null;
}

/** Guess curriculum + grade from note text. Returns null when unsure. */
export function detectCurriculum(text: string): CurriculumHint | null {
  if (!text || !text.trim()) return null;
  // File names join words with _ - . so turn those into spaces before matching.
  const hay = text.replace(/[_\-./]+/g, " ");
  const grade = detectGrade(hay);

  // A Cambridge syllabus code is definitive.
  const code = (hay.match(/\b\d{4}\b/g) ?? []).find((value) => value in SYLLABUS_CODES);
  if (code) {
    return {
      curriculum: SYLLABUS_CODES[code],
      grade,
      reasons: [`Cambridge syllabus code ${code}`],
    };
  }

  let best: { curriculum: Curriculum; score: number; reasons: string[] } | null = null;
  for (const rule of CURRICULUM_RULES) {
    if (!rule.pattern.test(hay)) continue;
    const score = rule.weight;
    if (!best || score > best.score) {
      best = { curriculum: rule.curriculum, score, reasons: [rule.reason] };
    }
  }
  if (!best) return null;
  return { curriculum: best.curriculum, grade, reasons: best.reasons };
}

/** Subjects named in one file name or path. */
export function detectSubjectsInText(text: string): string[] {
  if (!text) return [];
  const hay = text.replace(/[_\-./]+/g, " ");
  const found: string[] = [];
  for (const { subject, pattern } of SUBJECT_PATTERNS) {
    if (pattern.test(hay)) found.push(subject);
  }
  return found;
}

export function defaultProfile(): LearnerProfile {
  return {
    curriculum: "Other",
    grade: "",
    subjects: [],
    goal: "",
    chosen: false,
    signals: [],
    updatedAt: 0,
  };
}

export function parseProfile(raw: string | null): LearnerProfile {
  const base = defaultProfile();
  if (!raw) return base;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return base;
    const value = parsed as Record<string, unknown>;
    const curriculum = CURRICULA.includes(value.curriculum as Curriculum)
      ? (value.curriculum as Curriculum)
      : "Other";
    const subjects = Array.isArray(value.subjects)
      ? value.subjects.filter((s): s is string => typeof s === "string" && s.length > 0)
      : [];
    const signals = Array.isArray(value.signals)
      ? value.signals
          .filter(
            (s): s is { text: string; source: string; at: number } =>
              typeof s === "object" &&
              s !== null &&
              typeof (s as { text?: unknown }).text === "string",
          )
          .slice(0, 12)
      : [];
    return {
      curriculum,
      grade: typeof value.grade === "string" ? value.grade : "",
      subjects: [...new Set(subjects)].slice(0, 14),
      goal: typeof value.goal === "string" ? value.goal : "",
      chosen: value.chosen === true,
      signals,
      updatedAt: typeof value.updatedAt === "number" ? value.updatedAt : 0,
    };
  } catch {
    return base;
  }
}

export function loadProfile(): LearnerProfile {
  return parseProfile(safeGet(PROFILE_KEY));
}

function dispatchProfileEvent(): void {
  try {
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
      window.dispatchEvent(new CustomEvent(PROFILE_EVENT));
    }
  } catch {
    // Events are best-effort (tests run without a DOM).
  }
}

export function saveProfile(profile: LearnerProfile): LearnerProfile {
  const next = { ...profile, updatedAt: Date.now() };
  safeSet(PROFILE_KEY, JSON.stringify(next));
  dispatchProfileEvent();
  return next;
}

/** Update profile fields from the UI and mark the profile as chosen. */
export function updateProfile(patch: Partial<LearnerProfile>): LearnerProfile {
  const current = loadProfile();
  return saveProfile({ ...current, ...patch, chosen: patch.chosen ?? true });
}

export interface LearnResult {
  profile: LearnerProfile;
  learned: string[];
}

/**
 * Learn from one note: infer subjects, and suggest a curriculum/grade only when
 * the learner has not set one. Persists the profile and returns what changed.
 */
export function learnFromNote(input: {
  name: string;
  relativePath?: string;
  text?: string | null;
}): LearnResult {
  const profile = loadProfile();
  const learned: string[] = [];
  const text = `${input.name} ${input.relativePath ?? ""} ${(input.text ?? "").slice(0, 4000)}`;
  const subjects = detectSubjectsInText(text);
  const merged = [...profile.subjects];
  for (const subject of subjects) {
    if (!merged.includes(subject)) {
      merged.push(subject);
      learned.push(`Subject: ${subject}`);
    }
  }
  const signals = [...profile.signals];
  let curriculum = profile.curriculum;
  let grade = profile.grade;
  const hint = detectCurriculum(text);
  if (hint && !profile.chosen) {
    if (curriculum !== hint.curriculum) {
      curriculum = hint.curriculum;
      learned.push(`Curriculum looks like ${hint.curriculum} (${hint.reasons[0]})`);
    }
    if (!grade && hint.grade && GRADE_OPTIONS[curriculum].includes(hint.grade)) {
      grade = hint.grade;
      learned.push(`Grade looks like ${hint.grade}`);
    }
    signals.unshift({
      text: `${hint.curriculum} hint: ${hint.reasons[0]}`,
      source: input.name,
      at: Date.now(),
    });
  }
  const next: LearnerProfile = {
    ...profile,
    curriculum,
    grade,
    subjects: merged.slice(0, 14),
    signals: signals.slice(0, 8),
  };
  const changed = learned.length > 0;
  if (changed || profile.updatedAt === 0) saveProfile(next);
  return { profile: changed ? next : profile, learned };
}

export type MasteryState = "unstarted" | "starting" | "growing" | "solid" | "mastered";

export interface TopicMastery {
  title: string;
  found: number;
  total: number;
  percent: number;
  state: MasteryState;
  remaining: number;
}

/**
 * RESEARCH NOTE (docs/research/D05,D06): `found` is files opened, not evidence
 * of knowing. Labelling 100% coverage "mastered" is false precision (a
 * single-file topic is instantly "mastered"). Until recall attempts are stored,
 * this measures **coverage** — relabel the UI accordingly ("Opened 3/3" rather
 * than "Mastered") and never let it gate difficulty judgements.
 */
export function masteryState(found: number, total: number): MasteryState {
  if (total <= 0 || found <= 0) return "unstarted";
  const ratio = Math.min(1, found / total);
  if (ratio >= 1) return "mastered";
  if (ratio >= 0.66) return "solid";
  if (ratio >= 0.34) return "growing";
  return "starting";
}

// Honest coverage labels: a topic with every file opened is "All opened", not
// "Mastered" — mastery needs recall evidence (src/lib/mastery.ts).
export const MASTERY_LABEL: Record<MasteryState, string> = {
  unstarted: "Not opened",
  starting: "Just started",
  growing: "Growing",
  solid: "Solid",
  mastered: "All opened",
};

export function masteryBreakdown(journal: KnowledgeJournal | null): TopicMastery[] {
  if (!journal) return [];
  return journal.topics.map((topic) => {
    const total = Math.max(0, topic.total);
    const found = Math.max(0, Math.min(total, topic.found));
    const percent = total > 0 ? Math.round((found / total) * 100) : 0;
    return {
      title: topic.title,
      found,
      total,
      percent,
      state: masteryState(found, total),
      remaining: Math.max(0, total - found),
    };
  });
}

/** Topics worth opening next: unopened first, then the ones with most left. */
export function focusTopics(journal: KnowledgeJournal | null, limit = 3): TopicMastery[] {
  return masteryBreakdown(journal)
    .filter((topic) => topic.remaining > 0)
    .sort(
      (a, b) =>
        b.remaining - a.remaining ||
        a.percent - b.percent ||
        a.title.localeCompare(b.title),
    )
    .slice(0, Math.max(0, limit));
}

export interface ResourceLink {
  label: string;
  url: string;
  note: string;
}

/** Offline list of official syllabi and revision starting points. */
export function suggestedResources(profile: LearnerProfile): ResourceLink[] {
  const links: ResourceLink[] = [];
  switch (profile.curriculum) {
    case "IB":
      links.push(
        {
          label: "IB Diploma curriculum overview",
          url: "https://www.ibo.org/programmes/diploma-programme/curriculum/",
          note: "Official subject guides and assessment outlines.",
        },
        {
          label: "IB past papers and mark schemes",
          url: "https://www.ibo.org/programmes/diploma-programme/assessment-and-exams/",
          note: "Check what each paper expects before making cards.",
        },
      );
      break;
    case "IGCSE":
      links.push(
        {
          label: "Cambridge IGCSE subjects",
          url: "https://www.cambridgeinternational.org/programmes-and-qualifications/cambridge-upper-secondary/cambridge-igcse/",
          note: "Syllabus codes (e.g. 0610 Biology) and paper structure.",
        },
        {
          label: "BBC Bitesize GCSE revision",
          url: "https://www.bbc.co.uk/bitesize/levels/z98jmp3",
          note: "Short topic notes that pair well with your own notes.",
        },
      );
      break;
    case "CBSE":
      links.push(
        {
          label: "NCERT textbooks and exemplars",
          url: "https://ncert.nic.in/textbook.php",
          note: "Official chapter text for Class 6–12.",
        },
        {
          label: "CBSE curriculum and sample papers",
          url: "https://www.cbse.gov.in/",
          note: "Syllabus, sample papers and marking schemes.",
        },
      );
      break;
    case "ICSE":
      links.push({
        label: "CISCE syllabus and specimen papers",
        url: "https://cisce.org/",
        note: "Official ICSE / ISC curriculum documents.",
      });
      break;
    case "A-Level":
      links.push(
        {
          label: "Cambridge International AS & A Level",
          url: "https://www.cambridgeinternational.org/programmes-and-qualifications/cambridge-advanced/cambridge-international-as-and-a-levels/",
          note: "Syllabus codes and paper structure.",
        },
        {
          label: "Physics & Maths Tutor",
          url: "https://www.physicsandmathstutor.com/",
          note: "Topic questions by exam board.",
        },
      );
      break;
    default:
      links.push({
        label: "Khan Academy",
        url: "https://www.khanacademy.org/",
        note: "Free lessons across school subjects.",
      });
  }
  const subject = profile.subjects[0];
  if (subject) {
    links.push({
      label: `${profile.curriculum} ${subject} notes and past papers`,
      url: `https://www.google.com/search?q=${encodeURIComponent(
        `${profile.curriculum === "Other" ? "" : `${profile.curriculum} `}${subject} notes past papers`,
      )}`,
      note: "Open in your browser and paste useful parts into a FileQuest note.",
    });
  }
  return links;
}

export function profileCompleteness(profile: LearnerProfile): number {
  let score = 0;
  if (profile.chosen && profile.curriculum !== "Other") score += 35;
  if (profile.grade.trim()) score += 25;
  if (profile.subjects.length >= 1) score += 20;
  if (profile.subjects.length >= 3) score += 10;
  if (profile.goal.trim()) score += 10;
  return Math.min(100, score);
}

export function profileSummary(profile: LearnerProfile): string {
  const curriculum = profile.curriculum === "Other" ? "General study" : profile.curriculum;
  const grade = profile.grade.trim() ? ` · ${profile.grade.trim()}` : "";
  const subjects =
    profile.subjects.length > 0 ? ` · ${profile.subjects.slice(0, 4).join(", ")}` : "";
  return `${curriculum}${grade}${subjects}`;
}
