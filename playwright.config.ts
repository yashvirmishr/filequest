import { defineConfig } from "@playwright/test";

/**
 * Desktop e2e: drives the real Tauri app (Rust backend + WebView2) over CDP.
 * No web server: `e2e/desktop.e2e.ts` starts `tauri dev` with a debug config
 * (`src-tauri/tauri.e2e.conf.json`) that opens WebView2's remote debugging port.
 */
export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.e2e.ts",
  timeout: 240_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: "list",
});
