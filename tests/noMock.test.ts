import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Guard: FileQuest is a desktop app. The browser mock (fake API layer) was
 * removed on purpose — nothing may bring it back or import it.
 */
describe("no browser mock layer", () => {
  const root = resolve(__dirname, "..");

  it("the mock API file does not exist", () => {
    expect(existsSync(resolve(root, "src/lib/mockApi.ts"))).toBe(false);
  });

  it("the API entry point never imports a mock", () => {
    const api = readFileSync(resolve(root, "src/lib/api.ts"), "utf8");
    expect(api).not.toMatch(/mockApi/);
    expect(api).toMatch(/export const api:\s*FileQuestApiFull\s*=\s*tauriApi;/);
  });

  it("nothing under src/ imports a mock API", () => {
    const files = ["src/lib/api.ts", "src/main.tsx", "src/App.tsx"];
    for (const file of files) {
      const text = readFileSync(resolve(root, file), "utf8");
      expect(text, file).not.toContain("mockApi");
    }
  });

  it("a plain browser tab gets the desktop-only gate", () => {
    const main = readFileSync(resolve(root, "src/main.tsx"), "utf8");
    expect(main).toContain("isTauri");
    expect(main).toContain("DesktopOnly");
    expect(main).toMatch(/isTauri \? <App \/> : <DesktopOnly \/>/);
  });
});
