import { beforeAll, describe, expect, it } from "vitest";
import { mockApi } from "../src/lib/mockApi";
import type { FsEntry, PlayerState } from "../src/contracts/types";

const ROOT = "C:/School";

let allFiles: FsEntry[] = [];
let textFile: FsEntry;
let binaryFile: FsEntry;

beforeAll(async () => {
  await mockApi.clear_index();
  await mockApi.scan_directory(ROOT);

  const walk = async (parentId: number | null) => {
    const kids = await mockApi.get_directory_tree(parentId);
    for (const entry of kids) {
      if (entry.entryType === "file") allFiles.push(entry);
      else await walk(entry.id);
    }
  };
  await walk(null);

  textFile = allFiles.find((f) => /\.(md|txt)$/i.test(f.name))!;
  binaryFile = allFiles.find((f) => /\.(docx|xlsx|pdf)$/i.test(f.name))!;
  expect(textFile).toBeDefined();
  expect(binaryFile).toBeDefined();
}, 15_000);

describe("v2 file preview", () => {
  it("returns text for a text file", async () => {
    const preview = await mockApi.get_file_preview(textFile.id);
    expect(preview.entryId).toBe(textFile.id);
    expect(preview.kind).toBe("text");
    expect(typeof preview.text).toBe("string");
    expect(preview.text!.length).toBeGreaterThan(0);
  });

  it("returns a friendly non-text kind for a binary file", async () => {
    const preview = await mockApi.get_file_preview(binaryFile.id);
    expect(preview.entryId).toBe(binaryFile.id);
    expect(["binary", "too_large", "image"]).toContain(preview.kind);
    expect(preview.text).toBeNull();
  });
});

describe("v2 content search", () => {
  it("finds mock files by name/content and respects limit", async () => {
    const hits = await mockApi.search_content("Titration", 10);
    expect(hits.length).toBeGreaterThan(0);
    for (const hit of hits) {
      const hay = `${hit.entry.name} ${hit.snippet}`.toLowerCase();
      expect(hay).toContain("titration");
    }
    const limited = await mockApi.search_content("notes", 2);
    expect(limited.length).toBeLessThanOrEqual(2);
    expect(await mockApi.search_content("   ", 10)).toEqual([]);
  });
});

describe("v2 AI status and assistant", () => {
  it("defaults to disabled provider none", async () => {
    const status = await mockApi.get_ai_status();
    expect(status.enabled).toBe(false);
    expect(status.provider).toBe("none");
  });

  it("set_ai_config toggles enabled state reflected by get_ai_status", async () => {
    const on = await mockApi.set_ai_config({
      enabled: true,
      provider: "local",
      endpoint: null,
      model: "mock-model",
      apiKey: null,
    });
    expect(on.enabled).toBe(true);
    expect(on.provider).toBe("local");
    expect((await mockApi.get_ai_status()).enabled).toBe(true);

    const off = await mockApi.set_ai_config({
      enabled: false,
      provider: "local",
      endpoint: null,
      model: "mock-model",
      apiKey: null,
    });
    expect(off.enabled).toBe(false);
    expect((await mockApi.get_ai_status()).enabled).toBe(false);
  });

  it("the grounded assistant turn works offline and returns sources", async () => {
    await mockApi.set_ai_config({
      enabled: false,
      provider: "none",
      endpoint: null,
      model: null,
      apiKey: null,
    });
    const reply = await mockApi.ask_assistant_turn("Find documents about Titration");
    expect(reply.usedAi).toBe(false);
    expect(reply.mode).toBe("offline");
    expect(reply.answer.length).toBeGreaterThan(0);
    expect(reply.sources.length).toBeGreaterThan(0);
    expect(reply.sources.every((s) => typeof s.entryId === "number")).toBe(true);
  });
});

describe("v2 related files, collections and player state", () => {
  it("returns related files for an indexed file", async () => {
    const related = await mockApi.get_related_files(textFile.id, 5);
    expect(related.length).toBeGreaterThan(0);
    expect(related.length).toBeLessThanOrEqual(5);
    for (const r of related) {
      expect(r.entry.id).not.toBe(textFile.id);
      expect(r.score).toBeGreaterThan(0);
    }
  });

  it("returns virtual collections", async () => {
    const collections = await mockApi.get_virtual_collections();
    expect(Array.isArray(collections)).toBe(true);
  });

  it("player state save + get roundtrip preserves region and tile coords", async () => {
    const saved: PlayerState = {
      regionId: 2,
      tileX: 13,
      tileY: 17,
      discoveredRegionIds: [1, 2],
    };
    await mockApi.save_player_state(saved);
    const loaded = await mockApi.get_player_state();
    expect(loaded.regionId).toBe(2);
    expect(loaded.tileX).toBe(13);
    expect(loaded.tileY).toBe(17);
    expect(loaded.discoveredRegionIds).toEqual([1, 2]);
  });
});

describe("v2 assistant conversation history", () => {
  it("records an offline user/assistant turn and clears history", async () => {
    await mockApi.set_ai_config({
      enabled: false,
      provider: "none",
      endpoint: null,
      model: null,
      apiKey: null,
    });
    await mockApi.clear_assistant_history();

    const reply = await mockApi.ask_assistant_turn("Find my Chemistry IA sources");
    expect(reply.mode).toBe("offline");
    expect(reply.usedAi).toBe(false);
    expect(reply.messageId).toBeGreaterThan(0);
    expect(reply.answer.toLowerCase()).toContain("offline");
    expect(reply.sources.length).toBeGreaterThan(0);

    const history = await mockApi.get_assistant_history();
    expect(history).toHaveLength(2);
    expect(history[0].role).toBe("user");
    expect(history[0].content).toBe("Find my Chemistry IA sources");
    expect(history[1].role).toBe("assistant");
    expect(history[1].id).toBe(reply.messageId);
    expect(history[1].sources).toEqual(reply.sources);

    await mockApi.clear_assistant_history();
    expect(await mockApi.get_assistant_history()).toEqual([]);
  });

  it("uses AI mode with an enabled provider and keeps multi-turn history", async () => {
    await mockApi.clear_assistant_history();
    await mockApi.set_ai_config({
      enabled: true,
      provider: "local",
      endpoint: null,
      model: "mock-model",
      apiKey: null,
    });

    const first = await mockApi.ask_assistant_turn("Chemistry revision");
    const second = await mockApi.ask_assistant_turn("Maths revision");
    expect(first.mode).toBe("ai");
    expect(second.mode).toBe("ai");
    expect(second.messageId).toBeGreaterThan(first.messageId);

    const history = await mockApi.get_assistant_history();
    expect(history).toHaveLength(4);
    expect(history.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);

    await mockApi.set_ai_config({
      enabled: false,
      provider: "none",
      endpoint: null,
      model: null,
      apiKey: null,
    });
    await mockApi.clear_assistant_history();
  });
});

describe("v2 embedding status", () => {
  it("reports idle status with stale false and supports build then cancel", async () => {
    await mockApi.cancel_embedding_index();
    const initial = await mockApi.get_embedding_status();
    expect(initial.stale).toBe(false);

    await mockApi.start_embedding_index();
    const running = await mockApi.get_embedding_status();
    expect(["indexing", "done"]).toContain(running.state);
    expect(running.totalChunks).toBeGreaterThan(0);
    expect(running.embeddedChunks).toBeLessThanOrEqual(running.totalChunks);

    await mockApi.cancel_embedding_index();
    const after = await mockApi.get_embedding_status();
    expect(["cancelled", "done"]).toContain(after.state);
  });
});
