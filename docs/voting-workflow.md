# Voting workflow and tutorials

This is the canonical guide to the shipped questionnaire flow. Read it before
the [demo walkthrough](demo-guide.md). The [browser edition](../web/public/voting-workflow.html)
provides the same overview and tutorials without a Mermaid renderer.

**Start demo opens an isolated offline sandbox at `/demo.html`.** Its fictional
roles and records never enter the live app. Reset or reload repeats the same
election. It runs offline after its assets load; cold offline access needs a
locally served build. It does not verify real cryptography or transport.
The tutorials below describe the **real app**, not the simulated sandbox;
ordinary publish/submit controls create real records. Use test identities and
fictional answers for a live rehearsal.

## 1. Overview

```mermaid
flowchart TD
    A[Organiser prepares questions and eligibility] --> B[Publish signed definition]
    B --> C{Admission route}
    C --> D[General or private invitation]
    C --> E[Printed code or private email link]
    D --> F[Issuer checks eligibility]
    E --> G[Derive admission hash locally — number only for legacy codes]
    G --> F
    F --> H{Valid request during election window?}
    H -->|No| I[Explain rejection or pending approval; correct and retry]
    H -->|Yes| J[Browser issuer or Linux worker returns blind signature]
    J --> K[Voter unblinds credential locally]
    K --> L[Answer visible applicable questions]
    L --> M{Signed private-worker route and matching delegation valid?}
    M -->|Yes| N[Encrypted ballot to pinned worker on signed DM relays]
    N --> O[Validate and persist private queue]
    O --> P[Encrypted receipt: Queued privately]
    O --> Q[Threshold or deadline: publish shuffled batch]
    M -->|No| R[Normal public ballot route]
    Q --> S[Verify proofs, scopes, answers and uniqueness]
    R --> S
    S --> T[Observer checks public tally and final results]
```

The public route is the current fallback when private routing is absent,
invalid or mismatched. **Do not assume timing privacy just because a worker is
configured.** Check the signed definition and the matching delegation before
opening a real election. The route needs both private-queue and batch-release
capabilities.

## 2. Milestones: what each status means

| Milestone | Meaning | Does not mean |
| --- | --- | --- |
| Admission request sent | The voter has asked for access | Eligibility has been accepted |
| Ballot received | All required blind credentials arrived | Answers have been submitted |
| Relay acknowledgement | A relay accepted the event | Another client retrieved it or the organiser recovered it |
| Queued privately | The pinned worker acknowledged durable private intake | The ballot is publicly released or in the final tally |
| Public release | A public response is available for verification | Every response is valid or the election is final |
| Verified acceptance | Proof, scope, answer and uniqueness checks passed | The organiser has published final results |
| Final results | The published final result can be independently checked | The observer should trust the organiser without checking |

## 3. Who can see what?

| Actor | Information available |
| --- | --- |
| Organiser / credential issuer | Eligibility and admission requests; paper admission hash; identity-bound issuance/recovery records. No paper code or number is needed in the anonymous ballot. |
| Private ballot worker | Private ballot arrival metadata and ballot payloads it handles. It reports aggregate progress, not voter-linked ballot decisions, to the organiser. |
| Relays | Public records; encrypted DM envelopes and network/timing metadata for traffic they carry. |
| Observer | Released public responses, proofs and results. Encrypted answer text needs the appropriate decryption key. |
| Voter | Their identity, admission inputs, credentials, answers and receipt/recovery state. |

Blind issuance separates eligibility from the anonymous response. It does not
remove timing correlation, device compromise or coercion. If one operator runs
both issuer and ballot worker, that operator has both roles' visibility.

## 4. Organiser tutorial

1. Open Organiser. Choose test identities for a rehearsal; retain encrypted
   backups for real operation.
2. In **Prepare**, enter a **Title**, a **Description** and at least one **Question prompt**. Check the times, groups and required questions. You can find the questionnaire ID in **Questionnaire settings**. English is the base text. French and Tamil are optional. Paper output is in English.
3. Choose general or private invites, paper codes or email admission. For private batching, set the signed worker identity, DM relay allowlist, threshold, deadline and queue/release delegation before publishing. These settings are part of the immutable definition. Choose **Go Live** at the bottom of **Prepare** to publish, open voting and move to **Guardian**. To keep editing without publishing, choose **Next: Guardian** and then **Preview Guardian**.
4. For **Browser only**, keep the organiser tab open and online. To delegate issuance, use **Guardian → Copy quick start** on a trusted machine. Keep the command private and leave Guardian running. Guardian receives the delegation and the round configuration separately. If no relay acknowledges the configuration after the automatic retry, keep Guardian running and choose **Retry configuration**. **Configuration sent** means a relay acknowledged it. Look for `worker election config applied` in the terminal to confirm receipt for this round. Once the issuer is ready, for general access open **Voters → General invite** and share the link or QR code. Check **Voters → Participants** for access requests. **Ballot received** means the voter has their credentials. This list does not show how anyone voted.
5. Open **Voters → Paper ballots**. Paste master-list numbers.
   Check the count and local expiry. Select **Generate printable codes**, then
   **Open printable ballots**. Print or save as PDF before leaving.
   Give each voter only their own pages. Share the voting link if no QR appears.
   The issuer keeps an election/code hash and lifecycle metadata, not the
   roster. Older hashes also use the master-list number.
6. For the local sender, run `npm --prefix web run email:sender` and open its local URL. For email access, open **Voters → Resident email admission**. Import a contact CSV or choose **Add row**. Check the 24-hour expiry, then choose **Generate admission codes**. Use **Send emails** with a configured sender or **Export codes** to save the private bundle before reloading. Codes remain valid after a reload. Use **Copy email** beside a resident to paste a private voting link into a single message. Check the recipient before sending. Copying leaves delivery status unchanged, so avoid sending the same batch again. Narrow screens show labelled fields. To use a local mailbox from a hosted round, export the codes and import that file in the local organiser on the computer running the sender. Leave Relay URL blank and check the original public voter link. Keep the original issuer running. Under **Email languages**, the organiser’s language is selected by default. Choose any combination of English, French and Tamil or **Select all**. Each person gets one message. The first selected language sets the subject. Choose languages on the device you send or copy from. Importing an invitation file opens the recipient list with its existing codes. Email sender starts at “-”. Choose a sender such as SMTP2GO (temporary) where available, or use Copy email for one person. **Export** before generation saves contacts only. The companion sends one message per resident via SMTP or cashu.email. The mail provider can see each recipient’s code. See [the email runbook](otp-delivery.md).
7. Do not generate another paper or email batch for the same roster after
   reload: with hash-only storage the app cannot find and revoke the earlier
   codes. Both may remain usable. Duplicate checks cover the open batch only.
8. Test private receipts, email links and batch release in a separate rehearsal
   election before using that configuration for real voters. A delivered message
   is not proof of ballot receipt. Share the appropriate invite only once the
   issuer is ready. Watch credential delivery separately from aggregate private
   queue progress. A pending access request may need eligibility approval; a
   valid paper/email credential request issues without another manual approval.
9. After any final private batch has been released, open **Results → Close & Publish** in Organiser and select **Confirm and publish**. If voting has already closed, choose **Publish results**. Paper/email-admission rounds do
   not use automatic expected-count completion; the organiser controls closure.
10. Ask an Observer to verify the result independently.

![The organiser adds a required question about a shared herb bed.](../web/public/images/screenshots/prepare.png)

### Paper ballots

```mermaid
flowchart LR
  A[Voters: Paper ballots] --> B[Generate and print] --> C[Hand out privately]
  C --> D[Scan or open link] --> E[Use admission code] --> F[Submit online] --> G[Open Vote reference]
```

## 5. Voter tutorial

1. Scan the QR or open your invite. Open the private email link and choose **Request ballot**. The link already contains the code. Keep it private. If you refresh before requesting, reopen the link from your email. For paper or an older email, enter the ten digits and select **Use admission code**. Older codes with letters also
   need a master-list number. Marks on paper do not count. Submit online.
   Neither the number nor the code goes into your anonymous ballot.
2. Correct a mistyped admission entry while access is
   pending. Wait for the blind credential; sending the request is not admission.
   A valid code is bound to the admitted identity and cannot admit another
   identity. Keep this browser state or its encrypted backup for recovery.
3. In Voter and Observer, use the controls beside the menu to change language or theme or open **How it works**. Observer always offers English, French and Tamil. Untranslated questions and options stay in English. Voters see English and the translations available for their round. Answer only applicable
   questions. Hidden follow-ups are excluded; required visible questions must
   be completed. Printed instructions state when to answer or leave blank.
4. Answer the required questions and choose **Submit**. Once submitted, your answers lock and **Vote reference** opens. Keep either the short code or the three words. Reopening the same completed questionnaire in the same browser profile returns you to the reference. If you see **Ballot delivery unconfirmed**, use **Retry submission** in the same browser with the same identity. This resends the saved ballot. Keep your original admission code and browser data private.
   For private batching, wait for the pinned worker's encrypted
   **Queued privately** receipt. If rejected, read the reason; do not treat a
   sent DM as an accepted ballot.
5. Keep the submission details for audit. A queued ballot may not appear in
   Observer until a threshold or deadline release. Do not submit a new identity
   merely because publication is delayed.
6. After release, check the public response and final result in Observer.
   **Ballot details** in Settings helps diagnose request or receipt problems.

| Select an answer | Save the reference |
| --- | --- |
| ![The voter selects Yes and checks the answer before submitting.](../web/public/images/screenshots/ballot.png) | ![Keep the short code or three words to find the submission later.](../web/public/images/screenshots/reference.png) |

## 6. Observer tutorial

1. In **Observer**, find the questionnaire by ID or organiser. Open **Submitted Votes** and filter by the short code or the three words from **Vote reference**. For private batches, wait for release before looking for the public record. **3/3 accepted (100%)** means all three responses seen here passed verification. A provisional answer is a live update. It adds no fourth vote. Views can differ while relays catch up.
2. Check the definition, eligibility/issuer authority, and any private release
   policy. A quiet public stream before batch release is not proof of failure.
3. After release, inspect Submitted Votes: proof validation, scopes,
   conditional answers, duplicate/nullifier handling and rejection reasons.
   A paper code and master-list number must not appear in the response payload.
4. Aggregate batch records show batch ID, reason and count, not a voter-to-ballot
   mapping. **Observer does not display these records yet.** Inspecting them
   requires an external Nostr relay/event inspection tool and the worker's
   public records; this is a technical audit task, not a control in Observer.
5. Recompute the tally and compare it with the final result. Report missing or
   inconsistent evidence; a receipt alone is not public proof of inclusion.

![Observer shows one accepted response and no provisional answers.](../web/public/images/screenshots/observer.png)

## 7. Admission and issuance sequence

```mermaid
sequenceDiagram
    participant O as Organiser
    participant V as Voter browser
    participant I as Configured issuer (browser or worker)
    O->>I: Private admission configuration (combined hashes only)
    O->>V: Paper printout: code, number, expiry and instructions
    V->>V: Derive combined admission hash; blind fresh credential request
    V->>I: Encrypted request with admission hash and request identity
    I->>I: Check election window, scope, expiry and admission state
    alt Invalid or bound to another voter
        I-->>V: Refuse issuance
    else Valid admission
        I->>I: Persist redemption binding and recoverable issuance state
        I-->>V: Encrypted blind signature / credential bundle
        V->>V: Unblind and retain credentials locally
    end
    Note over V,I: Exact retries replay retained issuance; they must not mint extra credentials
```

## 8. Private batching sequence

```mermaid
sequenceDiagram
    participant V as Voter browser
    participant W as Pinned ballot worker
    participant O as Organiser
    participant R as Public relays / Observer
    V->>W: NIP-17 encrypted ballot on signed DM relays
    W->>W: Validate proof, scope, answers, nullifier and deadline
    W->>W: Persist accepted queue entry
    W-->>V: Encrypted accepted receipt
    W-->>O: Encrypted aggregate progress
    Note over W,R: No public ballot before threshold or deadline
    W->>W: Fix batch membership; shuffle; persist exact signed events
    W->>R: Fresh public ballot events with common release time
    W->>R: Aggregate batch record
    W-->>O: Updated aggregate progress
    R->>R: Independently verify and tally
```

## 9. Retry and recovery

```mermaid
sequenceDiagram
    participant V as Voter browser
    participant I as Issuer / worker
    participant D as Durable local state
    participant R as Relay
    V->>I: Retry same request after lost response
    I->>D: Look up bound request and retained issuance / queue entry
    D-->>I: Existing result
    I-->>V: Replay encrypted result, not a second credential
    Note over V,I: Restored voter state resumes receipt listening with the response key
    I->>D: Load prepared signed public event after restart
    I->>R: Retry identical event with the same event ID
    R-->>I: Publication result
    I->>D: Persist completion; retry failed entries only
```

Retries reuse identifiers; they do not guarantee a network packet is sent only
once. Identical prepared public events retain their IDs for relay deduplication.
Loss of issuer state, keys or voter recovery secrets is a different failure:
stop and follow the election's recovery procedure rather than issuing an extra
vote. A valid paper admission retry remains bound to the original voter.

## 10. Remaining admission limitations

- Signed reusable admission grants scoped to eligibility group, issuer, voter
  and expiry remain future work. Every election still needs fresh credentials.
- Emailed codes use the shipped paper admission protocol, not a browser-local
  OTP flag. Actual mail delivery still depends on the coordinator's sender,
  provider and recipient; test small controlled sends and retain paper/manual
  fallback. Codes and contact details are sensitive exports, not relay inputs.
- SMS provider integration is not implemented. Worker/Nostr connectivity is a
  separate concern from SMS or email delivery.

For the broader protocol variants, see the
[technical note](technical-protocol-note.md) and
[questionnaire protocol reference](questionnaire-blind-token-protocol.md).
