import { expect, test } from "@playwright/test";

test("each building has a tutor who teaches from the notes", async ({ page }) => {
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

  // The corner HUD names the resident tutor and how to reach them.
  await expect(page.getByTestId("tutor-hint")).toBeVisible();

  // Click the tutor: the village walks the player over and opens the lesson.
  const spot = await page.evaluate(() => {
    const scene = (
      window as unknown as {
        __fqScene?: {
          cameras: { main: { worldView: { x: number; y: number }; zoom: number } };
          detail: { objects: { name: string; positionX: number; positionY: number }[] };
        };
      }
    ).__fqScene;
    if (!scene) return null;
    const obj = scene.detail.objects.find((o) => o.name.startsWith("Astronomer"));
    const canvas = document.querySelector("canvas");
    if (!obj || !canvas) return null;
    const box = canvas.getBoundingClientRect();
    const cam = scene.cameras.main;
    // The object's own tile is what click-to-move resolves to.
    const wx = (obj.positionX + 0.5) * 16;
    const wy = (obj.positionY + 0.5) * 16;
    return {
      x: box.left + (wx - cam.worldView.x) * cam.zoom,
      y: box.top + (wy - cam.worldView.y) * cam.zoom,
    };
  });
  expect(spot, "the tutor is on the map and on screen").not.toBeNull();
  await page.mouse.click(spot!.x, spot!.y);

  const quiz = page.getByRole("button", { name: /quiz me/i });
  await expect(quiz).toBeVisible({ timeout: 20_000 });

  // The 8-bit menu: quiz, then a question with readable options.
  await quiz.click();
  await expect(page.locator("p.tutor-text").first()).toBeVisible();

  // Back to the menu, then the high-resolution study screen.
  await page.getByRole("button", { name: /back to menu/i }).click();
  await page.getByRole("button", { name: /full-screen study/i }).click();
  const study = page.getByTestId("tutor-study");
  await expect(study).toBeVisible({ timeout: 15_000 });

  // Answer the first question with the keyboard and expect the explanation.
  await page.keyboard.press("1");
  await expect(page.getByTestId("tutor-feedback")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByText(/Question 2 of/)).toBeVisible();
});
