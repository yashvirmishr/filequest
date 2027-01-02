// Dev-only: launch the real FileQuest app (Rust backend + WebView2, debug
// CDP config), scan a fixture folder with several subject folders, and capture
// screenshots of the generated World Gen 2.0 world.
//
//   node tools/shoot_world.mjs
//
// Screenshots land in .freepi/screenshots/world/. Requires a built debug app
// (the first run compiles; later runs are fast).

import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, openSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

const CDP_URL = "http://127.0.0.1:9222";
const E2E_CONFIG = "src-tauri/tauri.e2e.conf.json";
const OUT_DIR = ".freepi/screenshots/world";

const SUBJECTS = ["Mathematics", "Physics", "Chemistry", "Biology", "History", "Geography", "Music", "Art"];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForCdp(timeoutMs) {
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
  throw new Error(`WebView2 debugging port did not open within ${timeoutMs}ms`);
}

const workDir = mkdtempSync(join(tmpdir(), "filequest-shots-"));
const fixtureRoot = join(workDir, "School");
for (const s of SUBJECTS) {
  mkdirSync(join(fixtureRoot, s), { recursive: true });
  writeFileSync(join(fixtureRoot, s, "notes.md"), `# ${s}\n\nSome notes for ${s}.\n`);
}
const dbPath = join(workDir, "shots.db");
mkdirSync(OUT_DIR, { recursive: true });

const logFd = openSync(join(OUT_DIR, "app.log"), "w");
const appProc = spawn("npm", ["run", "tauri", "dev", "--", "--config", E2E_CONFIG], {
  cwd: process.cwd(),
  env: { ...process.env, FILEQUEST_DB_PATH: dbPath },
  shell: true,
  stdio: ["ignore", logFd, logFd],
});

let browser;
try {
  await waitForCdp(600_000);
  browser = await chromium.connectOverCDP(CDP_URL);
  const context = browser.contexts()[0];
  const page = context.pages()[0] ?? (await context.waitForEvent("page"));
  await page.waitForSelector("text=FileQuest", { timeout: 60_000 });

  await page.evaluate(async (root) => {
    const internals = window.__TAURI_INTERNALS__;
    // Scan the fixture folder through the real Rust backend.
    await internals.invoke("scan_directory", { rootPath: root });
  }, fixtureRoot);
  await page.reload();
  await page.getByRole("button", { name: "Continue" }).waitFor({ timeout: 60_000 });
  await page.getByRole("button", { name: "Continue" }).click();
  await sleep(3000);

  const shot = async (name) => {
    const file = join(OUT_DIR, `${name}.png`);
    await page.screenshot({ path: file });
    console.log(`wrote ${file}`);
  };
  await shot("01-campus-town");

  // Walk the player out to the regions with held arrow keys.
  const walk = async (keys, ms) => {
    for (const k of keys) await page.keyboard.down(k);
    await sleep(ms);
    for (const k of keys) await page.keyboard.up(k);
    await sleep(600);
  };
  await walk(["ArrowLeft", "ArrowUp"], 2600);
  await shot("02-autumn-woods");
  await walk(["ArrowRight"], 5200);
  await shot("03-snowfield");
  await walk(["ArrowDown", "ArrowLeft"], 3200);
  await shot("04-lakeside");
  await walk(["ArrowRight"], 5200);
  await shot("05-meadow-commons");
} finally {
  try {
    await browser?.close();
  } catch {
    /* ignore */
  }
  spawnSync("taskkill", ["/PID", String(appProc.pid), "/T", "/F"], { stdio: "ignore" });
  spawnSync("taskkill", ["/IM", "filequest.exe", "/F"], { stdio: "ignore" });
  await sleep(500);
  rmSync(workDir, { recursive: true, force: true });
}
