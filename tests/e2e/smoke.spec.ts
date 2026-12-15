import { test, expect } from "@playwright/test";

test.describe("Atlas E2E Browser Smoke Suite", () => {
  test("home renders Countries map with sticky topbar, zero horizontal overflow, and no uncaught errors", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.goto("/");
    await expect(page).toHaveTitle(/Atlas/);

    await expect(page.locator("#tab-view-map")).toBeVisible();
    await expect(page.locator("#tab-view-map .leaflet-container")).toBeVisible({
      timeout: 15_000,
    });

    const topbarPos = await page
      .locator(".topbar")
      .first()
      .evaluate((el) => getComputedStyle(el).position);
    expect(topbarPos).toBe("sticky");

    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(hasOverflow).toBe(false);
    expect(pageErrors).toEqual([]);
  });

  test("mode switch transitions between 196 Países and 47 Picos seamlessly", async ({ page }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.goto("/");
    await expect(page.locator("#tab-view-map .leaflet-container")).toBeVisible({
      timeout: 15_000,
    });

    await page.locator(".topbar .app-mode-btn", { hasText: "47 Picos" }).click();
    await expect(page).toHaveURL(/\/picos$/);
    await expect(page.locator(".peak-list-item", { hasText: "Teide" }).first()).toBeVisible({
      timeout: 10_000,
    });

    await page.locator(".topbar .app-mode-btn", { hasText: "196 Países" }).click();
    await expect(page).toHaveURL(/\/$/);
    expect(pageErrors).toEqual([]);
  });

  test("tab navigation works cleanly across Mapa, Social, and Ranking without horizontal overflow", async ({
    page,
  }, testInfo) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.goto("/");
    await expect(page.locator("#tab-view-map .leaflet-container")).toBeVisible({
      timeout: 15_000,
    });

    const isMobile = testInfo.project.name === "mobile-portrait";

    if (isMobile) {
      await page.locator('.mobile-bottom-nav-item[aria-label="Social"]').click();
    } else {
      await page.locator("#tab-view-map .topbar .topbar-nav-link--social").click();
    }
    await expect(page).toHaveURL(/\/social/);
    await expect(page.locator("#tab-view-social")).toBeVisible();

    const socialOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(socialOverflow).toBe(false);

    if (isMobile) {
      await page.locator('.mobile-bottom-nav-item[aria-label="Ranking"]').click();
    } else {
      await page.locator("#tab-view-social .topbar .topbar-nav-link--ranking").click();
    }
    await expect(page).toHaveURL(/\/ranking/);
    await expect(page.locator("#tab-view-ranking")).toBeVisible();

    const rankingOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(rankingOverflow).toBe(false);

    if (isMobile) {
      await page.locator('.mobile-bottom-nav-item[aria-label="Mapa"]').click();
    } else {
      await page.locator("#tab-view-ranking .topbar .topbar-nav-link--mapa").click();
    }
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator("#tab-view-map")).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test("secondary routes isolate heavy map mounting and expose route-specific SEO titles", async ({
    page,
  }) => {
    await page.goto("/developers");
    await expect(page).toHaveTitle(/API & MCP para Agentes/i);
    await expect(page.locator("h1").first()).toBeVisible();
    await expect(page.locator("#tab-view-map .leaflet-container")).toHaveCount(0);

    await page.goto("/privacidad");
    await expect(page).toHaveTitle(/Política de Privacidad/i);
    await expect(page.locator("h1").first()).toBeVisible();
    await expect(page.getByText(/Web Push/i)).toBeVisible();
    await expect(page.getByText(/API REST v1/i)).toBeVisible();
    await expect(page.locator("#tab-view-map .leaflet-container")).toHaveCount(0);

    await page.goto("/terminos");
    await expect(page).toHaveTitle(/Términos y Condiciones/i);
    await expect(page.locator("h1").first()).toBeVisible();
    await expect(page.locator("#tab-view-map .leaflet-container")).toHaveCount(0);
  });

  test("auth dialog obeys Invariant 3.2 and closes cleanly with Escape", async ({ page }) => {
    await page.goto("/");

    await page.getByRole("button", { name: "Entrar" }).click();
    const dialog = page.getByRole("dialog", { name: "Acceso a Atlas" });
    await expect(dialog).toBeVisible();

    // Login mode shows "He olvidado la contraseña"; Register mode must hide it (Invariant 3.2)
    await expect(dialog.getByRole("button", { name: "He olvidado la contraseña" })).toBeVisible();

    await dialog.getByRole("button", { name: "Quiero crear una cuenta" }).click();
    await expect(dialog.getByText("He olvidado la contraseña")).toHaveCount(0);

    // Focus trap retains keyboard Tab navigation inside the modal dialog
    for (let step = 0; step < 8; step++) {
      await page.keyboard.press("Tab");
      const activeInsideDialog = await dialog.evaluate((el) =>
        el.contains(document.activeElement)
      );
      expect(activeInsideDialog).toBe(true);
    }

    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  });

  test("security & discovery HTTP endpoints enforce path traversal 400 and serve SEO docs", async ({
    request,
  }) => {
    const traversal = await request.get("/api/photos/view/..%2Fsecret.png");
    expect(traversal.status()).toBe(400);

    const robots = await request.get("/robots.txt");
    expect(robots.status()).toBe(200);
    expect(await robots.text()).toContain("Sitemap:");

    const sitemap = await request.get("/sitemap.xml");
    expect(sitemap.status()).toBe(200);
    expect(await sitemap.text()).toContain("<urlset");

    const llms = await request.get("/llms.txt");
    expect(llms.status()).toBe(200);

    const openapi = await request.get("/openapi.json");
    expect(openapi.status()).toBe(200);
  });
});
