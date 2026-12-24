import { expect, test } from "@playwright/test";

/**
 * The signed-in Atelier app against a real deployment and the deployment test account.
 * It asks Scentinel two short questions, so each run uses a little of the shared AI allowance.
 */
test.skip(!process.env.E2E_CLERK_EMAIL, "Set E2E_CLERK_EMAIL to run the signed-in journey");

test.beforeEach(async ({ page }) => {
  await page.goto("/dashboard");
  test.skip((await page.locator("html").getAttribute("data-atelier")) !== "true", "This deployment uses the previous interface.");
});

for (const width of [390, 820, 1440]) {
  test(`every page opens and fits at ${width}px`, async ({ page }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width, height: 900 });
    for (const route of ["/dashboard", "/week", "/layering", "/collection", "/discover", "/insights", "/settings", "/agent"]) {
      await page.goto(route);
      await expect(page.locator("main")).toBeVisible();
      await expect(page.getByText("Service unavailable")).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), route).toBeLessThanOrEqual(1);
    }
    expect(errors).toEqual([]);
  });
}

test("Scentinel answers, remembers, and forgets when asked", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/agent");
  const field = page.getByLabel("Ask Scentinel", { exact: true });
  const answers = page.getByRole("article", { name: "Scentinel's answer" });
  const ask = async (question: string, count: number) => {
    await field.fill(question);
    const started = Date.now();
    await page.keyboard.press("Enter");
    await expect(answers).toHaveCount(count);
    await expect(answers.last().getByRole("button", { name: "Try again" })).toBeVisible({ timeout: 75_000 });
    await expect(answers.last().getByRole("alert")).toHaveCount(0);
    // The test account's own answer, so a release can be judged on what was actually said.
    const answer = await answers.last().innerText();
    console.log(`[${((Date.now() - started) / 1000).toFixed(1)}s] ${question}\n${answer}\n`);
    // The built-in answer is a working page but not a working model, so flag it on the run.
    if (answer.includes("AI is unavailable")) console.log("::warning title=Scentinel::The AI did not answer. Check model_error in the API's agent_request log.");
  };
  await expect(page.getByRole("group", { name: "Suggested questions" }).getByRole("button").first()).toBeVisible();
  await ask("What should I wear today?", 1);
  await expect(answers.last().getByText("What I checked")).toBeVisible();
  await ask("Why that one? One sentence.", 2);

  // A reload comes back to the same saved chat.
  await expect(page).toHaveURL(/chat=/);
  await page.reload();
  await expect(answers).toHaveCount(2);

  const chats = page.getByRole("complementary", { name: "Chats" });
  const open = chats.locator("[aria-current='true']");
  const title = await open.innerText();
  await open.locator("xpath=..").getByRole("button", { name: `Options for ${title}` }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await chats.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("heading", { name: "What should we decide?" })).toBeVisible();
  await expect(page).not.toHaveURL(/chat=/);
});

test("a Blend Studio preset re-makes the blend, explains it, and undoes", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/layering");
  const shelf = page.getByRole("list", { name: "Your shelf" }).getByRole("button");
  if (!(await shelf.first().waitFor({ timeout: 15_000 }).then(() => true, () => false))) {
    // Seen once: the API refused a token that ran out while the page was loading. Say so rather than hide it.
    console.log(`::warning title=Blend Studio::The shelf did not load the first time. The page said: ${(await page.locator("main").innerText()).slice(0, 200)}`);
    await page.reload();
  }
  await expect(shelf.first()).toBeVisible({ timeout: 30_000 });
  const owned = await shelf.count();
  test.skip(owned < 3, `The test account has ${owned} bottles on its shelf; a preset needs three to swap one.`);
  const recipe = page.getByRole("list", { name: "Recipe, in application order" });
  const why = page.getByRole("button", { name: "Why it works" });
  for (const index of [0, 1]) await shelf.nth(index).click();
  await expect(why).toBeVisible({ timeout: 30_000 });
  const before = await recipe.innerText();
  const started = Date.now();
  await page.getByRole("group", { name: "Make it" }).getByRole("button", { name: "Fresher", exact: true }).click();
  // What the preset did, in words. It stays, unlike the pause before it, which a slow browser can miss.
  await expect(page.getByText(/^(Swapped |Every bottle is locked|Nothing else on your shelf suits)/).first()).toBeAttached({ timeout: 30_000 });
  await expect(why).toBeVisible();
  console.log(`[${((Date.now() - started) / 1000).toFixed(1)}s] Fresher\nBefore: ${before}\nAfter: ${await recipe.innerText()}`);
  await why.click();
  const dialog = page.getByRole("dialog", { name: "Why it works" });
  await expect(dialog.getByRole("heading", { name: "What Fresher changed" })).toBeVisible();
  console.log(await dialog.innerText());
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => recipe.innerText()).toBe(before);
});

test("Collection, a fragrance and Discover show real bottles, facts and shelves", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/collection");
  const card = page.getByTestId("fragrance-card").first();
  await expect(card).toBeVisible();
  await page.getByRole("button", { name: "List view" }).click();
  await expect(page.getByTestId("shelf-row").first()).toBeVisible();
  await page.getByRole("button", { name: "Shelf view" }).click();

  // The sheet over the shelf, then the page of its own.
  const link = card.getByRole("link").filter({ has: page.locator(".at-card-title") });
  const name = await link.innerText();
  await link.click();
  await expect(page.getByRole("dialog").getByRole("heading", { level: 2, name })).toBeVisible({ timeout: 30_000 });
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("bottle-stage")).toBeVisible();

  await page.goto("/discover");
  await expect(page.getByTestId("discover-hero")).toBeVisible({ timeout: 45_000 });
  const started = Date.now();
  const shelf = page.getByRole("button", { name: "Scroll on" }).first();
  await expect(shelf).toBeVisible({ timeout: 45_000 });
  console.log(`[${((Date.now() - started) / 1000).toFixed(1)}s] Discover's first shelf after its lead pick`);

  // A bottle on the member's shelf may have no recorded notes, so its page leaves them out. A mood
  // is chosen by its accords, so what stands on that shelf always has a character to show.
  const mood = page.getByRole("region", { name: "Cozy nights in" }).getByTestId("fragrance-card").first();
  await mood.scrollIntoViewIfNeeded();
  // Most cut-outs come from the catalog site, which may be down or switched off, so only a plate
  // without any bottle is a failure. A cut-out that fails to load gives way to the next best.
  const drawn = (pictures: string) => page.locator(pictures).evaluateAll((all) => all.filter((image) => (image as HTMLImageElement).naturalWidth > 0).length);
  await expect.poll(() => drawn("[data-shows] img"), { timeout: 30_000 }).toBeGreaterThan(2);
  console.log(`${await drawn("[data-shows='cutout'] img")} of ${await drawn("[data-shows] img")} bottles on Discover are cut-outs`);
  await mood.getByRole("link").filter({ has: page.locator(".at-card-title") }).click();
  await expect(page.getByRole("dialog").getByRole("heading", { name: "Character" })).toBeVisible({ timeout: 30_000 });
});
