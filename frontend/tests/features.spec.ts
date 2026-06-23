import { expect, test, type Page } from "@playwright/test";

// Each test registers a fresh user so it gets its own isolated board and does
// not depend on or mutate the shared default account.
const register = async (page: Page): Promise<string> => {
  const username = `e2e${Date.now()}${Math.floor(Math.random() * 1000)}`;
  await page.goto("/");
  await page.getByRole("button", { name: /create one/i }).click();
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: /create account/i }).click();
  await expect(page.getByLabel("Select board")).toBeVisible();
  return username;
};

// Seed cards/columns are identical on every new board, so target them by text
// (card ids are globally unique and not predictable per user).
const seedCard = (page: Page, title: string) =>
  page
    .locator('[data-testid^="card-"]')
    .filter({ hasText: title })
    .first();

test("registers a new account and lands on a seeded board", async ({ page }) => {
  await register(page);
  await expect(page.getByRole("heading", { name: "Primary Board" })).toBeVisible();
  await expect(page.locator('[data-testid^="column-"]')).toHaveCount(5);
  await expect(page.getByText("Align roadmap themes")).toBeVisible();
});

test("creates and switches between boards", async ({ page }) => {
  await register(page);

  await page.getByLabel("New board name").fill("Marketing");
  await page.getByRole("button", { name: /create board/i }).click();
  await expect(page.getByRole("heading", { name: "Marketing" })).toBeVisible();

  await page.getByLabel("Select board").selectOption({ label: "Primary Board" });
  await expect(page.getByRole("heading", { name: "Primary Board" })).toBeVisible();
});

test("edits a card's metadata through the editor", async ({ page }) => {
  await register(page);

  const card = seedCard(page, "Align roadmap themes");
  await card.getByRole("button", { name: /edit align roadmap themes/i }).click();

  const dialog = page.getByRole("dialog", { name: /edit card/i });
  await dialog.getByLabel("Priority").selectOption("high");
  await dialog.getByLabel("Assignee").fill("Dana");
  await dialog.getByLabel("Labels").fill("urgent, q3");
  await dialog.getByRole("button", { name: /save changes/i }).click();

  await expect(dialog).toBeHidden();
  await expect(card.getByText("Dana")).toBeVisible();
  await expect(card.getByText("urgent")).toBeVisible();
  await expect(card.getByText("high")).toBeVisible();
});

test("adds a new column", async ({ page }) => {
  await register(page);

  await page.getByRole("button", { name: /add column/i }).click();
  await page.getByLabel("New column title").fill("Blocked");
  await page.getByRole("button", { name: /^add$/i }).click();

  await expect(
    page.locator('input[aria-label="Column title"][value="Blocked"]')
  ).toBeVisible();
  await expect(page.locator('[data-testid^="column-"]')).toHaveCount(6);
});

test("search filters cards across columns", async ({ page }) => {
  await register(page);
  await expect(page.getByText("Align roadmap themes")).toBeVisible();

  await page.getByLabel("Search cards").fill("customer signals");
  await expect(page.getByText("Gather customer signals")).toBeVisible();
  await expect(page.getByText("Align roadmap themes")).toHaveCount(0);

  await page.getByLabel("Search cards").fill("");
  await expect(page.getByText("Align roadmap themes")).toBeVisible();
});

test.describe("mobile viewport", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("opens the AI assistant in a bottom-sheet drawer", async ({ page }) => {
    await register(page);

    await page.getByRole("button", { name: /open ai assistant/i }).click();
    const drawer = page.getByRole("dialog", { name: /ai assistant/i });
    await expect(drawer).toBeVisible();

    await drawer.getByRole("button", { name: /close ai assistant/i }).click();
    await expect(
      page.getByRole("dialog", { name: /ai assistant/i })
    ).toBeHidden();
  });
});
