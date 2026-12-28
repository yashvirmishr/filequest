import { beforeAll, describe, expect, it } from "vitest";
import { mockApi } from "../src/lib/mockApi";
import type { FsEntry, RegionDetail, WorldState } from "../src/contracts/types";

const ROOT = "C:/School";

let world: WorldState | null = null;
let allEntries: FsEntry[] = [];
let entryIds = new Set<number>();

beforeAll(async () => {
  await mockApi.clear_index();
  const summary = await mockApi.scan_directory(ROOT);
  expect(summary.rootPath).toBe(ROOT);
  expect(summary.rootName).toBe("School");
  expect(summary.files).toBeGreaterThan(0);
  expect(summary.folders).toBeGreaterThan(0);

  // Status reflects done.
  const status = await mockApi.get_scan_status();
  expect(status.state).toBe("done");

  world = await mockApi.get_world_state();
  expect(world).not.toBeNull();

  // Collect all entry ids by walking the directory tree recursively.
  const walk = async (parentId: number | null) => {
    const kids = await mockApi.get_directory_tree(parentId);
    for (const entry of kids) {
      allEntries.push(entry);
      entryIds.add(entry.id);
      if (entry.entryType === "folder") await walk(entry.id);
    }
  };
  await walk(null);
}, 15_000);

describe("mock scan", () => {
  it("completes with a world state", () => {
    expect(world).not.toBeNull();
    expect(world?.overworld.region.isOverworld).toBe(true);
    expect(world?.rootName).toBe("School");
  });

  it("has an overworld and at least three regions", () => {
    expect(world!.regions.length).toBeGreaterThanOrEqual(3);
    const overworld = world!.overworld;
    expect(overworld.region.isOverworld).toBe(true);
    expect(overworld.map.width * overworld.map.height).toBe(overworld.map.tileData.length);
    expect(overworld.subfolders.length).toBeGreaterThanOrEqual(3);
  });
});

describe("world generation contract parity", () => {
  it("buildings target existing regions with valid coords", async () => {
    const overworld = world!.overworld;
    const regionIds = new Set<number>([
      overworld.region.id,
      ...world!.regions.map((r) => r.id),
    ]);
    const buildings = overworld.objects.filter((o) => o.objectType === "building");
    expect(buildings.length).toBeGreaterThanOrEqual(3);

    for (const building of buildings) {
      expect(building.targetRegionId).not.toBeNull();
      expect(regionIds.has(building.targetRegionId!)).toBe(true);
      expect(building.regionId).toBe(overworld.region.id);
      expect(building.interactionType).toBe("enter_region");
      expect(building.positionX).toBeGreaterThanOrEqual(0);
      expect(building.positionY).toBeGreaterThanOrEqual(0);
      expect(building.positionX).toBeLessThan(overworld.map.width);
      expect(building.positionY).toBeLessThan(overworld.map.height);
    }
  });

  it("every region can be fetched and has valid map dimensions and object coords", async () => {
    for (const region of world!.regions) {
      const detail: RegionDetail = await mockApi.get_region(region.id);
      expect(detail.region.id).toBe(region.id);
      expect(detail.map.width * detail.map.height).toBe(detail.map.tileData.length);
      for (const obj of detail.objects) {
        expect(obj.positionX).toBeGreaterThanOrEqual(0);
        expect(obj.positionY).toBeGreaterThanOrEqual(0);
        expect(obj.positionX).toBeLessThan(detail.map.width);
        expect(obj.positionY).toBeLessThan(detail.map.height);
      }
    }
  });

  it("books, bookshelves, and cabinets link to real entry ids", async () => {
    const linked: Array<{ obj: { linkedEntryId: number | null; objectType: string; regionId: number }; detail: RegionDetail }> = [];

    const allDetails: RegionDetail[] = [world!.overworld];
    for (const region of world!.regions) {
      allDetails.push(await mockApi.get_region(region.id));
    }

    for (const detail of allDetails) {
      for (const obj of detail.objects) {
        if (obj.objectType === "book" || obj.objectType === "bookshelf" || obj.objectType === "cabinet") {
          linked.push({ obj, detail });
        }
      }
    }

    expect(linked.length).toBeGreaterThan(0);
    for (const { obj } of linked) {
      expect(obj.linkedEntryId).not.toBeNull();
      expect(entryIds.has(obj.linkedEntryId!)).toBe(true);
    }
  });

  it("region details expose subfolders and files", async () => {
    const details: RegionDetail[] = [];
    for (const region of world!.regions) {
      details.push(await mockApi.get_region(region.id));
    }
    const withSubfolders = details.filter((d) => d.subfolders.length > 0);
    const withFiles = details.filter((d) => d.files.length > 0);
    expect(withSubfolders.length).toBeGreaterThan(0);
    expect(withFiles.length).toBeGreaterThan(0);
    for (const detail of details) {
      for (const f of detail.files) {
        expect(f.entryType).toBe("file");
      }
      for (const f of detail.subfolders) {
        expect(f.entryType).toBe("folder");
      }
    }
  });
});

describe("search and file actions", () => {
  it("returns matching files and respects limit", async () => {
    const results = await mockApi.search_files("a", 5);
    expect(results.length).toBeLessThanOrEqual(5);
    expect(results.length).toBeGreaterThan(0);
    for (const r of results) {
      expect(r.name.toLowerCase()).toContain("a");
    }

    const all = await mockApi.search_files("a", 1000);
    expect(all.length).toBeGreaterThanOrEqual(results.length);
    const limited = await mockApi.search_files("a", 2);
    expect(limited.length).toBeLessThanOrEqual(2);
  });

  it("returns no results for blank queries", async () => {
    expect(await mockApi.search_files("", 10)).toEqual([]);
    expect(await mockApi.search_files("   ", 10)).toEqual([]);
  });

  it("rejects open_file for unknown ids and folders gracefully", async () => {
    await expect(mockApi.open_file(999_999)).rejects.toThrow();
    const folder = allEntries.find((e) => e.entryType === "folder");
    expect(folder).toBeDefined();
    await expect(mockApi.open_file(folder!.id)).rejects.toThrow();
  });

  it("rejects get_region for unknown regions gracefully", async () => {
    await expect(mockApi.get_region(999_999)).rejects.toThrow();
  });
});

describe("study list", () => {
  it("adds, updates, orders and removes study items", async () => {
    await mockApi.clear_index();
    await mockApi.scan_directory(ROOT);
    const files = await mockApi.get_directory_tree(null);
    expect(files.length).toBeGreaterThan(0);

    // Find a real file entry through the mock search.
    const hits = await mockApi.search_files("syllabus", 5);
    const target =
      (hits.find((e) => e.entryType === "file") ?? allEntries.find((e) => e.entryType === "file"))!;
    const other = allEntries.find((e) => e.entryType === "file" && e.id !== target.id)!;

    expect(await mockApi.list_study_items()).toEqual([]);

    const added = await mockApi.set_study_item(target.id, "todo");
    expect(added.entryId).toBe(target.id);
    expect(added.status).toBe("todo");
    expect(added.note).toBe("");

    const noted = await mockApi.set_study_item(target.id, "doing", "revise chapter 2");
    expect(noted.status).toBe("doing");
    expect(noted.note).toBe("revise chapter 2");

    // Status change without a note keeps the existing note.
    const kept = await mockApi.set_study_item(target.id, "done", null);
    expect(kept.status).toBe("done");
    expect(kept.note).toBe("revise chapter 2");

    await mockApi.set_study_item(other.id, "todo");
    const list = await mockApi.list_study_items();
    expect(list).toHaveLength(2);
    expect(list[0].entryId).toBe(other.id); // todo sorts before done
    expect(list[1].entryId).toBe(target.id);

    await mockApi.remove_study_item(target.id);
    expect((await mockApi.list_study_items()).map((i) => i.entryId)).toEqual([other.id]);

    await expect(mockApi.set_study_item(999_999, "todo")).rejects.toThrow();
  });
});
