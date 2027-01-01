/**
 * Region tutors — one themed NPC inside every building.
 *
 * Each region gets a resident who knows that building's subject and will
 * study with you from the notes on its shelves. Like the village characters
 * this is injected client-side (never mutating the generated world), so it
 * works with any backend and never fights the Rust world generator.
 */
import type { RegionDetail, WorldObject } from "../contracts/types";
import { findFreeSpawnTile } from "./villageCharacters";

export interface TutorSpec {
  /** Region theme this tutor belongs to. */
  theme: string;
  name: string;
  role: string;
  /** What the tutor says when you walk up. */
  greeting: string;
  /** The drill this tutor prefers. */
  focus: "cloze" | "quiz" | "cards";
}

export const REGION_TUTORS: Record<string, TutorSpec> = {
  observatory: {
    theme: "observatory",
    name: "Astronomer Vega",
    role: "Reads the sky in your notes",
    greeting: "* Ah, a stargazer! Let us see what you have written about the heavens.",
    focus: "cloze",
  },
  laboratory: {
    theme: "laboratory",
    name: "Chemist Marlowe",
    role: "Tests every claim twice",
    greeting: "* Welcome to the bench. Bring your notes — we'll run them through a few questions.",
    focus: "quiz",
  },
  archive: {
    theme: "archive",
    name: "Curator Thorne",
    role: "Keeps the stacks in order",
    greeting: "* Quiet in the stacks. I know these shelves well — shall I quiz you on what you've filed?",
    focus: "cloze",
  },
  garden: {
    theme: "garden",
    name: "Gardener Fern",
    role: "Grows ideas from seeds",
    greeting: "* Mind the flowerbeds. Let's see which ideas have taken root in your notes.",
    focus: "cards",
  },
  district: {
    theme: "district",
    name: "Magister Blythe",
    role: "Marks the sharp questions",
    greeting: "* Sit down, sit down. Let's practise your notes — you'll thank yourself later.",
    focus: "quiz",
  },
  village: {
    theme: "village",
    name: "Mentor Rowan",
    role: "Studies alongside you",
    greeting: "* Good to see you. Let's go over your notes together, shall we?",
    focus: "cards",
  },
};

export function tutorForTheme(theme: string): TutorSpec {
  return REGION_TUTORS[theme] ?? REGION_TUTORS.village;
}

/** Stable negative id range so injected tutors never clash with real rows. */
export const TUTOR_ID_BASE = -9100;

export function isTutorObject(obj: WorldObject): boolean {
  return obj.objectType === "npc" && (obj.variant ?? "").startsWith("tutor:");
}

/**
 * Give a non-overworld region its resident tutor. Idempotent, never mutates
 * the input, and places the tutor on the nearest free walkable tile to a
 * spot just left of the topic display.
 */
export function withRegionTutor(detail: RegionDetail): RegionDetail {
  if (detail.region.isOverworld) return detail;
  if (detail.objects.some(isTutorObject)) return detail;

  const spec = tutorForTheme(detail.region.theme);
  const occupied = new Set<string>();
  for (const obj of detail.objects) {
    occupied.add(`${obj.positionX},${obj.positionY}`);
  }
  const preferred = {
    x: Math.max(2, Math.floor(detail.map.width / 2) - 5),
    y: 9,
  };
  const spot = findFreeSpawnTile(detail, preferred, occupied);
  if (!spot) return detail;

  const tutor: WorldObject = {
    id: TUTOR_ID_BASE - Math.abs(hashTheme(detail.region.theme)),
    regionId: detail.region.id,
    linkedEntryId: null,
    targetRegionId: null,
    objectType: "npc",
    name: spec.name,
    positionX: spot.x,
    positionY: spot.y,
    interactionType: "open_tutor",
    subtitle: spec.role,
    variant: `tutor:${detail.region.theme}`,
    collectionId: null,
  };
  return { ...detail, objects: [...detail.objects, tutor] };
}

function hashTheme(theme: string): number {
  let h = 0;
  for (let i = 0; i < theme.length; i++) h = (h * 31 + theme.charCodeAt(i)) | 0;
  return h % 1000;
}
