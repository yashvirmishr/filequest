import { expect, test } from "@playwright/test";

/**
 * Browser smoke test against the Vite dev server with the mock API.
 * Covers the main flow: scan -> world -> virtualized folder list -> preview ->
 * study list -> flashcards & quiz -> daily goals on the noticeboard.
 */
test("smoke: scan, browse a large folder, study, quiz, and check daily goals", async ({
  page,
}) => {
  await page.goto("/");
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();

  // 1. Welcome -> choose folder -> scan -> enter world.
  await expect(page.getByRole("button", { name: "Create Your World" })).toBeVisible();
  await page.getByRole("button", { name: "Create Your World" }).click();
  // Setup wizard: Gather tools -> AI setup -> Build your village.
  await expect(page.getByText("Gather your tools")).toBeVisible();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.getByText("Set up the Archivist's mind")).toBeVisible();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.getByText("Build your village")).toBeVisible();
  await page.getByRole("button", { name: "Choose your school folder" }).click();
  await expect(page.getByText("C:/School")).toBeVisible();
  await page.getByRole("button", { name: "Build the village" }).click();

  const enterButton = page.getByRole("button", { name: "Enter the world" });
  await expect(enterButton).toBeVisible({ timeout: 20_000 });
  await enterButton.click();

  // First run: Archivist tutorial appears and can be dismissed.
  await expect(page.getByRole("dialog", { name: "Archivist tutorial" })).toBeVisible();
  await page.getByRole("button", { name: "Skip" }).click();

  // 2. World HUD is ready: one Menu button, everything else lives inside it.
  const menuButton = page.getByRole("button", { name: /^Menu/ });
  await expect(menuButton).toBeVisible();
  await menuButton.click();
  await expect(page.getByRole("button", { name: "Files", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Noticeboard/ })).toBeVisible();

  // 3. Virtualized large folder: only the visible window is rendered.
  await page.getByRole("button", { name: "Files", exact: true }).click();
  const folderDialog = page.getByRole("dialog", { name: "Folder browser" });
  await expect(folderDialog).toBeVisible();
  await folderDialog.getByRole("button", { name: /Shared Drive/ }).click();
  await expect(folderDialog.getByText("140 of 140 files")).toBeVisible();

  const list = folderDialog.getByRole("list", { name: "Folder contents" });
  await expect(list).toBeVisible();
  const renderedRows = await list.getByRole("listitem").count();
  expect(renderedRows).toBeGreaterThan(0);
  expect(renderedRows).toBeLessThan(60);

  await list.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  const lastRow = folderDialog.getByRole("button", { name: /Lecture_Notes_140\.pdf/ });
  await expect(lastRow).toBeVisible();
  await lastRow.click();

  const lastPreview = page.getByRole("dialog", { name: /^Preview Lecture_Notes_140\.pdf$/ });
  await expect(lastPreview).toBeVisible();
  await lastPreview.getByRole("button", { name: "Close panel" }).click();
  await folderDialog.getByRole("button", { name: "Close panel" }).click();
  await expect(folderDialog).toBeHidden();

  // 4. Add two readable files to the study list from search.
  for (const [query, fileName] of [
    ["Paper1", "Paper1_Questions.md"],
    ["Acid_Base", "Acid_Base_Practical.md"],
  ] as const) {
    if (!(await page.getByRole("dialog", { name: "Search the archive" }).isVisible())) {
      await menuButton.click();
      await page.getByRole("button", { name: /^Search/ }).click();
    }
    const searchDialog = page.getByRole("dialog", { name: "Search the archive" });
    await searchDialog.getByLabel("Search files").fill(query);
    const result = searchDialog.getByRole("option").filter({ hasText: fileName });
    await expect(result).toBeVisible();
    await result.getByRole("button", { name: "View" }).click();
    await expect(page.getByRole("button", { name: "Add to study list" })).toBeVisible();
    await page.getByRole("button", { name: "Add to study list" }).click();
    await expect(page.getByRole("button", { name: "Remove" })).toBeVisible();
    await page.keyboard.press("Escape");
  }
  // Close the search panel itself (the first Escape closed the preview).
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Search the archive" })).toBeHidden();

  // 5. Daily goals updated from previews (3 files) and searches: open the menu to check.
  await menuButton.click();
  await expect(page.getByRole("button", { name: /Study desk · 2 to go/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Noticeboard · 2\/3 goals/ })).toBeVisible();

  // 6. Study Desk: flashcards and quiz.
  await page.getByRole("button", { name: /Study desk · 2 to go/ }).click();
  const studyDialog = page.getByRole("dialog", { name: "Study desk" });
  await expect(studyDialog).toBeVisible();

  await studyDialog.getByRole("button", { name: "Flashcards" }).click();
  await expect(studyDialog.getByText(/Card 1 of/)).toBeVisible();
  await studyDialog.getByRole("button", { name: "Show answer" }).click();
  await expect(studyDialog.getByText("Answer", { exact: true })).toBeVisible();

  await studyDialog.getByRole("button", { name: "Quiz" }).click();
  await expect(studyDialog.getByText(/Question 1 of/)).toBeVisible();
  const quizAnswers = studyDialog.getByRole("group", { name: "Quiz answers" });
  const questionCount = Number((await studyDialog.getByText(/Question 1 of (\d+)/).textContent())?.match(/\d+$/)?.[0] ?? "1");
  for (let i = 0; i < questionCount; i++) {
    await expect(studyDialog.getByText(`Question ${i + 1} of ${questionCount}`)).toBeVisible();
    await quizAnswers.getByRole("button").first().click();
    await expect(studyDialog.getByText(/Correct!|Not quite\./)).toBeVisible();
    await studyDialog
      .getByRole("button", { name: i + 1 >= questionCount ? "See result" : "Next question" })
      .click();
  }
  await expect(studyDialog.getByText("Quiz complete")).toBeVisible();
  await expect(studyDialog.getByText(/You scored \d+ \/ \d+\./)).toBeVisible();

  // 7. Finish one study item from the Desk tab.
  await studyDialog.getByRole("button", { name: "Desk", exact: true }).click();
  await studyDialog.getByRole("button", { name: "Start" }).first().click();
  await studyDialog.getByRole("button", { name: "Done", exact: true }).first().click();
  await expect(studyDialog.getByText(/1 to go · 1 done/)).toBeVisible();
  await studyDialog.getByRole("button", { name: "Close panel" }).click();
  await expect(studyDialog).toBeHidden();

  // 8. Noticeboard shows today's goals and their progress.
  await menuButton.click();
  await page.getByRole("button", { name: /Noticeboard · 2\/3 goals/ }).click();
  const board = page.getByRole("dialog", { name: "Campus noticeboard" });
  await expect(board).toBeVisible();
  await expect(board.getByRole("heading", { name: "Daily goals" })).toBeVisible();
  await expect(board.getByText("2 of 3 done today", { exact: false })).toBeVisible();
  await expect(board.getByText("Review 3 files")).toBeVisible();
  await expect(board.getByText("Finish 2 study items")).toBeVisible();
  await expect(board.getByText("Search the library")).toBeVisible();
  await expect(board.getByText("3/3 · Done")).toBeVisible();
  await expect(board.getByText("1/2")).toBeVisible();
});
