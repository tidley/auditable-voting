import { test, expect, type Page } from "@playwright/test";
import { InMemoryNostrRelay, installNostrRelay } from "./nostr-relay-shim";

/**
 * Helper: assert a localStorage value.
 */
async function expectLocalStorage(page: Page, key: string, expected: string) {
  const actual = await page.evaluate(
    ([k]) => localStorage.getItem(k as string),
    [key],
  );
  expect(actual).toBe(expected);
}

/**
 * Helper: set a theme preference in localStorage before the page loads.
 * Uses addInitScript so the value is set before any inline <head> script runs.
 * NOTE: addInitScript runs on EVERY navigation (including reloads), so only
 * use this when you want the same value applied on every navigation.
 * For tests that check persistence across reload, do NOT use this — rely on
 * the fresh context (empty localStorage) and set the theme via click instead.
 */
async function setThemePreference(page: Page, theme: "light" | "dark") {
  await page.addInitScript((t) => {
    try {
      localStorage.setItem("av-theme", t);
    } catch {
      /* ignore */
    }
  }, theme);
}

/**
 * Helper: clear the theme preference in localStorage before the page loads.
 * Same caveat as setThemePreference — runs on every navigation.
 */
async function clearThemePreference(page: Page) {
  await page.addInitScript(() => {
    try {
      localStorage.removeItem("av-theme");
    } catch {
      /* ignore */
    }
  });
}

// ---------------------------------------------------------------------------
// 1. Toggle button visibility on gateway screen
// ---------------------------------------------------------------------------
test("theme toggle button is visible on gateway screen", async ({ page }) => {
  // Fresh context: empty localStorage and colorScheme "dark" forced by the
  // playwright config. The app ignores the OS preference, so it comes up LIGHT
  // → aria-label = "Switch to dark theme".
  await page.goto("/");

  const toggle = page.locator(".simple-theme-toggle");
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-label", "Switch to dark theme");
});

for (const theme of ['light', 'dark'] as const) {
  test(`native dropdown menus use the ${theme} palette in app and demo`, async ({ page }) => {
    await setThemePreference(page, theme);
    for (const route of ['/', '/demo.html']) {
      await page.goto(route);
      const colours = await page.evaluate(() => {
        const select = document.createElement('select');
        select.className = 'av-ui-input av-ui-select';
        select.innerHTML = '<option>First answer</option><option>Second answer</option>';
        document.body.append(select);
        const probe = document.createElement('span');
        probe.style.backgroundColor = 'var(--surface-inset)';
        probe.style.color = 'var(--simple-text)';
        document.body.append(probe);
        const optionStyle = getComputedStyle(select.options[0]);
        return {
          scheme: getComputedStyle(select).colorScheme,
          optionBackground: optionStyle.backgroundColor, optionText: optionStyle.color,
          expectedBackground: getComputedStyle(probe).backgroundColor, expectedText: getComputedStyle(probe).color,
        };
      });
      expect(colours.scheme).toBe(theme);
      expect(colours.optionBackground).toBe(colours.expectedBackground);
      expect(colours.optionText).toBe(colours.expectedText);
    }
  });
}

test('organiser footer fits when the draft fits, and stays reachable on short screens', async ({ page }) => {
  await installNostrRelay(page, new InMemoryNostrRelay());
  await page.setViewportSize({ width: 1080, height: 1767 });
  await page.goto('/dashboard.html?role=coordinator');
  await expect(page.getByLabel('Title', { exact: true })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const toggle = page.locator('.simple-theme-toggle');
  await expect(toggle).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBe(0);

  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(toggle).not.toBeInViewport();
  await toggle.scrollIntoViewIfNeeded();
  await expect(toggle).toBeInViewport({ ratio: 1 });
});

test("Tamil organiser actions fit the narrow Voters panel", async ({ page }) => {
  await installNostrRelay(page, new InMemoryNostrRelay());
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.goto("/dashboard.html?role=coordinator&lang=ta");
  await page.locator(".simple-coordinator-sidebar-tabs button").nth(2).click();
  const add = page.locator(".simple-admitted-voters-heading button").first();
  await expect(add).toHaveText("வாக்காளர்களைச் சேர்");
  await page.setViewportSize({ width: 320, height: 568 });
  await add.scrollIntoViewIfNeeded();
  await expect(add).toBeInViewport({ ratio: 1 });
  expect(await add.evaluate(node => node.getBoundingClientRect().right <= innerWidth)).toBe(true);
});

for (const role of ["voter", "auditor"]) {
  test(role + " controls fit beside the menu on small screens", async ({ page }) => {
    await installNostrRelay(page, new InMemoryNostrRelay());
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto("/?role=" + role + "&lang=ta");
    const bar = page.locator(".simple-role-switch-topbar");
    for (const selector of [".simple-account-menu-toggle", "select", "a", ".simple-theme-toggle"]) {
      await expect(bar.locator(selector)).toBeInViewport({ ratio: 1 });
    }
    expect(await bar.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  });
}

test('theme toggle sits to the right of How it works without overlap', async ({ page }) => {
  await page.goto('/');
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 900 });
    const help = page.locator('.simple-app-version').getByRole('link', { name: 'How it works', exact: true });
    const toggle = page.locator('.simple-theme-toggle');
    await toggle.scrollIntoViewIfNeeded();
    const linkBox = await help.boundingBox();
    const toggleBox = await toggle.boundingBox();
    expect(linkBox).not.toBeNull();
    expect(toggleBox).not.toBeNull();
    expect(toggleBox!.x).toBeGreaterThanOrEqual(linkBox!.x + linkBox!.width);
    expect(Math.abs(toggleBox!.y + toggleBox!.height / 2 - (linkBox!.y + linkBox!.height / 2))).toBeLessThan(2);
  }
});

// ---------------------------------------------------------------------------
// 2. Clicking toggle switches light → dark
// ---------------------------------------------------------------------------
test("clicking toggle switches from light to dark theme", async ({ page }) => {
  await page.goto("/");

  const toggle = page.locator(".simple-theme-toggle");
  await toggle.click();

  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expectLocalStorage(page, "av-theme", "dark");
  await expect(toggle).toHaveAttribute("aria-label", "Switch to light theme");
});

// ---------------------------------------------------------------------------
// 3. Clicking toggle switches dark → light
// ---------------------------------------------------------------------------
test("clicking toggle switches from dark back to light", async ({ page }) => {
  await setThemePreference(page, "dark");
  await page.goto("/");

  const toggle = page.locator(".simple-theme-toggle");
  await expect(toggle).toHaveAttribute("aria-label", "Switch to light theme");
  await toggle.click();

  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expectLocalStorage(page, "av-theme", "light");
  await expect(toggle).toHaveAttribute("aria-label", "Switch to dark theme");
});

// ---------------------------------------------------------------------------
// 4. Theme persists across page reload
// ---------------------------------------------------------------------------
test("theme persists across page reload", async ({ page }) => {
  // No addInitScript — fresh context has empty localStorage, defaults to light
  await page.goto("/");

  // Toggle to dark, the non-default choice
  const toggle = page.locator(".simple-theme-toggle");
  await toggle.click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  // Reload — the inline <head> script should read localStorage and apply dark
  // No init script to interfere — localStorage retains "dark" from the click
  await page.reload();

  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expectLocalStorage(page, "av-theme", "dark");
  // Button should show Sun (dark is active, so "Switch to light theme")
  await expect(toggle).toHaveAttribute("aria-label", "Switch to light theme");
});

// ---------------------------------------------------------------------------
// 5. Theme persists across navigation between entrypoints
// ---------------------------------------------------------------------------
test("theme persists across navigation between entrypoints", async ({ page }) => {
  // Set the non-default dark theme and navigate — the init script sets "dark"
  // on every navigation, and the inline <head> script reads it.
  await setThemePreference(page, "dark");
  await page.goto("/");

  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  // Navigate to vote.html (the voter entrypoint)
  await page.goto("/vote.html");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  // Navigate to dashboard.html (the coordinator entrypoint)
  await page.goto("/dashboard.html");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

// ---------------------------------------------------------------------------
// 6. Default theme is light when no preference is stored
// ---------------------------------------------------------------------------
test("default theme is light when no preference stored", async ({ page }) => {
  // Fresh context: empty localStorage, colorScheme "dark" from the config —
  // the app must still come up light, because light is the instance default.
  await page.goto("/");

  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

// ---------------------------------------------------------------------------
// 7. A system light preference agrees with the light default
// ---------------------------------------------------------------------------
test("system prefers-color-scheme: light yields light on first visit", async ({ browser }) => {
  const context = await browser.newContext({
    colorScheme: "light",
  });
  const page = await context.newPage();
  await page.goto("/");

  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await context.close();
});

// ---------------------------------------------------------------------------
// 8. A system dark preference is IGNORED: the instance default is light
// ---------------------------------------------------------------------------
test("system prefers-color-scheme: dark is ignored on first visit", async ({ browser }) => {
  const context = await browser.newContext({
    colorScheme: "dark",
  });
  const page = await context.newPage();
  await page.goto("/");

  // Regression guard for the branding change: only an explicit toggle
  // (persisted in localStorage) may select dark. The OS preference must not.
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await context.close();
});

// ---------------------------------------------------------------------------
// 9. Preload script prevents FOUC (data-theme set before React hydration)
// ---------------------------------------------------------------------------
test("preload script prevents FOUC (data-theme set before React)", async ({ page }) => {
  // The inline <head> script sets data-theme synchronously before the body
  // module script (React entry) loads. We verify this by intercepting the
  // document's readiness: if data-theme is already set by the time
  // DOMContentLoaded fires (before React hydrates), FOUC is prevented.
  //
  // We capture the data-theme value at the DOMContentLoaded moment via
  // an init script that runs before any page scripts.
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      (window as any).__foucTheme = document.documentElement.dataset.theme || null;
      (window as any).__foucThemeSetAt = performance.now();
    });
  });

  await page.goto("/");

  const result = await page.evaluate(() => ({
    theme: (window as any).__foucTheme,
    setAt: (window as any).__foucThemeSetAt,
  }));

  // data-theme must be set (not null/undefined) by DOMContentLoaded
  expect(result.theme).toMatch(/^(light|dark)$/);

  // Also verify the attribute is present on <html> after load
  const attr = await page.evaluate(() => document.documentElement.dataset.theme);
  expect(attr).toMatch(/^(light|dark)$/);
});

// ---------------------------------------------------------------------------
// 10. Theme toggle is present after login on all roles
// ---------------------------------------------------------------------------
test("theme toggle is present after login on all roles", async ({ page }) => {
  // The app supports ?role= URL param to skip the gateway. We can navigate
  // directly to each role's entrypoint with ?role= to bypass login.
  // index.html → auditor (default), vote.html → voter, dashboard.html → coordinator

  // Voter
  await page.goto("/vote.html?role=voter");
  await expect(page.locator(".simple-theme-toggle")).toBeVisible();

  // Coordinator
  await page.goto("/dashboard.html?role=coordinator");
  await expect(page.locator(".simple-theme-toggle")).toBeVisible();

  // Auditor
  await page.goto("/?role=auditor");
  await expect(page.locator(".simple-theme-toggle")).toBeVisible();
});

// ---------------------------------------------------------------------------
// 11. Light theme renders visible text (contrast check)
// ---------------------------------------------------------------------------
test("light theme renders visible text (contrast check)", async ({ page }) => {
  await setThemePreference(page, "light");
  await page.goto("/");

  // Wait for the app to render
  await page.locator(".simple-theme-toggle").waitFor();

  const lightBg = await page.evaluate(() => {
    const style = window.getComputedStyle(document.body);
    return style.backgroundColor;
  });
  // Light theme background should be a light color (rgb values all high)
  const lightRgb = lightBg.match(/\d+/g);
  expect(lightRgb).toBeTruthy();
  if (lightRgb) {
    const [r, g, b] = lightRgb.map(Number);
    expect(r + g + b).toBeGreaterThan(600); // light colors sum high
  }

  // Toggle to dark
  const toggle = page.locator(".simple-theme-toggle");
  await toggle.click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  const darkBg = await page.evaluate(() => {
    const style = window.getComputedStyle(document.body);
    return style.backgroundColor;
  });
  const darkRgb = darkBg.match(/\d+/g);
  expect(darkRgb).toBeTruthy();
  if (darkRgb) {
    const [r, g, b] = darkRgb.map(Number);
    expect(r + g + b).toBeLessThan(150); // dark colors sum low
  }
});

// ---------------------------------------------------------------------------
// Single-flow happy path (for video recording)
// ---------------------------------------------------------------------------
test("full theme toggle happy path", async ({ page }) => {
  // Fresh context: empty localStorage, defaults to light
  await page.goto("/");

  const toggle = page.locator(".simple-theme-toggle");

  // 1. Default is light
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(toggle).toHaveAttribute("aria-label", "Switch to dark theme");

  // 2. Toggle to dark
  await toggle.click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expectLocalStorage(page, "av-theme", "dark");
  await expect(toggle).toHaveAttribute("aria-label", "Switch to light theme");

  // 3. Reload — persistence (no init script, localStorage retains "dark")
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(toggle).toHaveAttribute("aria-label", "Switch to light theme");

  // 4. Navigate to another page — persistence across entrypoints
  await page.goto("/vote.html");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  // 5. Go back to main page
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  // 6. Toggle back to light
  await toggle.click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expectLocalStorage(page, "av-theme", "light");
  await expect(toggle).toHaveAttribute("aria-label", "Switch to dark theme");

  // 7. Reload — light persistence
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(toggle).toHaveAttribute("aria-label", "Switch to dark theme");
});
