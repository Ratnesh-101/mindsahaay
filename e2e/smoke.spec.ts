import { test, expect, MAIN_ROUTES, SOS_NAME, gotoRoute, setupMockSupabase } from "./helpers";

test.describe("smoke", () => {
  test("app shell loads without page errors", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    await setupMockSupabase(page, { authenticated: false });
    const response = await page.goto("/login");
    expect(response?.ok()).toBe(true);
    await expect(page.locator("#root")).not.toBeEmpty();
    await expect(page).toHaveTitle(/.+/);
    await expect(page.locator("html")).toHaveAttribute("lang", /.+/);
    await expect(page.getByRole("button", { name: /^Demo$/ })).toBeVisible();
    expect(errors).toEqual([]);
  });

  for (const route of MAIN_ROUTES) {
    test(`${route} renders a main landmark and the SOS button`, async ({ page }) => {
      const errors: string[] = [];
      page.on("pageerror", (err) => errors.push(err.message));
      await gotoRoute(page, route);
      expect(page.url()).not.toMatch(/\/login/);
      await expect(page.getByRole("main").first()).toBeVisible();
      await expect(page.getByRole("button", { name: SOS_NAME })).toBeVisible();
      expect(errors).toEqual([]);
    });
  }

  test("/crisis and 24/7 helplines remain reachable while signed out", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    await gotoRoute(page, "/crisis", { authenticated: false });
    await expect(page.getByRole("main").first()).toBeVisible();
    await expect(page.locator('a[href="tel:14416"]').first()).toBeVisible();
    await expect(page.locator('a[href="tel:18005990019"]').first()).toBeVisible();
    await expect(page.locator('a[href="tel:112"]').first()).toBeVisible();
    await expect(page.getByTestId("plan-signed-out")).toBeVisible();
    expect(errors).toEqual([]);
  });
});
