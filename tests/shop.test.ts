import { beforeEach, describe, expect, it } from "vitest";
import {
  buyItem,
  credits,
  equippedOutfit,
  loadShopState,
  SHOP_ITEMS,
  toggleEquip,
  villageLevel,
} from "../src/lib/shop";
import { loadQuestmasterState, saveQuestmasterState } from "../src/lib/questmaster";

function stubStorage() {
  const store = new Map<string, string>();
  (globalThis as unknown as { window?: unknown }).window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
      clear: () => store.clear(),
    },
    dispatchEvent: () => true,
  };
}

describe("village shop", () => {
  beforeEach(() => {
    stubStorage();
  });

  it("spends credits and records ownership", () => {
    saveQuestmasterState({ credits: 30, active: [], completed: [] });
    const item = SHOP_ITEMS[0];
    const result = buyItem(item.id);
    expect(result.ok).toBe(true);
    expect(result.credits).toBe(30 - item.price);
    expect(credits()).toBe(30 - item.price);
    expect(loadShopState().owned).toContain(item.id);
  });

  it("refuses a purchase without enough credits", () => {
    saveQuestmasterState({ credits: 5, active: [], completed: [] });
    const result = buyItem(SHOP_ITEMS[0].id);
    expect(result.ok).toBe(false);
    expect(credits()).toBe(5);
    expect(loadQuestmasterState().credits).toBe(5);
  });

  it("equips one item per kind and can unequip", () => {
    saveQuestmasterState({ credits: 200, active: [], completed: [] });
    const outfits = SHOP_ITEMS.filter((i) => i.kind === "outfit");
    buyItem(outfits[0].id);
    buyItem(outfits[1].id);
    toggleEquip(outfits[0].id);
    expect(loadShopState().equipped).toContain(outfits[0].id);
    toggleEquip(outfits[1].id);
    const equipped = loadShopState().equipped;
    expect(equipped).toContain(outfits[1].id);
    expect(equipped).not.toContain(outfits[0].id);
    toggleEquip(outfits[1].id);
    expect(loadShopState().equipped).not.toContain(outfits[1].id);
  });

  it("reports the equipped outfit and ignores priced decor", () => {
    saveQuestmasterState({ credits: 500, active: [], completed: [] });
    const outfit = SHOP_ITEMS.find((i) => i.kind === "outfit")!;
    const decor = SHOP_ITEMS.find((i) => i.kind === "decor")!;
    expect(equippedOutfit()).toBeUndefined();
    buyItem(outfit.id);
    buyItem(decor.id);
    toggleEquip(outfit.id);
    toggleEquip(decor.id);
    expect(equippedOutfit()?.id).toBe(outfit.id);
  });

  it("grows the village level every five knowledge pieces", () => {
    expect(villageLevel(0).title).toBe("Sprout");
    expect(villageLevel(4).level).toBe(0);
    expect(villageLevel(5).level).toBe(1);
    expect(villageLevel(12).title).toBe("Hamlet");
    expect(villageLevel(500).nextAt).toBeNull();
  });
});
