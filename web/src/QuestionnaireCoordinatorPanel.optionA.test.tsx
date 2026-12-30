// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { tryWriteClipboard } from "./clipboard";
import { finalizeEvent, generateSecretKey, getPublicKey, nip19 } from "nostr-tools";
import { QUESTIONNAIRE_DEFINITION_KIND } from "./questionnaireNostr";

vi.mock("./questionnaireFlowMode", () => ({
  getQuestionnaireFlowMode: () => "option_a",
}));

const sharedNostrPoolMocks = vi.hoisted(() => ({
  querySync: vi.fn(),
  subscribeMany: vi.fn(),
}));

const questionnaireNostrMocks = vi.hoisted(() => ({
  publishQuestionnaireDefinition: vi.fn(),
  publishQuestionnaireParticipantCount: vi.fn(),
  publishQuestionnaireState: vi.fn(),
}));

vi.mock("./questionnaireNostr", async () => {
  const actual = await vi.importActual<typeof import("./questionnaireNostr")>("./questionnaireNostr");
  return {
    ...actual,
    publishQuestionnaireDefinition: questionnaireNostrMocks.publishQuestionnaireDefinition,
    publishQuestionnaireParticipantCount: questionnaireNostrMocks.publishQuestionnaireParticipantCount,
    publishQuestionnaireState: questionnaireNostrMocks.publishQuestionnaireState,
  };
});

vi.mock("./sharedNostrPool", () => ({
  getSharedNostrPool: () => ({
    querySync: sharedNostrPoolMocks.querySync,
    subscribeMany: sharedNostrPoolMocks.subscribeMany,
  }),
}));

vi.mock("./clipboard", () => ({ tryWriteClipboard: vi.fn().mockResolvedValue(true) }));

vi.mock("./questionnaireWorkerDelegation", async () => {
  const actual = await vi.importActual<typeof import("./questionnaireWorkerDelegation")>("./questionnaireWorkerDelegation");
  return {
    ...actual,
    nextWorkerElectionConfigVersion: vi.fn(actual.nextWorkerElectionConfigVersion),
    publishWorkerDelegationCertificate: vi.fn().mockResolvedValue({
      eventId: "mock-worker-delegation",
      successes: 1,
      failures: 0,
      relayResults: [],
    }),
    publishWorkerDelegationRevocation: vi.fn().mockResolvedValue({
      eventId: "mock-worker-revocation",
      successes: 1,
      failures: 0,
      relayResults: [],
    }),
  };
});

vi.mock("./questionnaireOptionABlindDm", async () => {
  const actual = await vi.importActual<typeof import("./questionnaireOptionABlindDm")>("./questionnaireOptionABlindDm");
  return {
    ...actual,
    subscribeOptionAWorkerStatusDms: vi.fn().mockReturnValue(() => undefined),
    fetchOptionAWorkerStatusDms: vi.fn().mockResolvedValue([]),
    fetchOptionAWorkerStatusDmsWithNsec: vi.fn().mockResolvedValue([]),
    subscribePrivateQueueProgressDmsWithNsec: vi.fn().mockReturnValue({ close: vi.fn() }),
    publishOptionAWorkerDelegationDm: vi.fn().mockResolvedValue({
      eventId: "mock-worker-delegation-dm",
      successes: 1,
      failures: 0,
      relayResults: [],
    }),
    publishOptionAWorkerDelegationRevocationDm: vi.fn().mockResolvedValue({
      eventId: "mock-worker-revocation-dm",
      successes: 1,
      failures: 0,
      relayResults: [],
    }),
    publishOptionAWorkerElectionConfigDm: vi.fn().mockResolvedValue({
      eventId: "mock-worker-config-dm",
      successes: 1,
      failures: 0,
      relayResults: [],
    }),
  };
});

import QuestionnaireCoordinatorPanel, { checkQuestionnaireDefinitionCollision } from "./QuestionnaireCoordinatorPanel";
import { loadCoordinatorState, loadElectionSummary, saveCoordinatorState, upsertElectionSummary } from "./questionnaireOptionAStorage";
import { readCachedQuestionnaireDefinition, readCachedQuestionnaireDefinitionReference, storeCachedQuestionnaireDefinition } from "./questionnaireDefinitionCache";
import { buildSimpleNamespacedLocalStorageKey } from "./simpleLocalState";
import { generateQuestionnaireBlindKeyPair, toQuestionnaireBlindPublicKey } from "./questionnaireBlindSignature";
import { subscribeOptionAWorkerStatusDms, fetchOptionAWorkerStatusDms, fetchOptionAWorkerStatusDmsWithNsec, publishOptionAWorkerDelegationDm, publishOptionAWorkerElectionConfigDm, subscribePrivateQueueProgressDmsWithNsec } from "./questionnaireOptionABlindDm";
import { questionnaireDefinitionEventHash, questionnaireDefinitionHash } from "./questionnaireDefinitionReference";
import { createWorkerDelegationCertificate, loadStoredWorkerDelegation, nextWorkerElectionConfigVersion, publishWorkerDelegationCertificate, upsertStoredWorkerDelegation, type WorkerCapability } from "./questionnaireWorkerDelegation";

function makeDefinition(input: {
  questionnaireId: string;
  title: string;
  coordinatorNpub: string;
}) {
  return {
    schemaVersion: 1 as const,
    eventType: "questionnaire_definition" as const,
    responseMode: "blind_token" as const,
    questionnaireId: input.questionnaireId,
    title: input.title,
    description: "",
    createdAt: 1781200000,
    openAt: 1781200000,
    closeAt: 1781203600,
    coordinatorPubkey: input.coordinatorNpub,
    coordinatorEncryptionPubkey: input.coordinatorNpub,
    responseVisibility: "public" as const,
    eligibilityMode: "allowlist" as const,
    allowMultipleResponsesPerPubkey: false,
    questions: [{
      questionId: "q1",
      prompt: "Proceed?",
      required: true,
      type: "yes_no" as const,
    }],
  };
}

function makeDefinitionEvent(input: {
  id: string;
  pubkey: string;
  questionnaireId: string;
  title: string;
  coordinatorNpub: string;
  createdAt?: number;
}) {
  return {
    id: input.id,
    pubkey: input.pubkey,
    created_at: input.createdAt ?? 1781200000,
    kind: QUESTIONNAIRE_DEFINITION_KIND,
    tags: [["q", input.questionnaireId], ["questionnaire-id", input.questionnaireId]],
    content: JSON.stringify(makeDefinition(input)),
    sig: "0".repeat(128),
  };
}

beforeEach(() => {
  window.localStorage.clear();
  sharedNostrPoolMocks.querySync.mockResolvedValue([]);
  sharedNostrPoolMocks.subscribeMany.mockReturnValue({
    close: vi.fn(),
  });
  questionnaireNostrMocks.publishQuestionnaireDefinition.mockImplementation(async (input) => ({
    eventId: "mock-published-definition-event",
    event: {
      id: "mock-published-definition-event",
      pubkey: "",
      created_at: input.definition.createdAt,
      kind: QUESTIONNAIRE_DEFINITION_KIND,
      tags: [["q", input.definition.questionnaireId], ["questionnaire-id", input.definition.questionnaireId]],
      content: JSON.stringify(input.definition),
      sig: "0".repeat(128),
    },
    relayResults: [{ relay: "wss://relay.nostr.net", success: true }],
    successes: 1,
    failures: 0,
  }));
  questionnaireNostrMocks.publishQuestionnaireParticipantCount.mockResolvedValue({
    eventId: "mock-participant-count-event",
    event: {
      id: "mock-participant-count-event",
      kind: 6428,
      tags: [],
    },
    relayResults: [{ relay: "wss://relay.nostr.net", success: true }],
    successes: 1,
    failures: 0,
  });
  questionnaireNostrMocks.publishQuestionnaireState.mockResolvedValue({
    eventId: "mock-state-event",
    event: {
      id: "mock-state-event",
      kind: 6421,
      tags: [["state", "open"]],
    },
    relayResults: [{ relay: "wss://relay.nostr.net", success: true }],
    successes: 1,
    failures: 0,
  });
  vi.mocked(fetchOptionAWorkerStatusDmsWithNsec).mockResolvedValue([]);
  vi.mocked(fetchOptionAWorkerStatusDms).mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.clearAllMocks();
});

describe("QuestionnaireCoordinatorPanel option_a mode", () => {
  it("detects a public definition collision but accepts an identical organiser retry", async () => {
    const coordinatorSecret = generateSecretKey();
    const coordinatorHex = getPublicKey(coordinatorSecret);
    const coordinatorNpub = nip19.npubEncode(coordinatorHex);
    const definition = makeDefinition({
      questionnaireId: "q_collision",
      title: "Collision check",
      coordinatorNpub,
    });
    sharedNostrPoolMocks.querySync.mockResolvedValue([makeDefinitionEvent({
      id: "same-definition",
      pubkey: coordinatorHex,
      questionnaireId: definition.questionnaireId,
      title: definition.title,
      coordinatorNpub,
    })]);

    await expect(checkQuestionnaireDefinitionCollision({ definition, coordinatorNpub })).resolves.toMatchObject({
      kind: "own_identical",
    });

    sharedNostrPoolMocks.querySync.mockResolvedValue([makeDefinitionEvent({
      id: "other-definition",
      pubkey: "b".repeat(64),
      questionnaireId: definition.questionnaireId,
      title: "Other definition",
      coordinatorNpub: nip19.npubEncode("b".repeat(64)),
    })]);
    await expect(checkQuestionnaireDefinitionCollision({ definition, coordinatorNpub })).resolves.toMatchObject({
      kind: "collision",
    });
  });

  it("uses the standard coordinator questionnaire form even when option_a is requested", () => {
    render(<QuestionnaireCoordinatorPanel />);
    expect(screen.getByRole("option", { name: / \[Draft\]$/ })).toBeTruthy();
    expect(screen.getByLabelText("Title")).toBeTruthy();
    expect(screen.getByLabelText("Questionnaire ID")).toBeTruthy();
    expect(screen.getByText("Generate ID")).toBeTruthy();
    expect(screen.queryByText("Show invite link")).toBeNull();
  });

  it("keeps audit proxy setup out of the build actions until publication", () => {
    const onConfigureWorker = vi.fn();
    render(<QuestionnaireCoordinatorPanel onConfigureWorker={onConfigureWorker} />);

    expect(screen.queryByText("Set up proxy")).toBeNull();

    expect(onConfigureWorker).not.toHaveBeenCalled();
  });

  it("uses the active questionnaire id on build and proxy pages", async () => {
    window.localStorage.setItem(
      buildSimpleNamespacedLocalStorageKey("coordinator.questionnaire-draft-data.v1"),
      JSON.stringify({ questionnaireId: "q_stored_draft" }),
    );
    const onConfigureWorker = vi.fn();

    render(
      <QuestionnaireCoordinatorPanel
        view='build'
        buildPage='proxy'
        initialQuestionnaireId='q_active'
        proxySetupSignal={1}
        onConfigureWorker={onConfigureWorker}
      />,
    );

    expect((screen.getByLabelText("Questionnaire") as HTMLSelectElement).value).toBe("q_active");
    expect((screen.getByLabelText("Questionnaire ID") as HTMLInputElement).value).toBe("q_active");
    await waitFor(() => expect(onConfigureWorker).toHaveBeenCalledWith("q_active"));
  });

  it("keeps questionnaire questions under one hidden ballot index", async () => {
    render(<QuestionnaireCoordinatorPanel view='build' coordinatorNpub='npub1organiser' />);

    fireEvent.click(screen.getByRole("button", { name: "Add Question" }));
    fireEvent.click(screen.getByRole("button", { name: "Add Question" }));

    expect(screen.queryByLabelText("Question 1 ballot index")).toBeNull();
    expect(screen.queryByLabelText("Question 2 ballot index")).toBeNull();
    expect(screen.queryByLabelText("Question 3 ballot index")).toBeNull();

    const stored = JSON.parse(
      window.localStorage.getItem(buildSimpleNamespacedLocalStorageKey("coordinator.questionnaire-draft-data.v1")) ?? "{}",
    ) as { questions?: Array<{ ballotSlot?: { slotIndex?: number; slotId?: string; version?: number } }> };

    expect(stored.questions?.[0]?.ballotSlot?.slotIndex).toBe(1);
    expect(stored.questions?.[1]?.ballotSlot?.slotIndex).toBe(1);
    expect(stored.questions?.[2]?.ballotSlot?.slotIndex).toBe(1);
    expect(stored.questions?.[0]?.ballotSlot?.slotId).toBe("ballot-1");
    expect(stored.questions?.[1]?.ballotSlot?.slotId).toBe("ballot-1");
    expect(stored.questions?.[2]?.ballotSlot?.slotId).toBe("ballot-1");
    expect(stored.questions?.[0]?.ballotSlot?.version).toBe(stored.questions?.[1]?.ballotSlot?.version);
    expect(stored.questions?.[1]?.ballotSlot?.version).toBe(stored.questions?.[2]?.ballotSlot?.version);
  });

  it("defines a named voter group and assigns it to a question", async () => {
    render(<QuestionnaireCoordinatorPanel view='build' coordinatorNpub='npub1organiser' />);

    fireEvent.change(screen.getByLabelText("Add voter group"), { target: { value: "North district" } });
    fireEvent.click(screen.getByRole("button", { name: "Add group" }));

    const groupSelect = screen.getByLabelText("Question 1 voter group") as HTMLSelectElement;
    const groupOption = [...groupSelect.options].find((option) => option.text === "North district");
    expect(groupOption?.value).toMatch(/^group_[a-f0-9]+$/);
    fireEvent.change(groupSelect, { target: { value: groupOption?.value } });

    await waitFor(() => {
      const stored = JSON.parse(
        window.localStorage.getItem(buildSimpleNamespacedLocalStorageKey("coordinator.questionnaire-draft-data.v1")) ?? "{}",
      ) as { voterGroups?: Array<{ id: string; label: string }>; questions?: Array<{ requiredScope?: string }> };
      expect(stored.voterGroups).toEqual([{ id: groupOption?.value, label: "North district" }]);
      expect(stored.questions?.[0]?.requiredScope).toBe(groupOption?.value);
    });
    expect((screen.getByRole("button", { name: "Voter group is in use" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("does not show the JSON preview controls in the build actions", () => {
    render(<QuestionnaireCoordinatorPanel />);

    expect(screen.queryByRole("button", { name: "Preview JSON" })).toBeNull();
    expect(screen.queryByText("Draft preview")).toBeNull();
  });

  it("generates a new questionnaire id and proxy identity when the coordinator New identity event fires", async () => {
    render(<QuestionnaireCoordinatorPanel />);

    const idInput = screen.getByLabelText("Questionnaire ID") as HTMLInputElement;
    fireEvent.change(screen.getByLabelText("Mode"), { target: { value: "delegated_worker" } });
    const workerNpubInput = screen.getByLabelText("Guardian npub") as HTMLInputElement;
    const previousId = idInput.value;

    expect(screen.queryByLabelText("Private key")).toBeNull();
    expect(workerNpubInput.value).toBe("");

    fireEvent(window, new Event("auditable-voting:coordinator-new"));

    expect(idInput.value).toMatch(/^q_\d{6}_\d{6}$/);
    expect(idInput.value).not.toBe(previousId);
    const workerNsecInput = await screen.findByLabelText("Private key") as HTMLInputElement;
    expect(workerNsecInput.value).not.toMatch(/^nsec1/);
    fireEvent.click(screen.getByText("Reveal"));
    await waitFor(() => {
      expect(workerNsecInput.value).toMatch(/^nsec1/);
      expect(workerNpubInput.value).toMatch(/^npub1/);
    });
  });

  it("uses a live available proxy for delegated setup instead of a stale generated account", async () => {
    const coordinatorSecret = generateSecretKey();
    const coordinatorNpub = nip19.npubEncode(getPublicKey(coordinatorSecret));
    const coordinatorNsec = nip19.nsecEncode(coordinatorSecret);
    const liveWorkerNpub = nip19.npubEncode("3".repeat(64));
    vi.mocked(fetchOptionAWorkerStatusDmsWithNsec).mockResolvedValue([{
      type: "worker_status",
      schemaVersion: 1,
      workerNpub: liveWorkerNpub,
      coordinatorNpub,
      workerVersion: "0.1.26",
      state: "active",
      heartbeatAt: "2026-06-17T23:30:00.000Z",
      delegationId: "delegation_previous",
      delegationState: "active",
      activeElectionId: "q_previous",
      advertisedRelays: ["wss://relay.nostr.net", "wss://nos.lol"],
      supportedCapabilities: ["issue_blind_tokens"],
    }]);

    render(
      <QuestionnaireCoordinatorPanel
        coordinatorNpub={coordinatorNpub}
        coordinatorNsec={coordinatorNsec}
      />,
    );

    fireEvent.change(screen.getByLabelText("Mode"), { target: { value: "delegated_worker" } });

    await waitFor(() => {
      expect((screen.getByLabelText("Guardian npub") as HTMLInputElement).value).toBe(liveWorkerNpub);
    });
    expect(screen.queryByLabelText("Private key")).toBeNull();
    expect((document.querySelector("#delegated-worker-relays") as HTMLTextAreaElement | null)?.value).toContain("wss://relay.nostr.net");
  });

  it("refreshes a stored proxy account when the setup page is opened", async () => {
    const staleWorkerNpub = nip19.npubEncode("2".repeat(64));
    const coordinatorSecret = generateSecretKey();
    const coordinatorNpub = nip19.npubEncode(getPublicKey(coordinatorSecret));
    const coordinatorNsec = nip19.nsecEncode(coordinatorSecret);
    window.localStorage.setItem(
      buildSimpleNamespacedLocalStorageKey("coordinator.questionnaire-draft-data.v1"),
      JSON.stringify({
        questionnaireId: "q_stale_proxy_setup",
        title: "",
        description: "",
        closeTimerEnabled: false,
        closeAfterMinutes: "60",
        questions: [{
          questionId: "q1",
          prompt: "Proceed?",
          required: true,
          type: "yes_no",
        }],
        delegationMode: "delegated_worker",
        delegatedWorkerNpub: staleWorkerNpub,
      }),
    );

    render(
      <QuestionnaireCoordinatorPanel
        view='build'
        buildPage='proxy'
        coordinatorNpub={coordinatorNpub}
        coordinatorNsec={coordinatorNsec}
      />,
    );

    const workerNpubInput = await screen.findByLabelText("Guardian npub") as HTMLInputElement;
    const workerNsecInput = await screen.findByLabelText("Private key") as HTMLInputElement;
    expect(workerNsecInput.value).not.toMatch(/^nsec1/);
    fireEvent.click(screen.getByText("Reveal"));
    await waitFor(() => {
      expect(workerNpubInput.value).toMatch(/^npub1/);
      expect(workerNpubInput.value).not.toBe(staleWorkerNpub);
      expect(workerNsecInput.value).toMatch(/^nsec1/);
    });

    expect(screen.getByRole("button", { name: "Copy quick start" })).toBeTruthy();
    fireEvent.click(screen.getByText("Connection details"));
    expect((screen.getByRole("button", { name: "Confirm configuration" }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByRole("status", { name: "Guardian connection" })).toBeTruthy();
    fireEvent.click(screen.getByText("Hide key"));
    expect(workerNsecInput.value).not.toMatch(/^nsec1/);
  });

  it("does not replace the generated setup account with an older proxy heartbeat", async () => {
    const coordinatorSecret = generateSecretKey();
    const coordinatorNpub = nip19.npubEncode(getPublicKey(coordinatorSecret));
    const coordinatorNsec = nip19.nsecEncode(coordinatorSecret);
    const oldWorkerNpub = nip19.npubEncode("4".repeat(64));
    vi.mocked(fetchOptionAWorkerStatusDmsWithNsec).mockResolvedValue([{
      type: "worker_status",
      schemaVersion: 1,
      workerNpub: oldWorkerNpub,
      coordinatorNpub,
      workerVersion: "0.1.37",
      state: "active",
      heartbeatAt: new Date().toISOString(),
      delegationId: "delegation_old_worker",
      delegationState: "active",
      activeElectionId: "q_old",
    }]);

    render(
      <QuestionnaireCoordinatorPanel
        coordinatorNpub={coordinatorNpub}
        coordinatorNsec={coordinatorNsec}
        view='build'
        buildPage='proxy'
      />,
    );

    await waitFor(() => expect(fetchOptionAWorkerStatusDmsWithNsec).toHaveBeenCalled());
    await new Promise((resolve) => window.setTimeout(resolve, 25));
    const generatedWorkerNpub = (screen.getByLabelText("Guardian npub") as HTMLInputElement).value;
    expect(generatedWorkerNpub).toMatch(/^npub1/);
    expect(generatedWorkerNpub).not.toBe(oldWorkerNpub);
    expect(screen.getByRole("button", { name: "Copy quick start" })).toBeTruthy();
  });

  it("does not switch a Browser-only draft back to Guardian when opening Guardian", async () => {
    const coordinatorSecret = generateSecretKey();
    const coordinatorNpub = nip19.npubEncode(getPublicKey(coordinatorSecret));
    const coordinatorNsec = nip19.nsecEncode(coordinatorSecret);
    const draftKey = buildSimpleNamespacedLocalStorageKey("coordinator.questionnaire-draft-data.v1");
    const first = render(<QuestionnaireCoordinatorPanel view='build' coordinatorNpub={coordinatorNpub} coordinatorNsec={coordinatorNsec} />);
    const mode = await screen.findByLabelText("Mode") as HTMLSelectElement;
    fireEvent.change(mode, { target: { value: "browser_only" } });
    await waitFor(() => expect(JSON.parse(window.localStorage.getItem(draftKey) ?? "{}").delegationMode).toBe("browser_only"));
    first.unmount();

    render(<QuestionnaireCoordinatorPanel view='build' buildPage='proxy' coordinatorNpub={coordinatorNpub} coordinatorNsec={coordinatorNsec} />);
    await waitFor(() => expect((screen.getByLabelText("Guardian npub") as HTMLInputElement).value).toMatch(/^npub1/));
    expect(JSON.parse(window.localStorage.getItem(draftKey) ?? "{}").delegationMode).toBe("browser_only");
  });

  it("persists Browser only for a published questionnaire and clears the active Guardian", async () => {
    const coordinatorSecret = generateSecretKey();
    const coordinatorNpub = nip19.npubEncode(getPublicKey(coordinatorSecret));
    const coordinatorNsec = nip19.nsecEncode(coordinatorSecret);
    const questionnaireId = "q_published_browser_only";
    storeCachedQuestionnaireDefinition(makeDefinition({
      questionnaireId,
      title: "Published",
      coordinatorNpub,
    }));
    upsertElectionSummary({
      electionId: questionnaireId,
      title: "Published",
      description: "",
      state: "open",
      coordinatorNpub,
      issueBlindTokensWorker: {
        delegationId: "delegation_published",
        workerNpub: "npub1worker",
      },
    });
    upsertStoredWorkerDelegation({
      electionId: questionnaireId,
      mode: "delegated_worker",
      activeDelegation: {
        type: "worker_delegation",
        schemaVersion: 1,
        delegationId: "delegation_published",
        electionId: questionnaireId,
        coordinatorNpub,
        workerNpub: "npub1worker",
        capabilities: ["issue_blind_tokens"],
        controlRelays: ["wss://relay.example"],
        issuedAt: "2026-11-22T00:00:00.000Z",
        expiresAt: "2030-11-22T00:00:00.000Z",
      },
      lastRevocation: null,
      lastUpdatedAt: "2026-11-22T00:00:00.000Z",
    });
    const draftKey = buildSimpleNamespacedLocalStorageKey("coordinator.questionnaire-draft-data.v1");
    window.localStorage.setItem(draftKey, JSON.stringify({
      questionnaireId,
      title: { en: "Published" },
      description: { en: "" },
      closeTimerEnabled: false,
      closeAfterMinutes: "60",
      questions: [{
        questionId: "q1",
        prompt: "Proceed?",
        required: true,
        type: "yes_no",
      }],
      delegationMode: "delegated_worker",
      delegatedWorkerNpub: "npub1worker",
    }));

    const onIssuerStatusChange = vi.fn();
    const guardian = render(
      <QuestionnaireCoordinatorPanel
        view='build'
        coordinatorNpub={coordinatorNpub}
        coordinatorNsec={coordinatorNsec}
        initialQuestionnaireId={questionnaireId}
        onIssuerStatusChange={onIssuerStatusChange}
      />,
    );
    const mode = await screen.findByLabelText("Mode") as HTMLSelectElement;
    await waitFor(() => expect(mode.value).toBe("delegated_worker"));
    fireEvent.change(mode, { target: { value: "browser_only" } });
    await waitFor(() => expect(JSON.parse(window.localStorage.getItem(draftKey) ?? "{}").delegationMode).toBe("browser_only"));
    guardian.unmount();

    render(
      <QuestionnaireCoordinatorPanel
        view='responses'
        coordinatorNpub={coordinatorNpub}
        coordinatorNsec={coordinatorNsec}
        initialQuestionnaireId={questionnaireId}
        onIssuerStatusChange={onIssuerStatusChange}
      />,
    );
    await waitFor(() => expect(onIssuerStatusChange).toHaveBeenCalledWith(expect.objectContaining({ mode: "browser_only" })));
  });

  it("fetches Guardian heartbeats with the signer when no nsec is available", async () => {
    const coordinatorSecret = generateSecretKey();
    const coordinatorNpub = nip19.npubEncode(getPublicKey(coordinatorSecret));
    render(
      <QuestionnaireCoordinatorPanel
        view='build'
        buildPage='proxy'
        coordinatorNpub={coordinatorNpub}
      />,
    );
    await waitFor(() => expect(fetchOptionAWorkerStatusDms).toHaveBeenCalledWith(expect.objectContaining({ coordinatorNpub })));
    expect(fetchOptionAWorkerStatusDmsWithNsec).not.toHaveBeenCalled();
  });

  it("reuses a generated proxy account when the setup page is reopened", async () => {
    const coordinatorSecret = generateSecretKey();
    const coordinatorNpub = nip19.npubEncode(getPublicKey(coordinatorSecret));
    const coordinatorNsec = nip19.nsecEncode(coordinatorSecret);
    render(<QuestionnaireCoordinatorPanel view='build' buildPage='proxy' coordinatorNpub={coordinatorNpub} coordinatorNsec={coordinatorNsec} />);

    fireEvent.click(screen.getByText("Guardian account"));
    fireEvent.click(screen.getByRole("button", { name: "New account" }));

    const workerNsecInput = await screen.findByLabelText("Private key") as HTMLInputElement;
    expect(workerNsecInput.value).not.toMatch(/^nsec1/);
    fireEvent.click(screen.getByText("Reveal"));
    const workerNpubInput = screen.getByLabelText("Guardian npub") as HTMLInputElement;
    const generatedWorkerNsec = workerNsecInput.value;
    const generatedWorkerNpub = workerNpubInput.value;
    await waitFor(() => {
      const stored = JSON.parse(
        window.localStorage.getItem(buildSimpleNamespacedLocalStorageKey("coordinator.questionnaire-draft-data.v1")) ?? "{}",
      ) as { generatedWorkerNsec?: string; generatedWorkerNpub?: string };
      expect(stored.generatedWorkerNsec).toBe(generatedWorkerNsec);
      expect(stored.generatedWorkerNpub).toBe(generatedWorkerNpub);
    });

    cleanup();
    render(<QuestionnaireCoordinatorPanel view='build' buildPage='proxy' coordinatorNpub={coordinatorNpub} coordinatorNsec={coordinatorNsec} />);

    const restoredWorkerNsecInput = await screen.findByLabelText("Private key") as HTMLInputElement;
    expect(restoredWorkerNsecInput.value).not.toContain(generatedWorkerNsec);
    fireEvent.click(screen.getByLabelText("Copy private key"));
    expect(tryWriteClipboard).toHaveBeenCalledWith(generatedWorkerNsec);
    expect(restoredWorkerNsecInput.value).not.toContain(generatedWorkerNsec);
    fireEvent.click(screen.getByText("Reveal"));
    await waitFor(() => {
      expect((screen.getByLabelText("Guardian npub") as HTMLInputElement).value).toMatch(/^npub1/);
      expect((screen.getByLabelText("Guardian npub") as HTMLInputElement).value).toBe(generatedWorkerNpub);
      expect(restoredWorkerNsecInput.value).toMatch(/^nsec1/);
      expect(restoredWorkerNsecInput.value).toBe(generatedWorkerNsec);
    });
  });

  it("generates a new proxy account when the coordinator account changes", async () => {
    const firstCoordinatorSecret = generateSecretKey();
    const firstCoordinatorNpub = nip19.npubEncode(getPublicKey(firstCoordinatorSecret));
    const firstCoordinatorNsec = nip19.nsecEncode(firstCoordinatorSecret);
    const secondCoordinatorSecret = generateSecretKey();
    const secondCoordinatorNpub = nip19.npubEncode(getPublicKey(secondCoordinatorSecret));
    const secondCoordinatorNsec = nip19.nsecEncode(secondCoordinatorSecret);
    const { rerender } = render(
      <QuestionnaireCoordinatorPanel
        view='build'
        buildPage='proxy'
        coordinatorNpub={firstCoordinatorNpub}
        coordinatorNsec={firstCoordinatorNsec}
      />,
    );
    const firstWorkerNpub = await waitFor(() => {
      const value = (screen.getByLabelText("Guardian npub") as HTMLInputElement).value;
      expect(value).toMatch(/^npub1/);
      return value;
    });

    rerender(
      <QuestionnaireCoordinatorPanel
        view='build'
        buildPage='proxy'
        coordinatorNpub={secondCoordinatorNpub}
        coordinatorNsec={secondCoordinatorNsec}
      />,
    );

    await waitFor(() => {
      const value = (screen.getByLabelText("Guardian npub") as HTMLInputElement).value;
      expect(value).toMatch(/^npub1/);
      expect(value).not.toBe(firstWorkerNpub);
    });
  });

  it("shows separate public and private DM relay lists in the worker quick start command", async () => {
    const coordinatorSecret = generateSecretKey();
    const coordinatorNpub = nip19.npubEncode(getPublicKey(coordinatorSecret));
    const coordinatorNsec = nip19.nsecEncode(coordinatorSecret);

    render(
      <QuestionnaireCoordinatorPanel
        coordinatorNpub={coordinatorNpub}
        coordinatorNsec={coordinatorNsec}
      />,
    );

    fireEvent.change(screen.getByLabelText("Mode"), { target: { value: "delegated_worker" } });

    expect(await screen.findByRole("button", { name: "Copy quick start" })).toBeTruthy();
    expect(screen.queryByText("Audit proxy downloads")).toBeNull();
    expect(screen.queryByLabelText("Direct command-line launch")).toBeNull();
  });

  it("shows the current and published organiser questionnaires in the live status selector", async () => {
    const coordinatorNpub = "npub1organiser";
    upsertElectionSummary({
      electionId: "q_first_local",
      title: "First local questionnaire",
      description: "",
      state: "open",
      openedAt: "2026-06-01T10:00:00.000Z",
      closedAt: null,
      coordinatorNpub,
    });
    upsertElectionSummary({
      electionId: "q_second_local",
      title: "Second local questionnaire",
      description: "",
      state: "open",
      openedAt: "2026-06-02T10:00:00.000Z",
      closedAt: null,
      coordinatorNpub,
    });
    upsertElectionSummary({
      electionId: "q_other_organiser",
      title: "Other organiser questionnaire",
      description: "",
      state: "open",
      openedAt: "2026-06-03T10:00:00.000Z",
      closedAt: null,
      coordinatorNpub: "npub1other",
    });
    upsertElectionSummary({
      electionId: "q_stale_mismatched",
      title: "Stale mismatched questionnaire",
      description: "",
      state: "open",
      openedAt: "2026-06-04T10:00:00.000Z",
      closedAt: null,
      coordinatorNpub,
    });
    storeCachedQuestionnaireDefinition(makeDefinition({
      questionnaireId: "q_stale_mismatched",
      title: "Stale mismatched questionnaire",
      coordinatorNpub: "npub1other",
    }));

    render(<QuestionnaireCoordinatorPanel view='responses' coordinatorNpub={coordinatorNpub} />);

    const selector = await screen.findByRole("combobox", { name: "Questionnaire" }) as HTMLSelectElement;
    await waitFor(() => {
      const optionText = [...selector.options].map((option) => option.textContent ?? "");
      expect(optionText).toEqual([
        "1. First local questionnaire - q_first_local [Draft]",
      ]);
      expect(optionText.some((text) => text.includes("Other organiser questionnaire"))).toBe(false);
      expect(optionText.some((text) => text.includes("Stale mismatched questionnaire"))).toBe(false);
    });
  });

  it("hides result publishing actions on Session when the selected questionnaire is still a draft", async () => {
    render(<QuestionnaireCoordinatorPanel view='responses' coordinatorNpub='npub1organiser' />);

    expect(await screen.findByRole("combobox", { name: "Questionnaire" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Publish results" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Close & Publish" })).toBeNull();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeTruthy();
    expect(screen.queryByText("Publish a questionnaire to inspect results.")).toBeNull();
  });

  it("asks for in-app confirmation before closing and publishing results", async () => {
    const confirmSpy = vi.spyOn(window, "confirm");
    const coordinatorSecret = generateSecretKey();
    const coordinatorNpub = nip19.npubEncode(getPublicKey(coordinatorSecret));
    const coordinatorNsec = nip19.nsecEncode(coordinatorSecret);
    storeCachedQuestionnaireDefinition(makeDefinition({
      questionnaireId: "q_publish_confirm",
      title: "Publish confirm",
      coordinatorNpub,
    }));
    upsertElectionSummary({
      electionId: "q_publish_confirm",
      title: "Publish confirm",
      description: "",
      state: "open",
      openedAt: "2026-06-02T10:00:00.000Z",
      closedAt: null,
      coordinatorNpub,
    });

    try {
      render(
        <QuestionnaireCoordinatorPanel
          view='responses'
          coordinatorNpub={coordinatorNpub}
          coordinatorNsec={coordinatorNsec}
          knownVoterCount={2}
          optionAAcceptedCount={1}
        />,
      );

      fireEvent.click(await screen.findByRole("button", { name: "Close & Publish" }));

      expect(confirmSpy).not.toHaveBeenCalled();
      expect(questionnaireNostrMocks.publishQuestionnaireState).not.toHaveBeenCalled();
      expect(await screen.findByRole("dialog", { name: "Close and publish?" })).toBeTruthy();
      expect(screen.getByText(/Only 1 of 2 expected responses have been received/i)).toBeTruthy();
      expect(screen.getByRole("button", { name: "Confirm and publish" })).toBeTruthy();
    } finally {
      confirmSpy.mockRestore();
    }
  });

  it("allows an organiser to close and publish an empty questionnaire", async () => {
    const coordinatorSecret = generateSecretKey();
    const coordinatorNpub = nip19.npubEncode(getPublicKey(coordinatorSecret));
    const coordinatorNsec = nip19.nsecEncode(coordinatorSecret);
    storeCachedQuestionnaireDefinition(makeDefinition({
      questionnaireId: "q_publish_empty",
      title: "Empty questionnaire",
      coordinatorNpub,
    }));
    upsertElectionSummary({
      electionId: "q_publish_empty",
      title: "Empty questionnaire",
      description: "",
      state: "open",
      openedAt: "2026-06-02T10:00:00.000Z",
      closedAt: null,
      coordinatorNpub,
    });

    render(
      <QuestionnaireCoordinatorPanel
        view='responses'
        coordinatorNpub={coordinatorNpub}
        coordinatorNsec={coordinatorNsec}
      />,
    );

    const closeButton = await screen.findByRole("button", { name: "Close & Publish" }) as HTMLButtonElement;
    expect(closeButton.disabled).toBe(false);
    fireEvent.click(closeButton);
    expect(await screen.findByRole("dialog", { name: "Close and publish?" })).toBeTruthy();
    expect(screen.getByText(/0 accepted responses will be published/i)).toBeTruthy();
  });

  it("prefers the published summary title over a cached draft title in the live status selector", async () => {
    const coordinatorNpub = "npub1organiser";
    storeCachedQuestionnaireDefinition(makeDefinition({
      questionnaireId: "q_cached_title",
      title: "Copied draft title",
      coordinatorNpub,
    }));
    upsertElectionSummary({
      electionId: "q_cached_title",
      title: "Published questionnaire title",
      description: "",
      state: "open",
      openedAt: "2026-06-02T10:00:00.000Z",
      closedAt: null,
      coordinatorNpub,
    });

    render(<QuestionnaireCoordinatorPanel view='responses' coordinatorNpub={coordinatorNpub} />);

    const selector = await screen.findByRole("combobox", { name: "Questionnaire" }) as HTMLSelectElement;
    await waitFor(() => {
      const optionText = [...selector.options].map((option) => option.textContent ?? "");
      expect(optionText.some((text) => text.includes("Published questionnaire title - q_cached_title"))).toBe(true);
      expect(optionText.some((text) => text.includes("Copied draft title"))).toBe(false);
    });
  });

  it("uses the provided initial questionnaire id for response reads", async () => {
    const coordinatorNpub = "npub1organiser";
    window.localStorage.setItem(
      buildSimpleNamespacedLocalStorageKey("coordinator.questionnaire-draft-data.v1"),
      JSON.stringify({
        questionnaireId: "q_stored_draft",
        title: "Stored draft",
        description: "",
        closeTimerEnabled: false,
        closeAfterMinutes: "60",
        questions: [{
          questionId: "q1",
          prompt: "Proceed?",
          required: true,
          type: "yes_no",
        }],
      }),
    );

    render(
      <QuestionnaireCoordinatorPanel
        view='responses'
        coordinatorNpub={coordinatorNpub}
        initialQuestionnaireId='q_from_url'
      />,
    );

    await waitFor(() => {
      const qTagQueries = sharedNostrPoolMocks.querySync.mock.calls
        .map(([, filter]) => filter as { "#q"?: string[] } | undefined)
        .filter((filter) => Array.isArray(filter?.["#q"]));
      expect(qTagQueries.some((filter) => filter?.["#q"]?.includes("q_from_url"))).toBe(true);
      expect(qTagQueries.some((filter) => filter?.["#q"]?.includes("q_stored_draft"))).toBe(false);
    });
  });

  it("ignores public questionnaire definitions that were not signed by the organiser", async () => {
    const coordinatorHex = "a".repeat(64);
    const otherHex = "b".repeat(64);
    const coordinatorNpub = nip19.npubEncode(coordinatorHex);
    sharedNostrPoolMocks.querySync.mockImplementation(async (_relays, filter) => {
      if (Array.isArray(filter?.kinds) && filter.kinds.includes(QUESTIONNAIRE_DEFINITION_KIND)) {
        return [
          makeDefinitionEvent({
            id: "spoofed-definition",
            pubkey: otherHex,
            questionnaireId: "q_spoofed",
            title: "Spoofed questionnaire",
            coordinatorNpub,
            createdAt: 1781201000,
          }),
          makeDefinitionEvent({
            id: "own-definition",
            pubkey: coordinatorHex,
            questionnaireId: "q_own_public",
            title: "Owned public questionnaire",
            coordinatorNpub,
            createdAt: 1781202000,
          }),
        ];
      }
      return [];
    });

    render(<QuestionnaireCoordinatorPanel view='responses' coordinatorNpub={coordinatorNpub} />);

    const selector = await screen.findByRole("combobox", { name: "Questionnaire" }) as HTMLSelectElement;
    await waitFor(() => {
      const optionText = [...selector.options].map((option) => option.textContent ?? "");
      expect(optionText.some((text) => text.includes("Owned public questionnaire - q_own_public"))).toBe(true);
      expect(optionText.some((text) => text.includes("Spoofed questionnaire"))).toBe(false);
    });
  });

  it("shows previous organiser sessions in the build page selector", async () => {
    const coordinatorNpub = "npub1organiser";
    window.localStorage.setItem(
      buildSimpleNamespacedLocalStorageKey("coordinator.questionnaire-draft-data.v1"),
      JSON.stringify({
        questionnaireId: "q_current_draft",
        title: "Current draft",
        description: "",
        closeTimerEnabled: false,
        closeAfterMinutes: "60",
        questions: [{
          questionId: "q1",
          prompt: "Proceed?",
          required: true,
          type: "yes_no",
        }],
      }),
    );
    upsertElectionSummary({
      electionId: "q_previous_one",
      title: "Previous one",
      description: "",
      state: "open",
      openedAt: "2026-06-02T10:00:00.000Z",
      closedAt: null,
      coordinatorNpub,
    });
    upsertElectionSummary({
      electionId: "q_previous_two",
      title: "Previous two",
      description: "",
      state: "open",
      openedAt: "2026-06-03T10:00:00.000Z",
      closedAt: null,
      coordinatorNpub,
    });

    render(<QuestionnaireCoordinatorPanel view='build' coordinatorNpub={coordinatorNpub} />);

    const selector = await screen.findByRole("combobox", { name: "Questionnaire" }) as HTMLSelectElement;
    await waitFor(() => {
      expect(sharedNostrPoolMocks.querySync).toHaveBeenCalled();
    });

    expect([...selector.options].map((option) => option.value)).toEqual([
      "q_previous_one",
      "q_previous_two",
      "q_current_draft",
    ]);
  });

  it("uses live build draft values for the selected questionnaire label", async () => {
    const coordinatorNpub = "npub1organiser";
    window.localStorage.setItem(
      buildSimpleNamespacedLocalStorageKey("coordinator.questionnaire-draft-data.v1"),
      JSON.stringify({
        questionnaireId: "q_live_draft",
        title: "Live draft",
        description: "",
        closeTimerEnabled: false,
        closeAfterMinutes: "60",
        questions: [{
          questionId: "q1",
          prompt: "Proceed?",
          required: true,
          type: "yes_no",
        }],
      }),
    );
    upsertElectionSummary({
      electionId: "q_live_draft",
      title: "Old draft summary",
      description: "",
      state: "draft",
      openedAt: null,
      closedAt: null,
      coordinatorNpub,
    });

    render(<QuestionnaireCoordinatorPanel view='build' coordinatorNpub={coordinatorNpub} />);

    const selector = await screen.findByRole("combobox", { name: "Questionnaire" }) as HTMLSelectElement;
    const titleInput = screen.getByLabelText("Title") as HTMLInputElement;
    const questionnaireIdInput = screen.getByLabelText("Questionnaire ID") as HTMLInputElement;

    await waitFor(() => {
      expect(selector.options[0]?.textContent).toBe("1. Live draft - q_live_draft [Draft]");
    });

    fireEvent.change(titleInput, { target: { value: "Edited live draft" } });
    await waitFor(() => {
      expect(selector.options[0]?.textContent).toBe("1. Edited live draft - q_live_draft [Draft]");
    });

    fireEvent.change(questionnaireIdInput, { target: { value: "q_edited_live" } });
    await waitFor(() => {
      expect([...selector.options].map((option) => option.value)).toEqual(["q_edited_live"]);
      expect(selector.options[0]?.textContent).toBe("1. Edited live draft - q_edited_live [Draft]");
    });
  });

  it("keeps the selector on the build page and locks published questionnaire fields", async () => {
    const coordinatorNpub = "npub1organiser";
    window.localStorage.setItem(
      buildSimpleNamespacedLocalStorageKey("coordinator.questionnaire-draft-data.v1"),
      JSON.stringify({
        questionnaireId: "q_published_readonly",
        title: "Published readonly questionnaire",
        description: "",
        closeTimerEnabled: false,
        closeAfterMinutes: "60",
        questions: [{
          questionId: "q1",
          prompt: "Proceed?",
          required: true,
          type: "yes_no",
        }],
      }),
    );
    storeCachedQuestionnaireDefinition(makeDefinition({
      questionnaireId: "q_published_readonly",
      title: "Published readonly questionnaire",
      coordinatorNpub,
    }));
    upsertElectionSummary({
      electionId: "q_published_readonly",
      title: "Published readonly questionnaire",
      description: "",
      state: "open",
      openedAt: "2026-06-02T10:00:00.000Z",
      closedAt: null,
      coordinatorNpub,
    });

    render(<QuestionnaireCoordinatorPanel view='build' coordinatorNpub={coordinatorNpub} />);

    const selector = await screen.findByRole("combobox", { name: "Questionnaire" }) as HTMLSelectElement;
    await waitFor(() => {
      expect([...selector.options].map((option) => option.value)).toEqual(["q_published_readonly"]);
    });

    const titleInput = screen.getByLabelText("Title") as HTMLInputElement;
    const questionnaireIdInput = screen.getByLabelText("Questionnaire ID") as HTMLInputElement;
    await waitFor(() => {
      expect(titleInput.value).toBe("Published readonly questionnaire");
      expect(questionnaireIdInput.value).toBe("q_published_readonly");
    });
    expect(titleInput.matches(":disabled")).toBe(true);
    expect(questionnaireIdInput.matches(":disabled")).toBe(true);
    expect((screen.getByDisplayValue("Proceed?") as HTMLInputElement).matches(":disabled")).toBe(true);
    expect(screen.queryByRole("button", { name: "Go Live" })).toBeNull();
  });

  it("switches from a locked published questionnaire to the parent requested draft round", async () => {
    const coordinatorNpub = "npub1organiser";
    window.localStorage.setItem(
      buildSimpleNamespacedLocalStorageKey("coordinator.questionnaire-draft-data.v1"),
      JSON.stringify({
        questionnaireId: "q_published_before_new_round",
        title: "Published before new round",
        description: "",
        closeTimerEnabled: false,
        closeAfterMinutes: "60",
        questions: [{
          questionId: "q1",
          prompt: "Proceed?",
          required: true,
          type: "yes_no",
        }],
      }),
    );
    storeCachedQuestionnaireDefinition(makeDefinition({
      questionnaireId: "q_published_before_new_round",
      title: "Published before new round",
      coordinatorNpub,
    }));
    upsertElectionSummary({
      electionId: "q_published_before_new_round",
      title: "Published before new round",
      description: "",
      state: "open",
      openedAt: "2026-06-02T10:00:00.000Z",
      closedAt: null,
      coordinatorNpub,
    });

    const { rerender } = render(<QuestionnaireCoordinatorPanel view='build' coordinatorNpub={coordinatorNpub} />);

    const titleInput = screen.getByLabelText("Title") as HTMLInputElement;
    const questionnaireIdInput = screen.getByLabelText("Questionnaire ID") as HTMLInputElement;
    await waitFor(() => {
      expect(questionnaireIdInput.value).toBe("q_published_before_new_round");
    });
    expect(titleInput.matches(":disabled")).toBe(true);
    expect(questionnaireIdInput.matches(":disabled")).toBe(true);

    rerender(
      <QuestionnaireCoordinatorPanel
        view='build'
        coordinatorNpub={coordinatorNpub}
        newRoundMode
        draftQuestionnaireId='q_new_round_from_parent'
      />,
    );

    await waitFor(() => {
      expect(questionnaireIdInput.value).toBe("q_new_round_from_parent");
    });
    expect(titleInput.matches(":disabled")).toBe(false);
    expect(questionnaireIdInput.matches(":disabled")).toBe(false);
    expect(screen.getByRole("option", { name: / \[Draft\]$/ })).toBeTruthy();
  });

  it("offers Start new round without requiring an invited-voter roster", async () => {
    const onAddSession = vi.fn();
    render(
      <QuestionnaireCoordinatorPanel
        view='build'
        coordinatorNpub='npub1organiser'
        canAddSession
        onAddSession={onAddSession}
      />,
    );

    expect(screen.queryByRole("button", { name: "Add session" })).toBeNull();
    const startButton = await screen.findByRole("button", { name: "Start new round" });
    expect(startButton.matches(":disabled")).toBe(false);
    fireEvent.click(startButton);
    expect(onAddSession).toHaveBeenCalledTimes(1);
  });

  it("publishes a new round when no invited-voter roster can be applied", async () => {
    const coordinatorSecret = generateSecretKey();
    const coordinatorNpub = nip19.npubEncode(getPublicKey(coordinatorSecret));
    const coordinatorNsec = nip19.nsecEncode(coordinatorSecret);
    window.localStorage.setItem(
      buildSimpleNamespacedLocalStorageKey("coordinator.questionnaire-draft-data.v1"),
      JSON.stringify({
        questionnaireId: "q_round_one",
        title: "Round two",
        description: "Second round",
        closeTimerEnabled: false,
        closeAfterMinutes: "60",
        questions: [{
          questionId: "q1",
          prompt: "Proceed?",
          required: true,
          type: "yes_no",
        }],
      }),
    );

    const { rerender } = render(
      <QuestionnaireCoordinatorPanel view='build' coordinatorNpub={coordinatorNpub} coordinatorNsec={coordinatorNsec} />,
    );
    rerender(
      <QuestionnaireCoordinatorPanel
        view='build'
        coordinatorNpub={coordinatorNpub}
        coordinatorNsec={coordinatorNsec}
        newRoundMode
        draftQuestionnaireId='q_new_round_no_roster'
        canApplyAdmissionsOnPublish={false}
      />,
    );

    await waitFor(() => {
      expect((screen.getByLabelText("Questionnaire ID") as HTMLInputElement).value).toBe("q_new_round_no_roster");
    });
    expect(screen.queryByRole("button", { name: "Publish to invited voters" })).toBeNull();
    expect(screen.getByText(/No voter list carried over/)).toBeTruthy();
    const publishButton = screen.getByRole("button", { name: "Publish new round" });
    await waitFor(() => expect(publishButton.matches(":disabled")).toBe(false));
    fireEvent.click(publishButton);
    await waitFor(() => {
      expect(questionnaireNostrMocks.publishQuestionnaireDefinition).toHaveBeenCalledWith(
        expect.objectContaining({
          definition: expect.objectContaining({ questionnaireId: "q_new_round_no_roster" }),
        }),
      );
    });
  });

  it("keeps Publish to invited voters when a roster is available", async () => {
    const coordinatorSecret = generateSecretKey();
    const coordinatorNpub = nip19.npubEncode(getPublicKey(coordinatorSecret));
    const coordinatorNsec = nip19.nsecEncode(coordinatorSecret);
    window.localStorage.setItem(
      buildSimpleNamespacedLocalStorageKey("coordinator.questionnaire-draft-data.v1"),
      JSON.stringify({
        questionnaireId: "q_round_one",
        title: "Round two",
        description: "Second round",
        closeTimerEnabled: false,
        closeAfterMinutes: "60",
        questions: [{
          questionId: "q1",
          prompt: "Proceed?",
          required: true,
          type: "yes_no",
        }],
      }),
    );

    render(
      <QuestionnaireCoordinatorPanel
        view='build'
        coordinatorNpub={coordinatorNpub}
        coordinatorNsec={coordinatorNsec}
        newRoundMode
        draftQuestionnaireId='q_new_round_with_roster'
        canApplyAdmissionsOnPublish
      />,
    );

    await waitFor(() => {
      expect((screen.getByLabelText("Questionnaire ID") as HTMLInputElement).value).toBe("q_new_round_with_roster");
    });
    expect(screen.queryByRole("button", { name: "Publish new round" })).toBeNull();
    const publishButton = screen.getByRole("button", { name: "Publish to invited voters" });
    await waitFor(() => expect(publishButton.matches(":disabled")).toBe(false));
  });

  it("keeps locally cached drafts editable until they have a published signal", async () => {
    const coordinatorNpub = "npub1organiser";
    window.localStorage.setItem(
      buildSimpleNamespacedLocalStorageKey("coordinator.questionnaire-draft-data.v1"),
      JSON.stringify({
        questionnaireId: "q_cached_draft",
        title: "Cached local draft",
        description: "",
        closeTimerEnabled: false,
        closeAfterMinutes: "60",
        questions: [{
          questionId: "q1",
          prompt: "Proceed?",
          required: true,
          type: "yes_no",
        }],
      }),
    );
    storeCachedQuestionnaireDefinition(makeDefinition({
      questionnaireId: "q_cached_draft",
      title: "Cached local draft",
      coordinatorNpub,
    }));

    render(<QuestionnaireCoordinatorPanel view='build' coordinatorNpub={coordinatorNpub} />);

    const titleInput = screen.getByLabelText("Title") as HTMLInputElement;
    const questionnaireIdInput = screen.getByLabelText("Questionnaire ID") as HTMLInputElement;
    await waitFor(() => {
      expect(titleInput.value).toBe("Cached local draft");
      expect(questionnaireIdInput.value).toBe("q_cached_draft");
    });
    expect(titleInput.matches(":disabled")).toBe(false);
    expect(questionnaireIdInput.matches(":disabled")).toBe(false);
    expect(screen.getByRole("button", { name: "Go Live" })).toBeTruthy();
  });

  it("keeps fresh local runtime summaries editable until a definition is published", async () => {
    const coordinatorNpub = "npub1organiser";
    window.localStorage.setItem(
      buildSimpleNamespacedLocalStorageKey("coordinator.questionnaire-draft-data.v1"),
      JSON.stringify({
        questionnaireId: "q_runtime_open_draft",
        title: "Runtime-created draft",
        description: "",
        closeTimerEnabled: false,
        closeAfterMinutes: "60",
        questions: [{
          questionId: "q1",
          prompt: "Proceed?",
          required: true,
          type: "yes_no",
        }],
      }),
    );
    upsertElectionSummary({
      electionId: "q_runtime_open_draft",
      title: "Runtime-created draft",
      description: "",
      state: "open",
      openedAt: "2026-06-12T10:00:00.000Z",
      closedAt: null,
      coordinatorNpub,
    });

    const onReadinessChange = vi.fn();
    render(
      <QuestionnaireCoordinatorPanel
        view='build'
        coordinatorNpub={coordinatorNpub}
        onReadinessChange={onReadinessChange}
      />,
    );

    const titleInput = screen.getByLabelText("Title") as HTMLInputElement;
    const questionnaireIdInput = screen.getByLabelText("Questionnaire ID") as HTMLInputElement;
    const generateIdButton = screen.getByRole("button", { name: "Generate ID" });
    await waitFor(() => {
      expect(titleInput.value).toBe("Runtime-created draft");
      expect(questionnaireIdInput.value).toBe("q_runtime_open_draft");
    });
    expect(titleInput.matches(":disabled")).toBe(false);
    expect(questionnaireIdInput.matches(":disabled")).toBe(false);
    expect(generateIdButton.matches(":disabled")).toBe(false);
    await waitFor(() => expect(onReadinessChange).toHaveBeenCalled());
    const latestReadiness = onReadinessChange.mock.calls.at(-1)?.[0] ?? [];
    expect(latestReadiness.find((item: { id: string }) => item.id === "question")).toBeUndefined();
    expect(latestReadiness.find((item: { id: string }) => item.id === "title")).toBeUndefined();
    expect(latestReadiness.find((item: { id: string }) => item.id === "description")).toBeUndefined();
    expect(latestReadiness.find((item: { id: string }) => item.id === "basics")).toMatchObject({
      label: "Title & Description",
      group: "questionnaire",
      action: "setup_basics",
      stageLabel: "1",
      complete: false,
    });
    expect(latestReadiness.find((item: { id: string }) => item.id === "answers")).toMatchObject({
      label: "Add a Question",
      group: "questionnaire",
      action: "setup_questions",
      stageLabel: "2",
      complete: true,
    });
    expect(latestReadiness.find((item: { id: string }) => item.id === "publish")).toMatchObject({
      label: "Published",
      group: "session",
      stageLabel: "3",
      complete: false,
    });
    expect(latestReadiness.find((item: { id: string }) => item.id === "proxy")).toMatchObject({
      label: "Guardian setup",
      group: "session",
      action: "setup_proxy",
      disabled: true,
      optional: true,
      stageLabel: "3a",
      complete: false,
    });
    expect(latestReadiness.find((item: { id: string }) => item.id === "invite")).toMatchObject({
      label: "Results & Voters",
      group: "session",
      action: "invite_voters",
      disabled: true,
      stageLabel: "4",
      complete: false,
    });
  });

  it("configures the audit proxy from the just-published definition instead of stale cached definition state", async () => {
    const coordinatorSecret = generateSecretKey();
    const coordinatorNpub = nip19.npubEncode(getPublicKey(coordinatorSecret));
    const coordinatorNsec = nip19.nsecEncode(coordinatorSecret);
    const workerNpub = nip19.npubEncode("9".repeat(64));
    const publishedBlindKey = await generateQuestionnaireBlindKeyPair();
    const staleBlindKey = await generateQuestionnaireBlindKeyPair();
    const staleDefinition = {
      ...makeDefinition({
        questionnaireId: "q_publish_proxy_hash",
        title: "Stale cached definition",
        coordinatorNpub,
      }),
      createdAt: 9999999999,
      openAt: 9999999999,
      closeAt: 10000003600,
      blindSigningPublicKey: toQuestionnaireBlindPublicKey(staleBlindKey),
    };
    storeCachedQuestionnaireDefinition(staleDefinition);
    const draftElection = {
      electionId: "q_publish_proxy_hash",
      title: "Fresh published definition",
      description: "Fresh proxy setup",
      state: "draft" as const,
      openedAt: null,
      closedAt: null,
      coordinatorNpub,
      blindSigningPublicKey: toQuestionnaireBlindPublicKey(publishedBlindKey),
    };
    upsertElectionSummary(draftElection);
    saveCoordinatorState({
      coordinatorNpub,
      state: {
        election: draftElection,
        whitelist: {},
        bearerInviteCodes: {},
        pendingBlindRequests: {},
        issuedBlindResponses: {},
        receivedSubmissions: {},
        acceptedNullifiers: {},
        acceptanceResults: {},
        blindSigningPrivateKey: publishedBlindKey,
        lastUpdatedAt: "2026-06-18T21:30:00.000Z",
      },
    });
    window.localStorage.setItem(
      buildSimpleNamespacedLocalStorageKey("coordinator.questionnaire-draft-data.v1"),
      JSON.stringify({
        questionnaireId: "q_publish_proxy_hash",
        title: "Fresh published definition",
        description: "Fresh proxy setup",
        closeTimerEnabled: false,
        closeAfterMinutes: "60",
        delegationMode: "delegated_worker",
        delegatedWorkerNpub: workerNpub,
        questions: [{
          questionId: "q1",
          prompt: "Proceed?",
          required: true,
          type: "yes_no",
        }],
      }),
    );

    render(
      <QuestionnaireCoordinatorPanel
        view='build'
        coordinatorNpub={coordinatorNpub}
        coordinatorNsec={coordinatorNsec}
        blindSigningPublicKey={toQuestionnaireBlindPublicKey(publishedBlindKey)}
        knownVoterCount={1}
      />,
    );

    const publishButton = await screen.findByRole("button", { name: "Go Live" }) as HTMLButtonElement;
    await waitFor(() => {
      expect(publishButton.matches(":disabled")).toBe(false);
    });
    fireEvent.click(publishButton);

    await waitFor(() => {
      expect(publishOptionAWorkerElectionConfigDm).toHaveBeenCalled();
    });

    const publishedDefinition = questionnaireNostrMocks.publishQuestionnaireDefinition.mock.calls[0]?.[0]?.definition;
    const workerConfigInput = vi.mocked(publishOptionAWorkerElectionConfigDm).mock.calls[0]?.[0];
    expect(publishedDefinition?.title).toBe("Fresh published definition");
    expect(workerConfigInput?.snapshot.definitionReference?.definitionEventId).toBe("mock-published-definition-event");
    expect(workerConfigInput?.snapshot.definitionReference?.definitionHash).toBe(questionnaireDefinitionHash(publishedDefinition));
    expect(workerConfigInput?.snapshot.definitionReference?.definitionHash).not.toBe(questionnaireDefinitionHash(staleDefinition));
    expect(workerConfigInput?.snapshot.blindSigningPrivateKey?.keyId).toBe(publishedBlindKey.keyId);
    expect(workerConfigInput?.snapshot.blindSigningPrivateKey?.keyId).not.toBe(staleBlindKey.keyId);
  });

  it("delivers the generated blind-signing key in the initial worker config after publishing a delegated questionnaire", async () => {
    const coordinatorSecret = generateSecretKey();
    const coordinatorNpub = nip19.npubEncode(getPublicKey(coordinatorSecret));
    const coordinatorNsec = nip19.nsecEncode(coordinatorSecret);
    const workerNpub = nip19.npubEncode("8".repeat(64));

    render(<QuestionnaireCoordinatorPanel coordinatorNpub={coordinatorNpub} coordinatorNsec={coordinatorNsec} />);

    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "New delegated questionnaire" } });
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "A delegated questionnaire for residents." } });
    fireEvent.change(screen.getByPlaceholderText("Question prompt"), { target: { value: "Proceed?" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Translations" })[0]);
    fireEvent.change(screen.getByLabelText("Title (French)"), { target: { value: "Nouveau questionnaire" } });
    fireEvent.change(screen.getByLabelText("Mode"), { target: { value: "delegated_worker" } });
    fireEvent.change(screen.getByLabelText("Guardian npub"), { target: { value: workerNpub } });
    const publishButton = screen.getByRole("button", { name: "Go Live" });
    await waitFor(() => expect(publishButton.matches(":disabled")).toBe(false));
    fireEvent.click(publishButton);

    await waitFor(() => expect(publishOptionAWorkerElectionConfigDm).toHaveBeenCalledTimes(1));
    const definition = questionnaireNostrMocks.publishQuestionnaireDefinition.mock.calls[0]?.[0]?.definition;
    const snapshot = vi.mocked(publishOptionAWorkerElectionConfigDm).mock.calls[0]?.[0]?.snapshot;
    expect(definition.title).toBe("New delegated questionnaire");
    expect(definition.translations?.title).toEqual({ en: "New delegated questionnaire", fr: "Nouveau questionnaire" });
    expect(snapshot?.definition).toEqual(definition);
    expect(snapshot?.definitionReference?.definitionHash).toBe(questionnaireDefinitionHash(definition));
    expect(vi.mocked(publishOptionAWorkerElectionConfigDm).mock.calls[0]?.[0]?.recipientNpub).toBe(workerNpub);
    expect(definition?.blindSigningPublicKey?.keyId).toBeTruthy();
    expect(snapshot?.blindSigningPrivateKey?.keyId).toBe(definition?.blindSigningPublicKey?.keyId);
    expect(loadCoordinatorState({
      coordinatorNpub,
      electionId: definition.questionnaireId,
    })?.blindSigningPrivateKey?.keyId).toBe(definition?.blindSigningPublicKey?.keyId);
  });

  it("publishes a signed private-worker block with the three private queue capabilities", async () => {
    const coordinatorSecret = generateSecretKey();
    const coordinatorNpub = nip19.npubEncode(getPublicKey(coordinatorSecret));
    const coordinatorNsec = nip19.nsecEncode(coordinatorSecret);
    const workerNpub = nip19.npubEncode("7".repeat(64));
    render(<QuestionnaireCoordinatorPanel coordinatorNpub={coordinatorNpub} coordinatorNsec={coordinatorNsec} />);

    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Private queue" } });
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Collect responses through the private ballot queue." } });
    fireEvent.change(screen.getByPlaceholderText("Question prompt"), { target: { value: "Proceed?" } });
    fireEvent.change(screen.getByLabelText("Mode"), { target: { value: "delegated_worker" } });
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    fireEvent.click(screen.getByLabelText("Enable private ballot queue"));
    fireEvent.change(screen.getByLabelText("Guardian npub"), { target: { value: workerNpub } });
    fireEvent.change(screen.getByLabelText("Private ballot relays"), { target: { value: "wss://private.example" } });
    fireEvent.change(screen.getByLabelText("Private batch threshold"), { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText("Private submission deadline"), { target: { value: "2027-01-01T12:00:00Z" } });
    fireEvent.click(screen.getByLabelText("Queue private submissions"));
    fireEvent.click(screen.getByLabelText("Report private queue progress"));
    fireEvent.click(screen.getByLabelText("Release private submission batches"));
    await waitFor(() => {
      expect((screen.getByLabelText("Private ballot relays") as HTMLTextAreaElement).value).toBe("wss://private.example");
      expect((screen.getByLabelText("Private batch threshold") as HTMLInputElement).value).toBe("3");
      expect((screen.getByLabelText("Private submission deadline") as HTMLInputElement).value).toBe("2027-01-01T12:00:00Z");
    });
    fireEvent.click(screen.getByRole("button", { name: "Go Live" }));

    // Publishing creates a real RSA key, which can exceed the default 1s wait.
    await waitFor(() => expect(questionnaireNostrMocks.publishQuestionnaireDefinition).toHaveBeenCalled(), { timeout: 10_000 });
    const definition = questionnaireNostrMocks.publishQuestionnaireDefinition.mock.calls[0]?.[0]?.definition;
    expect(definition?.privateWorker).toEqual({
      npub: workerNpub,
      dmRelays: ["wss://private.example"],
      batchThreshold: 3,
      submissionDeadline: "2027-01-01T12:00:00Z",
    });
    const delegation = vi.mocked(publishOptionAWorkerDelegationDm).mock.calls[0]?.[0]?.delegation;
    expect(delegation?.capabilities).toEqual(expect.arrayContaining([
      "queue_private_submissions",
      "report_private_progress",
      "release_submission_batches",
    ]));
  });

  it("marks incomplete question prompts as missing", () => {
    render(<QuestionnaireCoordinatorPanel />);

    const prompt = screen.getByPlaceholderText("Question prompt");
    expect(prompt.getAttribute("aria-invalid")).toBe("true");
    expect(prompt.className).toContain("is-missing");
    expect(prompt.closest(".simple-questionnaire-question-card")?.className).toContain("is-incomplete");
  });

  it("does not configure the audit proxy when the local blind private key does not match the published vote key", async () => {
    const coordinatorSecret = generateSecretKey();
    const coordinatorNpub = nip19.npubEncode(getPublicKey(coordinatorSecret));
    const coordinatorNsec = nip19.nsecEncode(coordinatorSecret);
    const workerNpub = nip19.npubEncode("1".repeat(64));
    const publishedBlindKey = await generateQuestionnaireBlindKeyPair();
    const mismatchedBlindKey = await generateQuestionnaireBlindKeyPair();
    const publicDefinition = {
      ...makeDefinition({
        questionnaireId: "q_proxy_key_mismatch",
        title: "Proxy key mismatch",
        coordinatorNpub,
      }),
      blindSigningPublicKey: toQuestionnaireBlindPublicKey(publishedBlindKey),
    };
    storeCachedQuestionnaireDefinition(publicDefinition);
    const election = {
      electionId: "q_proxy_key_mismatch",
      title: "Proxy key mismatch",
      description: "",
      state: "open" as const,
      openedAt: "2026-06-17T22:00:00.000Z",
      closedAt: null,
      coordinatorNpub,
      blindSigningPublicKey: publicDefinition.blindSigningPublicKey,
    };
    upsertElectionSummary(election);
    saveCoordinatorState({
      coordinatorNpub,
      state: {
        election,
        whitelist: {},
        bearerInviteCodes: {},
        pendingBlindRequests: {},
        issuedBlindResponses: {},
        receivedSubmissions: {},
        acceptedNullifiers: {},
        acceptanceResults: {},
        blindSigningPrivateKey: mismatchedBlindKey,
        lastUpdatedAt: "2026-06-17T22:00:00.000Z",
      },
    });
    window.localStorage.setItem(
      buildSimpleNamespacedLocalStorageKey("coordinator.questionnaire-draft-data.v1"),
      JSON.stringify({
        questionnaireId: "q_proxy_key_mismatch",
        title: "Proxy key mismatch",
        description: "",
        closeTimerEnabled: false,
        closeAfterMinutes: "60",
        questions: [{
          questionId: "q1",
          prompt: "Proceed?",
          required: true,
          type: "yes_no",
        }],
      }),
    );

    render(
      <QuestionnaireCoordinatorPanel
        view='build'
        coordinatorNpub={coordinatorNpub}
        coordinatorNsec={coordinatorNsec}
        draftQuestionnaireId='q_proxy_key_mismatch'
        knownVoterCount={1}
      />,
    );

    fireEvent.change(await screen.findByLabelText("Mode"), { target: { value: "delegated_worker" } });
    fireEvent.change(await screen.findByLabelText("Guardian npub"), { target: { value: workerNpub } });
    fireEvent.click(screen.getByText("Connection details"));
    fireEvent.click(screen.getByRole("button", { name: "Confirm configuration" }));

    await waitFor(() => {
      expect(screen.getByText(/Audit proxy not configured because no local blind-signing private key matches the published vote key/i)).toBeTruthy();
    });
  });

  it("recovers the matching local blind private key before configuring the audit proxy", async () => {
    const coordinatorSecret = generateSecretKey();
    const coordinatorNpub = nip19.npubEncode(getPublicKey(coordinatorSecret));
    const coordinatorNsec = nip19.nsecEncode(coordinatorSecret);
    const workerNpub = nip19.npubEncode("2".repeat(64));
    const publishedBlindKey = await generateQuestionnaireBlindKeyPair();
    const mismatchedBlindKey = await generateQuestionnaireBlindKeyPair();
    const publicDefinition = {
      ...makeDefinition({
        questionnaireId: "q_proxy_key_recovery",
        title: "Proxy key recovery",
        coordinatorNpub,
      }),
      blindSigningPublicKey: toQuestionnaireBlindPublicKey(publishedBlindKey),
    };
    storeCachedQuestionnaireDefinition(publicDefinition);
    const election = {
      electionId: "q_proxy_key_recovery",
      title: "Proxy key recovery",
      description: "",
      state: "open" as const,
      openedAt: "2026-06-17T22:00:00.000Z",
      closedAt: null,
      coordinatorNpub,
      blindSigningPublicKey: publicDefinition.blindSigningPublicKey,
    };
    upsertElectionSummary(election);
    saveCoordinatorState({
      coordinatorNpub,
      state: {
        election,
        whitelist: {},
        bearerInviteCodes: {},
        pendingBlindRequests: {},
        issuedBlindResponses: {},
        receivedSubmissions: {},
        acceptedNullifiers: {},
        acceptanceResults: {},
        blindSigningPrivateKey: mismatchedBlindKey,
        lastUpdatedAt: "2026-06-17T22:00:00.000Z",
      },
    });
    saveCoordinatorState({
      coordinatorNpub,
      state: {
        election: {
          ...election,
          electionId: "q_previous_matching_key",
          title: "Previous matching key",
        },
        whitelist: {},
        bearerInviteCodes: {},
        pendingBlindRequests: {},
        issuedBlindResponses: {},
        receivedSubmissions: {},
        acceptedNullifiers: {},
        acceptanceResults: {},
        blindSigningPrivateKey: publishedBlindKey,
        lastUpdatedAt: "2026-06-17T21:00:00.000Z",
      },
    });
    window.localStorage.setItem(
      buildSimpleNamespacedLocalStorageKey("coordinator.questionnaire-draft-data.v1"),
      JSON.stringify({
        questionnaireId: "q_proxy_key_recovery",
        title: "Proxy key recovery",
        description: "",
        closeTimerEnabled: false,
        closeAfterMinutes: "60",
        questions: [{
          questionId: "q1",
          prompt: "Proceed?",
          required: true,
          type: "yes_no",
        }],
      }),
    );

    render(
      <QuestionnaireCoordinatorPanel
        view='build'
        coordinatorNpub={coordinatorNpub}
        coordinatorNsec={coordinatorNsec}
        draftQuestionnaireId='q_proxy_key_recovery'
        knownVoterCount={1}
      />,
    );

    fireEvent.change(await screen.findByLabelText("Mode"), { target: { value: "delegated_worker" } });
    fireEvent.change(await screen.findByLabelText("Guardian npub"), { target: { value: workerNpub } });
    fireEvent.click(screen.getByText("Connection details"));
    fireEvent.click(screen.getByRole("button", { name: "Confirm configuration" }));

    await waitFor(() => {
      expect(loadStoredWorkerDelegation(publicDefinition.questionnaireId)?.publicationPending).toBe(false);
    });
    expect(publishOptionAWorkerElectionConfigDm).toHaveBeenCalledWith(expect.objectContaining({
      snapshot: expect.objectContaining({
        blindSigningPrivateKey: expect.objectContaining({
          keyId: publishedBlindKey.keyId,
        }),
      }),
    }));
    expect(loadCoordinatorState({
      coordinatorNpub,
      electionId: "q_proxy_key_recovery",
    })?.blindSigningPrivateKey?.keyId).toBe(publishedBlindKey.keyId);
  });

  it("includes a voter approved while the worker definition fetch is suspended", async () => {
    const coordinatorSecret = generateSecretKey();
    const coordinatorNpub = nip19.npubEncode(getPublicKey(coordinatorSecret));
    const coordinatorNsec = nip19.nsecEncode(coordinatorSecret);
    const workerNpub = nip19.npubEncode("3".repeat(64));
    const approvedVoterNpub = nip19.npubEncode("5".repeat(64));
    const questionnaireId = "q_proxy_config_race";
    const blindKey = await generateQuestionnaireBlindKeyPair();
    const definition = {
      ...makeDefinition({ questionnaireId, title: "Proxy config race", coordinatorNpub }),
      blindSigningPublicKey: toQuestionnaireBlindPublicKey(blindKey),
    };
    const definitionEvent = finalizeEvent({
      kind: QUESTIONNAIRE_DEFINITION_KIND,
      created_at: definition.createdAt,
      tags: [["q", questionnaireId], ["questionnaire-id", questionnaireId]],
      content: JSON.stringify(definition),
    }, coordinatorSecret);
    const election = {
      electionId: questionnaireId,
      title: definition.title,
      description: "",
      state: "open" as const,
      openedAt: "2026-07-22T12:00:00.000Z",
      closedAt: null,
      coordinatorNpub,
      blindSigningPublicKey: definition.blindSigningPublicKey,
    };
    upsertElectionSummary(election);
    saveCoordinatorState({
      coordinatorNpub,
      state: {
        election,
        whitelist: {},
        bearerInviteCodes: {},
        pendingBlindRequests: {},
        issuedBlindResponses: {},
        receivedSubmissions: {},
        acceptedNullifiers: {},
        acceptanceResults: {},
        blindSigningPrivateKey: blindKey,
        lastUpdatedAt: "2026-07-22T12:00:00.000Z",
      },
    });
    window.localStorage.setItem(
      buildSimpleNamespacedLocalStorageKey("coordinator.questionnaire-draft-data.v1"),
      JSON.stringify({
        questionnaireId,
        title: definition.title,
        questions: definition.questions,
        delegationMode: "delegated_worker",
        delegatedWorkerNpub: workerNpub,
      }),
    );

    render(
      <QuestionnaireCoordinatorPanel
        view='build'
        coordinatorNpub={coordinatorNpub}
        coordinatorNsec={coordinatorNsec}
        draftQuestionnaireId={questionnaireId}
        knownVoterCount={0}
      />,
    );
    fireEvent.click(screen.getByText("Connection details"));
    const confirmButton = await screen.findByRole("button", { name: "Confirm configuration" });

    let resolveDefinitionFetch!: (events: Array<typeof definitionEvent>) => void;
    const heldDefinitionFetch = new Promise<Array<typeof definitionEvent>>((resolve) => {
      resolveDefinitionFetch = resolve;
    });
    sharedNostrPoolMocks.querySync.mockClear();
    sharedNostrPoolMocks.querySync.mockImplementation(() => heldDefinitionFetch);
    fireEvent.click(confirmButton);
    await waitFor(() => expect(sharedNostrPoolMocks.querySync).toHaveBeenCalled());

    const suspendedState = loadCoordinatorState({ coordinatorNpub, electionId: questionnaireId });
    expect(suspendedState).not.toBeNull();
    saveCoordinatorState({
      coordinatorNpub,
      state: {
        ...suspendedState!,
        whitelist: {
          [approvedVoterNpub]: {
            electionId: questionnaireId,
            invitedNpub: approvedVoterNpub,
            addedAt: "2026-07-22T12:00:01.000Z",
            credentialsPerVoter: 2,
            ballotGroup: "north",
            claimState: "whitelisted",
          },
        },
        lastUpdatedAt: "2026-07-22T12:00:01.000Z",
      },
    });
    resolveDefinitionFetch([definitionEvent]);

    await waitFor(() => expect(publishOptionAWorkerElectionConfigDm).toHaveBeenCalledTimes(1));
    const snapshot = vi.mocked(publishOptionAWorkerElectionConfigDm).mock.calls[0]?.[0]?.snapshot;
    expect(snapshot).toMatchObject({
      configVersion: 1,
      expectedInviteeCount: 1,
      whitelistNpubs: [approvedVoterNpub],
      proxyVoterNpubs: [approvedVoterNpub],
      ballotGroupsByNpub: { [approvedVoterNpub]: "north" },
      bearerInviteCodes: [],
    });
    expect(snapshot?.expectedInviteeCount).toBe(snapshot?.whitelistNpubs?.length);
  });

  it("arms Browser only on copy, retries a failed certificate and resends to a restarted Guardian", async () => {
    const secret = generateSecretKey();
    const coordinatorNpub = nip19.npubEncode(getPublicKey(secret));
    const coordinatorNsec = nip19.nsecEncode(secret);
    const questionnaireId = "q_quick_start";
    const key = await generateQuestionnaireBlindKeyPair();
    const definition = {
      ...makeDefinition({ questionnaireId, title: "Quick start", coordinatorNpub }),
      blindSigningPublicKey: toQuestionnaireBlindPublicKey(key),
    };
    const election = {
      electionId: questionnaireId, title: definition.title, description: "", state: "open" as const,
      openedAt: new Date().toISOString(), closedAt: null, coordinatorNpub, blindSigningPublicKey: definition.blindSigningPublicKey,
    };
    storeCachedQuestionnaireDefinition(definition);
    upsertElectionSummary(election);
    saveCoordinatorState({ coordinatorNpub, state: {
      election, whitelist: {}, bearerInviteCodes: {}, pendingBlindRequests: {}, issuedBlindResponses: {},
      receivedSubmissions: {}, acceptedNullifiers: {}, acceptanceResults: {}, blindSigningPrivateKey: key,
      lastUpdatedAt: election.openedAt,
    } });
    window.localStorage.setItem(buildSimpleNamespacedLocalStorageKey("coordinator.questionnaire-draft-data.v1"),
      JSON.stringify({ questionnaireId, title: definition.title, questions: definition.questions, delegationMode: "browser_only" }));
    const close = vi.fn();
    vi.mocked(subscribeOptionAWorkerStatusDms).mockReturnValue(close);
    vi.mocked(publishOptionAWorkerElectionConfigDm).mockResolvedValueOnce({
      eventId: "no-config-ack", successes: 0, failures: 1, relayResults: [],
    });
    vi.mocked(publishWorkerDelegationCertificate).mockRejectedValueOnce(new Error("Relay unavailable"));
    render(<QuestionnaireCoordinatorPanel view='build' buildPage='proxy' coordinatorNpub={coordinatorNpub} coordinatorNsec={coordinatorNsec} />);
    await waitFor(() => expect(subscribeOptionAWorkerStatusDms).toHaveBeenCalled());
    const receive = vi.mocked(subscribeOptionAWorkerStatusDms).mock.calls.at(-1)![0].onSnapshot;
    const workerNpub = (screen.getByLabelText("Guardian npub") as HTMLInputElement).value;
    const online = { type: "worker_status", schemaVersion: 1, state: "online", coordinatorNpub, workerNpub } as const;
    act(() => receive({ ...online, heartbeatAt: new Date(Date.now() - 5000).toISOString() }));
    const connection = screen.getByRole("status", { name: "Guardian connection" });
    expect(connection.textContent).toBe("Guardian online");
    const download = screen.getByRole("link", { name: /Download Guardian 0.1.53/ });
    const url = download.getAttribute("href")!;
    expect(url).toMatch(/^https:\/\/blossom\.nsite\.run\/[a-f0-9]{64}$/);
    for (const attempt of [1, 2]) {
      fireEvent.click(await screen.findByRole("button", { name: /Copy quick start|Copied/ }));
      const command = vi.mocked(tryWriteClipboard).mock.calls.at(-1)![0];
      expect(command.includes(url)).toBe(true);
      expect(command.includes(url.split("/").pop()! + "  auditable-voting-worker-linux-x64-musl.tar.gz")).toBe(true);
      expect(command.indexOf("sha256sum -c -")).toBeGreaterThan(command.indexOf("curl -L"));
      expect(command.indexOf("tar -xzf")).toBeGreaterThan(command.indexOf("sha256sum -c -"));
      await waitFor(() => expect(connection.textContent).toBe("Waiting for Guardian…"));
      expect(connection.closest("[data-tone]")?.getAttribute("data-tone")).toBe("pending");
      act(() => receive({ ...online, heartbeatAt: new Date(Date.now() + 60000).toISOString() }));
      expect(publishOptionAWorkerDelegationDm).toHaveBeenCalledTimes(attempt - 1);
      await new Promise((resolve) => setTimeout(resolve, 5));
      act(() => receive({ ...online, heartbeatAt: new Date().toISOString() }));
      if (attempt === 1) {
        const retry = await screen.findByRole("button", { name: "Retry configuration" });
        expect(screen.getByText("No relay acknowledged the encrypted round configuration.")).toBeTruthy();
        expect(publishWorkerDelegationCertificate).not.toHaveBeenCalled();
        expect(loadStoredWorkerDelegation(questionnaireId)?.publicationPending).toBe(true);
        fireEvent.click(retry);
        await waitFor(() => expect(publishWorkerDelegationCertificate).toHaveBeenCalledTimes(1));
        expect(publishOptionAWorkerDelegationDm).toHaveBeenCalledTimes(1);
        const calls = vi.mocked(publishOptionAWorkerElectionConfigDm).mock.calls;
        expect(calls[1][0].snapshot.delegationId).toBe(calls[0][0].snapshot.delegationId);
        expect(calls[1][0].snapshot.configVersion).toBeGreaterThan(calls[0][0].snapshot.configVersion);
      }
      await waitFor(() => expect(connection.textContent).toBe(attempt === 1 ? "Setup failed" : "Configuration sent"));
      expect(connection.closest("[data-tone]")?.getAttribute("data-tone")).toBe(attempt === 1 ? "error" : "sent");
      expect(publishOptionAWorkerElectionConfigDm).toHaveBeenCalledTimes(attempt + 1);
      expect(publishWorkerDelegationCertificate).toHaveBeenCalledTimes(attempt);
      expect(loadStoredWorkerDelegation(questionnaireId)?.publicationPending).toBe(attempt === 1);
      if (attempt === 2) expect(screen.queryByText("Confirm configuration")).toBeNull();
    }
    cleanup();
    expect(close).toHaveBeenCalled();
  });

  it("synchronises a complete config when the selected active proxy appears without republishing its delegation", async () => {
    const coordinatorSecret = generateSecretKey();
    const coordinatorNpub = nip19.npubEncode(getPublicKey(coordinatorSecret));
    const coordinatorNsec = nip19.nsecEncode(coordinatorSecret);
    const workerSecret = generateSecretKey();
    const workerNpub = nip19.npubEncode(getPublicKey(workerSecret));
    const workerNsec = nip19.nsecEncode(workerSecret);
    const questionnaireId = "q_auto_proxy_config";
    const blindKey = await generateQuestionnaireBlindKeyPair();
    const definition = {
      ...makeDefinition({ questionnaireId, title: "Automatic proxy config", coordinatorNpub }),
      blindSigningPublicKey: toQuestionnaireBlindPublicKey(blindKey),
    };
    // The worker must receive the published definition without text rewriting.
    const election = {
      electionId: questionnaireId,
      title: definition.title,
      description: "",
      state: "open" as const,
      openedAt: "2026-07-21T12:00:00.000Z",
      closedAt: null,
      coordinatorNpub,
      blindSigningPublicKey: definition.blindSigningPublicKey,
    };
    storeCachedQuestionnaireDefinition(definition);
    upsertElectionSummary(election);
    saveCoordinatorState({
      coordinatorNpub,
      state: {
        election,
        whitelist: {
          [workerNpub]: {
            electionId: questionnaireId,
            invitedNpub: workerNpub,
            addedAt: "2026-07-21T12:00:00.000Z",
            credentialsPerVoter: 2,
            ballotGroup: "north",
            claimState: "claimed",
          },
        },
        bearerInviteCodes: {},
        pendingBlindRequests: {},
        issuedBlindResponses: {},
        receivedSubmissions: {},
        acceptedNullifiers: {},
        acceptanceResults: {},
        blindSigningPrivateKey: blindKey,
        lastUpdatedAt: "2026-07-21T12:00:00.000Z",
      },
    });
    const activeDelegation = createWorkerDelegationCertificate({
      electionId: questionnaireId,
      coordinatorNpub,
      workerNpub,
      capabilities: ["issue_blind_tokens"],
      controlRelays: ["wss://relay.nostr.net"],
      expiresAt: "2099-01-01T00:00:00.000Z",
    });
    upsertStoredWorkerDelegation({
      electionId: questionnaireId,
      mode: "delegated_worker",
      activeDelegation,
      lastRevocation: null,
      lastUpdatedAt: "2026-07-21T12:00:00.000Z",
    });
    window.localStorage.setItem(
      buildSimpleNamespacedLocalStorageKey("coordinator.questionnaire-draft-data.v1"),
      JSON.stringify({
        questionnaireId,
        title: definition.title,
        questions: definition.questions,
        delegationMode: "delegated_worker",
        delegatedWorkerNpub: workerNpub,
        delegatedWorkerCapabilities: ["issue_blind_tokens"],
        delegatedWorkerControlRelays: "wss://relay.nostr.net",
      }),
    );
    window.localStorage.setItem(
      buildSimpleNamespacedLocalStorageKey("coordinator.worker-credentials.v1"),
      JSON.stringify({ [coordinatorNpub]: { nsec: workerNsec, npub: workerNpub } }),
    );
    const heartbeat = {
      type: "worker_status",
      schemaVersion: 1,
      workerNpub,
      coordinatorNpub,
      state: "active",
      heartbeatAt: new Date().toISOString(),
      delegationId: activeDelegation.delegationId,
      delegationState: "active",
      activeElectionId: questionnaireId,
    } as const;
    vi.mocked(fetchOptionAWorkerStatusDmsWithNsec).mockResolvedValue([heartbeat]).mockResolvedValueOnce([]);

    render(<QuestionnaireCoordinatorPanel view='build' buildPage='proxy' coordinatorNpub={coordinatorNpub} coordinatorNsec={coordinatorNsec} />);

    await waitFor(() => expect(subscribeOptionAWorkerStatusDms).toHaveBeenCalled());
    const receive = vi.mocked(subscribeOptionAWorkerStatusDms).mock.calls.at(-1)![0].onSnapshot;
    act(() => receive({ ...heartbeat, activeElectionId: "another-round", heartbeatAt: new Date(Date.now() - 5000).toISOString() }));
    await waitFor(() => {
      expect(publishOptionAWorkerElectionConfigDm).toHaveBeenCalledTimes(1);
    });
    const connection = screen.getByRole("status", { name: "Guardian connection" });
    await waitFor(() => expect(connection.textContent).toContain("Waiting for round confirmation"));
    act(() => receive(heartbeat));
    await waitFor(() => expect(connection.textContent).toBe("Active"));
    expect(connection.closest("[data-tone]")?.getAttribute("data-tone")).toBe("active");
    expect(screen.queryByText("Confirm configuration")).toBeNull();
    act(() => receive({ ...heartbeat, state: "online", heartbeatAt: new Date(Date.now() - 3000).toISOString() }));
    expect(connection.textContent).toBe("Active");
    expect(publishWorkerDelegationCertificate).not.toHaveBeenCalled();
    expect(publishOptionAWorkerDelegationDm).not.toHaveBeenCalled();
    expect(vi.mocked(publishOptionAWorkerElectionConfigDm).mock.calls[0]?.[0]?.snapshot).toMatchObject({
      delegationId: activeDelegation.delegationId,
      blindSigningPrivateKey: { keyId: blindKey.keyId },
      definition,
      whitelistNpubs: [workerNpub],
      proxyVoterNpubs: [workerNpub],
      ballotGroupsByNpub: { [workerNpub]: "north" },
    });
    expect(loadElectionSummary(questionnaireId)?.issueBlindTokensWorker).toMatchObject({
      delegationId: activeDelegation.delegationId,
      workerNpub,
    });

    cleanup();
    render(<QuestionnaireCoordinatorPanel view='build' buildPage='proxy' coordinatorNpub={coordinatorNpub} coordinatorNsec={coordinatorNsec} />);
    await waitFor(() => {
      expect(fetchOptionAWorkerStatusDmsWithNsec).toHaveBeenCalledTimes(2);
    });
    expect(publishOptionAWorkerElectionConfigDm).toHaveBeenCalledTimes(1);
    expect(publishWorkerDelegationCertificate).not.toHaveBeenCalled();
    expect(publishOptionAWorkerDelegationDm).not.toHaveBeenCalled();
    expect(screen.queryByText(/config unchanged|relay successes|Sending configuration/i)).toBeNull();

    const changedState = loadCoordinatorState({ coordinatorNpub, electionId: questionnaireId });
    expect(changedState).not.toBeNull();
    saveCoordinatorState({
      coordinatorNpub,
      state: {
        ...changedState!,
        whitelist: {
          ...changedState!.whitelist,
          npub1newvoter: {
            electionId: questionnaireId,
            invitedNpub: "npub1newvoter",
            addedAt: "2026-07-21T12:01:00.000Z",
            credentialsPerVoter: 1,
            claimState: "claimed",
          },
        },
      },
    });
    vi.mocked(nextWorkerElectionConfigVersion).mockReturnValueOnce(null);
    cleanup();
    render(<QuestionnaireCoordinatorPanel view='build' buildPage='proxy' coordinatorNpub={coordinatorNpub} coordinatorNsec={coordinatorNsec} />);

    expect(await screen.findByText(/configuration was not sent because its version could not be reserved/i)).toBeTruthy();
    expect(publishOptionAWorkerElectionConfigDm).toHaveBeenCalledTimes(1);
  });

  it("retains the active proxy across a Participants remount and builds config from the latest persisted whitelist", async () => {
    const coordinatorSecret = generateSecretKey();
    const coordinatorNpub = nip19.npubEncode(getPublicKey(coordinatorSecret));
    const coordinatorNsec = nip19.nsecEncode(coordinatorSecret);
    const workerNpub = nip19.npubEncode("4".repeat(64));
    const approvedVoterNpub = nip19.npubEncode("6".repeat(64));
    const blindKey = await generateQuestionnaireBlindKeyPair();
    const questionnaireId = "q_proxy_config_resend";
    const definition = {
      ...makeDefinition({
        questionnaireId,
        title: "Proxy config resend",
        coordinatorNpub,
      }),
      blindSigningPublicKey: toQuestionnaireBlindPublicKey(blindKey),
    };
    const staleCachedDefinition = {
      ...definition,
      title: "Stale local proxy config",
      createdAt: definition.createdAt + 1000,
    };
    const publishedDefinitionEvent = {
      id: "published-proxy-config-event",
      pubkey: getPublicKey(coordinatorSecret),
      created_at: definition.createdAt,
      kind: QUESTIONNAIRE_DEFINITION_KIND,
      tags: [["q", questionnaireId], ["questionnaire-id", questionnaireId]],
      content: JSON.stringify(definition),
      sig: "0".repeat(128),
    };
    const capabilities: WorkerCapability[] = [
      "issue_blind_tokens",
      "verify_public_submissions",
      "publish_submission_decisions",
      "close_questionnaire",
      "publish_result_summary",
    ];
    const controlRelays = [
      "wss://vm-1734.lnvps.cloud/",
      "wss://relay.nostr.net",
      "wss://relay.nostr.info",
      "wss://relay.damus.io",
      "wss://relay.primal.net",
    ];
    const activeDelegation = createWorkerDelegationCertificate({
      electionId: questionnaireId,
      coordinatorNpub,
      workerNpub,
      capabilities,
      controlRelays,
      expiresAt: "2099-01-01T00:00:00.000Z",
    });
    storeCachedQuestionnaireDefinition(staleCachedDefinition);
    sharedNostrPoolMocks.querySync.mockResolvedValue([publishedDefinitionEvent]);
    const election = {
      electionId: questionnaireId,
      title: "Proxy config resend",
      description: "",
      state: "draft" as const,
      openedAt: null,
      closedAt: null,
      coordinatorNpub,
      blindSigningPublicKey: definition.blindSigningPublicKey,
    };
    upsertElectionSummary(election);
    saveCoordinatorState({
      coordinatorNpub,
      state: {
        election,
        whitelist: {
          [workerNpub]: {
            electionId: questionnaireId,
            invitedNpub: workerNpub,
            addedAt: "2026-07-11T14:49:00.000Z",
            credentialsPerVoter: 2,
            ballotGroup: "north",
            claimState: "whitelisted",
          },
        },
        bearerInviteCodes: {},
        pendingBlindRequests: {},
        issuedBlindResponses: {},
        receivedSubmissions: {},
        acceptedNullifiers: {},
        acceptanceResults: {},
        blindSigningPrivateKey: blindKey,
        lastUpdatedAt: "2026-07-11T14:50:00.000Z",
      },
    });
    upsertStoredWorkerDelegation({
      electionId: questionnaireId,
      mode: "delegated_worker",
      activeDelegation,
      lastRevocation: null,
      lastUpdatedAt: "2026-07-11T14:50:00.000Z",
    });
    window.localStorage.setItem(
      buildSimpleNamespacedLocalStorageKey("coordinator.questionnaire-draft-data.v1"),
      JSON.stringify({
        questionnaireId,
        title: "Proxy config resend",
        description: "",
        closeTimerEnabled: false,
        closeAfterMinutes: "60",
        delegationMode: "browser_only",
        delegatedWorkerNpub: workerNpub,
        questions: [{
          questionId: "q1",
          prompt: "Proceed?",
          required: true,
          type: "yes_no",
        }],
      }),
    );

    const onWorkerDelegationChange = vi.fn();
    const participantsPanel = render(
      <QuestionnaireCoordinatorPanel
        view='responses'
        coordinatorNpub={coordinatorNpub}
        coordinatorNsec={coordinatorNsec}
        initialQuestionnaireId={questionnaireId}
        onWorkerDelegationChange={onWorkerDelegationChange}
      />,
    );
    await waitFor(() => expect(onWorkerDelegationChange).toHaveBeenCalledWith(activeDelegation));
    expect(loadStoredWorkerDelegation(questionnaireId)?.activeDelegation?.delegationId).toBe(activeDelegation.delegationId);
    participantsPanel.unmount();

    render(
      <QuestionnaireCoordinatorPanel
        view='build'
        coordinatorNpub={coordinatorNpub}
        coordinatorNsec={coordinatorNsec}
        draftQuestionnaireId={questionnaireId}
        knownVoterCount={0}
        onWorkerDelegationChange={onWorkerDelegationChange}
      />,
    );

    fireEvent.change(await screen.findByLabelText("Mode"), { target: { value: "delegated_worker" } });
    fireEvent.click(screen.getByText("Connection details"));
    const confirmButton = await screen.findByRole("button", { name: "Confirm configuration" });
    await waitFor(() => {
      expect(sharedNostrPoolMocks.querySync).toHaveBeenCalled();
      expect(screen.getByRole("option", { name: / \[Ended\]$/ })).toBeTruthy();
    });
    sharedNostrPoolMocks.querySync.mockClear();
    sharedNostrPoolMocks.querySync.mockImplementation(() => new Promise(() => undefined));
    const stateBeforeApproval = loadCoordinatorState({ coordinatorNpub, electionId: questionnaireId });
    expect(stateBeforeApproval).not.toBeNull();
    saveCoordinatorState({
      coordinatorNpub,
      state: {
        ...stateBeforeApproval!,
        whitelist: {
          ...stateBeforeApproval!.whitelist,
          [approvedVoterNpub]: {
            electionId: questionnaireId,
            invitedNpub: approvedVoterNpub,
            addedAt: "2026-07-11T14:51:00.000Z",
            credentialsPerVoter: 1,
            ballotGroup: null,
            claimState: "whitelisted",
          },
        },
        lastUpdatedAt: "2026-07-11T14:51:00.000Z",
      },
    });
    fireEvent.click(confirmButton);

    await waitFor(() => {
      expect(publishOptionAWorkerElectionConfigDm).toHaveBeenCalledWith(expect.objectContaining({
        snapshot: expect.objectContaining({
          delegationId: activeDelegation.delegationId,
          blindSigningPrivateKey: expect.objectContaining({
            keyId: blindKey.keyId,
          }),
        }),
      }));
    });
    const configInput = vi.mocked(publishOptionAWorkerElectionConfigDm).mock.calls[0]?.[0];
    expect(sharedNostrPoolMocks.querySync).not.toHaveBeenCalled();
    expect(loadStoredWorkerDelegation(questionnaireId)?.activeDelegation?.delegationId).toBe(activeDelegation.delegationId);
    expect(configInput?.snapshot.expectedInviteeCount).toBe(2);
    expect(configInput?.snapshot).toMatchObject({
      whitelistNpubs: [workerNpub, approvedVoterNpub],
      proxyVoterNpubs: [workerNpub],
      ballotGroupsByNpub: { [workerNpub]: "north" },
    });
    expect(configInput?.snapshot.definitionReference?.definitionEventId).toBe(publishedDefinitionEvent.id);
    expect(configInput?.snapshot.definitionReference?.definitionHash).toBe(questionnaireDefinitionEventHash(publishedDefinitionEvent.content));
    expect(configInput?.snapshot.definitionReference?.definitionHash).not.toBe(questionnaireDefinitionHash(staleCachedDefinition));
    // Background sync must see the same published timestamps, not a newer draft.
    expect(readCachedQuestionnaireDefinition(questionnaireId)).toEqual(configInput?.snapshot.definition);
    expect(readCachedQuestionnaireDefinitionReference(questionnaireId)).toMatchObject({
      definitionEventId: publishedDefinitionEvent.id,
      definitionHash: questionnaireDefinitionEventHash(publishedDefinitionEvent.content),
    });

    vi.mocked(publishOptionAWorkerElectionConfigDm).mockResolvedValueOnce({
      eventId: "failed-worker-config-dm",
      successes: 0,
      failures: 1,
      relayResults: [],
    });
    // The first button unmounts while sending. Retry through the current control.
    fireEvent.click(await screen.findByRole("button", { name: "Confirm configuration" }));
    expect(await screen.findByText("No relay acknowledged the encrypted round configuration.")).toBeTruthy();
  });
});
