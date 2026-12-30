# How auditable voting works

Anonymous voting with public verification, using blind credentials and Nostr relays.

Start with the canonical [voting workflow and role tutorials](./voting-workflow.md) for the shipped flowchart, milestones, privacy boundaries and recovery sequences. For a rehearsal, use the [offline demo guide](./demo-guide.md). Start demo opens an isolated sandbox; ordinary app publishing is separate and real.

This is the short, public-facing explanation. For the protocol and implementation detail, see [`docs/technical-protocol-note.md`](./technical-protocol-note.md). For the questionnaire-specific protocol reference, see [`docs/questionnaire-blind-token-protocol.md`](./questionnaire-blind-token-protocol.md). The broader [voting protocol specification](./voting-protocol-specification.md) defines the trust boundaries and the shipped configurable general-invite proof-of-work control, including audit-proxy support in worker 0.1.44 or later.

## Live results

Open **Results** or the public audit link. Both listen for this round over WebSockets. No manual refresh is needed.

```mermaid
flowchart LR
  R[Public relay] -->|Live events| V[Deduplicate and verify]
  R -->|Catch up on open, return or periodic recovery| V
  V -->|Batch| O[Organiser results]
  V -->|Batch| A[Public audit]
```

**Large rounds:** Stagger entry. Export codes before reloading. Keep an encrypted **Backup**. A large register may not fit in one recovery DM. [Test results](live-results-check.md).

Each browser checks ballots independently. Live counts can change. Only a published summary is an official snapshot. A private worker's queued votes appear after release.

## What this system is trying to do

This system separates two things that are usually hard to combine:

1. Eligibility: proving someone is allowed to vote.
2. Privacy: preventing their final vote from being linked back to them.

The organiser can confirm that a voter is allowed to participate, but should not be able to see how they voted.

Observers can independently recompute the result from public data.

## The short version

The organiser follows **Prepare → Guardian → Voters → Results**. Guardian is the setup name for the delegated audit-proxy worker; proxy voting is unchanged. Back/Next buttons only navigate; publishing and invitations remain explicit actions. Title, description and questions stay visible. A non-blank description is required to go live. Questionnaire ID is inside **Questionnaire settings**. Settings, Guardian diagnostics and invitation methods expand on demand. Voter management and results are separate views. Paper-ballot forms keep the save/print and duplicate-batch warnings visible.

Choose Go Live at the bottom of Prepare to open voting and move to Guardian. To look ahead while keeping a draft, choose Next: Guardian, then Preview Guardian. After publishing, select Copy quick start. On Linux x64, Quick start downloads Guardian 0.1.53 from Blossom and checks its SHA-256 before extraction unless you specify a local binary. Run the command on a trusted computer. It contains a private key. Leave Guardian running and keep the tab open for automatic setup. Guardian receives the delegation and the round configuration separately. If the configuration has no relay acknowledgement, keep Guardian running and select Retry configuration. Blue means a relay acknowledged the configuration. Check the terminal for “worker election config applied” to confirm receipt. Green means Guardian reports this round as active. Open Guardian account to copy the key without revealing it. For paper codes, use Guardian 0.1.53 or later, or select Browser only.

1. An organiser admits a voter or confirms that a voter is eligible.
2. The voter requests fresh blind ballot credentials for this questionnaire. Current questionnaires use one internal response group, or two credentials for that group when the voter is marked as a proxy voter; large bundles can be compressed before encryption, while small bundles stay plain JSON.
3. For paper access, open **Voters → Paper ballots**. Print a private sheet for each voter. The QR opens the public questionnaire. If missing, share the link separately. Enter the ten digits, select **Use admission code** and wait for the credential. Only older codes with letters need a master-list number. Submit online. **Vote reference** opens automatically after submission and on return to the completed ballot. The code and three words help you look up the vote. Submitted answers stay locked. Marks on paper do not count. No voter private key is printed. The issuer keeps an election/code hash and lifecycle metadata, not the roster. Older hashes include the master-list number. Neither paper value enters the anonymous vote. Duplicate checks cover only this batch. Never regenerate the roster: old codes still work until used, expired or revoked.
   Paper code and number entry is on the normal Vote page and remains available for correction while an ordinary or paper request is pending. Corrections preserve the request ID and recovery secrets. Only at redemption, the registry adds the bound voter npub as lifecycle metadata; it then admits that voter's applicable credential bundle, never another identity. Paper grants are Main-only unless the organiser explicitly assigns the voter a group. Both issuers enforce that scope before consumption. For paper-only and mixed rounds, the worker scans configured public submissions without a positive expected count and disables count-based close/summary publication while non-revoked paper admissions remain configured, even after admission expiry. The organiser controls closure, avoiding premature completion or double-counting redeemed voters already in the whitelist.
4. The organiser or audit proxy signs the bundle without seeing the final token commitments and returns multi-credential blind signatures plus the public definition hash or event id in one private DM where possible.
5. The voter submits the questionnaire response anonymously; all questions share one proof, like one multi-part question.
6. Anyone can verify that accepted ballots are valid, unique, and correctly tallied.

Paper instructions open in a separate tab as self-contained A4 HTML. Use **Download HTML** to keep the document, or the browser's Print command to print or save as PDF. Each record starts on a new printed sheet. The expiry picker follows the selected theme: input is local time and printed expiry is UTC. Codes display in two groups of five digits, such as **12345-67890**. Older alphanumeric codes remain accepted and may contain letters. Voters enter them in ten boxes with automatic focus advance, backspace/arrow navigation and whole-code paste. The master-list field is only needed for older codes and still accepts longer IDs. Hyphens and spaces are removed before admission hashing. Printed questions keep the editor/results labels, such as **1-A**. The document needs no scripts or external assets. Downloads contain plaintext codes and master-list numbers; keep them private. Reload still discards the app's plaintext print batch.

The app renders in a light theme by default, with a calm dark theme via the sun/moon toggle to the right of **How it works**. The choice is remembered per browser and shared with the offline demo. First visits start light, ignoring the system colour-scheme preference; the protocol behaves identically in both themes.

The demo also shares the app's bundled fonts, palette, panels and controls.
It presents app-like task screens with short hints, not a long tutorial essay;
expand **Help for this step** for the detailed privacy and protocol explanation.
Before the simulated **Go Live**, organisers can edit the pre-filled title and
question wording and add required Yes/No questions. Added answers appear in
released records and results. Reset/reload restores the original sample.

When a signed questionnaire definition pins a private ballot worker and a matching active delegation grants private queueing, the voter sends the ballot only to that worker's signed DM relays. The voter sees **Queued privately** only after a matching encrypted receipt from the pinned worker. If that configuration is missing, invalid, or does not match the active worker, the normal public ballot route remains in use.

## Roles

| Voter | Organiser | Observer |
| --- | --- | --- |
| Gets a credential | Confirms eligibility | Recomputes results |
| Submits anonymously | Issues blind credential | Checks public ballots |
| Keeps private keys local | Publishes round metadata | Detects duplicates |

## What problem it solves

Most online voting systems force an uncomfortable tradeoff:

- either the operator can link voters to votes
- or the public cannot independently verify the result

Auditable Voting separates issuance from submission. The organiser handles eligibility, including an invited-voter roster that can be reused for later questionnaires. Applying that roster publishes one roster-free public announcement for the next questionnaire.

The public questionnaire definition is the source of truth for organiser, voter, observer and audit proxy. Published titles, descriptions, question prompts and option labels remain English strings. Optional sibling `translations` fields contain `LocalisedText` values with `en` and optional `fr` or `ta`. For example, `"title":"Vote","translations":{"title":{"en":"Vote","fr":"Voter"}}` keeps the legacy title readable. The optional description can stay blank. The browser caches the signed text shape without rewriting it. Both hash functions retain the existing sorted-key JSON algorithm on the supplied JSON. Translations remain part of the signature and hash. Legacy hashes stay unchanged. The worker receives the same published definition as the browser.

Voters and observers can choose a language, open How it works and switch themes beside the menu. English is always available. French and Tamil appear when the selected round includes text in those languages. Switching languages preserves answers and conditional rules. Missing, empty or malformed optional translations fall back to the English base. Paper admission remains available, and printouts use English. Some secondary screens and diagnostic messages still use English.

The voter fetches and caches that public definition, then requests and spends fresh blind credentials through a fresh response identity. Current questionnaire builds use one internal response group, or two credentials for proxy voters. Issuances contain only blind signatures plus a definition hash/event ID. Large request and issuance bundles can use compression before NIP-17 encryption. The second proxy credential has a distinct credential index, nullifier and anonymous submission.

The final token commitment appears only in the anonymous public response proof. The organiser and proxy can verify it but cannot match it to the eligible voter who requested the blinded signature. Observers read the public event stream and recompute the count. They cannot admit voters or start the next questionnaire from the private organiser roster.

Before publishing, the organiser makes a bounded query of public relays for an existing definition with the same questionnaire ID. A different definition blocks publication and requires regenerating the ID, while an identical definition signed by the same organiser is recognised as an already-published retry. Observer retains discoverable same-ID definition history for the selected questionnaire and presents an explicit selector with creator identity, definition event ID, publication time, question count, and an initial/original label. Its selected variant controls the displayed questions and proof verification; when no other variants are discoverable, the active definition event is shown. `q`, `coordinator`/`organiser`, and `definition` URL parameters can pin the intended variant.

## What is public vs private

Public:

- questionnaire definitions and round state
- roster-free public questionnaire announcements
- anonymous public ballot submissions
- organiser accept/reject decisions
- published result summaries
- final result-pack URLs, mirror URLs, sizes, and hashes when Blossom fallback packs are published

Private or local:

- voter and organiser signing keys
- the admitted voter roster and internal voter notes
- helpline message contents, sent as NIP-17 gift-wrapped direct messages between voter and organiser identities
- token secrets and blinding factors
- unspent ballot credentials
- browser-local recovery state

## What observers can verify

Observers can independently check:

- which public ballots were accepted
- whether a credential was spent more than once
- whether an invalid-token-proof rejection is contradicted by a locally verified blind-token proof
- whether rejected ballots were rejected for deterministic reasons, with the published reason shown beside invalid rows
- whether the published tally matches the accepted public ballots
- encrypted answer details automatically in Organiser when the local organiser key is available, or in Observer when the matching organiser `nsec` is deliberately entered

Organisers can close an open round under Results → Close & Publish. The Guardian dot only appears when a previously active delegation loses its active status. Results and Observer show accepted ballots separately from provisional answers. If delivery is unconfirmed, choose Retry submission on the same device to resend the saved ballot without another admission code. A relay acknowledgement alone does not establish acceptance. The final public result summary remains the auditable closing record. Results default to a plain, human-readable view — total counts and a per-question demographic breakdown (such as community/country tallies) — with the verifiable re-foldable result hash and downloadable CSV pack kept behind a "Verification pack (auditors)" link for auditors. Both presentations derive from the same published numbers.

## Trust model

The organiser is trusted to decide who may participate.

The organiser should not learn how an eligible voter voted.

The public does not need to trust the organiser's tally, because observers can recompute the result from public events.

The voter must protect their local keys and browser state.

The current grouped-question design is the pragmatic privacy version: one questionnaire response is one anonymous group. Stronger versions that hide individual answers inside a group, prove encrypted tallies, or split one eligibility credential across unlinkable per-question spends would need zero-knowledge or anonymous-credential proofs. Those are specialist cryptographic systems, not a small UI change; they require audited libraries, circuits, browser proving-time checks, and setup-assumption review.

## Run a test vote

1. Open the app as **Organiser**.
2. Invite voters in **Session** if the same people will answer later questionnaires.
3. Create a questionnaire and publish it.
4. Share invite links from **Session**. The General QR/link opens **Vote** directly, creates one fresh browser-local voter identity, consumes its one-time URL signal, reuses that identity on refresh, and requests a ballot automatically; single-use private links are created and labelled in **Voters**, and their enlarged QR opens automatically after creation and stays open while participant status refreshes. New private links put the bearer code only in `#invite_code=...`; on entry the app immediately scrubs `invite_code` and the legacy `code` alias from both the query and fragment, retaining the code only in the current browser history entry. Previously issued query-string links remain accepted. Private links preserve the browser's saved identity. If a private link has already been used, a different local identity sees an already-used state with **Message organiser**, **Open general invite**, and **Back to Join** actions when available; the same local identity can refresh or reopen the link and continue into the questionnaire. **Voters** also includes **Participants**, a searchable roster for private invites, pending access requests, and ballot delivery; pending access rows can be assigned **Ballot** and **Proxy voter** settings before approval. Its state advances from **Ballot requested** to **Ballot received** only when the voter confirms every credential, including proxy-issued ballots. It never shows identity-linked submission or result state. Every participant is carried into later questionnaires until removed. The top questionnaire selector stays visible on **Session** for switching questionnaires, and on **Questionnaire/Start new round** it shows the live active draft or published item as the name and Questionnaire ID change; published questionnaire fields stay visible but read-only. For follow-up questionnaires, use **Start new round** under **Questionnaire**; it generates a fresh Questionnaire ID and, when an invited-voter roster exists, publishes to those rows with one public questionnaire announcement that their Vote page can discover. Without an invited roster it publishes an open round for general, private, paper or email admission. Email and paper contacts and admission codes are not carried between rounds, so reimport the current list and generate fresh codes.
5. Open the invite as **Voter**, wait for ballot access if needed, fill in the questionnaire, and submit. Opening Voter without an invite starts from a neutral **Join** screen instead of restoring old organiser targets; public questionnaire links scope **Messages** to the active organiser only. After ballot receipt, the credential's signed scopes determine which restricted questions are visible even if the voter entered through the general public link. Voter **Messages** opens as a dedicated page while preserving drafted questionnaire answers, can send a private helpline DM to the organiser with Enter, and hides questionnaire-link-only invite DMs from the voter helpline inbox/unread badge. Voter **Settings** shows **Ballot details** while taking part, so request, credential, submission, and timing fields can be checked if something stalls.
6. Open **Observer** and search for the questionnaire ID, organiser identity, Submission/Response ID, or **Submittor identity** short/full to verify the public result stream. Observer keeps one live subscription for the selected questionnaire and uses **Refresh** for an immediate serial backfill. For answered questions, **Next** advances immediately and quietly retries a public provisional event in the background for each applicable credential; if a required answer was missed, **Submit** returns to the earliest incomplete required question while ignoring optional questions. Observer and Organiser show provisional events as muted live chart markers until verified blind-token submissions replace them. If a final summary points to a Blossom CSV result pack because relay detail fetch is incomplete, Observer downloads a mirror only after checking the advertised blob size and SHA-256. Organiser can find received votes in **Voters** -> **Participants**; Observer keeps **Submitted Votes** for audit-side submission filtering and rejected-row diagnostics. Invalid rows show their rejection reason. Organiser results decrypt encrypted answer details automatically when the local organiser key is available; Observer can decrypt them from **Submitted Votes** when the matching organiser `nsec` is supplied.

For a resident email run, the coordinator starts the loopback companion (`npm --prefix web run email:sender`) and uses its local app URL. A contact CSV becomes an editable roster, issues the same ten-digit single-use codes used by paper access, and can send one recipient-specific email through SMTP or cashu.email. Codes are masked until deliberately revealed and identity fields lock after generation. The companion keeps credentials out of the browser, exposes the exact public voter link, admission code, expiry and numbered redemption instructions to each recipient, and uses redacted resume/results files. See the [coordinator runbook](otp-delivery.md). Real provider deliverability and recipient-device redemption require a controlled manual rehearsal; do not infer delivery from mocked tests.

Questionnaires can mix yes/no, multiple-choice, ranked-choice, and free-text questions. Free-text responses are plain unless the organiser requires encrypted responses, in which case encryption is applied automatically. Ranked-choice results are counted as points, with the highest total preferred: first choice gets one point per available option, later choices count down from there, and unranked options get `0` points.

## Current limitations

Create a conditional question with **Add follow-up question** on its yes/no or multiple-choice parent. The editor inserts it immediately after the parent, links it automatically and lets you choose the triggering answer. It inherits the parent's voter group and ballot slot. Changing the follow-up's type keeps the link; **Make standalone** clears it. Existing saved conditions remain editable. Ranked and free-text answers cannot trigger follow-ups.

The editor displays follow-ups inside the parent's card with a slight inset,
labelled **1-A**, **1-B**, and so on. The next standalone question remains **2**.
Deeper follow-ups use labels such as **1-A-A**. Results prefix these labels with **Q**, for example **Q1-A**. The parent link and answer condition
appear first, above the child's number, type and prompt. Answer controls follow
the selected theme, retain keyboard navigation and use native controls in forced-colour mode.
Parent ordering arrows move the whole branch; child arrows reorder
only siblings. Results cards, the results overview and submitted-answer details
use the same labels. Filtering and summary arrival order do not renumber them.
This is presentation numbering, not a change to stored question IDs.

Conditional follow-up questions use an earlier yes/no or multiple-choice answer from the same submitted ballot. For multiple-choice conditions, all specified options must be selected. Single-choice parents use one answer trigger; multi-select parents allow several required options. Voters skip hidden questions, and submissions omit their saved answers. A hidden ancestor cannot reveal a later question through a stale answer. Only visible questions can require an answer. Browser checks and public/private worker checks reject hidden answers and missing visible required answers within the submitted credential coverage. Malformed condition values and answer selections fail validation.

This is experimental software.

Known weak points:

- Organiser invites and worker configuration reference the latest organiser-signed public definition event. Its event ID and exact published JSON hash are used consistently by organiser, voter, and audit proxy; browser-normalised or newer local draft data is not used for that reference.
- Public audit-proxy discovery is scoped to the organiser named by the invite or questionnaire definition. Both the delegation payload and its signed Nostr event author must match that organiser, preventing a delegation from another organiser with the same questionnaire ID from taking over voter routing.
- With an issuer proxy, the voter sends the blinded request only to the proxy and sends receipt acknowledgements back to that issuer. The proxy reports only request receipt and ballot issuance; only the voter reports **Ballot received**, after every credential is present. This is the terminal identity-linked state, so no submission ID, answer, finalisation, or acceptance is attached to the participant. The proxy persists the exact issuance for replay until receipt is confirmed. Public delegations advertise the private-DM relays that the proxy actually reads. The organiser publishes public proxy routing only after the initial private configuration reaches a relay, so general invites cannot route requests to an unconfigured proxy. Blind request, issuance, and recovery traffic uses those configured relays directly and does not use NIP-65 relay discovery.

- Every real deployment needs an explicit threat model and operating procedure before the vote opens, including who can admit voters, when eligibility freezes, how disputes are handled, and what fallback is used if browsers, keys, relays, or the proxy fail.
- Public relay reliability can affect delivery and discovery.
- The client uses tag-filtered, paginated public reads, adaptive NIP-17 mailbox recovery, local-key live request-ack/credential subscriptions, capped foreground DM/mailbox read fanout, consolidated organiser, voter, and observer live questionnaire subscriptions, and a shared relay circuit breaker with browser WebSocket caps, but relay rate limits can still affect busy demonstrations.
- Public provisional per-question response events improve live chart feedback, but they are not authorised votes and carry no blind token. They use the final anonymous ballot identity so newer hints can replace older hints from the same ballot. The audit result still comes from verified blind-token responses plus public accept/reject decisions.
- A worker can use a dedicated hot relay while drip-feeding handled public responses, submission decisions, close events, and summaries to extra public archive relays at a fixed interval. Dynamically added private or delegated relays must complete a bounded readiness check before use. Worker relay publishes, subscriptions, and archive fanout cool down relays that return rate limits, timeouts, `initialized but not ready`, or similar transient failures.
- Eligible deferred blind requests are retried during worker housekeeping, with publication failures isolated per recipient. Voter NIP-17 recovery scans seven days and checks fallback relays for the active request; the vote page explains blocked submission and Main-only scope states. Organisers can define up to 100 named voter groups, assign questions and participants through compact selectors, and preassign a group before creating a single-use or proxy private link/QR code. With an active audit proxy, the organiser publishes the private-code eligibility snapshot successfully before exposing the link; published questionnaires also refuse new private links when the matching browser-local blind-signing key is unavailable. Background worker syncs retain the exact public definition event reference, voters acknowledge only request-and-secret-backed credentials, and multi-credential participants are complete only after every requested issuance is acknowledged.
- Numeric scopes `1`-`3` remain supported for older questionnaires. New questionnaires publish stable voter-group IDs and labels; each credential still carries only Main plus the voter's assigned group rather than the full group registry.
- Final result packs can be mirrored to Blossom as public CSV files. Observer verifies the uploaded blob size and hash before showing rows from that fallback, and the file opens directly in spreadsheet tools with response, submittor, answer, nullifier, token commitment, and blind-token proof columns. CSV cells that could be interpreted as spreadsheet formulas are escaped during export.
- For larger live sessions, such as many rounds or around 100 voters, use the audit proxy/worker for blind issuance and decision publication rather than relying on a single organiser browser tab.
- The audit proxy still follows organiser eligibility: it waits for the organiser's whitelist/private-code config before issuing, fetches the public questionnaire definition from the delegated pointer, and ignores historical organiser definitions replayed by relays unless that election is delegated to this worker. It refuses blind-signing material that does not match the published definition, recovers from stale definition-hash pointers only when the fetched definition's blind-signing key id matches the configured private key, signs credential `allowedScopes`, and delegated blind request bundles are copied to both organiser and proxy so approval can update the proxy without a second voter request. Current questionnaires use one issued credential with scope `0` for Main plus one stable organiser-defined voter-group ID (up to 100 registry entries), or two credentials with the same scopes for voters marked **Proxy voter**; legacy numeric scopes `1`-`3` remain accepted. The worker verifies every submitted answer's `requiredScope` against the signed credential scopes before accepting it. The organiser browser repairs stale local blind-key metadata before publishing and reuses a matching locally stored blind-signing private key for an already-published questionnaire when it can; if no matching private key is available, the organiser must restore the publishing identity/state or start a new vote. Generated proxy accounts exist before automatic delegation begins, quick-start state is isolated by organiser and worker identity, and the worker resets persisted elections if either identity changes. The proxy only scans public submissions for configured questionnaires with a positive expected participant count, verifies public blind-token proofs against the public definition key, rejects duplicate public nullifiers or token commitments, stops scanning once expected accepted completion is reached and no delegated blind request is still waiting for authorisation/configuration, and stays online for later sessions. It accepts plain JSON or compressed request bundles, returns multi-credential issuances in one private DM where possible, compresses large issuance bundles when useful, carries only blind signatures plus a definition hash/event id, never receives final token commitments in request/issuance DMs, and does not create follow-up questionnaires; that remains an organiser action because it depends on the private admitted-voter roster.
- Active worker configuration is delivered only in an organiser-authenticated private DM and includes the questionnaire definition. Each configuration has a monotonically increasing version scoped to its election delegation; workers persist the latest accepted version and reject duplicate or delayed updates. Workers do not subscribe to public delegation or definition history; their remaining public reads are limited to anonymous submissions for elections already configured through that private channel.
- An optional signed `privateWorker` section in the public definition binds a worker `npub`, private-DM relays, a positive batch threshold, and an ISO deadline. The matching worker persists received ballots before receipts, releases at the threshold or deadline in shuffled worker-signed public events, publishes an aggregate batch record, and keeps durable retry state. It reports aggregate progress only. With the matching private-queue delegation, voters route ballots only to the signed private relays.
- Remote browser voting cannot fully prevent coercion, observation of the voter, or compromise of the voter's device. It is suitable for controlled pilots and small organisations only where those residual risks are accepted or mitigated by procedure.
- Metadata still matters: Nostr identities, relay choices, message timing, IP/network paths, and repeated device/browser use can leak more than the encrypted ballot payload does.
- Browser-held secret material needs careful handling.
- Client supply-chain integrity still needs discipline: signed releases, reproducible builds, dependency review, and clear instructions for voters who want to verify the client they are using.
- If threshold trustees are used, the project needs a documented key ceremony, trustee selection policy, backup/recovery procedure, and public record of trustee actions.
- **Backup** creates an encrypted full-state snapshot for the current app namespace. It includes local questionnaire definitions/drafts, invite and roster state, blind-issuance state, responses, relay/proxy settings, and actor state; restoring replaces the current namespace state on the device.
- Account menus, response rows, and backup filenames show a deterministic three-word label from the BIP39 English word list for matching a profile, anonymous response identity, or backup. It is not a BIP39/NIP-06 recovery mnemonic and cannot restore the private key without the `nsec` or backup file.
- Private invite links default to one voter, but the organiser can set a bounded capacity from 1 to 10,000 voters when creating a link. Each distinct claimant receives independent blind credentials; the organiser keeps the claimant list locally while public status publishes only the invite-code hash, aggregate redemption count, and capacity until the link is full.
- **Start demo** on the home screen and **Offline demo sandbox** in the account menu open the standalone sandbox, not the live organiser runtime. Nine deterministic chapters cover all four roles, paper admission, conditional answers, lost receipts, batch release and simulated recovery. It uses no identities, stored election data, relay/worker connections or payments. Only `av-theme` is shared with the live app; theme persists while reset/reload starts the election over. It runs without connectivity after its assets load; a cold offline start requires a locally served build. Cryptography, disk durability and live transport are not tested. Resident email admission in the live app uses paper-compatible credentials and coordinator-side delivery, but its real provider/recipient path still needs deployment-specific rehearsal; reusable signed grants remain planned.
- If the organiser changes an answer-bearing question's required scope after credentials exist, voters need a fresh scoped credential.
- The built-in **Messages** view needs a local `nsec` identity to unwrap and send helpline DMs; signer-only sessions should use their external signer or restore a local identity until signer-side NIP-17 wrapping is supported in-app.
- The cryptographic design needs external review before production use.
- Large multi-organiser runs are not yet reliable on the current public relay set.

## Technical details

The technical note covers Nostr event flow, NIP-17 private messages, RSABSSA blind credentials, duplicate-spend handling, audit-proxy delegation, relay behaviour, and current implementation limits.

See [`docs/technical-protocol-note.md`](./technical-protocol-note.md).
