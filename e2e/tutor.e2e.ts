import { expect, test, type Page } from "@playwright/test";

async function playerPos(page: Page): Promise<{ x: number; y: number } | null> {
  return page.evaluate(() => {
    const scene = (window as unknown as { __fqScene?: { player?: { x: number; y: number } } })
      .__fqScene;
    return scene?.player ? { x: scene.player.x, y: scene.player.y } : null;
  });
}

/** Walk the player until their feet sit within `tolerance` px of the target. */
async function walkTo(page: Page, tx: number, ty: number, tolerance = 6) {
  let last = "";
  for (let step = 0; step < 60; step++) {
    const pos = await playerPos(page);
    if (!pos) throw new Error("no scene handle");
    last = `${pos.x.toFixed(0)},${pos.y.toFixed(0)}`;
    const dx = tx - pos.x;
    const dy = ty - pos.y;
    if (Math.abs(dx) <= tolerance && Math.abs(dy) <= tolerance) return;
    const key = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "d" : "a") : dy > 0 ? "s" : "w";
    await page.keyboard.down(key);
    await page.waitForTimeout(120);
    await page.keyboard.up(key);
    await page.waitForTimeout(60);
  }
  throw new Error(`could not reach target tile ${tx},${ty} (stuck at ${last})`);
}

/** Read the object the player would interact with right now. */
async function currentTarget(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const scene = (window as unknown as { __fqScene?: { currentTarget?: { name?: string } } })
      .__fqScene;
    return scene?.currentTarget?.name ?? null;
  });
}

/** Nudge around until the tutor is the focused interactable, then press E. */
async function interactWithTutor(page: Page, name: string): Promise<boolean> {
  for (const key of ["w", "a", "w", "d", "s", "w", "a", "d"]) {
    if (key) {
      await page.keyboard.down(key);
      await page.waitForTimeout(130);
      await page.keyboard.up(key);
      await page.waitForTimeout(120);
    }
    if ((await currentTarget(page)) === name) {
      await page.keyboard.press("e");
      await page.waitForTimeout(600);
      if (await page.getByRole("button", { name: /quiz me/i }).count()) return true;
      // A book or the topic display opened instead: close it and keep nudging.
      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);
      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);
    }
  }
  return false;
}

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

  // Find the tutor's tile from the live scene, then stand one tile below.
  const tutor = await page.evaluate(() => {
    const scene = (
      window as unknown as {
        __fqScene?: { detail?: { objects?: { name: string; positionX: number; positionY: number }[] } };
      }
    ).__fqScene;
    const obj = scene?.detail?.objects?.find((o) => o.name.startsWith("Astronomer"));
    return obj ? { x: obj.positionX, y: obj.positionY } : null;
  });
  expect(tutor, "observatory tutor is on the map").not.toBeNull();
  await walkTo(page, (tutor!.x + 0.5) * 16, (tutor!.y + 2) * 16 - 4, 12).catch((err) =>
    console.log("SEEK_WARN", String(err)),
  );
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
  await page.screenshot({ path: "tutor-study.png" });

  // Answer the first question with the keyboard and expect the explanation.
  await page.keyboard.press("1");
  const feedback = page.getByTestId("tutor-feedback");
  await expect(feedback).toBeVisible();
  await page.screenshot({ path: "tutor-study-answered.png" });
  await page.keyboard.press("Enter");
  await expect(page.getByText(/Question 2 of/)).toBeVisible();
});
