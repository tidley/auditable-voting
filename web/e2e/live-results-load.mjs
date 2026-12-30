// Node 24, after building web/. Only the two observers run in Chromium.
// Inject pre-issued, signed ballots into a loopback relay, never into a real election.
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { extname, resolve, sep } from "node:path";
import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { InMemoryNostrRelay } from "./nostr-relay-shim.ts";

const require = createRequire(import.meta.url);
const { chromium, expect } = require("@playwright/test");
const { wsServer: WebSocketServer } = require("playwright-core/lib/utilsBundle");
const { generateSecretKey, getPublicKey, nip19, finalizeEvent } = require("nostr-tools");
const dist = resolve(process.argv[2] ?? "dist");
const types = { ".wasm": "application/wasm", ".js": "text/javascript", ".css": "text/css",
  ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png", ".html": "text/html" };
const server = createServer((req, res) => {
  try {
    const file = resolve(dist, "." + new URL(req.url, "http://localhost").pathname);
    if (!file.startsWith(dist + sep) || !types[extname(file)]) throw Error("Unknown asset");
    const data = readFileSync(file);
    res.writeHead(200, { "Content-Type": types[extname(file)],
      "Content-Security-Policy": "connect-src 'self' ws://127.0.0.1:*" });
    res.end(data);
  } catch { res.writeHead(404); res.end(); }
});
const browser = await chromium.launch();
await new Promise(ok => server.listen(0, "127.0.0.1", ok));
const baseURL = "http://127.0.0.1:" + server.address().port;
const relay = new InMemoryNostrRelay();
const hub = new WebSocketServer({ server });
const counts = { organiser: 0, auditor: 0 };
let definition;
hub.on("connection", (socket, request) => {
  const role = request.url.slice(1);
  if (request.headers.origin !== baseURL || !Object.hasOwn(counts, role)) return socket.close();
  const connection = relay.connect(message => socket.send(message));
  socket.on("close", () => relay.disconnect(connection));
  socket.on("message", raw => {
    const [op, event] = JSON.parse(String(raw));
    if (op === "REQ") counts[role]++;
    if (op === "EVENT" && event.kind === 6420) definition = { ...JSON.parse(event.content), eid: event.id };
    relay.receive(connection, raw);
  });
});

async function observer(role) {
  const page = await browser.newPage({ baseURL });
  page.on("pageerror", error => console.error(role, error.message.slice(0, 160)));
  await page.addInitScript(url => {
    window.WebSocket = class extends WebSocket { constructor() { super(url); } };
  }, baseURL.replace("http:", "ws:") + "/" + role);
  return page;
}

// Use only this disposable organiser's generated test key, inside its browser.
// The app still verifies the proofs and Nostr event signatures itself.
function installFixtureIssuer() {
  const gen = crypto.subtle.generateKey.bind(crypto.subtle);
  const pairs = [];
  crypto.subtle.generateKey = async (...args) => {
    const pair = await gen(...args);
    if (pair.privateKey?.algorithm.name === "RSA-PSS") pairs.push(pair);
    return pair;
  };
  window.fixtureProofs = async ({ n, q, tokens }) => {
    for (const pair of pairs) {
      if ((await crypto.subtle.exportKey("jwk", pair.publicKey)).n !== n) continue;
      return Promise.all(tokens.map(async token => {
        const message = JSON.stringify({ questionnaire_id: q, response_mode: "blind_token",
          schema_version: 1, token_secret_commitment: token });
        const bytes = await crypto.subtle.sign({ name: "RSA-PSS", saltLength: 48 },
          pair.privateKey, new TextEncoder().encode(message));
        return Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2, "0")).join("");
      }));
    }
    throw Error("Missing fixture key");
  };
}

function digest(value) { return createHash("sha256").update(value).digest("hex"); }
function ballot(tokenCommitment, signature, value) {
  const questionnaireId = definition.questionnaireId;
  const key = generateSecretKey();
  const now = Math.floor(Date.now() / 1000);
  const tokenNullifier = digest(JSON.stringify({ domain: "auditable-voting/questionnaire-nullifier/v1",
    questionnaire_id: questionnaireId, token_secret: tokenCommitment }));
  const content = JSON.stringify({ schemaVersion: 1, eventType: "questionnaire_response_blind",
    questionnaireId, responseId: crypto.randomUUID(), submittedAt: now,
    authorPubkey: nip19.npubEncode(getPublicKey(key)), tokenNullifier,
    tokenProof: { tokenCommitment, questionnaireId, signature },
    answers: [{ questionId: definition.questions[0].questionId, answerType: "yes_no", value }] });
  return finalizeEvent({ kind: 6424, created_at: now, content, tags: [
    ["t", "questionnaire_response_blind"], ["q", questionnaireId], ["questionnaire", questionnaireId],
    ["schema", "1"], ["etype", "questionnaire_response_blind"], ["nullifier", tokenNullifier],
  ] }, key);
}

async function waitForCount(page, target, sent) {
  await page.waitForFunction(t => document.body.innerText.includes(`Accepted: ${t} (`)
    || document.body.innerText.includes(`${t}/${t} accepted (`), target, { timeout: 20000, polling: 40 });
  return Date.now() - sent;
}

try {
  const org = await observer("organiser");
  const audit = await observer("auditor");
  await org.addInitScript(installFixtureIssuer);
  await org.goto("/dashboard.html?role=coordinator");
  await expect(org.getByLabel("Title", { exact: true })).toBeVisible();
  await org.getByLabel("Title", { exact: true }).fill("Offline load check");
  await org.getByLabel("Description", { exact: true }).fill("Test only");
  await org.getByLabel("Question 1 prompt", { exact: true }).fill("Proceed?");
  const goLive = org.getByRole("button", { name: "Go Live", exact: true });
  await expect(goLive).toBeEnabled({timeout: 10000});
  await goLive.click();
  await expect(org.getByRole("tabpanel", { name: "Guardian" })).toBeVisible({ timeout: 45000 });
  await org.getByRole("navigation", { name: "Questionnaire navigation" })
    .getByRole("button", { name: "Results", exact: true }).click();
  const q = definition.questionnaireId;
  await audit.goto("/dashboard.html?" + new URLSearchParams({ role: "auditor", questionnaire: q,
    coordinator: definition.coordinatorPubkey, definition: definition.eid }));
  const tokens = Array.from({ length: 1000 }, () => digest(crypto.randomUUID()));
  const signatures = await org.evaluate(opts => window.fixtureProofs(opts),
    { n: definition.blindSigningPublicKey.jwk.n, q, tokens });
  const sender = relay.connect(() => {});
  await Promise.all([org, audit].map(p => waitForCount(p, 0, Date.now())));
  let i = 0;
  for (const target of [3, 100, 500, 1000]) {
    counts.organiser = counts.auditor = 0;
    const start = Date.now();
    for (; i < target; i++) {
      if (i && i % 10 === 0) await sleep(40);
      const event = ballot(tokens[i], signatures[i], i % 2 === 0);
      relay.receive(sender, JSON.stringify(["EVENT", event]));
    }
    const sent = Date.now();
    const [organiserMs, auditorMs] = await Promise.all([org, audit].map(p => waitForCount(p, target, sent)));
    console.log(JSON.stringify({ target, streamMs: sent - start, organiserMs, auditorMs, requests: counts }));
  }
  async function checkTallies(page) {
    const bars = page.locator(".simple-auditor-option-bar-label");
    await expect(bars.filter({ hasText: "Yes" }).first()).toContainText("50% (500)");
    await expect(bars.filter({ hasText: "No" }).first()).toContainText("50% (500)");
  }
  await Promise.all([org, audit].map(checkTallies));
  const reload = Date.now();
  await audit.reload();
  const auditorMs = await waitForCount(audit, 1000, reload);
  await checkTallies(audit);
  console.log(JSON.stringify({ recovered: 1000, auditorMs, yes: 500, no: 500 }));
} finally {
  await browser.close();
  hub.close();
  server.close();
}
