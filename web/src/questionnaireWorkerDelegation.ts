import { finalizeEvent, nip19, type NostrEvent } from "nostr-tools";
import { publishToRelaysStaggered, queueNostrPublish } from "./nostrPublishQueue";
import { buildNamespacedLocalStorageKey as buildSimpleNamespacedLocalStorageKey } from "./appStorageNamespace";
import { getSharedNostrPool } from "./sharedNostrPool";
import type { WorkerElectionConfigSnapshot } from "./questionnaireOptionABlindDm";
import { normalizeRelaysRust, sha256HexRust } from "./wasm/auditableVotingCore";
import { mapRelayPublishResult } from "./nostrPublishResult";
import { decodeNsec } from "./nostrIdentity";
import { DEFAULT_NOSTR_PUBLIC_RELAYS as SIMPLE_PUBLIC_RELAYS } from "./nostrRelayConfig";
import { recordRelayOutcome, selectRelaysWithBackoff } from "./relayBackoff";
import type { SignerService } from "./services/signerService";

export const OPTIONA_WORKER_DELEGATION_KIND = 31994;
export const OPTIONA_WORKER_DELEGATION_REVOCATION_KIND = 31995;

const OPTIONA_WORKER_DELEGATION_STORAGE_KEY = "optiona:worker:delegations:v1";
const OPTIONA_WORKER_EVENT_MAX_WAIT_MS = 1500;
const OPTIONA_WORKER_EVENT_STAGGER_MS = 250;
const OPTIONA_WORKER_EVENT_MIN_INTERVAL_MS = 300;

export type WorkerCapability =
  | "issue_blind_tokens"
  | "verify_public_submissions"
  | "publish_submission_decisions"
  | "close_questionnaire"
  | "publish_result_summary"
  | "queue_private_submissions"
  | "report_private_progress"
  | "release_submission_batches";

export type WorkerDelegationState = "pending_activation" | "active" | "revoked" | "expired";

export type WorkerStatusState = "online" | "active" | "idle";

export type WorkerDelegationCertificate = {
  type: "worker_delegation";
  schemaVersion: 1;
  delegationId: string;
  electionId: string;
  coordinatorNpub: string;
  workerNpub: string;
  capabilities: WorkerCapability[];
  controlRelays: string[];
  dmRelays?: string[];
  issuedAt: string;
  expiresAt: string;
};

export type WorkerDelegationRevocation = {
  type: "worker_delegation_revocation";
  schemaVersion: 1;
  delegationId: string;
  electionId: string;
  coordinatorNpub: string;
  workerNpub: string;
  revokedAt: string;
  reason?: string;
};

export type WorkerStatusSnapshot = {
  type: "worker_status";
  schemaVersion: 1;
  workerNpub: string;
  coordinatorNpub: string;
  workerVersion?: string;
  state: WorkerStatusState;
  heartbeatAt: string;
  activeElectionId?: string | null;
  delegationId?: string | null;
  delegationState?: WorkerDelegationState;
  lastBlindIssuanceAt?: string | null;
  lastVoteVerificationAt?: string | null;
  lastDecisionPublishAt?: string | null;
  supportedCapabilities?: WorkerCapability[];
  advertisedRelays?: string[];
};

function stableConfigValue(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableConfigValue).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).filter(([, entry]) => entry !== undefined).sort(([left], [right]) => left.localeCompare(right));
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${stableConfigValue(entry)}`).join(",")}}`;
}

export function workerElectionConfigSyncKey(snapshot: WorkerElectionConfigSnapshot) {
  const { configVersion: _configVersion, sentAt: _sentAt, ...config } = snapshot;
  return sha256HexRust(stableConfigValue(config));
}

export type StoredWorkerDelegation = {
  electionId: string;
  mode: "browser_only" | "delegated_worker";
  activeDelegation: WorkerDelegationCertificate | null;
  lastRevocation: WorkerDelegationRevocation | null;
  lastUpdatedAt: string;
  lastConfigVersion?: number;
  /** Private setup started but no public certificate acknowledged yet. */
  publicationPending?: boolean;
  /** Canonical configuration delivered successfully for the active delegation. */
  lastConfigSyncKey?: string;
};

type WorkerDelegationStore = Record<string, StoredWorkerDelegation>;

function storageKey() {
  return buildSimpleNamespacedLocalStorageKey(OPTIONA_WORKER_DELEGATION_STORAGE_KEY);
}

function readStore(): WorkerDelegationStore {
  if (typeof window === "undefined") {
    return {};
  }
  try {
    const raw = window.localStorage.getItem(storageKey());
    if (!raw) {
      return {};
    }
    const parsed = JSON.parse(raw) as WorkerDelegationStore;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeStore(next: WorkerDelegationStore) {
  if (typeof window === "undefined") {
    return;
  }
  window.localStorage.setItem(storageKey(), JSON.stringify(next));
}

export function loadStoredWorkerDelegation(electionId: string): StoredWorkerDelegation | null {
  const id = electionId.trim();
  if (!id) {
    return null;
  }
  return readStore()[id] ?? null;
}

export function selectWorkerDelegationForConfig(input: {
  electionId: string;
  selectedDelegation: WorkerDelegationCertificate | null;
  storedDelegation: StoredWorkerDelegation | null;
  now?: Date;
}) {
  const electionId = input.electionId.trim();
  const stored = input.storedDelegation;
  if (stored?.publicationPending) return null;
  const nowMs = (input.now ?? new Date()).getTime();
  const isValid = (delegation: WorkerDelegationCertificate | null | undefined) => {
    const expiresAtMs = Date.parse(delegation?.expiresAt ?? "");
    return Boolean(
      delegation
      && delegation.electionId === electionId
      && Number.isFinite(expiresAtMs)
      && expiresAtMs > nowMs
      && stored?.lastRevocation?.delegationId !== delegation.delegationId
    );
  };
  const storedActive = stored?.mode === "delegated_worker" && isValid(stored.activeDelegation)
    ? stored.activeDelegation
    : null;
  const selected = isValid(input.selectedDelegation) ? input.selectedDelegation : null;

  // A differing stored certificate won the synchronous upsert and makes rendered state stale.
  if (storedActive && selected?.delegationId !== storedActive.delegationId) {
    return storedActive;
  }
  return selected ?? storedActive;
}

export function upsertStoredWorkerDelegation(input: StoredWorkerDelegation) {
  const electionId = input.electionId.trim();
  if (!electionId) {
    return null;
  }
  const store = readStore();
  const existing = store[electionId];
  const preservesExistingActive = Boolean(
    existing?.activeDelegation
    && !input.activeDelegation
    && input.lastRevocation?.delegationId !== existing.activeDelegation.delegationId,
  );
  if (preservesExistingActive && existing) {
    const next = {
      ...input,
      electionId,
      mode: existing.mode,
      activeDelegation: existing.activeDelegation,
      lastUpdatedAt: input.lastUpdatedAt || new Date().toISOString(),
      lastConfigSyncKey: existing.lastConfigSyncKey,
      lastConfigVersion: existing.lastConfigVersion,
      publicationPending: existing.publicationPending,
    };
    store[electionId] = next;
    writeStore(store);
    return next;
  }
  const existingIssuedAt = Date.parse(existing?.activeDelegation?.issuedAt ?? "");
  const incomingIssuedAt = Date.parse(input.activeDelegation?.issuedAt ?? "");
  if (
    existing?.activeDelegation
    && input.activeDelegation
    && existing.activeDelegation.delegationId !== input.activeDelegation.delegationId
    && Number.isFinite(existingIssuedAt)
    && Number.isFinite(incomingIssuedAt)
    && existingIssuedAt > incomingIssuedAt
  ) {
    return existing;
  }
  const next = {
    ...input,
    electionId,
    lastUpdatedAt: input.lastUpdatedAt || new Date().toISOString(),
    publicationPending: input.publicationPending ?? (existing?.activeDelegation?.delegationId === input.activeDelegation?.delegationId
      ? existing?.publicationPending : undefined),
    lastConfigSyncKey: input.lastConfigSyncKey ?? (
      existing?.activeDelegation?.delegationId === input.activeDelegation?.delegationId
        ? existing?.lastConfigSyncKey
        : undefined
    ),
    lastConfigVersion: existing?.activeDelegation?.delegationId === input.activeDelegation?.delegationId
      ? existing?.lastConfigVersion
      : undefined,
  };
  store[electionId] = next;
  writeStore(store);
  return next;
}

export function nextWorkerElectionConfigVersion(input: {
  electionId: string;
  delegationId: string;
  recoveryDelegation?: WorkerDelegationCertificate | null;
}) {
  const electionId = input.electionId.trim();
  const delegationId = input.delegationId.trim();
  if (!electionId || !delegationId) {
    return null;
  }
  const store = readStore();
  let current = store[electionId];
  const recoveryDelegation = input.recoveryDelegation;
  if (
    !current?.activeDelegation
    && recoveryDelegation?.electionId === electionId
    && recoveryDelegation.delegationId === delegationId
    && current?.lastRevocation?.delegationId !== delegationId
  ) {
    const recoveryFloor = Math.max(Date.now(), current?.lastConfigVersion ?? 0);
    current = {
      electionId,
      mode: "delegated_worker",
      activeDelegation: recoveryDelegation,
      lastRevocation: current?.lastRevocation ?? null,
      lastUpdatedAt: new Date().toISOString(),
      lastConfigVersion: recoveryFloor,
    };
    store[electionId] = current;
    console.info("[worker-config] delegation storage recovered", {
      electionId,
      storedDelegationId: null,
      selectedDelegationId: delegationId,
      recoveryFloor,
    });
  }
  if (current?.activeDelegation?.delegationId !== delegationId) {
    console.warn("[worker-config] version reservation failed", {
      electionId,
      storedDelegationId: current?.activeDelegation?.delegationId ?? null,
      selectedDelegationId: delegationId,
      explicitlyRevoked: current?.lastRevocation?.delegationId === delegationId,
    });
    return null;
  }
  const nextVersion = Math.max(0, current.lastConfigVersion ?? 0) + 1;
  store[electionId] = { ...current, lastConfigVersion: nextVersion };
  writeStore(store);
  return nextVersion;
}

export function isDelegatedWorkerCapabilityEnabled(input: {
  electionId: string;
  capability: WorkerCapability;
  now?: Date;
}) {
  const state = loadStoredWorkerDelegation(input.electionId);
  if (!state || state.publicationPending || state.mode !== "delegated_worker" || !state.activeDelegation) {
    return false;
  }
  const nowMs = (input.now ?? new Date()).getTime();
  const expiresAtMs = Date.parse(state.activeDelegation.expiresAt);
  if (!Number.isFinite(expiresAtMs) || nowMs >= expiresAtMs) {
    return false;
  }
  if (state.lastRevocation && state.lastRevocation.delegationId === state.activeDelegation.delegationId) {
    return false;
  }
  return state.activeDelegation.capabilities.includes(input.capability);
}

export function createWorkerDelegationCertificate(input: {
  electionId: string;
  coordinatorNpub: string;
  workerNpub: string;
  capabilities: WorkerCapability[];
  controlRelays: string[];
  dmRelays?: string[];
  expiresAt: string;
}): WorkerDelegationCertificate {
  const randomPart = (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}${Math.random().toString(16).slice(2)}`)
    .replace(/-/g, "")
    .slice(0, 24);
  return {
    type: "worker_delegation",
    schemaVersion: 1,
    delegationId: `delegation_${randomPart}`,
    electionId: input.electionId.trim(),
    coordinatorNpub: input.coordinatorNpub.trim(),
    workerNpub: input.workerNpub.trim(),
    capabilities: [...new Set(input.capabilities)],
    controlRelays: normalizeRelaysRust(input.controlRelays),
    dmRelays: normalizeRelaysRust(input.dmRelays ?? []),
    issuedAt: new Date().toISOString(),
    expiresAt: input.expiresAt,
  };
}

export function createWorkerDelegationRevocation(input: {
  delegationId: string;
  electionId: string;
  coordinatorNpub: string;
  workerNpub: string;
  reason?: string;
}): WorkerDelegationRevocation {
  return {
    type: "worker_delegation_revocation",
    schemaVersion: 1,
    delegationId: input.delegationId.trim(),
    electionId: input.electionId.trim(),
    coordinatorNpub: input.coordinatorNpub.trim(),
    workerNpub: input.workerNpub.trim(),
    revokedAt: new Date().toISOString(),
    reason: input.reason?.trim() || undefined,
  };
}

function toHexPubkey(value: string) {
  const trimmed = value.trim();
  if (trimmed.startsWith("npub1")) {
    const decoded = nip19.decode(trimmed);
    if (decoded.type !== "npub") {
      throw new Error("Expected npub.");
    }
    return decoded.data as string;
  }
  return trimmed;
}

async function publishWorkerControlEvent(input: {
  coordinatorNsec?: string;
  signer?: SignerService;
  kind: number;
  tags: string[][];
  content: string;
  relays?: string[];
  channel: string;
}) {
  let event: NostrEvent;
  if (input.coordinatorNsec) {
    const secretKey = decodeNsec(input.coordinatorNsec);
    if (!secretKey) {
      throw new Error("Invalid organiser nsec.");
    }
    event = finalizeEvent({
      kind: input.kind,
      created_at: Math.floor(Date.now() / 1000),
      tags: input.tags,
      content: input.content,
    }, secretKey);
  } else if (input.signer) {
    const signed = await input.signer.signEvent({
      kind: input.kind,
      created_at: Math.floor(Date.now() / 1000),
      tags: input.tags,
      content: input.content,
    });
    if (!signed.id || !signed.sig || !signed.pubkey) {
      throw new Error("The signer did not return a complete signed event.");
    }
    event = signed as NostrEvent;
  } else {
    throw new Error("An organiser nsec or signer is required.");
  }
  const allRelays = normalizeRelaysRust([...(input.relays ?? []), ...SIMPLE_PUBLIC_RELAYS]);
  const relays = selectRelaysWithBackoff(allRelays, allRelays.length);
  const pool = getSharedNostrPool();
  const results = await queueNostrPublish(
    () => publishToRelaysStaggered(
      (relay) => pool.publish([relay], event, { maxWait: OPTIONA_WORKER_EVENT_MAX_WAIT_MS })[0],
      relays,
      { staggerMs: OPTIONA_WORKER_EVENT_STAGGER_MS },
    ),
    {
      channel: input.channel,
      minIntervalMs: OPTIONA_WORKER_EVENT_MIN_INTERVAL_MS,
    },
  );
  const relayResults = results.map((result, index) => mapRelayPublishResult(result, relays[index]));
  for (const result of relayResults) {
    recordRelayOutcome(result.relay, result.success, result.success ? undefined : result.error);
  }
  return {
    event,
    eventId: event.id,
    relayResults,
    successes: relayResults.filter((entry) => entry.success).length,
    failures: relayResults.filter((entry) => !entry.success).length,
    coordinatorNpub: nip19.npubEncode(event.pubkey),
  };
}

export async function publishWorkerDelegationCertificate(input: {
  coordinatorNsec?: string;
  signer?: SignerService;
  delegation: WorkerDelegationCertificate;
  relays?: string[];
}) {
  const delegation = input.delegation;
  return publishWorkerControlEvent({
    coordinatorNsec: input.coordinatorNsec,
    signer: input.signer,
    kind: OPTIONA_WORKER_DELEGATION_KIND,
    tags: [
      ["t", "optiona_worker_delegation"],
      ["q", delegation.electionId],
      ["election-id", delegation.electionId],
      ["delegation-id", delegation.delegationId],
      ["worker", delegation.workerNpub],
      ["coordinator", delegation.coordinatorNpub],
      ["expires-at", delegation.expiresAt],
    ],
    content: JSON.stringify(delegation),
    relays: input.relays,
    channel: `optiona-worker-delegation:${delegation.electionId}:${delegation.delegationId}`,
  });
}

export async function publishWorkerDelegationRevocation(input: {
  coordinatorNsec?: string;
  signer?: SignerService;
  revocation: WorkerDelegationRevocation;
  relays?: string[];
}) {
  const revocation = input.revocation;
  return publishWorkerControlEvent({
    coordinatorNsec: input.coordinatorNsec,
    signer: input.signer,
    kind: OPTIONA_WORKER_DELEGATION_REVOCATION_KIND,
    tags: [
      ["t", "optiona_worker_delegation_revocation"],
      ["q", revocation.electionId],
      ["election-id", revocation.electionId],
      ["delegation-id", revocation.delegationId],
      ["worker", revocation.workerNpub],
      ["coordinator", revocation.coordinatorNpub],
    ],
    content: JSON.stringify(revocation),
    relays: input.relays,
    channel: `optiona-worker-revocation:${revocation.electionId}:${revocation.delegationId}`,
  });
}

export function parseWorkerDelegationEvent(event: Pick<NostrEvent, "kind" | "content">): WorkerDelegationCertificate | null {
  if (event.kind !== OPTIONA_WORKER_DELEGATION_KIND) {
    return null;
  }
  try {
    const parsed = JSON.parse(event.content) as WorkerDelegationCertificate;
    if (
      parsed?.type !== "worker_delegation"
      || parsed.schemaVersion !== 1
      || typeof parsed.delegationId !== "string"
      || typeof parsed.electionId !== "string"
      || typeof parsed.coordinatorNpub !== "string"
      || typeof parsed.workerNpub !== "string"
      || !Array.isArray(parsed.capabilities)
      || !Array.isArray(parsed.controlRelays)
      || typeof parsed.issuedAt !== "string"
      || typeof parsed.expiresAt !== "string"
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function parseWorkerDelegationRevocationEvent(event: Pick<NostrEvent, "kind" | "content">): WorkerDelegationRevocation | null {
  if (event.kind !== OPTIONA_WORKER_DELEGATION_REVOCATION_KIND) {
    return null;
  }
  try {
    const parsed = JSON.parse(event.content) as WorkerDelegationRevocation;
    if (
      parsed?.type !== "worker_delegation_revocation"
      || parsed.schemaVersion !== 1
      || typeof parsed.delegationId !== "string"
      || typeof parsed.electionId !== "string"
      || typeof parsed.coordinatorNpub !== "string"
      || typeof parsed.workerNpub !== "string"
      || typeof parsed.revokedAt !== "string"
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function normaliseWorkerNpub(value: string) {
  const trimmed = value.trim();
  if (!trimmed) {
    return "";
  }
  if (trimmed.startsWith("npub1")) {
    return trimmed;
  }
  return nip19.npubEncode(toHexPubkey(trimmed));
}
