import type { WorldObject } from "../contracts/types";

export interface ThemeMeta {
  label: string;
  color: string;
  fg: string;
}

const THEMES: Record<string, ThemeMeta> = {
  observatory: { label: "Observatory", color: "#e08a3c", fg: "#1b1420" },
  laboratory: { label: "Laboratory", color: "#6b9e5e", fg: "#1b1420" },
  // Badge fg/bg pairs are chosen to clear WCAG AA 4.5:1 (docs/research/D04).
  archive: { label: "Archive", color: "#a83a52", fg: "#f4e4c1" },
  district: { label: "District", color: "#2c5873", fg: "#f4e4c1" },
  garden: { label: "Garden", color: "#8fbf6a", fg: "#1b1420" },
  village: { label: "Village", color: "#d9b25f", fg: "#2b1d2a" },
  generic: { label: "Region", color: "#e08a3c", fg: "#1b1420" },
};

export function getThemeMeta(theme: string | null | undefined): ThemeMeta {
  if (!theme) return THEMES.generic;
  return THEMES[theme.toLowerCase()] ?? THEMES.generic;
}

export function accentColor(hue: number): string {
  const safe = Number.isFinite(hue) ? ((hue % 360) + 360) % 360 : 30;
  return `hsl(${safe} 55% 58%)`;
}

const FLAVOUR: Record<string, string> = {
  tree: "An old campus tree. Someone carved their initials into the bark.",
  bush: "A tidy little bush. It rustles, as if keeping a secret.",
  rock: "A mossy rock. It has been here longer than any syllabus.",
  lantern: "A warm lantern. It hums softly, keeping the paths safe.",
  fountain: "The fountain trickles. Ripples wobble with quiet energy.",
  sign: "A wooden signpost with hand-painted lettering.",
  flower: "A cluster of bright flowers. The bees approve.",
  bench: "A worn bench. Many a revision session happened here.",
  noticeboard: "A crowded noticeboard. Paper corners flutter in the breeze.",
  computer: "The search terminal hums, waiting for a query.",
  building: "A tall landmark. Its doors are wide open.",
  portal: "A waystone glowing with a gentle invitation.",
  bookshelf: "A sturdy shelf. Its spines lean toward you.",
  door: "A door into a smaller room of your library.",
  cabinet: "A filing cabinet with neatly labelled drawers.",
  book: "A little volume, waiting to be opened.",
};

const INSPECT_LINES: Record<string, string[]> = {
  tree: [
    "The leaves whisper: 'turn it in early'.",
    "A bird watches you from a high branch.",
  ],
  bush: ["A berry bush. Probably not for snacking.", "Something small skitters away."],
  rock: ["This rock has seen every deadline.", "It is, unquestionably, a rock."],
  lantern: ["The lantern's glow keeps the dark at bay.", "A moth does a tiny loop around it."],
  fountain: ["You make a wish. It is almost certainly about deadlines.", "The water sounds like quiet applause."],
  sign: ["'All files are safe here,' the sign reads.", "The paint is fresh. Someone cares."],
  flower: ["The flowers nod in the breeze.", "A small bee lands, then decides you are not a flower."],
  bench: ["You rest for a moment. The world is calm.", "Initials carved here: 'R + J, revision week'."],
  noticeboard: ["The noticeboard is full of pinned papers.", "A flyer reads: 'Lost pencil. Last seen behind your ear.'"],
  computer: ["The search terminal blinks expectantly.", "A little sticker on the case says 'query me'."],
  building: ["The building's doorway glows warmly.", "A sign above the door promises knowledge."],
  portal: ["The waystone hums. Home is a short walk away.", "A faint path back to campus shimmers here."],
  bookshelf: ["Dusty spines lean together like old friends.", "A bookmark pokes out from one of the volumes."],
  door: ["The door is ajar. A whole room of notes waits inside.", "A little plaque names this room."],
  cabinet: ["One drawer is slightly ajar. You leave it politely.", "The label is written in neat handwriting."],
  book: ["The cover is warm from the lamplight.", "You feel the urge to open it."],
};

function hashPick(text: string, count: number): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h) % Math.max(1, count);
}

/** Deterministic flavour text for inspect-able objects. */
export function flavourForObject(obj: WorldObject): string {
  if (obj.subtitle && obj.subtitle.trim().length > 0) {
    // Sign objects sometimes carry explicit flavour text; decorations often carry a short label.
    const sub = obj.subtitle.trim();
    if (obj.objectType === "sign" || sub.length > 18) {
      return sub;
    }
  }
  const lines = INSPECT_LINES[obj.objectType];
  if (lines && lines.length > 0) {
    const pick = lines[hashPick(`${obj.name}:${obj.id}`, lines.length)];
    if (obj.subtitle && obj.subtitle.trim().length > 0) {
      return `${obj.subtitle.trim()} ${pick}`;
    }
    return pick;
  }
  return FLAVOUR[obj.objectType] ?? "You take a closer look. Nothing out of the ordinary.";
}

export function objectGlyph(objectType: string): string {
  switch (objectType) {
    case "building":
      return "HALL";
    case "portal":
      return "WAY";
    case "bookshelf":
    case "cabinet":
      return "DIR";
    case "door":
      return "ROOM";
    case "book":
      return "DOC";
    case "noticeboard":
      return "NOTE";
    case "computer":
      return "TERM";
    default:
      return "•";
  }
}
