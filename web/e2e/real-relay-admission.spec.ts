import { expect, test, type Page } from "@playwright/test";
// @ts-expect-error - the sender script is plain Node ESM without type declarations.
import { buildAdmissionEmail, formatAdmissionCode, parseAdmissionBundle } from "../../scripts/otp-send-email.mjs";

// LIVE-RELAY OPT-IN. These specs talk to public relays and create real
// (synthetic-data) elections there. They must never fire from a bare
// `npx playwright test`; opt in explicitly with AV_REAL_RELAY_E2E=1.
const LIVE_RELAY_OPT_IN = process.env.AV_REAL_RELAY_E2E === "1";

/**
 * REAL-RELAY reproduction of the manual email-admission journey.
 *
 * Unlike e2e/email-admission-happy-path.spec.ts this spec installs NO relay
 * shim: every WebSocket goes to the real public relays, exactly as a resident
 * following an emailed link experiences it. It runs against the DEPLOYED Pages
 * site so it also exercises the production build and the real relay defaults.
 */

const SITE = process.env.AV_SITE_URL ?? "https://tidley.github.io/auditable-voting";
const MASTER = "901";
const RESIDENT_CSV = [
  "masters_list_number,email,phone,name",
  `${MASTER},alice@example.test,,Alice Archer`,
].join("\n");

type EmailSendBody = { transport?: string; bundleCsv?: string };
type AdmissionRow = {
  master: string;
  email: string;
  name: string;
  code: string;
  expiresAt: string;
  questionnaireTitle: string;
  voteUrl: string;
};

async function installEmailSender(page: Page) {
  // Only the local companion is faked; network stays real.
  const state: { body: EmailSendBody | null } = { body: null };
  await page.route("**/__email/health", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        service: "auditable-voting-email-sender",
        version: 1,
        transports: ["smtp"],
        maxRecipients: 1000,
      }),
    });
  });
  await page.route("**/__email/send", async (route) => {
    state.body = route.request().postDataJSON() as EmailSendBody;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        sent: 1,
        skipped: 0,
        failed: 0,
        results: [{ master: MASTER, ok: true, detail: "sent", ref: "e2e-mail-901" }],
      }),
    });
  });
  return state;
}

test.describe(LIVE_RELAY_OPT_IN ? "live real relays" : "live real relays (skipped)", () => {
  test.skip(!LIVE_RELAY_OPT_IN, "set AV_REAL_RELAY_E2E=1 to run against public relays");

  test("REAL RELAYS: email admission happy path issues a credential and accepts a vote", async ({ browser }) => {
  test.setTimeout(420_000);
  const errors: string[] = [];

  const coordinatorContext = await browser.newContext();
  const coordinator = await coordinatorContext.newPage();
  coordinator.on("console", (m) => {
    if (m.type() === "error") errors.push(`[coordinator] ${m.text()}`);
  });
  coordinator.on("pageerror", (e) => errors.push(`[coordinator:pageerror] ${e.message}`));
  const emailSender = await installEmailSender(coordinator);

  // ---- coordinator publishes ----
  await coordinator.goto(`${SITE}/dashboard.html?role=coordinator`, { waitUntil: "domcontentloaded" });
  await expect(coordinator.getByLabel("Title", { exact: true })).toBeVisible({ timeout: 60_000 });
  await coordinator.getByLabel("Title", { exact: true }).fill("Real relay admission");
  await coordinator.getByLabel("Description", { exact: true }).fill("Real relay end-to-end.");
  await coordinator.getByLabel("Question 1 prompt", { exact: true }).fill("Proceed?");
  const goLive = coordinator.getByRole("button", { name: "Go Live", exact: true });
  await expect(goLive).toBeEnabled({ timeout: 60_000 });
  await goLive.click();
  await expect(coordinator.getByRole("tabpanel", { name: "Guardian", exact: true })).toBeVisible({ timeout: 180_000 });

  // ---- coordinator generates + "sends" the admission code ----
  await coordinator.getByRole("button", { name: "Next: Voters", exact: true }).click();
  await expect(coordinator.getByRole("tabpanel", { name: "Voters", exact: true })).toBeFocused({ timeout: 60_000 });
  await coordinator.locator("summary").filter({ hasText: "Resident email admission" }).click();
  await expect(coordinator.getByRole("button", { name: "Import", exact: true })).toBeVisible();

  await coordinator
    .getByLabel("Import resident, delivery results, or exported delivery bundle CSV", { exact: true })
    .setInputFiles({ name: "residents.csv", mimeType: "text/csv", buffer: Buffer.from(RESIDENT_CSV, "utf8") });
  await expect(coordinator.getByText("1 resident imported.")).toBeVisible({ timeout: 60_000 });
  await coordinator.getByRole("button", { name: "Set defaults", exact: true }).click();
  await coordinator.getByRole("button", { name: "Generate admission codes", exact: true }).click();
  await expect(coordinator.getByLabel(`Code for resident ${MASTER}`, { exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(coordinator.getByRole("status", { name: "Delivery readiness" })).toContainText("Public:");
  await expect(coordinator.getByRole("status", { name: "Delivery readiness" })).toContainText("Ready", { timeout: 60_000 });

  await coordinator.getByRole("button", { name: "Send emails", exact: true }).click();
  await expect(coordinator.getByText(/Email delivery: 1 sent/)).toBeVisible({ timeout: 120_000 });

  const bundleCsv = emailSender.body?.bundleCsv ?? "";
  const parsed = parseAdmissionBundle(bundleCsv) as { rows: AdmissionRow[] };
  expect(parsed.rows).toHaveLength(1);
  const resident = parsed.rows[0]!;
  const message = buildAdmissionEmail(resident) as { text: string; html: string };
  expect(message.text).toContain(`Admission code: ${formatAdmissionCode(resident.code)}`);

  // ---- voter follows the emailed link in a separate browser ----
  const voterContext = await browser.newContext();
  const voter = await voterContext.newPage();
  voter.on("console", (m) => {
    if (m.type() === "error") errors.push(`[voter] ${m.text()}`);
  });
  voter.on("pageerror", (e) => errors.push(`[voter:pageerror] ${e.message}`));

  await voter.goto(resident.voteUrl, { waitUntil: "domcontentloaded" });
  await voter.getByRole("button", { name: "Start", exact: true }).click({ timeout: 120_000 });
  await expect(voter.getByLabel("Admission code character 1 of 10", { exact: true })).toBeVisible({ timeout: 120_000 });
  for (let index = 0; index < resident.code.length; index += 1) {
    await voter.getByLabel(`Admission code character ${index + 1} of 10`, { exact: true }).fill(resident.code[index] ?? "");
  }
  await voter.getByRole("button", { name: "Use admission code", exact: true }).click();
  await expect(voter.getByText("Ballot credential received.")).toBeVisible({ timeout: 240_000 });

  // ---- THE STEP THAT FAILED MANUALLY: submit must be enabled ----
  await voter.getByRole("button", { name: "Yes", exact: true }).click();
  const submit = voter.getByRole("button", { name: "Submit", exact: true });
  await expect(submit).toBeVisible({ timeout: 60_000 });
  await expect(submit, "Submit button stayed greyed out — this is the manual failure").toBeEnabled({ timeout: 60_000 });

  await submit.click();
  await expect(voter.getByRole("heading", { name: "Vote receipt" })).toBeVisible({ timeout: 240_000 });

  await coordinator
    .getByRole("navigation", { name: "Questionnaire navigation" })
    .getByRole("button", { name: "Results", exact: true })
    .click();
  await expect(coordinator.getByText(/1 of 1 responses|1 response/i).first()).toBeVisible({ timeout: 180_000 });

  if (errors.length) {
    console.log("--- BROWSER ERRORS ---\n" + errors.join("\n"));
  }

  await voterContext.close();
  await coordinatorContext.close();
});
});
