# Auditable Voting Delegate Coordinator

Optional audit proxy runtime for election-scoped coordinator delegation.

## Runtime model

- outbound relay connections only
- no inbound HTTP server
- no open inbound ports required
- configured or delegated relays known to be unreliable are still tried, but failures put them into exponential backoff so preferred relays remain the normal path

## Required environment

```bash
WORKER_NSEC=nsec1...
COORDINATOR_NPUB=npub1...
# Optional override:
# WORKER_RELAYS=wss://vm-1734.lnvps.cloud/,wss://relay.nostr.net,wss://nos.lol,wss://relay.nostr.info,wss://relay.damus.io,wss://relay.primal.net
# WORKER_DM_RELAYS=wss://vm-1734.lnvps.cloud/,wss://relay.nostr.net,wss://nos.lol
```

Optional:

```bash
WORKER_STATE_DIR=/var/lib/auditable-voting-worker
WORKER_HEARTBEAT_SECONDS=30
WORKER_POLL_SECONDS=5
WORKER_DM_RELAYS=wss://vm-1734.lnvps.cloud/,wss://relay.nostr.net,wss://nos.lol
WORKER_PUBLIC_ARCHIVE_RELAYS=wss://nos.lol,wss://relay.primal.net,wss://relay.damus.io
WORKER_PUBLIC_ARCHIVE_INTERVAL_MS=500
WORKER_PUBLIC_ARCHIVE_QUEUE_SIZE=10000
WORKER_BLOSSOM_RESULT_PACK_SERVERS=https://blossom.nostr.build,https://blossom.primal.net,https://cdn.nostrcheck.me
```

`WORKER_PUBLIC_ARCHIVE_RELAYS` is optional. When set, the worker still publishes public responses, decisions, close events, and summaries to the hot worker relays first, then copies those same signed events to the archive relays one relay/event at a time at `WORKER_PUBLIC_ARCHIVE_INTERVAL_MS`. Archive fanout is best-effort and bounded by `WORKER_PUBLIC_ARCHIVE_QUEUE_SIZE`.

`WORKER_BLOSSOM_RESULT_PACK_SERVERS` is optional and defaults to the three HTTPS servers shown above. When delegated result summary publishing is enabled, the worker uploads a gzip-compressed public result pack to at least two Blossom servers, retrying all mirrors with the same gzip payload in a JSON wrapper if gzip is rejected. It then includes the primary URL, mirror URLs, size, SHA-256, and wrapper payload hash when needed in the result summary. If fewer than two servers accept either format, the worker publishes the count summary without a Blossom pack.

## Run

```bash
cargo run --release
```

## Prebuilt binaries

GitHub Releases currently build the audit proxy binary for:

- Linux x64: `auditable-voting-worker-linux-x64.tar.gz`

Linux arm64, Linux armv7, Windows x64, and macOS Apple Silicon release jobs are temporarily disabled to keep release turnaround short; the targets remain documented in the workflow and can be re-enabled easily.

The archive extracts a platform-specific executable with the same stem as the asset:

- Linux x64: `./auditable-voting-worker-linux-x64`

After Go Live, open **Guardian → Copy quick start**. On Linux x64, Quick start downloads Guardian 0.1.53 from Blossom and checks its SHA-256 before extraction unless you specify a local binary. Run the command on a trusted machine. It includes the private key. Leave the terminal running. Keep the organiser tab open during setup.

Guardian receives the delegation and the round configuration separately. If no relay acknowledges the configuration after the automatic retry, keep Guardian running and choose **Retry configuration**. **Configuration sent** means a relay acknowledged it. Look for `worker election config applied` in the terminal to confirm receipt for this round. An `activating delegation` log confirms only the delegation. If the full setup needs resending, use **Connection details → Confirm configuration**.

Quick start selects the binary and sets the organiser, Guardian, public and DM relays. It sets `WORKER_POLL_SECONDS=5` and `WORKER_HEARTBEAT_SECONDS=10`. The organiser listens for signed status messages over WebSockets. **Guardian online** alone does not confirm the round.

For paper codes, use Guardian 0.1.53 or later. Version 0.1.52 ignores paper admissions. In Bash, set `export AUDITABLE_VOTING_WORKER_BINARY=/absolute/path/to/auditable-voting-worker` before Quick start to use a trusted local build instead of the cached or latest release. Use a private terminal with history disabled.

Guardian 0.1.53 sends a status update as soon as the first work is saved. Regular heartbeats cover missed updates.

## Current responsibilities

- announce audit proxy presence/status to the coordinator via NIP-17 DM
- consume delegation/revocation messages from DM and public events
- persist audit proxy runtime state locally
- poll recent control-plane gift-wrapped DMs with a 36-hour fixed-lookback replay window so NIP-17 randomised timestamps do not hide delegated blind requests, debug-log short decrypted DM metadata without encrypted payload dumps, and keep requests retryable until the election config arrives
- retry configured and delegated control relays with per-relay backoff instead of permanently dropping older persisted relay hints
- consume audit proxy election-config DMs carrying the blind-signing key, public questionnaire definition pointer, whitelisted voter npubs, bounded-capacity private invite-code hashes, and opaque paper-ballot admission records
- consume delegated blind-token requests over private DMs, accepting both plain JSON request bundles and gzip+base64url compressed bundle wrappers
- queue parsed blind-token request DMs behind a bounded worker queue and drain them in short batches so relay notifications are not blocked by issuance publishing, while deferred requests remain retryable
- issue blind-signature responses on behalf of the coordinator for delegated elections with `Issue blind tokens` enabled, but only after the matching election config has arrived; worker 0.1.44 or later verifies configured general-invite proof of work before eligibility mutation or signing, privately sends an authenticated ballot plan to a configured proxy voter after their first request, then holds that request until the voter returns the planned scoped request and delivers both signatures in one bundle. Unlisted general-link requests stay retryable until the organiser's later whitelist sync authorises them, and large multi-credential issuance bundles are compressed before NIP-17 encryption when that reduces the payload
- redeem private invite codes locally from configured code hashes while voters also copy the same request to the organiser so the organiser UI can show the link as claimed
- when the signed definition names this worker in `privateWorker`, persist private ballot submissions before receipts, then release them only at the configured positive threshold or ISO deadline as shuffled worker-signed public ballots; publish an aggregate batch record with no source IDs or timing, keep the exact signed events durable for retry, and report aggregate progress only
- process public questionnaire submissions after the public definition and either a positive expected participant count or paper admissions are configured; non-paper rounds stop scanning at expected accepted completion
- bind paper redemption to the voter npub, permit that voter's applicable bundle scopes, and reject unassigned group scopes before consuming a Main-only paper grant; available entries have no identity mapping
- keep scanning paper-only and mixed rounds and disable count-based close/summary publication while non-revoked paper admissions remain configured, even after admission expiry; issued credentials can still be outstanding, so the organiser controls closure
- publish delegated public submission decisions with delegation provenance tags
- optionally drip-feed handled public responses, submission decisions, close events, and result summaries to public archive relays without blocking the hot worker relay path
- optionally publish a delegated close-state event and result summary when delegated capabilities are enabled, expected invitee completion is reached using accepted valid responses only, and no delegated blind request is still waiting for authorisation/configuration; final summaries can reference the verified two-mirror Blossom result pack for observer readback recovery
- keep running after currently known delegated work completes so later sessions and late general-invite ballot requests can still be handled; stop with Ctrl-C or terminate the process when you are done with the current proxy identity
