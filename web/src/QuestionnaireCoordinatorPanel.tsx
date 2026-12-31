import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { buildQuestionEditorTree, type QuestionEditorNode } from "./questionnaireEditorTree";
import { getPublicKey, generateSecretKey, nip19, nip44, type NostrEvent } from "nostr-tools";
import { fetchQuestionnaireEventsWithFallback, getQuestionnaireReadRelays, parseQuestionnaireDefinitionEvent, parseQuestionnaireStateEvent, publishQuestionnaireDefinition, publishQuestionnaireParticipantCount, publishQuestionnaireResultSummary, publishQuestionnaireState, queryQuestionnaireEvents, QUESTIONNAIRE_DEFINITION_KIND, QUESTIONNAIRE_RESPONSE_PRIVATE_KIND, QUESTIONNAIRE_RESULT_SUMMARY_KIND, QUESTIONNAIRE_STATE_KIND, subscribeQuestionnaireEventKinds } from "./questionnaireNostr";
import { buildQuestionnaireResultSummary, deriveEffectiveQuestionnaireState, parseQuestionnaireResultSummaryEvent, processQuestionnaireResponses, selectLatestQuestionnaireDefinition, selectLatestQuestionnaireState, type QuestionnaireAcceptedResponse } from "./questionnaireRuntime";
import { buildSimpleNamespacedLocalStorageKey, loadSimpleActorState } from "./simpleLocalState";
import {
  calculateRankQuestionScores,
  canonicaliseQuestionnaireDefinitionText,
  normaliseQuestionnaireBallotGroup,
  questionRequiredScope,
  normaliseRankedOptionIds,
  validateQuestionnaireDefinition,
  questionnaireCredentialsPerVoter,
  type QuestionnaireDefinition,
  type LocalisableText,
  type QuestionnairePrivateWorker,
  type QuestionnairePublishedResponseRef,
  type QuestionnaireQuestion,
  type QuestionnaireResponseAnswer,
  type QuestionnaireResultSummary,
  type QuestionnaireStateEvent,
  type QuestionnaireStateValue,
  type QuestionnaireVoterGroup,
  type QuestionCondition,
} from "./questionnaireProtocol";
import { resolveLocalised, translatedText } from "./i18n/resolveLocale";
import { localisedFieldValue, toLocalisableText, trimLocalisableText, withLocalisedField } from "./i18n/localisedText";
import { isLocalisedText } from "./i18n/types";
import { useLocaleSafe, useTSafe } from "./i18n/LanguageContext";
import { type UiStringKey } from "./i18n/uiStrings";
import type { LocalisedText } from "./i18n/types";
import { generateQuestionnaireBlindKeyPair, toQuestionnaireBlindPublicKey, type QuestionnaireBlindPublicKey } from "./questionnaireBlindSignature";
import { QUESTIONNAIRE_RESPONSE_MODE_BLIND_TOKEN } from "./questionnaireProtocolConstants";
import {
  QUESTIONNAIRE_FLOW_MODE_PUBLIC_SUBMISSION_V1,
  QUESTIONNAIRE_PROTOCOL_VERSION_V2,
} from "./questionnaireProtocolConstants";
import SimpleCollapsibleSection from "./SimpleCollapsibleSection";
import { deriveActorDisplayId } from "./actorDisplay";
import QuestionnaireResultsDashboard, { type QuestionnaireResultsDashboardResponseDetail } from "./QuestionnaireResultsDashboard";
import { readCachedQuestionnaireDefinition, storeCachedQuestionnaireDefinition, storeCachedQuestionnaireDefinitionReference } from "./questionnaireDefinitionCache";
import { buildQuestionnaireDefinitionReference, questionnaireDefinitionEventHash, selectNewestMatchingQuestionnaireDefinition } from "./questionnaireDefinitionReference";
import type { IssuerStatus } from "./otpDelivery/issuerStatus";
import { tryWriteClipboard } from "./clipboard";
import { uploadQuestionnaireResultPack } from "./questionnaireResultPack";
import { fetchLatestQuestionnaireDefinitionByCoordinator, fetchQuestionnaireBlindResponses, fetchQuestionnaireProvisionalResponses, fetchQuestionnaireResultSummary } from "./questionnaireTransport";
import { mergeEvents, resultBatch } from "./liveResults";
import { decisionFilter, isAuthenticBlindResponseEvent, evaluateQuestionnaireBlindAdmissions, fetchQuestionnaireSubmissionDecisions, verifyQuestionnaireBlindResponseProofVerdicts, type QuestionnaireBlindProofVerdict } from "./questionnaireTransport";
import {
  decryptQuestionnaireBlindResponseAnswers,
  parseQuestionnaireBlindResponseEvent,
  parseQuestionnaireProvisionalResponseEvent,
  parseQuestionnaireSubmissionDecisionEvent,
  publishQuestionnaireBlindResponsePublicByCoordinator,
  QUESTIONNAIRE_RESPONSE_BLIND_KIND,
  QUESTIONNAIRE_RESPONSE_PROVISIONAL_KIND,
  QUESTIONNAIRE_SUBMISSION_DECISION_KIND,
  type QuestionnaireBlindResponseEvent,
  type QuestionnaireProvisionalResponseEvent,
  type QuestionnaireSubmissionDecisionEvent,
} from "./questionnaireResponsePublish";
import { DEFAULT_NOSTR_DM_RELAYS } from "./nostrRelayConfig";
import { decodeNsec } from "./nostrIdentity";
import { normalizeRelaysRust } from "./wasm/auditableVotingCore";
import {
  normalizeQuestionnaireRelays,
  questionnaireRelaysForMetadata,
} from "./questionnaireRelays";
import { createSignerService } from "./services/signerService";
import { findCoordinatorBlindSigningPrivateKey, listElectionSummaries, loadCoordinatorState, loadElectionSummary, saveCoordinatorState, upsertElectionSummary } from "./questionnaireOptionAStorage";
import { UiButton, UiIcon, UiSelect, UiSwitch, UiTextArea, UiTextField } from "./ui/DesignLayer";
import { LocalisedTextTranslations } from "./ui/LocalisedTextTranslations";
import {
  type WorkerElectionConfigSnapshot,
  type PrivateQueueProgress,
  subscribeOptionAWorkerStatusDms,
  fetchOptionAWorkerStatusDms,
  fetchOptionAWorkerStatusDmsWithNsec,
  publishOptionAWorkerDelegationDm,
  publishOptionAWorkerElectionConfigDm,
  subscribePrivateQueueProgressDmsWithNsec,
  publishOptionAWorkerDelegationRevocationDm,
} from "./questionnaireOptionABlindDm";
import {
  createWorkerDelegationCertificate,
  createWorkerDelegationRevocation,
  loadStoredWorkerDelegation,
  nextWorkerElectionConfigVersion,
  normaliseWorkerNpub,
  publishWorkerDelegationCertificate,
  publishWorkerDelegationRevocation,
  upsertStoredWorkerDelegation,
  workerElectionConfigSyncKey,
  type WorkerCapability,
  type WorkerDelegationCertificate,
  type WorkerDelegationRevocation,
  type WorkerDelegationState,
  type WorkerStatusSnapshot,
} from "./questionnaireWorkerDelegation";
import { buildIssueBlindTokensWorkerRouting } from "./questionnaireWorkerRouting";
import type { ElectionSummary } from "./questionnaireOptionA";
import { GENERAL_INVITE_POW_MAX_DIFFICULTY } from "./questionnaireGeneralInvitePow";
import { useTransientCopiedLabel } from "./useTransientCopiedLabel";

const DEFAULT_QUESTIONNAIRE_ID_PREFIX = "q";
const QUESTIONNAIRE_DRAFT_ID_STORAGE_KEY = "coordinator.questionnaire-draft-id.v1";
export const QUESTIONNAIRE_ID_RESET_EVENT = "auditable-voting:coordinator-questionnaire-id-reset";
const IDENTITY_REFRESH_INTERVAL_MS = 10000;
const COORDINATOR_RESPONSE_FETCH_DEFAULT_LIMIT = 2_000;
const COORDINATOR_RESPONSE_FETCH_MAX_PAGES = 32;
const COORDINATOR_RESPONSE_FETCH_TIME_BUDGET_MS = 30_000;
const QUESTIONNAIRE_TIMER_FALLBACK_MINUTES = "60";
const QUESTIONNAIRE_TIMER_DISABLED_CLOSE_MINUTES = 5_256_000; // 10 years
const QUESTIONNAIRE_TIMER_DISABLED_CLOSE_SECONDS = QUESTIONNAIRE_TIMER_DISABLED_CLOSE_MINUTES * 60;
const BLIND_SIGNING_KEY_RELOAD_STATUS = "Blind-signing key is still initialising in this tab. Please wait a moment, then try publishing again.";
const QUESTIONNAIRE_DEFINITION_COLLISION_CHECK_TIMEOUT_MS = 2_000;

type CloseTimerUnit = "minutes" | "hours" | "days" | "weeks";

const CLOSE_TIMER_UNITS: Array<{ value: CloseTimerUnit; label: string; minutes: number }> = [
  { value: "minutes", label: "minutes", minutes: 1 },
  { value: "hours", label: "hours", minutes: 60 },
  { value: "days", label: "days", minutes: 60 * 24 },
  { value: "weeks", label: "weeks", minutes: 60 * 24 * 7 },
];

function normaliseCloseTimerUnit(value: unknown): CloseTimerUnit {
  return CLOSE_TIMER_UNITS.some((entry) => entry.value === value)
    ? value as CloseTimerUnit
    : "minutes";
}

function closeTimerUnitToMinutes(unit: CloseTimerUnit) {
  return CLOSE_TIMER_UNITS.find((entry) => entry.value === unit)?.minutes ?? 1;
}

function readDeploymentModeFromUrl() {
  if (typeof window === "undefined") {
    return "legacy";
  }
  return (new URLSearchParams(window.location.search).get("deployment") ?? "legacy")
    .trim()
    .toLowerCase();
}

type QuestionnairePublishDiagnostic = {
  attempted: boolean;
  succeeded: boolean;
  eventId: string | null;
  kind: number | null;
  tags: string[][];
  relayTargets: string[];
  relaySuccessCount: number;
};

type QuestionnaireCoordinatorPanelProps = {
  coordinatorNsec?: string | null;
  coordinatorNpub?: string | null;
  knownVoterCount?: number;
  optionAAcceptedCount?: number;
  optionAAcceptedResponses?: QuestionnaireAcceptedResponse[];
  blindSigningPublicKey?: QuestionnaireBlindPublicKey | null;
  onEnsureBlindSigningPublicKey?: () => Promise<QuestionnaireBlindPublicKey | null>;
  view?: "build" | "responses" | "participants";
  hideResults?: boolean;
  buildPage?: "questionnaire" | "proxy";
  onAddSession?: () => void;
  canAddSession?: boolean;
  questionnaireRelaysInput?: string;
  onQuestionnaireRelaysInputChange?: (value: string) => void;
  onConfigureQuestionnaireRelays?: () => void;
  onConfigureWorker?: (questionnaireId: string) => void;
  onNextGuardian?: () => void;
  onWorkerDelegationChange?: (delegation: WorkerDelegationCertificate | null) => void;
  onIssuerStatusChange?: (status: IssuerStatus) => void;
  onPublishedDefinitionChange?: (published: boolean) => void;
  guardianInbox?: ReturnType<typeof useGuardianInbox>;
  onGuardianRelaysChange?: (relays: string) => void;
  onGuardianSignal?: (value: Pick<ReturnType<typeof guardianSignal>, "delegationStatusLabel" | "connectionTone">) => void;
  initialQuestionnaireId?: string;
  proxySetupSignal?: number;
  setupFocusTarget?: QuestionnaireSetupFocusTarget;
  setupFocusSignal?: number;
  newRoundMode?: boolean;
  draftQuestionnaireId?: string;
  canApplyAdmissionsOnPublish?: boolean;
  onAfterPublishQuestionnaire?: (questionnaireId: string) => void | Promise<void>;
  onResponseDetailsChange?: (responseDetails: QuestionnaireResultsDashboardResponseDetail[]) => void;
  onOpenObserver?: () => void;
  onReadinessChange?: (items: QuestionnaireReadinessItem[]) => void;
  onPrimaryPublishActionChange?: (action: QuestionnairePrimaryPublishAction) => void;
  primaryPublishActionSignal?: number;
  onStatusChange?: (status: {
    questionnaireId: string;
    state: QuestionnaireStateValue | null;
    acceptedCount: number;
    rejectedCount: number;
    payloadMode: "Encrypted" | "Public";
  }) => void;
};

export type QuestionnaireReadinessItem = {
  id: "basics" | "answers" | "publish" | "proxy" | "invite";
  label: string;
  shortLabel: string;
  complete: boolean;
  disabled?: boolean;
  optional?: boolean;
  stageLabel?: string;
  group?: "questionnaire" | "session";
  action?: "setup_basics" | "setup_questions" | "open_session" | "setup_proxy" | "invite_voters";
};

export type QuestionnairePrimaryPublishAction = {
  label: string;
  disabled: boolean;
} | null;

export type QuestionnaireSetupFocusTarget = "basics" | "questions";

type QuestionnaireBlindResponseEntry = {
  event: NostrEvent;
  response: QuestionnaireBlindResponseEvent;
};

type QuestionnaireProvisionalResponseEntry = {
  event: NostrEvent;
  response: QuestionnaireProvisionalResponseEvent;
};

type QuestionnaireSubmissionDecisionEntry = {
  event: NostrEvent;
  decision: QuestionnaireSubmissionDecisionEvent;
};

type QuestionnaireQuestionDraft = QuestionnaireQuestion;

const QUESTION_TYPE_OPTIONS: Array<{ value: QuestionnaireQuestionDraft["type"]; labelKey: UiStringKey }> = [
  { value: "yes_no", labelKey: "questionTypeYesNo" },
  { value: "multiple_choice", labelKey: "questionTypeMultipleChoice" },
  { value: "rank", labelKey: "questionTypeRank" },
  { value: "free_text", labelKey: "questionTypeFreeText" },
];

function withNormalisedQuestionBallotGroup(question: QuestionnaireQuestionDraft): QuestionnaireQuestionDraft {
  const requiredScope = questionRequiredScope(question);
  return {
    ...question,
    requiredScope,
    ballotGroup: requiredScope,
  };
}

function sameStringSet(left: string[], right: string[]) {
  const leftSet = new Set(left.map((entry) => entry.trim()).filter(Boolean));
  const rightSet = new Set(right.map((entry) => entry.trim()).filter(Boolean));
  return leftSet.size === rightSet.size && [...leftSet].every((entry) => rightSet.has(entry));
}

function createYesNoQuestion(questionId: string, prompt: LocalisableText = "", required = true): QuestionnaireQuestionDraft {
  return {
    questionId,
    type: "yes_no",
    prompt,
    required,
    ballotGroup: null,
  };
}

function ballotSlotIndexForQuestion(_question: QuestionnaireQuestionDraft) {
  return 1;
}

function ballotSlotIdForIndex(slotIndex: number) {
  return `ballot-${Math.max(1, Math.floor(slotIndex))}`;
}

function withQuestionBallotSlot(
  question: QuestionnaireQuestionDraft,
  index: number,
  options?: { bumpVersion?: boolean; slotIndex?: number; version?: number },
): QuestionnaireQuestionDraft {
  const current = question.ballotSlot ?? null;
  const slotIndex = Number.isFinite(options?.slotIndex)
    ? Math.max(1, Math.floor(options?.slotIndex as number))
    : ballotSlotIndexForQuestion(question);
  const currentVersion = Number.isFinite(current?.version)
    ? Math.max(1, Math.floor(current?.version as number))
    : 1;
  const version = Number.isFinite(options?.version)
    ? Math.max(1, Math.floor(options?.version as number))
    : options?.bumpVersion ? currentVersion + 1 : currentVersion;
  return {
    ...question,
    ballotSlot: {
      slotId: ballotSlotIdForIndex(slotIndex),
      slotIndex,
      version,
    },
  };
}

function bumpQuestionBallotSlotVersion(question: QuestionnaireQuestionDraft): QuestionnaireQuestionDraft {
  return withQuestionBallotSlot(question, Math.max(0, (question.ballotSlot?.slotIndex ?? 1) - 1), { bumpVersion: true });
}

function alignQuestionBallotGroups(questions: QuestionnaireQuestionDraft[]) {
  const groupVersionByIndex = new Map<number, number>();
  questions.forEach((question, index) => {
    const slotIndex = ballotSlotIndexForQuestion(question);
    const version = Number.isFinite(question.ballotSlot?.version)
      ? Math.max(1, Math.floor(question.ballotSlot?.version as number))
      : 1;
    groupVersionByIndex.set(slotIndex, Math.max(groupVersionByIndex.get(slotIndex) ?? 1, version));
  });
  return questions.map((question, index) => {
    const slotIndex = ballotSlotIndexForQuestion(question);
    return withQuestionBallotSlot(question, index, {
      slotIndex,
      version: groupVersionByIndex.get(slotIndex) ?? 1,
    });
  });
}

function createMultipleChoiceQuestion(questionId: string, prompt: LocalisableText = "", required = true): QuestionnaireQuestionDraft {
  return {
    questionId,
    type: "multiple_choice",
    prompt,
    required,
    multiSelect: false,
    ballotGroup: null,
    options: [
      { optionId: "option_1", label: "Option 1" },
      { optionId: "option_2", label: "Option 2" },
    ],
  };
}

function createRankQuestion(questionId: string, prompt: LocalisableText = "", minimumRanked = 0): QuestionnaireQuestionDraft {
  return {
    questionId,
    type: "rank",
    prompt,
    required: minimumRanked > 0,
    minimumRanked,
    ballotGroup: null,
    options: [
      { optionId: "option_1", label: "Option 1" },
      { optionId: "option_2", label: "Option 2" },
    ],
  };
}

function createNextOption(options: Array<{ optionId: string }>) {
  const usedOptionIds = new Set(options.map((option) => option.optionId));
  let nextIndex = options.length + 1;
  while (usedOptionIds.has(`option_${nextIndex}`)) {
    nextIndex += 1;
  }
  return { optionId: `option_${nextIndex}`, label: `Option ${nextIndex}` };
}

function createFreeTextQuestion(questionId: string, prompt: LocalisableText = "", required = false): QuestionnaireQuestionDraft {
  return {
    questionId,
    type: "free_text",
    prompt,
    required,
    ballotGroup: null,
    maxLength: 500,
    encryptResponses: false,
  };
}

/* ------------------------------------------------------------------ */
/* Conditional question (showIf) helpers                               */

/**
 * Build a label for a question suitable for display in the dependency dropdown.
 * Uses the prompt if available, otherwise falls back to the questionId.
 */
function questionDependencyLabel(question: QuestionnaireQuestionDraft): string {
  const prompt = resolveLocalised(question.prompt, "en").trim();
  return prompt || question.questionId;
}

/**
 * Set or clear the showIf condition on a question draft.
 * When condition is null, removes the showIf (sets to null).
 */
function withShowIf(question: QuestionnaireQuestionDraft, condition: QuestionCondition | null): QuestionnaireQuestionDraft {
  return { ...question, showIf: condition };
}

/**
 * When the dependency question changes, build a default requiredAnswer
 * based on the dependency question's type.
 */
function defaultRequiredAnswerForQuestion(depQuestion: QuestionnaireQuestionDraft): QuestionCondition["requiredAnswer"] {
  if (depQuestion.type === "yes_no") {
    return { answerType: "yes_no", value: true };
  }
  if (depQuestion.type === "multiple_choice") {
    return { answerType: "multiple_choice", selectedOptionIds: depQuestion.options.slice(0, 1).map(option => option.optionId) };
  }
  // For other types (rank, free_text), default to yes_no as a fallback
  return { answerType: "yes_no", value: true };
}

function clearQuestionDraft(question: QuestionnaireQuestionDraft): QuestionnaireQuestionDraft {
  const requiredScope = questionRequiredScope(question);
  const resetSlot = (next: QuestionnaireQuestionDraft) => ({
    ...next,
    requiredScope,
    ballotGroup: requiredScope,
    ballotSlot: question.ballotSlot
      ? {
          ...question.ballotSlot,
          version: Math.max(1, Math.floor(question.ballotSlot.version)) + 1,
        }
      : null,
  });
  if (question.type === "multiple_choice") {
    return resetSlot(createMultipleChoiceQuestion(question.questionId, "", true));
  }
  if (question.type === "rank") {
    return resetSlot(createRankQuestion(question.questionId, "", 0));
  }
  if (question.type === "free_text") {
    return resetSlot(createFreeTextQuestion(question.questionId, "", true));
  }
  return resetSlot(createYesNoQuestion(question.questionId, "", true));
}

function deriveNextQuestionId(current: QuestionnaireQuestionDraft[]) {
  let maxIndex = 0;
  for (const entry of current) {
    const match = /^q(\d+)$/.exec(entry.questionId.trim());
    if (!match) {
      continue;
    }
    const parsed = Number.parseInt(match[1], 10);
    if (Number.isFinite(parsed) && parsed > maxIndex) {
      maxIndex = parsed;
    }
  }
  return `q${maxIndex + 1}`;
}

function isQuestionDraftValid(question: QuestionnaireQuestionDraft): boolean {
  if (!resolveLocalised(question.prompt, "en").trim()) {
    return false;
  }
  if (question.type === "multiple_choice") {
    if (question.options.length < 2) {
      return false;
    }
    return question.options.every((option) => resolveLocalised(option.label, "en").trim().length > 0);
  }
  if (question.type === "rank") {
    if (question.options.length < 2) {
      return false;
    }
    if (!Number.isFinite(question.minimumRanked) || question.minimumRanked < 0 || question.minimumRanked > question.options.length) {
      return false;
    }
    return question.options.every((option) => resolveLocalised(option.label, "en").trim().length > 0);
  }
  if (question.type === "free_text") {
    return Number.isFinite(question.maxLength) && question.maxLength > 0;
  }
  return true;
}

function nowUnix() {
  return Math.floor(Date.now() / 1000);
}

function normaliseCoordinatorIdentifier(value: string | null | undefined) {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) {
    return "";
  }
  if (trimmed.startsWith("npub1")) {
    return trimmed;
  }
  if (/^[0-9a-f]{64}$/i.test(trimmed)) {
    try {
      return nip19.npubEncode(trimmed.toLowerCase());
    } catch {
      return "";
    }
  }
  return trimmed;
}

function questionnaireDefinitionEventIsSignedByCoordinator(
  event: Pick<NostrEvent, "pubkey">,
  definition: QuestionnaireDefinition,
  coordinatorNpub: string,
) {
  const authorNpub = normaliseCoordinatorIdentifier(event.pubkey);
  const declaredCoordinatorNpub = normaliseCoordinatorIdentifier(definition.coordinatorPubkey);
  const expectedCoordinatorNpub = normaliseCoordinatorIdentifier(coordinatorNpub);
  if (!authorNpub || !declaredCoordinatorNpub || authorNpub !== declaredCoordinatorNpub) {
    return false;
  }
  return !expectedCoordinatorNpub || authorNpub === expectedCoordinatorNpub;
}

export async function checkQuestionnaireDefinitionCollision(input: {
  definition: QuestionnaireDefinition;
  coordinatorNpub: string;
  relays?: string[];
}) {
  const relays = getQuestionnaireReadRelays(input.relays, 3);
  if (relays.length === 0) {
    return { kind: "unavailable" as const };
  }
  const events = await Promise.race([
    queryQuestionnaireEvents(relays, {
      kinds: [QUESTIONNAIRE_DEFINITION_KIND],
      "#q": [input.definition.questionnaireId],
      limit: 100,
    }, { timeoutMs: QUESTIONNAIRE_DEFINITION_COLLISION_CHECK_TIMEOUT_MS }),
    new Promise<null>((resolve) => {
      globalThis.setTimeout(() => resolve(null), QUESTIONNAIRE_DEFINITION_COLLISION_CHECK_TIMEOUT_MS);
    }),
  ]).catch(() => null);
  if (!events) {
    return { kind: "unavailable" as const };
  }
  const expectedHash = questionnaireDefinitionEventHash(JSON.stringify(input.definition));
  const matchingDefinitions = events
    .map((event) => ({ event, definition: parseQuestionnaireDefinitionEvent(event) }))
    .filter((entry): entry is { event: NostrEvent; definition: QuestionnaireDefinition } => (
      entry.definition?.questionnaireId === input.definition.questionnaireId
    ));
  if (matchingDefinitions.length === 0) {
    return { kind: "none" as const };
  }
  const ownIdentical = matchingDefinitions.find((entry) => (
    questionnaireDefinitionEventIsSignedByCoordinator(entry.event, entry.definition, input.coordinatorNpub)
    && questionnaireDefinitionEventHash(entry.event.content) === expectedHash
  ));
  if (ownIdentical) {
    return { kind: "own_identical" as const, entry: ownIdentical };
  }
  return { kind: "collision" as const, entry: matchingDefinitions[0] };
}

let lastGeneratedQuestionnaireSecond = 0;

function generateQuestionnaireId() {
  const now = new Date();
  const currentSecond = Math.floor(now.getTime() / 1000);
  const generatedSecond = Math.max(currentSecond, lastGeneratedQuestionnaireSecond + 1);
  lastGeneratedQuestionnaireSecond = generatedSecond;
  const generatedAt = new Date(generatedSecond * 1000);
  const twoDigits = (value: number) => String(value).padStart(2, "0");
  return `${DEFAULT_QUESTIONNAIRE_ID_PREFIX}_${twoDigits(generatedAt.getFullYear() % 100)}${twoDigits(generatedAt.getMonth() + 1)}${twoDigits(generatedAt.getDate())}_${twoDigits(generatedAt.getHours())}${twoDigits(generatedAt.getMinutes())}${twoDigits(generatedAt.getSeconds())}`;
}

function generateVoterGroupId() {
  const randomPart = (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}${Math.random().toString(16).slice(2)}`)
    .replace(/-/g, "")
    .slice(0, 12);
  return `group_${randomPart}`;
}

function normaliseStoredVoterGroups(input: unknown): QuestionnaireVoterGroup[] {
  if (!Array.isArray(input)) {
    return [];
  }
  const seen = new Set<string>();
  return input.flatMap((entry) => {
    if (!entry || typeof entry !== "object") {
      return [];
    }
    const id = normaliseQuestionnaireBallotGroup((entry as { id?: unknown }).id);
    const label = typeof (entry as { label?: unknown }).label === "string"
      ? (entry as { label: string }).label.trim()
      : "";
    if (!id || !label || seen.has(id)) {
      return [];
    }
    seen.add(id);
    return [{ id, label }];
  }).slice(0, 100);
}

function readStoredQuestionnaireDraftId() {
  if (typeof window === "undefined") {
    return generateQuestionnaireId();
  }
  const stored = window.localStorage.getItem(buildSimpleNamespacedLocalStorageKey(QUESTIONNAIRE_DRAFT_ID_STORAGE_KEY))?.trim() ?? "";
  return stored || generateQuestionnaireId();
}

const QUESTIONNAIRE_DRAFT_DATA_STORAGE_KEY = "coordinator.questionnaire-draft-data.v1";
const WORKER_CREDENTIALS_STORAGE_KEY = "coordinator.worker-credentials.v1";

type StoredQuestionnaireDraft = {
  questionnaireId: string;
  title: LocalisableText;
  description: LocalisableText;
  closeTimerEnabled: boolean;
  closeAfterMinutes: string;
  closeTimerUnit?: CloseTimerUnit;
  questionnaireRelays?: string;
  voterGroups?: QuestionnaireVoterGroup[];
  questions: QuestionnaireQuestionDraft[];
  delegationMode?: "browser_only" | "delegated_worker";
  delegatedWorkerNpub?: string;
  delegatedWorkerControlRelays?: string;
  delegatedWorkerExpiryEnabled?: boolean;
  delegatedWorkerExpiryMinutes?: string;
  delegatedWorkerCapabilities?: WorkerCapability[];
  privateWorkerEnabled?: boolean;
  privateWorkerDmRelays?: string;
  privateWorkerBatchThreshold?: string;
  privateWorkerSubmissionDeadline?: string;
  generatedWorkerNsec?: string;
  generatedWorkerNpub?: string;
  generatedWorkerCoordinatorNpub?: string;
  generalInvitePowEnabled?: boolean;
  generalInvitePowDifficulty?: string;
};

const DEFAULT_WORKER_CONTROL_RELAYS = normalizeRelaysRust([
  "wss://vm-1734.lnvps.cloud/",
  "wss://relay.nostr.net",
  "wss://relay.nostr.info",
  "wss://relay.damus.io",
  "wss://relay.primal.net",
]);
const DEFAULT_WORKER_DM_RELAYS = normalizeRelaysRust(DEFAULT_NOSTR_DM_RELAYS);
const WORKER_DM_REJECTING_RELAYS = new Set([
  "wss://relay.nostr.info",
  "wss://nip17.com",
  "wss://relay.0xchat.com",
]);
const WORKER_DM_DISCOURAGED_RELAYS = new Set([
  "wss://relay.damus.io",
]);
const DEPRECATED_WORKER_RELAY_REPLACEMENTS = new Map<string, string>([
  [`wss://strfry.${"bitsbytom.com"}`, "wss://relay.nostr.net"],
  [`wss://nip17.${"tomdwyer.uk"}`, "wss://relay.nostr.net"],
  [`wss://offchain.${"pub"}`, "wss://relay.nostr.net"],
  ["wss://relay.nostr.band", "wss://relay.nostr.info"],
  ["wss://nostr.mom", "wss://relay.nostr.net"],
  ["wss://nostr.wine", "wss://relay.primal.net"],
  ["wss://eden.nostr.land", "wss://relay.nostr.net"],
  ["wss://purplepag.es", "wss://relay.nostr.info"],
  ["wss://relay.layer.systems", "wss://relay.nostr.net"],
  ["wss://nostr.bond", "wss://relay.nostr.net"],
  ["wss://auth.nostr1.com", "wss://relay.nostr.info"],
  ["wss://inbox.nostr.wine", "wss://relay.nostr.info"],
  ["wss://nostr-pub.wellorder.net", "wss://relay.nostr.net"],
]);
const CURRENTLY_IMPLEMENTED_WORKER_CAPABILITIES: WorkerCapability[] = [
  "issue_blind_tokens",
  "verify_public_submissions",
  "publish_submission_decisions",
  "close_questionnaire",
  "publish_result_summary",
  "queue_private_submissions",
  "report_private_progress",
  "release_submission_batches",
];
const DEFAULT_WORKER_CAPABILITIES = CURRENTLY_IMPLEMENTED_WORKER_CAPABILITIES.slice(0, 5);

function normaliseStoredQuestions(input: unknown): QuestionnaireQuestionDraft[] {
  if (!Array.isArray(input) || input.length === 0) {
    return [createYesNoQuestion("q1")];
  }
  const entries = input
    .filter((entry): entry is QuestionnaireQuestionDraft => (
      Boolean(entry)
      && typeof entry === "object"
      && typeof (entry as { questionId?: unknown }).questionId === "string"
      && typeof (entry as { type?: unknown }).type === "string"
      && (
        typeof (entry as { prompt?: unknown }).prompt === "string"
        || isLocalisedText((entry as { prompt?: unknown }).prompt)
      )
    ))
    .map((storedEntry) => {
      const entry = {
        ...storedEntry,
        prompt: translatedText(storedEntry.prompt, storedEntry.translations?.prompt),
        ...((storedEntry.type === "multiple_choice" || storedEntry.type === "rank") ? {
          options: Array.isArray(storedEntry.options)
            ? storedEntry.options.map((option) => ({ ...option, label: translatedText(option.label, option.translations?.label) }))
            : [],
        } : {}),
      } as QuestionnaireQuestionDraft;
      const withStoredGroup = (question: QuestionnaireQuestionDraft) => withNormalisedQuestionBallotGroup({
        ...question,
        ballotGroup: normaliseQuestionnaireBallotGroup(entry.requiredScope ?? entry.ballotGroup),
      });
      if (entry.type === "free_text") {
        return withStoredGroup({
          ...entry,
          maxLength: Number.isFinite(entry.maxLength) && entry.maxLength > 0
            ? Math.floor(entry.maxLength)
            : 500,
          encryptResponses: Boolean(entry.encryptResponses),
        });
      }
      if (entry.type !== "rank") {
        return withStoredGroup(entry);
      }
      if (!Array.isArray(entry.options) || entry.options.length < 2) {
        return withStoredGroup(createRankQuestion(entry.questionId, entry.prompt, 0));
      }
      const minimumRanked = Number.isFinite(entry.minimumRanked)
        ? Math.min(entry.options.length, Math.max(0, Math.floor(entry.minimumRanked)))
        : 0;
      return withStoredGroup({
        ...entry,
        minimumRanked,
        required: minimumRanked > 0,
      });
    });
  return entries.length > 0 ? alignQuestionBallotGroups(entries) : [createYesNoQuestion("q1")];
}

function sanitizeWorkerRelays(value: string) {
  const relays = value
    .split(/[\n,\s]+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
    .map((entry) => DEPRECATED_WORKER_RELAY_REPLACEMENTS.get(entry) ?? entry);
  return normalizeRelaysRust(relays);
}

function deriveWorkerDmRelays(workerRelays: string) {
  const relays = sanitizeWorkerRelays(workerRelays)
    .filter((relay) => !WORKER_DM_REJECTING_RELAYS.has(relay))
    .filter((relay) => !WORKER_DM_DISCOURAGED_RELAYS.has(relay));
  return normalizeRelaysRust([...DEFAULT_WORKER_DM_RELAYS, ...relays]);
}

function questionnaireSessionSortTimeMs(id: string, eventCreatedAtById?: Map<string, number>) {
  const summary = loadElectionSummary(id);
  const summaryTime = Date.parse(summary?.openedAt ?? summary?.closedAt ?? "");
  if (Number.isFinite(summaryTime)) {
    return summaryTime;
  }
  const eventCreatedAt = eventCreatedAtById?.get(id);
  if (Number.isFinite(eventCreatedAt)) {
    return Math.max(0, Math.floor(eventCreatedAt as number)) * 1000;
  }
  return null;
}

function sortQuestionnaireIdsBySessionOrder(ids: Iterable<string>, eventCreatedAtById?: Map<string, number>) {
  return [...ids].sort((left, right) => {
    const leftTime = questionnaireSessionSortTimeMs(left, eventCreatedAtById);
    const rightTime = questionnaireSessionSortTimeMs(right, eventCreatedAtById);
    if (leftTime !== null || rightTime !== null) {
      return (leftTime ?? Number.MAX_SAFE_INTEGER) - (rightTime ?? Number.MAX_SAFE_INTEGER);
    }
    return left.localeCompare(right);
  });
}

function deriveWorkerNpubFromNsec(value: string) {
  const secretKey = decodeNsec(value);
  return secretKey ? nip19.npubEncode(getPublicKey(secretKey)) : "";
}

function createWorkerCredentials() {
  const secretKey = generateSecretKey();
  return {
    nsec: nip19.nsecEncode(secretKey),
    npub: nip19.npubEncode(getPublicKey(secretKey)),
  };
}

function readStoredWorkerCredentials(coordinatorNpub: string) {
  if (typeof window === "undefined" || !coordinatorNpub) {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(buildSimpleNamespacedLocalStorageKey(WORKER_CREDENTIALS_STORAGE_KEY));
    const stored = JSON.parse(raw ?? "{}") as Record<string, { nsec?: unknown; npub?: unknown }>;
    const nsec = typeof stored[coordinatorNpub]?.nsec === "string" ? stored[coordinatorNpub].nsec.trim() : "";
    const npub = deriveWorkerNpubFromNsec(nsec);
    return npub && npub === stored[coordinatorNpub]?.npub ? { nsec, npub } : null;
  } catch {
    return null;
  }
}

function storeWorkerCredentials(coordinatorNpub: string, credentials: { nsec: string; npub: string }) {
  if (typeof window === "undefined" || !coordinatorNpub || !credentials.nsec || !credentials.npub) {
    return;
  }
  try {
    const key = buildSimpleNamespacedLocalStorageKey(WORKER_CREDENTIALS_STORAGE_KEY);
    const existing = JSON.parse(window.localStorage.getItem(key) ?? "{}") as Record<string, unknown>;
    window.localStorage.setItem(key, JSON.stringify({
      ...existing,
      [coordinatorNpub]: credentials,
    }));
  } catch {
    // The draft still retains the currently displayed credentials if storage is unavailable.
  }
}

function readStoredQuestionnaireDraft(): StoredQuestionnaireDraft {
  const fallbackId = readStoredQuestionnaireDraftId();
  if (typeof window === "undefined") {
    return {
      questionnaireId: fallbackId,
      title: "",
      description: "",
      closeTimerEnabled: false,
      closeAfterMinutes: QUESTIONNAIRE_TIMER_FALLBACK_MINUTES,
      questions: [createYesNoQuestion("q1")],
    };
  }
  try {
    const raw = window.localStorage.getItem(buildSimpleNamespacedLocalStorageKey(QUESTIONNAIRE_DRAFT_DATA_STORAGE_KEY));
    if (!raw) {
      return {
        questionnaireId: fallbackId,
        title: "",
        description: "",
        closeTimerEnabled: false,
        closeAfterMinutes: QUESTIONNAIRE_TIMER_FALLBACK_MINUTES,
        questions: [createYesNoQuestion("q1")],
      };
    }
    const parsed = JSON.parse(raw) as Partial<StoredQuestionnaireDraft>;
    const parsedGeneratedWorkerNsec = typeof parsed.generatedWorkerNsec === "string" ? parsed.generatedWorkerNsec.trim() : "";
    const generatedWorkerNpubFromNsec = parsedGeneratedWorkerNsec
      ? deriveWorkerNpubFromNsec(parsedGeneratedWorkerNsec)
      : "";
    const parsedGeneratedWorkerNpub = normaliseWorkerNpub(
      typeof parsed.generatedWorkerNpub === "string" ? parsed.generatedWorkerNpub : "",
    );
    return {
      questionnaireId: typeof parsed.questionnaireId === "string" && parsed.questionnaireId.trim()
        ? parsed.questionnaireId.trim()
        : fallbackId,
      title: toLocalisableText(typeof parsed.title === "string" ? parsed.title : isLocalisedText(parsed.title) ? parsed.title : ""),
      description: toLocalisableText(typeof parsed.description === "string" ? parsed.description : isLocalisedText(parsed.description) ? parsed.description : ""),
      closeTimerEnabled: parsed.closeTimerEnabled === true,
      closeAfterMinutes: typeof parsed.closeAfterMinutes === "string" && parsed.closeAfterMinutes.trim()
        ? parsed.closeAfterMinutes
        : QUESTIONNAIRE_TIMER_FALLBACK_MINUTES,
      closeTimerUnit: normaliseCloseTimerUnit(parsed.closeTimerUnit),
      questionnaireRelays: typeof parsed.questionnaireRelays === "string" ? parsed.questionnaireRelays : "",
      voterGroups: normaliseStoredVoterGroups(parsed.voterGroups),
      questions: normaliseStoredQuestions(parsed.questions),
      delegationMode: parsed.delegationMode === "delegated_worker" ? "delegated_worker" : "browser_only",
      delegatedWorkerNpub: typeof parsed.delegatedWorkerNpub === "string" ? parsed.delegatedWorkerNpub : "",
      delegatedWorkerControlRelays: typeof parsed.delegatedWorkerControlRelays === "string" ? parsed.delegatedWorkerControlRelays : "",
      delegatedWorkerExpiryEnabled: parsed.delegatedWorkerExpiryEnabled === true,
      delegatedWorkerExpiryMinutes: typeof parsed.delegatedWorkerExpiryMinutes === "string" ? parsed.delegatedWorkerExpiryMinutes : "",
      delegatedWorkerCapabilities: Array.isArray(parsed.delegatedWorkerCapabilities)
        ? parsed.delegatedWorkerCapabilities.filter((entry): entry is WorkerCapability => (
          CURRENTLY_IMPLEMENTED_WORKER_CAPABILITIES.includes(entry as WorkerCapability)
        ))
        : [...DEFAULT_WORKER_CAPABILITIES],
      privateWorkerEnabled: parsed.privateWorkerEnabled === true,
      privateWorkerDmRelays: typeof parsed.privateWorkerDmRelays === "string" ? parsed.privateWorkerDmRelays : DEFAULT_WORKER_DM_RELAYS.join(", "),
      privateWorkerBatchThreshold: typeof parsed.privateWorkerBatchThreshold === "string" ? parsed.privateWorkerBatchThreshold : "10",
      privateWorkerSubmissionDeadline: typeof parsed.privateWorkerSubmissionDeadline === "string" ? parsed.privateWorkerSubmissionDeadline : "",
      generatedWorkerNsec: generatedWorkerNpubFromNsec ? parsedGeneratedWorkerNsec : "",
      generatedWorkerNpub: generatedWorkerNpubFromNsec || parsedGeneratedWorkerNpub,
      generatedWorkerCoordinatorNpub: normaliseWorkerNpub(
        typeof parsed.generatedWorkerCoordinatorNpub === "string" ? parsed.generatedWorkerCoordinatorNpub : "",
      ),
      generalInvitePowEnabled: parsed.generalInvitePowEnabled === true,
      generalInvitePowDifficulty: typeof parsed.generalInvitePowDifficulty === "string" ? parsed.generalInvitePowDifficulty : "8",
    };
  } catch {
    return {
      questionnaireId: fallbackId,
      title: "",
      description: "",
      closeTimerEnabled: false,
      closeAfterMinutes: QUESTIONNAIRE_TIMER_FALLBACK_MINUTES,
      questions: [createYesNoQuestion("q1")],
    };
  }
}

export function readStoredQuestionnaireRelayInput() {
  return readStoredQuestionnaireDraft().questionnaireRelays ?? "";
}

export function writeStoredQuestionnaireRelayInput(value: string) {
  if (typeof window === "undefined") {
    return;
  }
  const snapshot: StoredQuestionnaireDraft = {
    ...readStoredQuestionnaireDraft(),
    questionnaireRelays: value,
  };
  window.localStorage.setItem(
    buildSimpleNamespacedLocalStorageKey(QUESTIONNAIRE_DRAFT_DATA_STORAGE_KEY),
    JSON.stringify(snapshot),
  );
}

export function resetStoredQuestionnaireDraftId() {
  const nextId = generateQuestionnaireId();
  if (typeof window === "undefined") {
    return nextId;
  }
  window.localStorage.setItem(buildSimpleNamespacedLocalStorageKey(QUESTIONNAIRE_DRAFT_ID_STORAGE_KEY), nextId);
  const snapshot: StoredQuestionnaireDraft = {
    ...readStoredQuestionnaireDraft(),
    questionnaireId: nextId,
    delegationMode: "browser_only",
    delegatedWorkerNpub: "",
    delegatedWorkerControlRelays: "",
    delegatedWorkerExpiryEnabled: false,
    delegatedWorkerExpiryMinutes: "",
    privateWorkerEnabled: false,
    generatedWorkerNsec: "",
    generatedWorkerNpub: "",
    generatedWorkerCoordinatorNpub: "",
  };
  window.localStorage.setItem(
    buildSimpleNamespacedLocalStorageKey(QUESTIONNAIRE_DRAFT_DATA_STORAGE_KEY),
    JSON.stringify(snapshot),
  );
  return nextId;
}

type StoredIssuerSettings = {
  questionnaireId?: string;
  delegationMode: "browser_only" | "delegated_worker";
  delegatedWorkerNpub?: string;
  delegatedWorkerControlRelays?: string;
  delegatedWorkerExpiryEnabled?: boolean;
  delegatedWorkerExpiryMinutes?: string;
  delegatedWorkerCapabilities?: WorkerCapability[];
};

/**
 * Persist operational issuer settings into the questionnaire draft even when
 * the questionnaire definition is already published. Each coordinator step is
 * a separate panel instance, so the draft is the only value they share.
 */
export function writeStoredIssuerSettings(input: StoredIssuerSettings) {
  if (typeof window === "undefined") {
    return;
  }
  const storageKey = buildSimpleNamespacedLocalStorageKey(QUESTIONNAIRE_DRAFT_DATA_STORAGE_KEY);
  let existing: Record<string, unknown> = {};
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (raw) {
      existing = JSON.parse(raw) as Record<string, unknown>;
    }
  } catch {
    existing = {};
  }
  const draftQuestionnaireId = typeof existing.questionnaireId === "string" && existing.questionnaireId.trim()
    ? existing.questionnaireId.trim()
    : readStoredQuestionnaireDraftId();
  const next = {
    ...existing,
    questionnaireId: input.questionnaireId?.trim() || draftQuestionnaireId,
    delegationMode: input.delegationMode,
    delegatedWorkerNpub: input.delegatedWorkerNpub ?? "",
    delegatedWorkerControlRelays: input.delegatedWorkerControlRelays ?? "",
    delegatedWorkerExpiryEnabled: input.delegatedWorkerExpiryEnabled ?? false,
    delegatedWorkerExpiryMinutes: input.delegatedWorkerExpiryMinutes ?? "",
    delegatedWorkerCapabilities: input.delegatedWorkerCapabilities ?? [...DEFAULT_WORKER_CAPABILITIES],
  };
  window.localStorage.setItem(storageKey, JSON.stringify(next));
}

/**
 * Clear the active issuer for an election: Browser only in the per-election
 * delegation store, the draft and the local election summary. Used by the
 * Guardian reset action and by the delivery readiness recovery button.
 */
export function storeBrowserOnlyIssuer(input: {
  electionId: string;
  revocation?: WorkerDelegationRevocation | null;
}) {
  const electionId = input.electionId.trim();
  if (!electionId) {
    return;
  }
  const existing = loadStoredWorkerDelegation(electionId);
  // The delegation store keeps an active certificate unless a matching
  // revocation is supplied. Synthesise one for a local reset so the stale
  // Guardian cannot win the next mount.
  const revocation = input.revocation ?? (existing?.activeDelegation
    ? createWorkerDelegationRevocation({
      delegationId: existing.activeDelegation.delegationId,
      electionId,
      coordinatorNpub: existing.activeDelegation.coordinatorNpub,
      workerNpub: existing.activeDelegation.workerNpub,
      reason: "revoked_by_coordinator",
    })
    : null);
  writeStoredIssuerSettings({ questionnaireId: electionId, delegationMode: "browser_only" });
  upsertStoredWorkerDelegation({
    electionId,
    mode: "browser_only",
    activeDelegation: null,
    lastRevocation: revocation,
    lastUpdatedAt: new Date().toISOString(),
  });
  const existingSummary = loadElectionSummary(electionId);
  if (existingSummary) {
    upsertElectionSummary({
      ...existingSummary,
      issueBlindTokensWorker: null,
    });
  }
}

function formatUnixTimestamp(timestampSeconds?: number | null) {
  if (!timestampSeconds || !Number.isFinite(timestampSeconds)) {
    return "Not set";
  }
  return new Date(timestampSeconds * 1000).toLocaleString();
}

function formatQuestionnaireMetadataState(state: QuestionnaireStateValue | null, hasDefinition: boolean) {
  if (!hasDefinition || state === "draft") {
    return "Draft";
  }
  if (state === "open") {
    return "Open";
  }
  if (state === "closed") {
    return "Closed";
  }
  if (state === "results_published") {
    return "Counted";
  }
  return "Published";
}

function questionnaireStateFromElectionSummaryState(state: string | null | undefined): QuestionnaireStateValue | null {
  if (state === "open" || state === "published") {
    return "open";
  }
  if (state === "closed") {
    return "closed";
  }
  if (state === "counted") {
    return "results_published";
  }
  return null;
}

function electionSummaryStateFromQuestionnaireState(state: QuestionnaireStateValue | null): ElectionSummary["state"] | null {
  if (state === "results_published") {
    return "counted";
  }
  if (state === "draft" || state === "open" || state === "closed") {
    return state;
  }
  return null;
}

function unixTimestampToIso(timestampSeconds?: number | null) {
  return timestampSeconds && Number.isFinite(timestampSeconds)
    ? new Date(timestampSeconds * 1000).toISOString()
    : null;
}

function calculateCoordinatorResponseFetchLimit(...counts: Array<number | null | undefined>) {
  const expectedCount = Math.max(
    0,
    ...counts
      .map((count) => Number(count ?? 0))
      .filter((count) => Number.isFinite(count) && count > 0),
  );
  if (expectedCount <= 0) {
    return COORDINATOR_RESPONSE_FETCH_DEFAULT_LIMIT;
  }
  const headroom = Math.max(50, Math.ceil(expectedCount * 0.1));
  return Math.max(COORDINATOR_RESPONSE_FETCH_DEFAULT_LIMIT, expectedCount + headroom);
}

function definitionBelongsToCoordinator(definition: QuestionnaireDefinition | null, coordinatorNpub: string) {
  if (!definition) {
    return false;
  }
  const expectedCoordinator = normaliseCoordinatorIdentifier(coordinatorNpub);
  if (!expectedCoordinator) {
    return true;
  }
  return normaliseCoordinatorIdentifier(definition.coordinatorPubkey) === expectedCoordinator;
}

function localSummaryBelongsToCoordinator(input: {
  summary: ElectionSummary;
  coordinatorNpub: string;
  cachedDefinition: QuestionnaireDefinition | null;
}) {
  const summaryCoordinatorNpub = normaliseCoordinatorIdentifier(input.summary.coordinatorNpub);
  const coordinatorFilter = normaliseCoordinatorIdentifier(input.coordinatorNpub);
  if (!summaryCoordinatorNpub || !coordinatorFilter || summaryCoordinatorNpub !== coordinatorFilter) {
    return false;
  }
  if (input.cachedDefinition) {
    return definitionBelongsToCoordinator(input.cachedDefinition, input.coordinatorNpub);
  }
  return Boolean(input.summary.electionId.trim());
}

function formatQuestionnaireRelayInputFromDefinition(definition: QuestionnaireDefinition) {
  return normalizeQuestionnaireRelays(definition.questionnaireRelays ?? []).join(", ");
}

function formatClosingClosedLabel(input: {
  latestDefinition: QuestionnaireDefinition | null;
  latestState: QuestionnaireStateValue | null;
  latestStateCreatedAt: number | null;
}) {
  const isClosed = input.latestState === "closed" || input.latestState === "results_published";
  if (!input.latestDefinition?.closeAt || !Number.isFinite(input.latestDefinition.closeAt)) {
    return isClosed ? "Closed" : "No closing time";
  }
  const closeDurationSeconds = definitionCloseDurationSeconds(input.latestDefinition);
  const hasScheduledClose = closeDurationSeconds < QUESTIONNAIRE_TIMER_DISABLED_CLOSE_SECONDS;
  if (!hasScheduledClose) {
    if (!isClosed) {
      return "No closing time";
    }
    if (input.latestStateCreatedAt && Number.isFinite(input.latestStateCreatedAt)) {
      return formatUnixTimestamp(input.latestStateCreatedAt);
    }
    return "Closed";
  }
  const scheduledCloseAtLabel = formatUnixTimestamp(input.latestDefinition.closeAt);
  if (isClosed) {
    if (input.latestStateCreatedAt && Number.isFinite(input.latestStateCreatedAt)) {
      return formatUnixTimestamp(input.latestStateCreatedAt);
    }
    return scheduledCloseAtLabel;
  }
  const nowUnix = Math.floor(Date.now() / 1000);
  if (input.latestState === "open" && input.latestDefinition.closeAt <= nowUnix) {
    return `Past due (${scheduledCloseAtLabel})`;
  }
  return scheduledCloseAtLabel;
}

function downloadJsonFile(filename: string, payload: unknown) {
  if (typeof window === "undefined") {
    return;
  }
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
  const url = window.URL.createObjectURL(blob);
  const anchor = window.document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  window.document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.URL.revokeObjectURL(url);
}

function escapeForDoubleQuotedBash(value: string) {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\$/g, "\\$")
    .replace(/`/g, "\\`");
}

function escapeForPowerShellSingleQuotedString(value: string) {
  return value.replace(/'/g, "''");
}

type WorkerLauncherTarget = {
  sha256?: string;
  minimumVersion?: string;
  assetFilename: string;
  assetUrl: string;
  binaryFilename: string;
  legacyBinaryFilename?: string;
  shell: "bash" | "powershell";
};

type WorkerLauncherTargetKey = "linuxX64" | "linuxArm64" | "linuxArmv7" | "windowsX64" | "macosArm64";

const WORKER_LAUNCHER_TARGET_OPTIONS: Array<{ key: WorkerLauncherTargetKey; label: string }> = [
  { key: "linuxX64", label: "Linux x64" },
  { key: "linuxArm64", label: "Linux arm64" },
  { key: "linuxArmv7", label: "Linux armv7" },
  { key: "windowsX64", label: "Windows x64" },
  { key: "macosArm64", label: "macOS Apple Silicon" },
];
const WORKER_DEFAULT_RUST_LOG = "info,auditable_voting_worker=debug,nostr_relay_pool=info,nostr_sdk=info,nostr=info,tungstenite=info,tokio_tungstenite=info";
const WORKER_DEFAULT_POLL_SECONDS = "5";
const WORKER_HEARTBEAT_SECONDS = "10";
const WORKER_MINIMUM_VERSION = "0.1.52";
const GUARDIAN_LINUX_SHA256 = "12859da437957b80bb3b8da306608db580b626c9d8b6e251be35d27a0f7c4b60";
const GUARDIAN_LINUX_URL = `https://blossom.nsite.run/${GUARDIAN_LINUX_SHA256}`;
const WORKER_AUTO_CONFIRM_HEARTBEAT_MAX_AGE_MS = 2 * 60 * 1000;

function buildWorkerDirectCommand(input: {
  target: WorkerLauncherTarget;
  coordinatorNpub: string;
  workerNsec: string;
  workerRelays: string;
  dmRelays: string[];
}) {
  const coordinatorNpub = input.coordinatorNpub.trim() || "npub1...";
  const workerNsec = input.workerNsec.trim() || "nsec1...";
  const workerNpub = deriveWorkerNpubFromNsec(workerNsec) || "npub1worker";
  const workerRelays = sanitizeWorkerRelays(input.workerRelays).join(",");
  const workerDmRelays = input.dmRelays.join(",");

  if (input.target.shell === "powershell") {
    const legacyBinaryFilename = input.target.legacyBinaryFilename?.trim();
    const escapedBinaryFilename = escapeForPowerShellSingleQuotedString(input.target.binaryFilename);
    return [
      `Invoke-WebRequest -Uri '${escapeForPowerShellSingleQuotedString(input.target.assetUrl)}' -OutFile '${escapeForPowerShellSingleQuotedString(input.target.assetFilename)}'`,
      `Expand-Archive -Path '${escapeForPowerShellSingleQuotedString(input.target.assetFilename)}' -DestinationPath '.' -Force`,
      `$env:RUST_LOG='${WORKER_DEFAULT_RUST_LOG}'`,
      `$env:WORKER_NSEC='${escapeForPowerShellSingleQuotedString(workerNsec)}'`,
      `$env:COORDINATOR_NPUB='${escapeForPowerShellSingleQuotedString(coordinatorNpub)}'`,
      `$env:WORKER_RELAYS='${escapeForPowerShellSingleQuotedString(workerRelays)}'`,
      `$env:WORKER_DM_RELAYS='${escapeForPowerShellSingleQuotedString(workerDmRelays)}'`,
      `$env:WORKER_HEARTBEAT_SECONDS='${WORKER_HEARTBEAT_SECONDS}'`,
      `$env:WORKER_POLL_SECONDS='${WORKER_DEFAULT_POLL_SECONDS}'`,
      `if ($env:AUDITABLE_VOTING_WORKER_STATE_DIR) { $env:WORKER_STATE_DIR=$env:AUDITABLE_VOTING_WORKER_STATE_DIR } else { $env:WORKER_STATE_DIR='.worker-state\\${escapeForPowerShellSingleQuotedString(coordinatorNpub)}\\${escapeForPowerShellSingleQuotedString(workerNpub)}' }`,
      "New-Item -ItemType Directory -Force -Path $env:WORKER_STATE_DIR | Out-Null",
      "$ExecutablePath = $null",
      `if (Test-Path '.\\${escapedBinaryFilename}') {`,
      `  $ExecutablePath = '.\\${escapedBinaryFilename}'`,
      ...(legacyBinaryFilename
        ? [
            `} elseif (Test-Path '.\\${escapeForPowerShellSingleQuotedString(legacyBinaryFilename)}') {`,
            `  $ExecutablePath = '.\\${escapeForPowerShellSingleQuotedString(legacyBinaryFilename)}'`,
          ]
        : []),
      "} elseif ($ExecutablePath -eq $null) {",
      "  throw 'Audit proxy executable not found after extraction.'",
      "}",
      "",
      `$RequiredVersion = [version]'${WORKER_MINIMUM_VERSION}'`,
      "$VersionOutput = try { & $ExecutablePath --version } catch { $null }",
      "$ParsedVersion = ($VersionOutput -split '\\s+')[1]",
      "if (-not $ParsedVersion) { throw 'Unable to determine audit proxy version.' }",
      "if ([version]$ParsedVersion -lt $RequiredVersion) {",
      `  throw \"Audit proxy version $ParsedVersion is below minimum $RequiredVersion. Download from ${input.target.assetUrl} before continuing.\"`,
      "}",
      "",
      'Write-Host "Starting Guardian $ParsedVersion. Keep this running. Check setup in the Guardian tab."',
      "& $ExecutablePath",
    ].join("\n");
  }

  const legacyBinaryFilename = input.target.legacyBinaryFilename?.trim() ?? "";
  const escapedBinaryFilename = escapeForDoubleQuotedBash(input.target.binaryFilename);
  const escapedLegacyBinaryFilename = legacyBinaryFilename
    ? escapeForDoubleQuotedBash(legacyBinaryFilename)
    : "";
  const escapedWorkerNsec = escapeForDoubleQuotedBash(workerNsec);
  const escapedWorkerNpub = escapeForDoubleQuotedBash(workerNpub);
  const escapedCoordinatorNpub = escapeForDoubleQuotedBash(coordinatorNpub);
  const escapedWorkerRelays = escapeForDoubleQuotedBash(workerRelays);
  const escapedWorkerDmRelays = escapeForDoubleQuotedBash(workerDmRelays);
  return [
    "(",
    "  umask 077",
    '  if [ -n "${AUDITABLE_VOTING_WORKER_BINARY:-}" ]; then',
    '    AUDIT_PROXY_BINARY="$AUDITABLE_VOTING_WORKER_BINARY"',
    '    if [ ! -x "$AUDIT_PROXY_BINARY" ]; then echo "Guardian binary not executable." >&2; exit 1; fi',
    '  else',
    `    curl -L --fail "${escapeForDoubleQuotedBash(input.target.assetUrl)}" -o "${escapeForDoubleQuotedBash(input.target.assetFilename)}" || exit 1`,
    ...(input.target.sha256 ? [
      `    echo "${input.target.sha256}  ${escapeForDoubleQuotedBash(input.target.assetFilename)}" | sha256sum -c - || exit 1`,
    ] : []),
    `    tar -xzf "${escapeForDoubleQuotedBash(input.target.assetFilename)}" || exit 1`,
    `    chmod +x "./${escapedBinaryFilename}" || true`,
    legacyBinaryFilename ? `    if [ -e "./${escapedLegacyBinaryFilename}" ]; then chmod +x "./${escapedLegacyBinaryFilename}"; fi` : "",
    "",
    `    if [ -x "./${escapedBinaryFilename}" ]; then`,
    `      AUDIT_PROXY_BINARY="./${escapedBinaryFilename}"`,
    ...(legacyBinaryFilename
      ? [
          `    elif [ -x "./${escapedLegacyBinaryFilename}" ]; then`,
          `      AUDIT_PROXY_BINARY="./${escapedLegacyBinaryFilename}"`,
        ]
      : []),
    "    else",
    "      echo 'Audit proxy executable not found after extraction.' >&2",
    "      exit 1",
    "    fi",
    "",
    '  fi',
    `  WORKER_MINIMUM_VERSION="${input.target.minimumVersion ?? WORKER_MINIMUM_VERSION}"`,
    '  WORKER_VERSION="$("$AUDIT_PROXY_BINARY" --version | awk \'{print $2}\')" || exit 1',
    "  if [ -z \"$WORKER_VERSION\" ]; then",
    '    echo "Unable to determine audit proxy version." >&2',
    "    exit 1",
    "  fi",
    "  if ! echo \"$WORKER_VERSION\" | grep -Eq \"^[0-9]+\\.[0-9]+\\.[0-9]+$\"; then",
    '    echo "Unexpected audit proxy version format: $WORKER_VERSION" >&2',
    "    exit 1",
    "  fi",
    '  WORKER_VERSION_VALUE="$(echo "$WORKER_VERSION" | awk -F. \'{printf "%d%03d%03d", $1, $2, $3}\')"',
    '  WORKER_MINIMUM_VERSION_VALUE="$(echo "$WORKER_MINIMUM_VERSION" | awk -F. \'{printf "%d%03d%03d", $1, $2, $3}\')"',
    "  if [ \"$WORKER_VERSION_VALUE\" -lt \"$WORKER_MINIMUM_VERSION_VALUE\" ]; then",
    `    echo "Audit proxy version $WORKER_VERSION is below minimum $WORKER_MINIMUM_VERSION. Download from ${input.target.assetUrl} before continuing." >&2`,
    "    exit 1",
    "  fi",
    "",
    `  export RUST_LOG="${WORKER_DEFAULT_RUST_LOG}"`,
    `  export WORKER_NSEC="${escapedWorkerNsec}"`,
    `  export COORDINATOR_NPUB="${escapedCoordinatorNpub}"`,
    `  export WORKER_RELAYS="${escapedWorkerRelays}"`,
    `  export WORKER_DM_RELAYS="${escapedWorkerDmRelays}"`,
    `  export WORKER_HEARTBEAT_SECONDS="${WORKER_HEARTBEAT_SECONDS}"`,
    `  export WORKER_POLL_SECONDS="${WORKER_DEFAULT_POLL_SECONDS}"`,
    `  export WORKER_STATE_DIR="\${AUDITABLE_VOTING_WORKER_STATE_DIR:-./.worker-state/${escapedCoordinatorNpub}/${escapedWorkerNpub}}"`,
    '  mkdir -p "$WORKER_STATE_DIR" || exit 1',
    '  echo "Guardian version: $WORKER_VERSION"',
    '  echo "Starting Guardian. Keep this running. Check setup in the Guardian tab."',
    '  "$AUDIT_PROXY_BINARY"',
    ")",
  ].join("\n");
}

function parseQuestionnaireIdFromResponseEvent(event: Pick<NostrEvent, "content" | "kind"> & { tags?: string[][] }): string | null {
  const tagMatch = Array.isArray(event.tags)
    ? event.tags.find((tag) => Array.isArray(tag) && tag[0] === "questionnaire-id" && typeof tag[1] === "string")
    : null;
  if (tagMatch?.[1]?.trim()) {
    return tagMatch[1].trim();
  }
  try {
    const parsed = JSON.parse(event.content) as { questionnaireId?: string };
    return typeof parsed.questionnaireId === "string" ? parsed.questionnaireId : null;
  } catch {
    return null;
  }
}

function toRejectedReasonFromDecision(reason: string) {
  if (reason === "questionnaire_closed") {
    return "questionnaire_closed" as const;
  }
  if (reason === "invalid_token_proof") {
    return "invalid_payload_shape" as const;
  }
  if (reason === "invalid_payload_shape") {
    return "invalid_payload_shape" as const;
  }
  if (reason === "duplicate_nullifier") {
    return "duplicate_response" as const;
  }
  return "invalid_payload_shape" as const;
}

function toHexPubkey(value: string) {
  const trimmed = value.trim();
  if (trimmed.startsWith("npub1")) {
    const decoded = nip19.decode(trimmed);
    if (decoded.type === "npub") {
      return decoded.data as string;
    }
  }
  return trimmed;
}

function decryptCoordinatorFreeText(input: {
  text: string;
  authorPubkey: string;
  coordinatorNsec: string;
}) {
  const trimmed = input.text.trim();
  if (!trimmed.startsWith("enc:nip44v2:")) {
    return trimmed;
  }
  const ciphertext = trimmed.slice("enc:nip44v2:".length);
  if (!ciphertext) {
    return "(encrypted text unavailable)";
  }
  const coordinatorSecretKey = decodeNsec(input.coordinatorNsec);
  if (!coordinatorSecretKey) {
    return "(encrypted text unavailable)";
  }
  try {
    const authorHex = toHexPubkey(input.authorPubkey);
    const conversationKey = nip44.v2.utils.getConversationKey(coordinatorSecretKey, authorHex);
    const plaintext = nip44.v2.decrypt(ciphertext, conversationKey);
    return plaintext.trim() || "(empty)";
  } catch {
    return "(encrypted text unavailable)";
  }
}

function hasEncryptedFreeTextAnswer(answers: QuestionnaireResponseAnswer[] | undefined) {
  return (answers ?? []).some((answer) => (
    answer.answerType === "free_text"
    && answer.text.trim().startsWith("enc:nip44v2:")
  ));
}

function resolveBlindResponseAnswersForCoordinator(input: {
  entry: QuestionnaireBlindResponseEntry;
  coordinatorNsec: string;
}) {
  const rawAnswers = input.entry.response.answers;
  const needsDecrypt = Boolean(input.entry.response.encryptedPayload) || hasEncryptedFreeTextAnswer(rawAnswers);
  if (input.coordinatorNsec.trim() && needsDecrypt) {
    try {
      const decrypted = decryptQuestionnaireBlindResponseAnswers({
        coordinatorNsec: input.coordinatorNsec,
        eventPubkey: input.entry.event.pubkey,
        response: input.entry.response,
      });
      return {
        answers: decrypted.answers,
        decryptedAnswerQuestionIds: deriveCoordinatorDecryptedAnswerQuestionIds({
          encryptedPayloadDecrypted: decrypted.encryptedPayloadDecrypted,
          decryptedAnswers: decrypted.answers,
          originalAnswers: rawAnswers,
        }),
      };
    } catch {
      return {
        answers: rawAnswers ?? [],
        decryptedAnswerQuestionIds: [],
      };
    }
  }
  return {
    answers: rawAnswers ?? [],
    decryptedAnswerQuestionIds: [],
  };
}

function deriveCoordinatorDecryptedAnswerQuestionIds(input: {
  encryptedPayloadDecrypted: boolean;
  decryptedAnswers: QuestionnaireResponseAnswer[];
  originalAnswers: QuestionnaireResponseAnswer[] | undefined;
}) {
  const questionIds = new Set<string>();
  if (input.encryptedPayloadDecrypted) {
    for (const answer of input.decryptedAnswers) {
      questionIds.add(answer.questionId);
    }
  }
  for (const answer of input.originalAnswers ?? []) {
    if (
      answer.answerType === "free_text"
      && answer.text.trim().startsWith("enc:nip44v2:")
    ) {
      questionIds.add(answer.questionId);
    }
  }
  return [...questionIds];
}

function publicBlindResponseToAcceptedResponse(input: {
  entry: QuestionnaireBlindResponseEntry;
  coordinatorNsec: string;
  coordinatorNpub: string;
}): QuestionnaireAcceptedResponse {
  const submittedAt = Number.isFinite(input.entry.response.submittedAt)
    ? input.entry.response.submittedAt
    : input.entry.event.created_at ?? nowUnix();
  const resolvedAnswers = resolveBlindResponseAnswersForCoordinator({
    entry: input.entry,
    coordinatorNsec: input.coordinatorNsec,
  });
  return {
    eventId: input.entry.event.id,
    authorPubkey: input.entry.response.authorPubkey,
    tokenCommitment: input.entry.response.tokenProof.tokenCommitment,
    envelope: {
      schemaVersion: 1,
      eventType: "questionnaire_response_private",
      questionnaireId: input.entry.response.questionnaireId,
      responseId: input.entry.response.responseId,
      createdAt: submittedAt,
      authorPubkey: input.entry.response.authorPubkey,
      ciphertextScheme: "nip44v2",
      ciphertextRecipient: input.coordinatorNpub.trim() || "public_blind_response",
      ciphertext: input.entry.response.encryptedPayload ?? "public_blind_response",
      payloadHash: input.entry.response.payloadHash ?? input.entry.response.tokenProof.tokenCommitment,
    },
    payload: {
      schemaVersion: 1,
      kind: "questionnaire_response_payload",
      questionnaireId: input.entry.response.questionnaireId,
      responseId: input.entry.response.responseId,
      submittedAt,
      answers: resolvedAnswers.answers,
    },
    decryptedAnswerQuestionIds: resolvedAnswers.decryptedAnswerQuestionIds,
  };
}

function provisionalEntriesToDashboardDetails(
  entries: QuestionnaireProvisionalResponseEntry[],
): QuestionnaireResultsDashboardResponseDetail[] {
  const byKey = new Map<string, QuestionnaireResultsDashboardResponseDetail>();
  for (const entry of entries) {
    const questionIds = [...new Set(entry.response.questionIds.map((questionId) => questionId.trim()).filter(Boolean))]
      .sort()
      .join(",");
    const detail: QuestionnaireResultsDashboardResponseDetail = {
      event: entry.event,
      accepted: true,
      rejectionReason: null,
      includedInLatestPublish: false,
      decryptedAnswerQuestionIds: entry.response.questionIds,
      response: {
        responseId: entry.response.responseId,
        authorPubkey: entry.response.authorPubkey,
        submittedAt: entry.response.submittedAt,
        answers: entry.response.answers,
      },
    };
    const key = `${entry.response.authorPubkey}:${questionIds || entry.response.responseId}`;
    const existing = byKey.get(key);
    if (!existing || Number(detail.event.created_at ?? detail.response.submittedAt ?? 0) >= Number(existing.event.created_at ?? existing.response.submittedAt ?? 0)) {
      byKey.set(key, detail);
    }
  }
  return [...byKey.values()].sort((left, right) => Number(right.event.created_at ?? 0) - Number(left.event.created_at ?? 0));
}

function publishedResponseRefToAcceptedResponse(input: {
  questionnaireId: string;
  ref: QuestionnairePublishedResponseRef;
  coordinatorNpub: string;
}): QuestionnaireAcceptedResponse | null {
  const responseId = input.ref.responseId.trim();
  if (!input.ref.accepted || !responseId) {
    return null;
  }
  const submittedAt = Number.isFinite(input.ref.submittedAt)
    ? Number(input.ref.submittedAt)
    : nowUnix();
  return {
    eventId: `summary:${input.questionnaireId}:${responseId}`,
    authorPubkey: input.ref.authorPubkey,
    envelope: {
      schemaVersion: 1,
      eventType: "questionnaire_response_private",
      questionnaireId: input.questionnaireId,
      responseId,
      createdAt: submittedAt,
      authorPubkey: input.ref.authorPubkey,
      ciphertextScheme: "nip44v2",
      ciphertextRecipient: input.coordinatorNpub.trim() || "summary_reference",
      ciphertext: "summary_reference",
      payloadHash: `summary:${responseId}`,
    },
    payload: {
      schemaVersion: 1,
      kind: "questionnaire_response_payload",
      questionnaireId: input.questionnaireId,
      responseId,
      submittedAt,
      answers: input.ref.answers ?? [],
    },
  };
}

function mergeAcceptedResponsesForCoordinator(responses: QuestionnaireAcceptedResponse[]) {
  const byKey = new Map<string, QuestionnaireAcceptedResponse>();
  for (const response of responses) {
    const key = response.payload.responseId.trim() || response.eventId;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, response);
      continue;
    }
    const existingAnswerCount = existing.payload.answers.length;
    const nextAnswerCount = response.payload.answers.length;
    if (nextAnswerCount > existingAnswerCount) {
      byKey.set(key, response);
      continue;
    }
    const existingEncryptedAnswerCount = countEncryptedFreeTextAnswers(existing);
    const nextEncryptedAnswerCount = countEncryptedFreeTextAnswers(response);
    if (
      nextAnswerCount === existingAnswerCount
      && nextEncryptedAnswerCount < existingEncryptedAnswerCount
    ) {
      byKey.set(key, response);
      continue;
    }
    const existingSynthetic = existing.eventId.startsWith("summary:");
    const nextSynthetic = response.eventId.startsWith("summary:");
    if (existingSynthetic && !nextSynthetic) {
      byKey.set(key, response);
    }
  }
  return [...byKey.values()].sort((left, right) => left.payload.submittedAt - right.payload.submittedAt);
}

function countEncryptedFreeTextAnswers(response: QuestionnaireAcceptedResponse) {
  return response.payload.answers.filter((answer) => (
    answer.answerType === "free_text"
    && answer.text.trim().startsWith("enc:nip44v2:")
  )).length;
}

function deriveAcceptedResponseDecryptedAnswerQuestionIds(response: QuestionnaireAcceptedResponse) {
  if (response.decryptedAnswerQuestionIds?.length) {
    return response.decryptedAnswerQuestionIds;
  }
  const ciphertext = response.envelope.ciphertext.trim();
  const isSyntheticPublicReference = ciphertext === "public_blind_response" || ciphertext === "summary_reference";
  if (!isSyntheticPublicReference && response.payload.answers.length > 0) {
    return response.payload.answers.map((answer) => answer.questionId);
  }
  return [];
}

function buildDefinition(input: {
  questionnaireId: string;
  coordinatorPubkey: string;
  title: LocalisableText;
  description: LocalisableText;
  closeAfterMinutes?: number;
  questionnaireRelays?: string[];
  voterGroups?: QuestionnaireVoterGroup[];
  questions: QuestionnaireQuestionDraft[];
  blindSigningPublicKey?: QuestionnaireBlindPublicKey | null;
  generalInvitePowDifficulty?: number;
  privateWorker?: QuestionnairePrivateWorker;
}): QuestionnaireDefinition {
  const createdAt = nowUnix();
  const closeAfterMinutes = Number.isFinite(input.closeAfterMinutes)
    ? Math.max(1, Math.floor(input.closeAfterMinutes as number))
    : QUESTIONNAIRE_TIMER_DISABLED_CLOSE_MINUTES;
  return canonicaliseQuestionnaireDefinitionText({
    schemaVersion: 1,
    eventType: "questionnaire_definition",
    protocolVersion: QUESTIONNAIRE_PROTOCOL_VERSION_V2,
    flowMode: QUESTIONNAIRE_FLOW_MODE_PUBLIC_SUBMISSION_V1,
    responseMode: QUESTIONNAIRE_RESPONSE_MODE_BLIND_TOKEN,
    questionnaireId: input.questionnaireId,
    title: trimLocalisableText(input.title),
    description: trimLocalisableText(input.description),
    createdAt,
    openAt: createdAt,
    closeAt: createdAt + (closeAfterMinutes * 60),
    coordinatorPubkey: input.coordinatorPubkey,
    coordinatorEncryptionPubkey: input.coordinatorPubkey,
    responseVisibility: "private",
    eligibilityMode: "open",
    ...(input.generalInvitePowDifficulty ? { generalInvitePowDifficulty: input.generalInvitePowDifficulty } : {}),
    allowMultipleResponsesPerPubkey: false,
    ballotCredentialMode: "questionnaire",
    blindSigningPublicKey: input.blindSigningPublicKey ?? null,
    ...(input.questionnaireRelays?.length ? { questionnaireRelays: input.questionnaireRelays } : {}),
    ...(input.privateWorker ? { privateWorker: input.privateWorker } : {}),
    voterGroups: input.voterGroups ?? [],
    questions: alignQuestionBallotGroups(input.questions).map(withNormalisedQuestionBallotGroup),
  });
}

function generalInvitePowDurationHint(difficulty: number) {
  if (difficulty <= 0) {
    return "Disabled";
  }
  if (difficulty <= 8) {
    return "Usually instant";
  }
  if (difficulty <= 16) {
    return "Usually under a second";
  }
  if (difficulty <= 20) {
    return "Often a few seconds";
  }
  return "Can take up to about a minute on a slower phone";
}

function comparableDefinitionRelaySet(definition: QuestionnaireDefinition) {
  return questionnaireRelaysForMetadata(normalizeQuestionnaireRelays(definition.questionnaireRelays ?? [])) ?? [];
}

function definitionCloseDurationSeconds(definition: QuestionnaireDefinition) {
  return Math.max(0, Math.floor(definition.closeAt - definition.openAt));
}

function comparableDefinitionDraftShape(definition: QuestionnaireDefinition) {
  return {
    schemaVersion: definition.schemaVersion,
    eventType: definition.eventType,
    protocolVersion: definition.protocolVersion ?? null,
    flowMode: definition.flowMode ?? null,
    responseMode: definition.responseMode,
    questionnaireId: definition.questionnaireId,
    title: definition.title,
    description: definition.description ?? "",
    translations: definition.translations,
    coordinatorPubkey: definition.coordinatorPubkey,
    coordinatorEncryptionPubkey: definition.coordinatorEncryptionPubkey,
    responseVisibility: definition.responseVisibility,
    eligibilityMode: definition.eligibilityMode,
    allowMultipleResponsesPerPubkey: definition.allowMultipleResponsesPerPubkey,
    ballotCredentialMode: definition.ballotCredentialMode ?? "questionnaire",
    credentialsPerVoter: questionnaireCredentialsPerVoter(definition),
    generalInvitePowDifficulty: definition.generalInvitePowDifficulty ?? 0,
    blindSigningPublicKey: definition.blindSigningPublicKey ?? null,
    closeDurationSeconds: definitionCloseDurationSeconds(definition),
    questionnaireRelays: comparableDefinitionRelaySet(definition),
    voterGroups: definition.voterGroups ?? [],
    questions: definition.questions,
  };
}

// Keep the authenticated inbox alive across organiser tabs. Standalone panels
// (including the embedded editor) can still own their subscription.
export function useGuardianInbox(coordinatorNpub: string, coordinatorNsec: string, listenForGuardian: boolean, delegatedWorkerControlRelays: string) {
  const [availableWorkerStatuses, setAvailableWorkerStatuses] = useState<WorkerStatusSnapshot[]>([]);
  const [workerStatusNotice, setWorkerStatusNotice] = useState<"" | "guardianSigner" | "guardianInterrupted" | "guardianCopyFailed">("");
  useEffect(() => {
    const nsec = coordinatorNsec.trim();
    const coordinatorNpubTrimmed = coordinatorNpub.trim();
    if (!coordinatorNpubTrimmed) {
      setAvailableWorkerStatuses([]);
      setWorkerStatusNotice("");
      return;
    }
    const signer = nsec ? null : createSignerService();
    if (!nsec && !signer?.nip44Decrypt) {
      setAvailableWorkerStatuses([]);
      setWorkerStatusNotice("guardianSigner");
      return;
    }
    setWorkerStatusNotice("");
    setAvailableWorkerStatuses((previous) => previous.filter((item) => item.coordinatorNpub === coordinatorNpubTrimmed));
    let cancelled = false;
    const merge = (snapshots: WorkerStatusSnapshot[]) => {
      if (cancelled || !snapshots.length) return;
      const receivedAt = Date.now();
      setAvailableWorkerStatuses((current) => {
        const latest = new Map(current.map((status) => [status.workerNpub, status]));
        let changed = false;
        for (const snapshot of snapshots) {
          const time = Date.parse(snapshot.heartbeatAt);
          if (snapshot.coordinatorNpub !== coordinatorNpubTrimmed || !Number.isFinite(time)
            || time > receivedAt) continue;
          const previous = latest.get(snapshot.workerNpub);
          if (previous && Date.parse(previous.heartbeatAt) >= time) continue;
          latest.set(snapshot.workerNpub, snapshot);
          changed = true;
        }
        return changed ? [...latest.values()].sort((a, b) => Date.parse(b.heartbeatAt) - Date.parse(a.heartbeatAt)) : current;
      });
    };
    // Subscribe first. A slow history read must never replace a newer live heartbeat.
    const inbox = { coordinatorNpub: coordinatorNpubTrimmed, relays: deriveWorkerDmRelays(delegatedWorkerControlRelays) };
    const close = listenForGuardian ? subscribeOptionAWorkerStatusDms({
      ...inbox, ...(nsec ? { nsec } : { signer: signer! }),
      onSnapshot: (snapshot) => {
        if (!cancelled) setWorkerStatusNotice("");
        merge([snapshot]);
      },
      onError: () => {
        if (!cancelled) setWorkerStatusNotice("guardianInterrupted");
      },
    }) : undefined;
    const history = { ...inbox, limit: 150, since: Math.floor(Date.now() / 1000) - 2 * 24 * 60 * 60 };
    void (nsec ? fetchOptionAWorkerStatusDmsWithNsec({ ...history, nsec })
      : fetchOptionAWorkerStatusDms({ ...history, signer: signer! })).then(merge).catch(() => undefined);
    return () => {
      cancelled = true;
      close?.();
    };
  }, [coordinatorNpub, coordinatorNsec, delegatedWorkerControlRelays, listenForGuardian]);
  return { availableWorkerStatuses, workerStatusNotice, setWorkerStatusNotice };
}

export function guardianSignal(input: {
  coordinatorNpub: string;
  questionnaireId: string;
  delegatedWorkerNpub: string;
  selectedWorkerStatus?: WorkerStatusSnapshot | null;
  workerStatusNow: number;
  activeWorkerDelegation: WorkerDelegationCertificate | null;
  lastWorkerRevocationState?: WorkerDelegationState | null;
  configuringGuardian?: boolean;
  guardianFailed?: boolean;
  quickStartAt?: number | null;
}) {
  const { coordinatorNpub, questionnaireId, delegatedWorkerNpub, selectedWorkerStatus, workerStatusNow,
    activeWorkerDelegation, lastWorkerRevocationState, configuringGuardian, guardianFailed, quickStartAt } = input;
  const heartbeatMs = Date.parse(selectedWorkerStatus?.heartbeatAt ?? "");
  const guardianOnline = Number.isFinite(heartbeatMs)
    && selectedWorkerStatus?.coordinatorNpub === coordinatorNpub
    && selectedWorkerStatus.workerNpub === delegatedWorkerNpub
    && workerStatusNow - heartbeatMs <= WORKER_AUTO_CONFIRM_HEARTBEAT_MAX_AGE_MS;
  function guardianConnection() {
    if (configuringGuardian) return "Sending configuration…";
    if (guardianFailed) return "Setup failed";
    if (quickStartAt && !(heartbeatMs > quickStartAt)) return "Waiting for Guardian…";
    if (lastWorkerRevocationState === "revoked") return "Revoked";
    const active = activeWorkerDelegation;
    if (!active || active.coordinatorNpub !== coordinatorNpub || active.workerNpub !== delegatedWorkerNpub || active.electionId !== questionnaireId.trim()) {
      return guardianOnline ? "Guardian online" : "Not connected";
    }
    if (Date.parse(active.expiresAt) <= workerStatusNow) return "Expired";
    if (lastWorkerRevocationState === "pending_activation") return "Setup incomplete";
    if (!guardianOnline) return "Waiting for Guardian…";
    if (selectedWorkerStatus?.activeElectionId === active.electionId
      && selectedWorkerStatus.delegationId === active.delegationId
      && selectedWorkerStatus.delegationState === "active" && selectedWorkerStatus.state === "active") {
      return "Active";
    }
    // Released Guardians report online, not active, until the round has work.
    if (selectedWorkerStatus?.state === "online" && !selectedWorkerStatus.activeElectionId
      && loadStoredWorkerDelegation(active.electionId)?.lastConfigSyncKey) return "Configuration sent";
    return "Waiting for round confirmation…";
  }
  const delegationStatusLabel = guardianConnection();
  const connectionTone = delegationStatusLabel === "Active" ? "active"
    : delegationStatusLabel === "Configuration sent" ? "sent"
    : delegationStatusLabel === "Not connected" ? "idle"
    : ["Setup failed", "Setup incomplete", "Revoked", "Expired"].includes(delegationStatusLabel) ? "error"
    : "pending";
  return { connectionTone, delegationStatusLabel, heartbeatMs, guardianOnline } as const;
}

export default function QuestionnaireCoordinatorPanel(props: QuestionnaireCoordinatorPanelProps) {
  const { locale } = useLocaleSafe();
  const t = useTSafe();
  const deploymentMode = useMemo(() => readDeploymentModeFromUrl(), []);
  const isCourseFeedbackMode = deploymentMode === "course_feedback";
  const isNewRoundMode = props.newRoundMode === true;
  const view = props.view ?? "build";
  const buildPage = props.buildPage ?? "questionnaire";
  const isProxyBuildPage = view === "build" && buildPage === "proxy";
  const storedDraft = useMemo(() => readStoredQuestionnaireDraft(), []);
  const initialCoordinatorNpub = props.coordinatorNpub?.trim() ?? "";
  const storedWorkerCredentialsMatchCoordinator = Boolean(
    initialCoordinatorNpub
    && storedDraft.generatedWorkerCoordinatorNpub === initialCoordinatorNpub
    && storedDraft.generatedWorkerNsec
    && storedDraft.generatedWorkerNpub,
  );
  const legacyWorkerCredentialsAreCurrent = Boolean(
    !storedDraft.generatedWorkerCoordinatorNpub
    && storedDraft.generatedWorkerNsec
    && storedDraft.generatedWorkerNpub
    && storedDraft.generatedWorkerNpub === normaliseWorkerNpub(storedDraft.delegatedWorkerNpub ?? ""),
  );
  const initialWorkerCredentials = useMemo(() => (
    !isProxyBuildPage
      ? {
          nsec: storedDraft.generatedWorkerNsec ?? "",
          npub: storedDraft.generatedWorkerNpub ?? "",
        }
      : !initialCoordinatorNpub
        ? { nsec: "", npub: "" }
        : readStoredWorkerCredentials(initialCoordinatorNpub)
          ?? (storedWorkerCredentialsMatchCoordinator || legacyWorkerCredentialsAreCurrent
            ? {
                nsec: storedDraft.generatedWorkerNsec ?? "",
                npub: storedDraft.generatedWorkerNpub ?? "",
              }
            : createWorkerCredentials())
  ), [isProxyBuildPage, legacyWorkerCredentialsAreCurrent, storedDraft.generatedWorkerNpub, storedDraft.generatedWorkerNsec, storedWorkerCredentialsMatchCoordinator]);
  const [questionnaireId, setQuestionnaireId] = useState(() => (
    props.initialQuestionnaireId?.trim() || storedDraft.questionnaireId
  ));
  const [title, setTitle] = useState(storedDraft.title);
  const [description, setDescription] = useState(storedDraft.description);
  const [closeTimerEnabled, setCloseTimerEnabled] = useState(storedDraft.closeTimerEnabled);
  const [closeAfterMinutes, setCloseAfterMinutes] = useState(storedDraft.closeAfterMinutes);
  const [closeTimerUnit, setCloseTimerUnit] = useState<CloseTimerUnit>(normaliseCloseTimerUnit(storedDraft.closeTimerUnit));
  const questionnaireRelaysInput = props.questionnaireRelaysInput ?? storedDraft.questionnaireRelays ?? "";
  const [useDefaultSetupRelays, setUseDefaultSetupRelays] = useState(() => normalizeQuestionnaireRelays(questionnaireRelaysInput).length === 0);
  const [questions, setQuestions] = useState<QuestionnaireQuestionDraft[]>(storedDraft.questions);
  const followUpFocusIndexRef = useRef<number | null>(null);
  useEffect(() => {
    const index = followUpFocusIndexRef.current;
    if (index === null) return;
    followUpFocusIndexRef.current = null;
    document.getElementById(`question-prompt-${index}-en`)?.focus();
  }, [questions]);
  const [voterGroups, setVoterGroups] = useState<QuestionnaireVoterGroup[]>(storedDraft.voterGroups ?? []);
  const [newVoterGroupLabel, setNewVoterGroupLabel] = useState("");
  const [generalInvitePowEnabled, setGeneralInvitePowEnabled] = useState(storedDraft.generalInvitePowEnabled ?? false);
  const [generalInvitePowDifficulty, setGeneralInvitePowDifficulty] = useState(storedDraft.generalInvitePowDifficulty ?? "8");
  const generalInvitePowSliderValue = Math.min(
    GENERAL_INVITE_POW_MAX_DIFFICULTY,
    Math.max(0, Number.parseInt(generalInvitePowDifficulty, 10) || 0),
  );
  const questionVoterGroupOptions = useMemo(() => {
    const byId = new Map(voterGroups.map((group) => [group.id, group.label]));
    for (const question of questions) {
      const id = questionRequiredScope(question);
      if (id && !byId.has(id)) {
        byId.set(id, `Legacy group ${id}`);
      }
    }
    return [
      { value: "", label: "Main" },
      ...[...byId].map(([value, label]) => ({ value, label })),
    ];
  }, [questions, voterGroups]);
  const [delegationMode, setDelegationMode] = useState<"browser_only" | "delegated_worker">(
    () => {
      const electionId = (props.initialQuestionnaireId?.trim() || storedDraft.questionnaireId || "").trim();
      const storedDelegation = electionId ? loadStoredWorkerDelegation(electionId) : null;
      return storedDelegation?.mode ?? storedDraft.delegationMode ?? "browser_only";
    },
  );
  const [delegatedWorkerNpub, setDelegatedWorkerNpub] = useState(
    isProxyBuildPage ? initialWorkerCredentials.npub : storedDraft.delegatedWorkerNpub ?? "",
  );
  const [delegatedWorkerControlRelays, setDelegatedWorkerControlRelays] = useState(storedDraft.delegatedWorkerControlRelays ?? "");
  const [delegatedWorkerExpiryEnabled, setDelegatedWorkerExpiryEnabled] = useState(storedDraft.delegatedWorkerExpiryEnabled ?? false);
  const [delegatedWorkerExpiryMinutes, setDelegatedWorkerExpiryMinutes] = useState(storedDraft.delegatedWorkerExpiryMinutes ?? "");
  const [delegatedWorkerCapabilities, setDelegatedWorkerCapabilities] = useState<WorkerCapability[]>(
    (() => {
      const filtered = (storedDraft.delegatedWorkerCapabilities ?? DEFAULT_WORKER_CAPABILITIES)
        .filter((entry): entry is WorkerCapability => CURRENTLY_IMPLEMENTED_WORKER_CAPABILITIES.includes(entry));
      return filtered.length > 0 ? filtered : [...DEFAULT_WORKER_CAPABILITIES];
    })(),
  );
  const [privateWorkerEnabled, setPrivateWorkerEnabled] = useState(storedDraft.privateWorkerEnabled ?? false);
  const [privateWorkerDmRelays, setPrivateWorkerDmRelays] = useState(storedDraft.privateWorkerDmRelays ?? DEFAULT_WORKER_DM_RELAYS.join(", "));
  const [privateWorkerBatchThreshold, setPrivateWorkerBatchThreshold] = useState(storedDraft.privateWorkerBatchThreshold ?? "10");
  const [privateWorkerSubmissionDeadline, setPrivateWorkerSubmissionDeadline] = useState(storedDraft.privateWorkerSubmissionDeadline ?? "");
  const [privateQueueProgress, setPrivateQueueProgress] = useState<PrivateQueueProgress | null>(null);
  const [workerMoreOptionsCollapsed, setWorkerMoreOptionsCollapsed] = useState(true);
  const [auditProxyExpandSignal, setAuditProxyExpandSignal] = useState(0);
  const [selectedWorkerDownloadTarget, setSelectedWorkerDownloadTarget] = useState<WorkerLauncherTargetKey>("linuxX64");
  const [generatedWorkerNsec, setGeneratedWorkerNsec] = useState(initialWorkerCredentials.nsec);
  const [generatedWorkerNpub, setGeneratedWorkerNpub] = useState(initialWorkerCredentials.npub);
  const [generatedWorkerCoordinatorNpub, setGeneratedWorkerCoordinatorNpub] = useState(
    isProxyBuildPage ? initialCoordinatorNpub : "",
  );
  const [activeWorkerDelegation, setActiveWorkerDelegation] = useState<WorkerDelegationCertificate | null>(null);
  const [lastWorkerRevocationState, setLastWorkerRevocationState] = useState<WorkerDelegationState | null>(null);

  const [workerStatusNow, setWorkerStatusNow] = useState(() => Date.now());
  useEffect(() => {
    const intervalId = window.setInterval(() => setWorkerStatusNow(Date.now()), 1000);
    return () => window.clearInterval(intervalId);
  }, []);
  const formatWorkerTime = (value: string | null | undefined, fallback: string) => {
    const timestamp = Date.parse(value ?? "");
    if (!Number.isFinite(timestamp)) {
      return fallback;
    }
    return new Date(timestamp).toLocaleString(locale);
  };
  const autoConfirmWorkerKeyRef = useRef<string | null>(null);
  const autoConfirmWorkerInFlightRef = useRef(false);
  const [guardianFailed, setGuardianFailed] = useState(false);
  const [unconfirmedConfig, setUnconfirmedConfig] = useState<string | null>(null);
  const [configuringGuardian, setConfiguringGuardian] = useState(false);
  const [quickStart, setQuickStart] = useState<{ target: string; copiedAt: number } | null>(null);
  const [coordinatorNpub, setCoordinatorNpub] = useState("");
  const guardianTarget = `${coordinatorNpub}:${questionnaireId}:${delegatedWorkerNpub}`;
  const quickStartAt = quickStart?.target === guardianTarget ? quickStart.copiedAt : null;
  useEffect(() => {
    setQuickStart(null);
    setGuardianFailed(false);
    setUnconfirmedConfig(null);
    autoConfirmWorkerKeyRef.current = null;
  }, [guardianTarget]);
  const { isCopied: isCopyLabelActive, showCopied: showCopyLabel } = useTransientCopiedLabel();
  const [coordinatorNsec, setCoordinatorNsec] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [isCloseAndPublishInFlight, setIsCloseAndPublishInFlight] = useState(false);
  const [publishConfirmOpen, setPublishConfirmOpen] = useState(false);
  const [recoveredBlindSigningPublicKey, setRecoveredBlindSigningPublicKey] = useState<QuestionnaireBlindPublicKey | null>(null);
  const regenerateQuestionnaireId = useCallback(() => {
    setQuestionnaireId(generateQuestionnaireId());
  }, []);
  const [latestDefinition, setLatestDefinition] = useState<QuestionnaireDefinition | null>(null);
  const latestDefinitionEventRef = useRef<NostrEvent | null>(null);
  const [latestState, setLatestState] = useState<QuestionnaireStateValue | null>(null);
  const [latestStateEvent, setLatestStateEvent] = useState<QuestionnaireStateEvent | null>(null);
  const [latestStateCreatedAt, setLatestStateCreatedAt] = useState<number | null>(null);
  const [latestAcceptedCount, setLatestAcceptedCount] = useState(0);
  const [latestRejectedCount, setLatestRejectedCount] = useState(0);
  const [latestAcceptedResponses, setLatestAcceptedResponses] = useState<QuestionnaireAcceptedResponse[]>([]);
  const [latestProvisionalResponses, setLatestProvisionalResponses] = useState<QuestionnaireResultsDashboardResponseDetail[]>([]);
  const [lastResponseSeenEventId, setLastResponseSeenEventId] = useState<string | null>(null);
  const [lastResponseRejectReason, setLastResponseRejectReason] = useState<string | null>(null);
  const [latestResultAcceptedCount, setLatestResultAcceptedCount] = useState<number | null>(null);
  const [latestResultSummary, setLatestResultSummary] = useState<QuestionnaireResultSummary | null>(null);
  const [availableQuestionnaireIds, setAvailableQuestionnaireIds] = useState<string[]>([]);
  const [availableQuestionnaireTitles, setAvailableQuestionnaireTitles] = useState<Record<string, string>>({});
  const [availablePublishedQuestionnaireIds, setAvailablePublishedQuestionnaireIds] = useState<string[]>([]);
  const [definitionEventCount, setDefinitionEventCount] = useState(0);
  const [stateEventCount, setStateEventCount] = useState(0);
  const [responseEventCount, setResponseEventCount] = useState(0);
  const [resultEventCount, setResultEventCount] = useState(0);
  const [definitionPublishDiagnostic, setDefinitionPublishDiagnostic] = useState<QuestionnairePublishDiagnostic>({
    attempted: false,
    succeeded: false,
    eventId: null,
    kind: null,
    tags: [],
    relayTargets: [],
    relaySuccessCount: 0,
  });
  const [definitionPublishStartedAt, setDefinitionPublishStartedAt] = useState<string | null>(null);
  const [definitionPublishSucceededAt, setDefinitionPublishSucceededAt] = useState<string | null>(null);
  const [isDefinitionPublishInFlight, setIsDefinitionPublishInFlight] = useState(false);
  const [previewGuardian, setPreviewGuardian] = useState(false);
  const [statePublishDiagnostic, setStatePublishDiagnostic] = useState<QuestionnairePublishDiagnostic>({
    attempted: false,
    succeeded: false,
    eventId: null,
    kind: null,
    tags: [],
    relayTargets: [],
    relaySuccessCount: 0,
  });
  const [statePublishStartedAt, setStatePublishStartedAt] = useState<string | null>(null);
  const [statePublishSucceededAt, setStatePublishSucceededAt] = useState<string | null>(null);
  const [resultPublishDiagnostic, setResultPublishDiagnostic] = useState<QuestionnairePublishDiagnostic>({
    attempted: false,
    succeeded: false,
    eventId: null,
    kind: null,
    tags: [],
    relayTargets: [],
    relaySuccessCount: 0,
  });
  const [definitionReadDiagnostics, setDefinitionReadDiagnostics] = useState({
    mode: "filtered",
    filteredCount: 0,
    kindOnlyCount: 0,
  });
  const [stateReadDiagnostics, setStateReadDiagnostics] = useState({
    mode: "filtered",
    filteredCount: 0,
    kindOnlyCount: 0,
  });
  const statusNotice = status ? (
    <div className='simple-status-row'>
      <p className='simple-voter-note'>{status}</p>
    </div>
  ) : null;
  const [resultReadDiagnostics, setResultReadDiagnostics] = useState({
    mode: "filtered",
    filteredCount: 0,
    kindOnlyCount: 0,
  });
  const [responseReadDiagnostics, setResponseReadDiagnostics] = useState({
    mode: "filtered",
    filteredCount: 0,
    kindOnlyCount: 0,
  });
  const resetQuestionnaireReadState = useCallback(() => {
    setLatestDefinition(null);
    latestDefinitionEventRef.current = null;
    setLatestState(null);
    setLatestStateEvent(null);
    setLatestStateCreatedAt(null);
    setLatestAcceptedCount(0);
    setLatestRejectedCount(0);
    setLatestAcceptedResponses([]);
    setLatestProvisionalResponses([]);
    setLastResponseSeenEventId(null);
    setLastResponseRejectReason(null);
    setLatestResultAcceptedCount(null);
    setLatestResultSummary(null);
    setDefinitionEventCount(0);
    setStateEventCount(0);
    setResponseEventCount(0);
    setResultEventCount(0);
    setDefinitionPublishDiagnostic({
      attempted: false,
      succeeded: false,
      eventId: null,
      kind: null,
      tags: [],
      relayTargets: [],
      relaySuccessCount: 0,
    });
    setDefinitionPublishStartedAt(null);
    setDefinitionPublishSucceededAt(null);
    setStatePublishDiagnostic({
      attempted: false,
      succeeded: false,
      eventId: null,
      kind: null,
      tags: [],
      relayTargets: [],
      relaySuccessCount: 0,
    });
    setStatePublishStartedAt(null);
    setStatePublishSucceededAt(null);
    setResultPublishDiagnostic({
      attempted: false,
      succeeded: false,
      eventId: null,
      kind: null,
      tags: [],
      relayTargets: [],
      relaySuccessCount: 0,
    });
    setDefinitionReadDiagnostics({
      mode: "filtered",
      filteredCount: 0,
      kindOnlyCount: 0,
    });
    setStateReadDiagnostics({
      mode: "filtered",
      filteredCount: 0,
      kindOnlyCount: 0,
    });
    setResultReadDiagnostics({
      mode: "filtered",
      filteredCount: 0,
      kindOnlyCount: 0,
    });
    setResponseReadDiagnostics({
      mode: "filtered",
      filteredCount: 0,
      kindOnlyCount: 0,
    });
  }, []);
  const selectDraftQuestionnaireId = useCallback((nextId: string) => {
    const normalized = nextId.trim() || generateQuestionnaireId();
    setQuestionnaireId((current) => (current.trim() === normalized ? current : normalized));
    setStatus(null);
    resetQuestionnaireReadState();
  }, [resetQuestionnaireReadState]);
  useEffect(() => {
    const initialId = props.initialQuestionnaireId?.trim() ?? "";
    if (!initialId || view === "build") {
      return;
    }
    setQuestionnaireId((current) => (current.trim() === initialId ? current : initialId));
    setStatus(null);
    resetQuestionnaireReadState();
  }, [props.initialQuestionnaireId, resetQuestionnaireReadState, view]);
  useEffect(() => {
    const nextDraftId = props.draftQuestionnaireId?.trim() ?? "";
    if (view !== "build" || !isNewRoundMode || !nextDraftId) {
      return;
    }
    selectDraftQuestionnaireId(nextDraftId);
  }, [isNewRoundMode, props.draftQuestionnaireId, selectDraftQuestionnaireId, view]);
  const parsedQuestionnaireRelays = useMemo(
    () => normalizeQuestionnaireRelays(questionnaireRelaysInput),
    [questionnaireRelaysInput],
  );
  const questionnaireRelayMetadata = useMemo(
    () => questionnaireRelaysForMetadata(parsedQuestionnaireRelays) ?? [],
    [parsedQuestionnaireRelays],
  );
  const previousQuestionnaireRelayMetadataCountRef = useRef(questionnaireRelayMetadata.length);
  useEffect(() => {
    const previousCount = previousQuestionnaireRelayMetadataCountRef.current;
    if (questionnaireRelayMetadata.length > 0) {
      setUseDefaultSetupRelays(false);
    } else if (previousCount > 0) {
      setUseDefaultSetupRelays(true);
    }
    previousQuestionnaireRelayMetadataCountRef.current = questionnaireRelayMetadata.length;
  }, [questionnaireRelayMetadata.length]);
  const questionnaireRelayPublishHints = useMemo(
    () => (questionnaireRelayMetadata.length > 0 ? questionnaireRelayMetadata : undefined),
    [questionnaireRelayMetadata],
  );
  const setupRelaySettingsEnabled = !useDefaultSetupRelays;
  const questionnaireRelayStatus = setupRelaySettingsEnabled && questionnaireRelayMetadata.length > 0
    ? `${questionnaireRelayMetadata.length} custom relay${questionnaireRelayMetadata.length === 1 ? "" : "s"} set.`
    : "";
  const selectedQuestionnaireId = questionnaireId.trim();
  const selectedQuestionnaireSummary = selectedQuestionnaireId ? loadElectionSummary(selectedQuestionnaireId) : null;
  const selectedQuestionnaireSummaryState = selectedQuestionnaireSummary?.state ?? null;
  const selectedSummaryQuestionnaireState = questionnaireStateFromElectionSummaryState(selectedQuestionnaireSummaryState);
  const selectedLatestDefinition = latestDefinition?.questionnaireId === selectedQuestionnaireId
    && definitionBelongsToCoordinator(latestDefinition, coordinatorNpub)
    ? latestDefinition
    : null;
  const selectedCachedDefinition = useMemo(() => {
    if (!selectedQuestionnaireId) {
      return null;
    }
    const cached = readCachedQuestionnaireDefinition(selectedQuestionnaireId);
    return definitionBelongsToCoordinator(cached, coordinatorNpub) ? cached : null;
  }, [coordinatorNpub, selectedQuestionnaireId]);
  const selectedSummaryHasPublishedDefinition = Boolean(
    selectedQuestionnaireSummaryState
    && selectedQuestionnaireSummaryState !== "draft"
    && selectedCachedDefinition,
  );
  const selectedQuestionnaireHasPublishedSignal = Boolean(
    selectedQuestionnaireId
    && (
      selectedLatestDefinition
      || selectedSummaryHasPublishedDefinition
      || availablePublishedQuestionnaireIds.includes(selectedQuestionnaireId)
    ),
  );
  const activePublishedDefinition = selectedQuestionnaireHasPublishedSignal
    ? selectedLatestDefinition ?? selectedCachedDefinition
    : null;
  const selectedQuestionnaireIsKnownPublished = selectedQuestionnaireHasPublishedSignal;
  const publishedDefinition = selectedQuestionnaireIsKnownPublished;
  useEffect(() => setPreviewGuardian(false), [questionnaireId, publishedDefinition]);
  useEffect(() => {
    props.onPublishedDefinitionChange?.(publishedDefinition);
  }, [props.onPublishedDefinitionChange, publishedDefinition]);
  const questionnaireEditorLocked = publishedDefinition;
  const appliedPublishedDefinitionKeyRef = useRef("");

  useEffect(() => {
    const nextNsec = typeof props.coordinatorNsec === "string" ? props.coordinatorNsec.trim() : "";
    const nextNpub = typeof props.coordinatorNpub === "string" ? props.coordinatorNpub.trim() : "";
    if (nextNsec) {
      setCoordinatorNsec((current) => (current === nextNsec ? current : nextNsec));
    }
    if (nextNpub) {
      setCoordinatorNpub((current) => (current === nextNpub ? current : nextNpub));
    }
  }, [props.coordinatorNsec, props.coordinatorNpub]);

  useEffect(() => {
    const owner = coordinatorNpub.trim();
    if (!isProxyBuildPage || !owner) {
      return;
    }
    const savedCredentials = readStoredWorkerCredentials(owner);
    const credentials = savedCredentials
      ?? (generatedWorkerCoordinatorNpub === owner && generatedWorkerNsec && generatedWorkerNpub
        ? { nsec: generatedWorkerNsec, npub: generatedWorkerNpub }
        : createWorkerCredentials());
    storeWorkerCredentials(owner, credentials);
    setGeneratedWorkerNsec(credentials.nsec);
    setGeneratedWorkerNpub(credentials.npub);
    setGeneratedWorkerCoordinatorNpub(owner);
    // Prepare the worker credentials but do not force Guardian mode. The
    // coordinator may deliberately stay on Browser only.
    const saved = loadStoredWorkerDelegation(questionnaireId)?.activeDelegation;
    setDelegatedWorkerNpub(saved?.coordinatorNpub === owner ? saved.workerNpub : credentials.npub);
  }, [coordinatorNpub, generatedWorkerCoordinatorNpub, generatedWorkerNpub, generatedWorkerNsec, isProxyBuildPage, questionnaireId]);

  useEffect(() => {
    let cancelled = false;
    const refreshIdentity = () => {
      if (coordinatorNsec.trim() && coordinatorNpub.trim()) {
        return;
      }
      void loadSimpleActorState("coordinator").then((state) => {
        if (cancelled || !state?.keypair) {
          return;
        }
        if (props.coordinatorNsec?.trim() && props.coordinatorNpub?.trim()) {
          return;
        }
        setCoordinatorNsec((current) => (current === state.keypair.nsec ? current : state.keypair.nsec));
        setCoordinatorNpub((current) => (current === state.keypair.npub ? current : state.keypair.npub));
      }).catch(() => undefined);
    };
    refreshIdentity();
    const intervalId = window.setInterval(refreshIdentity, IDENTITY_REFRESH_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [coordinatorNpub, coordinatorNsec, props.coordinatorNpub, props.coordinatorNsec]);

  useEffect(() => {
    const electionId = questionnaireId.trim();
    if (!electionId) {
      setActiveWorkerDelegation(null);
      setLastWorkerRevocationState(null);
      props.onWorkerDelegationChange?.(null);
      return;
    }
    const stored = loadStoredWorkerDelegation(electionId);
    const storedDelegation = stored?.activeDelegation ?? null;
    setActiveWorkerDelegation(storedDelegation);
    if (stored?.lastRevocation?.delegationId) {
      setLastWorkerRevocationState("revoked");
      props.onWorkerDelegationChange?.(null);
    } else {
      const expiresAtMs = Date.parse(storedDelegation?.expiresAt ?? "");
      if (Number.isFinite(expiresAtMs) && expiresAtMs <= Date.now()) {
        setLastWorkerRevocationState("expired");
        props.onWorkerDelegationChange?.(null);
      } else if (stored?.publicationPending) {
        setLastWorkerRevocationState("pending_activation");
        props.onWorkerDelegationChange?.(null);
      } else if (stored?.mode === "delegated_worker" && storedDelegation) {
        setLastWorkerRevocationState("active");
        props.onWorkerDelegationChange?.(storedDelegation);
      } else {
        setLastWorkerRevocationState(null);
        props.onWorkerDelegationChange?.(null);
      }
    }
  }, [props.onWorkerDelegationChange, questionnaireId]);

  // Keep the selected issuer mode in sync with the per-election delegation
  // store when the questionnaire changes (for example Start new round).
  useEffect(() => {
    const electionId = questionnaireId.trim();
    if (!electionId) {
      return;
    }
    const stored = loadStoredWorkerDelegation(electionId);
    if (stored?.mode === "browser_only") {
      setDelegationMode("browser_only");
      if (!isProxyBuildPage) {
        setDelegatedWorkerNpub("");
      }
      return;
    }
    if (stored?.mode === "delegated_worker") {
      setDelegationMode("delegated_worker");
      if (stored.activeDelegation?.workerNpub) {
        setDelegatedWorkerNpub(normaliseWorkerNpub(stored.activeDelegation.workerNpub));
      }
    }
  }, [isProxyBuildPage, questionnaireId]);

  const localInbox = useGuardianInbox(props.guardianInbox ? "" : coordinatorNpub, coordinatorNsec,
    isProxyBuildPage || delegationMode === "delegated_worker", delegatedWorkerControlRelays);
  const { availableWorkerStatuses, workerStatusNotice, setWorkerStatusNotice } = props.guardianInbox ?? localInbox;
  useEffect(() => {
    props.onGuardianRelaysChange?.(delegatedWorkerControlRelays);
  }, [props.onGuardianRelaysChange, delegatedWorkerControlRelays]);

  useEffect(() => {
    const privateWorker = activePublishedDefinition?.privateWorker;
    const electionId = activePublishedDefinition?.questionnaireId ?? questionnaireId.trim();
    const pinnedWorker = normaliseWorkerNpub(activeWorkerDelegation?.workerNpub ?? "");
    if (!coordinatorNsec.trim() || !privateWorker || !electionId || !pinnedWorker || privateWorker.npub !== pinnedWorker) {
      setPrivateQueueProgress(null);
      return;
    }
    // `subscribePrivateQueueProgressDmsWithNsec` already returns the teardown
    // function — `createSecretKeyGiftWrapSubscription` ends with `return close`.
    // Reading `.close` off it yielded `undefined`, so the effect registered no
    // cleanup and every re-run left the previous gift-wrap subscription open.
    return subscribePrivateQueueProgressDmsWithNsec({
      nsec: coordinatorNsec.trim(),
      workerNpub: pinnedWorker,
      electionId,
      relays: privateWorker.dmRelays,
      onProgress: setPrivateQueueProgress,
    });
  }, [activePublishedDefinition, activeWorkerDelegation, coordinatorNsec, questionnaireId]);

  const selectAvailableWorkerStatus = useCallback((snapshot: WorkerStatusSnapshot) => {
    const workerNpub = normaliseWorkerNpub(snapshot.workerNpub);
    if (!workerNpub) {
      return;
    }
    setDelegationMode("delegated_worker");
    setDelegatedWorkerNpub(workerNpub);
    const nextControlRelays = Array.isArray(snapshot.advertisedRelays) && snapshot.advertisedRelays.length > 0
      ? snapshot.advertisedRelays.join(", ")
      : delegatedWorkerControlRelays;
    if (Array.isArray(snapshot.advertisedRelays) && snapshot.advertisedRelays.length > 0) {
      setDelegatedWorkerControlRelays(nextControlRelays);
    }
    if (normaliseWorkerNpub(generatedWorkerNpub) !== workerNpub) {
      setGeneratedWorkerNsec("");
      setGeneratedWorkerNpub("");
    }
    writeStoredIssuerSettings({
      questionnaireId: questionnaireId.trim(),
      delegationMode: "delegated_worker",
      delegatedWorkerNpub: workerNpub,
      delegatedWorkerControlRelays: nextControlRelays,
      delegatedWorkerExpiryEnabled,
      delegatedWorkerExpiryMinutes,
      delegatedWorkerCapabilities,
    });
  }, [
    delegatedWorkerCapabilities,
    delegatedWorkerControlRelays,
    delegatedWorkerExpiryEnabled,
    delegatedWorkerExpiryMinutes,
    generatedWorkerNpub,
    questionnaireId,
  ]);

  useEffect(() => {
    if (isProxyBuildPage || delegationMode !== "delegated_worker" || activeWorkerDelegation || availableWorkerStatuses.length === 0) {
      return;
    }
    const selectedWorkerNpub = normaliseWorkerNpub(delegatedWorkerNpub);
    if (selectedWorkerNpub && availableWorkerStatuses.some((snapshot) => normaliseWorkerNpub(snapshot.workerNpub) === selectedWorkerNpub)) {
      return;
    }
    selectAvailableWorkerStatus(availableWorkerStatuses[0]);
  }, [
    activeWorkerDelegation,
    availableWorkerStatuses,
    delegatedWorkerNpub,
    delegationMode,
    isProxyBuildPage,
    selectAvailableWorkerStatus,
  ]);

  function parseDelegatedControlRelays(value: string) {
    const parsed = sanitizeWorkerRelays(value);
    return parsed.length > 0 ? parsed : DEFAULT_WORKER_CONTROL_RELAYS;
  }

  function toggleWorkerCapability(capability: WorkerCapability) {
    if (!CURRENTLY_IMPLEMENTED_WORKER_CAPABILITIES.includes(capability)) {
      return;
    }
    setDelegatedWorkerCapabilities((current) => (
      current.includes(capability)
        ? current.filter((entry) => entry !== capability)
        : [...current, capability]
    ));
  }

  const applyQuestionnaireSnapshot = useCallback((input: {
    definitionEvents: NostrEvent[];
    stateEvents: NostrEvent[];
    responseEvents: NostrEvent[];
    publicResponseEntries?: QuestionnaireBlindResponseEntry[];
    provisionalResponseEntries?: QuestionnaireProvisionalResponseEntry[];
    publicDecisionEntries?: QuestionnaireSubmissionDecisionEntry[];
    proofVerdicts?: Iterable<readonly [string, QuestionnaireBlindProofVerdict]>;
    resultEvents: NostrEvent[];
    diagnostics?: {
      definition: { mode: "filtered" | "kind_only_fallback"; filteredCount: number; kindOnlyCount: number };
      state: { mode: "filtered" | "kind_only_fallback"; filteredCount: number; kindOnlyCount: number };
      response: { mode: "filtered" | "kind_only_fallback"; filteredCount: number; kindOnlyCount: number };
      result: { mode: "filtered" | "kind_only_fallback"; filteredCount: number; kindOnlyCount: number };
    };
  }) => {
    if (input.diagnostics) {
      setDefinitionReadDiagnostics(input.diagnostics.definition);
      setStateReadDiagnostics(input.diagnostics.state);
      setResponseReadDiagnostics(input.diagnostics.response);
      setResultReadDiagnostics(input.diagnostics.result);
    }

    const activeQuestionnaireId = questionnaireId.trim();
    const activeCoordinatorNpub = coordinatorNpub.trim();
    const definitionEvents = input.definitionEvents.filter((event) => {
      const parsed = parseQuestionnaireDefinitionEvent(event);
      return Boolean(
        parsed
        && parsed.questionnaireId === activeQuestionnaireId,
      );
    });
    const stateEvents = input.stateEvents.filter((event) => {
      const parsed = parseQuestionnaireStateEvent(event);
      return Boolean(
        parsed
        && parsed.questionnaireId === activeQuestionnaireId
        && (!activeCoordinatorNpub || parsed.coordinatorPubkey === activeCoordinatorNpub),
      );
    });
    const resultEvents = input.resultEvents.filter((event) => {
      const parsed = parseQuestionnaireResultSummaryEvent(event);
      return Boolean(
        parsed
        && parsed.questionnaireId === activeQuestionnaireId,
      );
    });

    const latestDefinitionEvent = [...definitionEvents]
      .sort((left, right) => right.created_at - left.created_at)[0] ?? null;
    const definition = selectLatestQuestionnaireDefinition(definitionEvents);
    const state = selectLatestQuestionnaireState(stateEvents);
    const resultSummary = [...resultEvents]
      .sort((left, right) => right.created_at - left.created_at)
      .map((event) => parseQuestionnaireResultSummaryEvent(event))
      .find((summary) => Boolean(summary))
      ?? null;
    const publicResponseEntries = (input.publicResponseEntries ?? [])
      .filter((entry) => entry.response.questionnaireId === activeQuestionnaireId);
    const provisionalResponseEntries = (input.provisionalResponseEntries ?? [])
      .filter((entry) => entry.response.questionnaireId === activeQuestionnaireId);
    const publicDecisionEntries = (input.publicDecisionEntries ?? [])
      .filter((entry) => entry.decision.questionnaireId === activeQuestionnaireId);
    setDefinitionEventCount(definitionEvents.length);
    setStateEventCount(stateEvents.length);
    setResponseEventCount(input.responseEvents.length + publicResponseEntries.length + provisionalResponseEntries.length);
    setResultEventCount(resultEvents.length);
    const latestResponseEvent = [
      ...input.responseEvents,
      ...publicResponseEntries.map((entry) => entry.event),
      ...provisionalResponseEntries.map((entry) => entry.event),
    ]
      .sort((left, right) => right.created_at - left.created_at)[0] ?? null;
    setLastResponseSeenEventId(latestResponseEvent?.id ?? null);

    const effectiveState = deriveEffectiveQuestionnaireState({
      definition,
      latestState: state,
    });
    setLatestDefinition(definition);
    latestDefinitionEventRef.current = definition ? latestDefinitionEvent : null;
    setLatestStateEvent(state);
    setLatestStateCreatedAt(state?.createdAt ?? null);
    setLatestState(effectiveState);
    setLatestResultAcceptedCount(resultSummary?.acceptedResponseCount ?? null);
    setLatestResultSummary(resultSummary);
    setLatestProvisionalResponses(provisionalEntriesToDashboardDetails(provisionalResponseEntries));
    const summaryState = electionSummaryStateFromQuestionnaireState(effectiveState);
    if (definition && summaryState) {
      const existingSummary = loadElectionSummary(definition.questionnaireId);
      const stateClosedAt = effectiveState === "closed" || effectiveState === "results_published"
        ? unixTimestampToIso(state?.createdAt) ?? unixTimestampToIso(definition.closeAt)
        : unixTimestampToIso(definition.closeAt);
      upsertElectionSummary({
        electionId: definition.questionnaireId,
        title: resolveLocalised(definition.title, "en"),
        description: resolveLocalised(definition.description ?? "", "en"),
        state: summaryState,
        openedAt: unixTimestampToIso(definition.openAt) ?? existingSummary?.openedAt ?? null,
        closedAt: stateClosedAt,
        coordinatorNpub: definition.coordinatorPubkey,
        blindSigningPublicKey: definition.blindSigningPublicKey ?? existingSummary?.blindSigningPublicKey ?? null,
        definitionCreatedAt: Number.isFinite(definition.createdAt) ? definition.createdAt : existingSummary?.definitionCreatedAt,
        questionnaireRelays: definition.questionnaireRelays,
        issueBlindTokensWorker: existingSummary?.issueBlindTokensWorker ?? null,
        protocolVersion: definition.protocolVersion,
        flowMode: definition.flowMode,
        responseMode: definition.responseMode,
      });
    }

    if (definition?.flowMode === QUESTIONNAIRE_FLOW_MODE_PUBLIC_SUBMISSION_V1) {
      const admissions = evaluateQuestionnaireBlindAdmissions({
        entries: publicResponseEntries,
        decisionEntries: publicDecisionEntries,
        proofVerdicts: input.proofVerdicts,
        requireVerifiedProofs: true,
      });
      const acceptedFromSubmissions = admissions.accepted.map((entry) => publicBlindResponseToAcceptedResponse({
        entry,
        coordinatorNsec,
        coordinatorNpub,
      }));
      const acceptedFromSummary = (resultSummary?.publishedResponseRefs ?? [])
        .map((ref) => publishedResponseRefToAcceptedResponse({
          questionnaireId: definition.questionnaireId,
          ref,
          coordinatorNpub,
        }))
        .filter((entry): entry is QuestionnaireAcceptedResponse => Boolean(entry));
      const accepted = mergeAcceptedResponsesForCoordinator([...acceptedFromSubmissions, ...acceptedFromSummary]);
      setLatestAcceptedCount(Math.max(
        admissions.accepted.length,
        accepted.length,
        resultSummary?.acceptedResponseCount ?? 0,
      ));
      setLatestRejectedCount(Math.max(
        admissions.rejected.length,
        resultSummary?.rejectedResponseCount ?? 0,
      ));
      setLatestAcceptedResponses(accepted);
      setLastResponseRejectReason(admissions.rejected.at(-1)?.rejectionReason ?? null);
    } else if (definition && coordinatorNsec.trim()) {
      const processed = processQuestionnaireResponses({
        definition,
        responseEvents: input.responseEvents,
        coordinatorNsec,
      });
      setLatestAcceptedCount((current) => Math.max(current, processed.accepted.length));
      setLatestRejectedCount(processed.rejected.length);
      setLatestAcceptedResponses((current) => mergeAcceptedResponsesForCoordinator([...current, ...processed.accepted]));
      setLastResponseRejectReason(processed.rejected.at(-1)?.reason ?? null);
    } else {
      setLatestAcceptedCount(0);
      setLatestRejectedCount(0);
      setLatestAcceptedResponses([]);
      setLatestProvisionalResponses([]);
      setLastResponseRejectReason(null);
    }
  }, [coordinatorNpub, coordinatorNsec, questionnaireId]);

  const refresh = useCallback(async () => {
    const id = questionnaireId.trim();
    if (!id) {
      return;
    }

    try {
      const responseFetchLimit = calculateCoordinatorResponseFetchLimit();
      const [definitionFetch, stateFetch, responseFetch, publicResponseFetch, provisionalResponseFetch, publicDecisionFetch, resultFetch] = await Promise.all([
        fetchQuestionnaireEventsWithFallback({
          questionnaireId: id,
          kind: QUESTIONNAIRE_DEFINITION_KIND,
          parseQuestionnaireIdFromEvent: (event) => parseQuestionnaireDefinitionEvent(event)?.questionnaireId ?? null,
          preferKindOnly: true,
          relays: questionnaireRelayPublishHints,
          readRelayLimit: 8,
        }),
        fetchQuestionnaireEventsWithFallback({
          questionnaireId: id,
          kind: QUESTIONNAIRE_STATE_KIND,
          parseQuestionnaireIdFromEvent: (event) => parseQuestionnaireStateEvent(event)?.questionnaireId ?? null,
          preferKindOnly: true,
          relays: questionnaireRelayPublishHints,
          readRelayLimit: 8,
        }),
        fetchQuestionnaireEventsWithFallback({
          questionnaireId: id,
          kind: QUESTIONNAIRE_RESPONSE_PRIVATE_KIND,
          parseQuestionnaireIdFromEvent: (event) => parseQuestionnaireIdFromResponseEvent(event),
          preferKindOnly: true,
          relays: questionnaireRelayPublishHints,
          readRelayLimit: 8,
        }),
        fetchQuestionnaireBlindResponses({
          questionnaireId: id,
          limit: responseFetchLimit,
          readRelayLimit: 8,
          preferKindOnly: true,
          maxPages: COORDINATOR_RESPONSE_FETCH_MAX_PAGES,
          timeBudgetMs: COORDINATOR_RESPONSE_FETCH_TIME_BUDGET_MS,
          relays: questionnaireRelayPublishHints,
        }).catch(() => []),
        fetchQuestionnaireProvisionalResponses({
          questionnaireId: id,
          limit: responseFetchLimit,
          readRelayLimit: 8,
          preferKindOnly: true,
          maxPages: COORDINATOR_RESPONSE_FETCH_MAX_PAGES,
          timeBudgetMs: COORDINATOR_RESPONSE_FETCH_TIME_BUDGET_MS,
          relays: questionnaireRelayPublishHints,
        }).catch(() => []),
        fetchQuestionnaireSubmissionDecisions({
          questionnaireId: id,
          limit: responseFetchLimit,
          readRelayLimit: 8,
          preferKindOnly: true,
          maxPages: COORDINATOR_RESPONSE_FETCH_MAX_PAGES,
          timeBudgetMs: COORDINATOR_RESPONSE_FETCH_TIME_BUDGET_MS,
          relays: questionnaireRelayPublishHints,
        }).catch(() => []),
        fetchQuestionnaireResultSummary({
          questionnaireId: id,
          relays: questionnaireRelayPublishHints,
          limit: 50,
          readRelayLimit: 5,
          preferKindOnly: true,
          maxPages: COORDINATOR_RESPONSE_FETCH_MAX_PAGES,
          timeBudgetMs: COORDINATOR_RESPONSE_FETCH_TIME_BUDGET_MS,
        }).then((entries) => ({
          events: entries.map((entry) => entry.event),
          diagnostics: {
            mode: "kind_only_fallback" as const,
            filteredCount: 0,
            kindOnlyCount: entries.length,
          },
        })),
      ]);
      const latestDefinitionForVerification = [...definitionFetch.events]
        .map((event) => ({ event, definition: parseQuestionnaireDefinitionEvent(event) }))
        .filter((entry) => entry.definition?.questionnaireId === id)
        .sort((left, right) => Number(right.event.created_at ?? right.definition?.createdAt ?? 0) - Number(left.event.created_at ?? left.definition?.createdAt ?? 0))[0]
        ?.definition ?? null;
      const proofVerdicts = await verifyQuestionnaireBlindResponseProofVerdicts({
        entries: publicResponseFetch,
        publicKey: latestDefinitionForVerification?.blindSigningPublicKey ?? null,
      });
      applyQuestionnaireSnapshot({
        definitionEvents: definitionFetch.events,
        stateEvents: stateFetch.events,
        responseEvents: responseFetch.events,
        publicResponseEntries: publicResponseFetch,
        provisionalResponseEntries: provisionalResponseFetch,
        publicDecisionEntries: await decisionFilter()(publicDecisionFetch, id, coordinatorNpub, questionnaireRelayPublishHints),
        proofVerdicts,
        resultEvents: resultFetch.events,
        diagnostics: {
          definition: definitionFetch.diagnostics,
          state: stateFetch.diagnostics,
          response: responseFetch.diagnostics,
          result: resultFetch.diagnostics,
        },
      });
    } catch {
      setStatus("Refresh failed.");
    }
  }, [applyQuestionnaireSnapshot, coordinatorNpub, questionnaireId, questionnaireRelayPublishHints]);

  useEffect(() => {
    let cancelled = false;
    const loadQuestionnaireOptions = async () => {
      try {
        const relays = getQuestionnaireReadRelays(questionnaireRelayPublishHints);
        const events = await queryQuestionnaireEvents(relays, {
          kinds: [QUESTIONNAIRE_DEFINITION_KIND],
          limit: 400,
        });
        if (cancelled) {
          return;
        }

        const ids = new Set<string>();
        const publishedIds = new Set<string>();
        const titlesById: Record<string, string> = {};
        const coordinatorFilter = normaliseCoordinatorIdentifier(coordinatorNpub);
        const selectedId = questionnaireId.trim();
        if (!coordinatorFilter) {
          setAvailableQuestionnaireIds([]);
          setAvailableQuestionnaireTitles({});
          setAvailablePublishedQuestionnaireIds([]);
          return;
        }
        for (const summary of listElectionSummaries()) {
          const summaryCoordinatorNpub = normaliseCoordinatorIdentifier(summary.coordinatorNpub);
          if (summaryCoordinatorNpub !== coordinatorFilter) {
            continue;
          }
          const summaryId = summary.electionId.trim();
          if (!summaryId) {
            continue;
          }
          const cachedDefinition = readCachedQuestionnaireDefinition(summaryId);
          const summaryBelongsToCoordinator = localSummaryBelongsToCoordinator({
            summary,
            coordinatorNpub,
            cachedDefinition,
          });
          if (!summaryBelongsToCoordinator) {
            continue;
          }
          ids.add(summaryId);
          const cachedDefinitionBelongsToCoordinator = Boolean(
            cachedDefinition && definitionBelongsToCoordinator(cachedDefinition, coordinatorNpub),
          );
          const cachedDefinitionTitle = cachedDefinition
            && cachedDefinitionBelongsToCoordinator
            ? resolveLocalised(cachedDefinition.title, "en").trim()
            : "";
          if (summary.state !== "draft" && cachedDefinitionBelongsToCoordinator) {
            publishedIds.add(summaryId);
          }
          const summaryTitle = summary.title?.trim() || cachedDefinitionTitle;
          if (summaryTitle) {
            titlesById[summaryId] = summaryTitle;
          }
        }
        const eventTitleCandidatesById = new Map<string, { title: string; createdAt: number }>();
        const eventDefinitionCandidatesById = new Map<string, { definition: QuestionnaireDefinition; createdAt: number }>();
        const eventCreatedAtById = new Map<string, number>();
        for (const event of events) {
          const parsed = parseQuestionnaireDefinitionEvent(event);
          if (!parsed) {
            continue;
          }
          if (!questionnaireDefinitionEventIsSignedByCoordinator(event, parsed, coordinatorFilter)) {
            continue;
          }
          if (parsed.questionnaireId.trim()) {
            const parsedId = parsed.questionnaireId.trim();
            ids.add(parsedId);
            publishedIds.add(parsedId);
            const eventTitle = resolveLocalised(parsed.title, "en").trim();
            const createdAt = Number(event.created_at ?? parsed.createdAt ?? 0);
            const existingCreatedAt = eventCreatedAtById.get(parsedId);
            if (Number.isFinite(createdAt) && (!Number.isFinite(existingCreatedAt) || createdAt < (existingCreatedAt ?? Number.MAX_SAFE_INTEGER))) {
              eventCreatedAtById.set(parsedId, createdAt);
            }
            if (eventTitle) {
              const existing = eventTitleCandidatesById.get(parsedId);
              if (!existing || createdAt >= existing.createdAt) {
                eventTitleCandidatesById.set(parsedId, {
                  title: eventTitle,
                  createdAt,
                });
              }
            }
            const existingDefinition = eventDefinitionCandidatesById.get(parsedId);
            if (!existingDefinition || createdAt >= existingDefinition.createdAt) {
              eventDefinitionCandidatesById.set(parsedId, {
                definition: parsed,
                createdAt,
              });
            }
          }
        }
        for (const [id, candidate] of eventTitleCandidatesById) {
          titlesById[id] = candidate.title;
        }
        for (const candidate of eventDefinitionCandidatesById.values()) {
          storeCachedQuestionnaireDefinition(candidate.definition);
        }
        const explicitInitialId = props.initialQuestionnaireId?.trim() ?? "";
        if (selectedId && (view !== "responses" || selectedId === explicitInitialId)) {
          ids.add(selectedId);
        }
        setAvailableQuestionnaireIds(sortQuestionnaireIdsBySessionOrder(ids, eventCreatedAtById));
        setAvailableQuestionnaireTitles(titlesById);
        setAvailablePublishedQuestionnaireIds([...publishedIds]);
      } catch {
        const selectedId = questionnaireId.trim();
        const ids = new Set<string>();
        const publishedIds = new Set<string>();
        const titlesById: Record<string, string> = {};
        const coordinatorFilter = normaliseCoordinatorIdentifier(coordinatorNpub);
        if (!coordinatorFilter) {
          setAvailableQuestionnaireIds([]);
          setAvailableQuestionnaireTitles({});
          setAvailablePublishedQuestionnaireIds([]);
          return;
        }
        for (const summary of listElectionSummaries()) {
          const summaryCoordinatorNpub = normaliseCoordinatorIdentifier(summary.coordinatorNpub);
          if (summaryCoordinatorNpub !== coordinatorFilter) {
            continue;
          }
          const summaryId = summary.electionId.trim();
          if (!summaryId) {
            continue;
          }
          const cachedDefinition = readCachedQuestionnaireDefinition(summaryId);
          const summaryBelongsToCoordinator = localSummaryBelongsToCoordinator({
            summary,
            coordinatorNpub,
            cachedDefinition,
          });
          if (!summaryBelongsToCoordinator) {
            continue;
          }
          ids.add(summaryId);
          const cachedDefinitionBelongsToCoordinator = Boolean(
            cachedDefinition && definitionBelongsToCoordinator(cachedDefinition, coordinatorNpub),
          );
          const cachedDefinitionTitle = cachedDefinition
            && cachedDefinitionBelongsToCoordinator
            ? resolveLocalised(cachedDefinition.title, "en").trim()
            : "";
          if (summary.state !== "draft" && cachedDefinitionBelongsToCoordinator) {
            publishedIds.add(summaryId);
          }
          const summaryTitle = summary.title?.trim() || cachedDefinitionTitle;
          if (summaryTitle) {
            titlesById[summaryId] = summaryTitle;
          }
        }
        const explicitInitialId = props.initialQuestionnaireId?.trim() ?? "";
        if (selectedId && (view !== "responses" || selectedId === explicitInitialId)) {
          ids.add(selectedId);
        }
        setAvailableQuestionnaireIds(sortQuestionnaireIdsBySessionOrder(ids));
        setAvailableQuestionnaireTitles(titlesById);
        setAvailablePublishedQuestionnaireIds([...publishedIds]);
      }
    };
    void loadQuestionnaireOptions();
    return () => {
      cancelled = true;
    };
  }, [coordinatorNpub, props.initialQuestionnaireId, questionnaireId, questionnaireRelayPublishHints, view]);

  useEffect(() => {
    if (view !== "responses" || availableQuestionnaireIds.length === 0) {
      return;
    }
    const selectedId = questionnaireId.trim();
    if (selectedId && availableQuestionnaireIds.includes(selectedId)) {
      return;
    }
    selectDraftQuestionnaireId(availableQuestionnaireIds[0]);
  }, [availableQuestionnaireIds, questionnaireId, selectDraftQuestionnaireId, view]);

  useEffect(() => {
    const id = questionnaireId.trim();
    if (!id) {
      return undefined;
    }

    let cancelled = false;
    const definitionById = new Map<string, NostrEvent>();
    const stateById = new Map<string, NostrEvent>();
    const responseById = new Map<string, NostrEvent>();
    const publicResponseById = new Map<string, QuestionnaireBlindResponseEntry>();
    const provisionalResponseById = new Map<string, QuestionnaireProvisionalResponseEntry>();
    const publicDecisionById = new Map<string, QuestionnaireSubmissionDecisionEntry>();
    const authorisedDecisions = decisionFilter();
    const resultById = new Map<string, NostrEvent>();
    let diagnostics: Parameters<typeof applyQuestionnaireSnapshot>[0]["diagnostics"];
    const batch = resultBatch(async () => {
      const definitionEvents = [...definitionById.values()];
      const definition = selectLatestQuestionnaireDefinition(definitionEvents);
      if (!definition) return;
      const publicResponseEntries = [...publicResponseById.values()];
      const proofVerdicts = await verifyQuestionnaireBlindResponseProofVerdicts({
        entries: publicResponseEntries,
        publicKey: definition.blindSigningPublicKey ?? null,
      });
      const decisions = await authorisedDecisions([...publicDecisionById.values()], id, coordinatorNpub, questionnaireRelayPublishHints);
      if (cancelled) return;
      applyQuestionnaireSnapshot({
        definitionEvents,
        stateEvents: [...stateById.values()],
        responseEvents: [...responseById.values()],
        publicResponseEntries,
        proofVerdicts,
        provisionalResponseEntries: [...provisionalResponseById.values()],
        publicDecisionEntries: decisions,
        resultEvents: [...resultById.values()],
        diagnostics,
      });
    }, () => setStatus("Refresh failed."));

    const loadInitialBackfill = async () => {
      const responseFetchLimit = calculateCoordinatorResponseFetchLimit();
      const [definitionFetch, stateFetch, responseFetch, publicResponseFetch, provisionalResponseFetch, publicDecisionFetch, resultFetch] = await Promise.all([
        fetchQuestionnaireEventsWithFallback({
          questionnaireId: id,
          kind: QUESTIONNAIRE_DEFINITION_KIND,
          parseQuestionnaireIdFromEvent: (event) => parseQuestionnaireDefinitionEvent(event)?.questionnaireId ?? null,
          preferKindOnly: true,
          relays: questionnaireRelayPublishHints,
          readRelayLimit: 8,
        }),
        fetchQuestionnaireEventsWithFallback({
          questionnaireId: id,
          kind: QUESTIONNAIRE_STATE_KIND,
          parseQuestionnaireIdFromEvent: (event) => parseQuestionnaireStateEvent(event)?.questionnaireId ?? null,
          preferKindOnly: true,
          relays: questionnaireRelayPublishHints,
          readRelayLimit: 8,
        }),
        fetchQuestionnaireEventsWithFallback({
          questionnaireId: id,
          kind: QUESTIONNAIRE_RESPONSE_PRIVATE_KIND,
          parseQuestionnaireIdFromEvent: (event) => parseQuestionnaireIdFromResponseEvent(event),
          preferKindOnly: true,
          relays: questionnaireRelayPublishHints,
          readRelayLimit: 8,
        }),
        fetchQuestionnaireBlindResponses({
          questionnaireId: id,
          limit: responseFetchLimit,
          readRelayLimit: 8,
          preferKindOnly: true,
          maxPages: COORDINATOR_RESPONSE_FETCH_MAX_PAGES,
          timeBudgetMs: COORDINATOR_RESPONSE_FETCH_TIME_BUDGET_MS,
          relays: questionnaireRelayPublishHints,
        }).catch(() => []),
        fetchQuestionnaireProvisionalResponses({
          questionnaireId: id,
          limit: responseFetchLimit,
          readRelayLimit: 8,
          preferKindOnly: true,
          maxPages: COORDINATOR_RESPONSE_FETCH_MAX_PAGES,
          timeBudgetMs: COORDINATOR_RESPONSE_FETCH_TIME_BUDGET_MS,
          relays: questionnaireRelayPublishHints,
        }).catch(() => []),
        fetchQuestionnaireSubmissionDecisions({
          questionnaireId: id,
          limit: responseFetchLimit,
          readRelayLimit: 8,
          preferKindOnly: true,
          maxPages: COORDINATOR_RESPONSE_FETCH_MAX_PAGES,
          timeBudgetMs: COORDINATOR_RESPONSE_FETCH_TIME_BUDGET_MS,
          relays: questionnaireRelayPublishHints,
        }).catch(() => []),
        fetchQuestionnaireResultSummary({
          questionnaireId: id,
          relays: questionnaireRelayPublishHints,
          limit: 50,
          readRelayLimit: 5,
          preferKindOnly: true,
          maxPages: COORDINATOR_RESPONSE_FETCH_MAX_PAGES,
          timeBudgetMs: COORDINATOR_RESPONSE_FETCH_TIME_BUDGET_MS,
        }).then((entries) => ({
          events: entries.map((entry) => entry.event),
          diagnostics: {
            mode: "kind_only_fallback" as const,
            filteredCount: 0,
            kindOnlyCount: entries.length,
          },
        })),
      ]);
      if (cancelled) {
        return;
      }
      for (const event of definitionFetch.events) {
        definitionById.set(event.id, event);
      }
      for (const event of stateFetch.events) {
        stateById.set(event.id, event);
      }
      for (const event of responseFetch.events) {
        responseById.set(event.id, event);
      }
      mergeEvents(publicResponseById, publicResponseFetch);
      mergeEvents(provisionalResponseById, provisionalResponseFetch);
      mergeEvents(publicDecisionById, publicDecisionFetch);
      for (const event of resultFetch.events) {
        resultById.set(event.id, event);
      }
      diagnostics = {
        definition: definitionFetch.diagnostics,
        state: stateFetch.diagnostics,
        response: responseFetch.diagnostics,
        result: resultFetch.diagnostics,
      };
      batch.schedule();
    };

    let recovering = false;
    const recover = () => {
      if (recovering || document.visibilityState === "hidden") return;
      recovering = true;
      void loadInitialBackfill().catch(() => {
        if (!cancelled) setStatus("Refresh failed.");
      }).finally(() => { recovering = false; });
    };
    recover();
    const recoveryTimer = window.setInterval(recover, 60_000);
    document.addEventListener("visibilitychange", recover);

    const unsubscribe = subscribeQuestionnaireEventKinds({
      questionnaireId: id,
      kinds: [
        QUESTIONNAIRE_DEFINITION_KIND,
        QUESTIONNAIRE_STATE_KIND,
        QUESTIONNAIRE_RESPONSE_PRIVATE_KIND,
        QUESTIONNAIRE_RESPONSE_BLIND_KIND,
        QUESTIONNAIRE_RESPONSE_PROVISIONAL_KIND,
        QUESTIONNAIRE_SUBMISSION_DECISION_KIND,
        QUESTIONNAIRE_RESULT_SUMMARY_KIND,
      ],
      parseQuestionnaireIdFromEvent: (event) => {
        if (event.kind === QUESTIONNAIRE_DEFINITION_KIND) {
          return parseQuestionnaireDefinitionEvent(event)?.questionnaireId ?? null;
        }
        if (event.kind === QUESTIONNAIRE_STATE_KIND) {
          return parseQuestionnaireStateEvent(event)?.questionnaireId ?? null;
        }
        if (event.kind === QUESTIONNAIRE_RESPONSE_PRIVATE_KIND) {
          return parseQuestionnaireIdFromResponseEvent(event);
        }
        if (event.kind === QUESTIONNAIRE_RESPONSE_BLIND_KIND) {
          return parseQuestionnaireBlindResponseEvent(event.content)?.questionnaireId ?? null;
        }
        if (event.kind === QUESTIONNAIRE_RESPONSE_PROVISIONAL_KIND) {
          return parseQuestionnaireProvisionalResponseEvent(event.content)?.questionnaireId ?? null;
        }
        if (event.kind === QUESTIONNAIRE_SUBMISSION_DECISION_KIND) {
          return parseQuestionnaireSubmissionDecisionEvent(event.content)?.questionnaireId ?? null;
        }
        if (event.kind === QUESTIONNAIRE_RESULT_SUMMARY_KIND) {
          try {
            const parsed = JSON.parse(event.content) as { questionnaireId?: string };
            return typeof parsed.questionnaireId === "string" ? parsed.questionnaireId : null;
          } catch {
            return null;
          }
        }
        return null;
      },
      relays: questionnaireRelayPublishHints,
      readRelayLimit: 8,
      limit: 50,
      since: Math.floor(Date.now() / 1000),
      onEvent: (event) => {
        if (event.kind === QUESTIONNAIRE_DEFINITION_KIND) {
          definitionById.set(event.id, event);
          batch.schedule();
          return;
        }
        if (event.kind === QUESTIONNAIRE_STATE_KIND) {
          stateById.set(event.id, event);
          batch.schedule();
          return;
        }
        if (event.kind === QUESTIONNAIRE_RESPONSE_PRIVATE_KIND) {
          responseById.set(event.id, event);
          batch.schedule();
          return;
        }
        if (event.kind === QUESTIONNAIRE_RESPONSE_BLIND_KIND) {
          const response = parseQuestionnaireBlindResponseEvent(event.content);
          if (response && isAuthenticBlindResponseEvent(event, response)) {
            publicResponseById.set(event.id, { event, response });
            batch.schedule();
          }
          return;
        }
        if (event.kind === QUESTIONNAIRE_RESPONSE_PROVISIONAL_KIND) {
          const response = parseQuestionnaireProvisionalResponseEvent(event.content);
          if (response) {
            provisionalResponseById.set(event.id, { event, response });
            batch.schedule();
          }
          return;
        }
        if (event.kind === QUESTIONNAIRE_SUBMISSION_DECISION_KIND) {
          const decision = parseQuestionnaireSubmissionDecisionEvent(event.content);
          if (decision) {
            publicDecisionById.set(event.id, { event, decision });
            batch.schedule();
          }
          return;
        }
        if (event.kind === QUESTIONNAIRE_RESULT_SUMMARY_KIND) {
          resultById.set(event.id, event);
          batch.schedule();
        }
      },
      onError: () => undefined,
    });

    return () => {
      cancelled = true;
      window.clearInterval(recoveryTimer);
      document.removeEventListener("visibilitychange", recover);
      batch.close();
      unsubscribe();
    };
  }, [applyQuestionnaireSnapshot, coordinatorNpub, questionnaireId, questionnaireRelayPublishHints]);

  useEffect(() => {
    const draftQuestionnaireId = questionnaireId.trim();
    const stagedQuestionnaireId = draftQuestionnaireId || null;
    const debugAcceptedCount = Math.max(latestAcceptedCount, props.optionAAcceptedCount ?? 0);
    const definitionPublishQuestionnaireIdTag = definitionPublishDiagnostic.tags.find((tag) => tag[0] === "questionnaire-id")?.[1] ?? null;
    const statePublishQuestionnaireIdTag = statePublishDiagnostic.tags.find((tag) => tag[0] === "questionnaire-id")?.[1] ?? null;
    const statePublishStateTag = statePublishDiagnostic.tags.find((tag) => tag[0] === "state")?.[1] ?? null;
    const idsForContinuity = [
      draftQuestionnaireId || null,
      stagedQuestionnaireId,
      definitionPublishQuestionnaireIdTag,
      statePublishQuestionnaireIdTag,
      latestDefinition?.questionnaireId ?? null,
    ].filter((value): value is string => typeof value === "string" && value.trim().length > 0);
    const uniqueContinuityIds = [...new Set(idsForContinuity)];
    const owner = globalThis as typeof globalThis & {
      __questionnaireCoordinatorDebug?: unknown;
    };
    owner.__questionnaireCoordinatorDebug = {
      questionnaireId: draftQuestionnaireId,
      draftQuestionnaireId,
      stagedQuestionnaireId,
      definitionPublishQuestionnaireIdTag,
      statePublishQuestionnaireIdTag,
      statePublishStateTag,
      continuityIds: uniqueContinuityIds,
      questionnaireIdentityContinuityOk: uniqueContinuityIds.length <= 1,
      coordinatorNpubLoaded: Boolean(coordinatorNpub),
      latestState,
      latestAcceptedCount: debugAcceptedCount,
      latestRejectedCount,
      responseEventsSeen: responseEventCount,
      acceptedResponseCount: debugAcceptedCount,
      rejectedResponseCount: latestRejectedCount,
      lastResponseSeenEventId,
      lastResponseRejectReason,
      latestResultAcceptedCount,
      definitionEventCount,
      stateEventCount,
      responseEventCount,
      resultEventCount,
      definitionReadDiagnostics,
      stateReadDiagnostics,
      responseReadDiagnostics,
      resultReadDiagnostics,
      definitionPublishDiagnostic,
      definitionPublishStartedAt,
      definitionPublishSucceededAt,
      statePublishDiagnostic,
      statePublishStartedAt,
      statePublishSucceededAt,
      resultPublishDiagnostic,
      deploymentMode,
      courseFeedbackAcceptanceEnabled: isCourseFeedbackMode,
      legacyRoundGatingBypassed: isCourseFeedbackMode,
      responseAcceptedViaQuestionnairePlane: debugAcceptedCount > 0,
      responseRejectedBecauseLegacyRoundRequired:
        isCourseFeedbackMode && responseEventCount > 0 && debugAcceptedCount <= 0,
      latestDefinitionQuestionCount: latestDefinition?.questions.length ?? 0,
      latestDefinitionId: latestDefinition?.questionnaireId ?? null,
      localSummaryMatchesPublished: latestResultAcceptedCount === null
        ? null
        : latestResultAcceptedCount === debugAcceptedCount,
      hasDefinition: Boolean(latestDefinition),
      status,
    };
  }, [
    coordinatorNpub,
    deploymentMode,
    definitionEventCount,
    definitionPublishDiagnostic,
    definitionPublishStartedAt,
    definitionPublishSucceededAt,
    definitionReadDiagnostics,
    latestAcceptedCount,
    latestDefinition,
    latestRejectedCount,
    props.optionAAcceptedCount,
    lastResponseSeenEventId,
    lastResponseRejectReason,
    latestResultAcceptedCount,
    latestState,
    questionnaireId,
    responseReadDiagnostics,
    resultReadDiagnostics,
    resultPublishDiagnostic,
    responseEventCount,
    statePublishDiagnostic,
    statePublishStartedAt,
    statePublishSucceededAt,
    stateReadDiagnostics,
    resultEventCount,
    stateEventCount,
    status,
    isCourseFeedbackMode,
  ]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const parentOwnsIdentityReset = props.coordinatorNsec !== undefined || props.coordinatorNpub !== undefined;
    const handleQuestionnaireIdReset = (event: Event) => {
      const nextId = (event as CustomEvent<{ questionnaireId?: string }>).detail?.questionnaireId?.trim();
      selectDraftQuestionnaireId(nextId || generateQuestionnaireId());
    };
    const handleCoordinatorNewIdentity = () => {
      if (parentOwnsIdentityReset) {
        return;
      }
      selectDraftQuestionnaireId(resetStoredQuestionnaireDraftId());
      generateWorkerCredentials();
    };
    window.addEventListener(QUESTIONNAIRE_ID_RESET_EVENT, handleQuestionnaireIdReset);
    window.addEventListener("auditable-voting:coordinator-new", handleCoordinatorNewIdentity);
    return () => {
      window.removeEventListener(QUESTIONNAIRE_ID_RESET_EVENT, handleQuestionnaireIdReset);
      window.removeEventListener("auditable-voting:coordinator-new", handleCoordinatorNewIdentity);
    };
  }, [props.coordinatorNpub, props.coordinatorNsec, selectDraftQuestionnaireId]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    if (view !== "build") {
      return;
    }
    if (selectedQuestionnaireIsKnownPublished) {
      return;
    }
    const nextId = questionnaireId.trim();
    if (!nextId) {
      return;
    }
    window.localStorage.setItem(buildSimpleNamespacedLocalStorageKey(QUESTIONNAIRE_DRAFT_ID_STORAGE_KEY), nextId);
    const snapshot: StoredQuestionnaireDraft = {
      questionnaireId: nextId,
      title,
      description,
      closeTimerEnabled,
      closeAfterMinutes,
      closeTimerUnit,
      voterGroups,
      questions,
      delegationMode,
      delegatedWorkerNpub,
      delegatedWorkerControlRelays,
      delegatedWorkerExpiryEnabled,
      delegatedWorkerExpiryMinutes,
      delegatedWorkerCapabilities,
      privateWorkerEnabled,
      privateWorkerDmRelays,
      privateWorkerBatchThreshold,
      privateWorkerSubmissionDeadline,
      generatedWorkerNsec,
      generatedWorkerNpub,
      generatedWorkerCoordinatorNpub,
      generalInvitePowEnabled,
      generalInvitePowDifficulty,
      questionnaireRelays: questionnaireRelaysInput,
    };
    window.localStorage.setItem(
      buildSimpleNamespacedLocalStorageKey(QUESTIONNAIRE_DRAFT_DATA_STORAGE_KEY),
      JSON.stringify(snapshot),
    );
  }, [
    closeAfterMinutes,
    closeTimerEnabled,
    closeTimerUnit,
    delegatedWorkerCapabilities,
    delegatedWorkerControlRelays,
    delegatedWorkerExpiryEnabled,
    delegatedWorkerExpiryMinutes,
    delegatedWorkerNpub,
    delegationMode,
    description,
    privateWorkerBatchThreshold,
    privateWorkerDmRelays,
    privateWorkerEnabled,
    privateWorkerSubmissionDeadline,
    generatedWorkerNpub,
    generatedWorkerNsec,
    generatedWorkerCoordinatorNpub,
    generalInvitePowDifficulty,
    generalInvitePowEnabled,
    questionnaireRelaysInput,
    questionnaireId,
    questions,
    selectedQuestionnaireIsKnownPublished,
    title,
    voterGroups,
    view,
  ]);

  useEffect(() => {
    if (view !== "build" || !activePublishedDefinition) {
      appliedPublishedDefinitionKeyRef.current = "";
      return;
    }
    const definitionKey = JSON.stringify(comparableDefinitionDraftShape(activePublishedDefinition));
    if (appliedPublishedDefinitionKeyRef.current === definitionKey) {
      return;
    }
    appliedPublishedDefinitionKeyRef.current = definitionKey;

    const closeDurationSeconds = definitionCloseDurationSeconds(activePublishedDefinition);
    const hasCloseTimer = closeDurationSeconds > 0 && closeDurationSeconds < QUESTIONNAIRE_TIMER_DISABLED_CLOSE_SECONDS;
    setTitle(translatedText(activePublishedDefinition.title, activePublishedDefinition.translations?.title));
    setDescription(translatedText(activePublishedDefinition.description ?? "", activePublishedDefinition.translations?.description));
    setCloseTimerEnabled(hasCloseTimer);
    setCloseAfterMinutes(hasCloseTimer ? String(Math.max(1, Math.round(closeDurationSeconds / 60))) : QUESTIONNAIRE_TIMER_FALLBACK_MINUTES);
    setCloseTimerUnit("minutes");
    setVoterGroups(normaliseStoredVoterGroups(activePublishedDefinition.voterGroups));
    setGeneralInvitePowEnabled((activePublishedDefinition.generalInvitePowDifficulty ?? 0) > 0);
    setGeneralInvitePowDifficulty(String(activePublishedDefinition.generalInvitePowDifficulty ?? 8));
    setQuestions(normaliseStoredQuestions(activePublishedDefinition.questions));
    const relayInput = formatQuestionnaireRelayInputFromDefinition(activePublishedDefinition);
    props.onQuestionnaireRelaysInputChange?.(relayInput);
    setUseDefaultSetupRelays(relayInput.length === 0);
  }, [activePublishedDefinition, props.onQuestionnaireRelaysInputChange, view]);

  function updateQuestion(index: number, updater: (question: QuestionnaireQuestionDraft) => QuestionnaireQuestionDraft) {
    setQuestions((current) => {
      const updated = current.map((entry, entryIndex) => (
        entryIndex === index ? updater(entry) : entry
      ));
      return alignQuestionBallotGroups(updated);
    });
  }

  function addVoterGroup() {
    const label = newVoterGroupLabel.trim();
    if (!label || voterGroups.length >= 100) {
      return;
    }
    const labelKey = label.toLowerCase();
    if (voterGroups.some((group) => group.label.trim().toLowerCase() === labelKey)) {
      setStatus("Voter group names must be unique.");
      return;
    }
    setVoterGroups((current) => [...current, { id: generateVoterGroupId(), label }]);
    setNewVoterGroupLabel("");
    setStatus(null);
  }

  function updateVoterGroupLabel(id: string, label: string) {
    setVoterGroups((current) => current.map((group) => group.id === id ? { ...group, label } : group));
  }

  function removeVoterGroup(id: string) {
    if (questions.some((question) => questionRequiredScope(question) === id)) {
      setStatus("Move questions back to Main before removing this voter group.");
      return;
    }
    setVoterGroups((current) => current.filter((group) => group.id !== id));
  }

function setQuestionType(index: number, type: QuestionnaireQuestionDraft["type"]) {
    updateQuestion(index, (entry) => {
      if (entry.type === type) {
        return entry;
      }
      const questionId = entry.questionId;
      const prompt = entry.prompt;
      const required = entry.required;
      const carrySlot = (next: QuestionnaireQuestionDraft) => bumpQuestionBallotSlotVersion({
        ...next,
        showIf: entry.showIf,
        ballotGroup: normaliseQuestionnaireBallotGroup(entry.requiredScope ?? entry.ballotGroup),
        ballotSlot: entry.ballotSlot ?? null,
      });
      if (type === "multiple_choice") {
        return carrySlot(createMultipleChoiceQuestion(questionId, prompt, required));
      }
      if (type === "rank") {
        return carrySlot(createRankQuestion(questionId, prompt, required ? 1 : 0));
      }
      if (type === "free_text") {
        return carrySlot(createFreeTextQuestion(questionId, prompt, required));
      }
      return carrySlot(createYesNoQuestion(questionId, prompt, required));
    });
  }

  function duplicateQuestion(index: number) {
    setQuestions((current) => {
      const source = current[index];
      if (!source) {
        return current;
      }
      const duplicateId = deriveNextQuestionId(current);
      const duplicated = {
        ...source,
        questionId: duplicateId,
        ballotSlot: source.ballotSlot ? { ...source.ballotSlot } : null,
      };
      return alignQuestionBallotGroups([...current.slice(0, index + 1), duplicated, ...current.slice(index + 1)]);
    });
  }

  function setQuestionBallotGroup(index: number, ballotGroup: string) {
    const requiredScope = normaliseQuestionnaireBallotGroup(ballotGroup);
    updateQuestion(index, (entry) => bumpQuestionBallotSlotVersion({
      ...entry,
      requiredScope,
      ballotGroup: requiredScope,
    }));
  }

  function moveQuestion(index: number, direction: -1 | 1) {
    setQuestions((current) => {
      const tree = buildQuestionEditorTree(current);
      function moveSibling(nodes: QuestionEditorNode<QuestionnaireQuestionDraft>[]): boolean {
        const position = nodes.findIndex(node => node.index === index);
        if (position >= 0) {
          const target = position + direction;
          if (target < 0 || target >= nodes.length) return false;
          [nodes[position], nodes[target]] = [nodes[target], nodes[position]];
          return true;
        }
        return nodes.some(node => moveSibling(node.children));
      }
      if (!moveSibling(tree)) return current;
      function flatten(nodes: QuestionEditorNode<QuestionnaireQuestionDraft>[]): QuestionnaireQuestionDraft[] {
        return nodes.flatMap(node => [node.question, ...flatten(node.children)]);
      }
      return alignQuestionBallotGroups(flatten(tree));
    });
  }

  function deleteQuestion(index: number) {
    setQuestions((current) => {
      if (current.length <= 1) {
        const existing = current[index] ?? current[0] ?? createYesNoQuestion("q1");
        return [clearQuestionDraft(existing)];
      }
      return alignQuestionBallotGroups(current.filter((_, currentIndex) => currentIndex !== index));
    });
  }

  function addQuestion() {
    setQuestions((current) => {
      const previous = current[current.length - 1] ?? null;
      const previousBallotIndex = previous
        ? ballotSlotIndexForQuestion(previous)
        : 1;
      const previousBallotVersion = Number.isFinite(previous?.ballotSlot?.version)
        ? Math.max(1, Math.floor(previous?.ballotSlot?.version as number))
        : 1;
      const question = withQuestionBallotSlot(
        createYesNoQuestion(deriveNextQuestionId(current), "", true),
        current.length,
        {
          slotIndex: previousBallotIndex,
          version: previousBallotVersion,
        },
      );
      return alignQuestionBallotGroups([...current, question]);
    });
  }

  function addFollowUpQuestion(index: number) {
    if (questionnaireEditorLocked) return;
    followUpFocusIndexRef.current = index + 1;
    setQuestions((current) => {
      const parent = current[index];
      if (!parent || (parent.type !== "yes_no" && parent.type !== "multiple_choice")) return current;
      if (parent.type === "multiple_choice" && parent.options.length === 0) return current;
      const requiredScope = questionRequiredScope(parent);
      const followUp = withQuestionBallotSlot({
        ...createYesNoQuestion(deriveNextQuestionId(current), "", true),
        requiredScope,
        ballotGroup: requiredScope,
        showIf: { dependsOnQuestionId: parent.questionId, requiredAnswer: defaultRequiredAnswerForQuestion(parent) },
      }, index + 1, { slotIndex: ballotSlotIndexForQuestion(parent), version: parent.ballotSlot?.version });
      return alignQuestionBallotGroups([...current.slice(0, index + 1), followUp, ...current.slice(index + 1)]);
    });
  }

  const resolveBlindSigningPublicKey = useCallback(() => {
    const fromProps = props.blindSigningPublicKey ?? null;
    if (fromProps) {
      return fromProps;
    }
    const electionId = questionnaireId.trim();
    const coordinator = coordinatorNpub.trim();
    if (!electionId || !coordinator) {
      return null;
    }
    const localState = loadCoordinatorState({
      coordinatorNpub: coordinator,
      electionId,
    });
    const fromPrivateKey = localState?.blindSigningPrivateKey
      ? toQuestionnaireBlindPublicKey(localState.blindSigningPrivateKey)
      : null;
    const resolved = fromPrivateKey
      ?? localState?.election.blindSigningPublicKey
      ?? loadElectionSummary(electionId)?.blindSigningPublicKey
      ?? null;
    if (resolved) {
      setRecoveredBlindSigningPublicKey(resolved);
    }
    return resolved;
  }, [coordinatorNpub, props.blindSigningPublicKey, questionnaireId]);

  useEffect(() => {
    setRecoveredBlindSigningPublicKey(props.blindSigningPublicKey ?? null);
    if (!props.blindSigningPublicKey) {
      resolveBlindSigningPublicKey();
    }
  }, [props.blindSigningPublicKey, resolveBlindSigningPublicKey]);

  const effectiveBlindSigningPublicKey = props.blindSigningPublicKey ?? recoveredBlindSigningPublicKey;

  const builtDefinition = useMemo(() => {
    if (!coordinatorNpub.trim() || !questionnaireId.trim()) {
      return null;
    }
    let closeMinutes: number | undefined;
    if (closeTimerEnabled) {
      const closeAmount = Number.parseFloat(closeAfterMinutes);
      if (!Number.isFinite(closeAmount) || closeAmount <= 0) {
        return null;
      }
      closeMinutes = closeAmount * closeTimerUnitToMinutes(closeTimerUnit);
    }
    const powDifficulty = Number.parseInt(generalInvitePowDifficulty, 10);
    if (generalInvitePowEnabled && (!Number.isInteger(powDifficulty) || powDifficulty < 0 || powDifficulty > 24)) {
      return null;
    }
    const privateWorker = privateWorkerEnabled ? {
      npub: normaliseWorkerNpub(delegatedWorkerNpub),
      dmRelays: sanitizeWorkerRelays(privateWorkerDmRelays),
      batchThreshold: Number.parseInt(privateWorkerBatchThreshold, 10),
      submissionDeadline: privateWorkerSubmissionDeadline.trim(),
    } : undefined;
    return buildDefinition({
      questionnaireId: questionnaireId.trim(),
      coordinatorPubkey: coordinatorNpub,
      title: trimLocalisableText(title),
      description: trimLocalisableText(description),
      closeAfterMinutes: closeMinutes,
      questionnaireRelays: questionnaireRelayMetadata,
      voterGroups,
      questions,
      blindSigningPublicKey: effectiveBlindSigningPublicKey ?? null,
      generalInvitePowDifficulty: generalInvitePowEnabled ? powDifficulty : 0,
      privateWorker,
    });
  }, [closeAfterMinutes, closeTimerEnabled, closeTimerUnit, coordinatorNpub, delegatedWorkerNpub, description, effectiveBlindSigningPublicKey, generalInvitePowDifficulty, generalInvitePowEnabled, privateWorkerBatchThreshold, privateWorkerDmRelays, privateWorkerEnabled, privateWorkerSubmissionDeadline, questionnaireId, questionnaireRelayMetadata, questions, title, voterGroups]);

  const selectedWorkerStatus = useMemo(() => {
    const workerNpub = normaliseWorkerNpub(delegatedWorkerNpub);
    if (!workerNpub) {
      return null;
    }
    return availableWorkerStatuses.find((entry) => entry.workerNpub === workerNpub) ?? null;
  }, [availableWorkerStatuses, delegatedWorkerNpub]);

  const { connectionTone, delegationStatusLabel, heartbeatMs, guardianOnline } = guardianSignal({
    coordinatorNpub, questionnaireId, delegatedWorkerNpub, selectedWorkerStatus, workerStatusNow,
    activeWorkerDelegation, lastWorkerRevocationState, configuringGuardian, guardianFailed, quickStartAt,
  });
  const guardianConfigured = connectionTone === "active" || connectionTone === "sent";
  const awaitingQuickStart = quickStartAt !== null && workerStatusNow - quickStartAt <= 30000;
  const [showGuardianKey, setShowGuardianKey] = useState(false);
  useEffect(() => setShowGuardianKey(false), [guardianTarget, generatedWorkerNsec]);
  useEffect(() => {
    if (!showGuardianKey) return;
    const timer = window.setTimeout(() => setShowGuardianKey(false), 30000);
    return () => window.clearTimeout(timer);
  }, [showGuardianKey]);
  const paperWarning = selectedWorkerStatus?.workerVersion === "0.1.52"
    ? t("guardianPaperWarning") : null;
  useEffect(() => {
    const summaryIssuerNpub = loadElectionSummary(questionnaireId)?.issueBlindTokensWorker?.workerNpub ?? null;
    props.onIssuerStatusChange?.({
      mode: delegationMode,
      workerNpub: activeWorkerDelegation?.workerNpub ?? selectedWorkerStatus?.workerNpub ?? null,
      heartbeatAt: selectedWorkerStatus?.heartbeatAt ?? null,
      delegationId: delegationStatusLabel === "Active" || delegationStatusLabel === "Configuration sent"
        ? activeWorkerDelegation?.delegationId ?? null : null,
      roundConfirmed: delegationStatusLabel === "Active",
      summaryIssuerNpub,
    });
  }, [
    activeWorkerDelegation,
    delegationMode,
    delegationStatusLabel,
    props.onIssuerStatusChange,
    questionnaireId,
    selectedWorkerStatus,
  ]);
  useEffect(() => {
    props.onGuardianSignal?.({ delegationStatusLabel, connectionTone });
  }, [delegationStatusLabel, connectionTone, props.onGuardianSignal]);
  const dashboardCoordinatorIdentity = useMemo(() => {
    const active = activeWorkerDelegation;
    if (active && lastWorkerRevocationState !== "revoked") {
      const expiresAtMs = Date.parse(active.expiresAt);
      const expired = Number.isFinite(expiresAtMs) && expiresAtMs <= Date.now();
      if (!expired) {
        const workerNpub = selectedWorkerStatus?.delegationId === active.delegationId
          ? selectedWorkerStatus.workerNpub
          : active.workerNpub;
        return {
          label: t("guardian"),
          text: normaliseWorkerNpub(workerNpub),
        };
      }
    }
    return {
      label: t("roleOrganiser"),
      text: coordinatorNpub.trim() || t("unknownValue"),
    };
  }, [activeWorkerDelegation, coordinatorNpub, lastWorkerRevocationState, selectedWorkerStatus, t]);
  const workerReleaseBaseUrl = "https://github.com/tidley/auditable-voting/releases/latest/download";
  const workerLinuxArm64DownloadUrl = `${workerReleaseBaseUrl}/auditable-voting-worker-linux-arm64.tar.gz`;
  const workerLinuxArmv7DownloadUrl = `${workerReleaseBaseUrl}/auditable-voting-worker-linux-armv7.tar.gz`;
  const workerWindowsDownloadUrl = `${workerReleaseBaseUrl}/auditable-voting-worker-windows-x64.zip`;
  const workerMacOsArm64DownloadUrl = `${workerReleaseBaseUrl}/auditable-voting-worker-macos-arm64.tar.gz`;
  const helperRelayList = useMemo(
    () => parseDelegatedControlRelays(delegatedWorkerControlRelays).join(","),
    [delegatedWorkerControlRelays],
  );
  const workerLauncherTargets = useMemo<Record<string, WorkerLauncherTarget>>(() => ({
    linuxX64: {
      assetFilename: "auditable-voting-worker-linux-x64-musl.tar.gz",
      assetUrl: GUARDIAN_LINUX_URL,
      sha256: GUARDIAN_LINUX_SHA256,
      minimumVersion: "0.1.53",
      binaryFilename: "auditable-voting-worker-linux-x64",
      legacyBinaryFilename: "auditable-voting-worker",
      shell: "bash",
    },
    linuxArm64: {
      assetFilename: "auditable-voting-worker-linux-arm64.tar.gz",
      assetUrl: workerLinuxArm64DownloadUrl,
      binaryFilename: "auditable-voting-worker-linux-arm64",
      legacyBinaryFilename: "auditable-voting-worker",
      shell: "bash",
    },
    linuxArmv7: {
      assetFilename: "auditable-voting-worker-linux-armv7.tar.gz",
      assetUrl: workerLinuxArmv7DownloadUrl,
      binaryFilename: "auditable-voting-worker-linux-armv7",
      legacyBinaryFilename: "auditable-voting-worker",
      shell: "bash",
    },
    windowsX64: {
      assetFilename: "auditable-voting-worker-windows-x64.zip",
      assetUrl: workerWindowsDownloadUrl,
      binaryFilename: "auditable-voting-worker-windows-x64.exe",
      legacyBinaryFilename: "auditable-voting-worker.exe",
      shell: "powershell",
    },
    macosArm64: {
      assetFilename: "auditable-voting-worker-macos-arm64.tar.gz",
      assetUrl: workerMacOsArm64DownloadUrl,
      binaryFilename: "auditable-voting-worker-macos-arm64",
      legacyBinaryFilename: "auditable-voting-worker",
      shell: "bash",
    },
  }), [
    workerLinuxArm64DownloadUrl,
    workerLinuxArmv7DownloadUrl,
    workerMacOsArm64DownloadUrl,
    workerWindowsDownloadUrl,
  ]);
  const selectedWorkerLauncherTarget = workerLauncherTargets[selectedWorkerDownloadTarget];
  const workerDirectCommand = useMemo(() => buildWorkerDirectCommand({
    target: selectedWorkerLauncherTarget,
    coordinatorNpub,
    workerNsec: generatedWorkerNsec,
    workerRelays: helperRelayList,
    dmRelays: deriveWorkerDmRelays(delegatedWorkerControlRelays),
  }), [coordinatorNpub, delegatedWorkerControlRelays, generatedWorkerNsec, helperRelayList, selectedWorkerLauncherTarget]);
  async function copyWorkerCommand(value: string, key: string) {
    const copied = await tryWriteClipboard(value);
    if (copied) {
      showCopyLabel(key);
      if (key === "worker-direct-command") {
        autoConfirmWorkerKeyRef.current = null;
        setGuardianFailed(false);
        setWorkerStatusNotice("");
        setQuickStart({ target: guardianTarget, copiedAt: Date.now() });
      }
    } else {
      setWorkerStatusNotice("guardianCopyFailed");
    }
  }
  const lastParticipantCountPublishKeyRef = useRef("");

  const titleReady = resolveLocalised(title, "en").trim().length > 0;
  const descriptionReady = resolveLocalised(description, "en").trim().length > 0;
  const hasQuestion = questions.length > 0;
  const hasKnownVoter = (props.knownVoterCount ?? 0) > 0;
  const questionsValid = questions.length > 0 && questions.every((question) => isQuestionDraftValid(question));
  const publishPreconditionsReady = titleReady && descriptionReady && hasQuestion && questionsValid;
  const publishValidation = useMemo(
    () => (builtDefinition ? validateQuestionnaireDefinition(builtDefinition) : null),
    [builtDefinition],
  );
  useEffect(() => {
    if (view === "build" && builtDefinition && publishValidation?.valid && !publishedDefinition) {
      if (selectedQuestionnaireSummaryState && selectedQuestionnaireSummaryState !== "draft") {
        return;
      }
      storeCachedQuestionnaireDefinition(builtDefinition, "draft");
    }
  }, [builtDefinition, publishValidation?.valid, publishedDefinition, selectedQuestionnaireSummaryState, view]);
  const canPublishDraft = Boolean(
    builtDefinition
    && !publishedDefinition
    && coordinatorNsec.trim()
    && publishValidation?.valid
    && publishPreconditionsReady,
  );
  const currentState: QuestionnaireStateValue = publishedDefinition
    ? (latestState ?? selectedSummaryQuestionnaireState ?? "open")
    : "draft";
  const activeStateEvent = publishedDefinition ? latestStateEvent : null;
  const canCloseQuestionnaire = currentState === "open" && Boolean(activePublishedDefinition) && coordinatorNsec.trim() && coordinatorNpub.trim();
  const canPublishResults = Boolean(
    activePublishedDefinition
    && coordinatorNsec.trim()
    && coordinatorNpub.trim()
    && (currentState === "closed" || currentState === "results_published"),
  );
  useEffect(() => {
    if (!publishedDefinition || !coordinatorNsec.trim() || !coordinatorNpub.trim() || !questionnaireId.trim()) {
      return;
    }
    void publishParticipantCountSnapshot({ silent: true });
  }, [coordinatorNsec, coordinatorNpub, publishedDefinition, props.knownVoterCount, questionnaireId]);
  useEffect(() => {
    props.onStatusChange?.({
      questionnaireId: questionnaireId.trim(),
      state: currentState,
      acceptedCount: latestAcceptedCount,
      rejectedCount: latestRejectedCount,
      payloadMode: "Encrypted",
    });
  }, [currentState, latestAcceptedCount, latestRejectedCount, props.onStatusChange, questionnaireId]);
  const acceptedResponsesForDisplay = useMemo(() => (
    mergeAcceptedResponsesForCoordinator([
      ...latestAcceptedResponses,
      ...(props.optionAAcceptedResponses ?? []),
    ])
  ), [latestAcceptedResponses, props.optionAAcceptedResponses]);
  const displayAcceptedCount = Math.max(acceptedResponsesForDisplay.length, props.optionAAcceptedCount ?? 0);
  // Keep the coordinator display in step with the observer: a published total is
  // authoritative only once it covers every response currently loaded locally.
  const latestResultSummaryMatchesLoadedResponses = latestResultSummary
    ? latestResultSummary.acceptedResponseCount + latestResultSummary.rejectedResponseCount > 0
      && latestResultSummary.acceptedResponseCount >= displayAcceptedCount
      && latestResultSummary.rejectedResponseCount >= latestRejectedCount
    : false;
  const knownVoterCount = props.knownVoterCount ?? 0;
  const buildStateLabel = !publishedDefinition
    ? t("statusDraft")
    : activeStateEvent?.state === "closed" && activeStateEvent.closedBy === "audit_proxy"
      ? t("statusClosedByAuditProxy")
      : currentState === "results_published"
        ? t("counted")
        : currentState === "closed"
          ? t("ended")
          : currentState === "open"
          ? t("open")
          : t("statusDraft");
  const checklistDescriptionAdded = resolveLocalised(description, "en").trim().length > 0;
  const readinessItems = useMemo<QuestionnaireReadinessItem[]>(() => ([
    {
      id: "basics",
      label: t("readinessTitleDescription"),
      shortLabel: t("readinessInfo"),
      complete: titleReady && checklistDescriptionAdded,
      stageLabel: "1",
      group: "questionnaire",
      action: "setup_basics",
    },
    {
      id: "answers",
      label: t("actionAddQuestion"),
      shortLabel: t("readinessQuestions"),
      complete: questionsValid,
      stageLabel: "2",
      group: "questionnaire",
      action: "setup_questions",
    },
    {
      id: "publish",
      label: t("readinessPublished"),
      shortLabel: t("readinessPub"),
      complete: Boolean(publishedDefinition),
      stageLabel: "3",
      group: "session",
      action: publishedDefinition ? "open_session" : undefined,
    },
    {
      id: "proxy",
      label: t("readinessProxySetup"),
      shortLabel: t("readinessProxy"),
      complete: Boolean(activeWorkerDelegation),
      disabled: !publishedDefinition,
      optional: true,
      stageLabel: "3a",
      group: "session",
      action: "setup_proxy",
    },
    {
      id: "invite",
      label: t("readinessResultsVoters"),
      shortLabel: t("readinessVoters"),
      complete: knownVoterCount > 0 || displayAcceptedCount > 0,
      disabled: !publishedDefinition,
      stageLabel: "4",
      group: "session",
      action: "invite_voters",
    },
  ]), [activeWorkerDelegation, checklistDescriptionAdded, displayAcceptedCount, knownVoterCount, publishedDefinition, questionsValid, titleReady, t]);
  useEffect(() => {
    props.onReadinessChange?.(readinessItems);
  }, [props.onReadinessChange, readinessItems]);
  const currentQuestionnaireId = questionnaireId.trim();
  const selectedQuestionnaireOptions = view === "build"
    ? sortQuestionnaireIdsBySessionOrder(new Set([
      ...availableQuestionnaireIds.filter((id) => (
        id === currentQuestionnaireId
        || loadElectionSummary(id)?.state !== "draft"
      )),
      ...(currentQuestionnaireId ? [currentQuestionnaireId] : []),
    ]))
    : availablePublishedQuestionnaireIds.length > 0
      ? availablePublishedQuestionnaireIds
      : (currentQuestionnaireId ? [currentQuestionnaireId] : []);
  const questionnaireOptionLabel = (id: string) => {
    const selectedId = questionnaireId.trim();
    const selectedPublishedTitle = activePublishedDefinition?.questionnaireId === selectedId
      ? resolveLocalised(activePublishedDefinition.title, locale).trim()
      : "";
    const selectedDraftTitle = view === "build" && id === selectedId
      ? resolveLocalised(title, locale).trim()
      : "";
    const savedTitle = availableQuestionnaireTitles[id]?.trim() ?? "";
    const availableTitle = id === selectedId && !selectedQuestionnaireIsKnownPublished && savedTitle === "Should the proposal pass?"
      ? t("samplePrompt") : savedTitle;
    if (view === "build" && id === selectedId) {
      const liveBuildTitle = selectedQuestionnaireIsKnownPublished
        ? selectedPublishedTitle || availableTitle || selectedDraftTitle
        : selectedDraftTitle;
      return liveBuildTitle ? `${liveBuildTitle} - ${id}` : id;
    }
    const labelTitle = id === selectedId
      ? availableTitle || selectedPublishedTitle || selectedDraftTitle
      : availableTitle;
    return labelTitle ? `${labelTitle} - ${id}` : id;
  };
  const coordinatorQuestionSummaries = useMemo(() => {
    if (!activePublishedDefinition) {
      return [];
    }
    if (latestResultSummaryMatchesLoadedResponses && latestResultSummary?.questionSummaries.length) {
      return latestResultSummary.questionSummaries;
    }
    return buildQuestionnaireResultSummary({
      definition: activePublishedDefinition,
      coordinatorPubkey: coordinatorNpub.trim(),
      acceptedResponses: acceptedResponsesForDisplay,
      rejectedResponses: [],
    }).questionSummaries;
  }, [acceptedResponsesForDisplay, activePublishedDefinition, coordinatorNpub, latestResultSummary, latestResultSummaryMatchesLoadedResponses]);
  const coordinatorResponseDetails = useMemo<QuestionnaireResultsDashboardResponseDetail[]>(() => (
    acceptedResponsesForDisplay.map((response) => ({
      event: {
        id: response.eventId,
        created_at: response.payload.submittedAt,
      },
      accepted: true,
      includedInLatestPublish: currentState === "results_published",
      decryptedAnswerQuestionIds: deriveAcceptedResponseDecryptedAnswerQuestionIds(response),
      response: {
        responseId: response.payload.responseId,
        authorPubkey: response.authorPubkey,
        submittedAt: response.payload.submittedAt,
        tokenCommitment: response.tokenCommitment ?? response.envelope.payloadHash ?? null,
        answers: response.payload.answers,
      },
    }))
  ), [acceptedResponsesForDisplay, currentState]);
  useEffect(() => {
    props.onResponseDetailsChange?.(coordinatorResponseDetails);
  }, [coordinatorResponseDetails, props.onResponseDetailsChange]);
  const questionResultCards = useMemo(() => {
    if (!activePublishedDefinition) {
      return [];
    }
    const acceptedTotal = acceptedResponsesForDisplay.length;
    return activePublishedDefinition.questions.map((question, index) => {
      if (question.type === "yes_no") {
        let yesCount = 0;
        let noCount = 0;
        for (const response of acceptedResponsesForDisplay) {
          const answer = response.payload.answers.find((entry) => entry.questionId === question.questionId);
          if (answer?.answerType === "yes_no") {
            if (answer.value) {
              yesCount += 1;
            } else {
              noCount += 1;
            }
          }
        }
        return {
          questionId: question.questionId,
          index,
          prompt: question.prompt,
          typeBadge: "Yes / No",
          kind: "yes_no" as const,
          yesCount,
          noCount,
          acceptedTotal,
        };
      }
      if (question.type === "multiple_choice") {
        const optionCounts = new Map(question.options.map((option) => [option.optionId, 0]));
        for (const response of acceptedResponsesForDisplay) {
          const answer = response.payload.answers.find((entry) => entry.questionId === question.questionId);
          if (answer?.answerType === "multiple_choice") {
            for (const optionId of answer.selectedOptionIds) {
              optionCounts.set(optionId, (optionCounts.get(optionId) ?? 0) + 1);
            }
          }
        }
        return {
          questionId: question.questionId,
          index,
          prompt: question.prompt,
          typeBadge: "Multiple choice",
          kind: "multiple_choice" as const,
          rows: question.options.map((option) => ({
            optionId: option.optionId,
            label: option.label,
            count: optionCounts.get(option.optionId) ?? 0,
          })),
          acceptedTotal,
        };
      }

      if (question.type === "rank") {
        const optionScores = new Map(question.options.map((option) => [option.optionId, 0]));
        const rankCounts = new Map(question.options.map((option) => [option.optionId, new Map<number, number>()]));
        let blankResponseCount = 0;
        for (const response of acceptedResponsesForDisplay) {
          const answer = response.payload.answers.find((entry) => entry.questionId === question.questionId);
          const rankedOptionIds = answer?.answerType === "rank"
            ? normaliseRankedOptionIds(question, answer.rankedOptionIds)
            : [];
          if (rankedOptionIds.length === 0) {
            blankResponseCount += 1;
          }
          const scores = calculateRankQuestionScores(question, rankedOptionIds);
          for (const [optionId, score] of Object.entries(scores)) {
            optionScores.set(optionId, (optionScores.get(optionId) ?? 0) + score);
            const counts = rankCounts.get(optionId);
            if (counts) {
              counts.set(score, (counts.get(score) ?? 0) + 1);
            }
          }
        }
        const rows = question.options
          .map((option) => ({
            optionId: option.optionId,
            label: option.label,
            score: optionScores.get(option.optionId) ?? 0,
            firstChoiceCount: rankCounts.get(option.optionId)?.get(question.options.length) ?? 0,
          }))
          .sort((left, right) => right.score - left.score || resolveLocalised(left.label, "en").localeCompare(resolveLocalised(right.label, "en")));
        return {
          questionId: question.questionId,
          index,
          prompt: question.prompt,
          typeBadge: "Ranked",
          kind: "rank" as const,
          rows,
          acceptedTotal,
          blankResponseCount,
        };
      }

      const responses = acceptedResponsesForDisplay
        .map((entry) => {
          const answer = entry.payload.answers.find((answerEntry) => answerEntry.questionId === question.questionId);
          if (answer?.answerType !== "free_text") {
            return null;
          }
          const text = decryptCoordinatorFreeText({
            text: answer.text,
            authorPubkey: entry.authorPubkey,
            coordinatorNsec,
          });
          if (!text.trim()) {
            return null;
          }
          return {
            responderId: deriveActorDisplayId(entry.authorPubkey),
            text,
            submittedAt: entry.payload.submittedAt,
          };
        })
        .filter((entry): entry is { responderId: string; text: string; submittedAt: number } => Boolean(entry));

      return {
        questionId: question.questionId,
        index,
        prompt: question.prompt,
        typeBadge: "Text",
        kind: "text" as const,
        responses,
      };
    });
  }, [acceptedResponsesForDisplay, activePublishedDefinition, coordinatorNsec]);
  const responders = useMemo(() => (
    acceptedResponsesForDisplay
      .map((response) => ({
        markerToken: response.authorPubkey,
        responderId: deriveActorDisplayId(response.authorPubkey),
        submittedAt: response.payload.submittedAt,
      }))
      .sort((left, right) => left.responderId.localeCompare(right.responderId))
  ), [acceptedResponsesForDisplay]);
  const closeAndPublishButtonDisabled = (currentState === "open"
    ? !canCloseQuestionnaire
    : !canPublishResults) || isCloseAndPublishInFlight;
  const hasIncompleteResponses = knownVoterCount > 0 && displayAcceptedCount < knownVoterCount;
  const canExportResults = currentState === "results_published" && Boolean(activePublishedDefinition);
  const showNewRoundPublishOnly = isNewRoundMode && !publishedDefinition;
  const primaryPublishAction: QuestionnairePrimaryPublishAction = !showNewRoundPublishOnly && !publishedDefinition
    ? { label: isDefinitionPublishInFlight ? t("actionGoingLive") : t("actionGoLive"), disabled: !canPublishDraft || isDefinitionPublishInFlight }
    : publishedDefinition && currentState !== "results_published"
      ? {
        label: currentState === "open" ? t("actionCloseAndPublish") : t("actionPublishResults"),
        disabled: closeAndPublishButtonDisabled,
      }
      : null;
  const showPrimaryPublishActionInToolbar = view !== "build" && !props.onPrimaryPublishActionChange;
  useEffect(() => {
    props.onPrimaryPublishActionChange?.(primaryPublishAction);
  }, [primaryPublishAction, props.onPrimaryPublishActionChange]);
  const lastPrimaryPublishActionSignalRef = useRef(0);
  useEffect(() => {
    const signal = props.primaryPublishActionSignal ?? 0;
    if (signal <= 0 || signal === lastPrimaryPublishActionSignalRef.current) {
      return;
    }
    lastPrimaryPublishActionSignalRef.current = signal;
    if (!primaryPublishAction || primaryPublishAction.disabled) {
      return;
    }
    if (!publishedDefinition) {
      setIsDefinitionPublishInFlight(true);
      void publishDefinition().finally(() => setIsDefinitionPublishInFlight(false));
      return;
    }
    requestCloseAndPublishResults();
  }, [primaryPublishAction, props.primaryPublishActionSignal, publishedDefinition]);
  const publishStatusText = useMemo(() => {
    if (isCloseAndPublishInFlight) {
      return currentState === "open" ? "Closing and publishing..." : "Publishing...";
    }
    if (status === "Computing and publishing questionnaire results...") {
      return "Publishing...";
    }
    if (status === "Result publishing failed." || status === "Result publish partially failed.") {
      return "Publish failed";
    }
    if (currentState === "results_published") {
      if (latestResultAcceptedCount !== null && latestResultAcceptedCount !== displayAcceptedCount) {
        return "Summary needs update";
      }
      return null;
    }
    if (displayAcceptedCount > 0 && currentState === "open") {
      return null;
    }
    if (displayAcceptedCount <= 0) {
      return null;
    }
    if (canPublishResults) {
      return "Ready to publish";
    }
    return null;
  }, [canPublishResults, currentState, displayAcceptedCount, isCloseAndPublishInFlight, latestResultAcceptedCount, status]);

  function exportResults() {
    const id = questionnaireId.trim();
    const definition = activePublishedDefinition;
    if (!id || !definition || currentState !== "results_published") {
      setStatus("Results export is available once results are published.");
      return;
    }
    const exportedAt = nowUnix();
    const payload = {
      schemaVersion: 1,
      exportType: "questionnaire_results_export",
      exportedAt,
      questionnaire: {
        questionnaireId: id,
        title: definition.title,
        description: definition.description,
        state: currentState,
        coordinatorNpub,
      },
      counts: {
        accepted: displayAcceptedCount,
        rejected: latestRejectedCount,
        publishedAccepted: latestResultAcceptedCount,
      },
      summary: {
        questionResultCards,
        responders,
      },
      acceptedResponses: acceptedResponsesForDisplay.map((response) => ({
        eventId: response.eventId,
        authorPubkey: response.authorPubkey,
        submittedAt: response.payload.submittedAt,
        responseId: response.payload.responseId,
        answers: response.payload.answers,
      })),
    };
    downloadJsonFile(`questionnaire-results-${id}.json`, payload);
    setStatus(`Exported results for ${id}.`);
  }

  async function publishDefinition(options?: { applyAdmissions?: boolean }) {
    let definitionToPublish = builtDefinition;
    if (publishedDefinition) {
      setStatus("Published questionnaires are read-only. Start a new round to make changes.");
      return;
    }
    if (!coordinatorNsec.trim() || !definitionToPublish) {
      setStatus("Organiser key or vote setup is missing.");
      return;
    }

    if (!publishPreconditionsReady) {
      setStatus("Publish draft is blocked until all readiness checks are complete.");
      return;
    }
    if (privateWorkerEnabled) {
      if (delegationMode !== "delegated_worker") {
        setStatus("Private ballot queue needs an audit proxy delegation.");
        return;
      }
      if (![
        "queue_private_submissions",
        "report_private_progress",
        "release_submission_batches",
      ].every((capability) => delegatedWorkerCapabilities.includes(capability as WorkerCapability))) {
        setStatus("Private ballot queue needs queue, progress, and release capabilities.");
        return;
      }
    }

    const ensuredKey = await props.onEnsureBlindSigningPublicKey?.().catch(() => null);
    if (ensuredKey && definitionToPublish.blindSigningPublicKey?.keyId !== ensuredKey.keyId) {
      setRecoveredBlindSigningPublicKey(ensuredKey);
      definitionToPublish = {
        ...definitionToPublish,
        blindSigningPublicKey: ensuredKey,
      };
    }

    if (!definitionToPublish.blindSigningPublicKey) {
      const recoveredKey = resolveBlindSigningPublicKey();
      if (recoveredKey) {
        definitionToPublish = {
          ...definitionToPublish,
          blindSigningPublicKey: recoveredKey,
        };
      }
    }

    if (!definitionToPublish.blindSigningPublicKey) {
      try {
        const privateKey = await generateQuestionnaireBlindKeyPair();
        const publicKey = toQuestionnaireBlindPublicKey(privateKey);
        const election = {
          electionId: definitionToPublish.questionnaireId,
          title: resolveLocalised(definitionToPublish.title, "en"),
          description: resolveLocalised(definitionToPublish.description ?? "", "en"),
          state: "draft" as const,
          openedAt: null,
          closedAt: null,
          coordinatorNpub: definitionToPublish.coordinatorPubkey,
          blindSigningPublicKey: publicKey,
        };
        upsertElectionSummary(election);
        const state = loadCoordinatorState({
          coordinatorNpub: coordinatorNpub.trim(),
          electionId: definitionToPublish.questionnaireId,
        });
        if (!state) {
          setStatus(BLIND_SIGNING_KEY_RELOAD_STATUS);
          return;
        }
        saveCoordinatorState({
          coordinatorNpub: coordinatorNpub.trim(),
          state: {
            ...state,
            election,
            blindSigningPrivateKey: privateKey,
            lastUpdatedAt: new Date().toISOString(),
          },
        });
        setRecoveredBlindSigningPublicKey(publicKey);
        definitionToPublish = {
          ...definitionToPublish,
          blindSigningPublicKey: publicKey,
        };
      } catch {
        setStatus(BLIND_SIGNING_KEY_RELOAD_STATUS);
        return;
      }
    }

    const validation = validateQuestionnaireDefinition(definitionToPublish);
    if (!validation.valid) {
      setStatus(`Definition invalid: ${validation.errors[0] ?? "unknown_error"}.`);
      return;
    }

    setStatus("Checking public relays for this questionnaire ID...");
    const collisionCheck = await checkQuestionnaireDefinitionCollision({
      definition: definitionToPublish,
      coordinatorNpub,
      relays: questionnaireRelayPublishHints,
    });
    if (collisionCheck.kind === "collision") {
      setStatus("Questionnaire ID is already used by a different public definition. Generate a new ID before publishing.");
      return;
    }
    if (collisionCheck.kind === "own_identical") {
      storeCachedQuestionnaireDefinition(definitionToPublish);
      setStatus("This exact questionnaire definition is already published by this organiser.");
      return;
    }

    setStatus("Publishing vote...");
    setDefinitionPublishStartedAt(new Date().toISOString());
    setDefinitionPublishSucceededAt(null);
    setDefinitionPublishDiagnostic((current) => ({
      ...current,
      attempted: true,
      succeeded: false,
      eventId: null,
      kind: null,
      tags: [],
      relayTargets: [],
      relaySuccessCount: 0,
    }));
    try {
      const result = await publishQuestionnaireDefinition({
        coordinatorNsec,
        definition: definitionToPublish,
        relays: questionnaireRelayPublishHints,
      });
      setDefinitionPublishDiagnostic({
        attempted: true,
        succeeded: result.successes > 0,
        eventId: result.eventId,
        kind: result.event.kind,
        tags: result.event.tags,
        relayTargets: result.relayResults.map((entry) => entry.relay),
        relaySuccessCount: result.successes,
      });
      if (result.successes > 0) {
        storeCachedQuestionnaireDefinition(definitionToPublish, "published");
        upsertElectionSummary({
          electionId: definitionToPublish.questionnaireId,
          title: resolveLocalised(definitionToPublish.title, "en"),
          description: resolveLocalised(definitionToPublish.description ?? "", "en"),
          state: "open",
          openedAt: new Date(definitionToPublish.openAt * 1000).toISOString(),
          closedAt: new Date(definitionToPublish.closeAt * 1000).toISOString(),
          coordinatorNpub: definitionToPublish.coordinatorPubkey,
          blindSigningPublicKey: definitionToPublish.blindSigningPublicKey ?? null,
          definitionCreatedAt: Number.isFinite(definitionToPublish.createdAt) ? definitionToPublish.createdAt : undefined,
          questionnaireRelays: definitionToPublish.questionnaireRelays,
          issueBlindTokensWorker: loadElectionSummary(definitionToPublish.questionnaireId)?.issueBlindTokensWorker ?? null,
          protocolVersion: definitionToPublish.protocolVersion,
          flowMode: definitionToPublish.flowMode,
          responseMode: definitionToPublish.responseMode,
        });
        setDefinitionPublishSucceededAt(new Date().toISOString());
        setStatus(`Vote published (${result.successes}/${result.relayResults.length} relays).`);
        let admissionsApplied = true;
        try {
          await props.onAfterPublishQuestionnaire?.(definitionToPublish.questionnaireId);
        } catch (error) {
          admissionsApplied = false;
          if (options?.applyAdmissions) {
            setStatus(
              `Vote published, but invited voters could not be applied: ${error instanceof Error ? error.message : "unknown error"}.`,
            );
          }
        }
        if (!admissionsApplied) {
          return;
        }
        await publishParticipantCountSnapshot({ silent: true });
        await publishState("open");
        const shouldConfigureWorker = delegationMode === "delegated_worker"
          && Boolean(normaliseWorkerNpub(delegatedWorkerNpub));
        if (shouldConfigureWorker) {
          setStatus("Vote published. Configuring audit proxy...");
          await delegateToWorker({
            statusPrefix: "Vote published.",
            definitionOverride: definitionToPublish,
            definitionEventIdOverride: result.eventId,
            definitionHashOverride: questionnaireDefinitionEventHash(result.event.content),
            // Publishing establishes the worker's initial authoritative configuration.
            forceConfigSync: true,
          });
        }
      } else {
        setStatus("Vote publish failed.");
        await refresh();
      }
    } catch {
      setDefinitionPublishDiagnostic((current) => ({ ...current, attempted: true, succeeded: false }));
      setStatus("Vote publish failed.");
    }
  }

  async function publishParticipantCountSnapshot(input?: { silent?: boolean }) {
    const id = questionnaireId.trim();
    const coordinatorNsecTrimmed = coordinatorNsec.trim();
    const coordinatorNpubTrimmed = coordinatorNpub.trim();
    if (!id || !coordinatorNsecTrimmed || !coordinatorNpubTrimmed) {
      return false;
    }
    const expectedInviteeCount = Math.max(0, Math.floor(props.knownVoterCount ?? 0));
    const dedupeKey = `${id}:${expectedInviteeCount}:${(questionnaireRelayPublishHints ?? []).join(",")}`;
    if (input?.silent && lastParticipantCountPublishKeyRef.current === dedupeKey) {
      return true;
    }

    try {
      const result = await publishQuestionnaireParticipantCount({
        coordinatorNsec: coordinatorNsecTrimmed,
        participantCount: {
          schemaVersion: 1,
          eventType: "questionnaire_participant_count",
          questionnaireId: id,
          expectedInviteeCount,
          createdAt: nowUnix(),
          coordinatorPubkey: coordinatorNpubTrimmed,
        },
        relays: questionnaireRelayPublishHints,
      });
      if (result.successes > 0) {
        lastParticipantCountPublishKeyRef.current = dedupeKey;
      }
      if (!input?.silent) {
        setStatus(
          result.successes > 0
            ? `Expected participant count published (${expectedInviteeCount}).`
            : "Expected participant count publish failed.",
        );
      }
      return result.successes > 0;
    } catch {
      if (!input?.silent) {
        setStatus("Expected participant count publish failed.");
      }
      return false;
    }
  }

  async function publishState(state: QuestionnaireStateValue, options?: { refreshAfter?: boolean }) {
    const id = questionnaireId.trim();
    if (!coordinatorNsec.trim() || !coordinatorNpub.trim() || !id) {
      setStatus("Organiser key or vote ID is missing.");
      return false;
    }

    setStatus(`Publishing vote state (${state})...`);
    setStatePublishStartedAt(new Date().toISOString());
    setStatePublishSucceededAt(null);
    setStatePublishDiagnostic((current) => ({
      ...current,
      attempted: true,
      succeeded: false,
      eventId: null,
      kind: null,
      tags: [],
      relayTargets: [],
      relaySuccessCount: 0,
    }));
    try {
      const result = await publishQuestionnaireState({
        coordinatorNsec,
        stateEvent: {
          schemaVersion: 1,
          eventType: "questionnaire_state",
          questionnaireId: id,
          state,
          createdAt: nowUnix(),
          coordinatorPubkey: coordinatorNpub,
        },
        relays: questionnaireRelayPublishHints,
      });
      setStatePublishDiagnostic({
        attempted: true,
        succeeded: result.successes > 0,
        eventId: result.eventId,
        kind: result.event.kind,
        tags: result.event.tags,
        relayTargets: result.relayResults.map((entry) => entry.relay),
        relaySuccessCount: result.successes,
      });
      if (result.successes > 0) {
        const statePublishedAt = unixTimestampToIso(result.event.created_at) ?? new Date().toISOString();
        setStatePublishSucceededAt(statePublishedAt);
        const summaryState = electionSummaryStateFromQuestionnaireState(state);
        const definition = activePublishedDefinition;
        const existingSummary = loadElectionSummary(id);
        if (summaryState && (definition || existingSummary)) {
          upsertElectionSummary({
            electionId: id,
            title: definition ? resolveLocalised(definition.title, "en") : existingSummary?.title ?? id,
            description: definition ? resolveLocalised(definition.description ?? "", "en") : existingSummary?.description ?? "",
            state: summaryState,
            openedAt: definition ? unixTimestampToIso(definition.openAt) : existingSummary?.openedAt ?? null,
            closedAt: state === "closed" || state === "results_published"
              ? statePublishedAt
              : (definition ? unixTimestampToIso(definition.closeAt) : existingSummary?.closedAt ?? null),
            coordinatorNpub: definition?.coordinatorPubkey ?? existingSummary?.coordinatorNpub ?? coordinatorNpub.trim(),
            blindSigningPublicKey: definition?.blindSigningPublicKey ?? existingSummary?.blindSigningPublicKey ?? null,
            definitionCreatedAt: Number.isFinite(definition?.createdAt) ? definition?.createdAt : existingSummary?.definitionCreatedAt,
            questionnaireRelays: definition?.questionnaireRelays ?? existingSummary?.questionnaireRelays,
            issueBlindTokensWorker: existingSummary?.issueBlindTokensWorker ?? null,
            protocolVersion: definition?.protocolVersion ?? existingSummary?.protocolVersion,
            flowMode: definition?.flowMode ?? existingSummary?.flowMode,
            responseMode: definition?.responseMode ?? existingSummary?.responseMode,
          });
        }
      }
      setStatus(
        result.successes > 0
          ? `Vote state '${state}' published (${result.successes}/${result.relayResults.length} relays).`
          : `Vote state '${state}' publish failed.`,
      );
      if (options?.refreshAfter ?? true) {
        await refresh();
      }
      return result.successes > 0;
    } catch {
      setStatePublishDiagnostic((current) => ({ ...current, attempted: true, succeeded: false }));
      setStatus(`Vote state '${state}' publish failed.`);
      return false;
    }
  }

  async function publishResults() {
    const definition = activePublishedDefinition;
    if (!definition || !coordinatorNsec.trim() || !coordinatorNpub.trim()) {
      setStatus("Load the vote before publishing results.");
      return;
    }

    setStatus("Computing and publishing questionnaire results...");
    setResultPublishDiagnostic((current) => ({
      ...current,
      attempted: true,
      succeeded: false,
      eventId: null,
      kind: null,
      tags: [],
      relayTargets: [],
      relaySuccessCount: 0,
    }));
    try {
      const usePublicSubmissionFlow = definition.flowMode === QUESTIONNAIRE_FLOW_MODE_PUBLIC_SUBMISSION_V1;
      let summary: QuestionnaireResultSummary;
      let responsePublishSuccessCount = 0;
      let responsePublishAttemptCount = 0;

      if (usePublicSubmissionFlow) {
        const responseFetchLimit = calculateCoordinatorResponseFetchLimit(latestAcceptedCount + latestRejectedCount, latestResultAcceptedCount);
        const [publicResponses, decisionEntries] = await Promise.all([
          fetchQuestionnaireBlindResponses({
            questionnaireId: definition.questionnaireId,
            limit: responseFetchLimit,
            readRelayLimit: 8,
            preferKindOnly: true,
            maxPages: COORDINATOR_RESPONSE_FETCH_MAX_PAGES,
            timeBudgetMs: COORDINATOR_RESPONSE_FETCH_TIME_BUDGET_MS,
            relays: definition.questionnaireRelays ?? questionnaireRelayPublishHints,
          }).catch(() => []),
          fetchQuestionnaireSubmissionDecisions({
            questionnaireId: definition.questionnaireId,
            limit: responseFetchLimit,
            readRelayLimit: 8,
            preferKindOnly: true,
            maxPages: COORDINATOR_RESPONSE_FETCH_MAX_PAGES,
            timeBudgetMs: COORDINATOR_RESPONSE_FETCH_TIME_BUDGET_MS,
            relays: definition.questionnaireRelays ?? questionnaireRelayPublishHints,
          }).catch(() => []),
        ]);
        const proofVerdicts = await verifyQuestionnaireBlindResponseProofVerdicts({
          entries: publicResponses,
          publicKey: definition.blindSigningPublicKey ?? effectiveBlindSigningPublicKey ?? null,
        });
        const admissions = evaluateQuestionnaireBlindAdmissions({
          entries: publicResponses,
          decisionEntries: await decisionFilter()(decisionEntries, definition.questionnaireId, coordinatorNpub, definition.questionnaireRelays),
          proofVerdicts,
          requireVerifiedProofs: true,
        });
        const acceptedResponses = admissions.accepted.map((entry) => publicBlindResponseToAcceptedResponse({
          entry,
          coordinatorNsec,
          coordinatorNpub,
        }));
        const acceptedResponseById = new Map(
          acceptedResponses.map((response) => [response.payload.responseId, response]),
        );
        const rejectedResponses = admissions.rejected.map((entry) => ({
          eventId: entry.event.id,
          authorPubkey: entry.response.authorPubkey,
          responseId: entry.response.responseId,
          reason: toRejectedReasonFromDecision(entry.rejectionReason ?? "invalid_payload_shape"),
          detail: entry.rejectionReason ?? undefined,
        }));
        summary = buildQuestionnaireResultSummary({
          definition,
          coordinatorPubkey: coordinatorNpub,
          acceptedResponses,
          rejectedResponses,
        });
        summary.acceptedNullifierCount = new Set(
          admissions.accepted
            .map((entry) => entry.response.tokenNullifier.trim())
            .filter((value) => value.length > 0),
        ).size;
        summary.publishedResponseRefs = admissions.decisions
          .map((entry) => ({
            responseId: entry.response.responseId,
            authorPubkey: entry.response.authorPubkey,
            submittedAt: entry.response.submittedAt ?? entry.event.created_at ?? nowUnix(),
            accepted: entry.accepted,
            rejectionReason: entry.accepted ? null : entry.rejectionReason,
            tokenNullifier: entry.response.tokenNullifier,
            tokenNullifiers: entry.response.tokenNullifiers,
            tokenProof: entry.response.tokenProof,
            tokenProofs: entry.response.tokenProofs,
            answers: entry.accepted
              ? acceptedResponseById.get(entry.response.responseId)?.payload.answers
              : entry.response.answers,
          }))
          .filter((entry) => entry.responseId.trim().length > 0);
      } else {
        const responseEvents = (await fetchQuestionnaireEventsWithFallback({
          questionnaireId: definition.questionnaireId,
          kind: QUESTIONNAIRE_RESPONSE_PRIVATE_KIND,
          parseQuestionnaireIdFromEvent: (event) => parseQuestionnaireIdFromResponseEvent(event),
          preferKindOnly: true,
          relays: definition.questionnaireRelays ?? questionnaireRelayPublishHints,
          readRelayLimit: 8,
        })).events;
        const processed = processQuestionnaireResponses({
          definition,
          responseEvents,
          coordinatorNsec,
        });
        const acceptedByKey = new Map<string, QuestionnaireAcceptedResponse>();
        // Prefer the coordinator's merged local accepted state, then fill any gaps from relay-fetched envelopes.
        for (const response of acceptedResponsesForDisplay) {
          acceptedByKey.set(response.payload.responseId || response.eventId, response);
        }
        for (const response of processed.accepted) {
          const key = response.payload.responseId || response.eventId;
          if (!acceptedByKey.has(key)) {
            acceptedByKey.set(key, response);
          }
        }
        const acceptedResponses = [...acceptedByKey.values()];
        const existingPublicResponses = await fetchQuestionnaireBlindResponses({
          questionnaireId: definition.questionnaireId,
          limit: calculateCoordinatorResponseFetchLimit(acceptedResponses.length),
          readRelayLimit: 8,
          preferKindOnly: true,
          maxPages: COORDINATOR_RESPONSE_FETCH_MAX_PAGES,
          timeBudgetMs: COORDINATOR_RESPONSE_FETCH_TIME_BUDGET_MS,
          relays: definition.questionnaireRelays ?? questionnaireRelayPublishHints,
        }).catch(() => []);
        const existingResponseIds = new Set(
          existingPublicResponses
            .map((entry) => entry.response.responseId.trim())
            .filter((value) => value.length > 0),
        );
        const responsesToPublish = acceptedResponses.filter((response) => {
          const responseId = (response.payload.responseId || response.eventId).trim();
          return responseId.length > 0 && !existingResponseIds.has(responseId);
        });
        responsePublishAttemptCount = responsesToPublish.length;

        for (const response of responsesToPublish) {
          const responseId = (response.payload.responseId || response.eventId).trim();
          const tokenCommitment = response.envelope.payloadHash.trim() || response.eventId;
          const tokenNullifier = `legacy_${tokenCommitment}`;
          const publishedResponse = await publishQuestionnaireBlindResponsePublicByCoordinator({
            coordinatorNsec,
            questionnaireId: definition.questionnaireId,
            responseId,
            submittedAt: response.payload.submittedAt,
            authorPubkey: response.authorPubkey,
            tokenNullifier,
            tokenCommitment,
            answers: response.payload.answers,
            questionnaireDefinitionEventId: null,
            relays: definition.questionnaireRelays ?? questionnaireRelayPublishHints,
          });
          if (publishedResponse.successes > 0) {
            responsePublishSuccessCount += 1;
          }
        }

        summary = buildQuestionnaireResultSummary({
          definition,
          coordinatorPubkey: coordinatorNpub,
          acceptedResponses,
          rejectedResponses: processed.rejected,
        });
        summary.publishedResponseRefs = acceptedResponses
          .map((response) => {
            const responseId = (response.payload.responseId || response.eventId).trim();
            if (!responseId) {
              return null;
            }
            const tokenCommitment = response.envelope.payloadHash.trim() || response.eventId;
            const tokenNullifier = `legacy_${tokenCommitment}`;
            return {
              responseId,
              authorPubkey: response.authorPubkey,
              submittedAt: response.payload.submittedAt,
              accepted: true,
              tokenNullifier,
              tokenProof: {
                tokenCommitment,
                questionnaireId: definition.questionnaireId,
                signature: `coordinator_publication:${responseId}`,
              },
              answers: response.payload.answers,
            };
          })
          .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));
      }

      const resultPackResponses = summary.publishedResponseRefs ?? [];
      if (resultPackResponses.length > 0) {
        try {
          setStatus("Uploading CSV result pack to Blossom...");
          summary.resultPack = await uploadQuestionnaireResultPack({
            publisherNsec: coordinatorNsec,
            resultSummary: summary,
            responses: resultPackResponses,
          });
          if (resultPackResponses.length > 200) {
            summary.publishedResponseRefs = [];
          }
        } catch (error) {
          console.warn("Blossom result-pack upload failed", error);
        }
      }

      const publishSummary = await publishQuestionnaireResultSummary({
        coordinatorNsec,
        resultSummary: summary,
        relays: definition.questionnaireRelays ?? questionnaireRelayPublishHints,
      });
      const publishStateResult = await publishQuestionnaireState({
        coordinatorNsec,
        stateEvent: {
          schemaVersion: 1,
          eventType: "questionnaire_state",
          questionnaireId: definition.questionnaireId,
          state: "results_published",
          createdAt: nowUnix(),
          coordinatorPubkey: coordinatorNpub,
        },
        relays: definition.questionnaireRelays ?? questionnaireRelayPublishHints,
      });

      if (publishSummary.successes > 0 && publishStateResult.successes > 0) {
        setResultPublishDiagnostic({
          attempted: true,
          succeeded: true,
          eventId: publishSummary.eventId,
          kind: publishSummary.event.kind,
          tags: publishSummary.event.tags,
          relayTargets: publishSummary.relayResults.map((entry) => entry.relay),
          relaySuccessCount: publishSummary.successes,
        });
        setStatus(
          usePublicSubmissionFlow
            ? `Results published. Accepted=${summary.acceptedResponseCount}, Rejected=${summary.rejectedResponseCount}, Public responses=${resultPackResponses.length}.`
            : `Results published. Accepted=${summary.acceptedResponseCount}, Rejected=${summary.rejectedResponseCount}, Public responses=${responsePublishSuccessCount}/${responsePublishAttemptCount}.`,
        );
      } else {
        setResultPublishDiagnostic((current) => ({ ...current, attempted: true, succeeded: false }));
        setStatus("Result publish partially failed.");
      }
      await refresh();
    } catch {
      setResultPublishDiagnostic((current) => ({ ...current, attempted: true, succeeded: false }));
      setStatus("Result publishing failed.");
    }
  }

  function requestCloseAndPublishResults() {
    if (isCloseAndPublishInFlight) {
      return;
    }
    if (!activePublishedDefinition) {
      setStatus("Load the vote before publishing results.");
      return;
    }
    setPublishConfirmOpen(true);
  }

  async function closeAndPublishResults() {
    if (isCloseAndPublishInFlight) {
      return;
    }
    if (!activePublishedDefinition) {
      setStatus("Load the vote before publishing results.");
      return;
    }
    setPublishConfirmOpen(false);
    setIsCloseAndPublishInFlight(true);
    try {
      if (currentState === "open") {
        const closed = await publishState("closed", { refreshAfter: false });
        if (!closed) {
          setStatus("Could not close vote, so results were not published.");
          return;
        }
      }
      await publishResults();
    } finally {
      setIsCloseAndPublishInFlight(false);
    }
  }

  async function delegateToWorker(options?: {
    statusPrefix?: string;
    definitionOverride?: QuestionnaireDefinition | null;
    definitionEventIdOverride?: string | null;
    definitionHashOverride?: string | null;
    forceConfigSync?: boolean;
    retryConfigFor?: string;
    onSending?: () => void;
  }) {
    const electionId = questionnaireId.trim();
    const coordinatorNsecTrimmed = coordinatorNsec.trim();
    const coordinatorNpubTrimmed = coordinatorNpub.trim();
    const storedActiveDelegation = loadStoredWorkerDelegation(electionId)?.activeDelegation ?? null;
    const existingActiveDelegation = activeWorkerDelegation?.electionId === electionId
      ? activeWorkerDelegation
      : storedActiveDelegation?.electionId === electionId
        ? storedActiveDelegation
        : null;
    const workerNpub = normaliseWorkerNpub(delegatedWorkerNpub)
      || normaliseWorkerNpub(existingActiveDelegation?.workerNpub ?? "");
    const expiryMinutes = delegatedWorkerExpiryEnabled
      ? Number.parseInt(delegatedWorkerExpiryMinutes, 10)
      : Number.NaN;
    if (!electionId || !coordinatorNsecTrimmed || !coordinatorNpubTrimmed) {
      setStatus(`${options?.statusPrefix ? `${options.statusPrefix} ` : ""}Organiser identity and questionnaire ID are required before delegation.`);
      return;
    }
    if (!workerNpub) {
      setStatus(`${options?.statusPrefix ? `${options.statusPrefix} ` : ""}Enter a valid audit proxy npub.`);
      return;
    }
    if (delegatedWorkerExpiryEnabled && (!Number.isFinite(expiryMinutes) || expiryMinutes <= 0)) {
      setStatus(`${options?.statusPrefix ? `${options.statusPrefix} ` : ""}Delegation expiry must be a positive number of minutes.`);
      return;
    }
    if (delegatedWorkerCapabilities.length === 0) {
      setStatus(`${options?.statusPrefix ? `${options.statusPrefix} ` : ""}Select at least one audit proxy capability.`);
      return;
    }
    const controlRelays = parseDelegatedControlRelays(delegatedWorkerControlRelays);
    if (controlRelays.length === 0) {
      setStatus(`${options?.statusPrefix ? `${options.statusPrefix} ` : ""}Enter at least one audit proxy control relay.`);
      return;
    }
    const workerDmRelays = deriveWorkerDmRelays(delegatedWorkerControlRelays);
    const existingActiveDelegationExpiresAtMs = Date.parse(existingActiveDelegation?.expiresAt ?? "");
    const canReuseActiveDelegation = Boolean(
      existingActiveDelegation
      && existingActiveDelegation.coordinatorNpub === coordinatorNpubTrimmed
      && lastWorkerRevocationState !== "revoked"
      && (!Number.isFinite(existingActiveDelegationExpiresAtMs) || existingActiveDelegationExpiresAtMs > Date.now())
      && normaliseWorkerNpub(existingActiveDelegation.workerNpub) === workerNpub
      && sameStringSet(existingActiveDelegation.capabilities, delegatedWorkerCapabilities)
      && sameStringSet(existingActiveDelegation.controlRelays, controlRelays),
    );
    const delegation = canReuseActiveDelegation && existingActiveDelegation
      ? existingActiveDelegation
      : createWorkerDelegationCertificate({
        electionId,
        coordinatorNpub: coordinatorNpubTrimmed,
        workerNpub,
        capabilities: delegatedWorkerCapabilities,
        controlRelays,
        dmRelays: workerDmRelays,
        expiresAt: new Date(
          Date.now() + (
            delegatedWorkerExpiryEnabled
              ? expiryMinutes
              : QUESTIONNAIRE_TIMER_DISABLED_CLOSE_MINUTES
          ) * 60 * 1000,
        ).toISOString(),
      });
    const justPublishedDefinition = options?.definitionOverride?.questionnaireId === electionId
      ? options.definitionOverride
      : null;
    const loadedDefinitionEvent = latestDefinitionEventRef.current;
    const loadedDefinition = loadedDefinitionEvent ? parseQuestionnaireDefinitionEvent(loadedDefinitionEvent) : null;
    const reusablePublishedDefinitionEntry = canReuseActiveDelegation
      && loadedDefinitionEvent
      && loadedDefinition?.questionnaireId === electionId
      && definitionBelongsToCoordinator(loadedDefinition, coordinatorNpubTrimmed)
      ? {
        event: loadedDefinitionEvent,
        definition: loadedDefinition,
        definitionHash: questionnaireDefinitionEventHash(loadedDefinitionEvent.content),
      }
      : null;
    const publishedDefinitionEntry = justPublishedDefinition
      ? null
      : reusablePublishedDefinitionEntry ?? await fetchLatestQuestionnaireDefinitionByCoordinator({
        questionnaireId: electionId,
        coordinatorNpub: coordinatorNpubTrimmed,
        relays: questionnaireRelayPublishHints,
      }).catch(() => null);
    const workerConfigDefinition = justPublishedDefinition
      ?? publishedDefinitionEntry?.definition
      ?? selectNewestMatchingQuestionnaireDefinition(electionId, [
        readCachedQuestionnaireDefinition(electionId),
        activePublishedDefinition,
      ]);
    const workerDefinitionReference = workerConfigDefinition
      ? buildQuestionnaireDefinitionReference({
        definition: workerConfigDefinition,
        definitionEventId: options?.definitionEventIdOverride ?? publishedDefinitionEntry?.event.id ?? null,
        definitionHash: options?.definitionHashOverride ?? publishedDefinitionEntry?.definitionHash ?? null,
        relays: workerConfigDefinition.questionnaireRelays ?? questionnaireRelayPublishHints,
      })
      : null;
    if (workerDefinitionReference?.definitionEventId && workerDefinitionReference.definitionHash) {
      if (workerConfigDefinition && (justPublishedDefinition || publishedDefinitionEntry)) {
        storeCachedQuestionnaireDefinition(workerConfigDefinition, "published");
      }
      storeCachedQuestionnaireDefinitionReference(workerDefinitionReference);
    }
    const summaryForWorkerConfig = loadElectionSummary(electionId);
    let blindSigningPrivateKeyForWorker = delegatedWorkerCapabilities.includes("issue_blind_tokens")
      ? loadCoordinatorState({
        coordinatorNpub: coordinatorNpubTrimmed,
        electionId,
      })?.blindSigningPrivateKey ?? null
      : null;
    if (delegatedWorkerCapabilities.includes("issue_blind_tokens")) {
      const advertisedPublicKey = workerConfigDefinition?.blindSigningPublicKey
        ?? activePublishedDefinition?.blindSigningPublicKey
        ?? summaryForWorkerConfig?.blindSigningPublicKey
        ?? null;
      if (advertisedPublicKey?.keyId) {
        const privatePublicKey = blindSigningPrivateKeyForWorker
          ? toQuestionnaireBlindPublicKey(blindSigningPrivateKeyForWorker)
          : null;
        if (privatePublicKey?.keyId !== advertisedPublicKey.keyId) {
          const recovered = findCoordinatorBlindSigningPrivateKey({
            coordinatorNpub: coordinatorNpubTrimmed,
            keyId: advertisedPublicKey.keyId,
          });
          if (recovered) {
            blindSigningPrivateKeyForWorker = recovered.privateKey;
            const coordinatorState = loadCoordinatorState({
              coordinatorNpub: coordinatorNpubTrimmed,
              electionId,
            });
            if (coordinatorState) {
              const recoveredState = {
                ...coordinatorState,
                blindSigningPrivateKey: recovered.privateKey,
                election: {
                  ...coordinatorState.election,
                  blindSigningPublicKey: advertisedPublicKey,
                },
                lastUpdatedAt: new Date().toISOString(),
              };
              saveCoordinatorState({
                coordinatorNpub: coordinatorNpubTrimmed,
                state: recoveredState,
              });
              upsertElectionSummary(recoveredState.election);
            }
          }
        }
      }
      if (!blindSigningPrivateKeyForWorker) {
        setStatus(`${options?.statusPrefix ? `${options.statusPrefix} ` : ""}Blind-signing private key is not available yet. Publish the vote and try again.`);
        return;
      }
      const privatePublicKey = toQuestionnaireBlindPublicKey(blindSigningPrivateKeyForWorker);
      if (advertisedPublicKey?.keyId && privatePublicKey.keyId !== advertisedPublicKey.keyId) {
        setStatus(`${options?.statusPrefix ? `${options.statusPrefix} ` : ""}Audit proxy not configured because no local blind-signing private key matches the published vote key. Restore the organiser identity that published this vote or start a new vote.`);
        return;
      }
    }
    if (!workerConfigDefinition) {
      setStatus(`${options?.statusPrefix ? `${options.statusPrefix} ` : ""}Audit proxy configuration needs the published vote definition.`);
      return;
    }
    try {
      if (!canReuseActiveDelegation || options?.forceConfigSync) options?.onSending?.();
      if (options?.retryConfigFor) {
        const current = loadStoredWorkerDelegation(electionId);
        if (!canReuseActiveDelegation || options.retryConfigFor !== delegation.delegationId
          || current?.activeDelegation?.delegationId !== delegation.delegationId
          || current.lastRevocation?.delegationId === delegation.delegationId) {
          throw new Error("Guardian selection changed. Check this round before retrying.");
        }
      }
      const dmResult = canReuseActiveDelegation && (!options?.forceConfigSync || options.retryConfigFor) ? null : await publishOptionAWorkerDelegationDm({
        signer: createSignerService(),
        recipientNpub: workerNpub,
        delegation,
        fallbackNsec: coordinatorNsecTrimmed,
        relays: workerDmRelays,
      });
      if (dmResult?.successes === 0) throw new Error("No relay accepted the Guardian delegation.");
      const stillCurrent = () => {
        const current = loadStoredWorkerDelegation(electionId);
        if (current?.activeDelegation?.delegationId !== delegation.delegationId || current.lastRevocation?.delegationId === delegation.delegationId) {
          throw new Error("Guardian selection changed. Check this round before retrying.");
        }
        return current;
      };
      const needsPublication = !canReuseActiveDelegation || loadStoredWorkerDelegation(electionId)?.publicationPending;
      const storedDelegation = upsertStoredWorkerDelegation({
        electionId,
        mode: "delegated_worker",
        publicationPending: Boolean(needsPublication),
        activeDelegation: delegation,
        lastRevocation: null,
        lastUpdatedAt: new Date().toISOString(),
      })?.activeDelegation ?? delegation;
      setDelegationMode("delegated_worker");
      setActiveWorkerDelegation(storedDelegation);
      if (needsPublication) {
        props.onWorkerDelegationChange?.(null);
        setLastWorkerRevocationState("pending_activation");
      }
      const preparedWorkerConfig = (() => {
        const freshCoordinatorState = loadCoordinatorState({
          coordinatorNpub: coordinatorNpubTrimmed,
          electionId,
        });
        const whitelistNpubs = Object.keys(freshCoordinatorState?.whitelist ?? {})
          .map((entry) => entry.trim())
          .filter((entry) => entry.length > 0);
        const proxyVoterNpubs = Object.values(freshCoordinatorState?.whitelist ?? {})
          .filter((entry) => entry.credentialsPerVoter === 2)
          .map((entry) => entry.invitedNpub.trim())
          .filter((entry) => entry.length > 0);
        const ballotGroupsByNpub = Object.fromEntries(
          Object.values(freshCoordinatorState?.whitelist ?? {})
            .map((entry) => [entry.invitedNpub.trim(), normaliseQuestionnaireBallotGroup(entry.ballotGroup)] as const)
            .filter((entry): entry is readonly [string, string] => entry[0].length > 0 && Boolean(entry[1])),
        );
        const bearerInviteCodes = Object.values(freshCoordinatorState?.bearerInviteCodes ?? {});
        const unclaimedPrivateInviteCount = bearerInviteCodes
          .filter((entry) => entry.state !== "revoked")
          .filter((entry) => {
            const redeemedNpub = entry.redeemedNpub?.trim() ?? "";
            return !redeemedNpub || !whitelistNpubs.includes(redeemedNpub);
          }).length;
        const expectedInviteeCount = Math.max(0, props.knownVoterCount ?? 0, whitelistNpubs.length) + unclaimedPrivateInviteCount;
        const workerElectionConfigBase: WorkerElectionConfigSnapshot = {
          type: "worker_election_config",
          schemaVersion: 1,
          electionId,
          delegationId: delegation.delegationId,
          configVersion: 0,
          coordinatorNpub: coordinatorNpubTrimmed,
          workerNpub,
          expectedInviteeCount,
          whitelistNpubs,
          proxyVoterNpubs,
          ballotGroupsByNpub,
          bearerInviteCodes: bearerInviteCodes.map(({ note: _note, autoRequestBallot: _auto, markedUsedAt: _used, ...entry }) => entry),
          paperBallotAdmissions: Object.values(freshCoordinatorState?.paperBallotAdmissions ?? {}),
          eligibilityRequired: delegatedWorkerCapabilities.includes("issue_blind_tokens"),
          blindSigningPrivateKey: delegatedWorkerCapabilities.includes("issue_blind_tokens")
            ? blindSigningPrivateKeyForWorker
            : null,
          definitionReference: workerDefinitionReference,
          definition: workerConfigDefinition,
          sentAt: new Date().toISOString(),
        };
        const configSyncKey = workerElectionConfigSyncKey(workerElectionConfigBase);
        const storedConfigSyncKey = loadStoredWorkerDelegation(electionId)?.lastConfigSyncKey;
        if (!options?.forceConfigSync && storedConfigSyncKey === configSyncKey) {
          return { configSyncKey, snapshot: null };
        }
        const configVersion = nextWorkerElectionConfigVersion({
          electionId,
          delegationId: delegation.delegationId,
          recoveryDelegation: delegation,
        });
        if (configVersion === null) {
          const storedDelegationId = loadStoredWorkerDelegation(electionId)?.activeDelegation?.delegationId ?? null;
          console.error("[worker-config] panel reservation failed", {
            electionId,
            storedDelegationId,
            selectedDelegationId: delegation.delegationId,
          });
          throw new Error("Audit proxy configuration was not sent because its version could not be reserved. Re-select or reconfigure the audit proxy, then try again.");
        }
        const workerElectionConfigSnapshot: WorkerElectionConfigSnapshot = {
          ...workerElectionConfigBase,
          configVersion,
        };
        console.info("[worker-config] snapshot built", {
          electionId,
          configVersion: workerElectionConfigSnapshot.configVersion,
          whitelistCount: whitelistNpubs.length,
          approvedVoterIncluded: false,
          proxyVoterCount: proxyVoterNpubs.length,
          ballotGroupCount: Object.keys(ballotGroupsByNpub).length,
        });
        return { configSyncKey, snapshot: workerElectionConfigSnapshot };
      })();
      if (preparedWorkerConfig.snapshot) {
        options?.onSending?.();
        const workerElectionConfigSnapshot = preparedWorkerConfig.snapshot;
        const configDmResult = await publishOptionAWorkerElectionConfigDm({
          signer: createSignerService(),
          recipientNpub: workerNpub,
          snapshot: workerElectionConfigSnapshot,
          fallbackNsec: coordinatorNsecTrimmed,
          relays: workerDmRelays,
        });
        const configFailureCount = Math.max(0, configDmResult.relayResults.length - configDmResult.successes);
        if (configFailureCount > 0) {
          console.error("[worker-config] DM publish had relay failures", {
            electionId,
            configVersion: workerElectionConfigSnapshot.configVersion,
            successes: configDmResult.successes,
            failures: configFailureCount,
          });
        } else {
          console.info("[worker-config] DM published", {
            electionId,
            configVersion: workerElectionConfigSnapshot.configVersion,
            successes: configDmResult.successes,
            failures: configFailureCount,
          });
        }
        if (configDmResult.successes === 0) {
          stillCurrent();
          setUnconfirmedConfig(delegation.delegationId);
          throw new Error(t("guardianConfigUnconfirmed"));
        }
        const current = stillCurrent();
        if (current.lastConfigVersion === workerElectionConfigSnapshot.configVersion) {
          upsertStoredWorkerDelegation({ ...current, lastUpdatedAt: new Date().toISOString(), lastConfigSyncKey: preparedWorkerConfig.configSyncKey });
        }
      } else if (!needsPublication) {
        return true;
      }
      // The public certificate activates voter routing to the proxy. Publish it
      // only after the proxy has a reachable election configuration.
      const publicResult = !needsPublication ? null : await publishWorkerDelegationCertificate({
        coordinatorNsec: coordinatorNsecTrimmed || undefined,
        signer: createSignerService(),
        delegation,
        relays: controlRelays,
      });
      if (publicResult?.successes === 0) throw new Error("No relay accepted the Guardian certificate.");
      if (needsPublication) {
        upsertStoredWorkerDelegation({ ...stillCurrent(), lastUpdatedAt: new Date().toISOString(), publicationPending: false });
      }
      const existingSummary = loadElectionSummary(electionId);
      if (existingSummary) {
        upsertElectionSummary({
          ...existingSummary,
          issueBlindTokensWorker: delegatedWorkerCapabilities.includes("issue_blind_tokens")
            ? buildIssueBlindTokensWorkerRouting({
              delegationId: storedDelegation.delegationId,
              workerNpub: storedDelegation.workerNpub,
              controlRelays: storedDelegation.controlRelays,
              dmRelays: storedDelegation.dmRelays ?? workerDmRelays,
              expiresAt: storedDelegation.expiresAt,
            })
            : null,
        });
      }
      setLastWorkerRevocationState("active");
      props.onWorkerDelegationChange?.(storedDelegation);
      setStatus(options?.statusPrefix ?? null);
      return true;
    } catch (error) {
      setStatus(`${options?.statusPrefix ? `${options.statusPrefix} ` : ""}${error instanceof Error ? error.message : "Audit proxy configuration failed."}`);
    }
  }

  const guardianConfigKey = [guardianTarget, delegatedWorkerCapabilities.join(",")].join(":");
  async function confirmGuardian(manual: boolean, retryConfigFor?: string) {
    if (autoConfirmWorkerInFlightRef.current) return;
    autoConfirmWorkerInFlightRef.current = true;
    autoConfirmWorkerKeyRef.current = guardianConfigKey;
    setGuardianFailed(false);
    setUnconfirmedConfig(null);
    setStatus(null);
    setQuickStart(null);
    try {
      if (!await delegateToWorker({
        retryConfigFor,
        forceConfigSync: manual || quickStartAt !== null,
        onSending: () => setConfiguringGuardian(true),
      })) {
        setGuardianFailed(true);
      }
    } catch (error) {
      setGuardianFailed(true);
      setStatus(error instanceof Error ? error.message : "Guardian configuration failed.");
    } finally {
      autoConfirmWorkerInFlightRef.current = false;
      setConfiguringGuardian(false);
    }
  }

  useEffect(() => {
    if (!isProxyBuildPage || !guardianOnline || !selectedQuestionnaireIsKnownPublished || autoConfirmWorkerInFlightRef.current) return;
    const electionId = questionnaireId.trim();
    const workerNpub = normaliseWorkerNpub(delegatedWorkerNpub);
    if (!electionId || !coordinatorNpub.trim() || !coordinatorNsec.trim() || !workerNpub
      || selectedWorkerStatus?.coordinatorNpub !== coordinatorNpub.trim()) return;
    // Opening the tab never authorises a worker. A copied command arms only its own
    // account and round, and only for a heartbeat after the organiser copied it.
    if (quickStartAt !== null) {
      if (heartbeatMs <= quickStartAt || workerNpub !== generatedWorkerNpub) return;
    } else if (delegationMode !== "delegated_worker" || lastWorkerRevocationState === "revoked"
      || (activeWorkerDelegation && activeWorkerDelegation.workerNpub !== workerNpub)
      || (activeWorkerDelegation && Date.parse(activeWorkerDelegation.expiresAt) <= Date.now())
      || lastWorkerRevocationState === "expired") return;
    if (autoConfirmWorkerKeyRef.current === guardianConfigKey) return;
    void confirmGuardian(false);
  }, [activeWorkerDelegation, coordinatorNpub, coordinatorNsec, delegatedWorkerNpub,
    delegationMode, generatedWorkerNpub, guardianOnline, guardianConfigKey, heartbeatMs,
    isProxyBuildPage, lastWorkerRevocationState, questionnaireId, quickStartAt, selectedWorkerStatus, selectedQuestionnaireIsKnownPublished]);

  function applyBrowserOnlyLocalReset(electionId: string, revocation: WorkerDelegationRevocation | null) {
    setQuickStart(null);
    setGuardianFailed(false);
    setLastWorkerRevocationState("revoked");
    setActiveWorkerDelegation(null);
    props.onWorkerDelegationChange?.(null);
    setDelegationMode("browser_only");
    storeBrowserOnlyIssuer({ electionId, revocation });
  }

  async function revokeWorkerDelegation() {
    const electionId = questionnaireId.trim();
    const coordinatorNsecTrimmed = coordinatorNsec.trim();
    const coordinatorNpubTrimmed = coordinatorNpub.trim();
    const active = activeWorkerDelegation;
    if (!active || !electionId || !coordinatorNpubTrimmed) {
      setStatus("No active audit proxy delegation to revoke.");
      return;
    }
    const revocation = createWorkerDelegationRevocation({
      delegationId: active.delegationId,
      electionId,
      coordinatorNpub: coordinatorNpubTrimmed,
      workerNpub: active.workerNpub,
      reason: "revoked_by_coordinator",
    });
    const controlRelays = active.controlRelays.length > 0
      ? active.controlRelays
      : parseDelegatedControlRelays(delegatedWorkerControlRelays);
    setStatus("Revoking the Guardian locally and publishing the revocation...");
    applyBrowserOnlyLocalReset(electionId, revocation);
    try {
      const publicResult = await publishWorkerDelegationRevocation({
        coordinatorNsec: coordinatorNsecTrimmed || undefined,
        signer: createSignerService(),
        revocation,
        relays: controlRelays,
      });
      const dmResult = await publishOptionAWorkerDelegationRevocationDm({
        signer: createSignerService(),
        recipientNpub: active.workerNpub,
        revocation,
        fallbackNsec: coordinatorNsecTrimmed || undefined,
        relays: controlRelays,
      });
      setStatus(
        `Guardian revoked locally. Revocation published (${publicResult.successes} public relay successes, ${dmResult.successes} DM relay successes).`,
      );
    } catch (error) {
      setStatus(
        `Guardian revoked locally. Public revocation failed: ${error instanceof Error ? error.message : "unknown error"}. Voters on this origin now use Browser only.`,
      );
    }
  }

  async function resetIssuerToBrowserOnly() {
    const electionId = questionnaireId.trim();
    if (!electionId) {
      setStatus("Open a questionnaire before resetting the issuer.");
      return;
    }
    if (activeWorkerDelegation) {
      await revokeWorkerDelegation();
      return;
    }
    applyBrowserOnlyLocalReset(electionId, null);
    setStatus("Issuer reset to Browser only. Keep this coordinator tab open while voters request ballots.");
  }

  function handleDelegationModeChange(next: "browser_only" | "delegated_worker") {
    if (next === "browser_only") {
      // Switching to Browser only must also clear the stored delegation and
      // summary, otherwise the next panel instance keeps routing to a Guardian.
      void resetIssuerToBrowserOnly();
      return;
    }
    setDelegationMode("delegated_worker");
    writeStoredIssuerSettings({
      questionnaireId: questionnaireId.trim(),
      delegationMode: "delegated_worker",
      delegatedWorkerNpub,
      delegatedWorkerControlRelays,
      delegatedWorkerExpiryEnabled,
      delegatedWorkerExpiryMinutes,
      delegatedWorkerCapabilities,
    });
  }

  function generateWorkerCredentials() {
    const credentials = createWorkerCredentials();
    setGeneratedWorkerNsec(credentials.nsec);
    setGeneratedWorkerNpub(credentials.npub);
    setGeneratedWorkerCoordinatorNpub(coordinatorNpub.trim());
    storeWorkerCredentials(coordinatorNpub.trim(), credentials);
    setDelegatedWorkerCapabilities((current) => current.includes("issue_blind_tokens")
      ? current
      : ["issue_blind_tokens", ...current]);
    setDelegationMode("delegated_worker");
    setDelegatedWorkerNpub(credentials.npub);
    writeStoredIssuerSettings({
      questionnaireId: questionnaireId.trim(),
      delegationMode: "delegated_worker",
      delegatedWorkerNpub: credentials.npub,
      delegatedWorkerControlRelays,
      delegatedWorkerExpiryEnabled,
      delegatedWorkerExpiryMinutes,
      delegatedWorkerCapabilities,
    });
  }

  function setupAuditProxyFromChecklist() {
    setDelegatedWorkerCapabilities((current) => current.includes("issue_blind_tokens")
      ? current
      : ["issue_blind_tokens", ...current]);
    setDelegationMode("delegated_worker");
    writeStoredIssuerSettings({
      questionnaireId: questionnaireId.trim(),
      delegationMode: "delegated_worker",
      delegatedWorkerNpub,
      delegatedWorkerControlRelays,
      delegatedWorkerExpiryEnabled,
      delegatedWorkerExpiryMinutes,
      delegatedWorkerCapabilities,
    });
    setAuditProxyExpandSignal((current) => current + 1);
    props.onConfigureWorker?.(questionnaireId.trim());
  }

  const lastProxySetupSignalRef = useRef(0);
  useEffect(() => {
    const signal = props.proxySetupSignal ?? 0;
    if (signal <= 0 || signal === lastProxySetupSignalRef.current) {
      return;
    }
    lastProxySetupSignalRef.current = signal;
    setupAuditProxyFromChecklist();
  }, [props.proxySetupSignal]);

  const lastSetupFocusSignalRef = useRef(0);
  useEffect(() => {
    const signal = props.setupFocusSignal ?? 0;
    const target = props.setupFocusTarget;
    if (!target || signal <= 0 || signal === lastSetupFocusSignalRef.current || typeof window === "undefined") {
      return;
    }
    lastSetupFocusSignalRef.current = signal;
    window.requestAnimationFrame(() => {
      const targetId = target === "basics" ? "questionnaire-basic-section" : "questionnaire-questions-section";
      const targetElement = document.getElementById(targetId);
      if (typeof targetElement?.scrollIntoView === "function") {
        targetElement.scrollIntoView({ behavior: "smooth", block: "start" });
      }
      if (target === "questions") {
        const firstQuestionControl = document.querySelector<HTMLElement>(
          ".simple-questionnaire-question-card textarea, .simple-questionnaire-question-card input, .simple-questionnaire-question-card select",
        );
        firstQuestionControl?.focus({ preventScroll: true });
        return;
      }
      document.getElementById("questionnaire-title")?.focus({ preventScroll: true });
    });
  }, [props.setupFocusSignal, props.setupFocusTarget, titleReady]);

  const goLiveButton = !publishedDefinition && (
    <UiButton icon='uploadLine' className='simple-voter-primary' isDisabled={!canPublishDraft || isDefinitionPublishInFlight}
      onPress={() => {
        setPreviewGuardian(false);
        setIsDefinitionPublishInFlight(true);
        void publishDefinition().finally(() => setIsDefinitionPublishInFlight(false));
      }}>
      {isDefinitionPublishInFlight ? t("actionGoingLive") : t("actionGoLive")}
    </UiButton>
  );
  const hasParticipantsNotice = Boolean((publishValidation && !publishValidation.valid) || statusNotice);
  const showEmptyRosterRoundNotice = showNewRoundPublishOnly && !props.canApplyAdmissionsOnPublish;
  const hasBuildSideActions = Boolean(
    showEmptyRosterRoundNotice
      || !coordinatorNsec.trim()
      || (publishValidation && !publishValidation.valid)
      || statusNotice,
  );
  const showDelegatedWorkerControls = isProxyBuildPage || delegationMode === "delegated_worker";
  const questionnaireToolbarClassName = "simple-session-page-toolbar simple-questionnaire-sticky-toolbar";
  const questionnaireTopControls = (
    <div className='simple-session-controlbar simple-questionnaire-top-controlbar'>
      <UiSelect
        id='questionnaire-select'
        selectClassName='simple-voter-input simple-session-questionnaire-select'
        value={questionnaireId}
        aria-label={t("voterQuestionnaire")}
        onChange={(event) => {
          selectDraftQuestionnaireId(event.target.value);
        }}
      >
        {selectedQuestionnaireOptions.map((id, index) => (
          <option key={id} value={id}>{`${index + 1}. ${questionnaireOptionLabel(id)}${id === questionnaireId ? ` [${buildStateLabel}]` : ""}`}</option>
        ))}
      </UiSelect>
      <div className='simple-voter-action-row simple-voter-action-row-inline simple-voter-action-row-tight simple-session-control-actions'>
        {view === "build" ? (
          showNewRoundPublishOnly ? (
            props.canApplyAdmissionsOnPublish ? (
              <UiButton
                icon='uploadLine'
                className='simple-voter-primary'
                isDisabled={!canPublishDraft}
                onPress={() => void publishDefinition({ applyAdmissions: true })}
              >
                {t("publishInvited")}
              </UiButton>
            ) : (
              <UiButton
                icon='uploadLine'
                className='simple-voter-primary'
                isDisabled={!canPublishDraft}
                onPress={() => void publishDefinition()}
              >
                {t("publishNew")}
              </UiButton>
            )
          ) : !publishedDefinition ? (
            <>
              {showPrimaryPublishActionInToolbar ? (
                <UiButton icon='uploadLine' className='simple-voter-primary' isDisabled={!canPublishDraft} onPress={() => void publishDefinition()}>
                  {t("actionGoLive")}
                </UiButton>
              ) : null}
              {props.onAfterPublishQuestionnaire && canPublishDraft && props.canApplyAdmissionsOnPublish ? (
                <UiButton
                  icon='users'
                  className='simple-voter-secondary'
                  onPress={() => void publishDefinition({ applyAdmissions: true })}
                >
                  {t("applyInvited")}
                </UiButton>
              ) : null}
            </>
          ) : (
            <>
              {showPrimaryPublishActionInToolbar && currentState !== "results_published" ? (
                <UiButton
                  icon='uploadLine'
                  className='simple-voter-primary'
                  isDisabled={closeAndPublishButtonDisabled}
                  onPress={requestCloseAndPublishResults}
                >
                  {currentState === "open" ? t("actionCloseAndPublish") : t("actionPublishResults")}
                </UiButton>
              ) : null}
              {canExportResults ? (
                <UiButton
                  icon='export'
                  className='simple-voter-secondary'
                  onPress={exportResults}
                >
                  {t("export")}
                </UiButton>
              ) : null}
            </>
          )
        ) : (
          <>
            {publishedDefinition && !props.hideResults ? (
              <>
                {showPrimaryPublishActionInToolbar && currentState !== "results_published" ? (
                  <UiButton
                    icon='uploadLine'
                    className='simple-voter-primary'
                    isDisabled={closeAndPublishButtonDisabled}
                    onPress={requestCloseAndPublishResults}
                  >
                    {currentState === "open" ? t("actionCloseAndPublish") : t("actionPublishResults")}
                  </UiButton>
                ) : null}
                {canExportResults ? (
                  <UiButton
                    icon='export'
                    className='simple-voter-secondary'
                    onPress={exportResults}
                  >
                    {t("export")}
                  </UiButton>
                ) : null}
              </>
            ) : null}
          </>
        )}
        {!showNewRoundPublishOnly && props.onAddSession ? (
          <UiButton
            icon='add'
            className='simple-voter-secondary simple-questionnaire-toolbar-add-session-button'
            isDisabled={props.canAddSession === false}
            onPress={props.onAddSession}
          >
            {t("newRound")}
          </UiButton>
        ) : null}
        <UiButton icon='refresh' className='simple-voter-secondary' onPress={() => void refresh()}>
          {t("actionRefresh")}
        </UiButton>
      </div>
    </div>
  );
  const publishConfirmDialog = publishConfirmOpen ? (
    <div
      className='simple-identity-qr-overlay simple-new-identity-confirm-overlay simple-publish-confirm-overlay'
      role='dialog'
      aria-modal='true'
      aria-labelledby='publish-confirm-title'
      aria-describedby='publish-confirm-description'
      onClick={() => setPublishConfirmOpen(false)}
    >
      <UiButton
        icon='cancel'
        iconOnly
        className='simple-identity-qr-overlay-close simple-new-identity-confirm-close'
        onPress={() => setPublishConfirmOpen(false)}
        aria-label='Cancel publish'
      />
      <div
        className='simple-identity-qr-overlay-card simple-new-identity-confirm-card simple-publish-confirm-card'
        onClick={(event) => event.stopPropagation()}
      >
        <div className='simple-new-identity-confirm-mark simple-publish-confirm-mark' aria-hidden='true'>
          <span className='simple-questionnaire-button-icon simple-questionnaire-button-icon-publish' />
        </div>
        <div className='simple-new-identity-confirm-copy'>
          <p className='simple-account-menu-kicker'>{t("actionPublishResults")}</p>
          <h2 id='publish-confirm-title' className='simple-voter-section-title'>
            {currentState === "open" ? "Close and publish?" : "Publish results?"}
          </h2>
          <p id='publish-confirm-description' className='simple-voter-note'>
            This will publish the current result summary for {resolveLocalised(activePublishedDefinition?.title ?? "", "en").trim() || "this questionnaire"}.
          </p>
          <div className='simple-new-identity-confirm-warning simple-publish-confirm-summary'>
            <span className='simple-new-identity-confirm-warning-icon' aria-hidden='true'>i</span>
            <div>
              <p>{displayAcceptedCount} accepted response{displayAcceptedCount === 1 ? "" : "s"} will be published.</p>
              <span>
                {hasIncompleteResponses
                  ? `Only ${displayAcceptedCount} of ${knownVoterCount} expected responses have been received.`
                  : currentState === "open"
                    ? "The questionnaire will be closed before the summary is published."
                    : "Observers will see this as the current public result."}
              </span>
            </div>
          </div>
        </div>
        <div className='simple-new-identity-confirm-actions'>
          <UiButton
            icon='cancel'
            className='simple-voter-secondary'
            onPress={() => setPublishConfirmOpen(false)}
          >
            {t("actionCancel")}
          </UiButton>
          <UiButton
            icon='check'
            className='simple-voter-primary simple-new-identity-confirm-primary'
            onPress={() => void closeAndPublishResults()}
            isDisabled={isCloseAndPublishInFlight}
          >
            Confirm and publish
          </UiButton>
        </div>
      </div>
    </div>
  ) : null;
  if (view === "participants") {
    if (!hasParticipantsNotice) {
      return null;
    }
    return (
      <div className='simple-voter-card simple-questionnaire-panel'>
                {publishValidation && !publishValidation.valid ? (
                  <div>
                    <p className='simple-voter-note'>{!titleReady ? t("addTitle") : !questionsValid ? t("completeQuestions") : t("reviewSettings")}</p>
                    <details className='simple-organiser-disclosure'>
                      <summary>{t("validationDetails")}</summary>
                      <p className='simple-voter-note'>{publishValidation.errors[0] ?? "unknown_error"}</p>
                    </details>
                  </div>
                ) : null}
        {statusNotice}
      </div>
    );
  }

	  if (view === "responses") {
	    const delegatedIssuer = delegationMode === "delegated_worker";
	    return (
	      <>
	        <div className={questionnaireToolbarClassName}>
	          {questionnaireTopControls}
	        </div>
        {props.hideResults ? (
          <div className='guardian-issuer' role='status' aria-label={t("guardianIssuer")}>
            {delegatedIssuer ? <>{t("guardian")} · {t(delegationStatusLabel)}</> : t("guardianBrowserHint")}
            {paperWarning && delegatedIssuer ? <strong>{paperWarning}</strong> : null}
          </div>
        ) : null}
        <div hidden={props.hideResults}>
        <QuestionnaireResultsDashboard
          variant='session'
          questionnaire={activePublishedDefinition ? {
            questionnaireId: activePublishedDefinition.questionnaireId,
            title: resolveLocalised(activePublishedDefinition.translations?.title ?? activePublishedDefinition.title, locale) || t("untitled"),
            description: resolveLocalised(activePublishedDefinition.translations?.description ?? activePublishedDefinition.description ?? "", locale),
            createdAt: activePublishedDefinition.createdAt,
            openAt: activePublishedDefinition.openAt,
            closeAt: activePublishedDefinition.closeAt,
            closedAt: currentState === "closed" || currentState === "results_published" ? latestStateCreatedAt : null,
            state: currentState,
            questions: activePublishedDefinition.questions,
          } : null}
          questionSummaries={coordinatorQuestionSummaries}
          responseDetails={coordinatorResponseDetails}
          provisionalResponseDetails={latestProvisionalResponses}
          displayValidCount={latestResultSummaryMatchesLoadedResponses
            ? latestResultSummary?.acceptedResponseCount ?? displayAcceptedCount
            : displayAcceptedCount}
          displayInvalidCount={latestResultSummaryMatchesLoadedResponses
            ? latestResultSummary?.rejectedResponseCount ?? latestRejectedCount
            : latestRejectedCount}
          publishedTotalsAvailable={latestResultSummaryMatchesLoadedResponses}
          showSubmittedVotes={false}
          coordinatorLabel={dashboardCoordinatorIdentity.label}
          coordinatorText={dashboardCoordinatorIdentity.text}
          publishedAtLabel={t("statusPublished")}
          publishedAtTime={activePublishedDefinition?.createdAt ?? null}
          actions={props.onOpenObserver ? (
            <UiButton icon='view' className='simple-voter-secondary' onPress={props.onOpenObserver}>
              {t("openObserver")}
            </UiButton>
          ) : null}
          emptyQuestionSummaryText={t("noQuestionsYet")}
          emptySelectionText=''
          emptyResponsesText={t("noResponsesYet")}
          emptyResponseSelectionText={t("inspectPublish")}
        />
        </div>

        {publishStatusText ? <p className='simple-voter-note'>{publishStatusText}</p> : null}
        {status ? <p className='simple-voter-note'>{status}</p> : null}
        {publishConfirmDialog}
      </>
    );
  }

	  return (
	    <>
	      <section className={`simple-voter-section simple-questionnaire-build-section${isProxyBuildPage ? " is-proxy-page" : ""}`}>
        <div className={`simple-questionnaire-build-toolbar ${questionnaireToolbarClassName}`}>
          {questionnaireTopControls}
        </div>
        {isProxyBuildPage ? <h2 className='simple-voter-section-title'>{t("guardian")}</h2> : null}
        <div className='simple-questionnaire-build-grid'>
          <div className='simple-questionnaire-build-main'>
              {!isProxyBuildPage ? (
                <header className='simple-questionnaire-editor-title'>
                  <h1>{resolveLocalised(title, locale).trim() || t("untitled")}</h1>
                  <span>{publishedDefinition ? buildStateLabel : t("statusDraft")}</span>
                </header>
              ) : null}
              <fieldset className='simple-questionnaire-editor-fieldset' disabled={questionnaireEditorLocked}>
      <section className='simple-questionnaire-editor-section'>
        <section id='questionnaire-basic-section' className='simple-questionnaire-build-cardlet'>
      <div className='simple-questionnaire-identity-grid'>
        <div className='simple-questionnaire-form-field'>
          <LocalisedTextTranslations
            value={title}
            onChange={setTitle}
            label={t("voteTitle")}
            ariaLabel={t("voteTitle")}
            placeholder={t("voteName")}
            inputClassName='simple-voter-input'
            idPrefix='questionnaire-title'
            disabled={questionnaireEditorLocked}
          />
        </div>
       </div>

      <div className='simple-questionnaire-form-field'>
        <LocalisedTextTranslations
          value={description}
          onChange={setDescription}
          label={t("voteDescription")}
          required
          ariaLabel={t("voteDescription")}
          placeholder={t("shortDescription")}
          inputClassName='simple-voter-input'
          textArea
          rows={3}
          idPrefix='questionnaire-description'
          disabled={questionnaireEditorLocked}
        />
      </div>
        </section>
      </section>

      <details className='simple-organiser-disclosure simple-questionnaire-settings'>
        <summary>{t("questionSettings")}</summary>
        <div className='simple-questionnaire-id-panel'>
          <div className='simple-questionnaire-field-heading'>
            <label className='simple-voter-label' htmlFor='questionnaire-id'>{t("questionId")}</label>
          </div>
          <div className='simple-questionnaire-id-row'>
            <UiTextField
              inputClassName='simple-voter-input simple-voter-input-inline'
              inputProps={{
                id: 'questionnaire-id',
                'aria-label': t("questionId"),
                value: questionnaireId,
                readOnly: isNewRoundMode,
                onChange: (event) => setQuestionnaireId(event.target.value),
              }}
            />
            {!isNewRoundMode ? (
              <div className='simple-questionnaire-id-actions'>
                <UiButton icon='key' className='simple-voter-secondary simple-questionnaire-generate-id-button' onPress={regenerateQuestionnaireId}>
                  {t("generateId")}
                </UiButton>
              </div>
            ) : null}
          </div>
        </div>
      <section className='simple-questionnaire-editor-section'>
        <div className='simple-questionnaire-questions-head'>
          <h4 className='simple-voter-section-title simple-questionnaire-questions-title'>{t("timingAccess")}</h4>
        </div>
        <section className='simple-questionnaire-build-cardlet'>
      <section className='simple-questionnaire-setup-subsection'>
        <div className='simple-questionnaire-close-timer-row'>
          <UiSwitch
            className={`simple-questionnaire-close-timer-toggle${closeTimerEnabled ? " is-on" : ""}`}
            label={t("closeTimer")}
            isSelected={closeTimerEnabled}
            onChange={setCloseTimerEnabled}
          />
          <div className={`simple-questionnaire-close-timer-minutes${closeTimerEnabled ? "" : " is-disabled"}`}>
            <UiTextField
              inputClassName='simple-voter-input simple-voter-input-inline simple-questionnaire-close-timer-input'
              isDisabled={!closeTimerEnabled}
              aria-label={t("closeAfter")}
              inputProps={{
                id: 'questionnaire-close-minutes',
                value: closeAfterMinutes,
                inputMode: 'numeric',
                onChange: (event) => setCloseAfterMinutes(event.target.value),
              }}
            />
            <fieldset className='simple-questionnaire-close-timer-units' disabled={!closeTimerEnabled}>
              <legend>{t("closeUnit")}</legend>
              {CLOSE_TIMER_UNITS.map((entry) => (
                <label
                  key={entry.value}
                  className={`simple-questionnaire-close-timer-unit-option${closeTimerUnit === entry.value ? " is-selected" : ""}`}
                >
                  <input
                    type='radio'
                    name='questionnaire-close-timer-unit'
                    value={entry.value}
                    checked={closeTimerUnit === entry.value}
                    onChange={() => setCloseTimerUnit(entry.value)}
                  />
                  <span>{t(entry.value)}</span>
                </label>
              ))}
            </fieldset>
          </div>
        </div>
      </section>

      <section className='simple-questionnaire-setup-subsection'>
        <div className='simple-questionnaire-relay-row'>
          <UiSwitch
            className={`simple-relay-default-toggle${setupRelaySettingsEnabled ? " is-on" : ""}`}
            label={t("useCustomRelays")}
            isSelected={setupRelaySettingsEnabled}
            onChange={(useCustomRelays) => {
                setUseDefaultSetupRelays(!useCustomRelays);
                if (!useCustomRelays) {
                  props.onQuestionnaireRelaysInputChange?.("");
                }
            }}
          />
          {props.onConfigureQuestionnaireRelays ? (
            <UiButton
              icon='settings'
              className='simple-voter-secondary simple-questionnaire-relay-settings-button'
              onPress={props.onConfigureQuestionnaireRelays}
              isDisabled={!setupRelaySettingsEnabled}
            >
              {t("openRelays")}
            </UiButton>
          ) : null}
        </div>
        {questionnaireRelayStatus ? (
          <div className='simple-voter-field-stack simple-voter-field-stack-tight'>
            <p className='simple-voter-note'>{questionnaireRelayStatus}</p>
          </div>
        ) : null}
      </section>
      <section className='simple-questionnaire-setup-subsection'>
        <UiSwitch
          className={`simple-questionnaire-close-timer-toggle${generalInvitePowEnabled ? " is-on" : ""}`}
          label={t("requirePow")}
          isSelected={generalInvitePowEnabled}
          onChange={(enabled) => {
            setGeneralInvitePowEnabled(enabled);
            if (enabled) {
              setDelegatedWorkerCapabilities((current) => current.filter((capability) => capability !== "issue_blind_tokens"));
            }
          }}
        />
        <div className={`simple-questionnaire-pow-slider${generalInvitePowEnabled ? "" : " is-disabled"}`}>
          <div className='simple-questionnaire-pow-slider-heading'>
            <label className='simple-voter-label' htmlFor='general-invite-pow-difficulty'>{t("powDifficulty")} - {t(generalInvitePowDurationHint(generalInvitePowSliderValue))}</label>
            <strong>{generalInvitePowSliderValue} bits</strong>
          </div>
          <input
            id='general-invite-pow-difficulty'
            type='range'
            min={0}
            max={GENERAL_INVITE_POW_MAX_DIFFICULTY}
            step={1}
            value={generalInvitePowSliderValue}
            disabled={!generalInvitePowEnabled}
            onChange={(event) => setGeneralInvitePowDifficulty(event.target.value)}
          />
          <div className='simple-questionnaire-pow-slider-scale' aria-hidden='true'>
            <span>{t("powOff")}</span><span>{t("powInstant")}</span><span>~1 sec</span><span>~10 sec</span><span>~1 min</span>
          </div>
        </div>
        </section>
      </section>
      </section>

      <section className='simple-questionnaire-editor-section' aria-labelledby='questionnaire-voter-groups-heading'>
        <div className='simple-questionnaire-questions-head'>
          <div>
            <h4 id='questionnaire-voter-groups-heading' className='simple-voter-section-title simple-questionnaire-questions-title'>{t("voterGroups")}</h4>
          </div>
          <span>{voterGroups.length}/100</span>
        </div>
        <section className='simple-questionnaire-build-cardlet simple-questionnaire-voter-groups'>
        <div className='simple-questionnaire-voter-group-add'>
          <UiTextField
            aria-label={t("addGroupLabel")}
            inputClassName='simple-voter-input'
            inputProps={{
              value: newVoterGroupLabel,
              placeholder: t("enterGroup"),
              maxLength: 80,
              onChange: (event) => setNewVoterGroupLabel(event.target.value),
              onKeyDown: (event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  addVoterGroup();
                }
              },
            }}
          />
          <UiButton icon='add' onPress={addVoterGroup} isDisabled={!newVoterGroupLabel.trim() || voterGroups.length >= 100}>
            {t("addGroup")}
          </UiButton>
        </div>
        {voterGroups.length > 0 ? (
          <div className='simple-questionnaire-voter-group-list'>
            {voterGroups.map((group) => {
              const inUse = questions.some((question) => questionRequiredScope(question) === group.id);
              return (
                <div key={group.id} className='simple-questionnaire-voter-group-row'>
                  <UiTextField
                    label={t("groupName")}
                    inputClassName='simple-voter-input'
                    inputProps={{
                      value: group.label,
                      maxLength: 80,
                      onChange: (event) => updateVoterGroupLabel(group.id, event.target.value),
                    }}
                  />
                  <UiButton
                    variant='danger'
                    icon='delete'
                    onPress={() => removeVoterGroup(group.id)}
                    isDisabled={inUse}
                    aria-label={inUse ? "Voter group is in use" : "Remove voter group"}
                  >
                    {t("actionRemove")}
                  </UiButton>
                </div>
              );
            })}
          </div>
        ) : null}
        </section>
      </section>

      </details>
      <div id='questionnaire-questions-section' className='simple-questionnaire-questions-head' tabIndex={-1}>
        <h4 className='simple-voter-section-title simple-questionnaire-questions-title'>{t("questions")} ({questions.length})</h4>
      </div>
      <div className='simple-questionnaire-question-list'>
        {(() => {
          function renderQuestion(node: QuestionEditorNode<QuestionnaireQuestionDraft>, position: number, siblings: QuestionEditorNode<QuestionnaireQuestionDraft>[], parentLabel?: string): ReactNode {
          const { question, index, label, children } = node;
          const canMoveUp = position > 0;
          const canMoveDown = position < siblings.length - 1;
          const promptMissing = !resolveLocalised(question.prompt, "en").trim();
          const questionIncomplete = !isQuestionDraftValid(question);
          const questionFooter = (
            <div className='simple-questionnaire-question-footer'>
              <UiButton
                icon='add'
                className='simple-voter-secondary simple-questionnaire-follow-up-button'
                aria-label={t("questionFollow").replace("{n}", String(label))}
                isDisabled={questionnaireEditorLocked || (question.type !== "yes_no" && question.type !== "multiple_choice") || (question.type === "multiple_choice" && question.options.length === 0)}
                title={question.type === "yes_no" || question.type === "multiple_choice" ? t("followHelp") : t("followNeeds")}
                onPress={() => addFollowUpQuestion(index)}
              >{t("addFollow")}</UiButton>
              <div className='simple-questionnaire-question-toolbar' aria-label={`Question ${label} actions`}>
                <UiButton
                  icon='copy'
                  iconOnly
                  className='simple-voter-secondary simple-questionnaire-icon-button'
                  aria-label={t("questionDuplicate").replace("{n}", String(label))}
                  title={t("questionDuplicate").replace("{n}", String(label))}
                  onPress={() => duplicateQuestion(index)}
                />
                <UiButton
                  icon='delete'
                  iconOnly
                  className='simple-voter-secondary simple-questionnaire-icon-button simple-questionnaire-remove-button'
                  aria-label={t("questionRemove").replace("{n}", String(label))}
                  title={t("questionRemove").replace("{n}", String(label))}
                  onPress={() => deleteQuestion(index)}
                />
              </div>
            </div>
          );

          const questionHeader = (
              <div className='simple-questionnaire-question-head'>
                <div className='simple-questionnaire-question-title-row'>
                  <p className='simple-voter-question simple-questionnaire-question-title'>{label}</p>
                  <UiSelect
                    selectClassName='simple-voter-input simple-questionnaire-type-dropdown'
                    aria-label={t("questionTypeLabel").replace("{n}", String(label))}
                    value={question.type}
                    onChange={(event) => setQuestionType(index, event.target.value as QuestionnaireQuestionDraft["type"])}
                  >
                    {QUESTION_TYPE_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>{t(option.labelKey)}</option>
                    ))}
                  </UiSelect>
                  <UiSelect
                    selectClassName='simple-voter-input simple-questionnaire-ballot-group-dropdown'
                    aria-label={t("questionGroupLabel").replace("{n}", String(label))}
                    value={questionRequiredScope(question) ?? ""}
                    onChange={(event) => setQuestionBallotGroup(index, event.target.value)}
                  >
                    {questionVoterGroupOptions.map((option) => (
                      <option key={option.value || "main"} value={option.value}>{option.value ? option.label : t("mainGroup")}</option>
                    ))}
                  </UiSelect>
                </div>
                <div className='simple-questionnaire-question-controls'>
                  <UiSwitch
                    className={`simple-questionnaire-required-toggle${question.required ? " is-on" : ""}`}
                    label={t("statusRequired")}
                    isSelected={question.required}
                    onChange={(checked) => {
                        updateQuestion(index, (entry) => {
                          if (entry.type === "rank") {
                            const minimumRanked = checked
                              ? Math.max(1, Math.min(entry.options.length, entry.minimumRanked || 1))
                              : 0;
                            return bumpQuestionBallotSlotVersion({ ...entry, minimumRanked, required: minimumRanked > 0 });
                          }
                          return bumpQuestionBallotSlotVersion({ ...entry, required: checked });
                        });
                    }}
                  />
                  <div className='simple-questionnaire-question-toolbar' aria-label={`Question ${label} ordering`}>
                    <UiButton
                      icon='uploadLine'
                      iconOnly
                      className='simple-voter-secondary simple-questionnaire-icon-button'
                      aria-label={t("questionUp").replace("{n}", String(label))}
                      title={t("questionUp").replace("{n}", String(label))}
                      isDisabled={!canMoveUp}
                      onPress={() => moveQuestion(index, -1)}
                    />
                    <UiButton
                      icon='downloadLine'
                      iconOnly
                      className='simple-voter-secondary simple-questionnaire-icon-button'
                      aria-label={t("questionDown").replace("{n}", String(label))}
                      title={t("questionDown").replace("{n}", String(label))}
                      isDisabled={!canMoveDown}
                      onPress={() => moveQuestion(index, 1)}
                    />
                  </div>
                </div>
              </div>
          );
          return (
            <div key={`${question.questionId}-${index}`} role='group' aria-label={`Question ${label}`} data-question-id={question.questionId} className={`simple-questionnaire-question-card${parentLabel ? " is-follow-up" : ""}${questionIncomplete ? " is-incomplete" : ""}`}>
              {/* Conditional display (showIf) configuration comes before the question itself. */}
              <div className='simple-questionnaire-conditional-config'>
                {question.showIf ? (
                  <>
                    <div className='simple-questionnaire-follow-up-heading'>
                      <p className='simple-voter-note'>{(() => {
                        const parentIndex = questions.findIndex(entry => entry.questionId === question.showIf?.dependsOnQuestionId);
                        return parentIndex < 0 ? "Parent question removed. Make this question standalone or remove it." : parentLabel ? `Follow-up to question ${parentLabel}` : `Invalid question order: move this follow-up below ${questionDependencyLabel(questions[parentIndex])}.`;
                      })()}</p>
                      <UiButton className='simple-voter-secondary' aria-label={`Make question ${label} standalone`} onPress={() => {
                        followUpFocusIndexRef.current = index;
                        updateQuestion(index, entry => withShowIf(entry, null));
                      }}>{t("standalone")}</UiButton>
                    </div>
                    {(() => {
                      const depQuestion = questions.find((q) => q.questionId === question.showIf?.dependsOnQuestionId);
                      if (!depQuestion) return null;
                      const requiredAnswer = question.showIf.requiredAnswer;

                      if (depQuestion.type === "yes_no") {
                        const yesValue = requiredAnswer.answerType === "yes_no" ? requiredAnswer.value : true;
                        return (
                          <div className='simple-questionnaire-conditional-answer' role='radiogroup' aria-label={`Question ${label} required answer`}>
                            <span className='simple-voter-note'>{t("showAnswer")}</span>
                            <label className='simple-questionnaire-conditional-radio'>
                              <input
                                type='radio'
                                name={`question-${index}-conditional-answer`}
                                aria-label={`Question ${label} required answer Yes`}
                                checked={yesValue === true}
                                onChange={() => {
                                  updateQuestion(index, (entry) => withShowIf(entry, {
                                    dependsOnQuestionId: question.showIf!.dependsOnQuestionId,
                                    requiredAnswer: { answerType: "yes_no", value: true },
                                  }));
                                }}
                              />
                              {t("answerYes")}
                            </label>
                            <label className='simple-questionnaire-conditional-radio'>
                              <input
                                type='radio'
                                name={`question-${index}-conditional-answer`}
                                aria-label={`Question ${label} required answer No`}
                                checked={yesValue === false}
                                onChange={() => {
                                  updateQuestion(index, (entry) => withShowIf(entry, {
                                    dependsOnQuestionId: question.showIf!.dependsOnQuestionId,
                                    requiredAnswer: { answerType: "yes_no", value: false },
                                  }));
                                }}
                              />
                              {t("answerNo")}
                            </label>
                          </div>
                        );
                      }

                      if (depQuestion.type === "multiple_choice") {
                        const selectedIds = requiredAnswer.answerType === "multiple_choice" ? requiredAnswer.selectedOptionIds : [];
                        return (
                          <div className='simple-questionnaire-conditional-options'>
                            <p className='simple-voter-note'>{t(depQuestion.multiSelect ? "showAll" : "showChosen")}</p>
                            {depQuestion.options.map((opt) => (
                              <label key={opt.optionId} className='simple-questionnaire-conditional-checkbox'>
                                <input
                                  type={depQuestion.multiSelect ? 'checkbox' : 'radio'}
                                  name={`question-${index}-conditional-options`}
                                  aria-label={`Question ${label} require ${opt.optionId}`}
                                  checked={selectedIds.includes(opt.optionId)}
                                  onChange={(event) => {
                                    const next = !depQuestion.multiSelect ? [opt.optionId] : event.target.checked
                                      ? [...selectedIds, opt.optionId]
                                      : selectedIds.filter((id) => id !== opt.optionId);
                                    updateQuestion(index, (entry) => withShowIf(entry, {
                                      dependsOnQuestionId: question.showIf!.dependsOnQuestionId,
                                      requiredAnswer: { answerType: "multiple_choice", selectedOptionIds: next },
                                    }));
                                  }}
                                />
                                {resolveLocalised(opt.label, "en") || opt.optionId}
                              </label>
                            ))}
                          </div>
                        );
                      }

                      // For rank / free_text dependencies, show a note
                      return <p className='simple-questionnaire-conditional-note'>This question type does not support conditional display.</p>;
                    })()}
                  </>
                ) : null}
              </div>
              {questionHeader}
              <LocalisedTextTranslations
                value={question.prompt}
                onChange={(next) => {
                  updateQuestion(index, (entry) => ({ ...entry, prompt: next }));
                }}
                ariaLabel={t("questionPromptLabel").replace("{n}", String(label))}
                placeholder={t("questionPrompt")}
                inputClassName={`simple-voter-input${promptMissing ? " is-missing" : ""}`}
                invalid={promptMissing}
                idPrefix={`question-prompt-${index}`}
                disabled={questionnaireEditorLocked}
              />
              {question.type === "multiple_choice" ? (
                <div className='simple-voter-field-stack simple-voter-field-stack-tight simple-questionnaire-option-stack'>
                  <div className='simple-questionnaire-options-editor'>
                    <div className='simple-questionnaire-options-list'>
                      {question.options.map((option, optionIndex) => (
                        <div key={option.optionId} className='simple-questionnaire-option-row'>
                          <LocalisedTextTranslations
                            value={option.label}
                            onChange={(nextLabel) => {
                              updateQuestion(index, (entry) => {
                                if (entry.type !== "multiple_choice") {
                                  return entry;
                                }
                                return bumpQuestionBallotSlotVersion({
                                  ...entry,
                                  options: entry.options.map((entryOption, entryOptionIndex) => (
                                    entryOptionIndex === optionIndex ? { ...entryOption, label: nextLabel } : entryOption
                                  )),
                                });
                              });
                            }}
                            ariaLabel={`Option ${optionIndex + 1}`}
                            inputClassName={`simple-voter-input${!resolveLocalised(option.label, "en").trim() ? " is-missing" : ""}`}
                            invalid={!resolveLocalised(option.label, "en").trim()}
                            idPrefix={`question-${index}-option-${optionIndex}`}
                            disabled={questionnaireEditorLocked}
                          />
                          <UiButton
                            icon='delete'
                            iconOnly
                            className='simple-voter-secondary simple-questionnaire-option-delete-button'
                            aria-label={`Delete option ${optionIndex + 1}`}
                            title={`Delete option ${optionIndex + 1}`}
                            onPress={() => {
                              updateQuestion(index, (entry) => (
                                entry.type === "multiple_choice"
                                  ? bumpQuestionBallotSlotVersion({ ...entry, options: entry.options.filter((_, entryOptionIndex) => entryOptionIndex !== optionIndex) })
                                  : entry
                              ));
                            }}
                          />
                        </div>
                      ))}
                    </div>
                    <UiButton
                      icon='add'
                      className='simple-voter-secondary simple-questionnaire-action-button simple-questionnaire-add-option-button'
                      onPress={() => {
                        updateQuestion(index, (entry) => {
                          if (entry.type !== "multiple_choice") {
                            return entry;
                          }
                          return bumpQuestionBallotSlotVersion({
                            ...entry,
                            options: [...entry.options, createNextOption(entry.options)],
                          });
                        });
                      }}
                    >
                      {t("addOption")}
                    </UiButton>
                  </div>
                  <UiSwitch
                    className={`simple-questionnaire-required-toggle${question.multiSelect ? " is-on" : ""}`}
                    label={t("allowMultiple")}
                    isSelected={question.multiSelect}
                    onChange={(checked) => {
                        updateQuestion(index, (entry) => (
                          entry.type === "multiple_choice"
                            ? bumpQuestionBallotSlotVersion({ ...entry, multiSelect: checked })
                            : entry
                        ));
                    }}
                  />
                  {questionFooter}
                </div>
              ) : null}
              {question.type === "rank" ? (
                <div className='simple-voter-field-stack simple-voter-field-stack-tight'>
                  <div className='simple-questionnaire-options-editor'>
                    <div className='simple-questionnaire-options-list'>
                      {question.options.map((option, optionIndex) => (
                        <div key={option.optionId} className='simple-questionnaire-option-row'>
                          <LocalisedTextTranslations
                            value={option.label}
                            onChange={(nextLabel) => {
                              updateQuestion(index, (entry) => {
                                if (entry.type !== "rank") {
                                  return entry;
                                }
                                return bumpQuestionBallotSlotVersion({
                                  ...entry,
                                  options: entry.options.map((entryOption, entryOptionIndex) => (
                                    entryOptionIndex === optionIndex ? { ...entryOption, label: nextLabel } : entryOption
                                  )),
                                });
                              });
                            }}
                            ariaLabel={`Rank option ${optionIndex + 1}`}
                            inputClassName={`simple-voter-input${!resolveLocalised(option.label, "en").trim() ? " is-missing" : ""}`}
                            invalid={!resolveLocalised(option.label, "en").trim()}
                            idPrefix={`question-${index}-rank-option-${optionIndex}`}
                            disabled={questionnaireEditorLocked}
                          />
                          <UiButton
                            icon='delete'
                            iconOnly
                            className='simple-voter-secondary simple-questionnaire-option-delete-button'
                            aria-label={`Delete rank option ${optionIndex + 1}`}
                            title={`Delete rank option ${optionIndex + 1}`}
                            onPress={() => {
                              updateQuestion(index, (entry) => {
                                if (entry.type !== "rank") {
                                  return entry;
                                }
                                const options = entry.options.filter((_, entryOptionIndex) => entryOptionIndex !== optionIndex);
                                const minimumRanked = Math.min(
                                  options.length,
                                  Math.max(0, Math.floor(Number.isFinite(entry.minimumRanked) ? entry.minimumRanked : 0)),
                                );
                                return bumpQuestionBallotSlotVersion({
                                  ...entry,
                                  options,
                                  minimumRanked,
                                  required: minimumRanked > 0,
                                });
                              });
                            }}
                          />
                        </div>
                      ))}
                    </div>
                    <UiButton
                      icon='add'
                      className='simple-voter-secondary simple-questionnaire-action-button simple-questionnaire-add-option-button'
                      onPress={() => {
                        updateQuestion(index, (entry) => {
                          if (entry.type !== "rank") {
                            return entry;
                          }
                          return bumpQuestionBallotSlotVersion({
                            ...entry,
                            options: [...entry.options, createNextOption(entry.options)],
                          });
                        });
                      }}
                    >
                      {t("addOption")}
                    </UiButton>
                  </div>
                  <div className='simple-questionnaire-rank-settings'>
                    <UiSelect
                      label={t("minRanked")}
                      id={`question-rank-minimum-${index}`}
                      selectClassName='simple-voter-input simple-questionnaire-rank-minimum'
                      value={String(question.minimumRanked)}
                      onChange={(event) => {
                        const parsed = Number.parseInt(event.target.value, 10);
                        updateQuestion(index, (entry) => {
                          if (entry.type !== "rank") {
                            return entry;
                          }
                          const minimumRanked = Number.isFinite(parsed)
                            ? Math.min(entry.options.length, Math.max(0, parsed))
                            : 0;
                          return bumpQuestionBallotSlotVersion({ ...entry, minimumRanked, required: minimumRanked > 0 });
                        });
                      }}
                    >
                      <option value='0'>{t("none")}</option>
                      {question.options.map((option, optionIndex) => (
                        <option key={option.optionId} value={String(optionIndex + 1)}>
                          {optionIndex + 1}
                        </option>
                      ))}
                    </UiSelect>
                    {questionFooter}
                  </div>
                </div>
              ) : null}
              {question.type === "free_text" ? (
                <div className='simple-voter-field-stack simple-voter-field-stack-tight simple-questionnaire-free-text-stack'>
                  <div className='simple-questionnaire-max-length-row'>
                    <UiTextField
                      label={t("maxLength")}
                      inputClassName='simple-voter-input simple-questionnaire-max-length-input'
                      inputProps={{
                        id: `question-max-${index}`,
                        inputMode: 'numeric',
                        value: String(question.maxLength),
                        onChange: (event) => {
                          const parsed = Number.parseInt(event.target.value, 10);
                          updateQuestion(index, (entry) => (
                            entry.type === "free_text"
                              ? bumpQuestionBallotSlotVersion({ ...entry, maxLength: Number.isFinite(parsed) && parsed > 0 ? parsed : entry.maxLength })
                              : entry
                          ));
                        },
                      }}
                    />
                  </div>
                  <UiSwitch
                    className={`simple-questionnaire-required-toggle${question.encryptResponses ? " is-on" : ""}`}
                    label={t("encryptedAnswers")}
                    isSelected={Boolean(question.encryptResponses)}
                    onChange={(checked) => {
                        updateQuestion(index, (entry) => (
                          entry.type === "free_text"
                            ? bumpQuestionBallotSlotVersion({ ...entry, encryptResponses: checked })
                            : entry
                        ));
                    }}
                  />
                  {questionFooter}
                </div>
              ) : null}
              {!(["rank", "multiple_choice", "free_text"] as string[]).includes(question.type) ? questionFooter : null}
              {children.length ? <div className='simple-questionnaire-follow-ups' aria-label={`Follow-ups to question ${label}`}>{children.map((child, childIndex) => renderQuestion(child, childIndex, children, label))}</div> : null}
            </div>
          );
          }
          return buildQuestionEditorTree(questions).map((node, position, siblings) => renderQuestion(node, position, siblings));
        })()}
      </div>
      <UiButton
        icon='add'
        className='simple-questionnaire-add-question-button'
        onPress={addQuestion}
      >
        {t("addQuestion")}
      </UiButton>
              </fieldset>
              {!isProxyBuildPage && !publishedDefinition ? (
                <section className='simple-questionnaire-publish-summary' aria-label='Questionnaire summary'>
                   <h3>{t("readyLive")}</h3>
                  <ul>
                    <li className={titleReady ? "is-ready" : ""}><UiIcon name='check' />{t("voteTitle")}</li>
                    <li className={descriptionReady ? "is-ready" : ""}><UiIcon name='check' />{t("voteDescription")}</li>
                    <li className={questions.length > 0 && questions.every(isQuestionDraftValid) ? "is-ready" : ""}><UiIcon name='check' />{questions.length} {questions.length === 1 ? t("voterQuestion") : t("questions")}</li>
                  </ul>
                  {!props.onNextGuardian && goLiveButton}
                </section>
              ) : null}

	          </div>
	          {hasBuildSideActions && !isProxyBuildPage ? (
	            <aside className='simple-questionnaire-build-aside'>
	              <section className='simple-questionnaire-build-side-card simple-questionnaire-build-actions'>
	                {showEmptyRosterRoundNotice ? (
	                  <p className='simple-voter-note'>{t("newRoundHint")}</p>
	                ) : null}
	                {!coordinatorNsec.trim() ? (
	                  <p className='simple-voter-note'>{t("organiserKeyMissing")}</p>
	                ) : null}
	                {publishValidation && !publishValidation.valid ? (
	                  <div>
                      <p className='simple-voter-note'>{!titleReady ? t("addTitle") : !questionsValid ? t("completeQuestions") : t("reviewSettings")}</p>
                      <details className='simple-organiser-disclosure'>
                        <summary>{t("validationDetails")}</summary>
                        <p className='simple-voter-note'>{publishValidation.errors[0] ?? "unknown_error"}</p>
                      </details>
                    </div>
	                ) : null}
	                {statusNotice}
	              </section>
	            </aside>
          ) : null}
          <div id='delegated-worker-section' className='simple-questionnaire-build-proxy'>
            <SimpleCollapsibleSection
              title={t("guardian")}
              titleToggleLabel={t("guardian")}
              defaultCollapsed={!isProxyBuildPage}
              expandSignal={auditProxyExpandSignal}
              hideToggle={isProxyBuildPage}
            >
              <div className={`simple-questionnaire-worker-section${isProxyBuildPage ? " is-proxy-page" : ""}`}>
                {!isProxyBuildPage ? (
                  <>
                    <UiSelect
                      label={t("mode")}
                      id='delegation-mode'
                      selectClassName='simple-voter-input'
                      value={delegationMode}
                      onChange={(event) => handleDelegationModeChange(event.target.value === "delegated_worker" ? "delegated_worker" : "browser_only")}
                    >
                      <option value='browser_only'>{t("browserOnly")}</option>
                      <option value='delegated_worker'>{t("guardian")}</option>
                    </UiSelect>
                    <p className='simple-voter-note'>
                      A Guardian issues ballots while you’re offline.
                    </p>
                    {delegationMode === "browser_only" && activeWorkerDelegation ? (
                      <p className='simple-voter-note'>
                        Guardian still active. Revoke it or reset to Browser only.
                      </p>
                    ) : null}
                    {delegationMode === "delegated_worker" && !selectedWorkerStatus ? (
                      <p className='simple-voter-note'>
                        Guardian not confirmed. Check it before emailing voters.
                      </p>
                    ) : null}
                  </>
                ) : null}

                {showDelegatedWorkerControls ? (
                  <>
                <section className='simple-delegate-section simple-delegate-direct-launch-section'>
                  <div className='simple-delegate-confirm-panel' data-tone={connectionTone}>
                    <div>
                      <p className='simple-organiser-connection' role='status' aria-label={t("guardianConnection")}>{t(delegationStatusLabel)}</p>
                      <p className='simple-voter-note'>{!selectedQuestionnaireIsKnownPublished ? t("guardianGoLive")
                        : connectionTone === 'active' ? t("guardianProcessing")
                        : connectionTone === 'sent' ? t("guardianAddVoters")
                        : guardianFailed && unconfirmedConfig ? t("guardianKeepRunning")
                        : guardianFailed ? t("guardianCheck")
                        : configuringGuardian || awaitingQuickStart ? t("guardianWait")
                        : quickStartAt ? t("guardianRetry")
                        : connectionTone === 'idle' || delegationStatusLabel === 'Guardian online' ? t("guardianIntro")
                        : t("guardianCheck")}</p>
                      {paperWarning ? <p className='simple-voter-note'>{paperWarning}</p> : null}
                      {isProxyBuildPage && guardianFailed ? statusNotice : null}
                      {isProxyBuildPage && guardianFailed && unconfirmedConfig && (
                        <UiButton icon='refresh' className='simple-voter-primary'
                          onPress={() => void confirmGuardian(true, unconfirmedConfig)}>
                          {t("guardianRetryConfig")}
                        </UiButton>
                      )}
                      {workerStatusNotice ? <p className='simple-voter-note' role='status'>{t(workerStatusNotice)}</p> : null}
                    </div>
                  </div>
                  <details key={guardianConfigured ? "restart" : "setup"} className='simple-organiser-disclosure guardian-setup' open={!guardianConfigured && !(guardianFailed && unconfirmedConfig)}>
                    <summary>{guardianConfigured || guardianOnline ? t("guardianRestart") : t("guardianStart")}</summary>
                      <p className='simple-voter-note'>{t("guardianRun")}</p>
                      <div className='simple-delegate-launch-controls'>
                        <UiSelect
                          label={t("guardianPlatform")}
                          id='worker-download-target'
                          selectClassName='simple-voter-input'
                          value={selectedWorkerDownloadTarget}
                          onChange={(event) => setSelectedWorkerDownloadTarget(event.target.value as WorkerLauncherTargetKey)}
                        >
                          {WORKER_LAUNCHER_TARGET_OPTIONS.map((option) => (
                            <option key={option.key} value={option.key}>{option.label}</option>
                          ))}
                        </UiSelect>
                        <UiButton
                          icon={isCopyLabelActive("worker-direct-command") ? "check" : "copy"}
                          className='simple-voter-primary'
                          isDisabled={configuringGuardian || !coordinatorNsec || !coordinatorNpub || !generatedWorkerNsec || generatedWorkerNpub !== delegatedWorkerNpub}
                          onPress={() => void copyWorkerCommand(workerDirectCommand, "worker-direct-command")}
                        >
                          {isCopyLabelActive("worker-direct-command") ? t("actionCopied") : t("guardianCopyCommand")}
                        </UiButton>
                      </div>
                      {selectedWorkerDownloadTarget === "linuxX64" ? (
                        <a className='guardian-download' href={GUARDIAN_LINUX_URL} target='_blank' rel='noopener noreferrer'>
                          {t("guardianDownload")} · Linux x64 · Blossom
                        </a>
                      ) : null}
                      <p className='guardian-warning'>{t("guardianWarning")}</p>
                  </details>
                </section>

                <details className='simple-delegate-section simple-organiser-disclosure'>
                  <summary>{t("guardianDetails")}</summary>
                  {isProxyBuildPage && !guardianFailed ? statusNotice : null}
                  <dl className='guardian-facts'>
                    <dt>{t("guardianHeartbeat")}</dt><dd>{formatWorkerTime(selectedWorkerStatus?.heartbeatAt, t("guardianUnseen"))}</dd>
                    {selectedWorkerStatus?.workerVersion ? <><dt>{t("guardianVersion")}</dt><dd>{selectedWorkerStatus.workerVersion}</dd></> : null}
                    {selectedWorkerStatus?.lastBlindIssuanceAt ? <><dt>{t("guardianIssuance")}</dt><dd>{formatWorkerTime(selectedWorkerStatus.lastBlindIssuanceAt, "–")}</dd></> : null}
                    {selectedWorkerStatus?.lastVoteVerificationAt ? <><dt>{t("guardianVerified")}</dt><dd>{formatWorkerTime(selectedWorkerStatus.lastVoteVerificationAt, "–")}</dd></> : null}
                    {selectedWorkerStatus?.lastDecisionPublishAt ? <><dt>{t("guardianDecision")}</dt><dd>{formatWorkerTime(selectedWorkerStatus.lastDecisionPublishAt, "–")}</dd></> : null}
                    {privateQueueProgress ? <><dt>{t("guardianQueue")}</dt><dd>{t("guardianProgress")
                      .replace("{queued}", String(privateQueueProgress.queuedCount))
                      .replace("{accepted}", String(privateQueueProgress.acceptedCount))
                      .replace("{rejected}", String(privateQueueProgress.rejectedCount))
                      .replace("{threshold}", String(privateQueueProgress.batchThreshold))
                      .replace("{deadline}", formatWorkerTime(privateQueueProgress.submissionDeadline, "–"))}</dd></> : null}
                  </dl>
                  <div className='simple-voter-action-row simple-voter-action-row-inline simple-voter-action-row-tight'>
                    {!guardianConfigured && !configuringGuardian && !awaitingQuickStart ? (
                      <UiButton icon='check' className='simple-voter-secondary' onPress={() => void confirmGuardian(true)}>
                        {t("guardianConfirm")}
                      </UiButton>
                    ) : null}
                    {activeWorkerDelegation || delegationMode === "delegated_worker" ? (
                      <UiButton icon='refresh' className='simple-voter-secondary' isDisabled={configuringGuardian}
                        onPress={() => { if (window.confirm(t("guardianConfirmReset"))) void resetIssuerToBrowserOnly(); }}>
                        {t("guardianReset")}
                      </UiButton>
                    ) : null}
                  </div>
                </details>

                <details className='simple-delegate-section simple-organiser-disclosure'
                  onToggle={(event) => { if (!event.currentTarget.open) setShowGuardianKey(false); }}>
                  <summary>{t("guardianAccount")}</summary>
                   <div className='simple-delegate-copy-field'>
                     <UiTextField
                        label={t("guardianNpub")}
                       inputClassName='simple-voter-input simple-delegate-copy-value'
                       inputProps={{
                         id: 'delegated-worker-npub',
                         placeholder: 'npub1...',
                         readOnly: true,
                         value: delegatedWorkerNpub,
                         onChange: (event) => {
                           const nextWorkerNpub = event.target.value;
                           setDelegatedWorkerNpub(nextWorkerNpub);
                           if (normaliseWorkerNpub(nextWorkerNpub) !== normaliseWorkerNpub(generatedWorkerNpub)) {
                             setGeneratedWorkerNsec("");
                             setGeneratedWorkerNpub("");
                           }
                         },
                       }}
                     />
                      <UiButton icon={isCopyLabelActive("worker-npub") ? 'check' : 'copy'} iconOnly aria-label={t("guardianCopyNpub")} className='simple-delegate-copy-button' onPress={() => void copyWorkerCommand(delegatedWorkerNpub, "worker-npub")} />
                   </div>
                  {generatedWorkerNsec && generatedWorkerNpub === delegatedWorkerNpub ? (
                    <div className='guardian-secret'>
                      <UiTextField
                        label={t("guardianSecret")}
                        inputClassName='simple-voter-input simple-delegate-copy-value'
                        inputProps={{
                          id: 'generated-worker-nsec', readOnly: true, autoComplete: 'off',
                          placeholder: '••••••••••••', value: showGuardianKey ? generatedWorkerNsec : '',
                        }}
                      />
                      <UiButton icon={false} aria-pressed={showGuardianKey} aria-controls='generated-worker-nsec'
                        onPress={() => setShowGuardianKey((visible) => !visible)}>
                        {showGuardianKey ? t("guardianHideKey") : t("guardianReveal")}
                      </UiButton>
                      <UiButton icon={isCopyLabelActive("worker-nsec") ? 'check' : 'copy'} aria-label={t("guardianCopyKey")}
                        onPress={() => void copyWorkerCommand(generatedWorkerNsec, "worker-nsec")}>
                        {isCopyLabelActive("worker-nsec") ? t("actionCopied") : t("actionCopy")}
                      </UiButton>
                    </div>
                  ) : null}
                  <UiButton icon='key' className='simple-voter-secondary' isDisabled={configuringGuardian || !!activeWorkerDelegation} onPress={generateWorkerCredentials}>
                    {t("guardianNewAccount")}
                  </UiButton>
                </details>

                <section className={`simple-delegate-section simple-collapsible-section${workerMoreOptionsCollapsed ? " is-collapsed" : ""}`}>
                  <div className='simple-collapsible-header'>
                    <h4 className='simple-delegate-title simple-collapsible-title'>{t("guardianAdvanced")}</h4>
                    <UiButton
                      icon={workerMoreOptionsCollapsed ? "chevronRight" : "chevronDown"}
                      className='simple-collapsible-toggle'
                      aria-expanded={!workerMoreOptionsCollapsed}
                      aria-controls='worker-more-options'
                      onPress={() => setWorkerMoreOptionsCollapsed((current) => !current)}
                    >
                      {workerMoreOptionsCollapsed ? t("show") : t("hide")}
                    </UiButton>
                  </div>
                  <div id='worker-more-options' className='simple-collapsible-body'>
                    <div className='simple-collapsible-body-inner'>
                      <section className='simple-delegate-section'>
                        <h4 className='simple-delegate-title'>{t("controlRelays")}</h4>
                        <UiTextArea
                          textAreaClassName='simple-voter-input'
                          textAreaProps={{
                            id: 'delegated-worker-relays',
                            'aria-label': t("controlRelays"),
                            rows: 2,
                            placeholder: DEFAULT_WORKER_CONTROL_RELAYS.join(", "),
                            value: delegatedWorkerControlRelays,
                            onChange: (event) => setDelegatedWorkerControlRelays(event.target.value),
                          }}
                        />
                        <p className='simple-voter-note'>{t("defaultRelaysHint")}</p>
                      </section>

                      <section className='simple-delegate-section'>
                        <h4 className='simple-delegate-title'>{t("setExpiry")}</h4>
                        <UiSwitch
                          className={`simple-questionnaire-required-toggle${delegatedWorkerExpiryEnabled ? " is-on" : ""}`}
                          label={t("expiryEnabled")}
                          isSelected={delegatedWorkerExpiryEnabled}
                          onChange={(enabled) => {
                              setDelegatedWorkerExpiryEnabled(enabled);
                              if (!enabled) {
                                setDelegatedWorkerExpiryMinutes("");
                              } else if (!delegatedWorkerExpiryMinutes.trim()) {
                                setDelegatedWorkerExpiryMinutes("120");
                              }
                          }}
                        />
                        <UiTextField
                          label={t("expiryMinutes")}
                          inputClassName='simple-voter-input'
                          isDisabled={!delegatedWorkerExpiryEnabled}
                          inputProps={{
                            id: 'delegated-worker-expiry',
                            value: delegatedWorkerExpiryMinutes,
                            onChange: (event) => setDelegatedWorkerExpiryMinutes(event.target.value),
                          }}
                        />
                      </section>

                      <section className='simple-delegate-section'>
                        <h4 className='simple-delegate-title'>{t("capabilities")}</h4>
                        <div className='simple-delegate-capability-list'>
                          <UiSwitch
                            className='simple-delegate-capability-row'
                            label={t("issueBlind")}
                            isSelected={delegatedWorkerCapabilities.includes("issue_blind_tokens")}
                            onChange={() => toggleWorkerCapability("issue_blind_tokens")}
                          />
                          <UiSwitch
                            className='simple-delegate-capability-row'
                            label={t("verifyPublic")}
                            isSelected={delegatedWorkerCapabilities.includes("verify_public_submissions")}
                            onChange={() => toggleWorkerCapability("verify_public_submissions")}
                          />
                          <UiSwitch
                            className='simple-delegate-capability-row'
                            label={t("publishDecisions")}
                            isSelected={delegatedWorkerCapabilities.includes("publish_submission_decisions")}
                            onChange={() => toggleWorkerCapability("publish_submission_decisions")}
                          />
                          <UiSwitch
                            className='simple-delegate-capability-row'
                            label={t("closeAll")}
                            isSelected={delegatedWorkerCapabilities.includes("close_questionnaire")}
                            onChange={() => toggleWorkerCapability("close_questionnaire")}
                          />
                          <UiSwitch
                            className='simple-delegate-capability-row'
                            label={t("publishSummary")}
                            isSelected={delegatedWorkerCapabilities.includes("publish_result_summary")}
                            onChange={() => toggleWorkerCapability("publish_result_summary")}
                          />
                          <UiSwitch
                            className='simple-delegate-capability-row'
                            label={t("queuePrivate")}
                            isSelected={delegatedWorkerCapabilities.includes("queue_private_submissions")}
                            onChange={() => toggleWorkerCapability("queue_private_submissions")}
                          />
                          <UiSwitch
                            className='simple-delegate-capability-row'
                            label={t("queueReport")}
                            isSelected={delegatedWorkerCapabilities.includes("report_private_progress")}
                            onChange={() => toggleWorkerCapability("report_private_progress")}
                          />
                          <UiSwitch
                            className='simple-delegate-capability-row'
                            label={t("releaseBatches")}
                            isSelected={delegatedWorkerCapabilities.includes("release_submission_batches")}
                            onChange={() => toggleWorkerCapability("release_submission_batches")}
                          />
                        </div>
                      </section>

                      <section className='simple-delegate-section'>
                        <h4 className='simple-delegate-title'>{t("privateQueue")}</h4>
                        <UiSwitch
                          className='simple-delegate-capability-row'
                          label={t("privateQueueEnabled")}
                          isSelected={privateWorkerEnabled}
                          onChange={setPrivateWorkerEnabled}
                        />
                        {privateWorkerEnabled ? (
                          <>
                            <UiTextArea
                              label={t("privateRelays")}
                              textAreaClassName='simple-voter-input'
                              textAreaProps={{
                                rows: 2,
                                value: privateWorkerDmRelays,
                                onChange: (event) => setPrivateWorkerDmRelays(event.target.value),
                              }}
                            />
                            <UiTextField
                              label={t("privateThreshold")}
                              inputClassName='simple-voter-input'
                              inputProps={{
                                value: privateWorkerBatchThreshold,
                                inputMode: 'numeric',
                                onChange: (event) => setPrivateWorkerBatchThreshold(event.target.value),
                              }}
                            />
                            <UiTextField
                              label={t("privateDeadline")}
                              inputClassName='simple-voter-input'
                              inputProps={{
                                value: privateWorkerSubmissionDeadline,
                                placeholder: '2027-01-01T12:00:00Z',
                                onChange: (event) => setPrivateWorkerSubmissionDeadline(event.target.value),
                              }}
                            />
                          </>
                        ) : null}
                      </section>
                    </div>
                  </div>
                </section>

                  </>
                ) : null}
              </div>
            </SimpleCollapsibleSection>
          </div>
        </div>
      </section>
      {props.onNextGuardian && !isProxyBuildPage && (
        <nav className='simple-organiser-next simple-prepare-next' aria-label={t("nextStep")}>
          {previewGuardian && !publishedDefinition && (
            <p className='simple-voter-note' role='status'>{t("guardianDraftHint")}</p>
          )}
          {goLiveButton}
          <UiButton icon='chevronRight' iconPosition='end' className='simple-voter-secondary'
            isDisabled={isDefinitionPublishInFlight}
            onPress={() => {
              if (publishedDefinition || previewGuardian) props.onNextGuardian?.();
              else setPreviewGuardian(true);
            }}>
            {previewGuardian && !publishedDefinition ? t("guardianPreview") : `${t("actionNext")}: ${t("guardian")}`}
          </UiButton>
        </nav>
      )}
      {publishConfirmDialog}
    </>
  );
}
