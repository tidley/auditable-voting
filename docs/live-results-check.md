# Live results: browser and relay checks

27 December 2026 · baseline `08bff74` · local Chromium, organiser in Browser only mode, independent public auditor. Diagnostic Vite build using existing WASM packages, not a clean release build. No real voters, email deliveries or live elections.

## Paper handoff · 29 December 2026

Local Chromium, fresh organiser, voter and auditor contexts. The locally served diagnostic bundle used an intercepted HTTPS test origin so the print link was scannable. No real roster, phones, printers or email. TypeScript and nine targeted suites passed (129 tests). NGit trigger: `8962c3c47627d0fe666debfed0ca22bcc77179187a35ef3ecde7c53f3a9709ac`.

- **Public relays, one synthetic vote.** Render A4, rasterise at 120 dpi, decode the QR offline, then open that exact URL in the voter context. Type the printed digits and choose **Use admission code**. The ballot became available after 7,773 ms. From Submit, the receipt appeared at 91 ms. The organiser and auditor received the final event at 684 and 682 ms, respectively. Accepted counts appeared at 920 and 901 ms (40 ms sampling). Both showed Yes 100% (1). The organiser stored one redemption. `relay.primal.net` and `relay.nostr.net` acknowledged the final ballot. Single observation, not a service guarantee.
- **Local relay only.** Two distinct codes, one per A4 page. Both scans yielded the same public link with only `role`, `q` and `coordinator`. The saved HTML reopened offline with the same codes. A mistyped code followed by correction in the same browser produced one redemption, one accepted vote and one unused code. Checked 320 and 375 px layouts, older-code entry, invalid paste and switching back to numeric entry.
- **Print volume, local only.** 1,000 unique codes in 426 ms from Generate to the print link. Opening and inspecting the 1,000 worksheets took another 695 ms. A single QR path was reused. This measures document preparation, not printing, network recovery or 1,000 simultaneous admissions.

## Results path

Run `node web/e2e/live-results-load.mjs web/dist` from the repository root after building the web app (Node 24, Playwright Chromium). It routes all relay sockets to loopback. This fixture injects signed final responses with pre-issued proofs for a single Yes/No question. It does **not** simulate 1,000 simultaneous admissions. Each delay runs from injecting the last event in a group to observing the accepted count on screen (40 ms sampling).

| Accepted ballots | Organiser | Auditor |
| ---: | ---: | ---: |
| 3 | 181 ms | 129 ms |
| 100 | 165 ms | 333 ms |
| 500 | 861 ms | 335 ms |
| 1000 | 148 ms | 191 ms |

Both totals and both splits matched: 500 Yes, 500 No. A cold auditor reload recovered all 1,000 in 3.374 s. This covers ordinary pagination, not relays that silently cap a single second of traffic below the number of ballots in that second.

In a separate three-ballot comparison, count relay `REQ` frames from the first injection until two seconds after the last. On main, the organiser showed 0/3 and the auditor 3/3. The revised pages both showed 3/3. Auditor requests fell from 1,325 to 27; organiser requests stayed at 102. These include unrelated startup work and fan-out across simulated relay endpoints. Single observations, not percentiles.

## Public relay check

A loopback server served the app. Only the email sender was simulated. A fresh voter opened the generated link, entered the code, chose Yes and submitted. The published round was labelled as a synthetic check. No automatic relay authentication was added.

| Milestone | Time from Submit |
| --- | ---: |
| Receipt heading | 84 ms |
| Final ballot sent (kind 6424) | 396 ms |
| Final ballot received by organiser / auditor | 797 / 804 ms |
| Accepted on organiser / auditor | 860 / 1,230 ms |

Both showed Yes 100% (1). Receipt display alone does not prove delivery. Code entry through selecting the answer and opening Results took 8.826 s. Of 108 outgoing event frames across the whole journey, 39 received negative acknowledgements. These are relay copies, not 39 lost ballots. Setup and recovery remain expensive: the organiser, auditor and voter sent 521, 128 and 157 `REQ` frames respectively in this run.

Two earlier direct encrypted DM probes per replacement inbox, from send to live receipt on connected sockets: `relay.primal.net` 72/84 ms, `relay.nos.social` 239/249 ms and `nostr.bitcoiner.social` 258/184 ms. Each message was also retrieved from history. The old `relay.nostr.net` inbox acknowledged a write but required authentication to read. `vm-1734.lnvps.cloud` failed to resolve here. Availability and relay policy can change.

## Admission and limits

The viewer and the issuer are separate bottlenecks. Before fixing request deduplication, two local six-voter runs stalled at five receipts. A coded update shares the initial request ID, while gift-wrap timestamps are deliberately randomised. After the change, six separate browser contexts all received receipts and both pages showed six accepted. From code entry completion to enabled Submit took 2.2–9.0 s including answer selection.

With 12 concurrent browser voters, 12 receipts arrived. Both screens showed 12 accepted, 6 Yes and 6 No. The same admission timing ranged from 2.1 to 19.4 s. Credential signing is still serial per issuer. Do not assume these times extrapolate linearly or promise instant admission for 1,000 voters.

Import and generation for 100 residents fell from 1.553 s to 0.482 s in the same flow. The final build generated 1,000 codes in 4.496 s. A repeat took 4.375 s; after reload all 1,000 admission records were present in browser storage. This does **not** recover plaintext codes.

**Recovery risk:** the 1,000-record organiser state exceeded the DM library’s 65,535-byte plaintext limit. A separate 12-voter run also logged failed state self-copies. These are not ballot deliveries. Keep a current encrypted **Backup** and export codes separately before reloading. No change to the backup wire format was tested. Recovery of a full-size round from a new device is unproven.

**Before a large event:** test the issuer and restore path with an isolated relay and a realistic register. Stagger admission. Keep Browser only open. Do not load-test shared public relays. A published summary is distinct from either dashboard’s live tally. Relay history may be incomplete. A revoked Guardian’s timestamp alone is not evidence of authority; the live view ignores its decisions when revocation is visible.

Verification: 212 tests across 11 targeted suites passed; TypeScript reported no errors. The release pipeline, a hosted Guardian, real outbound email, and 1,000 concurrent sign-ins were not tested.
