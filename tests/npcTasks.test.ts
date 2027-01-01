import { describe, expect, it } from "vitest";
import {
  TASK_DEFS,
  activeTaskFor,
  claimTask,
  formatRemaining,
  isNpcWorking,
  parseTasks,
  startTask,
  taskDef,
  taskDuration,
  tasksForNpc,
  viewTasks,
} from "../src/lib/npcTasks";

describe("npc tasks", () => {
  it("has at least one job for each village NPC", () => {
    expect(tasksForNpc("janitor").length).toBeGreaterThan(0);
    expect(tasksForNpc("clerk").length).toBeGreaterThan(0);
    for (const def of TASK_DEFS) expect(taskDef(def.id)).toEqual(def);
  });

  it("starts a task and reports it as working until the timer runs out", () => {
    const started = startTask([], "janitor-sweep", 0, 1_000);
    expect(started).toHaveLength(1);
    const still = viewTasks(started, 1_000 + 10_000)[0];
    expect(still.status).toBe("working");
    expect(still.remainingMs).toBeGreaterThan(0);
    const done = viewTasks(started, 1_000 + 999_999)[0];
    expect(done.status).toBe("ready");
    expect(done.remainingMs).toBe(0);
  });

  it("never starts two copies of the same job, and restarts an old one", () => {
    const first = startTask([], "janitor-sweep", 0, 1_000);
    const second = startTask(first, "janitor-sweep", 0, 5_000);
    expect(second).toHaveLength(1);
    expect(second[0].startedAt).toBe(5_000);
  });

  it("scales the duration with the amount of work, with a cap", () => {
    const def = taskDef("janitor-sweep")!;
    expect(taskDuration(def, 0)).toBe(def.minMs);
    expect(taskDuration(def, 3)).toBe(def.minMs + 3 * def.perUnitMs);
    expect(taskDuration(def, 999)).toBe(def.minMs + 20 * def.perUnitMs);
    expect(taskDuration(def, -4)).toBe(def.minMs);
  });

  it("keeps a finished job until the player claims it", () => {
    const tasks = startTask([], "clerk-ledger", 0, 0);
    const now = 10_000_000;
    expect(activeTaskFor(tasks, "clerk", now)?.status).toBe("ready");
    expect(activeTaskFor(tasks, "janitor", now)).toBeNull();
    const claimed = claimTask(tasks, "clerk-ledger");
    expect(claimed).toHaveLength(0);
    expect(activeTaskFor(claimed, "clerk", now)).toBeNull();
  });

  it("prefers a finished job over a running one for the same NPC", () => {
    let tasks = startTask([], "janitor-sweep", 0, 0);
    tasks = startTask(tasks, "janitor-archive", 0, 0);
    const view = activeTaskFor(tasks, "janitor", 1_000_000);
    expect(view?.id).toBe("janitor-sweep");
  });

  it("reports whether an NPC is out working", () => {
    const tasks = startTask([], "janitor-sweep", 0, 0);
    expect(isNpcWorking(tasks, "janitor", 5_000)).toBe(true);
    expect(isNpcWorking(tasks, "clerk", 5_000)).toBe(false);
    expect(isNpcWorking(tasks, "janitor", 10_000_000)).toBe(false);
  });

  it("formats a countdown", () => {
    expect(formatRemaining(0)).toBe("done");
    expect(formatRemaining(1_000)).toBe("1s");
    expect(formatRemaining(125_000)).toBe("2m 05s");
    expect(formatRemaining(-500)).toBe("done");
  });

  it("drops corrupted or unknown persisted tasks", () => {
    expect(parseTasks(null)).toEqual([]);
    expect(parseTasks("not json")).toEqual([]);
    expect(parseTasks(JSON.stringify([{ id: "nope", npc: "janitor", startedAt: 0, durationMs: 1 }]))).toEqual([]);
    expect(parseTasks(JSON.stringify([{ id: "janitor-sweep", npc: "clerk", startedAt: 0, durationMs: 5 }]))).toEqual([]);
    const good = parseTasks(
      JSON.stringify([{ id: "janitor-sweep", npc: "janitor", startedAt: 5, durationMs: 6, claimed: false }]),
    );
    expect(good).toHaveLength(1);
    expect(good[0].startedAt).toBe(5);
  });
});
