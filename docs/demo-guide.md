# Demo and live integration guide

## Default: the offline sandbox

Open `/demo.html`, select **Start demo — offline sandbox** on the login page,
or use **Offline demo sandbox** in the account menu. There is no duplicate
launcher at the top of Organiser setup. No account, signer, worker or relay is needed.

The sandbox is a separate page, not the live application in a special mode.
It uses the application's light/dark palette, Plus Jakarta Sans fonts, panels
and controls. Work through the screens as an app: short hints explain the next
action; **Help for this step** holds the longer explanation. On phones, expand
**Walkthrough** if you want to see the full chapter list.
It makes no transport connections and stores no election or identity data.
The only shared browser preference is `av-theme`: the light/dark setting, saved
by the toggle immediately to the right of **How it works** in both app and demo.
Existing identities, drafts, voter lists and backups stay untouched. All
credentials and event IDs are fictional, and every screen says it is simulated.

### Nine guided chapters

1. **Prepare the election:** use the pre-filled questions or edit the title and
   question wording. **Add question** adds a required Yes/No question; added
   questions can be removed. The second sample question keeps its North/South
   options and appears only after Yes to question 1. Select **Review questionnaire**.
2. **Open and invite:** inspect its three-ballot threshold and 10:12 deadline,
   then select **Go Live**. Questions lock at this point. This is still a
   simulation: it publishes nothing.
3. **Admit a paper voter:** try an invalid entry, then use **Fill example
   values** and **Request ballot**. The returned credential is fictional.
4. **Answer the questionnaire:** answer Yes to show the required plot question;
   switch to No to see it removed. Optionally lose the intake receipt, then
    answer any added questions and select **Submit response**.
5. **Understand the private receipt:** compare all four role views. Observer
   sees nothing public yet. Retry the same submission to recover the receipt
   without another accepted ballot.
6. **Release at the threshold:** add two anonymous examples. The third ballot
   releases a fixed example shuffle at one common release time.
7. **Deadline and recovery:** queue the final ballot, keep the publication
   failure selected, and advance the clock. Simulate restart and retry the
   prepared batch with the same event ID. Uncheck failure for a direct release.
8. **Audit the records:** try late and duplicate examples; neither adds a vote.
    Check the fixture records, batch counts, conditional answers and tally.
    Added answers appear in released records and have their own Yes/No counts.
9. **Reconcile and repeat:** inspect the checks and choose **Reset and repeat**.
    Reset is immediate and affects only this page. Reload also starts from zero.
    Both restore the original pre-filled title and questions.

Role buttons can be used at any chapter; return to the recommended role to
continue. The event journal filters messages by the selected role. The example
batch inspector is illustrative: the live Observer does not yet have that UI.
The demo is currently English-only.

### Offline and repeatability limits

After its HTML, scripts and stylesheet load, disconnect the browser and the
whole walkthrough still runs. Reloading while disconnected is not guaranteed:
this feature does not install a service worker. For a cold offline start, serve
a previously built copy locally. Nothing is stored; closing/reloading the page
loses progress. The example restart is a JSON snapshot in memory, not actual
worker disk recovery. Reconciliation checks fixture structure and arithmetic,
not signatures, encryption, actual randomness or live network delivery.

## Separate: live integration rehearsal

The steps below operate the real application. They are not the default demo.
Only use them when you intentionally want to exercise real relays and issuers.

First read the [canonical workflow and role tutorials](./voting-workflow.md)
for the flowchart, paper access, private batching and recovery. This short guide
rehearses the general-invite route. **Normal Go Live and Submit controls use
real Nostr relays; use test identities and fictional answers.**

Use this guide to:

1. Organise a questionnaire
2. Admit a voter
3. Submit a response and verify it

This demo takes about **5 minutes**.

Relay delivery and private batch deadlines can make it take longer. Admission
request, credential receipt, private queue receipt, public release, verified
acceptance and final result are separate milestones. With private batching,
wait for release before following the public Observer checks below.

By the end you will:

- &#10003; Publish a questionnaire as Organiser
- &#10003; Share the General invite link or QR code
- &#10003; Request a ballot from the real Voter flow
- &#10003; Submit a response
- &#10003; Check the live submission and final result in Observer

## The flow

```text
Open Organiser
      |
      v
Prepare questionnaire
      |
      v
Go Live and check the issuer
      |
      v
Share General invite
      |
      v
Submit response
      |
      v
Check Observer
      |
      v
Publish and verify results
```

## Run the demo

Use these pages:

- Open the deployed app's `/dashboard.html?role=coordinator` as Organiser.
- Open an invite to enter Vote, or use `/vote.html` to join.
- Open `/dashboard.html?role=auditor` as Observer.

## Roles

| Role | What they do |
| --- | --- |
| Organiser | Creates the questions and settings, controls who can request a ballot, opens and closes the questionnaire, and publishes the result. |
| Voter | Opens an invite, receives a ballot credential, submits one response through a private identity, and keeps the Submission ID for checking. |
| Observer | Finds published questionnaires, checks accepted and invalid submissions, sees invalid reasons, and recomputes the final count from public data. |

## Step 1. Prepare and open a questionnaire

In **Prepare**, enter a **Title**, a **Description** and at least one **Question prompt**. Check the times, groups and required questions. You can find the questionnaire ID in **Questionnaire settings**.

Choose **Go Live** at the bottom of **Prepare** to publish, open voting and move to **Guardian**. To keep editing without publishing, choose **Next: Guardian** and then **Preview Guardian**.

For **Browser only**, keep the organiser tab open and online. To delegate issuance, use **Guardian → Copy quick start** on a trusted machine. Keep the command private and leave Guardian running.

![The organiser adds a required question about a shared herb bed.](../web/public/images/screenshots/prepare.png)

## Step 2. Share the invite

Once the issuer is ready, open **Voters → General invite** and share the link or QR code. Check **Voters → Participants** for access requests. **Ballot received** means the voter has their credentials. This list does not show how anyone voted.

For email access, open **Voters → Resident email admission**. Import a contact CSV or choose **Add row**. Check the 24-hour expiry, then choose **Generate admission codes**. Use **Send emails** with a configured sender or **Export codes** to save the private bundle before reloading. Codes remain valid after a reload. Use **Copy email** beside a resident to paste a private voting link into a single message. Check the recipient before sending. Copying leaves delivery status unchanged, so avoid sending the same batch again. Narrow screens show labelled fields. To use a local mailbox from a hosted round, export the codes and import that file in the local organiser on the computer running the sender. Leave Relay URL blank and check the original public voter link. Keep the original issuer running. Under **Email languages**, the organiser’s language is selected by default. Choose any combination of English, French and Tamil or **Select all**. Each person gets one message. The first selected language sets the subject. Choose languages on the device you send or copy from. Importing an invitation file opens the recipient list with its existing codes. Email sender starts at “-”. Choose a sender such as SMTP2GO (temporary) where available, or use Copy email for one person.

![Review the recipients. Sending stays disabled until you choose a sender.](../web/public/images/screenshots/invitations.png)

The example below uses a configured local test sender. The public site needs a separate HTTPS relay for shared sending.

![A configured SMTP2GO test account is selected. Each person gets one message in the three selected languages.](../web/public/images/screenshots/sender.png)

## Step 3. Join as a voter

Open the invite on the voter’s device. Open the private email link and choose **Request ballot**. The link already contains the code. Keep it private. If you refresh before requesting, reopen the link from your email. For paper or an older email, enter the ten digits and select **Use admission code**. Wait for the ballot credential before submitting.

In Voter and Observer, use the controls beside the menu to change language or theme or open **How it works**. Observer always offers English, French and Tamil. Untranslated questions and options stay in English. Voters see English and the translations available for their round.

## Step 4. Submit and keep your reference

If access stalls, check **Settings → Ballot details**. Keep the original browser profile and voter identity while the organiser checks the issuer.

Answer the required questions and choose **Submit**. Once submitted, your answers lock and **Vote reference** opens. Keep either the short code or the three words. Reopening the same completed questionnaire in the same browser profile returns you to the reference.

If you see **Ballot delivery unconfirmed**, use **Retry submission** in the same browser with the same identity. This resends the saved ballot. Keep your original admission code and browser data private.

| Before submission | After submission |
| --- | --- |
| ![The voter selects Yes and checks the answer before submitting.](../web/public/images/screenshots/ballot.png) | ![Keep the short code or three words to find the submission later.](../web/public/images/screenshots/reference.png) |

## Step 5. Check the public record

In **Observer**, find the questionnaire by ID or organiser. Open **Submitted Votes** and filter by the short code or the three words from **Vote reference**. For private batches, wait for release before looking for the public record.

**3/3 accepted (100%)** means all three responses seen here passed verification. A provisional answer is a live update. It adds no fourth vote. Views can differ while relays catch up.

![Observer shows one accepted response and no provisional answers.](../web/public/images/screenshots/observer.png)

## Step 6. Publish and verify the result

After any final private batch has been released, open **Results → Close & Publish** in Organiser and select **Confirm and publish**. If voting has already closed, choose **Publish results**.

In **Observer**, choose **Refresh** and compare the published summary with the accepted responses and the results for each question.

The Observer page shows:

- **Questionnaire Results**
- Accepted and invalid response counts
- Per-question result breakdowns
- **Submitted Votes**
- Audit details for accepted and rejected submissions

The result is calculated from published questionnaire submissions and decisions.

Anyone can independently verify the count from the public data.

At this stage you can check:

- &#10003; The reported result is correct
- &#10003; Counted submissions pass the published checks
- &#10003; Invalid submissions explain why they were rejected

## How is this different from a normal online questionnaire?

Traditional systems require voters to trust the operator and database.

With auditable voting:

| Question | Traditional online voting | Auditable voting |
| --- | --- | --- |
| Was my response recorded? | Trust required | You can check the public submission |
| Was my response altered? | Trust required | You can compare the published record |
| Was the result calculated correctly? | Trust required | Anyone can verify it |
| Can the organiser secretly change results? | Difficult to detect | Publicly detectable |

## Privacy

Your submitted response is linked to a private submission identity, not your normal voter identity or real-world identity.

The system is designed so that:

- Responses can be audited
- Results can be verified
- Personal information is not required
- Free-text answers can be encrypted for the organiser when configured that way

## What should I try next?

1. Open **Organiser**
2. Publish a questionnaire
3. Share the **General invite link**
4. Open **Voter** from the invite
5. Submit a response with **Submit**
6. Check **Submitted Votes** in Observer
7. Publish and verify the final result
8. Compare your result with another participant

If two independent users obtain the same Observer result after refreshing from the same public data, they can be confident they are seeing the same questionnaire outcome.

## Plain-language explanation

Most people do not care about the phrase "auditable voting". They care about three questions:

- Can I check that my response was counted?
- Can anybody link the response back to me?
- Can somebody change the result?

This demo answers those questions directly:

- You can compare your private submission identity with the public submitted-vote row.
- Your submitted response uses a private submission identity, not your normal voter identity.
- The result is calculated from public records, so hidden changes are publicly detectable.

Technical details about signatures, relays, hashes, and Nostr belong in the separate **How it works** section.
