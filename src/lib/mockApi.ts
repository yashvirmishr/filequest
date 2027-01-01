/**
 * Browser mock for FileQuest.
 *
 * Used automatically when the app runs outside Tauri (plain `npm run dev:vite`).
 * Implements the exact `FileQuestApi` contract with a deterministic fake "School"
 * filesystem tree, a simulated scan (~1.5s) and a deterministic world generator
 * that mirrors the backend's shape (overworld + interior regions with objects).
 */
import type {
  AiConfig,
  AiStatus,
  AssistantAnswer,
  AssistantMessage,
  AssistantReply,
  AssistantSource,
  ContentHit,
  ContentStatus,
  DocumentInsight,
  DuplicateGroup,
  EmbeddingStatus,
  EntryType,
  FileMetadata,
  FilePreview,
  FileQuestApi,
  FileQuestApiV2,
  FsEntry,
  InteractionType,
  KnowledgeDisplay,
  KnowledgeJournal,
  KnowledgeKind,
  KnowledgePiece,
  KnowledgeSlot,
  MarkFileFoundResult,
  ObjectType,
  RecallResult,
  PlayerState,
  RegionDetail,
  RelatedFile,
  ScanError,
  ScanState,
  ScanStatus,
  ScanSummary,
  StudyItem,
  StudyStatus,
  TopicProgress,
  VirtualCollection,
  WorldMapData,
  WorldObject,
  WorldRegion,
  WorldState,
} from "../contracts/types";
import { baseName, fileKindFromExtension } from "./format";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 4, 18, 12, 0, 0);

/* -------------------------------------------------------------------------- */
/* Deterministic helpers                                                       */
/* -------------------------------------------------------------------------- */

function hashString(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* -------------------------------------------------------------------------- */
/* Fake filesystem tree                                                        */
/* -------------------------------------------------------------------------- */

let entries: FsEntry[] = [];
let entryById = new Map<number, FsEntry>();
let childrenByParent = new Map<number | null, FsEntry[]>();

interface MockWorld {
  state: WorldState;
  details: Map<number, RegionDetail>;
}

let world: MockWorld | null = null;
let lastRoot: string | null = null;

/** In-memory mirror of the `study_items` table (browser preview only). */
const studyItems = new Map<
  number,
  { status: StudyStatus; note: string; createdAt: number; updatedAt: number }
>();

function studyItemFor(entryId: number): StudyItem {
  const entry = entryById.get(entryId);
  const row = studyItems.get(entryId);
  if (!entry || !row) throw new Error("The selected file was not found in the index.");
  return { entryId, entry, status: row.status, note: row.note, createdAt: row.createdAt, updatedAt: row.updatedAt };
}

/** In-memory mirror of the `knowledge_pieces` table (browser preview only). */
const knowledgePieces = new Map<
  number,
  {
    topic: string;
    text: string;
    kind: KnowledgeKind;
    foundAt: number;
    /** Recall evidence (correct practice answers) — mirrors `recall_events`. */
    recallCount: number;
    firstRecalledAt: number | null;
    lastRecalledAt: number | null;
  }
>();

let scanStatus: ScanStatus = {
  state: "idle",
  rootPath: null,
  folders: 0,
  files: 0,
  currentPath: null,
  errors: [],
  message: null,
};

let scanTimer: ReturnType<typeof setInterval> | null = null;
let pendingResolve: ((summary: ScanSummary) => void) | null = null;

/* ---------------------------- v0.2.0 mock state --------------------------- */

let aiConfig: AiConfig = {
  enabled: false,
  provider: "none",
  endpoint: null,
  model: null,
  apiKey: null,
};
let aiHasKey = false;
let aiConnected: boolean | null = null;
let aiMessage: string | null = null;

const insights = new Map<number, DocumentInsight>();
let virtualCollections: VirtualCollection[] = [];
let playerState: PlayerState = {
  regionId: null,
  tileX: null,
  tileY: null,
  discoveredRegionIds: [],
};

const assistantHistory: AssistantMessage[] = [];
let assistantNextId = 1;

let embeddingStatus: EmbeddingStatus = {
  state: "idle",
  provider: null,
  model: null,
  totalChunks: 0,
  embeddedChunks: 0,
  stale: false,
  message: null,
};
let embeddingTimer: ReturnType<typeof setInterval> | null = null;

let contentStatus: ContentStatus = {
  state: "idle",
  totalFiles: 0,
  indexedFiles: 0,
  skippedFiles: 0,
  failedFiles: 0,
  currentPath: null,
  errors: [],
  message: null,
};
let contentTimer: ReturnType<typeof setInterval> | null = null;

const TEXT_PREVIEW_EXT = new Set([
  "txt",
  "md",
  "markdown",
  "csv",
  "json",
  "log",
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "py",
  "css",
  "scss",
  "html",
  "xml",
  "yml",
  "yaml",
  "toml",
  "sql",
  "sh",
  "bat",
  "ps1",
  "c",
  "cc",
  "cpp",
  "h",
  "hpp",
  "java",
  "rs",
  "go",
  "rb",
  "php",
  "swift",
  "kt",
  "lua",
  "dart",
]);
const IMAGE_PREVIEW_EXT = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg"]);
const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "what",
  "which",
  "have",
  "been",
  "this",
  "that",
  "from",
  "about",
  "find",
  "documents",
  "discuss",
  "recently",
  "working",
  "sources",
]);

function currentAiStatus(): AiStatus {
  const enabled = aiConfig.enabled && aiConfig.provider !== "none";
  return {
    enabled,
    provider: aiConfig.provider,
    endpoint: aiConfig.endpoint,
    model: aiConfig.model,
    hasApiKey: aiHasKey,
    connected: aiConnected,
    message: aiMessage,
  };
}

function clearContentTimer(): void {
  if (contentTimer != null) {
    clearInterval(contentTimer);
    contentTimer = null;
  }
}

function clearEmbeddingTimer(): void {
  if (embeddingTimer != null) {
    clearInterval(embeddingTimer);
    embeddingTimer = null;
  }
}

function resetEmbeddingStatus(): void {
  clearEmbeddingTimer();
  embeddingStatus = {
    state: "idle",
    provider: null,
    model: null,
    totalChunks: 0,
    embeddedChunks: 0,
    stale: false,
    message: null,
  };
}

function resetAssistantHistory(): void {
  assistantHistory.length = 0;
  assistantNextId = 1;
}

function buildAssistantAnswer(question: string): AssistantAnswer {
  const q = question.trim();
  const tokens = tokenizeQuery(q);
  const matched: FsEntry[] = [];
  for (const entry of entries) {
    if (entry.parentId == null || entry.entryType !== "file") continue;
    const hay = `${entry.name} ${entry.relativePath}`.toLowerCase();
    if (tokens.length === 0 || tokens.some((t) => hay.includes(t))) matched.push(entry);
    if (matched.length >= 5) break;
  }
  const sources: AssistantSource[] = matched.slice(0, 5).map((entry) => ({
    entryId: entry.id,
    name: entry.name,
    relativePath: entry.relativePath,
    snippet: mockSnippet(entry, q),
  }));
  if (!currentAiStatus().enabled) {
    return {
      answer:
        "AI features are currently disabled, so this answer comes from the offline library search. Open AI Settings to enable AI. In the meantime, these matching files from your archive may help.",
      sources,
      usedAi: false,
    };
  }
  const answer =
    sources.length > 0
      ? `Here is what I found in your archive (mock ${aiConfig.provider} responder): ${sources
          .map((s) => s.name)
          .join(", ")} look most relevant to "${q}". Open a source below to preview it.`
      : `I could not find matching files for "${q}" in the mock archive. Try asking about Mathematics, Chemistry, Psychology, English or Hindi.`;
  return { answer, sources, usedAi: true };
}

function resetContentStatus(): void {
  clearContentTimer();
  contentStatus = {
    state: "idle",
    totalFiles: 0,
    indexedFiles: 0,
    skippedFiles: 0,
    failedFiles: 0,
    currentPath: null,
    errors: [],
    message: null,
  };
}

/**
 * Hand-written text for the two plain-text demo notes, so the observatory tutor
 * teaches real sentences in browser mock mode instead of boilerplate.
 */
const MOCK_NOTE_BODY: Record<string, string> = {
  "Derivatives_Notes.md":
    "# Derivatives\n\n" +
    "A derivative measures how quickly a function changes at a point.\n" +
    "The derivative of position with respect to time is velocity.\n" +
    "The derivative of velocity with respect to time is acceleration.\n" +
    "The power rule multiplies by the exponent and then lowers it by one.\n" +
    "For f(x) = x^3 the power rule gives 3x^2.\n" +
    "The chain rule differentiates a function inside another function.\n" +
    "A stationary point occurs where the gradient is zero.\n" +
    "The gradient of a straight line is constant.\n",
  "Integration_Rules.txt":
    "# Integration rules\n\n" +
    "Integration is the reverse process of differentiation.\n" +
    "An indefinite integral always needs a constant of integration.\n" +
    "The definite integral measures the area under a curve between two limits.\n" +
    "The trapezium rule estimates an area with 2 parallel sides per strip.\n" +
    "The area under a velocity time graph gives displacement.\n",
};

function mockDocumentText(entry: FsEntry): string {
  const handwritten = MOCK_NOTE_BODY[entry.name];
  if (handwritten) return handwritten;
  const words = entry.name
    .replace(/\.[^.]+$/, "")
    .replace(/[_\-.]+/g, " ")
    .trim();
  return `# ${entry.name}\n\nPath: ${entry.relativePath}\n\nThis is a mock preview generated because FileQuest is running in browser mode. The document "${words}" contains study notes, data tables and reflections related to ${words.toLowerCase()}.\n\nKey ideas:\n- Overview of ${words}\n- Notes and worked examples\n- Questions for revision\n\n(End of mock preview.)`;
}

function mockSnippet(entry: FsEntry, query: string): string {
  const words = entry.name
    .replace(/\.[^.]+$/, "")
    .replace(/[_\-.]+/g, " ")
    .trim();
  const base = `${words} — study notes and revision material covering ${words.toLowerCase()}.`;
  const q = query.trim();
  if (q && base.toLowerCase().includes(q.toLowerCase())) return base;
  return `${base} Related to "${q}".`;
}

function tokenizeQuery(query: string): string[] {
  return query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !STOP_WORDS.has(t));
}

function buildTree(rootName: string): void {
  entries = [];
  entryById = new Map();
  childrenByParent = new Map();
  let nextId = 1;

  const modifiedFor = (name: string, parentId: number | null): number => {
    const h = hashString(`${name}:${parentId ?? "root"}`);
    return NOW - (h % 180) * DAY - (h % 17) * 3_600_000;
  };

  const sizeFor = (name: string): number => {
    const h = hashString(name);
    return 1_200 + (h % 2_400_000);
  };

  const add = (
    parentId: number | null,
    name: string,
    entryType: EntryType,
    size: number | null,
    modifiedAt: number,
  ): FsEntry => {
    const id = nextId++;
    const parent = parentId != null ? entryById.get(parentId) : undefined;
    const relativePath = parent
      ? parent.relativePath
        ? `${parent.relativePath}/${name}`
        : name
      : "";
    const extension =
      entryType === "file" && name.includes(".")
        ? name.slice(name.lastIndexOf(".") + 1).toLowerCase()
        : null;
    const absolutePath =
      entryType === "folder" && parentId == null
        ? `C:/${rootName}`
        : `C:/${rootName}/${relativePath}`;
    const entry: FsEntry = {
      id,
      parentId,
      name,
      relativePath,
      absolutePath,
      extension,
      entryType,
      fileSize: entryType === "file" ? size : null,
      modifiedAt,
    };
    entries.push(entry);
    entryById.set(id, entry);
    const list = childrenByParent.get(parentId);
    if (list) list.push(entry);
    else childrenByParent.set(parentId, [entry]);
    return entry;
  };

  const folder = (parentId: number | null, name: string): FsEntry =>
    add(parentId, name, "folder", null, modifiedFor(name, parentId));
  const file = (parentId: number, name: string, daysAgo: number): FsEntry => {
    const entry = add(
      parentId,
      name,
      "file",
      sizeFor(name),
      NOW - daysAgo * DAY - (hashString(name) % 12) * 3_600_000,
    );
    return entry;
  };

  const root = folder(null, rootName || "School");
  const rootId = root.id;

  // Mathematics
  const maths = folder(rootId, "Mathematics");
  const mathsIA = folder(maths.id, "IA");
  file(mathsIA.id, "Math_IA_Final.docx", 3);
  file(mathsIA.id, "Data_Collection.xlsx", 6);
  file(mathsIA.id, "Graph_Analysis.png", 2);
  const mathsRev = folder(maths.id, "Revision");
  // Two plain-text notes so the observatory tutor has something to teach in mock mode.
  file(mathsRev.id, "Derivatives_Notes.md", 5);
  file(mathsRev.id, "Integration_Rules.txt", 8);
  file(mathsRev.id, "Calculus_Notes.pdf", 12);
  file(mathsRev.id, "Vectors_Cheatsheet.pdf", 9);
  file(mathsRev.id, "Past_Paper_2023.pdf", 21);
  file(maths.id, "Syllabus_Overview.pdf", 40);

  // Chemistry
  const chem = folder(rootId, "Chemistry");
  const chemIA = folder(chem.id, "IA");
  file(chemIA.id, "Titration_Report.docx", 5);
  file(chemIA.id, "Titration_Data.xlsx", 4);
  file(chemIA.id, "Error_Analysis.pdf", 1);
  const chemPrac = folder(chem.id, "Practicals");
  file(chemPrac.id, "Acid_Base_Practical.md", 14);
  file(chemPrac.id, "Organic_Qualitative_Analysis.pdf", 11);
  file(chemPrac.id, "Lab_Safety_Checklist.pdf", 30);
  file(chem.id, "Periodic_Table.png", 60);

  // Psychology
  const psych = folder(rootId, "Psychology");
  const psychEE = folder(psych.id, "EE");
  file(psychEE.id, "EE_Draft_v2.docx", 2);
  file(psychEE.id, "EE_Abstract.pdf", 8);
  file(psychEE.id, "References.bib", 7);
  const psychRev = folder(psych.id, "Revision");
  file(psychRev.id, "Biological_Approach_Notes.pdf", 10);
  file(psychRev.id, "Case_Study_Milgram.docx", 15);
  file(psych.id, "EE_Proposal.md", 25);

  // English
  const eng = folder(rootId, "English");
  const engEssays = folder(eng.id, "Essays");
  file(engEssays.id, "Macbeth_Essay.docx", 4);
  file(engEssays.id, "Poetry_Comparison.pdf", 13);
  const engReading = folder(eng.id, "Reading");
  file(engReading.id, "The_Great_Gatsby.pdf", 35);
  file(engReading.id, "Wide_Sargasso_Sea.pdf", 28);
  file(eng.id, "Paper1_Questions.md", 18);

  // Hindi
  const hindi = folder(rootId, "Hindi");
  const hindiLit = folder(hindi.id, "Literature");
  file(hindiLit.id, "Kabir_Sakhi_Sangrah.pdf", 22);
  file(hindiLit.id, "Godaan_Summary.docx", 9);
  const hindiGrammar = folder(hindi.id, "Grammar");
  file(hindiGrammar.id, "Vyakaran_Worksheet.pdf", 16);
  file(hindi.id, "Hindi_Syllabus.pdf", 44);

  // Large folder so browser mode can exercise virtualized folder lists.
  const shared = folder(rootId, "Shared Drive");
  for (let i = 1; i <= 140; i++) {
    file(shared.id, `Lecture_Notes_${String(i).padStart(3, "0")}.pdf`, 1 + (i % 40));
  }

  // Root-level files
  file(rootId, "Timetable_2026.xlsx", 1);
  file(rootId, "School_Calendar.pdf", 5);
  file(rootId, "ToRead_List.md", 3);
  file(rootId, "University_Applications.docx", 7);
  file(rootId, "Mock_Exams_Tracker.xlsx", 2);
}

function getChildren(parentId: number | null): FsEntry[] {
  return [...(childrenByParent.get(parentId) ?? [])];
}

function compareEntries(a: FsEntry, b: FsEntry): number {
  if (a.entryType !== b.entryType) return a.entryType === "folder" ? -1 : 1;
  return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
}

function collectDescendants(folderId: number): FsEntry[] {
  const out: FsEntry[] = [];
  const walk = (id: number) => {
    for (const child of getChildren(id)) {
      out.push(child);
      if (child.entryType === "folder") walk(child.id);
    }
  };
  walk(folderId);
  return out;
}

/* -------------------------------------------------------------------------- */
/* World generation (mirrors backend shapes)                                   */
/* -------------------------------------------------------------------------- */

const OVER_W = 72;
const OVER_H = 52;
const REGION_W = 34;
const REGION_H = 24;

interface ThemeResult {
  theme: string;
  suffix: string;
}

function detectTheme(folderName: string): ThemeResult {
  const n = folderName.toLowerCase();
  if (/math|phys|astron|stats/.test(n)) return { theme: "observatory", suffix: "Observatory" };
  if (/chem|bio|sci|lab/.test(n)) return { theme: "laboratory", suffix: "Laboratory" };
  if (/psych|history|geo|philo|archive/.test(n)) return { theme: "archive", suffix: "Archive" };
  if (/hindi|sanskrit|garden|lang/.test(n)) return { theme: "garden", suffix: "Garden" };
  if (/eng|liter|read|writ|art|music|drama|french|spanish/.test(n))
    return { theme: "district", suffix: "District" };
  return { theme: "village", suffix: "District" };
}

const REGION_DESCRIPTIONS: Record<string, string> = {
  observatory: "A starlit tower of numbers and theories.",
  laboratory: "Warm glassware, careful notes, and quiet experiments.",
  archive: "Dusty shelves of studies, drafts, and memories.",
  district: "Busy streets of stories, essays, and ideas.",
  garden: "A green courtyard of language and verse.",
  village: "A cosy corner of the campus.",
};

// Top-left of each 3x3 building footprint, spaced out across the landmass.
const BUILDING_SPOTS: Array<[number, number]> = [
  [11, 13],
  [23, 12],
  [35, 11],
  [47, 12],
  [59, 13],
  [8, 26],
  [8, 38],
  [57, 26],
  [57, 38],
  [17, 43],
  [35, 44],
  [51, 43],
];

function makeMap(
  id: number,
  regionId: number,
  width: number,
  height: number,
  tileData: number[],
  seed: number,
): WorldMapData {
  return { id, regionId, width, height, tileData, seed };
}

const DECOR_TYPES: ObjectType[] = ["tree", "tree", "bush", "bush", "rock", "flower", "flower", "lantern"];

let objectIdCounter = 1;

function makeObject(
  regionId: number,
  objectType: ObjectType,
  name: string,
  x: number,
  y: number,
  interactionType: InteractionType,
  opts: Partial<WorldObject> = {},
): WorldObject {
  return {
    id: objectIdCounter++,
    regionId,
    linkedEntryId: opts.linkedEntryId ?? null,
    targetRegionId: opts.targetRegionId ?? null,
    objectType,
    name,
    positionX: x,
    positionY: y,
    interactionType,
    subtitle: opts.subtitle ?? null,
    variant: opts.variant ?? null,
  };
}

function buildOverworld(
  root: FsEntry,
  regionDrafts: Array<{ folder: FsEntry; region: WorldRegion }>,
): RegionDetail {
  const overworldRegion: WorldRegion = {
    id: 1,
    name: `${root.name} Campus`,
    theme: "village",
    description: "The heart of your school. Every building is a folder.",
    sourceEntryId: null,
    mapId: 1,
    isOverworld: true,
    accentHue: 34,
  };

  const width = OVER_W;
  const height = OVER_H;
  const tiles = new Array<number>(width * height).fill(0);
  const seed = hashString(root.name) >>> 0;
  const rnd = mulberry32(seed ^ 0x51ed270b);

  // Coherent value noise so ground variation forms soft blobs, never speckle.
  const unit = (x: number, y: number, tag: number): number =>
    (hashString(`${tag}:${seed}:${x}:${y}`) % 10_000) / 10_000;
  const noise = (x: number, y: number, scale: number, tag = 1): number => {
    const fx = x / scale;
    const fy = y / scale;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    const sx = tx * tx * (3 - 2 * tx);
    const sy = ty * ty * (3 - 2 * ty);
    const top = unit(x0, y0, tag) * (1 - sx) + unit(x0 + 1, y0, tag) * sx;
    const bot = unit(x0, y0 + 1, tag) * (1 - sx) + unit(x0 + 1, y0 + 1, tag) * sx;
    return top * (1 - sy) + bot * sy;
  };
  const coast = (x: number, y: number): number => 1.7 + (noise(x, y, 9, 7) - 0.5) * 4;

  // 1. Organic coastline + clean grass ground (no square ocean border).
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const d = Math.min(x, y, width - 1 - x, height - 1 - y);
      const shore = coast(x, y);
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1 || d < shore) {
        tiles[idx] = 4; // water
      } else if (d < shore + 1.3) {
        tiles[idx] = 5; // sandy beach
      } else {
        const broad = noise(x, y, 6, 2);
        const detail = noise(x, y, 2.6, 3);
        if (broad > 0.68 && detail > 0.45) tiles[idx] = 13;
        else if (broad < 0.32) tiles[idx] = 1;
        else if (detail > 0.85) tiles[idx] = 14;
        else tiles[idx] = 0;
      }
    }
  }

  // 2. Ponds with a thin sandy shore.
  for (const [cx, cy, rx, ry] of [
    [18, 37, 4, 3],
    [55, 35, 3, 2],
  ] as const) {
    for (let y = cy - ry - 2; y <= cy + ry + 2; y++) {
      for (let x = cx - rx - 2; x <= cx + rx + 2; x++) {
        if (x < 1 || y < 1 || x >= width - 1 || y >= height - 1) continue;
        const dx = (x - cx) / (rx + 0.6);
        const dy = (y - cy) / (ry + 0.6);
        const d = dx * dx + dy * dy + (noise(x, y, 2.6, 9) - 0.5) * 0.45;
        const idx = y * width + x;
        if (d <= 1.0) tiles[idx] = 4;
        else if (d <= 1.45 && tiles[idx] !== 4) tiles[idx] = 5;
      }
    }
  }

  // 3. Central plaza (paving).
  const PLZ = { x0: 28, x1: 43, y0: 23, y1: 31, cx: 36, cy: 27 };
  for (let y = PLZ.y0; y <= PLZ.y1; y++) {
    for (let x = PLZ.x0; x <= PLZ.x1; x++) {
      tiles[y * width + x] = (x + y) % 2 === 0 ? 2 : 3;
    }
  }

  // Buildings + roads
  const placed = regionDrafts.map((draft, index) => ({
    ...draft,
    spot: BUILDING_SPOTS[index % BUILDING_SPOTS.length],
  }));

  const reserved = new Set<string>();
  const mark = (x: number, y: number) => reserved.add(`${x},${y}`);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const t = tiles[y * width + x];
      if (t !== 0 && t !== 1 && t !== 13 && t !== 14) mark(x, y);
    }
  }
  for (const b of placed) {
    const [bx, by] = b.spot;
    for (let y = by; y <= by + 2; y++) for (let x = bx; x <= bx + 2; x++) mark(x, y);
  }

  const paintPath = (x: number, y: number, force = false) => {
    if (x < 1 || y < 1 || x >= width - 1 || y >= height - 1) return;
    if (!force && reserved.has(`${x},${y}`)) return;
    const idx = y * width + x;
    const t = tiles[idx];
    const natural = t === 0 || t === 1 || t === 13 || t === 14;
    if (!force && !natural && t !== 2 && t !== 3) return;
    tiles[idx] = (x * 3 + y * 5) % 4 === 0 ? 3 : 2;
    if (!force) mark(x, y);
  };

  placed.forEach((b) => {
    const [bx, by] = b.spot;
    const ex = bx + 1;
    const ey = by + 2;
    const ty = Math.max(PLZ.y0, Math.min(PLZ.y1, ey));
    const tx = Math.max(PLZ.x0, Math.min(PLZ.x1, ex));
    for (let y = Math.min(ey, ty); y <= Math.max(ey, ty); y++) {
      paintPath(ex, y, y === ey);
    }
    for (let x = Math.min(ex, tx); x <= Math.max(ex, tx); x++) {
      paintPath(x, ty, ex === tx && ty === ey);
    }
  });

  const objects: WorldObject[] = [];

  for (const b of placed) {
    const [bx, by] = b.spot;
    // Buildings are anchored at their entrance tile (bottom-centre of the 3x3 footprint),
    // matching the backend contract. Map painting above still uses the top-left spot.
    objects.push(
      makeObject(1, "building", b.region.name, bx + 1, by + 2, "enter_region", {
        linkedEntryId: b.folder.id,
        targetRegionId: b.region.id,
        subtitle: `${b.folder.name} · ${b.region.theme}`,
        variant: b.region.theme,
      }),
    );
  }

  // Plaza objects (spaced around the larger plaza).
  objects.push(
    makeObject(1, "noticeboard", "Campus Noticeboard", 30, 24, "open_noticeboard", {
      linkedEntryId: root.id,
      subtitle: "Pinned notices and root files",
    }),
  );
  objects.push(
    makeObject(1, "computer", "Search Terminal", 42, 24, "open_search", {
      subtitle: "Search every indexed file",
    }),
  );
  objects.push(
    makeObject(1, "fountain", "Plaza Fountain", 36, 27, "inspect", {
      subtitle: "The fountain trickles a quiet tune.",
    }),
  );
  objects.push(
    makeObject(1, "sign", "Campus Signpost", 30, 30, "inspect", {
      subtitle: `Welcome to ${root.name}. Every building is one of your folders.`,
    }),
  );
  objects.push(
    makeObject(1, "npc", "Archivist Wren", 34, 25, "open_assistant", {
      subtitle: "Keeper of the archive — ask about your files",
    }),
  );
  objects.push(
    makeObject(1, "lantern", "Plaza Lantern", 28, 23, "inspect", {
      subtitle: "A warm lantern keeps the plaza glowing.",
    }),
  );
  objects.push(
    makeObject(1, "lantern", "Plaza Lantern", 43, 31, "inspect", {
      subtitle: "A warm lantern keeps the plaza glowing.",
    }),
  );

  // Sparse decorations scattered on open grass.
  for (let y = PLZ.y0 - 1; y <= PLZ.y1 + 1; y++) {
    for (let x = PLZ.x0 - 1; x <= PLZ.x1 + 1; x++) mark(x, y);
  }
  for (const o of objects) mark(o.positionX, o.positionY);

  let placedDecor = 0;
  let attempts = 0;
  while (placedDecor < 16 && attempts < 600) {
    attempts++;
    const x = 2 + Math.floor(rnd() * (width - 4));
    const y = 2 + Math.floor(rnd() * (height - 4));
    const idx = y * width + x;
    if (tiles[idx] !== 0 && tiles[idx] !== 1 && tiles[idx] !== 13 && tiles[idx] !== 14) continue;
    if (reserved.has(`${x},${y}`)) continue;
    mark(x, y);
    const type = DECOR_TYPES[Math.floor(rnd() * DECOR_TYPES.length)];
    const names: Record<string, string> = {
      tree: "Old Tree",
      bush: "Berry Bush",
      rock: "Mossy Rock",
      flower: "Wildflowers",
      lantern: "Path Lantern",
    };
    objects.push(
      makeObject(1, type, names[type] ?? "Campus Detail", x, y, "inspect", {
        subtitle: type === "tree" ? "The leaves rustle softly." : null,
      }),
    );
    placedDecor++;
  }

  const map = makeMap(1, 1, width, height, tiles, hashString(root.name) >>> 0);

  return {
    region: overworldRegion,
    map,
    objects,
    subfolders: getChildren(root.id).filter((e) => e.entryType === "folder").sort(compareEntries),
    files: getChildren(root.id).filter((e) => e.entryType === "file").sort(compareEntries),
  };
}

const SHELF_LEFT: Array<[number, number]> = [
  [2, 4],
  [2, 7],
  [2, 10],
  [2, 13],
];
const SHELF_RIGHT: Array<[number, number]> = [
  [25, 4],
  [25, 7],
  [25, 10],
  [25, 13],
];

const BOOK_SPOTS: Array<[number, number]> = [
  [5, 5],
  [8, 5],
  [11, 5],
  [16, 5],
  [19, 5],
  [22, 5],
  [5, 9],
  [8, 9],
  [11, 9],
  [16, 9],
  [19, 9],
  [22, 9],
];

function buildRegionDetail(folder: FsEntry, region: WorldRegion): RegionDetail {
  const floor = region.theme === "garden" || region.theme === "district" ? 6 : 7;
  const width = REGION_W;
  const height = REGION_H;
  const tiles = new Array<number>(width * height).fill(floor);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x === 0 || x === width - 1 || y === 0 || y === height - 1) {
        tiles[y * width + x] = y === 0 && x % 5 === 2 ? 9 : 8;
      }
    }
  }
  // doorway at bottom-centre
  const entryDoorX = Math.floor(width / 2);
  tiles[(height - 1) * width + entryDoorX] = 10;
  // carpet strip leading from the doorway
  for (let y = height - 5; y <= height - 2; y++) {
    for (let x = entryDoorX - 1; x <= entryDoorX + 1; x++) {
      tiles[y * width + x] = 11;
    }
  }

  const objects: WorldObject[] = [];
  objects.push(
    makeObject(region.id, "portal", "Waystone", Math.floor(width / 2), height - 2, "enter_overworld", {
      subtitle: "Return to the campus",
      variant: region.theme,
    }),
  );

  const subfolders = getChildren(folder.id)
    .filter((e) => e.entryType === "folder")
    .sort(compareEntries);

  subfolders.slice(0, 8).forEach((sub, i) => {
    const side = i % 2 === 0 ? SHELF_LEFT[Math.floor(i / 2)] : SHELF_RIGHT[Math.floor(i / 2)];
    const [x, y] = side;
    objects.push(
      makeObject(region.id, i % 2 === 0 ? "bookshelf" : "cabinet", sub.name, x, y, "open_folder", {
        linkedEntryId: sub.id,
        subtitle: "Folder · browse its files",
        variant: region.theme,
      }),
    );
  });

  const regionFiles = collectDescendants(folder.id)
    .filter((e) => e.entryType === "file")
    .sort((a, b) => a.relativePath.localeCompare(b.relativePath));

  regionFiles.slice(0, 12).forEach((fileEntry, i) => {
    const [x, y] = BOOK_SPOTS[i % BOOK_SPOTS.length];
    objects.push(
      makeObject(region.id, "book", fileEntry.name, x, y, "open_file", {
        linkedEntryId: fileEntry.id,
        subtitle: fileEntry.relativePath,
        variant: fileEntry.extension ?? "file",
      }),
    );
  });

  if (subfolders.length === 0 && regionFiles.length === 0) {
    objects.push(
      makeObject(region.id, "sign", "Dusty Sign", 13, 8, "inspect", {
        subtitle: "Nothing is filed here yet. A quiet, empty room.",
      }),
    );
  }

  // Topic display in the main hall (mirrors the backend's knowledge_display).
  // Row 7 keeps the board above the display clear of the top-left HUD.
  const spineX = Math.floor(width / 2);
  const occupiedSpots = new Set(objects.map((o) => `${o.positionX},${o.positionY}`));
  const displaySpots: Array<[number, number]> = [
    [spineX, 7],
    [spineX - 1, 7],
    [spineX + 1, 7],
    [spineX, 6],
    [spineX, 8],
  ];
  const displaySpot =
    displaySpots.find(([x, y]) => !occupiedSpots.has(`${x},${y}`)) ?? [spineX, 7];
  objects.push(
    makeObject(
      region.id,
      "knowledge_display",
      "Topic Display",
      displaySpot[0],
      displaySpot[1],
      "open_journal",
      {
        subtitle: "See the topics you have found",
        variant: region.theme,
      },
    ),
  );

  const map = makeMap(
    region.id,
    region.id,
    width,
    height,
    tiles,
    hashString(`${folder.name}:${folder.id}`) >>> 0,
  );

  return {
    region,
    map,
    objects,
    subfolders,
    files: regionFiles.slice(0, 40),
  };
}

function generateWorld(rootPath: string, rootName: string): MockWorld {
  objectIdCounter = 1;
  const root = entries.find((e) => e.parentId == null);
  if (!root) throw new Error("No indexed root folder.");

  const topFolders = getChildren(root.id)
    .filter((e) => e.entryType === "folder")
    .sort(compareEntries);

  const regionDrafts = topFolders.slice(0, 12).map((folder, index) => {
    const { theme, suffix } = detectTheme(folder.name);
    const region: WorldRegion = {
      id: index + 2,
      name: `${folder.name} ${suffix}`,
      theme,
      description: REGION_DESCRIPTIONS[theme] ?? "A corner of your school files.",
      sourceEntryId: folder.id,
      mapId: index + 2,
      isOverworld: false,
      accentHue: hashString(folder.name) % 360,
    };
    return { folder, region };
  });

  const overworld = buildOverworld(root, regionDrafts);
  const details = new Map<number, RegionDetail>();
  details.set(overworld.region.id, overworld);

  for (const draft of regionDrafts) {
    const detail = buildRegionDetail(draft.folder, draft.region);
    details.set(draft.region.id, detail);
  }

  const rootFiles = getChildren(root.id)
    .filter((e) => e.entryType === "file")
    .sort((a, b) => (b.modifiedAt ?? 0) - (a.modifiedAt ?? 0));

  const state: WorldState = {
    rootName,
    rootPath,
    rootEntryId: root.id,
    overworld,
    regions: regionDrafts.map((r) => r.region),
    rootFiles,
    seed: hashString(rootPath) >>> 0,
  };

  return { state, details };
}

/* -------------------------------------------------------------------------- */
/* Scan simulation                                                             */
/* -------------------------------------------------------------------------- */

const TOTAL_SCAN_MS = 1500;
const SCAN_TICK_MS = 100;

function clearScanTimer(): void {
  if (scanTimer != null) {
    clearInterval(scanTimer);
    scanTimer = null;
  }
}

function summaryFromStatus(
  rootPath: string,
  rootName: string,
  durationMs: number,
  errors: ScanError[],
): ScanSummary {
  return {
    rootPath,
    rootName,
    folders: scanStatus.folders,
    files: scanStatus.files,
    regions: 0,
    durationMs,
    errors,
  };
}

function finishScanSuccess(rootPath: string, startedAt: number, rootName: string): void {
  clearScanTimer();
  world = generateWorld(rootPath, rootName);
  scanStatus = {
    ...scanStatus,
    state: "done",
    currentPath: null,
    message: `Indexed ${scanStatus.folders} folders and ${scanStatus.files} files.`,
  };
  const resolve = pendingResolve;
  pendingResolve = null;
  if (resolve) {
    resolve({
      rootPath,
      rootName,
      folders: scanStatus.folders,
      files: scanStatus.files,
      regions: world.state.regions.length,
      durationMs: Date.now() - startedAt,
      errors: scanStatus.errors,
    });
  }
}

function beginScan(rootName: string, rootPath: string): Promise<ScanSummary> {
  clearScanTimer();
  if (pendingResolve) {
    // Earlier scan was superseded — settle it so nobody hangs.
    const oldResolve = pendingResolve;
    pendingResolve = null;
    oldResolve(summaryFromStatus(rootPath, rootName, 0, []));
  }

  buildTree(rootName);
  world = null;

  const all = entries.filter((e) => e.parentId != null);
  const totalFolders = all.filter((e) => e.entryType === "folder").length;
  const totalFiles = all.filter((e) => e.entryType === "file").length;
  const startedAt = Date.now();
  const totalSteps = Math.round(TOTAL_SCAN_MS / SCAN_TICK_MS);
  let step = 0;

  scanStatus = {
    state: "scanning",
    rootPath,
    folders: 0,
    files: 0,
    currentPath: rootPath,
    errors: [],
    message: null,
  };

  return new Promise<ScanSummary>((resolve) => {
    pendingResolve = resolve;
    scanTimer = setInterval(() => {
      if (scanStatus.state !== "scanning") {
        clearScanTimer();
        return;
      }
      step++;
      const frac = Math.min(1, step / totalSteps);
      const cursor = Math.min(all.length - 1, Math.floor(frac * (all.length - 1)));
      const current = all[cursor];
      scanStatus = {
        ...scanStatus,
        folders: Math.round(totalFolders * frac),
        files: Math.round(totalFiles * frac),
        currentPath: current ? current.relativePath : rootPath,
      };
      if (frac >= 1) {
        scanStatus = { ...scanStatus, folders: totalFolders, files: totalFiles };
        finishScanSuccess(rootPath, startedAt, rootName);
      }
    }, SCAN_TICK_MS);
  });
}

/* -------------------------------------------------------------------------- */
/* API implementation                                                          */
/* -------------------------------------------------------------------------- */

/* ---------------------------- v0.4.0 knowledge loop (mock) ---------------- */

const KNOWLEDGE_OTHER_TOPIC = "Other";

function normaliseLabel(text: string): string {
  return text
    .split(/[^a-z0-9]+/i)
    .filter((w) => w.length > 0)
    .map((w) => w.toLowerCase())
    .join(" ");
}

/** Collection title without its trailing " Notes" (mirrors the Rust backend). */
function collectionCore(title: string): string {
  const norm = normaliseLabel(title);
  return norm.endsWith(" notes") ? norm.slice(0, -" notes".length).trim() : "";
}

function labelMatchesCollection(label: string, title: string): boolean {
  const core = collectionCore(title);
  const norm = normaliseLabel(label);
  if (!core || !norm) return false;
  return ` ${norm} `.includes(` ${core} `);
}

function displayTopic(topic: string): string {
  return topic.length > 0 ? topic.charAt(0).toUpperCase() + topic.slice(1) : "";
}

/** Second path segment, like `content::subject_for` in Rust. */
function mockSubjectFor(entry: FsEntry): string {
  const segments = entry.relativePath.split(/[\\/]/).filter((s) => s.length > 0);
  if (segments.length <= 1) return "";
  const raw = segments.length === 2 ? segments[0] : segments[1];
  return raw.replace(/_/g, " ").trim();
}

/** Offline piece + topic for a note: stored insight when present, else name-derived. */
function mockKnowledgeFor(entry: FsEntry): { text: string; kind: KnowledgeKind; topic: string } {
  const insight = insights.get(entry.id);
  const nameWords = entry.name
    .replace(/\.[^.]+$/, "")
    .replace(/[_\-]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2);
  const subject = (insight?.subject ?? mockSubjectFor(entry)).trim();
  const topics = (insight?.topics ?? nameWords).map((t) => t.trim()).filter((t) => t.length > 0);
  const point = (insight?.keyPoints ?? []).map((p) => p.trim()).find((p) => p.length > 0);

  let text = "";
  let kind: KnowledgeKind = "opened";
  if (point) {
    text = point;
    kind = "key_point";
  } else if (topics.length > 0) {
    text = displayTopic(topics[0]);
    kind = "topic";
  } else if (subject) {
    text = subject;
    kind = "subject";
  } else if (insight?.docType) {
    text = `Opened a ${insight.docType}`;
  } else {
    text = "Opened a note";
  }

  const candidates = [...topics, subject].filter((c) => c.length > 0);
  for (const collection of virtualCollections) {
    if (candidates.some((c) => labelMatchesCollection(c, collection.title))) {
      return { text, kind, topic: collection.title };
    }
  }
  if (subject) return { text, kind, topic: subject };
  if (topics.length > 0) return { text, kind, topic: displayTopic(topics[0]) };
  return { text, kind, topic: KNOWLEDGE_OTHER_TOPIC };
}

function knowledgePieceFor(
  entry: FsEntry,
  saved: {
    topic: string;
    text: string;
    kind: KnowledgeKind;
    foundAt: number;
    recallCount: number;
    firstRecalledAt: number | null;
    lastRecalledAt: number | null;
  },
): KnowledgePiece {
  return {
    entryId: entry.id,
    entry,
    topic: saved.topic,
    text: saved.text,
    kind: saved.kind,
    foundAt: saved.foundAt,
    recallCount: saved.recallCount,
    firstRecalledAt: saved.firstRecalledAt,
    lastRecalledAt: saved.lastRecalledAt,
  };
}

function buildMockJournal(): KnowledgeJournal {
  interface Group {
    title: string;
    total: number;
    found: number;
    pieces: KnowledgePiece[];
    rank: number;
    collectionIds?: Set<number>;
  }
  const groups: Group[] = virtualCollections.map((c) => ({
    title: c.title,
    total: c.entryIds.filter((id) => entryById.get(id)?.entryType === "file").length,
    found: 0,
    pieces: [],
    rank: 0,
    collectionIds: new Set(c.entryIds),
  }));
  const rows = [...knowledgePieces.entries()]
    .flatMap(([id, saved]) => {
      const entry = entryById.get(id);
      return entry ? [{ entry, saved }] : [];
    })
    .sort((a, b) => b.saved.foundAt - a.saved.foundAt || a.entry.id - b.entry.id);
  for (const { entry, saved } of rows) {
    const piece = knowledgePieceFor(entry, saved);
    let group = groups.find((g) =>
      g.rank === 0
        ? g.title.toLowerCase() === piece.topic.toLowerCase() || g.collectionIds?.has(entry.id)
        : g.title.toLowerCase() === piece.topic.toLowerCase(),
    );
    if (!group) {
      group = { title: piece.topic, total: 0, found: 0, pieces: [], rank: 1 };
      groups.push(group);
    }
    group.pieces.push(piece);
  }
  for (const group of groups) {
    group.found = group.pieces.length;
    if (group.total < group.found) group.total = group.found;
  }
  groups.sort(
    (a, b) =>
      a.rank - b.rank || a.title.toLowerCase().localeCompare(b.title.toLowerCase()),
  );
  return {
    topics: groups.map((g) => ({
      title: g.title,
      total: g.total,
      found: g.found,
      recalled: g.pieces.filter((p) => p.recallCount > 0).length,
      pieces: g.pieces,
    })),
    totalFound: rows.length,
    totalRecalled: rows.filter(({ saved }) => saved.recallCount > 0).length,
  };
}

/** Topic slots for one building's in-world display (mirrors `get_knowledge_display`). */
function buildMockKnowledgeDisplay(regionId: number): KnowledgeDisplay {
  if (world && regionId === world.state.overworld.region.id) {
    return { regionId, regionName: world.state.overworld.region.name, slots: [] };
  }
  const region = world?.state.regions.find((r) => r.id === regionId);
  if (!region) throw new Error("That building is not part of the world yet.");
  const folderId = region.sourceEntryId;
  if (folderId == null) {
    return { regionId: region.id, regionName: region.name, slots: [] };
  }
  const buildingFiles = collectDescendants(folderId).filter((e) => e.entryType === "file");
  const buildingIds = new Set(buildingFiles.map((f) => f.id));
  const journal = buildMockJournal();
  const countsForLabel = (label: string): [number, number] => {
    const direct = journal.topics.find((t) => t.title.toLowerCase() === label.toLowerCase());
    if (direct) return [direct.found, direct.total];
    const coll = virtualCollections.find((c) => labelMatchesCollection(label, c.title));
    if (coll) {
      const topic = journal.topics.find((t) => t.title.toLowerCase() === coll.title.toLowerCase());
      if (topic) return [topic.found, topic.total];
    }
    return [0, 0];
  };

  const slots: KnowledgeSlot[] = [];
  const seen = new Set<string>();
  for (const coll of virtualCollections) {
    const inBuilding = coll.entryIds.filter((id) => buildingIds.has(id)).length;
    if (inBuilding === 0) continue;
    const key = coll.title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const [found, total] = countsForLabel(coll.title);
    slots.push({
      title: coll.title,
      found,
      total: Math.max(total, inBuilding, found),
      lit: found > 0,
    });
  }

  if (slots.length === 0) {
    const subjects = new Map<string, { title: string; count: number }>();
    for (const file of buildingFiles) {
      const subject = (insights.get(file.id)?.subject ?? mockSubjectFor(file)).trim();
      if (!subject) continue;
      const key = subject.toLowerCase();
      const entry = subjects.get(key) ?? { title: subject, count: 0 };
      entry.count += 1;
      subjects.set(key, entry);
    }
    for (const { title, count } of subjects.values()) {
      const [found, total] = countsForLabel(title);
      slots.push({ title, found, total: Math.max(total, count, found), lit: found > 0 });
    }
  }

  slots.sort((a, b) => a.title.toLowerCase().localeCompare(b.title.toLowerCase()));
  return { regionId: region.id, regionName: region.name, slots };
}

export const mockApi: FileQuestApi & FileQuestApiV2 = {
  async select_root_directory(): Promise<string | null> {
    return "C:/School";
  },

  async scan_directory(rootPath: string): Promise<ScanSummary> {
    if (!rootPath || !rootPath.trim()) {
      throw new Error("No folder was chosen.");
    }
    lastRoot = rootPath;
    const rootName = baseName(rootPath) || "School";
    return beginScan(rootName, rootPath);
  },

  async rescan_directory(): Promise<ScanSummary> {
    if (!scanStatus.rootPath || !world) {
      throw new Error("No folder has been indexed yet. Run a full scan first.");
    }
    const rootPath = scanStatus.rootPath;
    const rootName = baseName(rootPath) || "School";
    const all = entries.filter((e) => e.parentId != null);
    const folders = 1 + all.filter((e) => e.entryType === "folder").length;
    const files = all.filter((e) => e.entryType === "file").length;
    scanStatus = {
      ...scanStatus,
      state: "done",
      folders,
      files,
      currentPath: null,
      message: "Index is up to date.",
    };
    return {
      rootPath,
      rootName,
      folders,
      files,
      regions: world.state.regions.length,
      durationMs: 0,
      errors: [],
      added: 0,
      updated: 0,
      removed: 0,
    };
  },

  async get_scan_status(): Promise<ScanStatus> {
    return {
      ...scanStatus,
      errors: [...scanStatus.errors],
    };
  },

  async cancel_scan(): Promise<void> {
    clearScanTimer();
    if (scanStatus.state !== "scanning") {
      return;
    }
    const startedAt = Date.now();
    scanStatus = {
      ...scanStatus,
      state: "cancelled" as ScanState,
      currentPath: null,
      message: "Scan cancelled.",
    };
    const resolve = pendingResolve;
    pendingResolve = null;
    if (resolve) {
      resolve(summaryFromStatus(scanStatus.rootPath ?? "", baseName(scanStatus.rootPath ?? "School"), startedAt, scanStatus.errors));
    }
  },

  async get_directory_tree(parentId: number | null): Promise<FsEntry[]> {
    if (parentId == null) {
      const root = entries.find((e) => e.parentId == null);
      if (!root) return [];
      return getChildren(root.id).sort(compareEntries);
    }
    if (!entryById.has(parentId)) {
      throw new Error("That folder is no longer in the index.");
    }
    return getChildren(parentId).sort(compareEntries);
  },

  async get_file_metadata(entryId: number): Promise<FileMetadata> {
    const entry = entryById.get(entryId);
    if (!entry) {
      throw new Error("That item is no longer in the index.");
    }
    const kind: string = entry.entryType === "folder" ? "folder" : fileKindFromExtension(entry.extension);
    return { entry, exists: true, kind, readable: true };
  },

  async open_file(entryId: number): Promise<void> {
    const entry = entryById.get(entryId);
    if (!entry) throw new Error("That file is no longer in the index.");
    if (entry.entryType !== "file") throw new Error("Only files can be opened with the system viewer.");
  },

  async reveal_file(entryId: number): Promise<void> {
    const entry = entryById.get(entryId);
    if (!entry) throw new Error("That item is no longer in the index.");
  },

  async search_files(query: string, limit: number): Promise<FsEntry[]> {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const matches = entries.filter(
      (e) => e.parentId != null && e.name.toLowerCase().includes(q),
    );
    matches.sort((a, b) => {
      if (a.entryType !== b.entryType) return a.entryType === "file" ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    });
    return matches.slice(0, Math.max(0, limit));
  },

  async get_world_state(): Promise<WorldState | null> {
    return world ? world.state : null;
  },

  async get_region(regionId: number): Promise<RegionDetail> {
    const detail = world?.details.get(regionId);
    if (!detail) throw new Error("That region has not been charted yet.");
    return detail;
  },

  async clear_index(): Promise<void> {
    clearScanTimer();
    if (pendingResolve) {
      const resolve = pendingResolve;
      pendingResolve = null;
      resolve(summaryFromStatus(scanStatus.rootPath ?? "", "School", 0, []));
    }
    entries = [];
    entryById = new Map();
    childrenByParent = new Map();
    studyItems.clear();
    knowledgePieces.clear();
    world = null;
    lastRoot = null;
    insights.clear();
    virtualCollections = [];
    resetContentStatus();
    resetEmbeddingStatus();
    resetAssistantHistory();
    playerState = { regionId: null, tileX: null, tileY: null, discoveredRegionIds: [] };
    scanStatus = {
      state: "idle",
      rootPath: null,
      folders: 0,
      files: 0,
      currentPath: null,
      errors: [],
      message: null,
    };
  },

  async get_last_root(): Promise<string | null> {
    return lastRoot;
  },

  // --- v0.2.0 intelligence commands (mock) ---

  async get_file_preview(entryId: number): Promise<FilePreview> {
    const entry = entryById.get(entryId);
    if (!entry) {
      return {
        entryId,
        kind: "error",
        text: null,
        truncated: false,
        imageDataUrl: null,
        message: "That file is no longer in the index.",
      };
    }
    if (entry.entryType === "folder") {
      return {
        entryId,
        kind: "error",
        text: null,
        truncated: false,
        imageDataUrl: null,
        message: "Folders cannot be previewed as files. Use the browser instead.",
      };
    }
    const ext = (entry.extension ?? "").toLowerCase();
    if (TEXT_PREVIEW_EXT.has(ext)) {
      const full = mockDocumentText(entry);
      const truncated = full.length > 8000;
      return {
        entryId,
        kind: "text",
        text: full.slice(0, 8000),
        truncated,
        imageDataUrl: null,
        message: null,
      };
    }
    if (IMAGE_PREVIEW_EXT.has(ext)) {
      return {
        entryId,
        kind: "image",
        text: null,
        truncated: false,
        imageDataUrl: null,
        message: "Image previews are not available in browser mock mode.",
      };
    }
    if ((entry.fileSize ?? 0) > 20_000_000) {
      return {
        entryId,
        kind: "too_large",
        text: null,
        truncated: false,
        imageDataUrl: null,
        message: "This file is too large to preview here. Open it with your system app instead.",
      };
    }
    return {
      entryId,
      kind: "binary",
      text: null,
      truncated: false,
      imageDataUrl: null,
      message: "No inline preview is available for this file type in browser mock mode.",
    };
  },

  async search_content(query: string, limit: number): Promise<ContentHit[]> {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const hits: ContentHit[] = [];
    for (const entry of entries) {
      if (entry.parentId == null || entry.entryType !== "file") continue;
      const nameHit = entry.name.toLowerCase().includes(q);
      const body = mockDocumentText(entry).toLowerCase();
      if (nameHit || body.includes(q)) {
        hits.push({
          entry,
          snippet: mockSnippet(entry, q),
          score: nameHit ? 1 : 0.6,
          source: "content",
        });
      }
    }
    hits.sort((a, b) => b.score - a.score || a.entry.name.localeCompare(b.entry.name));
    return hits.slice(0, Math.max(0, limit));
  },

  async start_content_index(): Promise<void> {
    clearContentTimer();
    const files = entries.filter((e) => e.parentId != null && e.entryType === "file");
    const total = files.length;
    contentStatus = {
      state: "indexing",
      totalFiles: total,
      indexedFiles: 0,
      skippedFiles: 0,
      failedFiles: 0,
      currentPath: files[0]?.relativePath ?? null,
      errors: [],
      message: "Indexing document contents (mock)...",
    };
    if (total === 0) {
      contentStatus = { ...contentStatus, state: "done", message: "No files to index." };
      return;
    }
    const steps = 8;
    let step = 0;
    contentTimer = setInterval(() => {
      step++;
      const frac = Math.min(1, step / steps);
      const indexed = Math.round(total * frac);
      contentStatus = {
        ...contentStatus,
        indexedFiles: indexed,
        currentPath: files[Math.min(total - 1, indexed - 1)]?.relativePath ?? null,
      };
      if (frac >= 1) {
        clearContentTimer();
        contentStatus = {
          ...contentStatus,
          state: "done",
          indexedFiles: total,
          currentPath: null,
          message: `Indexed ${total} files (mock).`,
        };
      }
    }, 120);
  },

  async cancel_content_index(): Promise<void> {
    clearContentTimer();
    if (contentStatus.state === "indexing") {
      contentStatus = {
        ...contentStatus,
        state: "cancelled",
        currentPath: null,
        message: "Content indexing cancelled.",
      };
    }
  },

  async get_content_status(): Promise<ContentStatus> {
    return { ...contentStatus, errors: [...contentStatus.errors] };
  },

  async get_ai_status(): Promise<AiStatus> {
    return currentAiStatus();
  },

  async set_ai_config(config: AiConfig): Promise<AiStatus> {
    aiConfig = { ...config };
    if (config.apiKey != null) {
      aiHasKey = config.apiKey.trim().length > 0;
      aiConfig.apiKey = null;
    }
    if (aiConfig.provider === "local" && !aiConfig.endpoint) {
      aiConfig.endpoint = "http://localhost:11434/v1";
    }
    if (aiConfig.provider === "none") aiConfig.enabled = false;
    if (aiConfig.provider === "none") {
      aiConfig.endpoint = null;
      aiConfig.model = null;
    }
    aiConnected = null;
    aiMessage = aiConfig.enabled
      ? `AI enabled with the ${aiConfig.provider} provider (mock).`
      : "AI features are disabled.";
    return currentAiStatus();
  },

  async test_ai_connection(): Promise<AiStatus> {
    if (!aiConfig.enabled || aiConfig.provider === "none") {
      aiConnected = false;
      aiMessage = "Enable an AI provider first.";
      return currentAiStatus();
    }
    aiConnected = true;
    aiMessage =
      aiConfig.provider === "local"
        ? "Connected to the mock local provider."
        : "Mock connection succeeded (no network request was made).";
    return currentAiStatus();
  },

  async delete_ai_data(): Promise<void> {
    insights.clear();
    virtualCollections = [];
    resetContentStatus();
    resetEmbeddingStatus();
    resetAssistantHistory();
    aiConnected = null;
    aiMessage = "All AI-generated data was deleted.";
  },

  async get_document_insight(entryId: number): Promise<DocumentInsight | null> {
    return insights.get(entryId) ?? null;
  },

  async summarize_file(entryId: number): Promise<DocumentInsight> {
    if (!currentAiStatus().enabled) {
      throw new Error("AI features are disabled. Enable them in AI Settings first.");
    }
    const entry = entryById.get(entryId);
    if (!entry) throw new Error("That file is no longer in the index.");
    const words = entry.name
      .replace(/\.[^.]+$/, "")
      .replace(/[_\-.]+/g, " ")
      .trim();
    const subject = entry.relativePath.split("/")[0] || world?.state.rootName || "General";
    const ext = (entry.extension ?? "").toLowerCase();
    const docType =
      ext === "xlsx" || ext === "xls" || ext === "csv"
        ? "spreadsheet"
        : ext === "png" || ext === "jpg" || ext === "jpeg"
          ? "image"
          : ext === "md" || ext === "txt"
            ? "notes"
            : "document";
    const insight: DocumentInsight = {
      entryId,
      summary: `Mock summary of ${entry.name}: notes on ${words.toLowerCase()} with key ideas, supporting details and revision points.`,
      subject,
      docType,
      topics: words
        .split(/\s+/)
        .filter((w) => w.length > 2)
        .slice(0, 4),
      keyPoints: [
        `Overview of ${words}`,
        "Key details gathered from the document",
        "Suggested next step: review and revise",
      ],
      provider: aiConfig.provider,
      generatedAt: Date.now(),
    };
    insights.set(entryId, insight);
    return insight;
  },

  async get_related_files(entryId: number, limit: number): Promise<RelatedFile[]> {
    const entry = entryById.get(entryId);
    if (!entry) return [];
    const tokens = tokenizeQuery(
      entry.name
        .replace(/\.[^.]+$/, "")
        .replace(/[_\-.]+/g, " "),
    );
    const out: RelatedFile[] = [];
    for (const other of entries) {
      if (other.id === entryId || other.parentId == null || other.entryType !== "file") continue;
      const sameExt = other.extension && other.extension === entry.extension;
      const sameFolder = other.parentId === entry.parentId;
      const otherName = other.name.toLowerCase();
      const tokenHit = tokens.some((t) => otherName.includes(t));
      if (!sameExt && !sameFolder && !tokenHit) continue;
      const score = (sameExt ? 0.4 : 0) + (sameFolder ? 0.3 : 0) + (tokenHit ? 0.3 : 0);
      out.push({
        entry: other,
        score,
        reason: tokenHit
          ? "Shares a keyword in its name"
          : sameFolder
            ? "In the same folder"
            : "Same file type",
      });
    }
    out.sort((a, b) => b.score - a.score || a.entry.name.localeCompare(b.entry.name));
    return out.slice(0, Math.max(0, limit));
  },

  async semantic_search(query: string, limit: number): Promise<ContentHit[]> {
    if (!currentAiStatus().enabled) {
      throw new Error("AI features are disabled. Enable them in AI Settings first.");
    }
    const tokens = tokenizeQuery(query);
    if (tokens.length === 0) return [];
    const hits: ContentHit[] = [];
    for (const entry of entries) {
      if (entry.parentId == null || entry.entryType !== "file") continue;
      const haystack = `${entry.name} ${entry.relativePath} ${mockDocumentText(entry)}`.toLowerCase();
      const matches = tokens.filter((t) => haystack.includes(t)).length;
      if (matches === 0) continue;
      hits.push({
        entry,
        snippet: mockSnippet(entry, query),
        score: matches / tokens.length,
        source: "semantic",
      });
    }
    hits.sort((a, b) => b.score - a.score || a.entry.name.localeCompare(b.entry.name));
    return hits.slice(0, Math.max(0, limit));
  },

  async get_virtual_collections(): Promise<VirtualCollection[]> {
    return virtualCollections.map((c) => ({ ...c, entryIds: [...c.entryIds] }));
  },

  async ask_assistant_turn(question: string): Promise<AssistantReply> {
    const q = question.trim();
    if (!q) throw new Error("Please type a question first.");
    const now = Date.now();
    const userMessage: AssistantMessage = {
      id: assistantNextId++,
      role: "user",
      content: q,
      sources: [],
      usedAi: false,
      createdAt: now,
    };
    assistantHistory.push(userMessage);
    const answer = buildAssistantAnswer(q);
    const assistantMessage: AssistantMessage = {
      id: assistantNextId++,
      role: "assistant",
      content: answer.answer,
      sources: answer.sources,
      usedAi: answer.usedAi,
      createdAt: now + 1,
    };
    assistantHistory.push(assistantMessage);
    return {
      ...answer,
      messageId: assistantMessage.id,
      mode: answer.usedAi ? "ai" : "offline",
    };
  },

  async get_assistant_history(): Promise<AssistantMessage[]> {
    return assistantHistory.map((m) => ({
      ...m,
      sources: m.sources.map((s) => ({ ...s })),
    }));
  },

  async clear_assistant_history(): Promise<void> {
    resetAssistantHistory();
  },

  async get_embedding_status(): Promise<EmbeddingStatus> {
    return { ...embeddingStatus };
  },

  async start_embedding_index(): Promise<void> {
    clearEmbeddingTimer();
    const files = entries.filter((e) => e.parentId != null && e.entryType === "file");
    const total = files.length;
    const provider = aiConfig.provider !== "none" ? aiConfig.provider : "local";
    const model = aiConfig.model ?? "mock-embed";
    if (total === 0) {
      embeddingStatus = {
        state: "done",
        provider,
        model,
        totalChunks: 0,
        embeddedChunks: 0,
        stale: false,
        message: "No files to embed (mock).",
      };
      return;
    }
    embeddingStatus = {
      state: "indexing",
      provider,
      model,
      totalChunks: total,
      embeddedChunks: 0,
      stale: false,
      message: "Building embeddings (mock)...",
    };
    const steps = 6;
    let step = 0;
    embeddingTimer = setInterval(() => {
      step++;
      const frac = Math.min(1, step / steps);
      const embedded = Math.round(total * frac);
      embeddingStatus = { ...embeddingStatus, embeddedChunks: embedded };
      if (frac >= 1) {
        clearEmbeddingTimer();
        embeddingStatus = {
          ...embeddingStatus,
          state: "done",
          embeddedChunks: total,
          message: `Embedded ${total} chunks (mock).`,
        };
      }
    }, 120);
  },

  async cancel_embedding_index(): Promise<void> {
    clearEmbeddingTimer();
    if (embeddingStatus.state === "indexing") {
      embeddingStatus = {
        ...embeddingStatus,
        state: "cancelled",
        message: "Embedding build cancelled.",
      };
    }
  },

  async find_duplicates(): Promise<DuplicateGroup[]> {
    // The mock content index keeps no real hashes, so report no duplicates.
    return [];
  },

  async get_player_state(): Promise<PlayerState> {
    return {
      ...playerState,
      discoveredRegionIds: [...playerState.discoveredRegionIds],
    };
  },

  async save_player_state(state: PlayerState): Promise<void> {
    playerState = {
      ...state,
      discoveredRegionIds: [...state.discoveredRegionIds],
    };
  },

  // --- v0.3.0 study list (mock) ---
  async list_study_items(): Promise<StudyItem[]> {
    const order: Record<StudyStatus, number> = { doing: 0, todo: 1, done: 2 };
    return [...studyItems.keys()]
      .filter((id) => entryById.has(id))
      .map((id) => studyItemFor(id))
      .sort(
        (a, b) =>
          order[a.status] - order[b.status] ||
          b.updatedAt - a.updatedAt ||
          a.entry.name.localeCompare(b.entry.name),
      );
  },

  async set_study_item(
    entryId: number,
    status: StudyStatus,
    note?: string | null,
  ): Promise<StudyItem> {
    if (!(status in { todo: 1, doing: 1, done: 1 })) {
      throw new Error("Study status must be one of: todo, doing, done.");
    }
    const entry = entryById.get(entryId);
    if (!entry) throw new Error("The selected file was not found in the index.");
    if (entry.entryType !== "file") throw new Error("Only files can be added to the study list.");
    const prev = studyItems.get(entryId);
    const now = Date.now();
    studyItems.set(entryId, {
      status,
      note: note ?? prev?.note ?? "",
      createdAt: prev?.createdAt ?? now,
      updatedAt: now,
    });
    return studyItemFor(entryId);
  },

  async remove_study_item(entryId: number): Promise<void> {
    studyItems.delete(entryId);
  },

  // --- v0.4.0 knowledge loop (mock) ---
  async mark_file_found(entryId: number): Promise<MarkFileFoundResult> {
    const entry = entryById.get(entryId);
    if (!entry) throw new Error("The selected file was not found in the index.");
    if (entry.entryType !== "file") throw new Error("Only files can give knowledge pieces.");
    let isNew = false;
    if (!knowledgePieces.has(entryId)) {
      const { text, kind, topic } = mockKnowledgeFor(entry);
      knowledgePieces.set(entryId, {
        topic,
        text,
        kind,
        foundAt: Date.now(),
        recallCount: 0,
        firstRecalledAt: null,
        lastRecalledAt: null,
      });
      isNew = true;
    }
    const saved = knowledgePieces.get(entryId)!;
    const piece = knowledgePieceFor(entry, saved);
    const journal = buildMockJournal();
    const group = journal.topics.find((t) => t.title.toLowerCase() === saved.topic.toLowerCase());
    return {
      isNew,
      piece,
      topic: saved.topic,
      topicFound: group?.found ?? 1,
      topicTotal: group?.total ?? 1,
    };
  },

  async get_knowledge_journal(): Promise<KnowledgeJournal> {
    return buildMockJournal();
  },

  async record_recall(entryId: number, correct: boolean): Promise<RecallResult> {
    const entry = entryById.get(entryId);
    if (!entry) throw new Error("The selected file was not found in the index.");
    if (entry.entryType !== "file") throw new Error("Only files can be practised.");
    let saved = knowledgePieces.get(entryId);
    if (!saved) {
      const built = mockKnowledgeFor(entry);
      saved = {
        ...built,
        foundAt: Date.now(),
        recallCount: 0,
        firstRecalledAt: null,
        lastRecalledAt: null,
      };
      knowledgePieces.set(entryId, saved);
    }
    if (correct) {
      const now = Date.now();
      saved.recallCount += 1;
      saved.firstRecalledAt = saved.firstRecalledAt ?? now;
      saved.lastRecalledAt = now;
    }
    return {
      entryId,
      correct,
      recallCount: saved.recallCount,
      lastRecalledAt: saved.lastRecalledAt ?? Date.now(),
      totalRecalled: buildMockJournal().totalRecalled,
    };
  },

  async get_topic_progress(): Promise<TopicProgress[]> {
    return buildMockJournal().topics.map((t) => ({ title: t.title, total: t.total, found: t.found }));
  },

  async get_knowledge_display(regionId: number): Promise<KnowledgeDisplay> {
    return buildMockKnowledgeDisplay(regionId);
  },

  // --- v0.6.0 note capture (browser mock) ---
  async create_note(title: string, content: string, folderName?: string | null): Promise<string> {
    const root = entries.find((e) => e.parentId == null);
    if (!root) throw new Error("Choose and scan a school folder first.");
    const folder = (folderName ?? "Inbox").replace(/[\\/]/g, "").trim() || "Inbox";
    let inbox = getChildren(root.id).find(
      (e) => e.entryType === "folder" && e.name === folder,
    );
    let nextId = entries.reduce((max, e) => Math.max(max, e.id), 0) + 1;
    if (!inbox) {
      inbox = {
        id: nextId++,
        parentId: root.id,
        name: folder,
        relativePath: `${root.name}/${folder}`,
        absolutePath: `C:/${root.name}/${folder}`,
        extension: null,
        entryType: "folder",
        fileSize: null,
        modifiedAt: Date.now(),
      };
      entries.push(inbox);
      entryById.set(inbox.id, inbox);
      const rootKids = childrenByParent.get(root.id) ?? [];
      rootKids.push(inbox);
      childrenByParent.set(root.id, rootKids);
    }
    const siblings = getChildren(inbox.id).filter((e) => e.entryType === "file");
    const stem =
      title.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) ||
      "note";
    let name = `${stem}.md`;
    let n = 2;
    while (siblings.some((e) => e.name === name)) {
      name = `${stem}-${n}.md`;
      n++;
    }
    const cleanTitle = title.trim() || "Untitled note";
    const body = content.trimStart().startsWith("#")
      ? content
      : `# ${cleanTitle}\n\n${content}`;
    const entry: FsEntry = {
      id: nextId++,
      parentId: inbox.id,
      name,
      relativePath: `${inbox.relativePath}/${name}`,
      absolutePath: `C:/${inbox.relativePath}/${name}`,
      extension: "md",
      entryType: "file",
      fileSize: body.length,
      modifiedAt: Date.now(),
    };
    entries.push(entry);
    entryById.set(entry.id, entry);
    const kids = childrenByParent.get(inbox.id) ?? [];
    kids.push(entry);
    childrenByParent.set(inbox.id, kids);
    // Rebuild the world so the new note gets a place to explore.
    if (world) {
      const rootPath = world.state.rootPath;
      const rootName = world.state.rootName;
      world = generateWorld(rootPath, rootName);
    }
    return entry.absolutePath;
  },
};

