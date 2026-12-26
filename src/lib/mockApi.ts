/**
 * Browser mock for FileQuest.
 *
 * Used automatically when the app runs outside Tauri (plain `npm run dev:vite`).
 * Implements the exact `FileQuestApi` contract with a deterministic fake "School"
 * filesystem tree, a simulated scan (~1.5s) and a deterministic world generator
 * that mirrors the backend's shape (overworld + interior regions with objects).
 */
import type {
  EntryType,
  FileMetadata,
  FileQuestApi,
  FsEntry,
  InteractionType,
  ObjectType,
  RegionDetail,
  ScanError,
  ScanState,
  ScanStatus,
  ScanSummary,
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

const OVER_W = 40;
const OVER_H = 28;
const REGION_W = 28;
const REGION_H = 20;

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

const BUILDING_SPOTS: Array<[number, number]> = [
  [8, 4],
  [18, 3],
  [28, 4],
  [33, 10],
  [6, 18],
  [18, 19],
  [28, 19],
  [12, 9],
  [25, 9],
  [12, 18],
  [25, 18],
  [33, 15],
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
  const rnd = mulberry32(hashString(root.name) ^ 0x51ed270b);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (x < 2 || y < 2 || x >= width - 2 || y >= height - 2) {
        tiles[idx] = 4; // water border
      } else {
        tiles[idx] = rnd() < 0.14 ? 1 : 0;
      }
    }
  }

  // Pond on the left side (with sandy shore)
  for (let y = 10; y <= 15; y++) {
    for (let x = 3; x <= 8; x++) {
      const idx = y * width + x;
      if (x >= 4 && x <= 7 && y >= 11 && y <= 14) {
        tiles[idx] = 4;
      } else if (tiles[idx] !== 4) {
        tiles[idx] = 5;
      }
    }
  }

  // Central plaza (stone/plaza paving)
  for (let y = 10; y <= 17; y++) {
    for (let x = 16; x <= 23; x++) {
      tiles[y * width + x] = (x + y) % 3 === 0 ? 3 : 2;
    }
  }

  // Buildings + roads
  const placed = regionDrafts.map((draft, index) => ({
    ...draft,
    spot: BUILDING_SPOTS[index % BUILDING_SPOTS.length],
  }));

  const isBuildingTile = (x: number, y: number, exceptIndex = -1): boolean =>
    placed.some((b, i) => {
      if (i === exceptIndex) return false;
      const [bx, by] = b.spot;
      return x >= bx && x <= bx + 2 && y >= by && y <= by + 2;
    });

  const paintPath = (x: number, y: number) => {
    if (x < 2 || y < 2 || x >= width - 2 || y >= height - 2) return;
    const idx = y * width + x;
    // never pave over water or the sandy shore
    if (tiles[idx] === 4 || tiles[idx] === 5) return;
    tiles[idx] = (x * 3 + y * 5) % 4 === 0 ? 3 : 2;
  };

  placed.forEach((b, i) => {
    const [bx, by] = b.spot;
    const ex = bx + 1;
    const ey = by + 2;
    const cy = 14;
    // vertical leg from entrance to the central road
    const yStart = Math.min(ey, cy);
    const yEnd = Math.max(ey, cy);
    for (let y = yStart; y <= yEnd; y++) {
      if (isBuildingTile(ex, y, i) && y !== ey) continue;
      paintPath(ex, y);
    }
    // horizontal leg to the plaza
    const xStart = Math.min(ex, 20);
    const xEnd = Math.max(ex, 20);
    for (let x = xStart; x <= xEnd; x++) {
      if (!isBuildingTile(x, cy, i)) paintPath(x, cy);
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

  // Plaza objects
  objects.push(
    makeObject(1, "noticeboard", "Campus Noticeboard", 20, 13, "open_noticeboard", {
      linkedEntryId: root.id,
      subtitle: "Pinned notices and root files",
    }),
  );
  objects.push(
    makeObject(1, "computer", "Search Terminal", 17, 12, "open_search", {
      subtitle: "Search every indexed file",
    }),
  );
  objects.push(
    makeObject(1, "fountain", "Plaza Fountain", 22, 14, "inspect", {
      subtitle: "The fountain trickles a quiet tune.",
    }),
  );
  objects.push(
    makeObject(1, "sign", "Campus Signpost", 20, 16, "inspect", {
      subtitle: `Welcome to ${root.name}. Every building is one of your folders.`,
    }),
  );
  objects.push(
    makeObject(1, "lantern", "Plaza Lantern", 16, 10, "inspect", {
      subtitle: "A warm lantern keeps the plaza glowing.",
    }),
  );
  objects.push(
    makeObject(1, "lantern", "Plaza Lantern", 23, 17, "inspect", {
      subtitle: "A warm lantern keeps the plaza glowing.",
    }),
  );

  // Decorations scattered on grass
  const occupied = new Set<string>();
  const mark = (x: number, y: number) => occupied.add(`${x},${y}`);
  for (const b of placed) {
    const [bx, by] = b.spot;
    for (let y = by; y <= by + 2; y++) for (let x = bx; x <= bx + 2; x++) mark(x, y);
  }
  for (let y = 9; y <= 18; y++) for (let x = 15; x <= 24; x++) mark(x, y);

  let placedDecor = 0;
  let attempts = 0;
  while (placedDecor < 18 && attempts < 400) {
    attempts++;
    const x = 3 + Math.floor(rnd() * 34);
    const y = 3 + Math.floor(rnd() * 22);
    const idx = y * width + x;
    if (tiles[idx] !== 0 && tiles[idx] !== 1) continue;
    if (occupied.has(`${x},${y}`)) continue;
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
  tiles[(height - 1) * width + 13] = 10;
  tiles[(height - 1) * width + 14] = 10;
  // carpet strip leading from the doorway
  for (let y = 15; y <= 18; y++) {
    tiles[y * width + 13] = 11;
    tiles[y * width + 14] = 11;
  }

  const objects: WorldObject[] = [];
  objects.push(
    makeObject(region.id, "portal", "Waystone", 13, 17, "enter_overworld", {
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

export const mockApi: FileQuestApi = {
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
    world = null;
    lastRoot = null;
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
};
