import { expect, test, type Page } from "@playwright/test";

interface SceneHandle {
  detail?: {
    objects?: { name: string; positionX: number; positionY: number }[];
  };
  cameras?: {
    main?: {
      worldView: { x: number; y: number };
      zoom: number;
    };
  };
}

/** Live tile of a named object in the current region. */
async function objectTile(
  page: Page,
  name: string,
): Promise<{ x: number; y: number } | null> {
  return page.evaluate((wanted) => {
    const scene = (window as unknown as { __fqScene?: SceneHandle }).__fqScene;
    const obj = scene?.detail?.objects?.find((o) => o.name === wanted);
    return obj ? { x: obj.positionX, y: obj.positionY } : null;
  }, name);
}

/**
 * Click the tutor on screen. The game's click-to-move pathfinds to a tile next
 * to the tutor and triggers the interaction when it arrives — deterministic,
 * unlike held-key walking whose step size depends on frame timing.
 */
async function interactWithTutor(page: Page, name: string): Promise<boolean> {
  const point = await page.evaluate((wanted) => {
    const scene = (window as unknown as { __fqScene?: SceneHandle }).__fqScene;
    const obj = scene?.detail?.objects?.find((o) => o.name === wanted);
    const cam = scene?.cameras?.main;
    const canvas = document.querySelector("canvas");
    if (!obj || !cam || !canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const wx = (obj.positionX + 0.5) * 16;
    const wy = (obj.positionY + 0.5) * 16;
    const sx = (wx - cam.worldView.x) * cam.zoom;
    const sy = (wy - cam.worldView.y) * cam.zoom;
    return {
      x: rect.left + sx * (rect.width / canvas.width),
      y: rect.top + sy * (rect.height / canvas.height),
      onScreen: sx >= 0 && sy >= 0 && sx <= canvas.width && sy <= canvas.height,
    };
  }, name);
  if (!point || !point.onScreen) return false;

  await page.mouse.click(point.x, point.y);
  for (let i = 0; i < 30; i++) {
    await page.waitForTimeout(300);
    if (await page.getByRole("button", { name: /quiz me/i }).count()) return true;
  }
  return false;
}

test("each building has a tutor who teaches from the notes", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();

  await page.getByRole("button", { name: "Create Your World" }).click();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page.getByRole("button", { name: "Choose your school folder" }).click();
  await page.getByRole("button", { name: "Build the village" }).click();
  const enter = page.getByRole("button", { name: "Enter the world" });
  await expect(enter).toBeVisible({ timeout: 20_000 });
  await enter.click();
  await page.getByRole("button", { name: "Skip" }).click();
  await page.waitForTimeout(1200);

  // Deterministic travel into the Mathematics Observatory.
  await page.keyboard.press("Tab");
  await page.getByPlaceholder(/search/i).first().fill("Calculus");
  await page.waitForTimeout(1200);
  await page.getByRole("button", { name: "Show in world" }).first().click();
  await page.waitForTimeout(2500);

  // The observatory tutor is injected on the map; find them from the live scene.
  const tutor = await objectTile(page, "Astronomer Vega");
  expect(tutor, "observatory tutor is on the map").not.toBeNull();
  await page.waitForTimeout(300);
  const opened = await interactWithTutor(page, "Astronomer Vega");
  expect(opened, "tutor screen opens from the observatory tutor").toBe(true);

  await page.getByRole("button", { name: /quiz me/i }).click();
  await page.waitForTimeout(600);
  await expect(page.locator("p.tutor-text").first()).toBeVisible();

  // Back to the menu, then open the high-resolution study screen.
  await page.getByRole("button", { name: /back to menu/i }).click();
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: /full-screen study/i }).click();
  const study = page.getByTestId("tutor-study");
  await expect(study).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(800);
  await page.screenshot({ path: testInfo.outputPath("tutor-study.png") });

  // Answer the first question with the keyboard and expect the explanation.
  await page.keyboard.press("1");
  const feedback = page.getByTestId("tutor-feedback");
  await expect(feedback).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("tutor-study-answered.png") });
  await page.keyboard.press("Enter");
  await expect(page.getByText(/Question 2 of/)).toBeVisible();
});
