/**
 * Village NPC tasks — the "go and do it for me" layer.
 *
 * Talking to the Janitor or the Clerk lets you hand them a job. They walk off
 * to do it, the HUD shows a countdown, and when the work is done they come
 * back with a result. Everything is local and time-based (no server, no AI),
 * so a task keeps running across reloads: state lives in localStorage.
 */
import { safeGet, safeSet } from "./storage";

export const NPC_TASKS_KEY = "filequest.npctasks.v1";

export type NpcKind = "janitor" | "clerk";

export interface TaskDef {
  /** Stable id, also used as the persisted task key. */
  id: string;
  npc: NpcKind;
  /** Short name shown in the HUD chip. */
  title: string;
  /** One line the NPC says when you hand it over. */
  accept: string;
  /** What the NPC reports when it comes back. */
  done: string;
  /** How long the job takes at the shortest. */
  minMs: number;
  /** Extra time per unit of work (duplicates, items…). */
  perUnitMs: number;
}

export const TASK_DEFS: readonly TaskDef[] = [
  {
    id: "janitor-sweep",
    npc: "janitor",
    title: "Sweeping the plaza",
    accept: "* Right away! I'll sweep around and count every duplicate for you.",
    done: "* All swept! The plaza is spotless — and I left the tidy-up plan ready when you want it.",
    minMs: 45_000,
    perUnitMs: 15_000,
  },
  {
    id: "janitor-archive",
    npc: "janitor",
    title: "Sorting the old notes",
    accept: "* I'll go through the dusty stacks and list every old note I find.",
    done: "* Sorted! The old notes are catalogued. Have a look at the plan whenever you're ready.",
    minMs: 60_000,
    perUnitMs: 10_000,
  },
  {
    id: "clerk-ledger",
    npc: "clerk",
    title: "Balancing the study ledger",
    accept: "* Of course — I'll go over your study list and line up what is next.",
    done: "* Done! Your ledger is balanced and the next note is waiting on the desk.",
    minMs: 40_000,
    perUnitMs: 12_000,
  },
  {
    id: "clerk-index",
    npc: "clerk",
    title: "Re-indexing the topics",
    accept: "* I'll tidy the topic shelves and flag anything you have not studied yet.",
    done: "* Re-indexed! Every topic has its place now, and the unstudied ones are marked.",
    minMs: 55_000,
    perUnitMs: 8_000,
  },
];

export interface NpcTask {
  /** Def id. One live instance per definition. */
  id: string;
  npc: NpcKind;
  startedAt: number;
  durationMs: number;
  /** True once the player has read the finished report. */
  claimed: boolean;
}

export type NpcTaskStatus = "working" | "ready";

export interface NpcTaskView extends NpcTask {
  status: NpcTaskStatus;
  remainingMs: number;
}

export function taskDef(id: string): TaskDef | null {
  return TASK_DEFS.find((def) => def.id === id) ?? null;
}

export function tasksForNpc(npc: NpcKind): TaskDef[] {
  return TASK_DEFS.filter((def) => def.npc === npc);
}

/** Parse persisted tasks, dropping anything that is not a known definition. */
export function parseTasks(raw: string | null): NpcTask[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: NpcTask[] = [];
    for (const entry of parsed) {
      if (typeof entry !== "object" || entry === null) continue;
      const task = entry as Partial<NpcTask>;
      if (typeof task.id !== "string") continue;
      const def = taskDef(task.id);
      if (!def) continue;
      // The NPC must own the job: a janitor task can never run under the clerk.
      if (task.npc !== def.npc) continue;
      if (typeof task.startedAt !== "number" || !Number.isFinite(task.startedAt)) continue;
      if (typeof task.durationMs !== "number" || !Number.isFinite(task.durationMs)) continue;
      out.push({
        id: task.id,
        npc: task.npc,
        startedAt: task.startedAt,
        durationMs: Math.max(0, task.durationMs),
        claimed: task.claimed === true,
      });
    }
    return out;
  } catch {
    return [];
  }
}

export function loadTasks(): NpcTask[] {
  return parseTasks(safeGet(NPC_TASKS_KEY));
}

export function saveTasks(tasks: NpcTask[]): void {
  safeSet(NPC_TASKS_KEY, JSON.stringify(tasks));
}

/** Task list with live status; expired tasks still show as ready until claimed. */
export function viewTasks(tasks: readonly NpcTask[], now = Date.now()): NpcTaskView[] {
  return tasks.map((task) => {
    const remainingMs = Math.max(0, task.startedAt + task.durationMs - now);
    return {
      ...task,
      status: remainingMs > 0 ? "working" : "ready",
      remainingMs,
    };
  });
}

/** A human countdown: "2m 05s", "45s", "done". */
export function formatRemaining(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  if (total <= 0) return "done";
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  if (minutes === 0) return `${seconds}s`;
  return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}

/** Duration for a job given how much work there is (units = items/duplicates). */
export function taskDuration(def: TaskDef, units = 0): number {
  const extra = Math.max(0, Math.min(20, Math.floor(units))) * def.perUnitMs;
  return def.minMs + extra;
}

/**
 * Hand a job to an NPC. Restarts the timer if the same job is already live,
 * and never starts two copies of the same definition.
 */
export function startTask(
  tasks: readonly NpcTask[],
  defId: string,
  units = 0,
  now = Date.now(),
): NpcTask[] {
  const def = taskDef(defId);
  if (!def) return [...tasks];
  const rest = tasks.filter((task) => task.id !== defId);
  const next: NpcTask = {
    id: def.id,
    npc: def.npc,
    startedAt: now,
    durationMs: taskDuration(def, units),
    claimed: false,
  };
  saveTasks([...rest, next]);
  return [...rest, next];
}

/** Mark a finished job as read, removing it from the list. */
export function claimTask(tasks: readonly NpcTask[], defId: string): NpcTask[] {
  const next = tasks.filter((task) => task.id !== defId);
  saveTasks(next);
  return next;
}

/** The job an NPC is currently doing (or waiting to report), if any. */
export function activeTaskFor(
  tasks: readonly NpcTask[],
  npc: NpcKind,
  now = Date.now(),
): NpcTaskView | null {
  const views = viewTasks(tasks, now).filter((task) => task.npc === npc);
  // Prefer a finished job (they come back to tell you), then a running one.
  return views.find((task) => task.status === "ready") ?? views[0] ?? null;
}

export function isNpcWorking(
  tasks: readonly NpcTask[],
  npc: NpcKind,
  now = Date.now(),
): boolean {
  return viewTasks(tasks, now).some(
    (task) => task.npc === npc && task.status === "working",
  );
}
