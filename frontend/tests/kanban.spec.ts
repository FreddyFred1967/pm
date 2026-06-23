import { expect, test } from "@playwright/test";

const login = async (page: import("@playwright/test").Page) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Kanban Studio Login" })).toBeVisible();
  await page.getByRole("button", { name: /^sign in$/i }).click();
  await expect(page.getByRole("button", { name: /log out/i })).toBeVisible();
  // The board switcher only renders once the board has loaded.
  await expect(page.getByLabel("Select board")).toBeVisible();
};

test("loads the kanban board", async ({ page }) => {
  await login(page);
  await expect(page.locator('[data-testid^="column-"]')).toHaveCount(5);
  await expect(page.getByText("Align roadmap themes")).toBeVisible();
});

test("card changes persist across page reload", async ({ page }) => {
  await login(page);
  const cardTitle = `Playwright persisted ${Date.now()}`;
  const firstColumn = page.locator('[data-testid^="column-"]').first();
  await firstColumn.getByRole("button", { name: /add a card/i }).click();
  await firstColumn.getByPlaceholder("Card title").fill(cardTitle);
  await firstColumn.getByPlaceholder("Details").fill("Added via e2e.");
  await firstColumn.getByRole("button", { name: /add card/i }).click();
  await expect(firstColumn.getByText(cardTitle)).toBeVisible();

  await page.reload();
  await expect(page.getByLabel("Select board")).toBeVisible();
  const firstColumnAfterReload = page.locator('[data-testid^="column-"]').first();
  await expect(firstColumnAfterReload.getByText(cardTitle)).toBeVisible();
});

test("moves a card between columns", async ({ page }) => {
  await login(page);

  const backlog = page
    .locator('[data-testid^="column-"]')
    .filter({ has: page.locator('input[aria-label="Column title"][value="Backlog"]') })
    .first();
  const inProgress = page
    .locator('[data-testid^="column-"]')
    .filter({
      has: page.locator('input[aria-label="Column title"][value="In Progress"]'),
    })
    .first();

  await expect(backlog.getByTestId("card-card-1")).toBeVisible();

  // Drop the card directly onto an existing card in the target column so the
  // drop target is unambiguous (avoids pixel-fragile column-center drops).
  const card = page.getByTestId("card-card-1");
  const target = inProgress.getByText("Refine status language");
  const cardBox = await card.boundingBox();
  const targetBox = await target.boundingBox();
  if (!cardBox || !targetBox) {
    throw new Error("Unable to resolve drag coordinates.");
  }

  await page.mouse.move(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2);
  await page.mouse.down();
  // An intermediate move starts the drag, then settle over the target card.
  await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y, { steps: 8 });
  await page.mouse.move(
    targetBox.x + targetBox.width / 2,
    targetBox.y + targetBox.height / 2,
    { steps: 8 }
  );
  await page.mouse.up();

  await expect(inProgress.getByTestId("card-card-1")).toBeVisible();
  await expect(backlog.getByTestId("card-card-1")).toHaveCount(0);
});

test("unauthenticated users see login first", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Kanban Studio Login" })).toBeVisible();
  await expect(page.getByRole("button", { name: /log out/i })).not.toBeVisible();
});

test("logout returns user to login", async ({ page }) => {
  await login(page);
  await page.getByRole("button", { name: /log out/i }).click();
  await expect(page.getByRole("heading", { name: "Kanban Studio Login" })).toBeVisible();
});

test("ai sidebar shows chat flow", async ({ page }) => {
  await page.route("**/api/ai/board-ops", async (route) => {
    const board = {
      columns: [
        { id: "col-1", title: "Backlog", cardIds: ["card-1"] },
        { id: "col-2", title: "Discovery", cardIds: [] },
        { id: "col-3", title: "In Progress", cardIds: [] },
        { id: "col-4", title: "Review", cardIds: [] },
        { id: "col-5", title: "Done", cardIds: [] },
      ],
      cards: {
        "card-1": {
          id: "card-1",
          title: "Seed Task",
          details: "Seed details",
          priority: "medium",
          dueDate: "",
          assignee: "",
          labels: [],
        },
      },
    };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        assistant_message: "I updated your board.",
        operations: [],
        board,
        model: "openai/gpt-oss-120b",
      }),
    });
  });

  await login(page);
  await expect(page.getByTestId("ai-sidebar")).toBeVisible();
  await page.getByLabel("AI message").fill("Summarize board status");
  await page.getByRole("button", { name: /send to ai/i }).click();

  await expect(page.getByText("Summarize board status")).toBeVisible();
  await expect(page.getByText("I updated your board.")).toBeVisible();
});

test("ai operation updates board without reload", async ({ page }) => {
  await page.route("**/api/ai/board-ops", async (route) => {
    const board = {
      columns: [
        { id: "col-1", title: "Backlog", cardIds: ["card-1", "card-9999"] },
        { id: "col-2", title: "Discovery", cardIds: [] },
        { id: "col-3", title: "In Progress", cardIds: [] },
        { id: "col-4", title: "Review", cardIds: [] },
        { id: "col-5", title: "Done", cardIds: [] },
      ],
      cards: {
        "card-1": {
          id: "card-1",
          title: "Seed Task",
          details: "Seed details",
          priority: "medium",
          dueDate: "",
          assignee: "",
          labels: [],
        },
        "card-9999": {
          id: "card-9999",
          title: "AI Generated E2E Task",
          details: "Created in mocked AI response",
          priority: "medium",
          dueDate: "",
          assignee: "",
          labels: [],
        },
      },
    };

    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        assistant_message: "Added AI Generated E2E Task.",
        operations: [
          {
            type: "create_card",
            column_id: "col-1",
            title: "AI Generated E2E Task",
            details: "Created in mocked AI response",
          },
        ],
        board,
        model: "openai/gpt-oss-120b",
      }),
    });
  });

  await login(page);
  await page.getByLabel("AI message").fill("Add AI Generated E2E Task");
  await page.getByRole("button", { name: /send to ai/i }).click();

  await expect(page.getByTestId("card-card-9999")).toBeVisible();
});
