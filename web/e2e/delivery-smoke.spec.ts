import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

const VALID_CSV = [
  "masters_list_number,email,phone,name",
  "401,alice@example.test,5550401,Alice Archer",
  "402,bob@example.test,5550402,Bob Baker",
  "403,carol@example.test,,Carol Cruz",
].join("\n");

test.use({ permissions: ["clipboard-read", "clipboard-write"] });

async function setExpiry(page: Page) {
  for (const [segment, value] of [["day", "01"], ["month", "01"], ["year", "2099"], ["hour", "12"], ["minute", "30"]]) {
    await page.getByRole("spinbutton", { name: new RegExp(`^${segment},`) }).pressSequentially(value);
  }
}

async function importCsv(page: Page, csv = VALID_CSV, name = "residents.csv") {
  await page.getByLabel("Import resident, delivery results, or exported delivery bundle CSV", { exact: true }).setInputFiles({
    name,
    mimeType: "text/csv",
    buffer: Buffer.from(csv, "utf8"),
  });
}

// Production component + real code generation and CSV export; admission runtime
// is stubbed. This is deliberately NOT a relay redemption or real-email claim.
test("resident email admission: one import, editable table, masked codes and exact bundle export", async ({ page }) => {
  await page.goto("/e2e/resident-email-harness.html");
  const section = page.getByRole("region", { name: "Resident email admission" });
  await expect(section.locator("input[type='file']")).toHaveCount(1);
  await expect(section.getByRole("button", { name: "Import", exact: true })).toHaveCount(1);
  await expect(section.getByRole("button", { name: "Export", exact: true })).toHaveCount(0);
  await expect(section.getByRole("button", { name: "Use 24 hours", exact: true })).toHaveCount(0);

  await importCsv(page);
  await expect(section.getByText("3 residents imported.")).toBeVisible();
  const residents = section.getByRole("table", { name: "Residents" });
  await expect(residents.locator("tbody tr")).toHaveCount(3);
  await expect(section.getByRole("textbox", { name: "Name for row resident-row-1" })).toHaveValue("Alice Archer");

  await section.getByRole("button", { name: "Use 24 hours" }).click();
  await expect(section.getByText("Default expiry set to 24 hours from now.")).toBeVisible();
  await expect(page.getByRole("spinbutton", { name: /^year,/ })).toHaveAttribute("aria-valuenow", String(new Date(Date.now() + 86400000).getFullYear()));
  await section.getByRole("button", { name: "Generate admission codes" }).click();
  await expect(section.getByRole("button", { name: "Choose date and time Code expiry" })).toBeDisabled();

  for (const master of [401, 402, 403]) {
    const row = section.getByLabel(`Code for resident ${master}`, { exact: true });
    await expect(row.locator("code")).toHaveText("•••••-•••••");
    await expect(row.getByRole("button", { name: "Copy code", exact: true })).toHaveCount(0);
  }
  for (const width of [320, 768, 1440]) {
    await page.setViewportSize({ width, height: 780 });
    expect(await section.locator(".simple-resident-table-wrap").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await section.getByRole("button", { name: "Copy email · alice@example.test" }).click();
  const mail = await page.evaluate(() => navigator.clipboard.readText());
  expect(mail).not.toContain("Bob Baker");
  await section.getByRole("button", { name: "Reveal code for resident 401" }).click();
  const firstCode = await section.getByLabel("Code for resident 401", { exact: true }).locator("code").innerText();
  expect(mail).toContain(`#admission_code=${firstCode.replace("-", "")}`);
  expect(firstCode).toMatch(/^[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{5}-[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{5}$/);
  await section.getByRole("button", { name: "Copy code for resident 401" }).click();
  await expect(section.getByRole("button", { name: "Copied code for resident 401", exact: true })).toBeVisible();
  await section.getByRole("button", { name: "Hide code for resident 401" }).click();
  await expect(section.getByLabel("Code for resident 401", { exact: true }).locator("code")).toHaveText("•••••-•••••");
  await expect(section.getByRole("button", { name: "Add row" })).toBeDisabled();

  const downloadEvent = page.waitForEvent("download");
  await section.getByRole("button", { name: "Export codes", exact: true }).click();
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toBe("resident-admission-emails-resident-email-harness.csv");
  const path = test.info().outputPath("admission-bundle.csv");
  await download.saveAs(path);
  const csv = await readFile(path, "utf8");
  const lines = csv.split("\n");
  expect(lines[0]).toBe("masters_list_number,email,phone,name,code,expires_at,questionnaire_title,vote_url");
  expect(lines).toHaveLength(4);
  expect(lines[1]).toContain(firstCode.replace("-", ""));
  expect(lines[1]).toContain("alice@example.test");
  const expiryMs = Date.parse(lines[1].split(",")[5] ?? "");
  expect(Math.abs(expiryMs - (Date.now() + 24 * 60 * 60 * 1000))).toBeLessThan(5 * 60 * 1000);
  expect(lines[1]).toContain("role=voter&q=resident-email-harness");
  expect(lines[1]).not.toContain("request_ballot");
  expect(lines[1]).not.toContain("auto_request");
  expect(lines[1]).not.toContain("invite_code=");

  await page.reload();
  await expect(section.getByRole("table", { name: "Residents" })).toHaveCount(0);
  await expect(section.locator("[aria-label^='Code for resident']")).toHaveCount(0);
  await expect(section.getByRole("button", { name: "Export" })).toHaveCount(0);
  await importCsv(page, [
    "masters_list_number,email,phone,name",
    "401,alice@example.test,,Alice",
    "401,duplicate@example.test,,Duplicate",
  ].join("\n"));
  await expect(section.getByRole("alert")).toContainText("duplicate masters_list_number");
});

test("resident email admission imports delivery results into the same table", async ({ page }) => {
  await page.goto("/e2e/resident-email-harness.html");
  const section = page.getByRole("region", { name: "Resident email admission" });
  await importCsv(page);
  await importCsv(page, "mastersListNumber,ok,detail,ref\n401,true,sent,mail-1\n402,false,send failed (HTTP 400),\n", "results.csv");
  const table = section.getByRole("table", { name: "Residents" });
  await expect(table).toContainText("Sent");
  await expect(table).toContainText("Failed: send failed (HTTP 400)");
  await expect(table).not.toContainText("alice@example.testFailed");
  expect(await table.innerText()).not.toContain("mail-1");
  await expect(section.getByText("2 delivery status rows imported.")).toBeVisible();
});

test("connecting the local sender enables Send emails and updates Delivery", async ({ page }) => {
  let submittedBody: { transport?: string; bundleCsv?: string } = {};
  await page.route("**/__email/health", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ service: "auditable-voting-email-sender", version: 1, transports: ["smtp"], maxRecipients: 1000 }),
    });
  });
  await page.route("**/__email/send", async (route) => {
    submittedBody = route.request().postDataJSON();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        sent: 3,
        skipped: 0,
        failed: 0,
        results: [401, 402, 403].map((master) => ({ master: String(master), ok: true, detail: "sent", ref: `mail-${master}` })),
      }),
    });
  });
  await page.goto("/e2e/resident-email-harness.html");
  const section = page.getByRole("region", { name: "Resident email admission" });
  await importCsv(page);
  await section.getByRole("button", { name: "Use 24 hours" }).click();
  await section.getByRole("button", { name: "Generate admission codes" }).click();
  await expect(section.getByLabel("Code for resident 401", { exact: true })).toBeVisible();
  await expect(section.getByLabel("Email sender", { exact: true })).toHaveValue("");
  await expect(section.getByRole("button", { name: "Send emails", exact: true })).toBeDisabled();
  await section.getByLabel("Email sender", { exact: true }).selectOption("smtp");
  await section.getByRole("button", { name: "Send emails", exact: true }).click();
  await expect(section.getByText("Email delivery: 3 sent, 0 already sent, 0 failed.")).toBeVisible();
  await expect(section.getByRole("table", { name: "Residents" })).toContainText("Sent");
  expect(submittedBody.transport).toBe("smtp");
  expect(submittedBody.bundleCsv).toContain("questionnaire_title");
  expect(submittedBody.bundleCsv).toContain("alice@example.test");
  expect(submittedBody.bundleCsv).toMatch(/[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{10}/);
});

test("loads an exported delivery bundle on the local origin and sends it", async ({ page }) => {
  await page.route("**/__email/health", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ service: "auditable-voting-email-sender", version: 1, transports: ["smtp"], emailLanguages: ["en", "fr", "ta"], maxRecipients: 1000 }),
    });
  });
  let submitted: { transport?: string; bundleCsv?: string; languages?: string[] } = {};
  await page.route("**/__email/send", async (route) => {
    submitted = route.request().postDataJSON();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        sent: 1,
        skipped: 0,
        failed: 0,
        results: [{ master: "401", ok: true, detail: "sent", ref: "mail-401" }],
      }),
    });
  });

  const bundle = [
    "masters_list_number,email,phone,name,code,expires_at,questionnaire_title,vote_url",
    "401,alice@example.test,,Alice,ABCDE12345,2099-01-01T00:00:00.000Z,Resident email admission harness,https://tidley.github.io/auditable-voting/?role=voter&q=resident-email-harness&coordinator=npub1test",
  ].join("\n");
  await page.goto("/e2e/resident-email-harness.html");
  await page.getByLabel("Import resident, delivery results, or exported delivery bundle CSV", { exact: true }).setInputFiles({
    name: "exported-bundle.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(bundle, "utf8"),
  });
  const section = page.getByRole("region", { name: "Resident email admission" });
  await expect(section.getByText("1 recipient", { exact: true })).toBeVisible();
  await expect(section.getByLabel("English", { exact: true })).toBeChecked();
  await section.getByRole("button", { name: "Select all", exact: true }).click();
  await expect(section.getByLabel("Français", { exact: true })).toBeChecked();
  await expect(section.getByLabel("தமிழ்", { exact: true })).toBeChecked();
  await section.getByRole("button", { name: "Copy email · alice@example.test" }).click();
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toContain("Request ballot");
  expect(text).toContain("Demander un bulletin");
  expect(text).toContain("வாக்குச்சீட்டு கோரு");
  await expect(section.getByRole("button", { name: "Generate admission codes" })).toHaveCount(0);
  await expect(section.getByLabel("Email sender", { exact: true })).toHaveValue("");
  await expect(section.getByRole("button", { name: "Send emails", exact: true })).toBeDisabled();
  await section.getByLabel("Email sender", { exact: true }).selectOption("smtp");
  await section.getByRole("button", { name: "Send emails", exact: true }).click();
  await expect(section.getByText("Email delivery: 1 sent, 0 already sent, 0 failed.")).toBeVisible();
  expect(submitted.transport).toBe("smtp");
  expect(submitted.bundleCsv).toBe(bundle);
  expect(submitted.languages).toEqual(["en", "fr", "ta"]);
});

test("sends through a configured remote relay with NIP-98 auth", async ({ page }) => {
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "GET, POST, OPTIONS",
  };
  let submitted: { body?: { electionId?: string; bundleCsv?: string }; authorization?: string } = {};
  await page.route("https://relay.test/**", async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }
    if (request.url().endsWith("/health")) {
      await route.fulfill({
        status: 200,
        headers: { ...cors, "content-type": "application/json" },
        body: JSON.stringify({ service: "auditable-voting-email-relay", version: 1, transports: ["smtp"], maxRecipients: 1000, auth: "nip98" }),
      });
      return;
    }
    if (request.url().endsWith("/send")) {
      submitted = {
        body: request.postDataJSON(),
        authorization: request.headers().authorization,
      };
      await route.fulfill({
        status: 200,
        headers: { ...cors, "content-type": "application/json" },
        body: JSON.stringify({
          sent: 3,
          skipped: 0,
          failed: 0,
          results: [401, 402, 403].map((master) => ({ master: String(master), ok: true, detail: "sent", ref: `relay-${master}` })),
        }),
      });
      return;
    }
    await route.fulfill({ status: 404, headers: cors });
  });

  await page.goto("/e2e/resident-email-harness.html");
  const section = page.getByRole("region", { name: "Resident email admission" });
  await importCsv(page);
  await section.getByRole("button", { name: "Use 24 hours" }).click();
  await section.getByRole("button", { name: "Generate admission codes" }).click();
  await section.getByText("Remote email relay (optional)", { exact: true }).click();
  await section.getByLabel("Remote email relay URL", { exact: true }).fill("https://relay.test");
  await expect(section.getByLabel("Code for resident 401", { exact: true })).toBeVisible();
  await expect(section.getByLabel("Email sender", { exact: true })).toHaveValue("");
  await expect(section.getByRole("button", { name: "Send emails", exact: true })).toBeDisabled();
  await section.getByLabel("Email sender", { exact: true }).selectOption("smtp");
  await section.getByRole("button", { name: "Send emails", exact: true }).click();
  await expect(section.getByText("Email delivery: 3 sent, 0 already sent, 0 failed.")).toBeVisible();
  expect(submitted.body?.electionId).toBe("resident-email-harness");
  expect(submitted.body?.bundleCsv).toContain("alice@example.test");
  expect(submitted.authorization).toMatch(/^Nostr /);
  const signed = JSON.parse(Buffer.from(String(submitted.authorization).slice("Nostr ".length), "base64").toString("utf8"));
  const tag = (name: string) => signed.tags.find((entry: string[]) => entry[0] === name)?.[1];
  expect(signed.kind).toBe(27235);
  expect(tag("method")).toBe("POST");
  expect(tag("u")).toBe("https://relay.test/send");
  expect(tag("payload")).toMatch(/^[0-9a-f]{64}$/);
});
