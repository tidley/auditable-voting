import { nip19, verifyEvent, type Filter, type NostrEvent } from "nostr-tools";
import { recordRelayCloseReasons, selectRelaysWithBackoff, rankRelaysByBackoff } from "./relayBackoff";
import {
  fetchQuestionnaireEventsWithFallback,
  getQuestionnaireReadRelays,
  parseQuestionnaireDefinitionEvent,
  parseQuestionnaireParticipantCountEvent,
  parseQuestionnairePrivateInviteStatusEvent,
  parseQuestionnaireStateEvent,
  QUESTIONNAIRE_DEFINITION_KIND,
  QUESTIONNAIRE_PARTICIPANT_COUNT_KIND,
  QUESTIONNAIRE_PRIVATE_INVITE_STATUS_KIND,
  QUESTIONNAIRE_RESULT_SUMMARY_KIND,
  QUESTIONNAIRE_STATE_KIND,
  queryQuestionnaireEvents,
} from "./questionnaireNostr";
import { getSharedNostrPool } from "./sharedNostrPool";
import { DEFAULT_NOSTR_PUBLIC_RELAYS as SIMPLE_PUBLIC_RELAYS } from "./nostrRelayConfig";
import { normalizeRelaysRust } from "./wasm/auditableVotingCore";
import type {
  QuestionnaireDefinition,
  QuestionnaireParticipantCountEvent,
  QuestionnairePrivateInviteStatusEvent,
  QuestionnaireResultSummary,
  QuestionnaireStateEvent,
} from "./questionnaireProtocol";
import type { QuestionnaireBlindPublicKey } from "./questionnaireBlindSignature";
import { buildQuestionnaireDefinitionReference, questionnaireDefinitionEventHash } from "./questionnaireDefinitionReference";
import { storeCachedQuestionnaireDefinitionReference } from "./questionnaireDefinitionCache";
import { verifyQuestionnaireBlindSignature } from "./questionnaireBlindSignature";
import { buildQuestionnaireBlindTokenSignedMessage } from "./questionnaireBlindToken";
import {
  parseQuestionnaireSubmissionDecisionEvent,
  parseQuestionnaireBlindResponseEvent,
  parseQuestionnaireProvisionalResponseEvent,
  QUESTIONNAIRE_RESPONSE_BLIND_KIND,
  QUESTIONNAIRE_RESPONSE_PROVISIONAL_KIND,
  QUESTIONNAIRE_SUBMISSION_DECISION_KIND,
  type QuestionnaireBlindResponseEvent,
  type QuestionnaireProvisionalResponseEvent,
  type QuestionnaireSubmissionDecisionEvent,
} from "./questionnaireResponsePublish";
import { parseQuestionnaireResultSummaryEvent } from "./questionnaireRuntime";
import {
  OPTIONA_WORKER_DELEGATION_KIND,
  OPTIONA_WORKER_DELEGATION_REVOCATION_KIND,
  parseWorkerDelegationEvent,
  parseWorkerDelegationRevocationEvent,
  type WorkerCapability,
  type WorkerDelegationCertificate,
  type WorkerDelegationRevocation,
} from "./questionnaireWorkerDelegation";

const QUESTIONNAIRE_PUBLIC_READ_RELAYS_MAX = 3;

type QuestionnaireBlindResponseEntry = {
  event: NostrEvent;
  response: QuestionnaireBlindResponseEvent;
};

export type QuestionnaireProvisionalResponseEntry = {
  event: NostrEvent;
  response: QuestionnaireProvisionalResponseEvent;
};

export type QuestionnaireBlindAdmissionDecision = {
  event: NostrEvent;
  response: QuestionnaireBlindResponseEvent;
  accepted: boolean;
  rejectionReason: "duplicate_nullifier" | "duplicate_response" | "invalid_token_proof" | "invalid_payload_shape" | "questionnaire_closed" | "unknown_token_proof" | null;
  decidedAt?: number | null;
  decisionEventId?: string | null;
};

export type QuestionnaireBlindProofVerdict = {
  verdict: "valid" | "invalid" | "unknown";
  reason: string | null;
  component: "questionnaire_blind_token_proof";
};

type QuestionnaireSubmissionDecisionEntry = {
  event: NostrEvent;
  decision: QuestionnaireSubmissionDecisionEvent;
};

export type QuestionnaireWorkerDelegationStatus = {
  state: "active" | "revoked" | "expired" | "none";
  delegationId: string | null;
  workerNpub: string | null;
  expiresAt: string | null;
  updatedAt: number | null;
};

function buildPublicRelays(relays?: string[]) {
  return rankRelaysByBackoff(normalizeRelaysRust([...(relays ?? []), ...SIMPLE_PUBLIC_RELAYS]));
}

function selectPublicReadRelays(relays: string[]) {
  return selectRelaysWithBackoff(relays, QUESTIONNAIRE_PUBLIC_READ_RELAYS_MAX);
}

function toHexPubkey(value?: string | null) {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) {
    return "";
  }
  if (trimmed.startsWith("npub1")) {
    try {
      const decoded = nip19.decode(trimmed);
      return decoded.type === "npub" ? decoded.data as string : "";
    } catch {
      return "";
    }
  }
  return /^[0-9a-f]{64}$/i.test(trimmed) ? trimmed.toLowerCase() : "";
}

export function isAuthenticBlindResponseEvent(event: NostrEvent, response: QuestionnaireBlindResponseEvent) {
  return verifyEvent(event) && event.pubkey.toLowerCase() === toHexPubkey(response.authorPubkey);
}

async function fetchWorkerControlEventsByCoordinator(input: {
  questionnaireId: string;
  kind: number;
  relays?: string[];
  readRelayLimit?: number;
  coordinatorNpub?: string | null;
}) {
  const coordinatorHex = toHexPubkey(input.coordinatorNpub);
  if (!coordinatorHex) {
    return [] as NostrEvent[];
  }
  const relays = getQuestionnaireReadRelays(input.relays, input.readRelayLimit);
  const filter: Filter = {
    kinds: [input.kind],
    authors: [coordinatorHex],
    limit: 200,
  };
  return queryQuestionnaireEvents(relays, filter)
    .then((events) => events.filter((event) => {
      if (input.kind !== event.kind) {
        return false;
      }
      if (input.kind === OPTIONA_WORKER_DELEGATION_KIND) {
        return parseWorkerDelegationEvent(event)?.electionId === input.questionnaireId;
      }
      return parseWorkerDelegationRevocationEvent(event)?.electionId === input.questionnaireId;
    }))
    .catch(() => [] as NostrEvent[]);
}

function mergeEventsById(...groups: NostrEvent[][]) {
  const byId = new Map<string, NostrEvent>();
  for (const event of groups.flat()) {
    byId.set(event.id, event);
  }
  return [...byId.values()];
}

export async function fetchQuestionnaireDefinitions(input: {
  questionnaireId?: string;
  relays?: string[];
  limit?: number;
  readRelayLimit?: number;
  preferKindOnly?: boolean;
}) {
  const events = (await fetchQuestionnaireEventsWithFallback({
    questionnaireId: input.questionnaireId,
    kind: QUESTIONNAIRE_DEFINITION_KIND,
    relays: input.relays,
    limit: input.limit,
    readRelayLimit: input.readRelayLimit,
    preferKindOnly: input.preferKindOnly,
    parseQuestionnaireIdFromEvent: (event) => parseQuestionnaireDefinitionEvent(event)?.questionnaireId ?? null,
  })).events;

  const definitions: Array<{ event: NostrEvent; definition: QuestionnaireDefinition }> = [];
  for (const event of events) {
    if (!verifyEvent(event)) {
      continue;
    }
    const definition = parseQuestionnaireDefinitionEvent(event);
    if (definition) {
      definitions.push({ event, definition });
    }
  }
  return definitions;
}

export async function fetchLatestQuestionnaireDefinitionByCoordinator(input: {
  questionnaireId: string;
  coordinatorNpub: string;
  relays?: string[];
}) {
  const coordinatorHex = toHexPubkey(input.coordinatorNpub);
  if (!coordinatorHex) {
    return null;
  }
  const entries = await fetchQuestionnaireDefinitions({
    questionnaireId: input.questionnaireId,
    relays: input.relays,
    limit: 100,
    preferKindOnly: true,
  });
  const latest = entries
    .filter((entry) => entry.event.pubkey === coordinatorHex)
    .filter((entry) => toHexPubkey(entry.definition.coordinatorPubkey) === coordinatorHex)
    .filter((entry) => entry.definition.questionnaireId === input.questionnaireId)
    .sort((left, right) => (
      Number(right.event.created_at ?? right.definition.createdAt ?? 0)
      - Number(left.event.created_at ?? left.definition.createdAt ?? 0)
    ))[0] ?? null;
  if (!latest) {
    return null;
  }
  const definitionHash = questionnaireDefinitionEventHash(latest.event.content);
  storeCachedQuestionnaireDefinitionReference(buildQuestionnaireDefinitionReference({
    definition: latest.definition,
    definitionEventId: latest.event.id,
    definitionHash,
    relays: latest.definition.questionnaireRelays ?? input.relays,
  }));
  return { ...latest, definitionHash };
}

export async function fetchQuestionnaireParticipantCount(input: {
  questionnaireId: string;
  relays?: string[];
  limit?: number;
  readRelayLimit?: number;
  preferKindOnly?: boolean;
}) {
  const events = (await fetchQuestionnaireEventsWithFallback({
    questionnaireId: input.questionnaireId,
    kind: QUESTIONNAIRE_PARTICIPANT_COUNT_KIND,
    relays: input.relays,
    limit: input.limit,
    readRelayLimit: input.readRelayLimit,
    preferKindOnly: input.preferKindOnly,
    parseQuestionnaireIdFromEvent: (event) => parseQuestionnaireParticipantCountEvent(event)?.questionnaireId ?? null,
  })).events;

  return events
    .map((event) => ({ event, participantCount: parseQuestionnaireParticipantCountEvent(event) }))
    .filter((entry): entry is { event: NostrEvent; participantCount: QuestionnaireParticipantCountEvent } => Boolean(entry.participantCount));
}

export async function fetchQuestionnairePrivateInviteStatus(input: {
  questionnaireId: string;
  codeHash: string;
  relays?: string[];
  limit?: number;
  readRelayLimit?: number;
  preferKindOnly?: boolean;
  maxPages?: number;
  timeBudgetMs?: number;
}) {
  const normalizedCodeHash = input.codeHash.trim().toLowerCase();
  if (!normalizedCodeHash) {
    return null;
  }
  const events = (await fetchQuestionnaireEventsWithFallback({
    questionnaireId: input.questionnaireId,
    kind: QUESTIONNAIRE_PRIVATE_INVITE_STATUS_KIND,
    relays: input.relays,
    limit: input.limit ?? 40,
    readRelayLimit: input.readRelayLimit,
    preferKindOnly: input.preferKindOnly,
    maxPages: input.maxPages,
    timeBudgetMs: input.timeBudgetMs,
    parseQuestionnaireIdFromEvent: (event) => parseQuestionnairePrivateInviteStatusEvent(event)?.questionnaireId ?? null,
  })).events;

  const statuses = events
    .map((event) => ({ event, status: parseQuestionnairePrivateInviteStatusEvent(event) }))
    .filter((entry): entry is { event: NostrEvent; status: QuestionnairePrivateInviteStatusEvent } => (
      entry.status !== null && entry.status.codeHash === normalizedCodeHash
    ))
    .sort((left, right) => {
      const createdDelta = Number(right.status.createdAt ?? 0) - Number(left.status.createdAt ?? 0);
      if (createdDelta !== 0) {
        return createdDelta;
      }
      return String(right.event.id ?? "").localeCompare(String(left.event.id ?? ""));
    });

  return statuses[0] ?? null;
}

export function subscribeQuestionnaireDefinitions(input: {
  questionnaireId?: string;
  relays?: string[];
  onDefinitions: (entries: Array<{ event: NostrEvent; definition: QuestionnaireDefinition }>) => void;
}) {
  const relays = selectPublicReadRelays(buildPublicRelays(input.relays));
  const pool = getSharedNostrPool();
  const eventsById = new Map<string, { event: NostrEvent; definition: QuestionnaireDefinition }>();

  const subscription = pool.subscribeMany(relays, {
    kinds: [QUESTIONNAIRE_DEFINITION_KIND],
  }, {
    onevent(event) {
      const definition = parseQuestionnaireDefinitionEvent(event);
      if (!definition) {
        return;
      }
      if (input.questionnaireId && definition.questionnaireId !== input.questionnaireId) {
        return;
      }
      eventsById.set(event.id, { event, definition });
      input.onDefinitions([...eventsById.values()]);
    },
    onclose: (reasons) => {
      recordRelayCloseReasons(reasons);
    },
  });

  return () => {
    subscription.close();
  };
}

export async function fetchQuestionnaireBlindResponses(input: {
  questionnaireId: string;
  relays?: string[];
  limit?: number;
  readRelayLimit?: number;
  preferKindOnly?: boolean;
  maxPages?: number;
  timeBudgetMs?: number;
}) {
  const events = (await fetchQuestionnaireEventsWithFallback({
    questionnaireId: input.questionnaireId,
    kind: QUESTIONNAIRE_RESPONSE_BLIND_KIND,
    relays: input.relays,
    readRelayLimit: input.readRelayLimit ?? 8,
    preferKindOnly: input.preferKindOnly,
    limit: input.limit ?? 200,
    maxPages: input.maxPages,
    timeBudgetMs: input.timeBudgetMs,
    parseQuestionnaireIdFromEvent: (event) => {
      const parsed = parseQuestionnaireBlindResponseEvent(event.content);
      return parsed?.questionnaireId ?? null;
    },
  })).events;

  const responses: QuestionnaireBlindResponseEntry[] = [];
  for (const event of events) {
    const response = parseQuestionnaireBlindResponseEvent(event.content);
    if (response?.questionnaireId === input.questionnaireId && isAuthenticBlindResponseEvent(event, response)) {
      responses.push({ event, response });
    }
  }
  return responses;
}

export async function fetchQuestionnaireProvisionalResponses(input: {
  questionnaireId: string;
  relays?: string[];
  limit?: number;
  readRelayLimit?: number;
  preferKindOnly?: boolean;
  maxPages?: number;
  timeBudgetMs?: number;
}) {
  const events = (await fetchQuestionnaireEventsWithFallback({
    questionnaireId: input.questionnaireId,
    kind: QUESTIONNAIRE_RESPONSE_PROVISIONAL_KIND,
    relays: input.relays,
    readRelayLimit: input.readRelayLimit ?? 8,
    preferKindOnly: input.preferKindOnly,
    limit: input.limit ?? 200,
    maxPages: input.maxPages,
    timeBudgetMs: input.timeBudgetMs,
    parseQuestionnaireIdFromEvent: (event) => {
      const parsed = parseQuestionnaireProvisionalResponseEvent(event.content);
      return parsed?.questionnaireId ?? null;
    },
  })).events;

  return events
    .map((event) => ({ event, response: parseQuestionnaireProvisionalResponseEvent(event.content) }))
    .filter((entry) => entry.response?.questionnaireId === input.questionnaireId)
    .filter((entry): entry is QuestionnaireProvisionalResponseEntry => Boolean(entry.response));
}

export function subscribeQuestionnaireBlindResponses(input: {
  questionnaireId: string;
  relays?: string[];
  onResponses: (entries: Array<{ event: NostrEvent; response: QuestionnaireBlindResponseEvent }>) => void;
}) {
  const relays = selectPublicReadRelays(buildPublicRelays(input.relays));
  const pool = getSharedNostrPool();
  const eventsById = new Map<string, { event: NostrEvent; response: QuestionnaireBlindResponseEvent }>();

  const subscription = pool.subscribeMany(relays, {
    kinds: [QUESTIONNAIRE_RESPONSE_BLIND_KIND],
  }, {
    onevent(event) {
      const response = parseQuestionnaireBlindResponseEvent(event.content);
      if (!response || !isAuthenticBlindResponseEvent(event, response)) {
        return;
      }
      if (response.questionnaireId !== input.questionnaireId) {
        return;
      }
      eventsById.set(event.id, { event, response });
      input.onResponses([...eventsById.values()]);
    },
    onclose: (reasons) => {
      recordRelayCloseReasons(reasons);
    },
  });

  return () => {
    subscription.close();
  };
}

function canonicalBlindResponseOrder(
  left: QuestionnaireBlindResponseEntry,
  right: QuestionnaireBlindResponseEntry,
) {
  const createdAtDelta = Number(left.event.created_at ?? 0) - Number(right.event.created_at ?? 0);
  if (createdAtDelta !== 0) {
    return createdAtDelta;
  }
  return String(left.event.id ?? "").localeCompare(String(right.event.id ?? ""));
}

function dedupeBlindResponseEntries(entries: QuestionnaireBlindResponseEntry[]) {
  const seenEventIds = new Set<string>();
  const seenLogicalPayloads = new Set<string>();
  const deduped: QuestionnaireBlindResponseEntry[] = [];
  for (const entry of [...entries].sort(canonicalBlindResponseOrder)) {
    const responseId = entry.response.responseId.trim();
    const eventId = String(entry.event.id ?? "").trim();
    if (eventId && seenEventIds.has(eventId)) {
      continue;
    }
    if (eventId) {
      seenEventIds.add(eventId);
    }
    const logicalPayloadKey = responseId
      ? `${responseId}:${fingerprintBlindResponsePayload(entry.response)}`
      : "";
    if (logicalPayloadKey && seenLogicalPayloads.has(logicalPayloadKey)) {
      continue;
    }
    if (logicalPayloadKey) {
      seenLogicalPayloads.add(logicalPayloadKey);
    }
    deduped.push(entry);
  }
  return deduped;
}

function fingerprintBlindResponsePayload(response: QuestionnaireBlindResponseEvent) {
  return JSON.stringify({
    schemaVersion: response.schemaVersion,
    eventType: response.eventType,
    questionnaireId: response.questionnaireId.trim(),
    responseId: response.responseId.trim(),
    submittedAt: response.submittedAt,
    authorPubkey: response.authorPubkey.trim(),
    tokenNullifier: response.tokenNullifier.trim(),
    tokenNullifiers: response.tokenNullifiers ?? [],
    tokenProof: response.tokenProof,
    tokenProofs: response.tokenProofs ?? [],
    answers: response.answers ?? [],
  });
}

function responseNullifiers(response: QuestionnaireBlindResponseEvent) {
  const values = (response.tokenNullifiers ?? [])
    .map((entry) => entry.tokenNullifier.trim())
    .filter(Boolean);
  const legacy = response.tokenNullifier.trim();
  return [...new Set(values.length > 0 ? values : [legacy].filter(Boolean))];
}

function responseTokenProofs(response: QuestionnaireBlindResponseEvent) {
  return response.tokenProofs?.length ? response.tokenProofs : [response.tokenProof];
}

function responseTokenCommitments(response: QuestionnaireBlindResponseEvent) {
  return responseTokenProofs(response)
    .map((proof) => proof.tokenCommitment.trim())
    .filter(Boolean);
}

function choosePreferredSubmissionDecision(
  existing: QuestionnaireSubmissionDecisionEntry | undefined,
  next: QuestionnaireSubmissionDecisionEntry,
) {
  if (!existing) {
    return next;
  }
  if (existing.decision.accepted !== next.decision.accepted) {
    return existing.decision.accepted ? existing : next;
  }
  const existingCreatedAt = Number(existing.event.created_at ?? existing.decision.decidedAt ?? 0);
  const nextCreatedAt = Number(next.event.created_at ?? next.decision.decidedAt ?? 0);
  return nextCreatedAt >= existingCreatedAt ? next : existing;
}

// One resolver per round. Never treat a decision's claimed coordinator as its signer.
// Only look up a delegation if another key actually published a decision.
export function decisionFilter() {
  type Grant = { signer: string; start: number; end: number };
  let cached: { round: string; coordinator: string; grants: Grant[]; checkedAt: number } | undefined;
  return async (entries: QuestionnaireSubmissionDecisionEntry[], round: string, coordinatorNpub?: string, relays?: string[]) => {
    const coordinator = toHexPubkey(coordinatorNpub);
    if (!coordinator || !entries.length) return [];
    const matching = entries.filter(({ event, decision }) => decision.questionnaireId === round
      && toHexPubkey(decision.coordinatorPubkey) === coordinator && verifyEvent(event));
    if (!matching.some(({ event }) => event.pubkey !== coordinator)) return matching;
    if (cached?.round !== round || cached.coordinator !== coordinator || Date.now() - cached.checkedAt >= 60_000) {
      // Fetch both control kinds in one round-scoped request. Do not turn a
      // failed revocation read into permission, or cache an incomplete page.
      const limit = 2_000;
      const events = await queryQuestionnaireEvents(getQuestionnaireReadRelays(relays), {
        authors: [coordinator], "#q": [round], limit,
        kinds: [OPTIONA_WORKER_DELEGATION_KIND, OPTIONA_WORKER_DELEGATION_REVOCATION_KIND],
      }).catch(() => null);
      if (!events || events.length >= limit) return matching.filter(({ event }) => event.pubkey === coordinator);
      const signed = events.filter((event) => event.pubkey === coordinator && verifyEvent(event));
      // A revoked signer can backdate a new event. Its timestamp alone cannot
      // establish that it signed before revocation; require the organiser instead.
      const revoked = new Set<string>();
      for (const event of signed) {
        const revocation = parseWorkerDelegationRevocationEvent(event);
        if (revocation?.electionId === round && toHexPubkey(revocation.coordinatorNpub) === coordinator) {
          revoked.add(revocation.delegationId);
        }
      }
      const grants: Grant[] = [];
      for (const event of signed) {
        const grant = parseWorkerDelegationEvent(event);
        if (!grant || grant.electionId !== round || revoked.has(grant.delegationId)
          || toHexPubkey(grant.coordinatorNpub) !== coordinator
          || !grant.capabilities.includes("publish_submission_decisions")) continue;
        const signer = toHexPubkey(grant.workerNpub);
        if (!signer) continue;
        grants.push({ signer, start: Math.floor(Date.parse(grant.issuedAt) / 1000), end: Date.parse(grant.expiresAt) / 1000 });
      }
      cached = { round, coordinator, grants, checkedAt: Date.now() };
    }
    const { grants } = cached;
    return matching.filter(({ event }) => event.pubkey === coordinator || grants.some(({ signer, start, end }) =>
      event.pubkey === signer && event.created_at >= start && event.created_at < end));
  };
}

export function evaluateQuestionnaireBlindAdmissions(input: {
  entries: QuestionnaireBlindResponseEntry[];
  decisionEntries?: QuestionnaireSubmissionDecisionEntry[];
  proofVerdicts?: Iterable<readonly [string, QuestionnaireBlindProofVerdict]>;
  requireVerifiedProofs?: boolean;
}) {
  const ordered = dedupeBlindResponseEntries(input.entries);
  const proofVerdictByEventId = new Map<string, QuestionnaireBlindProofVerdict>(input.proofVerdicts ?? []);
  const requireVerifiedProofs = input.requireVerifiedProofs ?? (input.proofVerdicts !== undefined);
  const latestDecisionBySubmissionId = new Map<string, QuestionnaireSubmissionDecisionEntry>();
  for (const entry of input.decisionEntries ?? []) {
    const submissionId = entry.decision.submissionId.trim();
    if (!submissionId) {
      continue;
    }
    latestDecisionBySubmissionId.set(
      submissionId,
      choosePreferredSubmissionDecision(latestDecisionBySubmissionId.get(submissionId), entry),
    );
  }
  const acceptedNullifiers = new Set<string>();
  const acceptedTokenCommitments = new Set<string>();
  const acceptedResponseIds = new Set<string>();
  const decisions: QuestionnaireBlindAdmissionDecision[] = [];

  const decisionFor = ({ response }: QuestionnaireBlindResponseEntry) => {
    const candidate = latestDecisionBySubmissionId.get(response.responseId.trim());
    return candidate?.decision.tokenNullifier === response.tokenNullifier ? candidate : undefined;
  };
  // Reserve each credential for an explicitly accepted response first. Keep
  // canonical order within each group and still require a valid local proof.
  if (latestDecisionBySubmissionId.size) {
    const confirmed = (entry: QuestionnaireBlindResponseEntry) => Number(decisionFor(entry)?.decision.accepted === true);
    ordered.sort((left, right) => confirmed(right) - confirmed(left));
  }
  for (const entry of ordered) {
    const responseId = entry.response.responseId.trim();
    const explicitDecision = decisionFor(entry);
    const proofVerdict = proofVerdictByEventId.get(entry.event.id);
    const proofValid = proofVerdict?.verdict === "valid";
    if (requireVerifiedProofs && !proofValid) {
      const proofUnknown = proofVerdict?.verdict === "unknown";
      decisions.push({
        ...entry,
        accepted: false,
        rejectionReason: proofUnknown ? "unknown_token_proof" : "invalid_token_proof",
        decidedAt: explicitDecision?.decision.accepted === false ? explicitDecision.decision.decidedAt : null,
        decisionEventId: explicitDecision?.decision.accepted === false ? explicitDecision.event.id : null,
      });
      continue;
    }
    const verifiedResponseOverridesInvalidProof = Boolean(
      proofValid
      && explicitDecision
      && !explicitDecision.decision.accepted
      && explicitDecision.decision.reason === "invalid_token_proof",
    );
    if (explicitDecision && !explicitDecision.decision.accepted && !verifiedResponseOverridesInvalidProof) {
      decisions.push({
        ...entry,
        accepted: false,
        rejectionReason: explicitDecision.decision.reason as QuestionnaireBlindAdmissionDecision["rejectionReason"],
        decidedAt: explicitDecision.decision.decidedAt,
        decisionEventId: explicitDecision.event.id,
      });
      continue;
    }
    // Even an accepted decision must not count a conflicting payload twice.
    if (responseId && acceptedResponseIds.has(responseId)) {
      decisions.push({
        ...entry,
        accepted: false,
        rejectionReason: "duplicate_response",
        decidedAt: null,
        decisionEventId: null,
      });
      continue;
    }
    const nullifiers = responseNullifiers(entry.response);
    const commitments = responseTokenCommitments(entry.response);
    if (
      nullifiers.some((nullifier) => acceptedNullifiers.has(nullifier))
      || commitments.some((commitment) => acceptedTokenCommitments.has(commitment))
    ) {
      decisions.push({
        ...entry,
        accepted: false,
        rejectionReason: "duplicate_nullifier",
        decidedAt: null,
        decisionEventId: null,
      });
      continue;
    }

    for (const nullifier of nullifiers) {
      acceptedNullifiers.add(nullifier);
    }
    for (const commitment of commitments) {
      acceptedTokenCommitments.add(commitment);
    }
    if (responseId) {
      acceptedResponseIds.add(responseId);
    }
    decisions.push({
      ...entry,
      accepted: true,
      rejectionReason: null,
      decidedAt: explicitDecision?.decision.accepted ? explicitDecision.decision.decidedAt : null,
      decisionEventId: explicitDecision?.decision.accepted ? explicitDecision.event.id : null,
    });
  }

  return {
    decisions,
    accepted: decisions.filter((entry) => entry.accepted),
    rejected: decisions.filter((entry) => !entry.accepted),
    acceptedCountByNullifier: Object.fromEntries(
      [...acceptedNullifiers.values()].map((nullifier) => [nullifier, 1]),
    ),
  };
}

// A live render revisits older entries. Never key proof validity by a claimed response ID.
const checkedProofs = new WeakMap<QuestionnaireBlindResponseEvent, string>();

export async function verifyQuestionnaireBlindResponseProofVerdicts(input: {
  entries: QuestionnaireBlindResponseEntry[];
  publicKey?: QuestionnaireBlindPublicKey | null;
}): Promise<Map<string, QuestionnaireBlindProofVerdict>> {
  const publicKey = input.publicKey ?? null;
  const verdicts = new Map<string, QuestionnaireBlindProofVerdict>();
  const component: QuestionnaireBlindProofVerdict["component"] = "questionnaire_blind_token_proof";

  for (const entry of input.entries) {
    const responseId = entry.response.responseId.trim();
    if (!responseId) {
      continue;
    }
    if (!publicKey) {
      verdicts.set(entry.event.id, {
        verdict: "unknown",
        reason: "definition_blind_signing_public_key_absent",
        component,
      });
    }
  }

  if (!publicKey) {
    return verdicts;
  }

  const key = JSON.stringify(publicKey);
  await Promise.all(input.entries.map(async (entry) => {
    const responseId = entry.response.responseId.trim();
    if (!responseId) {
      return;
    }
    const proofs = responseTokenProofs(entry.response);
    const fingerprint = JSON.stringify([key, entry.response.questionnaireId, proofs]);
    const valid = checkedProofs.get(entry.response) === fingerprint || (await Promise.all(proofs.map((proof) => verifyQuestionnaireBlindSignature({
      publicKey,
      message: buildQuestionnaireBlindTokenSignedMessage({
        questionnaireId: entry.response.questionnaireId,
        tokenSecretCommitment: proof.tokenCommitment,
        ballotScope: proof.ballotScope
          ?? (proof.questionId ? { questionId: proof.questionId } : null),
      }),
      signature: proof.signature,
    })))).every(Boolean);
    if (valid) checkedProofs.set(entry.response, fingerprint);
    verdicts.set(entry.event.id, {
      verdict: valid ? "valid" : "invalid",
      reason: valid ? null : "token_proof_signature_invalid",
      component,
    });
  }));
  return verdicts;
}

export async function fetchQuestionnaireSubmissionDecisions(input: {
  questionnaireId: string;
  relays?: string[];
  limit?: number;
  readRelayLimit?: number;
  preferKindOnly?: boolean;
  maxPages?: number;
  timeBudgetMs?: number;
}) {
  const events = (await fetchQuestionnaireEventsWithFallback({
    questionnaireId: input.questionnaireId,
    kind: QUESTIONNAIRE_SUBMISSION_DECISION_KIND,
    relays: input.relays,
    readRelayLimit: input.readRelayLimit ?? 8,
    preferKindOnly: input.preferKindOnly,
    limit: input.limit ?? 400,
    maxPages: input.maxPages,
    timeBudgetMs: input.timeBudgetMs,
    parseQuestionnaireIdFromEvent: (event) => {
      const parsed = parseQuestionnaireSubmissionDecisionEvent(event.content);
      return parsed?.questionnaireId ?? null;
    },
  })).events;
  const decisions: Array<{ event: NostrEvent; decision: QuestionnaireSubmissionDecisionEvent }> = [];
  for (const event of events) {
    if (!verifyEvent(event)) {
      continue;
    }
    const decision = parseQuestionnaireSubmissionDecisionEvent(event.content);
    if (decision?.questionnaireId === input.questionnaireId) {
      decisions.push({ event, decision });
    }
  }
  return decisions;
}

export async function fetchQuestionnaireState(input: {
  questionnaireId: string;
  relays?: string[];
  limit?: number;
  readRelayLimit?: number;
  preferKindOnly?: boolean;
}) {
  const events = (await fetchQuestionnaireEventsWithFallback({
    questionnaireId: input.questionnaireId,
    kind: QUESTIONNAIRE_STATE_KIND,
    relays: input.relays,
    limit: input.limit,
    readRelayLimit: input.readRelayLimit,
    preferKindOnly: input.preferKindOnly,
    parseQuestionnaireIdFromEvent: (event) => parseQuestionnaireStateEvent(event)?.questionnaireId ?? null,
  })).events;

  return events
    .map((event) => ({ event, state: parseQuestionnaireStateEvent(event) }))
    .filter((entry): entry is { event: NostrEvent; state: QuestionnaireStateEvent } => Boolean(entry.state));
}

export async function fetchQuestionnaireResultSummary(input: {
  questionnaireId: string;
  relays?: string[];
  limit?: number;
  readRelayLimit?: number;
  preferKindOnly?: boolean;
  maxPages?: number;
  timeBudgetMs?: number;
}) {
  const events = (await fetchQuestionnaireEventsWithFallback({
    questionnaireId: input.questionnaireId,
    kind: QUESTIONNAIRE_RESULT_SUMMARY_KIND,
    relays: input.relays,
    limit: input.limit,
    readRelayLimit: input.readRelayLimit,
    preferKindOnly: input.preferKindOnly,
    maxPages: input.maxPages,
    timeBudgetMs: input.timeBudgetMs,
    parseQuestionnaireIdFromEvent: (event) => {
      try {
        const parsed = JSON.parse(event.content) as { questionnaireId?: string };
        return typeof parsed.questionnaireId === "string" ? parsed.questionnaireId : null;
      } catch {
        return null;
      }
    },
  })).events;

  return events
    .map((event) => ({ event, summary: parseQuestionnaireResultSummaryEvent(event) }))
    .filter((entry): entry is { event: NostrEvent; summary: QuestionnaireResultSummary } => Boolean(entry.summary));
}

function toEventUnix(event: NostrEvent, fallbackIso?: string | null) {
  const eventUnix = Number(event.created_at ?? 0);
  if (Number.isFinite(eventUnix) && eventUnix > 0) {
    return eventUnix;
  }
  const isoUnix = fallbackIso ? Math.floor(Date.parse(fallbackIso) / 1000) : 0;
  return Number.isFinite(isoUnix) && isoUnix > 0 ? isoUnix : 0;
}

export async function fetchQuestionnaireWorkerDelegationStatus(input: {
  questionnaireId: string;
  relays?: string[];
  readRelayLimit?: number;
}) {
  const delegationEvents = await fetchQuestionnaireEventsWithFallback({
    questionnaireId: input.questionnaireId,
    kind: OPTIONA_WORKER_DELEGATION_KIND,
    relays: input.relays,
    readRelayLimit: input.readRelayLimit,
    preferKindOnly: true,
    limit: 200,
    parseQuestionnaireIdFromEvent: (event) => parseWorkerDelegationEvent(event)?.electionId ?? null,
  });
  const revocationEvents = await fetchQuestionnaireEventsWithFallback({
    questionnaireId: input.questionnaireId,
    kind: OPTIONA_WORKER_DELEGATION_REVOCATION_KIND,
    relays: input.relays,
    readRelayLimit: input.readRelayLimit,
    preferKindOnly: true,
    limit: 200,
    parseQuestionnaireIdFromEvent: (event) => parseWorkerDelegationRevocationEvent(event)?.electionId ?? null,
  });

  const delegations = delegationEvents.events
    .map((event) => ({ event, delegation: parseWorkerDelegationEvent(event) }))
    .filter((entry): entry is { event: NostrEvent; delegation: WorkerDelegationCertificate } => Boolean(entry.delegation))
    .filter((entry) => entry.delegation.electionId === input.questionnaireId)
    .sort((left, right) => (
      toEventUnix(right.event, right.delegation.issuedAt)
      - toEventUnix(left.event, left.delegation.issuedAt)
    ));

  if (delegations.length === 0) {
    return {
      state: "none",
      delegationId: null,
      workerNpub: null,
      expiresAt: null,
      updatedAt: null,
    } satisfies QuestionnaireWorkerDelegationStatus;
  }

  const latestDelegation = delegations[0];
  const revocationsByDelegationId = new Map<string, { event: NostrEvent; revocation: WorkerDelegationRevocation }>();
  for (const event of revocationEvents.events) {
    const revocation = parseWorkerDelegationRevocationEvent(event);
    if (!revocation || revocation.electionId !== input.questionnaireId) {
      continue;
    }
    const existing = revocationsByDelegationId.get(revocation.delegationId);
    if (!existing || toEventUnix(event, revocation.revokedAt) >= toEventUnix(existing.event, existing.revocation.revokedAt)) {
      revocationsByDelegationId.set(revocation.delegationId, { event, revocation });
    }
  }

  const delegationRevoked = revocationsByDelegationId.has(latestDelegation.delegation.delegationId);
  const expiresAtMs = Date.parse(latestDelegation.delegation.expiresAt);
  const isExpired = Number.isFinite(expiresAtMs) && Date.now() >= expiresAtMs;

  const state: QuestionnaireWorkerDelegationStatus["state"] = delegationRevoked
    ? "revoked"
    : isExpired
      ? "expired"
      : "active";

  return {
    state,
    delegationId: latestDelegation.delegation.delegationId,
    workerNpub: latestDelegation.delegation.workerNpub,
    expiresAt: latestDelegation.delegation.expiresAt,
    updatedAt: toEventUnix(latestDelegation.event, latestDelegation.delegation.issuedAt),
  } satisfies QuestionnaireWorkerDelegationStatus;
}

export async function fetchQuestionnaireActiveWorkerDelegationForCapability(input: {
  questionnaireId: string;
  capability: WorkerCapability;
  relays?: string[];
  readRelayLimit?: number;
  coordinatorNpub?: string | null;
}) {
  const expectedCoordinatorHex = toHexPubkey(input.coordinatorNpub);
  if (input.coordinatorNpub?.trim() && !expectedCoordinatorHex) {
    return null;
  }
  const delegationEvents = await fetchQuestionnaireEventsWithFallback({
    questionnaireId: input.questionnaireId,
    kind: OPTIONA_WORKER_DELEGATION_KIND,
    relays: input.relays,
    readRelayLimit: input.readRelayLimit,
    preferKindOnly: true,
    limit: 200,
    parseQuestionnaireIdFromEvent: (event) => parseWorkerDelegationEvent(event)?.electionId ?? null,
  });
  const coordinatorDelegationEvents = await fetchWorkerControlEventsByCoordinator({
    questionnaireId: input.questionnaireId,
    kind: OPTIONA_WORKER_DELEGATION_KIND,
    relays: input.relays,
    readRelayLimit: input.readRelayLimit,
    coordinatorNpub: input.coordinatorNpub,
  });
  const revocationEvents = await fetchQuestionnaireEventsWithFallback({
    questionnaireId: input.questionnaireId,
    kind: OPTIONA_WORKER_DELEGATION_REVOCATION_KIND,
    relays: input.relays,
    readRelayLimit: input.readRelayLimit,
    preferKindOnly: true,
    limit: 200,
    parseQuestionnaireIdFromEvent: (event) => parseWorkerDelegationRevocationEvent(event)?.electionId ?? null,
  });
  const coordinatorRevocationEvents = await fetchWorkerControlEventsByCoordinator({
    questionnaireId: input.questionnaireId,
    kind: OPTIONA_WORKER_DELEGATION_REVOCATION_KIND,
    relays: input.relays,
    readRelayLimit: input.readRelayLimit,
    coordinatorNpub: input.coordinatorNpub,
  });
  const revocationIds = new Set(
    mergeEventsById(revocationEvents.events, coordinatorRevocationEvents)
      .map((event) => ({ event, revocation: parseWorkerDelegationRevocationEvent(event) }))
      .filter((entry): entry is { event: NostrEvent; revocation: WorkerDelegationRevocation } => Boolean(entry.revocation))
      .filter((entry) => entry.revocation.electionId === input.questionnaireId)
      .filter((entry) => {
        const declaredCoordinatorHex = toHexPubkey(entry.revocation.coordinatorNpub);
        return Boolean(
          declaredCoordinatorHex
          && entry.event.pubkey.toLowerCase() === declaredCoordinatorHex
          && (!expectedCoordinatorHex || declaredCoordinatorHex === expectedCoordinatorHex)
        );
      })
      .map((entry) => entry.revocation.delegationId),
  );
  const nowMs = Date.now();
  const active = mergeEventsById(delegationEvents.events, coordinatorDelegationEvents)
    .map((event) => ({ event, delegation: parseWorkerDelegationEvent(event) }))
    .filter((entry): entry is { event: NostrEvent; delegation: WorkerDelegationCertificate } => Boolean(entry.delegation))
    .filter((entry) => entry.delegation.electionId === input.questionnaireId)
    .filter((entry) => {
      const declaredCoordinatorHex = toHexPubkey(entry.delegation.coordinatorNpub);
      return Boolean(
        declaredCoordinatorHex
        && entry.event.pubkey.toLowerCase() === declaredCoordinatorHex
        && (!expectedCoordinatorHex || declaredCoordinatorHex === expectedCoordinatorHex)
      );
    })
    .filter((entry) => entry.delegation.capabilities.includes(input.capability))
    .filter((entry) => !revocationIds.has(entry.delegation.delegationId))
    .filter((entry) => {
      const expiresAtMs = Date.parse(entry.delegation.expiresAt);
      return !Number.isFinite(expiresAtMs) || expiresAtMs > nowMs;
    })
    .sort((left, right) => (
      toEventUnix(right.event, right.delegation.issuedAt)
      - toEventUnix(left.event, left.delegation.issuedAt)
    ))[0] ?? null;
  return active?.delegation ?? null;
}
