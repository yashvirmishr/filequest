import { expect, test } from "@playwright/test";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright";

/**
 * Desktop e2e: drives the **real** FileQuest app — Rust backend, real fixture
 * folder on disk, real WebView2 — over the Chrome DevTools Protocol.
 *
 * The app is started with `src-tauri/tauri.e2e.conf.json`, which adds
 * `--remote-debugging-port=9222` to WebView2 and uses its own webview data
 * directory. A temporary `FILEQUEST_DB_PATH` keeps the test away from the
 * user's database.
 */

const CDP_URL = "http://127.0.0.1:9222";
const E2E_CONFIG = "src-tauri/tauri.e2e.conf.json";

let appProc: ChildProcess | null = null;
let browser: Browser | null = null;
let page: Page | null = null;
let workDir = "";
let fixtureRoot = "";
let dbPath = "";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForCdp(timeoutMs: number): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`${CDP_URL}/json/version`);
      if (res.ok) return;
    } catch {
      /* not up yet */
    }
    await sleep(1000);
  }
  throw new Error(`WebView2 debugging port did not open at ${CDP_URL} within ${timeoutMs}ms`);
}

function killTree(pid: number): void {
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      /* already gone */
    }
  }
}

async function invokeApp(command: string, args: Record<string, unknown> = {}): Promise<unknown> {
  return page!.evaluate(
    async ([cmd, payload]) => {
      const internals = (
        window as unknown as {
          __TAURI_INTERNALS__?: { invoke: (c: string, a: unknown) => Promise<unknown> };
        }
      ).__TAURI_INTERNALS__;
      if (!internals) throw new Error("not running inside the Tauri webview");
      return internals.invoke(cmd as string, payload);
    },
    [command, args] as const,
  );
}

test.beforeAll(async () => {
  workDir = mkdtempSync(join(tmpdir(), "filequest-e2e-"));
  fixtureRoot = join(workDir, "School");
  mkdirSync(join(fixtureRoot, "Biology"), { recursive: true });
  mkdirSync(join(fixtureRoot, "Physics"), { recursive: true });
  writeFileSync(
    join(fixtureRoot, "Biology", "plant_notes.txt"),
    "Photosynthesis converts sunlight into chemical energy in plants.\n" +
      "Cells divide by mitosis to make new cells. Chlorophyll absorbs light.\n",
  );
  writeFileSync(
    join(fixtureRoot, "Physics", "mechanics.md"),
    "Newton's laws describe motion and force in classical mechanics.\n" +
      "Momentum is conserved in a closed system of particles.\n",
  );
  dbPath = join(workDir, "e2e.db");

  appProc = spawn("npm", ["run", "tauri", "dev", "--", "--config", E2E_CONFIG], {
    cwd: process.cwd(),
    env: { ...process.env, FILEQUEST_DB_PATH: dbPath },
    shell: true,
    stdio: "ignore",
  });

  await waitForCdp(240_000);
  browser = await chromium.connectOverCDP(CDP_URL);
  const context = browser.contexts()[0];
  page = context.pages()[0] ?? (await context.waitForEvent("page"));
  await page.waitForSelector("text=FileQuest", { timeout: 30_000 });

  // Scan the real fixture folder through the Rust backend (bypasses the native
  // folder picker), then reload so the app boots with the persisted world.
  await invokeApp("scan_directory", { rootPath: fixtureRoot });
  await page.reload();
  await page.getByRole("button", { name: "Continue" }).waitFor({ timeout: 30_000 });
});

test.afterAll(async () => {
  try {
    await browser?.close();
  } catch {
    /* ignore */
  }
  if (appProc?.pid) killTree(appProc.pid);
  // Safety net: the spawned dev process may leave the app binary running.
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/IM", "filequest.exe", "/F"], { stdio: "ignore" });
  }
  await sleep(500);
  if (workDir) rmSync(workDir, { recursive: true, force: true });
});

async function closeOverlays(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    if ((await page!.getByRole("dialog").count()) === 0) return;
    await page!.keyboard.press("Escape");
    await page!.waitForTimeout(150);
  }
}

async function openPause(): Promise<void> {
  await closeOverlays();
  await page!.getByRole("button", { name: "Menu" }).click();
  await expect(page!.getByRole("dialog", { name: "Paused" })).toBeVisible({ timeout: 10_000 });
}

test.beforeEach(async () => {
  await closeOverlays();
});

test("a real folder scans into a playable village", async () => {
  const body = (await page!.locator("body").innerText()).replace(/\s+/g, " ");
  expect(body).toContain("School");
  expect(body).toContain("2 region");

  await page!.getByRole("button", { name: "Continue" }).click();
  await expect(page!.getByText("Explore the campus", { exact: false })).toBeVisible();
  const world = (await page!.locator("body").innerText()).replace(/\s+/g, " ");
  expect(world).toContain("SCHOOL");
});

test("search opens a real note from the scanned folder", async () => {
  await openPause();
  const pause = page!.getByRole("dialog", { name: "Paused" });
  await pause.getByRole("button", { name: /Search/ }).click();

  const search = page!.getByRole("dialog", { name: "Search the archive" });
  const input = search.getByPlaceholder(/Search file and folder names/i);
  await input.waitFor({ timeout: 10_000 });
  await input.fill("plant_notes");

  const option = page.getByRole("option").filter({ hasText: "plant_notes.txt" }).first();
  await option.waitFor({ timeout: 15_000 });
  await option.click();

  const preview = page.getByRole("dialog", { name: /^Preview / });
  await expect(preview.getByText(/Photosynthesis/i).first()).toBeVisible({ timeout: 15_000 });
});

test("the tutorial and journal open from the real world", async () => {
  await openPause();
  const pause = page!.getByRole("dialog", { name: "Paused" });
  await pause.getByRole("button", { name: /Replay tutorial/ }).click();

  const tutorial = page.getByRole("dialog", { name: /Archivist tutorial/i });
  await expect(tutorial).toBeVisible({ timeout: 10_000 });
  await tutorial.getByRole("button", { name: "Skip" }).click();

  // Replay keeps the pause menu open; the journal lives in it.
  await expect(page.getByRole("dialog", { name: "Paused" })).toBeVisible();
  await page.getByRole("dialog", { name: "Paused" }).getByRole("button", { name: /Journal/ }).click();
  await expect(page.getByRole("dialog", { name: "Knowledge Journal" })).toBeVisible({ timeout: 15_000 });
});
