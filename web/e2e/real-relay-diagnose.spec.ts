import { expect, test, type Page } from "@playwright/test";
// @ts-expect-error - the sender script is plain Node ESM without type declarations.
import { buildAdmissionEmail, parseAdmissionBundle } from "../../scripts/otp-send-email.mjs";

/**
 * REAL-RELAY DIAGNOSTIC.
 *
 * No relay shim: every WebSocket goes to the real public relays. Email transport
 * is mocked at the page level (no real mail is sent).
 *
 * Purpose: separate "the coordinator never received the admission request" from
 * "it received it but the credential DM never came back". Captures relay frame
 * metadata only (message type, filter kinds, OK/NOTICE/CLOSED/AUTH) — never
 * event content, never secrets.
 */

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
  voteUrl: string;
};

const relayLog: Array<Record<string, unknown>> = [];

function summarise(raw: string, dir: "sent" | "recv") {
  // Only structural metadata: relaying content would leak the ballot/credential.
  const head = raw.slice(0, 120).replace(/\s+/g, " ");
  return { dir, len: raw.length, head };
}

function attachRelayLogging(page: Page, who: string) {
  page.on("websocket", (ws) => {
    ws.on("framesent", (f) => {
      const raw = typeof f.payload === "string" ? f.payload : "binary";
      if (raw === "binary") return;
      let msg: unknown = null;
      try { msg = JSON.parse(raw); } catch { /* not JSON */ }
      if (Array.isArray(msg)) {
        const kind = String(msg[0]);
        if (kind === "REQ" || kind === "CLOSE" || kind === "AUTH") {
          const filter = msg[2] as Record<string, unknown> | undefined;
          relayLog.push({
            who, url: ws.url(), ...summarise(raw, "sent"),
            type: kind,
            sub: typeof msg[1] === "string" ? msg[1].slice(0, 20) : null,
            kinds: Array.isArray(filter?.kinds) ? filter.kinds : null,
            hasP: Boolean((filter as Record<string, unknown>)?.["#p"]),
            hasE: Boolean((filter as Record<string, unknown>)?.["#e"]),
          });
        }
      }
    });
    ws.on("framereceived", (f) => {
      const raw = typeof f.payload === "string" ? f.payload : "binary";
      if (raw === "binary") return;
      let msg: unknown = null;
      try { msg = JSON.parse(raw); } catch { /* not JSON */ }
      if (Array.isArray(msg) && ["OK", "NOTICE", "CLOSED", "EOSE", "AUTH"].includes(String(msg[0]))) {
        relayLog.push({ who, url: ws.url(), type: String(msg[0]), detail: summarise(raw, "recv").head });
      }
      // Record WHICH gift-wraps actually arrive (id + p tag only, never content).
      // Without this the run cannot distinguish "relay never delivered" from
      // "delivered but the app could not decrypt it".
      if (Array.isArray(msg) && String(msg[0]) === "EVENT" && msg[1] && typeof msg[1] === "object") {
        const ev = msg[1] as { id?: string; kind?: number; tags?: string[][] };
        if (ev.kind === 1059) {
          relayLog.push({
            who, url: ws.url(), type: "EVENT_1059",
            id: String(ev.id ?? "").slice(0, 16),
            p: (ev.tags ?? []).filter((t) => t[0] === "p").map((t) => String(t[1] ?? "").slice(0, 16)),
          });
        }
      }
    });
    ws.on("socketerror", (e) => relayLog.push({ who, url: ws.url(), type: "SOCKETERR", detail: String(e).slice(0, 120) }));
    ws.on("close", () => relayLog.push({ who, url: ws.url(), type: "WS_CLOSED" }));
  });
  page.on("console", (m) => {
    if (m.type() === "error") relayLog.push({ who, type: "CONSOLE", detail: m.text().slice(0, 160) });
  });
  page.on("pageerror", (e) => relayLog.push({ who, type: "PAGEERROR", detail: String(e.message).slice(0, 160) }));
}

async function installEmailSender(page: Page) {
  const state: { body: EmailSendBody | null } = { body: null };
  await page.route("**/__email/health", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ service: "auditable-voting-email-sender", version: 1, transports: ["smtp"], maxRecipients: 1000 }),
    });
  });
  await page.route("**/__email/send", async (route) => {
    state.body = route.request().postDataJSON() as EmailSendBody;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ sent: 1, skipped: 0, failed: 0, results: [{ master: MASTER, ok: true, detail: "sent", ref: "e2e-mail-901" }] }),
    });
  });
  return state;
}

test("DIAGNOSE: where the email admission credential is lost on real relays", async ({ browser }) => {
  test.setTimeout(420_000);

  const coordinatorContext = await browser.newContext({ recordVideo: { dir: test.info().outputPath("coordinator-video") } });
  const coordinator = await coordinatorContext.newPage();
  attachRelayLogging(coordinator, "coordinator");
  const emailSender = await installEmailSender(coordinator);

  await coordinator.goto("/dashboard.html?role=coordinator");
  await expect(coordinator.getByLabel("Title", { exact: true })).toBeVisible({ timeout: 60_000 });
  await coordinator.getByLabel("Title", { exact: true }).fill("Real relay diagnosis");
  await coordinator.getByLabel("Description", { exact: true }).fill("Real relay diagnosis round.");
  await coordinator.getByLabel("Question 1 prompt", { exact: true }).fill("Proceed?");
  const goLive = coordinator.getByRole("button", { name: "Go Live", exact: true });
  await expect(goLive).toBeEnabled({ timeout: 60_000 });
  await goLive.click();
  await expect(coordinator.getByRole("tabpanel", { name: "Guardian", exact: true })).toBeVisible({ timeout: 120_000 });

  await coordinator.getByRole("button", { name: "Next: Voters", exact: true }).click();
  await expect(coordinator.getByRole("tabpanel", { name: "Voters", exact: true })).toBeFocused({ timeout: 60_000 });
  await coordinator.locator("summary").filter({ hasText: "Resident email admission" }).click();
  await coordinator.getByLabel("Import resident, delivery results, or exported delivery bundle CSV", { exact: true }).setInputFiles({
    name: "residents.csv", mimeType: "text/csv", buffer: Buffer.from(RESIDENT_CSV, "utf8"),
  });
  await expect(coordinator.getByText("1 resident imported.")).toBeVisible({ timeout: 60_000 });
  await coordinator.getByRole("button", { name: "Set defaults", exact: true }).click();
  await coordinator.getByRole("button", { name: "Generate admission codes", exact: true }).click();
  await expect(coordinator.getByLabel(`Code for resident ${MASTER}`, { exact: true })).toBeVisible({ timeout: 60_000 });
  await coordinator.getByLabel("This is a same-machine test").check();
  await expect(coordinator.getByRole("status", { name: "Delivery readiness" })).toContainText("Ready", { timeout: 60_000 });
  await coordinator.getByRole("button", { name: "Send emails", exact: true }).click();
  await expect(coordinator.getByText(/Email delivery: 1 sent/)).toBeVisible({ timeout: 90_000 });

  const parsed = parseAdmissionBundle(emailSender.body?.bundleCsv ?? "") as { rows: AdmissionRow[] };
  expect(parsed.rows).toHaveLength(1);
  const resident = parsed.rows[0]!;
  // The builder writes the PUBLIC deployment origin. This run must exercise the
  // local build under test, so keep the path+query and swap the origin.
  const localVoteUrl = new URL(resident.voteUrl);
  const base = new URL(test.info().project.use.baseURL as string);
  localVoteUrl.protocol = base.protocol;
  localVoteUrl.host = base.host;
  const voteUrlUnderTest = localVoteUrl.toString();
  console.log(`[diag] bundle voteUrl=${resident.voteUrl}`);
  console.log(`[diag] voting on=${voteUrlUnderTest}`);
  resident.voteUrl = voteUrlUnderTest;
  const message = buildAdmissionEmail(resident) as { text: string; html: string };
  expect(message.text).toContain(resident.voteUrl);

  // ---- voter ----
  const voterContext = await browser.newContext({ recordVideo: { dir: test.info().outputPath("voter-video") } });
  const voter = await voterContext.newPage();
  attachRelayLogging(voter, "voter");

  await voter.goto(voteUrlUnderTest);
  await expect(voter.getByLabel("Admission code character 1 of 10", { exact: true }).or(
    voter.getByRole("button", { name: "Start", exact: true }),
  )).toBeVisible({ timeout: 120_000 });

  const start = voter.getByRole("button", { name: "Start", exact: true });
  if (await start.isVisible().catch(() => false)) {
    await start.click();
  }
  await expect(voter.getByLabel("Admission code character 1 of 10", { exact: true })).toBeVisible({ timeout: 60_000 });
  for (let i = 0; i < resident.code.length; i += 1) {
    await voter.getByLabel(`Admission code character ${i + 1} of 10`, { exact: true }).fill(resident.code[i] ?? "");
  }
  await voter.getByRole("button", { name: "Use admission code", exact: true }).click();

  // Sample the voter's own status text while we wait: this is the field the
  // product shows the resident, so it says which side of the flow stalled.
  const samples: string[] = [];
  const deadline = Date.now() + 180_000;
  let credentialSeen = false;
  while (Date.now() < deadline) {
    const statusText = await voter.locator('[role="status"], .simple-voter-note, p').allInnerTexts().catch(() => [] as string[]);
    const joined = statusText.join(" | ").replace(/\s+/g, " ").slice(0, 400);
    if (joined && samples[samples.length - 1] !== joined) samples.push(joined);
    if (/Ballot credential received/i.test(joined)) { credentialSeen = true; break; }
    await voter.waitForTimeout(5000);
  }

  const voterDebug = await voter.evaluate(() => {
    const d = (globalThis as Record<string, unknown>).__questionnaireVoterDebug as Record<string, unknown> | undefined;
    if (!d) return null;
    const keys = ["mode","questionnaireId","tokenRequested","tokenReceived","responseReady","status",
      "lastQuestionnaireDefinitionId","questionnaireOpenEventsSeen","lastQuestionnaireRejectReason"];
    return Object.fromEntries(keys.map((k) => [k, d[k]]));
  }).catch(() => null);

  await voter.screenshot({ path: test.info().outputPath("voter-final.png"), fullPage: true });
  await coordinator.screenshot({ path: test.info().outputPath("coordinator-final.png"), fullPage: true });

  const coordinatorText = (await coordinator.locator("body").innerText()).replace(/\s+/g, " ").slice(0, 1200);
  const voterText = (await voter.locator("body").innerText()).replace(/\s+/g, " ").slice(0, 1200);

  const report = {
    credentialSeen,
    samples,
    voterDebug,
    relayLog,
    voterText,
    coordinatorText,
    admissionRequestPublished: relayLog.filter((r) => r.type === "OK"),
    authChallenges: relayLog.filter((r) => r.type === "AUTH" || /auth-required/i.test(String(r.detail ?? ""))),
    closed1059: relayLog.filter((r) => r.type === "CLOSED" && /1059/.test(String(r.detail ?? ""))),
  };
  console.log("=== DIAGNOSTIC ===\n" + JSON.stringify(report, null, 2));

  await voterContext.close();
  await coordinatorContext.close();

  expect(credentialSeen, "voter never received a ballot credential on real relays").toBe(true);
});
