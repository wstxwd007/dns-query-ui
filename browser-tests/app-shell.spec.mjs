import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  // The browser suite validates the UI shell in isolation from a live Technitium instance.
  await page.route("**/api/**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({})
    });
  });
});

for (const viewport of [
  { name: "desktop", width: 1440, height: 1000 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "mobile", width: 390, height: 844 }
]) {
  test(`app shell renders without horizontal overflow at ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const pageErrors = [];
    page.on("pageerror", error => pageErrors.push(error.message));

    await page.goto("/");
    await expect(page.locator("#app .app-layout")).toBeVisible();
    await expect(page.getByText("DNS 查询台", { exact: true }).first()).toBeVisible();

    const dimensions = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      document: document.documentElement.scrollWidth,
      body: document.body.scrollWidth
    }));
    expect(dimensions.document, JSON.stringify(dimensions)).toBeLessThanOrEqual(dimensions.viewport + 2);
    expect(dimensions.body, JSON.stringify(dimensions)).toBeLessThanOrEqual(dimensions.viewport + 2);
    expect(pageErrors).toEqual([]);
  });
}

test("desktop navigation switches views and theme control responds", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/");

  await page.getByRole("button", { name: "设备行为" }).first().click();
  await expect(page.locator(".workspace-context strong")).toHaveText("设备行为");

  await page.getByRole("button", { name: "日志查询" }).first().click();
  await expect(page.locator(".workspace-context strong")).toHaveText("日志查询");

  const themeButton = page.getByRole("button", { name: /切换主题/ });
  const before = await page.locator("html").getAttribute("data-theme");
  await themeButton.click();
  await expect.poll(() => page.locator("html").getAttribute("data-theme")).not.toBe(before);
});

test("mobile quick navigation is visible and opens settings", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const mobileNav = page.getByRole("navigation", { name: "手机快捷导航" });
  await expect(mobileNav).toBeVisible();
  await mobileNav.getByRole("button", { name: "设置" }).click();
  await expect(page.locator(".workspace-context strong")).toHaveText("设置");
});
