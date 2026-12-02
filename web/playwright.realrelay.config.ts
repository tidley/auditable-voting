import { defineConfig } from "@playwright/test";

/**
 * Config for specs that run against the DEPLOYED Pages site over real relays.
 * No webServer (we are not serving locally) and no relay shim.
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 420_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  workers: 1,
  reporter: [["list"]],
  use: {
    video: "on",
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    colorScheme: "dark",
    channel: process.env.PLAYWRIGHT_USE_BUNDLED_CHROMIUM ? undefined : "chrome",
  },
});
