import { safeGet, safeSet } from "./storage";
import { loadQuestmasterState, saveQuestmasterState } from "./questmaster";

export const SHOP_KEY = "filequest.shop.v1";

export type ShopKind = "outfit" | "decor";

export interface ShopItem {
  id: string;
  name: string;
  kind: ShopKind;
  price: number;
  blurb: string;
  swatch: string;
}

export interface ShopState {
  owned: string[];
  equipped: string[];
}

/**
 * RESEARCH NOTE (docs/research/D08): every item is a one-off purchase totalling
 * ~165✦ and the whole catalogue is reachable in about 6 days; the reward
 * economy then goes silent. Add recurring/rotating sinks or stop paying for
 * loops. Keep rewards tied to learning, not to clicking.
 */
export const SHOP_ITEMS: readonly ShopItem[] = [
  { id: "hat-scholar", name: "Scholar's Cap", kind: "outfit", price: 20, blurb: "A soft cap for long reading nights.", swatch: "#c65b6e" },
  { id: "scarf-amber", name: "Amber Scarf", kind: "outfit", price: 25, blurb: "Warm as a lantern in the plaza.", swatch: "#e08a3c" },
  { id: "coat-moss", name: "Mossgreen Coat", kind: "outfit", price: 35, blurb: "For walks between the buildings.", swatch: "#6b9e5e" },
  { id: "decor-lanterns", name: "Plaza Lanterns", kind: "decor", price: 20, blurb: "Extra lanterns glow along the paths.", swatch: "#f7b765" },
  { id: "decor-flowers", name: "Window Flowerbeds", kind: "decor", price: 25, blurb: "Flowers brighten every building.", swatch: "#c65b6e" },
  { id: "decor-fountain", name: "Singing Fountain", kind: "decor", price: 40, blurb: "A gentle fountain for the plaza.", swatch: "#3f6c8e" },
];

export function itemById(id: string): ShopItem | undefined {
  return SHOP_ITEMS.find((item) => item.id === id);
}

export function loadShopState(): ShopState {
  const raw = safeGet(SHOP_KEY);
  if (!raw) return { owned: [], equipped: [] };
  try {
    const parsed = JSON.parse(raw) as Partial<ShopState>;
    return {
      owned: Array.isArray(parsed.owned) ? parsed.owned.filter((x) => typeof x === "string") : [],
      equipped: Array.isArray(parsed.equipped)
        ? parsed.equipped.filter((x) => typeof x === "string")
        : [],
    };
  } catch {
    return { owned: [], equipped: [] };
  }
}

export function saveShopState(state: ShopState): void {
  safeSet(SHOP_KEY, JSON.stringify(state));
}

export function credits(): number {
  return loadQuestmasterState().credits;
}

export interface BuyResult {
  ok: boolean;
  message: string;
  shop: ShopState;
  credits: number;
}

/** Buy an item with Questmaster credits. Fails cleanly if unaffordable/owned. */
export function buyItem(id: string): BuyResult {
  const item = itemById(id);
  const shop = loadShopState();
  const qm = loadQuestmasterState();
  if (!item) return { ok: false, message: "Unknown item.", shop, credits: qm.credits };
  if (shop.owned.includes(id)) {
    return { ok: false, message: "You already own that.", shop, credits: qm.credits };
  }
  if (qm.credits < item.price) {
    return {
      ok: false,
      message: `Not enough credits — ${item.name} costs ${item.price} ✦.`,
      shop,
      credits: qm.credits,
    };
  }
  saveQuestmasterState({ ...qm, credits: qm.credits - item.price });
  const next: ShopState = { ...shop, owned: [...shop.owned, id] };
  saveShopState(next);
  return {
    ok: true,
    message: `Bought ${item.name}!`,
    shop: next,
    credits: qm.credits - item.price,
  };
}

/** Equip / unequip an owned cosmetic (one equipped per kind). */
export function toggleEquip(id: string): ShopState {
  const item = itemById(id);
  const shop = loadShopState();
  if (!item || !shop.owned.includes(id)) return shop;
  const isEquipped = shop.equipped.includes(id);
  let next: ShopState;
  if (isEquipped) {
    next = { ...shop, equipped: shop.equipped.filter((x) => x !== id) };
  } else {
    const sameKind = SHOP_ITEMS.filter((i) => i.kind === item.kind).map((i) => i.id);
    next = {
      ...shop,
      equipped: [...shop.equipped.filter((x) => !sameKind.includes(x)), id],
    };
  }
  saveShopState(next);
  return next;
}

/** The single outfit currently worn, if any. */
export function equippedOutfit(): ShopItem | undefined {
  const state = loadShopState();
  for (const id of state.equipped) {
    const item = itemById(id);
    if (item && item.kind === "outfit") return item;
  }
  return undefined;
}

/** True when a decor item is currently equipped. */
export function decorEquipped(id: string): boolean {
  return loadShopState().equipped.includes(id);
}

export interface VillageLevel {
  level: number;
  title: string;
  /** Knowledge pieces needed for the next level (null at max). */
  nextAt: number | null;
  pieces: number;
}

const LEVEL_TITLES = ["Sprout", "Cottage", "Hamlet", "Town", "District", "City"];
const LEVEL_STEP = 5;

/** The village grows with knowledge: every 5 pieces found raises the level. */
export function villageLevel(piecesFound: number): VillageLevel {
  const pieces = Math.max(0, Math.floor(piecesFound));
  const level = Math.min(Math.floor(pieces / LEVEL_STEP), LEVEL_TITLES.length - 1);
  const maxed = level >= LEVEL_TITLES.length - 1;
  return {
    level,
    title: LEVEL_TITLES[level],
    nextAt: maxed ? null : (level + 1) * LEVEL_STEP,
    pieces,
  };
}
