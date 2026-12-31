# Resident email admission runbook

## Scope and trust boundary

The coordinator can import resident contacts, issue the existing ten-digit
single-use admission codes used by paper access, and deliver those exact codes by
email. This is a delivery integration, not a second OTP protocol.

The hosted/static page cannot hold email credentials. The intended coordinator
flow uses a loopback-only local companion:

1. Start it with `npm --prefix web run email:sender`.
2. Open the local coordinator URL it prints.
3. In **Resident email admission**, select a sender and choose **Send emails**.

The companion serves the app and sender API on the same `127.0.0.1` origin.
SMTP or cashu.email credentials remain in the companion process. The public
GitHub Pages build keeps a sensitive CSV **Export codes** fallback and the standalone
CLI remains available.

The email provider can see each recipient address and message. No contact list
is uploaded to Nostr. Real email delivery and provider-specific deliverability
still need a controlled-inbox test; printed/manual distribution remains the
fallback.

For a standalone operator guide covering deployment, SMTP credentials, DNS, the
public voter-link limitation, Guardian/worker issuance and troubleshooting, see
[email admission deployment and use](email-admission-deployment.md).

## Start the local sender

Install/build first, or let the npm script build automatically. Copy
`.env.example` to `.env` (ignored by Git) and fill only the transport you will
use:

```bash
npm --prefix web run email:sender
```

The launcher loads the optional repository-root `.env`. You can also export the
same variables explicitly in the terminal that starts it. For example, SMTP:

```bash
export SMTP_HOST='smtp.example.org'
export SMTP_PORT='587'
export SMTP_USER='coordinator@example.org'
export SMTP_PASS='replace-with-an-app-password'
export SMTP_FROM='coordinator@example.org'
npm --prefix web run email:sender
```

The companion binds only to loopback by default and prints a URL such as
`http://127.0.0.1:4319/dashboard.html?role=coordinator`. The UI detects the
available transports. Select one explicitly for each batch. Credentials remain on the sender.

### Strato relay for orangesync.tech

For `@orangesync.tech` delivery, use Strato's submission server. The full
credential-storage, rotation and troubleshooting guide is in
[Strato email credential setup](strato-email-setup.md).

Settings:

```dotenv
SMTP_HOST=smtp.strato.de
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=vote@orangesync.tech
SMTP_FROM=vote@orangesync.tech
```

The mailbox password should not live in `.env`. Store it in the Hermes trust
root and start the companion with the launcher:

```bash
cd ~/hermes-trust-root
make secret-put NAME=strato-smtp   # field: password

cd /home/c08rad0r/repos/auditable-voting-email
scripts/run-email-sender-strato.sh
```

The launcher reads `$STRATO_SMTP_SOPS_FILE` (default
`$HOME/.hermes/trust-root/sops/strato-smtp.enc.yaml`, field `password`) and
keeps the value only in the companion process. It also accepts `SMTP_PASS`
directly or a mode-0600 file via `$STRATO_SMTP_PASS_FILE`, and refuses insecure
file modes. `SOPS_AGE_KEY_FILE` defaults to
`$HOME/.hermes/keys/fleet-age.key`.

Two preflight modes avoid starting the companion:

```bash
# Verify SMTP AUTH only.
STRATO_CHECK_ONLY=1 scripts/run-email-sender-strato.sh

# Verify AUTH and send one plain delivery-test message.
STRATO_TEST_TO=you@example.com scripts/run-email-sender-strato.sh
```

The test message is separate from the admission-email flow; it verifies the
mailbox credentials and domain authentication before sending to residents.

Before a live send, the domain must publish Strato's current mail records:

- `MX 5 smtp.rzone.de` — the old `mx01/mx02.strato.de` targets are NXDOMAIN.
- `TXT v=spf1 include:_spf.strato.com ~all`
- `CNAME strato-dkim-0002._domainkey` → `strato-dkim-0002._domainkey.rzone.de`
- `CNAME strato-dkim-0003._domainkey` → `strato-dkim-0003._domainkey.rzone.de`
- `TXT _dmarc v=DMARC1; p=none; pct=100`

These are managed by `~/tik-work/ansible/roles/cloudflare_email_dns` and
`playbooks/56-email-dns.yml`. A catch-all address does not provide SMTP login
credentials; a real mailbox is still required.

Strato does not publish sending limits. A new mailbox is limited more strictly,
so warm it up with a controlled pilot and watch for throttling. Verify
`spf=pass`, `dkim=pass` with `d=orangesync.tech`, and `dmarc=pass` in the
received headers before sending to residents.

Use that local URL as the coordinator origin from the start of the election.
Browser keys, the questionnaire draft and local participant state are scoped to
the origin. The hosted GitHub Pages app does not share storage with
`127.0.0.1`; to move an existing run, use its encrypted **Backup** download and
**Restore** it in the local app. During development, the Vite dev server proxies
`/__email` to the companion, so an existing localhost dev session can keep its
state while sending.

Start both processes in the right order with the bundled launcher. It starts the
companion, waits for `/__email/health`, then starts Vite on
`127.0.0.1:5174` (extra arguments are forwarded to Vite):

```bash
npm --prefix web run email:dev
```

Starting Vite first is the common cause of a send-time `502 Bad Gateway`: the UI
can load before the companion is listening, or the proxy can hold a socket to a
sender that has since restarted. `email:dev` removes the ordering race; the
dev proxy also opens a fresh loopback connection per request and the companion
keeps upstream sockets alive longer than the proxy's idle window.

For cashu.email, set `NOMAIN_NSEC` and provide one unused 100-sat token per
pending recipient via `CASHU_TOKENS_FILE` (one per line) or one
`CASHU_TOKEN` for a single-recipient test. Optional settings are listed in
`.env.example`.

The local-sender health endpoint exposes only the configured transport names,
not addresses, hosts or credentials. Requests from non-loopback hosts/origins
are rejected, JSON bodies are size-limited, and one batch can be in flight at a
time.

### Troubleshooting delivery

- **`502 Bad Gateway` on Send emails** — the Vite dev proxy could not reach the
  companion, or the companion reported a transport failure. Start both with
  `npm --prefix web run email:dev` (sender first), or restart the companion and
  retry. The companion returns `400` for an invalid bundle, `409` for a ledger
  conflict and `502` for a transport/upstream failure; the UI shows the returned
  error instead of retrying an application error. The UI re-checks
  `/__email/health` before posting and retries a proxy-level 502 once; the ledger
  skips recipients that were already sent, so retrying the same bundle does not
  double-send. A single 502 can also occur immediately after a companion restart
  while the old proxy socket is still in flight; reload the page and retry. The
  ledger is read at the start of each batch, so a row still marked **Not sent**
  has no ledger entry and a retry is safe.
- **“Local sender not connected”** — start the companion and use the local URL it
  prints. The public GitHub Pages origin cannot call a separate local process.
- **“no SMTP or cashu.email credentials configured”** — stop the companion, set
  the variables in `.env` or the environment, and restart it.
- **`Failed` in Delivery** — read the safe reason in the table. Authentication and
  connection failures stop the batch; a hard recipient rejection is recorded per
  row.
- **Provider accepted but no inbox message** — check spam/junk and the exact
  recipient, then inspect the provider's outbound log. Acceptance only proves the
  provider took the message, not inbox placement. Do not blindly resend; the
  status may be unknown.
- Provider HTTP failures surface a sanitised short reason/hint when available;
  recipient addresses, cashu tokens and nsec values are redacted from results and
  ledger detail.
- **A downloaded bundle was lost after reload** — do not silently generate a
  second batch. Earlier admissions may still be valid; follow the election's
  revocation/recovery procedure.

## Prepare admissions

1. Open the matching published questionnaire in Organiser. Its issuer runtime and
   public voter link must be available; keep the browser or delegated worker
   online to issue credentials.
2. In **Voters**, expand **Resident email admission**.
3. Select **Import** and choose one all-or-nothing resident CSV (there is one
   import control, not separate roster/results uploads):

   ```csv
   masters_list_number,email,phone,name
   101,alice@example.org,5550101,Alice Archer
   102,bob@example.org,5550102,Bob Baker
   ```

   Master-list numbers must be unique positive integers. Every row needs a valid
   email address. `phone` and `name` are optional. The parser neutralises text
   cells that could be interpreted as spreadsheet formulae.

4. Review or edit the imported roster directly in the table. **Add row** and
   **Remove** cover any records not present in the file. **Export** at this
   stage downloads the resident contact CSV.
5. Check the prefilled expiry. Choose **Use 24 hours** to reset it or use
   the date picker to choose another local expiry.
6. Select **Generate admission codes**. The app generates ten-digit
   numeric admission codes using `createPaperBallotAdmissionSheet()` and registers their
   election/code admission hashes with the existing issuer runtime and
   worker configuration. Roster identity fields lock after generation. Codes
   remain masked until **Reveal** is selected for an individual resident.
   **Copy** attempts a clipboard copy and reports if browser clipboard access is
   unavailable.
7. Under **Email languages**, the organiser’s language is selected by default. Choose any combination of English, French and Tamil or **Select all**. Each person gets one message. The first selected language sets the subject. Choose languages on the device you send or copy from. Importing an invitation file opens the recipient list with its existing codes. Email sender starts at “-”. Choose a sender such as SMTP2GO (temporary) where available, or use Copy email for one person. The CLI accepts `--languages fr,ta` or `--languages en,fr,ta` and defaults to English. Update the local sender or relay before using translated emails. The CSV and delivery ledger are unchanged.

   With the local companion connected, choose **SMTP mailbox** or
   **cashu.email** and select **Send emails**. The companion sends one message
   per resident and the **Delivery** column updates automatically. Each email
   includes a private link with the code in its fragment, title, UTC expiry and
   instructions. **Copy email** copies just one invitation. Manual delivery
   leaves the batch ledger unchanged. Avoid sending twice.
8. If direct sending is unavailable, select **Export codes** to download the sensitive
   bundle and use the CLI fallback below. Its columns are:

   ```csv
   masters_list_number,email,phone,name,code,expires_at,questionnaire_title,vote_url
   ```

   The exported CSV link contains the normal public questionnaire parameters, never an
   admission code or private invite bearer code. The CSV itself contains
   plaintext codes and contact details: store it securely, do not commit it, and
   delete it after use.
9. Delivery results imported through the same **Import** control also update the
   visible **Delivery** column by master-list number. Results carry no codes or
   email addresses.

Plaintext batch codes are not retained after reload. Issued admission hashes and
expiry/redemption state remain valid. The app cannot reconstruct a plaintext
batch, or automatically revoke/reissue it by roster number. Do not generate a
replacement batch merely because an export was lost: previously generated
admissions can remain active. Follow the election's explicit revocation/recovery
procedure or start a new questionnaire instead.

## Local same-machine happy path

This mode intentionally uses localhost links. Recipients must use a separate
browser profile on the same machine; it is not a public deployment.

1. Run a local SMTP capture inbox such as Mailpit:

   ```bash
   GOBIN=/tmp/av-bin go install github.com/axllent/mailpit@latest
   /tmp/av-bin/mailpit
   ```

   Its SMTP endpoint defaults to `127.0.0.1:1025`; its inbox is
   `http://127.0.0.1:8025`.

2. Configure an ignored repository-root `.env`:

   ```dotenv
   SMTP_HOST=127.0.0.1
   SMTP_PORT=1025
   SMTP_SECURE=false
   SMTP_FROM=vote@localhost
   ```

3. Start the companion:

   ```bash
   npm --prefix web run email:sender
   ```

4. Publish/open the questionnaire and reload the UI. Import a controlled test
   resident, generate a code, select **SMTP mailbox**, and click **Send emails**.
   The captured message appears in Mailpit.

5. Open the message and voter link in a private browser profile. The email link
   omits `request_ballot=1`. Select **Request ballot** without entering a code.
   Confirm that the fragment disappears and a mail preview cannot redeem it.

For local Cashu testing, the opt-in fixture mints one testnut token without
printing it:

```bash
LIVE_ALLOW=1 PATH=/path/to/nutshell/bin:$PATH \
  node scripts/test/mint-testnut-ecash.mjs --out /tmp/testnut-token.txt
```

Point `CASHU_TOKENS_FILE` at that file and add an ephemeral sender key in
`NOMAIN_NSEC`. Never commit these values.

**Known provider issue (16 November 2026):** cashu.email rejected both the
standard CBOR V4 `cashuB` token emitted by current Nutshell and an equivalent
JSON encoding, reporting `cashu token decode failed ... malformed or unsupported
version` before any send. The same testnut token was valid against the mint.
SMTP delivered correctly, so SMTP remains the working local happy path. Follow
[issue #44](https://github.com/tidley/auditable-voting/issues/44) and current
provider releases before advertising cashu.email as operational.

Delete `.env`, the token file and any sender key after testing.

## Recipient email

The companion sends one recipient-specific text and HTML message. Its content is
equivalent to:

```text
Subject: Voting access code for <questionnaire title>

Hello <resident name>,

You are invited to take part in "<questionnaire title>".

Open this link on your device and select Request ballot
<private voter link>

Wait for your ballot, answer the questions and submit. Keep your vote reference.

This link expires at <readable date and time> UTC.
It is single-use and only grants access. It is not included in your anonymous ballot.
Do not forward this email.

If the link has expired or does not work, contact the organiser using the
contact details you were given separately.
```

The HTML message uses a clickable link. The fragment contains the admission
code. Protect the entire link, including in mail archives and clipboard history.

## Delivery readiness

The admission panel keeps **Send emails** disabled in these cases.

- No sender is selected, the sender lacks the requested languages or the batch exceeds its limit.
- A remote sender needs an organiser signer.

- Guardian mode has no active delegation;
- the Guardian has no fresh heartbeat;
- the election summary still routes to a Guardian while Browser only is selected;
- the voter link is a loopback URL and **This is a same-machine test** is not
  checked;
- the local companion or relay is unreachable.

For Browser only, keep the coordinator tab open. For Guardian, open Guardian →
Connection details and confirm a recent heartbeat. The gate is a safety check,
not a security boundary; the CLI/export fallback remains available.

Guardian is opt-in. New rounds default to Browser only and do not inherit a
previous delegation. A NIP-46 signer can revoke or reset the Guardian; if a
public revocation cannot be published, the local issuer is still reset to
Browser only and the UI reports the failure. Opening the Guardian step from the
step navigation does not change the issuer mode; only the explicit Guardian
setup or reset actions do. When a credential arrives, the voter status changes
to “Ballot credential received.” instead of remaining on “pending receipt”.

Issuer mode is stored per election, so it survives moving between Prepare,
Guardian and Voters. Selecting **Browser only** clears the stored delegation
and summary instead of only changing the visible dropdown. When the gate is red
it also offers **Switch to Browser only**, which performs the same local reset
and refreshes the Voters panel without discarding generated plaintext codes.

Guardian heartbeats are read with the coordinator signer when no local nsec is
available. If the signer does not support NIP-44 decryption, Connection details
says so explicitly; use Browser only or a local nsec for that round.

## Sending an exported bundle from a hosted page

On the hosted organiser page, choose **Export codes** before reloading.
Keep Guardian or the original organiser tab running. On the computer running
the local companion, open its organiser page and import the file.

![Review the recipients. Sending stays disabled until you choose a sender.](../web/public/images/screenshots/invitations.png)

**Change file** opens the file picker and resets the sender when a new file loads.
**File and voter link** shows the original questionnaire URL and lets you export
the bundle again. The registered codes stay valid until use, expiry or revocation.
Do not generate another batch for the same people.

Select the languages and choose **Email sender**. This example shows a configured
local test account. Check the recipient list before choosing **Send emails**.

![A configured SMTP2GO test account is selected. Each person gets one message in the three selected languages.](../web/public/images/screenshots/sender.png)

For one person, **Copy email** works without a sender. Paste into a private
message to that person only. Manual delivery is absent from the sender ledger.

## CLI fallback

The local UI uses the same delivery code as `scripts/otp-send-email.mjs`. Use the
CLI when direct sending is unavailable or when an operator needs a manual
dry-run/resume.

```bash
node scripts/otp-send-email.mjs \
  --transport smtp \
  --csv resident-admission-emails-QUESTIONNAIRE.csv \
  --ledger admission-send-ledger.json \
  --results admission-results.csv \
  --dry-run
```

A dry run validates every row and email body but writes no send ledger and labels
its results **dry-run (not sent)**. It must not be used as delivery evidence.

For SMTP live sending, export `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`,
`SMTP_USER`, `SMTP_PASS` and `SMTP_FROM`, then run without `--dry-run` and with
`--transport smtp`. The sender opens one message per recipient; recipients are
never combined into a `Bcc` list.

For cashu.email live sending, set `NOMAIN_NSEC` and supply one unused 100-sat
token per pending recipient via `CASHU_TOKENS_FILE`, then use
`--transport cashu`. A single-recipient test can use `CASHU_TOKEN`. The service
charges 100 sats per email and may impose a daily cap. See the current provider
documentation for service availability, receipts and privacy terms.

cashu.email batches also enforce a local 100-sends-per-UTC-day allowance from
successful ledger entries. Batches stop at the remaining allowance, report
not-attempted recipients rather than pretending they failed, and show the sats
cost plus cap usage. SMTP is not subject to this account cap. The provider's own
429 remains authoritative if its accounting differs.

Quote-based payment (`POST /api/send/quote`, `paidQuoteId`) is not implemented in
this revision; it is tracked as a focused follow-up in
[issue #44](https://github.com/tidley/auditable-voting/issues/44).

Before each transport request, the sender writes a pending ledger entry. If the
process stops before a confirmed result, the next run refuses automatic resend
for that recipient even if no error was caught. Check delivery, then use
`--retry-unknown` deliberately and provide a fresh cashu payment token if
applicable. Definite provider rejections are recorded as failed and may be
retried normally.

Each email contains the recipient name when available (otherwise “Resident”),
master-list number, formatted code, human-readable UTC expiry, public voter link
and numbered instructions. The sender rejects malformed bundles, expired codes,
code-bearing URLs, duplicate residents and mismatched bundle scopes before
sending. It authenticates/preflights once per run and stops on authentication,
payment or uncertain-transport failures rather than claiming successful delivery.
Already successful ledger entries are skipped. Only hashes of attempted payment
tokens are retained so a partial-send resume does not reuse earlier tokens.

If delivery is **unknown**, verify through the provider/recipient before trying
again. `--retry-unknown` is an explicit operator decision, not automatic
protection against a duplicate email. If a resident may already have redeemed a
code, do not generate or send a replacement merely to solve a delivery problem.

## Delivery results and privacy

Import `admission-results.csv` through the same **Import** action. Results are
matched by master-list number and update the roster's **Delivery** column; the
CSV contains `mastersListNumber,ok,detail,ref`, not codes, email addresses, payment tokens,
session cookies or sender secrets. The resumable ledger is likewise redacted.
Provider-visible recipient/message data is inherently not private from the email
provider; console/network logs, error-reporting systems and the user's own MTA
must still be reviewed before a real cohort is contacted.

The voter opens the link on their own device, enters the admission code, and
waits for a fresh blind ballot credential. Only older alphanumeric codes also ask
for the master-list number. The existing
issuer checks election, expiry, admission state and voter binding. Code, contact
and master-list details do not enter the anonymous ballot. Organiser/receiver
state may link admission to the requesting voter identity, but acceptance and
ballot answers must remain separate from the resident contact record.

### Test recipient checklist

Use fictional roster data and controlled inboxes:

- wrong number/code is rejected without admitting the voter;
- correct code on a separate browser/device receives a blind credential;
- wrong code followed by correct retry does not create a second credential;
- an expired code is refused;
- a redeemed code cannot admit a different voter;
- public questionnaire responses and result packs contain no email/name,
  master-list number or admission code;
- sent emails, result CSVs and ledgers contain no unexpected contact leakage;
- after a simulated interruption resume skips delivered recipients and does not
  reuse spent payment tokens.

## Tests

No production secrets or real delivery are needed for the offline suites:

```bash
node --test scripts/test/otp-send-email.test.mjs scripts/test/email-sender.test.mjs
cd web
npx vitest run src/otpDelivery/DeliveryPanel.test.tsx src/otpDelivery/csv.test.ts
npx playwright test e2e/delivery-smoke.spec.ts e2e/ballot-print-smoke.spec.ts e2e/email-admission-happy-path.spec.ts
```

The sender suite includes injected SMTP and mocked cashu.email transports,
exact-code guidance, resume/partial-failure behaviour and redaction checks. The
companion suite verifies loopback Host/Origin rejection, health-output redaction,
static serving, validated same-origin send batches and safe error responses.
Component/browser harnesses verify code generation, the single Import/edit/export
table and the Send UI against a mocked loopback response.

`e2e/email-admission-happy-path.spec.ts` additionally runs the real coordinator
and voter runtimes against a deterministic in-memory Nostr relay and an
intercepted email companion. It publishes a Browser-only questionnaire,
generates and sends an admission email, asserts the real email template, uses
the extracted code in a separate voter context, receives the blind credential,
submits an answer and checks that the coordinator records the response. A real
controlled-inbox batch and separate-device redemption remain manual acceptance
steps.

The opt-in provider smoke remains separate and never runs on pull requests:
`.github/workflows/email-smoke.yml` contains its schedule, credentials boundary
and single-send safeguards.

To send exactly one real test through the same admission-email path, set
`LIVE_ALLOW=1`, `TEST_TRANSPORT=smtp` or `cashu`, `TEST_RECIPIENT`, and that
transport's credentials, then run:

```bash
node --test scripts/test/live-email-delivery.test.mjs
```

The provider accepting the message is not proof of inbox delivery. Confirm the
message, code and link in a controlled mailbox before onboarding residents.
