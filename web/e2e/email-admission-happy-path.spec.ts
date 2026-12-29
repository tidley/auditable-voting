import { expect, test, type BrowserContext, type Page } from "@playwright/test";
// @ts-expect-error - the sender script is plain Node ESM without type declarations.
import { buildAdmissionEmail, formatAdmissionCode, parseAdmissionBundle } from "../../scripts/otp-send-email.mjs";
import { InMemoryNostrRelay, installNostrRelay } from "./nostr-relay-shim";

const MASTER = "901";
const RESIDENT_CSV = [
  "masters_list_number,email,phone,name",
  `${MASTER},alice@example.test,,Alice Archer`,
].join("\n");

type EmailSendBody = {
  transport?: string;
  bundleCsv?: string;
};

type AdmissionRow = {
  master: string;
  email: string;
  name: string;
  code: string;
  expiresAt: string;
  questionnaireTitle: string;
  voteUrl: string;
};

type StoredBlindRequest = {
  blindRequestSent?: boolean;
  blindRequest?: { paperBallotAdmissionKey?: string | null } | null;
  paperBallotAdmissionKey?: string | null;
};

async function installEmailSender(page: Page) {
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

async function publishQuestionnaire(page: Page) {
  await page.goto("/dashboard.html?role=coordinator");
  await expect(page.getByLabel("Title", { exact: true })).toBeVisible();
  await page.getByLabel("Title", { exact: true }).fill("E2E email admission");
  await page.getByLabel("Description", { exact: true }).fill("End-to-end email admission test.");
  await page.getByLabel("Question 1 prompt", { exact: true }).fill("Proceed?");
  const goLive = page.getByRole("button", { name: "Go Live", exact: true });
  await expect(goLive).toBeEnabled();
  await goLive.click();
  // Go Live publishes asynchronously and then navigates to Guardian. Wait for
  // that navigation so it cannot interrupt the email panel later.
  await expect(page.getByRole("tabpanel", { name: "Guardian", exact: true })).toBeVisible({ timeout: 90_000 });
}

async function openResidentEmailAdmission(page: Page) {
  await page.getByRole("button", { name: "Next: Voters", exact: true }).click();
  await expect(page.getByRole("tabpanel", { name: "Voters", exact: true })).toBeFocused({ timeout: 30_000 });
  await page.locator("summary").filter({ hasText: "Resident email admission" }).click();
  await expect(page.getByRole("button", { name: "Import", exact: true })).toBeVisible();
}

async function generateAdmissionCode(page: Page) {
  await page.getByLabel("Import resident, delivery results, or exported delivery bundle CSV", { exact: true }).setInputFiles({
    name: "residents.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(RESIDENT_CSV, "utf8"),
  });
  await expect(page.getByText("1 resident imported.")).toBeVisible();
  await page.getByRole("button", { name: "Set defaults", exact: true }).click();
  await page.getByRole("button", { name: "Generate admission codes", exact: true }).click();
  await expect(page.getByLabel(`Code for resident ${MASTER}`, { exact: true })).toBeVisible();
  await page.getByLabel("This is a same-machine test").check();
  await expect(page.getByRole("status", { name: "Delivery readiness" })).toContainText("Browser only");
  await expect(page.getByRole("status", { name: "Delivery readiness" })).toContainText("Ready");
}

async function enterAdmissionCode(page: Page, code: string) {
  await expect(page.getByLabel("Admission code character 1 of 10", { exact: true })).toBeVisible();
  for (let index = 0; index < code.length; index += 1) {
    await page.getByLabel(`Admission code character ${index + 1} of 10`, { exact: true }).fill(code[index] ?? "");
  }
  await page.getByRole("button", { name: "Use admission code", exact: true }).click();
}

/** Publish a Browser-only round, generate one admission and "send" its email. */
async function issueAdmission(coordinator: Page): Promise<AdmissionRow> {
  const emailSender = await installEmailSender(coordinator);
  await publishQuestionnaire(coordinator);
  await openResidentEmailAdmission(coordinator);
  await generateAdmissionCode(coordinator);
  await coordinator.getByRole("button", { name: "Send emails", exact: true }).click();
  await expect(coordinator.getByText(/Email delivery: 1 sent/)).toBeVisible({ timeout: 30_000 });

  const bundleCsv = emailSender.body?.bundleCsv ?? "";
  expect(emailSender.body?.transport).toBe("smtp");
  expect(bundleCsv).toContain("alice@example.test");

  const parsed = parseAdmissionBundle(bundleCsv) as { rows: AdmissionRow[] };
  expect(parsed.rows).toHaveLength(1);
  const resident = parsed.rows[0]!;
  expect(resident.master).toBe(MASTER);
  expect(resident.code).toMatch(/^[0-9]{10}$/);

  // The browser sends the bundle; the companion renders this exact email. Run
  // the real builder so the test uses the code and link a resident would see.
  const message = buildAdmissionEmail(resident) as { subject: string; text: string; html: string };
  expect(message.text).not.toMatch(/Master-list number/i);
  expect(message.text).toContain(`Admission code: ${formatAdmissionCode(resident.code)}`);
  expect(message.text).toContain(`Select "Use admission code"`);
  expect(message.text).toContain(resident.voteUrl);
  expect(message.html).toContain(`href="${resident.voteUrl.replace(/&/g, "&amp;")}"`);
  return resident;
}

async function openVoter(voter: Page, voteUrl: string) {
  await voter.goto(voteUrl);
  await voter.getByRole("button", { name: "Start", exact: true }).click({ timeout: 60_000 });
}

async function readVoterBlindRequest(voter: Page): Promise<StoredBlindRequest | null> {
  return voter.evaluate(() => {
    const key = Object.keys(window.localStorage).find((entry) => entry.endsWith(":blindRequest"));
    if (!key) return null;
    const stored = JSON.parse(window.localStorage.getItem(key) ?? "null") as StoredBlindRequest | null;
    if (!stored) return null;
    // The admission key lives on the stored request itself; older shapes kept
    // it at the top level, so tolerate both.
    return {
      blindRequestSent: stored.blindRequestSent,
      paperBallotAdmissionKey: stored.blindRequest?.paperBallotAdmissionKey
        ?? stored.paperBallotAdmissionKey
        ?? null,
    };
  });
}

async function submitVoteAndAssertRedemption(coordinator: Page, voter: Page) {
  await expect(voter.getByText("Ballot credential received.")).toBeVisible({ timeout: 120_000 });

  await voter.getByRole("button", { name: "Yes", exact: true }).click();
  await voter.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(voter.getByRole("heading", { name: "Vote receipt" })).toBeVisible({ timeout: 120_000 });

  // The admission must have been attached to the request and redeemed by the
  // coordinator. A null/stale key here was the failure mode in manual testing.
  const redeemed = await coordinator.evaluate(() => {
    const key = Object.keys(window.localStorage).find((entry) => entry.endsWith(":paperBallotAdmissions"));
    if (!key) return [] as Array<{ state?: string }>;
    const parsed = JSON.parse(window.localStorage.getItem(key) ?? "{}") as Record<string, { state?: string }>;
    return Object.values(parsed);
  });
  expect(redeemed.some((entry) => entry.state === "redeemed")).toBe(true);

  await coordinator.getByRole("navigation", { name: "Questionnaire navigation" }).getByRole("button", { name: "Results", exact: true }).click();
  await expect(coordinator.getByText(/1 of 1 responses|1 response/i).first()).toBeVisible({ timeout: 120_000 });
}

// Both contexts are closed in a finally: on a failing run an unclosed context
// leaves the WebM truncated, which destroys exactly the evidence a diagnostic
// run exists to capture.
test("email admission happy path issues a credential and accepts a vote", async ({ browser }) => {
  test.setTimeout(240_000);
  const relay = new InMemoryNostrRelay();

  const coordinatorContext = await browser.newContext({
    recordVideo: { dir: test.info().outputPath("coordinator-video") },
  });
  let voterContext: BrowserContext | undefined;
  try {
    const coordinator = await coordinatorContext.newPage();
    await installNostrRelay(coordinator, relay);
    const resident = await issueAdmission(coordinator);

    voterContext = await browser.newContext({
      recordVideo: { dir: test.info().outputPath("voter-video") },
    });
    const voter = await voterContext.newPage();
    await installNostrRelay(voter, relay);
    await openVoter(voter, resident.voteUrl);
    expect(new URL(resident.voteUrl).searchParams.get("admission")).toBe("code");
    // Wait beyond the page-load auto-request delay: an email admission link
    // must not send an unbound request while the voter is reading the email.
    await voter.waitForTimeout(5_000);
    expect((await readVoterBlindRequest(voter))?.blindRequestSent ?? false).toBe(false);
    await enterAdmissionCode(voter, resident.code);
    await submitVoteAndAssertRedemption(coordinator, voter);
  } finally {
    await voterContext?.close();
    await coordinatorContext.close();
  }
});

test("admission code entered after an automatic keyless request still binds the admission", async ({ browser }) => {
  test.setTimeout(240_000);
  const relay = new InMemoryNostrRelay();

  const coordinatorContext = await browser.newContext({
    recordVideo: { dir: test.info().outputPath("coordinator-video") },
  });
  let voterContext: BrowserContext | undefined;
  try {
    const coordinator = await coordinatorContext.newPage();
    await installNostrRelay(coordinator, relay);
    const resident = await issueAdmission(coordinator);

    voterContext = await browser.newContext({
      recordVideo: { dir: test.info().outputPath("voter-video") },
    });
    const voter = await voterContext.newPage();
    await installNostrRelay(voter, relay);
    // A legacy/public URL can already have made a keyless request. New email
    // URLs carry admission=code and must not do that automatically.
    const legacyUrl = new URL(resident.voteUrl);
    legacyUrl.searchParams.delete("admission");
    await openVoter(voter, legacyUrl.toString());

    // Reproduce the manual failure's starting point: the page-load auto-request
    // has already gone out WITHOUT any admission key. Entering the code
    // afterwards must rebind that request rather than leave it keyless.
    await expect.poll(async () => {
      const request = await readVoterBlindRequest(voter);
      return Boolean(request?.blindRequestSent) && !request?.paperBallotAdmissionKey;
    }, { timeout: 60_000 }).toBe(true);

    await enterAdmissionCode(voter, resident.code);

    await expect.poll(async () => {
      const request = await readVoterBlindRequest(voter);
      return Boolean(request?.paperBallotAdmissionKey);
    }, { timeout: 60_000 }).toBe(true);

    await submitVoteAndAssertRedemption(coordinator, voter);
  } finally {
    await voterContext?.close();
    await coordinatorContext.close();
  }
});

test("a Browser-only round cannot confirm an offline Guardian", async ({ browser }) => {
  test.setTimeout(240_000);
  const relay = new InMemoryNostrRelay();

  const coordinatorContext = await browser.newContext({
    recordVideo: { dir: test.info().outputPath("coordinator-video") },
  });
  try {
    const coordinator = await coordinatorContext.newPage();
    await installNostrRelay(coordinator, relay);
    await installEmailSender(coordinator);
    await publishQuestionnaire(coordinator);

    // Go Live lands on the Guardian step even for a Browser-only round. This is
    // where a dead saved Guardian used to be confirmable, which repointed the
    // published issuer and left every voter waiting forever.
    const confirm = coordinator.getByRole("button", { name: "Confirm configuration", exact: true });
    await expect(confirm).toBeVisible();
    await expect(confirm).toBeDisabled();
    await expect(coordinator.getByText(/Browser only is selected for this round/)).toBeVisible();

    // The round must still be issuable by this browser tab: generating a code
    // asserts the readiness gate reports Browser only and Ready.
    await openResidentEmailAdmission(coordinator);
    await generateAdmissionCode(coordinator);
  } finally {
    await coordinatorContext.close();
  }
});
