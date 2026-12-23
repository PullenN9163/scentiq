import { expect, test, type Page } from "@playwright/test";

/** The whole chat, against saved chats and answers kept in the fixture. */
const page = "/?view=agent-atelier&demo=1&theme=light";
const composer = (screen: Page) => screen.getByLabel("Ask Scentinel", { exact: true });
const answers = (screen: Page) => screen.getByRole("article", { name: "Scentinel's answer" });

test("asks, follows up, edits and tries again in one chat", async ({ page: screen }) => {
  await screen.setViewportSize({ width: 1440, height: 900 });
  await screen.goto(`${page}&fast=1`);
  await screen.getByRole("button", { name: "Plan my week" }).last().click();
  await expect(screen.getByRole("list", { name: "Your week" }).getByRole("listitem")).toHaveCount(7);
  const chats = screen.getByRole("complementary", { name: "Chats" });
  await expect(chats.locator("[aria-current='true']")).toHaveText("Plan my week for me");
  await screen.getByRole("button", { name: "Which day is the hardest to dress for?" }).click();
  await expect(answers(screen)).toHaveCount(2);
  await expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
  await screen.getByRole("button", { name: "Try again" }).click();
  await expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(answers(screen)).toHaveCount(2);

  await screen.getByRole("button", { name: "Edit" }).first().click();
  await screen.getByLabel("Edit your question").fill("Suggest a blend");
  await screen.keyboard.press("Enter");
  await expect(screen.getByRole("link", { name: "Open in Blend" }).first()).toBeVisible();
  await expect(answers(screen)).toHaveCount(1);
});

test("stops an answer and keeps the words that had arrived", async ({ page: screen }) => {
  await screen.goto(page);
  await composer(screen).fill("What should I wear today?");
  await screen.keyboard.press("Enter");
  await expect(answers(screen).locator("strong").first()).toBeVisible();
  await screen.getByRole("button", { name: "Stop" }).click();
  await expect(screen.getByText("This answer was stopped.")).toBeVisible();
  await expect(composer(screen)).toBeEnabled();
});

test("renames and deletes saved chats from the keyboard", async ({ page: screen }) => {
  await screen.setViewportSize({ width: 1440, height: 900 });
  await screen.goto(`${page}&fast=1`);
  const chats = screen.getByRole("complementary", { name: "Chats" });
  const options = chats.getByRole("button", { name: "Options for What am I not wearing?" });
  await options.focus();
  await screen.keyboard.press("Enter");
  await screen.getByRole("menuitem", { name: "Rename" }).press("Enter");
  await expect(chats.getByLabel("Chat name")).toBeFocused();
  await screen.keyboard.type("Forgotten bottles");
  await screen.keyboard.press("Enter");
  await expect(chats.getByRole("button", { name: "Forgotten bottles", exact: true })).toBeVisible();

  await chats.getByRole("button", { name: "Options for Forgotten bottles" }).focus();
  await screen.keyboard.press("Enter");
  await screen.getByRole("menuitem", { name: "Delete" }).press("Enter");
  await expect(chats.getByRole("button", { name: "Keep" })).toBeFocused();
  await chats.getByRole("button", { name: "Delete", exact: true }).press("Enter");
  await expect(chats.getByText("Forgotten bottles")).toHaveCount(0);

  await chats.getByRole("button", { name: "Delete all chats" }).press("Enter");
  await chats.getByRole("button", { name: "Delete all", exact: true }).press("Enter");
  await expect(chats.getByText("Your chats will appear here.")).toBeVisible();
});

test("shows a failure, and an answer given without the AI", async ({ page: screen }) => {
  await screen.goto(`${page}&error=1`);
  await composer(screen).fill("Hello");
  await screen.keyboard.press("Enter");
  await expect(answers(screen).getByRole("alert")).toHaveText("Scentinel could not answer. Please try again.");
  await screen.goto(`${page}&fast=1&down=1`);
  await composer(screen).fill("What should I wear today?");
  await screen.keyboard.press("Enter");
  await expect(screen.getByText("Scentinel's AI is unavailable right now", { exact: false })).toBeVisible();
  await expect(screen.getByRole("button", { name: "Wear it" })).toBeVisible();
});

/** Phones, and iPads held both ways. */
for (const [width, height] of [[320, 568], [390, 844], [744, 1133], [820, 1180], [1133, 744], [1366, 1024]] as const) {
  test(`fits ${width} by ${height}, with the composer in reach`, async ({ page: screen }) => {
    await screen.setViewportSize({ width, height });
    await screen.goto(`${page}&fast=1&chat=1`);
    await expect(screen.getByRole("link", { name: "Open in Blend" }).first()).toBeAttached();
    await expect(composer(screen)).toBeInViewport({ ratio: 1 });
    // Opening a chat starts at its end.
    await expect(screen.getByRole("button", { name: "Make it last longer" })).toBeInViewport({ ratio: 1 });
    expect(await screen.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    // The dock must not cover the composer.
    const box = (await composer(screen).boundingBox())!;
    expect(await screen.evaluate(([x, y]) => document.elementFromPoint(x, y)?.id, [box.x + 20, box.y + box.height / 2])).toBe("ask-question");
    if (width < 1100) {
      await screen.getByRole("button", { name: "Chats", exact: true }).click();
      const list = screen.getByRole("dialog", { name: "Chats" });
      await list.getByRole("button", { name: "Plan my week", exact: true }).click();
      await expect(list).toHaveCount(0);
      await expect(screen.getByRole("list", { name: "Your week" })).toBeVisible();
    }
    const small = await screen.evaluate(() => [...document.querySelectorAll<HTMLElement>("main button, main summary")]
      .filter((control) => control.checkVisibility() && (control.offsetHeight < 44 || control.offsetWidth < 44)).map((control) => control.textContent || control.ariaLabel));
    expect(small).toEqual([]);
  });
}

test("follows a growing answer until the member scrolls up", async ({ page: screen }) => {
  await screen.setViewportSize({ width: 390, height: 844 });
  await screen.goto(`${page}&chat=1`);
  await composer(screen).fill("What should I wear today?");
  await screen.keyboard.press("Enter");
  await expect(screen.getByRole("button", { name: "What could I layer with", exact: false })).toBeInViewport({ timeout: 15000 });
  await expect(screen.getByRole("button", { name: "Go to the latest message" })).toHaveCount(0);
  await screen.mouse.move(195, 400);
  await screen.mouse.wheel(0, -600);
  await screen.getByRole("button", { name: "Go to the latest message" }).click();
  await expect(screen.getByRole("button", { name: "What could I layer with", exact: false })).toBeInViewport();
});

test("holds still when motion is reduced", async ({ page: screen }) => {
  await screen.emulateMedia({ reducedMotion: "reduce" });
  await screen.goto(page);
  await expect(screen.getByRole("heading", { name: "What should we decide?" })).toBeVisible();
  await composer(screen).fill("Plan my week");
  await screen.keyboard.press("Enter");
  await expect(answers(screen)).toBeVisible();
  await expect(screen.locator("canvas[data-live='true']")).toHaveCount(0);
  const moving = () => screen.evaluate(() => document.getAnimations().filter((animation) => animation.playState === "running" && animation.effect?.getComputedTiming().iterations === Infinity).length);
  expect(await moving()).toBe(0);
});
