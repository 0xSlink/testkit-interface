import { expect, test } from "@playwright/test";

test.describe("landing page visual regression", () => {
  test("hero section matches the baseline", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("#top")).toHaveScreenshot("hero.png");
  });

  test("modules section matches the baseline", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("#modules")).toHaveScreenshot("modules.png");
  });

  test("command workbench matches the baseline for each tab", async ({
    page,
  }) => {
    await page.goto("/");
    const commands = page.locator("#commands");

    await expect(commands).toHaveScreenshot("commands-coverage.png");

    await page.getByRole("button", { name: "limits" }).click();
    await expect(commands).toHaveScreenshot("commands-limits.png");

    await page.getByRole("button", { name: "audit" }).click();
    await expect(commands).toHaveScreenshot("commands-audit.png");
  });

  test("full page matches the baseline", async ({ page }) => {
    await page.goto("/");
    // The very tall page can differ slightly while fonts and sections settle.
    // Component snapshots above remain pixel-exact; limit full-page tolerance
    // to half a percent, while giving Chromium time to capture stable frames.
    await expect(page).toHaveScreenshot("full-page.png", {
      fullPage: true,
      timeout: 20_000,
      maxDiffPixelRatio: 0.005,
    });
  });
});

test.describe("responsive layout enhancements", () => {
  test("large-text hero layout renders correctly at 1200px+ (#184)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto("/");
    const hero = page.locator("#top");
    await expect(hero).toHaveScreenshot("hero-large-text.png");
  });

  test("large-text hero links keep 44px tap targets at 1200px+ (#258)", async ({ page }) => {
    for (const width of [1200, 1400]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");

      const links = page.locator("#top a[href]");
      expect(await links.count()).toBeGreaterThanOrEqual(3);
      for (let i = 0; i < await links.count(); i += 1) {
        const box = await links.nth(i).boundingBox();
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
        expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
      }
    }
  });

  test("navigation links do not wrap awkwardly on small screens (#180)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 480, height: 800 });
    await page.goto("/");
    const nav = page.locator("nav");
    await expect(nav).toHaveScreenshot("nav-small-screen.png");
  });

  test("two-column module layout displays correctly on tablet (#182)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto("/");
    const modules = page.locator("#modules");
    await expect(modules).toHaveScreenshot("modules-tablet.png");
  });

  test("landscape phone command form layout is optimized (#183)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 800, height: 480 });
    await page.goto("/");
    const commands = page.locator("#commands");
    await expect(commands).toHaveScreenshot("commands-landscape-phone.png");
  });
});

test.describe("large-text hero overflow (#325)", () => {
  for (const width of [1200, 1280, 1400, 1920]) {
    test(`hero remains within its bounds at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      const report = await page.locator("#top").evaluate((hero) => {
        const heading = hero.querySelector("h1");
        const terminal = hero.querySelector(".terminal");
        if (!heading || !terminal) throw new Error("Hero elements missing");
        const container = hero.getBoundingClientRect();
        const panel = terminal.getBoundingClientRect();
        return {
          textWidth: heading.scrollWidth,
          availableWidth: heading.clientWidth,
          left: panel.left, right: panel.right,
          boundaryLeft: container.left, boundaryRight: container.right,
          pageWidth: document.documentElement.scrollWidth,
          viewportWidth: document.documentElement.clientWidth,
        };
      });
      expect(report.textWidth).toBeLessThanOrEqual(report.availableWidth + 2);
      expect(report.left).toBeGreaterThanOrEqual(report.boundaryLeft - 1);
      expect(report.right).toBeLessThanOrEqual(report.boundaryRight + 1);
      expect(report.pageWidth).toBeLessThanOrEqual(report.viewportWidth);
    });
  }
});

test.describe("landscape phone command form overflow (#333)", () => {
  for (const viewport of [
    { width: 541, height: 600 },
    { width: 800, height: 480 },
    { width: 900, height: 600 },
  ]) {
    test(`keeps every command control on screen at ${viewport.width}px x ${viewport.height}px`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto("/");
      await page.getByRole("button", { name: "audit" }).click();
      await page.getByRole("button", { name: "Advanced arguments" }).click();
      await page.evaluate(() => window.scrollTo({ left: 0, top: 0, behavior: "instant" }));

      const result = await page.evaluate((width) => {
        const offenders: string[] = [];
        document
          .querySelectorAll<HTMLElement>("main a[href], main button, main input, main select, main textarea")
          .forEach((element) => {
            const rect = element.getBoundingClientRect();
            if (rect.width === 0 && rect.height === 0) return;
            if (rect.right > width + 0.5 || rect.left < -0.5) {
              offenders.push(
                `${element.tagName.toLowerCase()} "${(element.getAttribute("aria-label") || element.textContent || "").trim().slice(0, 40)}"`,
              );
            }
          });
        return {
          horizontalOverflow:
            document.documentElement.scrollWidth > document.documentElement.clientWidth,
          offenders,
          x: window.scrollX,
        };
      }, viewport.width);

      expect(result).toEqual({ horizontalOverflow: false, offenders: [], x: 0 });
    });
  }
});

test.describe("flag explanations viewport containment (#575)", () => {
  test("keeps the rightmost flag explanation inside the 375px viewport", async ({ page }) => {
    const viewport = { width: 375, height: 800 };
    await page.setViewportSize(viewport);
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);

    const toggles = page.locator("#commands .flag-explanation-toggle");
    const count = await toggles.count();
    expect(count, `expected flag explanation toggles at ${viewport.width}x${viewport.height}`).toBeGreaterThan(0);

    let rightmostIndex = 0;
    let maxRight = -Infinity;
    for (let i = 0; i < count; i += 1) {
      const box = await toggles.nth(i).boundingBox();
      if (box && box.x + box.width > maxRight) {
        maxRight = box.x + box.width;
        rightmostIndex = i;
      }
    }

    const rightmostToggle = toggles.nth(rightmostIndex);
    await rightmostToggle.click();
    await expect(rightmostToggle).toHaveAttribute("aria-expanded", "true");

    const popoverId = await rightmostToggle.getAttribute("aria-controls");
    expect(popoverId).toBeTruthy();
    const popover = page.locator(`#${popoverId}`);
    await expect(popover).toBeVisible();

    const geometry = await popover.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return {
        left: rect.left,
        right: rect.right,
        viewportWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
      };
    });

    expect(
      geometry.left,
      `flag explanation overflowed left edge at ${viewport.width}x${viewport.height}`,
    ).toBeGreaterThanOrEqual(0);
    expect(
      geometry.right,
      `flag explanation overflowed right edge at ${viewport.width}x${viewport.height}`,
    ).toBeLessThanOrEqual(viewport.width + 0.5);
    expect(
      geometry.scrollWidth,
      `document widened horizontally at ${viewport.width}x${viewport.height}`,
    ).toBeLessThanOrEqual(geometry.viewportWidth);
  });
});

test.describe("anchored module headings under sticky navigation (#576)", () => {
  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 375, height: 800 },
  ]) {
    test(`keeps anchored module heading clear of sticky nav at ${viewport.width}x${viewport.height}`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await page.goto("/");
      await page.evaluate(() => document.fonts.ready);

      await page.evaluate(() => {
        window.location.hash = "#module-heading-tokens";
        document.getElementById("module-heading-tokens")?.scrollIntoView({ behavior: "instant", block: "start" });
      });

      const report = await page.evaluate(() => {
        const nav = document.querySelector("main > nav");
        const heading = document.getElementById("module-heading-tokens");
        if (!nav || !heading) throw new Error("Missing sticky nav or module heading");
        return {
          navPosition: getComputedStyle(nav).position,
          navBottom: nav.getBoundingClientRect().bottom,
          headingTop: heading.getBoundingClientRect().top,
        };
      });

      expect(report.navPosition, `sticky nav position at ${viewport.width}x${viewport.height}`).toBe("sticky");
      expect(
        report.headingTop,
        `anchored heading failed to scroll near top at ${viewport.width}x${viewport.height}`,
      ).toBeLessThan(300);
      expect(
        report.headingTop,
        `module heading top (${report.headingTop}) must clear sticky nav bottom (${report.navBottom}) at ${viewport.width}x${viewport.height}`,
      ).toBeGreaterThanOrEqual(report.navBottom - 0.5);
    });
  }
});

 fix/visual-a11y-isolation-tests
test.describe("short-viewport history reachability (#573)", () => {
  const viewport = { width: 800, height: 360 };

  test(`last history row action is reachable and uncovered at ${viewport.width}x${viewport.height}`, async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);

test.describe("long WASM path containment (#572)", () => {
  test("a 300-character unbroken filename scrolls only inside the output region at 360px", async ({ page }) => {
    const viewport = { width: 360, height: 800 };
 main
    await page.setViewportSize(viewport);
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);

 fix/visual-a11y-isolation-tests
    // Populate history with several distinct entries by copying after each edit.
    const path = page.getByLabel("Project or contract path");
    for (const value of ["./contracts/a", "./contracts/b", "./contracts/c", "./contracts/d"]) {
      await path.fill(value);
      await page.getByRole("button", { name: /^Copy/, exact: false }).first().click();
    }
    await page.getByRole("button", { name: /^Show \(\d+\)$/ }).click();

    const lastCopy = page.getByRole("button", { name: "Copy history command 1" });
    await expect(lastCopy).toBeVisible();
    await lastCopy.scrollIntoViewIfNeeded();
    await page.evaluate(() => document.fonts.ready);

    const report = await lastCopy.evaluate((button) => {
      const rect = button.getBoundingClientRect();
      const probe = (x: number, y: number) => {
        const hit = document.elementFromPoint(x, y);
        return hit === button || button.contains(hit);
      };
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      return {
        top: rect.top,
        bottom: rect.bottom,
        left: rect.left,
        right: rect.right,
        innerHeight: window.innerHeight,
        innerWidth: window.innerWidth,
        centerHit: probe(cx, cy),
        cornersHit: [
          probe(rect.left + 1, rect.top + 1),
          probe(rect.right - 1, rect.bottom - 1),
        ],
      };
    });

    const where = `at ${viewport.width}x${viewport.height}`;
    expect(report.top, `last history action above viewport ${where}`).toBeGreaterThanOrEqual(0);
    expect(report.bottom, `last history action below viewport ${where}`).toBeLessThanOrEqual(report.innerHeight + 0.5);
    expect(report.right, `last history action beyond right edge ${where}`).toBeLessThanOrEqual(report.innerWidth + 0.5);
    expect(report.centerHit, `last history action covered at its center ${where}`).toBe(true);
    expect(report.cornersHit, `last history action partly covered ${where}`).toEqual([true, true]);

    // The action must also work, not just be visible.
    await lastCopy.click();
    await expect(page.getByText("History command 1 copied").first()).toBeAttached();
  });
});

test.describe("comparison heading alignment (#574)", () => {
  const viewport = { width: 1280, height: 800 };

  test(`comparison headings stay aligned for long vs short paths at ${viewport.width}x${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);

    await page.getByLabel("Project or contract path").first().fill(
      "./workspaces/very/long/nested/path/to/a/soroban/contract/crate/with/many/segments/and/more",
    );
    await page.getByRole("button", { name: "Compare two configurations" }).click();
    const panel = page.locator("#comparison-panel");
    await expect(panel).toBeVisible();
    await panel.getByRole("textbox").first().fill("./a");
    await page.evaluate(() => document.fonts.ready);

    const report = await panel.evaluate((root) => {
      const rect = (el: Element) => {
        const r = el.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
      };
      const ths = Array.from(root.querySelectorAll("thead th")).map(rect);
      const headings = Array.from(root.querySelectorAll(".comparison-commands h4")).map(rect);
      return {
        ths,
        headings,
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      };
    });

    const where = `at ${viewport.width}x${viewport.height}`;
    expect(report.ths.length, `table headings missing ${where}`).toBe(4);
    const tops = report.ths.map((r) => r.top);
    expect(
      Math.max(...tops) - Math.min(...tops),
      `table column headings not on one line (tops ${tops.join(", ")}) ${where}`,
    ).toBeLessThanOrEqual(1);

    expect(report.headings.length, `command headings missing ${where}`).toBe(2);
    expect(
      Math.abs(report.headings[0].top - report.headings[1].top),
      `command headings misaligned (tops ${report.headings.map((r) => r.top).join(", ")}) ${where}`,
    ).toBeLessThanOrEqual(1);
    expect(
      report.headings[1].left,
      `command headings not in separate columns ${where}`,
    ).toBeGreaterThan(report.headings[0].right - 1);

    expect(report.scrollWidth, `document widened horizontally ${where}`).toBeLessThanOrEqual(report.clientWidth);

    await page.getByRole("button", { name: "limits" }).click();
    const filename = `${"a".repeat(295)}.wasm`;
    expect(filename).toHaveLength(300);
    await page.getByLabel("Project or contract path").fill(`./${filename}`);
    await page.evaluate(() => document.fonts.ready);

    const output = page.getByRole("region", { name: "Generated command output" });
    await expect(output.getByTestId("command-output")).toContainText("a".repeat(250));

    const report = await page.evaluate(() => {
      const region = document.querySelector<HTMLElement>('[aria-label="Generated command output"]');
      if (!region) throw new Error("Output region missing");
      const rect = region.getBoundingClientRect();
      return {
        documentScrollWidth: document.documentElement.scrollWidth,
        documentClientWidth: document.documentElement.clientWidth,
        bodyScrollWidth: document.body.scrollWidth,
        regionLeft: rect.left,
        regionRight: rect.right,
        regionOverflowX: getComputedStyle(region).overflowX,
        regionScrollWidth: region.scrollWidth,
        regionClientWidth: region.clientWidth,
        scrollX: window.scrollX,
      };
    });
    const at = `at ${viewport.width}x${viewport.height}`;

    expect(report.documentScrollWidth, `document widened horizontally ${at}`).toBeLessThanOrEqual(
      report.documentClientWidth,
    );
    expect(report.bodyScrollWidth, `body widened horizontally ${at}`).toBeLessThanOrEqual(report.documentClientWidth);
    expect(report.scrollX, `page scrolled horizontally ${at}`).toBe(0);
    expect(report.regionLeft, `output region left edge ${at}`).toBeGreaterThanOrEqual(0);
    expect(report.regionRight, `output region right edge ${at}`).toBeLessThanOrEqual(viewport.width + 0.5);
    // Any overflow of the long token must be handled inside the region, which scrolls.
    if (report.regionScrollWidth > report.regionClientWidth) {
      expect(["auto", "scroll"], `output region must scroll its own overflow ${at}`).toContain(report.regionOverflowX);
    }
 main
  });
});
