# Live results: browser and relay checks

27 December 2026 · baseline `08bff74` · local Chromium, organiser in Browser only mode, independent public auditor. Diagnostic Vite build using existing WASM packages, not a clean release build. No real voters, email deliveries or live elections.

## Guardian quick start

```mermaid
flowchart LR
  A[Copy quick start] --> B[Run on Guardian] --> C[Signed online heartbeat]
  C --> D[Send delegation and round config] --> E[Publish certificate]
  E --> H[Configuration sent] --> I[Add voters]
  I --> F[Matching active heartbeat] --> G[Active]
  J[Return to Guardian] --> K{Configuration changed?}
  K -->|No| L[Show current status, no resend]
  K -->|Yes| M[Sync changed configuration]
```

29 December 2026 · Local Chromium, Linux x64 Guardian, fresh synthetic rounds on public relays. Start the clock when Bash launches the copied command. Sample the connection label every 100 ms. Count configurations applied in the worker, not relay acknowledgements. No manual confirmation.

- Before (`b67794b`), a Browser only round sent no delegation in 37 s. With live detection, the downloaded Guardian (release `v0.1.165`, worker 0.1.52) applied the configuration once at 2,650 ms. The organiser showed **Configuration sent** at 4,495 ms. That release ignores paper admissions.
- With the local 0.1.53 binary (no download), two runs applied the initial configuration once at 1,673 and 1,739 ms. **Configuration sent** appeared at 3,473 and 3,517 ms. After generating one paper entry, **Active** appeared after 1,396 and 1,930 ms respectively.
- In the second run, a separate voter opened the decoded A4 QR link. Code to answers: 1,175 ms. Submit to receipt: 122 ms. Both live views showed one Yes after 830 ms (40 ms sampling). Some relay copies were rejected: 38 of 67 organiser writes and 11 of 25 voter writes. The organiser sent 483 subscription requests across setup and navigation, not a steady-state rate. These observations do not establish capacity or guaranteed latency.
- NGit web `2240d0897b63a070ea8308afbf7d1617b762a5b37016f13e02ffb16922e5d795`: TypeScript, Vite with existing WASM, 277 tests passed. Worker `67f4ed3e293e4f81ba319ed9f440fdfe93d4e68cfba906d1ec5a14d0a23f6d06`: 109 passed, 3 ignored. No release published.

## Credential delivery · 29 December 2026

```mermaid
flowchart LR
  A[Paper QR or email link] --> B[Enter code] --> C[Request ballot]
  C --> D[Check admission and save issuance]
  D --> E[Send credential]
  D --> F[Confirm request]
```

New paper and email links use `admission=code` to wait for input. This is a public UI hint, not authorisation. Older links still work: if a pending request missed the code, resend with the same request and recovery secrets. The local organiser sends the credential and receipt in parallel. Interactive signers send the credential first.

Local Chromium, Browser only, separate voter contexts. Timed **Use admission code** to visible answers with the code form gone. One run per case, compared with `f926b80`. Each used a fresh round and the URL decoded from the printed sheet.

| Case | Before | After |
| --- | ---: | ---: |
| Public relays, one synthetic voter | 11,799 ms | 1,671 ms |
| Local relay, delay all write receipts by 850 ms | 2,147 ms | 1,506 ms |
| Local relay, 12 simultaneous voters, median | 17.19 s | 14.10 s |
| Same 12 voters, slowest | 19.01 s | 15.71 s |

- **Public:** the baseline reused an uncoded request and retried at 7,358 ms. The new run sent one coded request. Signing to credential publication start fell from 1,941 to 1 ms. Some relays rejected copies (37 negatives across 99 outgoing events). `relay.primal.net` and `relay.nostr.net` accepted the final ballot. Both views showed one Yes. Results after Submit were slower in this sample: organiser 548 → 1,602 ms, auditor 520 → 1,862 ms. Network conditions vary.
- **Isolated:** both 12-voter runs redeemed 12 codes, returned 12 receipts and showed six Yes and six No on both screens. Serial signing and delivery after each queue snapshot still delay a burst. This is not evidence for 1,000 concurrent admissions. A separate run delayed only voter write receipts by 1,700 ms. The ballot opened after 1,478 ms, before the write completed. A corrected mistyped code also produced one redemption and one vote.
- **Checks:** TypeScript, Vite and 251 tests across 14 suites. NGit diagnostic build `dc20be87dbbf173a393e6cb23d54f95ab8cd10d59df945ac3355b68bb14bc8b6`, reusing the existing WASM packages.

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
