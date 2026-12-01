import { defineConfig } from "@playwright/test";

/**
 * Real-relay config against the LOCAL dev server (port 5174).
 * No relay shim: every WebSocket goes to the real public relays, exactly as a
 * resident following an emailed link experiences it. Email transport is still
 * mocked at the page level (no real mail is sent).
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 300_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:5174",
    video: "on",
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    channel: "chrome",
    colorScheme: "dark",
  },
  webServer: {
    command: "npx vite --port 5174 --strictPort",
    port: 5174,
    reuseExistingServer: true,
    timeout: 180_000,
  },
});
