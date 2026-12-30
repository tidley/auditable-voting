import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { getCoreRowModel, useReactTable, type ColumnDef } from "@tanstack/react-table";
import { finalizeEvent, generateSecretKey, getPublicKey, nip19, nip44 } from "nostr-tools";
import QRCode from "qrcode";
import { decodeNsec, deriveNpubFromNsec, isValidNpub } from "./nostrIdentity";
import { deriveActorDisplayId } from "./actorDisplay";
import { deriveIdentityWords } from "./identityWords";
import { buildPrivateInviteCreationFeedback } from "./simpleCoordinatorFeedback";
import {
  subscribeSimpleCoordinatorFollowers,
  subscribeSimpleDmAcknowledgements,
  subscribeSimpleCoordinatorShareAssignments,
  subscribeSimpleCoordinatorMlsWelcomes,
  subscribeSimpleShardRequests,
  subscribeSimpleSubCoordinatorApplications,
  sendSimpleCoordinatorRoster,
  sendSimpleCoordinatorMlsWelcome,
  sendSimpleDmAcknowledgement,
  sendSimpleShareAssignment,
  sendSimpleSubCoordinatorJoin,
  sendSimpleRoundTicket,
  isDeliveryConfirmed,
  type SimpleDmAcknowledgement,
  type SimpleCoordinatorFollower,
  type SimpleShardRequest,
  type SimpleSubCoordinatorApplication,
} from "./simpleShardDm";
import {
  subscribeSimpleLiveVotes,
  subscribeSimpleSubmittedVotes,
  publishSimpleLiveVote,
  SIMPLE_PUBLIC_RELAYS,
  type SimpleLiveVoteSession,
  type SimpleSubmittedVote,
} from "./simpleVotingSession";
import {
  deriveCoordinatorElectionId,
  CoordinatorControlService,
  npubsToHexRoster,
  type CoordinatorControlCache,
  type CoordinatorControlPublishDiagnostic,
} from "./services/CoordinatorControlService";
import {
  ProtocolStateService,
  SIMPLE_PUBLIC_ELECTION_ID,
  type ProtocolStateCache,
} from "./services/ProtocolStateService";
import type {
  CoordinatorEngineStatus,
  CoordinatorEngineView,
} from "./core/coordinatorCoreAdapter";
import { SIMPLE_COORDINATOR_CONTROL_KIND } from "./core/coordinatorEventBridge";
import {
  fetchCoordinatorControlEvents,
  subscribeCoordinatorControl,
  type CoordinatorControlReadMode,
} from "./nostr/subscribeCoordinatorControl";
import SimpleCollapsibleSection from "./SimpleCollapsibleSection";
import SimpleIdentityPanel from "./SimpleIdentityPanel";
import SimpleMessagesPanel from "./SimpleMessagesPanel";
import SimpleRelayPanel from "./SimpleRelayPanel";
import SimpleUnlockGate from "./SimpleUnlockGate";
import DeliveryPanel from "./otpDelivery/DeliveryPanel";
import type { IssuerStatus } from "./otpDelivery/issuerStatus";
import { UiButton, UiDataTable, UiIcon, UiSelect, UiSwitch, UiTextField, type UiIconName } from "./ui/DesignLayer";
import { useLocaleSafe, useTSafe } from "./i18n/LanguageContext";
import { LanguageSwitcher } from "./i18n/LanguageSwitcher";
import { t, type UiStringKey } from "./i18n/uiStrings";
import { type SupportedLocale } from "./i18n/types";
import QuestionnaireCoordinatorPanel, {
  QUESTIONNAIRE_ID_RESET_EVENT,
  guardianSignal,
  useGuardianInbox,
  readStoredQuestionnaireRelayInput,
  resetStoredQuestionnaireDraftId,
  storeBrowserOnlyIssuer,
  type QuestionnairePrimaryPublishAction,
  type QuestionnaireReadinessItem,
  type QuestionnaireSetupFocusTarget,
  writeStoredQuestionnaireRelayInput,
} from "./QuestionnaireCoordinatorPanel";
import {
  questionnaireResponseDetailMatchesSearch,
  type QuestionnaireResultsDashboardResponseDetail,
} from "./QuestionnaireResultsDashboard";
import { extractNpubFromScan } from "./npubScan";
import {
  processOptionAQueuesForCoordinatorLive,
  QuestionnaireOptionACoordinatorRuntime,
} from "./questionnaireOptionARuntime";
import {
  publishQuestionnaireAdmissionAnnouncement,
  publishQuestionnairePrivateInviteStatus,
} from "./questionnaireNostr";
import { buildInviteUrl, buildQuestionnaireInviteUrl } from "./questionnaireInvite";
import {
  buildQuestionnaireInviteShareSubject,
  buildQuestionnaireInviteShareText,
} from "./questionnaireInviteShare";
import {
  generateQuestionnaireInviteCode,
  hashQuestionnaireInviteCode,
  hashQuestionnairePrivateInviteClaim,
} from "./questionnaireInviteCode";
import { readCachedQuestionnaireDefinition, readCachedQuestionnaireDefinitionReference } from "./questionnaireDefinitionCache";
import { buildQuestionnaireDefinitionReference } from "./questionnaireDefinitionReference";
import {
  primeNip65RelayHints,
  setNip65EnabledForSession,
} from "./nip65RelayHints";
import { formatRoundOptionLabel } from "./roundLabel";
import {
  fetchLatestSimpleBlindKeyAnnouncement,
  generateSimpleBlindKeyPair,
  publishSimpleBlindKeyAnnouncement,
  type SimpleBlindKeyAnnouncement,
  type SimpleBlindPrivateKey,
} from "./simpleShardCertificate";
import {
  clearSimpleActorState,
  downloadSimpleFullStateBackup,
  isSimpleActorStateLocked,
  loadSimpleActorState,
  loadSimpleActorStateWithOptions,
  parseEncryptedSimpleActorBackupBundle,
  parseEncryptedSimpleFullStateBackupBundle,
  parseSimpleActorBackupBundle,
  parseSimpleFullStateBackupBundle,
  restoreSimpleFullStateBackupBundle,
  saveSimpleActorState,
  SimpleActorStateLockedError,
  type SimpleActorKeypair,
} from "./simpleLocalState";
import { useHelplineUnreadIndicator } from "./useHelplineUnreadIndicator";
import {
  buildCoordinatorFollowerRowsRust,
  mergeSimpleFollowersRust,
  normalizeRelaysRust,
  selectTicketRetryTargetsRust,
} from "./wasm/auditableVotingCore";
import { createSignerService, SignerServiceError } from "./services/signerService";
import { getSharedNostrPool } from "./sharedNostrPool";
import { selectRelaysWithBackoff, withRelayOutcomes } from "./relayBackoff";
import type {
  BallotSubmission,
  BearerInviteCodeEntry,
  BearerInviteCodeState,
  BlindBallotIssuance,
  BlindBallotRequest,
  ElectionSummary,
  QuestionnaireAnswer,
  WhitelistClaimState,
} from "./questionnaireOptionA";
import {
  normaliseQuestionnaireBallotGroup,
  questionRequiredScope,
  type QuestionnaireResponsePayload,
} from "./questionnaireProtocol";
import { resolveLocalised } from "./i18n/resolveLocale";
import type { QuestionnaireAcceptedResponse } from "./questionnaireRuntime";
import {
  loadAdmittedVoters,
  loadCoordinatorState,
  loadElectionSummary,
  findCoordinatorBlindSigningPrivateKey,
  readBlindIssuanceAckRecord,
  removeAdmittedVoter,
  saveAdmittedVoters,
  updateAdmittedVoter,
  upsertAdmittedVoters,
  type AdmittedVoterRecord,
} from "./questionnaireOptionAStorage";
import {
  publishOptionAWorkerDelegationRevocationDm,
  publishOptionAWorkerElectionConfigDm,
  type WorkerElectionConfigSnapshot,
} from "./questionnaireOptionABlindDm";
import { fetchLatestQuestionnaireDefinitionByCoordinator, fetchQuestionnaireActiveWorkerDelegationForCapability } from "./questionnaireTransport";
import { createWorkerDelegationRevocation, loadStoredWorkerDelegation, nextWorkerElectionConfigVersion, publishWorkerDelegationRevocation, selectWorkerDelegationForConfig, upsertStoredWorkerDelegation, workerElectionConfigSyncKey, type WorkerDelegationCertificate, type WorkerDelegationRevocation } from "./questionnaireWorkerDelegation";
import { tryWriteClipboard } from "./clipboard";
import {
  QUESTIONNAIRE_FLOW_MODE_PUBLIC_SUBMISSION_V1,
  QUESTIONNAIRE_PROTOCOL_VERSION_V2,
  QUESTIONNAIRE_RESPONSE_MODE_BLIND_TOKEN,
} from "./questionnaireProtocolConstants";
import { canStartQuestionnaireRound } from "./coordinatorNewRound";
import { useTransientCopiedLabel } from "./useTransientCopiedLabel";
import PaperBallotCoordinatorPanel from "./PaperBallotCoordinatorPanel";
import type { PaperBallotAdmissionEntry } from "./paperBallotAdmission";

type CoordinatorTab = "configure" | "proxy" | "participants" | "messages" | "settings";
type PendingParticipantSettings = {
  note?: string;
  proxyVoter?: boolean;
  ballotGroup?: string | null;
};

export const SIMPLE_COORDINATOR_MENU_NAV_EVENT = "auditable-voting:coordinator-menu-nav";

export function paperBallotAdmissionsWorkerConfigKey(entries: PaperBallotAdmissionEntry[]) {
  return entries
    .map((entry) => `${entry.registryKey}:${entry.state}:${entry.expiresAt}:${entry.redeemedAt ?? ""}:${entry.redeemedRequestId ?? ""}:${entry.redeemedIssuanceId ?? ""}`)
    .sort()
    .join("|");
}

type SimpleCoordinatorAppProps = {
  accountMenu?: ReactNode;
  onOpenObserver?: () => void;
};

type SimpleCoordinatorKeypair = {
  npub: string;
  nsec: string;
};

function ParticipantNoteField({
  id,
  value,
  draftValue,
  restoreFocus,
  restoreSelectionStart,
  restoreSelectionEnd,
  onDraftChange,
  onCommit,
  onFocusStateChange,
}: {
  id: string;
  value: string;
  draftValue?: string;
  restoreFocus?: boolean;
  restoreSelectionStart?: number | null;
  restoreSelectionEnd?: number | null;
  onDraftChange: (note: string) => void;
  onCommit: (note: string) => void;
  onFocusStateChange: (state: { id: string; selectionStart: number | null; selectionEnd: number | null } | null) => void;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const focusedRef = useRef(false);
  const [localValue, setLocalValue] = useState(draftValue ?? value);

  useEffect(() => {
    if (focusedRef.current) {
      return;
    }
    setLocalValue(draftValue ?? value);
  }, [draftValue, value]);

  useLayoutEffect(() => {
    if (!restoreFocus) {
      return;
    }
    const input = inputRef.current;
    if (!input || document.activeElement === input) {
      return;
    }
    input.focus({ preventScroll: true });
    const start = restoreSelectionStart ?? input.value.length;
    const end = restoreSelectionEnd ?? start;
    try {
      input.setSelectionRange(
        Math.min(start, input.value.length),
        Math.min(end, input.value.length),
      );
    } catch {
      // Some input modes do not support selection ranges.
    }
  }, [restoreFocus, restoreSelectionEnd, restoreSelectionStart]);

  const rememberSelection = (input: HTMLInputElement) => {
    onFocusStateChange({
      id,
      selectionStart: input.selectionStart,
      selectionEnd: input.selectionEnd,
    });
  };

  return (
    <UiTextField
      fieldClassName='simple-admitted-voter-note-field'
      inputClassName='simple-voter-input simple-voter-input-inline'
      inputRef={inputRef}
      inputProps={{
        id,
        value: localValue,
        "aria-label": "Note",
        onFocus: (event) => {
          focusedRef.current = true;
          rememberSelection(event.currentTarget);
        },
        onChange: (event) => {
          const note = event.currentTarget.value;
          setLocalValue(note);
          onDraftChange(note);
          rememberSelection(event.currentTarget);
        },
        onSelect: (event) => {
          rememberSelection(event.currentTarget);
        },
        onBlur: (event) => {
          focusedRef.current = false;
          const note = event.currentTarget.value;
          setLocalValue(note);
          onDraftChange(note);
          onFocusStateChange(null);
          if (note !== value) {
            onCommit(note);
          }
        },
      }}
    />
  );
}

export function ParticipantBallotGroupSelect({
  id,
  value,
  restoreFocus,
  onCommit,
  onFocusStateChange,
  onSavingChange,
  options,
}: {
  id: string;
  value: string;
  restoreFocus?: boolean;
  onCommit: (ballotGroup: string) => void | Promise<void>;
  onFocusStateChange: (id: string | null) => void;
  onSavingChange?: (saving: boolean) => void;
  options: Array<{ value: string; label: string }>;
}) {
  const groupRef = useRef<HTMLDivElement | null>(null);
  const focusedRef = useRef(false);
  const [localValue, setLocalValue] = useState(value);
  const [savingValue, setSavingValue] = useState<string | null>(null);
  const selectOptions = options.some((option) => option.value === localValue)
    ? options
    : [...options, { value: localValue, label: `Previous group (${localValue})` }];

  useEffect(() => {
    if (focusedRef.current) {
      return;
    }
    setLocalValue(value);
  }, [value]);

  useLayoutEffect(() => {
    if (!restoreFocus) {
      return;
    }
    const group = groupRef.current;
    if (!group || group.contains(document.activeElement)) {
      return;
    }
    group.querySelector<HTMLSelectElement>("select")?.focus({ preventScroll: true });
  }, [restoreFocus]);

  return (
    <div
      id={id}
      ref={groupRef}
      className='simple-admitted-voter-ballot-options'
      role='group'
      aria-label='Voter group assignment'
      onFocus={() => {
        focusedRef.current = true;
        onFocusStateChange(id);
      }}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) {
          return;
        }
        focusedRef.current = false;
        onFocusStateChange(null);
      }}
    >
      <UiSelect
        selectClassName='simple-voter-input simple-admitted-voter-group-select'
        aria-label={savingValue !== null ? 'Voter group, saving' : 'Voter group'}
        value={localValue}
        onChange={(event) => {
          const nextValue = event.target.value;
          if (localValue === nextValue) {
            return;
          }
          setLocalValue(nextValue);
          setSavingValue(nextValue);
          onSavingChange?.(true);
          onFocusStateChange(id);
          scheduleAfterNextPaint(() => {
            void Promise.resolve(onCommit(nextValue)).finally(() => {
              scheduleAfterNextPaint(() => {
                setSavingValue(null);
                onSavingChange?.(false);
              });
            });
          });
        }}
      >
        {selectOptions.map((option) => (
          <option key={option.value || 'main'} value={option.value}>{option.label}</option>
        ))}
      </UiSelect>
      {savingValue !== null ? <span className='simple-admitted-voter-ballot-saving' aria-hidden='true' /> : null}
    </div>
  );
}

export function preserveParticipantBallotGroupCellWhileFocused<T>(
  nextColumns: ColumnDef<T>[],
  previousColumns: ColumnDef<T>[] | null,
  focusedGroupId: string | null,
) {
  if (!focusedGroupId || !previousColumns) {
    return nextColumns;
  }
  const previousCell = previousColumns.find((column) => column.id === "ballotGroup")?.cell;
  if (!previousCell) {
    return nextColumns;
  }
  return nextColumns.map((column) => (
    column.id === "ballotGroup" ? { ...column, cell: previousCell } : column
  ));
}

function scheduleAfterNextPaint(callback: () => void) {
  if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
    window.requestAnimationFrame(() => callback());
    return;
  }
  globalThis.setTimeout(callback, 0);
}

const PRIVATE_INVITE_CREATE_COPIED_MS = 1500;
const DEFAULT_QUESTIONNAIRE_READINESS_ITEMS: QuestionnaireReadinessItem[] = [
  { id: "basics", label: "Title & Description", shortLabel: "Info", complete: false, stageLabel: "1", group: "questionnaire", action: "setup_basics" },
  { id: "answers", label: "Add a Question", shortLabel: "Questions", complete: false, stageLabel: "2", group: "questionnaire", action: "setup_questions" },
  { id: "publish", label: "Published", shortLabel: "Pub", complete: false, stageLabel: "3", group: "session" },
  { id: "proxy", label: "Guardian setup", shortLabel: "Guardian", complete: false, optional: true, stageLabel: "3a", group: "session", action: "setup_proxy" },
  { id: "invite", label: "Results & Voters", shortLabel: "Voters", complete: false, stageLabel: "4", group: "session", action: "invite_voters" },
];

function questionnaireReadinessStatusLabel(item: QuestionnaireReadinessItem, locale: SupportedLocale) {
  if (item.optional && !item.complete) {
    return t("statusOptional", locale);
  }
  return item.complete ? t("statusComplete", locale) : t("statusPending", locale);
}

function questionnaireReadinessGroupIcon(group: QuestionnaireReadinessItem["group"] | "profile"): UiIconName {
  if (group === "session") {
    return "users";
  }
  if (group === "profile") {
    return "user";
  }
  return "edit";
}

function questionnaireReadinessEntryIcon(item: QuestionnaireReadinessItem): UiIconName {
  if (item.id === "basics") {
    return "clipboard";
  }
  if (item.id === "answers") {
    return "listAdd";
  }
  if (item.id === "publish") {
    return "uploadLine";
  }
  if (item.id === "proxy") {
    return "key";
  }
  if (item.id === "invite") {
    return "invite";
  }
  return "check";
}

function decryptOptionATextAnswerForCoordinator(input: {
  text: string;
  authorPubkey: string;
  coordinatorNsec?: string | null;
}) {
  const trimmed = input.text.trim();
  if (!trimmed.startsWith("enc:nip44v2:")) {
    return input.text;
  }
  const coordinatorSecretKey = decodeNsec(input.coordinatorNsec ?? "");
  if (!coordinatorSecretKey) {
    return input.text;
  }
  try {
    const authorHex = toHexPubkey(input.authorPubkey);
    const conversationKey = nip44.v2.utils.getConversationKey(coordinatorSecretKey, authorHex);
    const ciphertext = trimmed.slice("enc:nip44v2:".length);
    return nip44.v2.decrypt(ciphertext, conversationKey).trim() || "(empty)";
  } catch {
    return input.text;
  }
}

function optionAAnswerToQuestionnaireAnswer(
  answer: QuestionnaireAnswer,
  options?: { authorPubkey?: string; coordinatorNsec?: string | null },
): QuestionnaireResponsePayload["answers"][number] {
  if (answer.type === "yes_no") {
    return {
      questionId: answer.questionId,
      answerType: "yes_no",
      value: answer.answer === "yes",
    };
  }
  if (answer.type === "multiple_choice") {
    return {
      questionId: answer.questionId,
      answerType: "multiple_choice",
      selectedOptionIds: answer.answer,
    };
  }
  if (answer.type === "rank") {
    return {
      questionId: answer.questionId,
      answerType: "rank",
      rankedOptionIds: answer.answer,
    };
  }
  return {
    questionId: answer.questionId,
    answerType: "free_text",
    text: decryptOptionATextAnswerForCoordinator({
      text: answer.answer,
      authorPubkey: options?.authorPubkey ?? "",
      coordinatorNsec: options?.coordinatorNsec,
    }),
  };
}

function optionASubmissionToAcceptedResponse(
  submission: BallotSubmission,
  options?: { coordinatorNsec?: string | null },
): QuestionnaireAcceptedResponse {
  const parsedSubmittedAt = Date.parse(submission.submittedAt);
  const submittedAt = Number.isFinite(parsedSubmittedAt)
    ? Math.floor(parsedSubmittedAt / 1000)
    : Math.floor(Date.now() / 1000);
  const authorPubkey = submission.responseNpub?.trim() || submission.invitedNpub;
  const payload: QuestionnaireResponsePayload = {
    schemaVersion: 1,
    kind: "questionnaire_response_payload",
    questionnaireId: submission.electionId,
    responseId: submission.submissionId,
    submittedAt,
    answers: submission.payload.responses.map((answer) => optionAAnswerToQuestionnaireAnswer(answer, {
      authorPubkey,
      coordinatorNsec: options?.coordinatorNsec,
    })),
  };
  return {
    eventId: `optiona:${submission.submissionId}`,
    authorPubkey,
    tokenCommitment: submission.tokenCommitment,
    envelope: {
      schemaVersion: 1,
      eventType: "questionnaire_response_private",
      questionnaireId: submission.electionId,
      responseId: submission.submissionId,
      createdAt: submittedAt,
      authorPubkey,
      ciphertextScheme: "nip44v2",
      ciphertextRecipient: "option_a_dm",
      ciphertext: "option_a_dm_submission",
      payloadHash: submission.submissionId,
    },
    payload,
  };
}

type StatusIndicatorView = {
  className: string;
  icon: string;
  label: string;
};

function whitelistStatusIndicator(state: WhitelistClaimState): StatusIndicatorView {
  switch (state) {
    case "vote_accepted":
      return {
        className: "simple-vote-status-icon simple-status-indicator is-voter-issued",
        icon: "✓",
        label: "Ballot issued",
      };
    case "vote_rejected":
      return {
        className: "simple-vote-status-icon simple-status-indicator is-voter-issued",
        icon: "✓",
        label: "Ballot issued",
      };
    case "vote_received":
      return {
        className: "simple-vote-status-icon simple-status-indicator is-voter-received",
        icon: "B",
        label: "Ballot received",
      };
    case "blind_signature_issued":
      return {
        className: "simple-vote-status-icon simple-status-indicator is-voter-issued",
        icon: "S",
        label: "Ballot issued",
      };
    case "blind_request_received":
      return {
        className: "simple-vote-status-icon simple-status-indicator is-voter-requested",
        icon: "R",
        label: "Ballot requested",
      };
    case "claimed":
      return {
        className: "simple-vote-status-icon simple-status-indicator is-voter-claimed",
        icon: "C",
        label: "Invite claimed",
      };
    case "invited":
      return {
        className: "simple-vote-status-icon simple-status-indicator is-voter-invited",
        icon: "I",
        label: "Invite sent",
      };
    case "whitelisted":
    default:
      return {
        className: "simple-vote-status-icon simple-status-indicator is-voter-whitelisted",
        icon: "W",
        label: "Whitelisted",
      };
  }
}

function ballotReceivedStatusIndicator(): StatusIndicatorView {
  return {
    className: "simple-vote-status-icon simple-status-indicator is-ballot-received",
    icon: "B",
    label: "Ballot received",
  };
}

export function hasAcknowledgedBlindIssuanceForNpub(
  issuedBlindResponses: Record<string, BlindBallotIssuance> | undefined,
  pendingBlindRequests: Record<string, BlindBallotRequest> | undefined,
  invitedNpub: string,
  electionId: string,
) {
  const normalizedNpub = invitedNpub.trim();
  const normalizedElectionId = electionId.trim();
  if (!normalizedNpub || !normalizedElectionId) {
    return false;
  }
  const issuedByRequestId = new Map(
    Object.values(issuedBlindResponses ?? {})
      .filter((issuance) => issuance.invitedNpub === normalizedNpub && issuance.electionId === normalizedElectionId)
      .map((issuance) => [issuance.requestId, issuance]),
  );
  const requests = Object.values(pendingBlindRequests ?? {})
    .filter((request) => request.invitedNpub === normalizedNpub && request.electionId === normalizedElectionId);
  if (requests.length === 0) {
    return [...issuedByRequestId.values()].some((issuance) => {
      const ack = readBlindIssuanceAckRecord(issuance.requestId);
      return Boolean(ack && ack.issuanceId === issuance.issuanceId);
    });
  }
  return requests.every((request) => {
    const ack = readBlindIssuanceAckRecord(request.requestId);
    const issuance = issuedByRequestId.get(request.requestId);
    return Boolean(
      ack
      && ack.electionId === request.electionId
      && ack.invitedNpub === request.invitedNpub
      && (!issuance || ack.issuanceId === issuance.issuanceId)
    );
  });
}

export function voterApprovalWorkerConfigSyncOptions(input: {
  selectedDelegation: Pick<WorkerDelegationCertificate, "electionId"> | null;
  electionId: string;
  approvedVoterNpub: string;
}): { force: true; approvedVoterNpub: string } | null {
  const electionId = input.electionId.trim();
  const approvedVoterNpub = input.approvedVoterNpub.trim();
  if (!approvedVoterNpub || input.selectedDelegation?.electionId !== electionId) {
    return null;
  }
  return { force: true, approvedVoterNpub };
}

export async function runVoterApprovalLocked<T>(
  inFlight: Set<string>,
  key: string,
  action: () => Promise<T>,
): Promise<T | undefined> {
  if (inFlight.has(key)) {
    return undefined;
  }
  inFlight.add(key);
  try {
    return await action();
  } finally {
    inFlight.delete(key);
  }
}

export async function settleWorkerConfigSyncEntries(entries: Array<{
  electionId: string;
  waiters: Array<(synced: boolean) => void>;
  sync: () => Promise<boolean>;
}>, onFailure: (electionId: string, error: unknown) => void) {
  for (const entry of entries) {
    let synced = false;
    try {
      synced = await entry.sync();
    } catch (error) {
      onFailure(entry.electionId, error);
    } finally {
      for (const resolve of entry.waiters) {
        resolve(synced);
      }
    }
  }
}

function pendingAuthorisationStatusIndicator(): StatusIndicatorView {
  return {
    className: "simple-vote-status-icon simple-status-indicator is-voter-pending",
    icon: "?",
    label: "Waiting for authorisation",
  };
}

function privateInviteVoterStatusIndicator(input: {
  state: BearerInviteCodeState;
  redeemedNpub?: string | null;
  claimState?: WhitelistClaimState | null;
  markedUsedAt?: string | null;
  redemptionCount?: number;
  maxRedemptions?: number;
}): StatusIndicatorView {
  if (input.markedUsedAt?.trim()) {
    return {
      className: "simple-vote-status-icon simple-status-indicator is-voter-used",
      icon: "U",
      label: "Used",
    };
  }
  if (input.claimState) {
    if (input.claimState === "vote_accepted") {
      return {
        className: "simple-vote-status-icon simple-status-indicator is-voter-issued",
        icon: "✓",
        label: "Ballot issued",
      };
    }
    if (input.claimState === "vote_received") {
      return {
        className: "simple-vote-status-icon simple-status-indicator is-voter-received",
        icon: "B",
        label: "Ballot received",
      };
    }
    const indicator = whitelistStatusIndicator(input.claimState);
    if (input.claimState === "blind_signature_issued") {
      return { ...indicator, label: "Ballot sent" };
    }
    return indicator;
  }
  if (input.state === "redeemed" || input.redeemedNpub?.trim()) {
    return {
      className: "simple-vote-status-icon simple-status-indicator is-voter-claimed",
      icon: "O",
      label: "Ballot opened",
    };
  }
  if ((input.redemptionCount ?? 0) > 0) {
    return {
      className: "simple-vote-status-icon simple-status-indicator is-voter-claimed",
      icon: "O",
      label: `${input.redemptionCount} of ${input.maxRedemptions ?? 1} ballots opened`,
    };
  }
  return {
    className: "simple-vote-status-icon simple-status-indicator is-voter-whitelisted",
    icon: "-",
    label: "Not claimed",
  };
}

function setPrivateInviteUrlAutoBallot(inviteUrl: string, autoRequestBallot: boolean) {
  if (!inviteUrl.trim()) {
    return "";
  }
  try {
    const url = new URL(inviteUrl);
    if (autoRequestBallot) {
      url.searchParams.set("request_ballot", "1");
    } else {
      url.searchParams.delete("request_ballot");
      url.searchParams.delete("auto_request");
    }
    return url.toString();
  } catch {
    return inviteUrl;
  }
}

function setPrivateInviteUrlBallotGroup(inviteUrl: string, ballotGroup?: string | null) {
  if (!inviteUrl.trim()) {
    return "";
  }
  try {
    const url = new URL(inviteUrl);
    const normalised = normaliseQuestionnaireBallotGroup(ballotGroup);
    if (normalised) {
      url.searchParams.set("ballot_group", normalised);
    } else {
      url.searchParams.delete("ballot_group");
      url.searchParams.delete("ballotGroup");
    }
    return url.toString();
  } catch {
    return inviteUrl;
  }
}

const GATEWAY_SIGNER_NPUB_STORAGE_KEY = "app:auditable-voting:gateway:signer_npub";
const SIMPLE_IDENTITY_UPDATED_EVENT = "auditable-voting:identity-updated";

type TicketRelayResult = {
  relay: string;
  success: boolean;
  error?: string;
};

type TicketDeliveryState = {
  status: string;
  eventId?: string;
  requestId?: string;
  responseId?: string;
  priorEventIds?: string[];
  priorResponseIds?: string[];
  attempts?: number;
  resendCount?: number;
  ticketBuiltAt?: string;
  ticketPublishStartedAt?: string;
  ticketPublishSucceededAt?: string;
  ticketLastBackfillAttemptAt?: string;
  ticketStillMissing?: boolean;
  ticketRelayTargets?: string[];
  ticketRelaySuccessCount?: number;
  ticketPublishEventKind?: number;
  ticketPublishEventCreatedAt?: number;
  ticketPublishEventTags?: string[][];
  ticketPublishEventContent?: string;
  lastAttemptAt?: string;
  relayResults?: TicketRelayResult[];
};

type SimpleCoordinatorCache = {
  leadCoordinatorNpub: string;
  nip65Enabled: boolean;
  followers: SimpleCoordinatorFollower[];
  subCoordinators: SimpleSubCoordinatorApplication[];
  ticketDeliveries: Record<string, TicketDeliveryState>;
  autoSendFollowers: Record<string, boolean>;
  pendingRequests: SimpleShardRequest[];
  registrationStatus: string | null;
  assignmentStatus: string | null;
  questionPrompt: string;
  questionThresholdT: string;
  questionThresholdN: string;
  questionShareIndex: string;
  roundBlindPrivateKeys: Record<string, SimpleBlindPrivateKey>;
  roundBlindKeyAnnouncements: Record<string, SimpleBlindKeyAnnouncement>;
  publishStatus: string | null;
  coordinatorControlCache?: CoordinatorControlCache | null;
  protocolStateCache?: ProtocolStateCache | null;
  publishedVotes: SimpleLiveVoteSession[];
  selectedVotingId: string;
  selectedSubmittedVotingId: string;
  submittedVotes: SimpleSubmittedVote[];
};

type CoordinatorRuntimeReadiness = {
  phase: string;
  mlsJoinComplete: boolean;
  welcomeAckSent: boolean;
  initialControlBackfillComplete: boolean;
  autoApprovalComplete: boolean;
  roundOpenPublishSafe: boolean;
  blindKeyPublishSafe: boolean;
  ticketPlaneSafe: boolean;
};

type StartupRelayResult = {
  relay: string;
  success: boolean;
  error?: string;
};

type StartupControlReadFilter = {
  mode: CoordinatorControlReadMode;
  relays: string[];
  kinds: number[];
  tags: string[];
  since: number | null;
  until: number | null;
  limit: number;
  startedAt: string;
};

type BlindKeyDiagnostics = {
  blindKeyPublishAttempted: boolean;
  blindKeyPublishStartedAt: string | null;
  blindKeyPublishSucceeded: boolean;
  blindKeyPublishSucceededAt: string | null;
  blindKeyObservedBackLocally: boolean;
  blindKeyPublishAttemptCount: number;
  blindKeyPublishLastError: string | null;
  blindKeyEventId: string | null;
  blindKeyRelayTargets: string[];
  blindKeyRelaySuccessCount: number;
  blindKeyFailureClass:
    | "blind_key_not_attempted"
    | "blind_key_publish_unconfirmed"
    | "blind_key_published_not_observed"
    | "blind_key_published_and_observed_but_not_applied"
    | null;
};

type CoordinatorStartupDiagnostics = {
  mlsJoinStartedAt: string | null;
  mlsJoinLastAttemptAt: string | null;
  mlsJoinAttemptCount: number;
  mlsJoinLastResult: "pending" | "joined" | "not_joined" | "failed";
  mlsJoinResolvedAt: string | null;
  mlsJoinPackagePublishAttemptCount: number;
  mlsJoinPackagePublishSuccessCount: number;
  mlsJoinPackagePublishFailureCount: number;
  mlsJoinPackageLastPublishAt: string | null;
  mlsJoinPackageLastRelayResults: StartupRelayResult[];
  mlsWelcomeObservedCount: number;
  mlsWelcomeLastObservedAt: string | null;
  mlsWelcomePublishAttemptCount: number;
  mlsWelcomePublishSuccessCount: number;
  mlsWelcomePublishFailureCount: number;
  mlsWelcomeLastPublishAt: string | null;
  mlsWelcomeLastRelayResults: StartupRelayResult[];
  controlCarrierFetchAttemptCount: number;
  controlCarrierFetchLastAt: string | null;
  controlCarrierFetchLastCount: number;
  controlCarrierFetchLastError: string | null;
  controlCarrierSubscriptionObservedCount: number;
  controlCarrierSubscriptionLastObservedAt: string | null;
  controlCarrierLastObservedEventId: string | null;
  controlCarrierLastObservedSource: "initial_backfill" | "periodic_backfill" | "subscription" | "post_join_backfill" | null;
  startupPublishAttempted: boolean;
  startupPublishSucceeded: boolean;
  startupPublishEventId: string | null;
  startupPublishEventType: string | null;
  startupPublishEventKind: number | null;
  startupPublishEventTags: string[][];
  startupPublishEventCreatedAt: number | null;
  startupPublishRelayTargets: string[];
  startupPublishRelaySuccessCount: number;
  startupPublishRelayResults: StartupRelayResult[];
  startupPublishLocalEchoApplied: boolean;
  startupPublishProbeEventFoundByKindOnly: boolean;
  startupLiveFilter: StartupControlReadFilter | null;
  startupBackfillFilter: StartupControlReadFilter | null;
  startupObservedLive: boolean;
  startupObservedBackfill: boolean;
  startupProbeKindOnlyCount: number;
  startupProbeFilteredCount: number;
  startupProbeKindElectionCount: number;
  startupProbeKindElectionGroupCount: number;
  startupWriteSuccessRelays: string[];
  startupReadLiveRelays: string[];
  startupReadBackfillRelays: string[];
  startupRelayOverlap: string[];
  startupRelayNoOverlap: boolean;
  startupWriteRelayQueriedByBackfill: boolean;
  startupForcedRecoveryAttemptCount: number;
  startupForcedRecoveryLastAttemptAt: string | null;
  startupForcedRecoveryLastOutcome: "pending" | "recovered" | "not_recovered" | null;
  startupJoinFailureBucket: "publish_failure" | "observation_failure" | "state_transition_failure" | null;
};

type ImportedKnownVoterContact = {
  npub: string;
  nip05: string | null;
  profileName: string | null;
  petname: string | null;
};

const SIMPLE_TICKET_SEND_STAGGER_MS = 900;
const SIMPLE_HUMAN_ACTION_JITTER_MAX_MS = 30000;
const SIMPLE_COORDINATOR_CONTROL_BACKFILL_INTERVAL_MS = 4000;
const SIMPLE_COORDINATOR_ROUND_OPEN_POST_WELCOME_GRACE_MS = 1200;
const SIMPLE_COORDINATOR_ROUND_OPEN_RETRY_DELAY_MS = 5000;
const SIMPLE_COORDINATOR_ROUND_OPEN_RETRY_MAX_ATTEMPTS = 3;
const OPTION_A_LOCAL_NSEC_BACKGROUND_PROCESS_INTERVAL_MS = 10_000;
const OPTION_A_DEFAULT_BACKGROUND_PROCESS_INTERVAL_MS = 20_000;
const SIMPLE_TICKET_RETRY_MIN_AGE_MS = 10000;
const SIMPLE_TICKET_RETRY_MAX_ATTEMPTS = 3;
const SIMPLE_TICKET_SEND_MAX_CONCURRENCY = 3;
const SIMPLE_TICKET_OBSERVE_RECOVERY_AGE_MS = 5000;
const SIMPLE_COORDINATOR_STARTUP_FORCED_RECOVERY_DELAY_MS = 6000;
const SIMPLE_COORDINATOR_STARTUP_BACKFILL_LIMIT = 200;

function readDeploymentModeFromUrl() {
  if (typeof window === "undefined") {
    return "legacy";
  }
  return (new URLSearchParams(window.location.search).get("deployment") ?? "legacy")
    .trim()
    .toLowerCase();
}

function sortCoordinatorRoster(values: string[]) {
  return [...new Set(values.filter((value) => value.trim().length > 0))].sort();
}

function wait(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function randomHumanActionDelayMs() {
  const processEnv = (globalThis as typeof globalThis & {
    process?: { env?: Record<string, string | undefined> };
  }).process?.env;
  if (import.meta.env.MODE === "test" || processEnv?.VITEST) {
    return 0;
  }
  return Math.floor(Math.random() * SIMPLE_HUMAN_ACTION_JITTER_MAX_MS);
}

function createCoordinatorStartupDiagnostics(): CoordinatorStartupDiagnostics {
  return {
    mlsJoinStartedAt: null,
    mlsJoinLastAttemptAt: null,
    mlsJoinAttemptCount: 0,
    mlsJoinLastResult: "pending",
    mlsJoinResolvedAt: null,
    mlsJoinPackagePublishAttemptCount: 0,
    mlsJoinPackagePublishSuccessCount: 0,
    mlsJoinPackagePublishFailureCount: 0,
    mlsJoinPackageLastPublishAt: null,
    mlsJoinPackageLastRelayResults: [],
    mlsWelcomeObservedCount: 0,
    mlsWelcomeLastObservedAt: null,
    mlsWelcomePublishAttemptCount: 0,
    mlsWelcomePublishSuccessCount: 0,
    mlsWelcomePublishFailureCount: 0,
    mlsWelcomeLastPublishAt: null,
    mlsWelcomeLastRelayResults: [],
    controlCarrierFetchAttemptCount: 0,
    controlCarrierFetchLastAt: null,
    controlCarrierFetchLastCount: 0,
    controlCarrierFetchLastError: null,
    controlCarrierSubscriptionObservedCount: 0,
    controlCarrierSubscriptionLastObservedAt: null,
    controlCarrierLastObservedEventId: null,
    controlCarrierLastObservedSource: null,
    startupPublishAttempted: false,
    startupPublishSucceeded: false,
    startupPublishEventId: null,
    startupPublishEventType: null,
    startupPublishEventKind: null,
    startupPublishEventTags: [],
    startupPublishEventCreatedAt: null,
    startupPublishRelayTargets: [],
    startupPublishRelaySuccessCount: 0,
    startupPublishRelayResults: [],
    startupPublishLocalEchoApplied: false,
    startupPublishProbeEventFoundByKindOnly: false,
    startupLiveFilter: null,
    startupBackfillFilter: null,
    startupObservedLive: false,
    startupObservedBackfill: false,
    startupProbeKindOnlyCount: 0,
    startupProbeFilteredCount: 0,
    startupProbeKindElectionCount: 0,
    startupProbeKindElectionGroupCount: 0,
    startupWriteSuccessRelays: [],
    startupReadLiveRelays: [],
    startupReadBackfillRelays: [],
    startupRelayOverlap: [],
    startupRelayNoOverlap: true,
    startupWriteRelayQueriedByBackfill: false,
    startupForcedRecoveryAttemptCount: 0,
    startupForcedRecoveryLastAttemptAt: null,
    startupForcedRecoveryLastOutcome: null,
    startupJoinFailureBucket: null,
  };
}

function createBlindKeyDiagnostics(): BlindKeyDiagnostics {
  return {
    blindKeyPublishAttempted: false,
    blindKeyPublishStartedAt: null,
    blindKeyPublishSucceeded: false,
    blindKeyPublishSucceededAt: null,
    blindKeyObservedBackLocally: false,
    blindKeyPublishAttemptCount: 0,
    blindKeyPublishLastError: null,
    blindKeyEventId: null,
    blindKeyRelayTargets: [],
    blindKeyRelaySuccessCount: 0,
    blindKeyFailureClass: null,
  };
}

function readRuntimeIntOverride(name: string, fallback: number) {
  const processEnv = (globalThis as typeof globalThis & {
    process?: { env?: Record<string, string | undefined> };
  }).process?.env ?? {};
  const importMetaEnv = ((import.meta as unknown as { env?: Record<string, string | undefined> }).env) ?? {};
  const candidates = [
    importMetaEnv[`VITE_${name}`],
    importMetaEnv[name],
    processEnv[`VITE_${name}`],
    processEnv[name],
  ];
  for (const candidate of candidates) {
    const parsed = Number.parseInt(candidate ?? "", 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return fallback;
}

function normalizeLiveVoteSession(
  vote: Partial<SimpleLiveVoteSession> | null | undefined,
  fallbackCoordinatorNpubs: string[] = [],
): SimpleLiveVoteSession | null {
  if (
    !vote
    || typeof vote.votingId !== "string"
    || typeof vote.prompt !== "string"
    || typeof vote.coordinatorNpub !== "string"
    || typeof vote.createdAt !== "string"
    || typeof vote.eventId !== "string"
  ) {
    return null;
  }

  const authorizedCoordinatorNpubs = sortCoordinatorRoster(
    Array.isArray(vote.authorizedCoordinatorNpubs)
      ? vote.authorizedCoordinatorNpubs
      : [vote.coordinatorNpub, ...fallbackCoordinatorNpubs],
  );

  return {
    votingId: vote.votingId,
    prompt: vote.prompt,
    coordinatorNpub: vote.coordinatorNpub,
    createdAt: vote.createdAt,
    thresholdT: typeof vote.thresholdT === "number" ? vote.thresholdT : undefined,
    thresholdN: typeof vote.thresholdN === "number" ? vote.thresholdN : undefined,
    authorizedCoordinatorNpubs,
    eventId: vote.eventId,
  };
}

function createSimpleCoordinatorKeypair(): SimpleCoordinatorKeypair {
  const secretKey = generateSecretKey();
  return {
    nsec: nip19.nsecEncode(secretKey),
    npub: nip19.npubEncode(getPublicKey(secretKey)),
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

function extractNostrBech32Candidates(value: string): string[] {
  const matches = value.match(/(?:npub1|nprofile1)[023456789acdefghjklmnpqrstuvwxyz]+/gi) ?? [];
  const deduped = new Set<string>();
  for (const match of matches) {
    const normalized = match.trim().toLowerCase();
    if (normalized) {
      deduped.add(normalized);
    }
  }
  return [...deduped];
}

function normalizeInviteNpubInput(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }

  const withoutScheme = trimmed.toLowerCase().startsWith("nostr:")
    ? trimmed.slice("nostr:".length).trim()
    : trimmed;

  const candidates = new Set<string>([
    withoutScheme.toLowerCase(),
    ...extractNostrBech32Candidates(withoutScheme),
  ]);

  try {
    const decodedUri = decodeURIComponent(withoutScheme);
    candidates.add(decodedUri.toLowerCase());
    for (const match of extractNostrBech32Candidates(decodedUri)) {
      candidates.add(match);
    }
  } catch {
    // Ignore URI decode errors and keep raw candidates.
  }

  for (const candidate of candidates) {
    if (!candidate) {
      continue;
    }
    if (isValidNpub(candidate)) {
      return candidate;
    }
    try {
      const decoded = nip19.decode(candidate);
      if (decoded.type === "npub") {
        const npub = nip19.npubEncode(decoded.data as string);
        if (isValidNpub(npub)) {
          return npub;
        }
      }
      if (decoded.type === "nprofile") {
        const data = decoded.data as { pubkey?: string } | undefined;
        if (!data?.pubkey) {
          continue;
        }
        const npub = nip19.npubEncode(data.pubkey);
        if (isValidNpub(npub)) {
          return npub;
        }
      }
    } catch {
      continue;
    }
  }
  return null;
}

type InviteQrButtonProps = {
  value: string;
  label: string;
  title: string;
  onExpand: (preview: InviteQrPreview) => void;
};

type InviteQrPreview = Pick<InviteQrButtonProps, "value" | "label" | "title">;

const inviteQrSrcCache = new Map<string, string>();

function useInviteQrSrc(value: string) {
  const trimmed = value.trim();
  const [qrSrc, setQrSrc] = useState<string | null>(() => inviteQrSrcCache.get(trimmed) ?? null);

  useEffect(() => {
    let cancelled = false;

    if (!trimmed) {
      setQrSrc(null);
      return;
    }

    const cached = inviteQrSrcCache.get(trimmed);
    if (cached) {
      setQrSrc(cached);
      return;
    }
    setQrSrc(null);

    void QRCode.toDataURL(trimmed, {
      errorCorrectionLevel: "M",
      margin: 1,
      width: 384,
      color: {
        dark: "#070d10",
        light: "#ffffff",
      },
    }).then((nextQrSrc: string) => {
      if (!cancelled) {
        inviteQrSrcCache.set(trimmed, nextQrSrc);
        setQrSrc(nextQrSrc);
      }
    }).catch(() => {
      if (!cancelled) {
        setQrSrc(null);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [trimmed]);

  return qrSrc;
}

export function InviteQrButton({ value, label, title, onExpand }: InviteQrButtonProps) {
  const qrSrc = useInviteQrSrc(value);

  if (!value.trim()) {
    return null;
  }

  return (
    <UiButton
      icon={false}
      className='simple-invite-qr-trigger'
      onPress={() => {
        if (qrSrc) {
          onExpand({ value, label, title });
        }
      }}
      isDisabled={!qrSrc}
      aria-label={`Show large QR for ${label}`}
      data-invite-qr-value={value}
    >
      {qrSrc ? (
        <img src={qrSrc} alt={`QR code for ${label}`} />
      ) : (
        <span className='simple-invite-qr-fallback' aria-hidden='true' />
      )}
    </UiButton>
  );
}

export function InviteQrOverlay({ preview, onClose }: { preview: InviteQrPreview | null; onClose: () => void }) {
  const qrSrc = useInviteQrSrc(preview?.value ?? "");
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!preview) {
      return;
    }

    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const frameId = window.requestAnimationFrame(() => {
      dialogRef.current?.querySelector<HTMLElement>('button')?.focus();
    });
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
        return;
      }
      if (event.key === "Tab") {
        event.preventDefault();
        dialogRef.current?.querySelector<HTMLElement>('button')?.focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.cancelAnimationFrame(frameId);
      window.removeEventListener("keydown", handleKeyDown);
      if (previouslyFocused?.isConnected) {
        previouslyFocused.focus();
      } else {
        const replacementTrigger = [...document.querySelectorAll<HTMLElement>('[data-invite-qr-value]')]
          .find((element) => element.dataset.inviteQrValue === preview.value);
        replacementTrigger?.focus();
      }
    };
  }, [onClose, preview]);

  if (!preview || !qrSrc) {
    return null;
  }

  return (
    <div
      ref={dialogRef}
      className='simple-invite-qr-overlay'
      role='dialog'
      aria-modal='true'
      aria-label={`${preview.title} QR`}
      onClick={onClose}
    >
      <UiButton
        icon='cancel'
        className='simple-invite-qr-overlay-close'
        onPress={onClose}
        aria-label='Close QR preview'
      >
        Close
      </UiButton>
      <div className='simple-invite-qr-overlay-card' onClick={(event) => event.stopPropagation()}>
        <h3 className='simple-voter-question'>{preview.title}</h3>
        <img className='simple-invite-qr-overlay-image' src={qrSrc} alt={`Large QR code for ${preview.label}`} />
        <code className='simple-identity-code'>{preview.value}</code>
      </div>
    </div>
  );
}

function ParticipantsShownIcon() {
  return (
    <svg
      className='simple-auditor-question-response-icon'
      viewBox='0 0 24 24'
      aria-hidden='true'
      focusable='false'
    >
      <path
        d='M8.5 11.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7Zm7 0a3 3 0 1 1 0-6 3 3 0 0 1 0 6ZM2.75 19c.55-3.08 2.66-5 5.75-5s5.2 1.92 5.75 5H2.75Zm10.85 0a7.33 7.33 0 0 0-1.32-2.95A5.2 5.2 0 0 1 15.5 15c2.65 0 4.46 1.52 4.95 4H13.6Z'
        fill='currentColor'
      />
    </svg>
  );
}

type InviteActionIconName = "contacts" | "invite" | "copy" | "single-use";

function InviteActionIcon({ name }: { name: InviteActionIconName }) {
  const paths: Record<InviteActionIconName, string[]> = {
    contacts: [
      "M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z",
      "M2.75 19c.45-2.75 2.3-4.5 5.25-4.5s4.8 1.75 5.25 4.5H2.75Z",
      "M16.5 7.5h4",
      "M18.5 5.5v4",
      "M16.2 14.5c2.2.25 3.7 1.7 4.05 4.5h-4.1",
    ],
    invite: [
      "M4 6.5h10.5a3.5 3.5 0 0 1 0 7H8.25",
      "M8.25 13.5 11 10.75",
      "M8.25 13.5 11 16.25",
      "M17.5 5.5v4",
      "M15.5 7.5h4",
    ],
    copy: [
      "M8 8h10v10H8V8Z",
      "M5 15H4V4h11v1",
    ],
    "single-use": [
      "M7 12.5 10 15.5 17 8.5",
      "M12 2.75 4.75 5.5v6.1c0 4.6 3.05 7.85 7.25 9.65 4.2-1.8 7.25-5.05 7.25-9.65V5.5L12 2.75Z",
    ],
  };

  return (
    <svg
      className='simple-button-inline-icon'
      viewBox='0 0 24 24'
      aria-hidden='true'
      focusable='false'
    >
      {paths[name].map((path, index) => (
        <path key={`${name}-${index}`} d={path} />
      ))}
    </svg>
  );
}

function createLocalNsecSignerService(nsec: string) {
  const secretKey = decodeNsec(nsec);
  if (!secretKey) {
    return createSignerService();
  }
  const npub = nip19.npubEncode(getPublicKey(secretKey));
  return {
    async isAvailable() {
      return true;
    },
    async getPublicKey() {
      return npub;
    },
    async signMessage(message: string) {
      return `local:${message}`;
    },
    async signEvent<T extends Record<string, unknown>>(event: T) {
      const signed = finalizeEvent({
        ...(event as Record<string, unknown>),
      } as never, secretKey);
      return signed as unknown as T & { id?: string; sig?: string; pubkey?: string };
    },
    async nip44Encrypt(pubkey: string, plaintext: string) {
      const targetHex = toHexPubkey(pubkey);
      const conversationKey = nip44.v2.utils.getConversationKey(secretKey, targetHex);
      return nip44.v2.encrypt(plaintext, conversationKey);
    },
    async nip44Decrypt(pubkey: string, ciphertext: string) {
      const senderHex = toHexPubkey(pubkey);
      const conversationKey = nip44.v2.utils.getConversationKey(secretKey, senderHex);
      return nip44.v2.decrypt(ciphertext, conversationKey);
    },
  };
}

function shortVotingId(votingId: string) {
  return votingId.slice(0, 12);
}

function uniqueRelays(values: string[]) {
  return [...new Set(values.filter((value) => value.trim().length > 0))];
}

function reconcileStartupRelayDiagnostics(current: CoordinatorStartupDiagnostics) {
  const writeSuccessRelays = uniqueRelays(current.startupWriteSuccessRelays);
  const liveRelays = uniqueRelays(current.startupReadLiveRelays);
  const backfillRelays = uniqueRelays(current.startupReadBackfillRelays);
  const readRelays = uniqueRelays([...liveRelays, ...backfillRelays]);
  const overlap = writeSuccessRelays.filter((relay) => readRelays.includes(relay));
  const backfillOverlap = writeSuccessRelays.some((relay) => backfillRelays.includes(relay));
  return {
    startupWriteSuccessRelays: writeSuccessRelays,
    startupReadLiveRelays: liveRelays,
    startupReadBackfillRelays: backfillRelays,
    startupRelayOverlap: overlap,
    startupRelayNoOverlap: writeSuccessRelays.length > 0 && overlap.length === 0,
    startupWriteRelayQueriedByBackfill: backfillOverlap,
  } satisfies Partial<CoordinatorStartupDiagnostics>;
}

function formatCoordinatorControlStateLabel(
  view: CoordinatorEngineView | null,
  status?: CoordinatorEngineStatus | null,
) {
  if (status?.blocked_reason) {
    const latestRoundId = view?.latest_round?.round_id;
    return latestRoundId
      ? `${status.blocked_reason.replace(/\.$/, "")} for ${shortVotingId(latestRoundId)}.`
      : status.blocked_reason;
  }

  const latestRound = view?.latest_round ?? null;
  if (!latestRound) {
    if (status?.engine_kind === "open_mls" && !status.group_ready) {
      return "Waiting for supervisory group readiness.";
    }
    return null;
  }

  if (latestRound.phase === "open") {
    return `Organiser round open agreed for ${shortVotingId(latestRound.round_id)}.`;
  }

  if (latestRound.phase === "open_proposed") {
    if (latestRound.missing_open_committers.length === 0) {
      return `Organiser approvals received for ${shortVotingId(latestRound.round_id)}.`;
    }

    return `Waiting for organiser approvals for ${shortVotingId(latestRound.round_id)}.`;
  }

  if (latestRound.phase === "draft") {
    return `Round draft prepared for ${shortVotingId(latestRound.round_id)}.`;
  }

  if (latestRound.phase === "published") {
    return `Organiser result approval completed for ${shortVotingId(latestRound.round_id)}.`;
  }

  return `Organiser control state: ${latestRound.phase.replace(/_/g, " ")}.`;
}

function findLatestRoundRequest(
  requests: SimpleShardRequest[],
  voterNpub: string,
  votingId: string,
) {
  return requests
    .filter((request) => request.voterNpub === voterNpub && request.votingId === votingId)
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0] ?? null;
}

function buildShareAssignmentSignature(
  applications: SimpleSubCoordinatorApplication[],
  thresholdN: number | undefined,
) {
  const sortedApplications = [...applications].sort(
    (left, right) =>
      left.createdAt.localeCompare(right.createdAt) ||
      left.coordinatorNpub.localeCompare(right.coordinatorNpub),
  );

  return [
    String(thresholdN ?? ''),
    ...sortedApplications.map(
      (application, index) => `${application.coordinatorNpub}:${index + 2}`,
    ),
  ].join('|');
}

function formatCoordinatorList(values: string[]) {
  const labels = values.map((npub) => `Organiser ${deriveActorDisplayId(npub)}`);
  if (labels.length <= 1) {
    return labels[0] ?? "Organiser";
  }
  if (labels.length === 2) {
    return `${labels[0]} and ${labels[1]}`;
  }
  return `${labels.slice(0, -1).join(", ")}, and ${labels.at(-1)}`;
}

type OptionAQueueProcessingDebug = {
  inFlight: boolean;
  runCount: number;
  lastStartedAt: string | null;
  lastFinishedAt: string | null;
  lastElectionId: string | null;
  lastLocalNsecMode: boolean | null;
  lastProcessedElections: number | null;
  lastBlindRequestsSynced: number | null;
  lastSubmissionsSynced: number | null;
  lastBlindIssuancesDelivered: number | null;
  lastAcceptanceResultsDelivered: number | null;
  lastBlindRequestDiagnostics: unknown;
  lastSkippedReason: string | null;
  lastError: string | null;
};

export default function SimpleCoordinatorApp({ accountMenu, onOpenObserver }: SimpleCoordinatorAppProps = {}) {
  const { locale } = useLocaleSafe();
  const t = useTSafe();
  const [keypair, setKeypair] = useState<SimpleCoordinatorKeypair | null>(null);
  const [identityReady, setIdentityReady] = useState(false);
  const [coordinatorId, setCoordinatorId] = useState("pending");
  const [identityStatus, setIdentityStatus] = useState<string | null>(null);
  const [signerNpub, setSignerNpub] = useState<string>("");
  const [signerStatus, setSignerStatus] = useState<string | null>(null);
  const [backupStatus, setBackupStatus] = useState<string | null>(null);
  const [storagePassphrase, setStoragePassphrase] = useState("");
  const [storageLocked, setStorageLocked] = useState(false);
  const [storageStatus, setStorageStatus] = useState<string | null>(null);
  const [leadCoordinatorNpub, setLeadCoordinatorNpub] = useState("");
  const [nip65Enabled, setNip65Enabled] = useState(false);
  const [leadScannerActive, setLeadScannerActive] = useState(false);
  const [leadScannerStatus, setLeadScannerStatus] = useState<string | null>(null);
  const [followers, setFollowers] = useState<SimpleCoordinatorFollower[]>([]);
  const [subCoordinators, setSubCoordinators] = useState<SimpleSubCoordinatorApplication[]>([]);
  const [ticketDeliveries, setTicketDeliveries] = useState<Record<string, TicketDeliveryState>>({});
  const [autoSendFollowers, setAutoSendFollowers] = useState<Record<string, boolean>>({});
  const [pendingRequests, setPendingRequests] = useState<SimpleShardRequest[]>([]);
  const [dmAcknowledgements, setDmAcknowledgements] = useState<SimpleDmAcknowledgement[]>([]);
  const [registrationStatus, setRegistrationStatus] = useState<string | null>(null);
  const [assignmentStatus, setAssignmentStatus] = useState<string | null>(null);
  const [questionPrompt, setQuestionPrompt] = useState("Should the proposal pass?");
  const [questionThresholdT, setQuestionThresholdT] = useState("1");
  const [questionThresholdN, setQuestionThresholdN] = useState("1");
  const [questionShareIndex, setQuestionShareIndex] = useState("1");
  const [roundBlindPrivateKeys, setRoundBlindPrivateKeys] = useState<Record<string, SimpleBlindPrivateKey>>({});
  const [roundBlindKeyAnnouncements, setRoundBlindKeyAnnouncements] = useState<Record<string, SimpleBlindKeyAnnouncement>>({});
  const [publishStatus, setPublishStatus] = useState<string | null>(null);
  const [coordinatorControlCache, setCoordinatorControlCache] = useState<CoordinatorControlCache | null>(null);
  const [protocolStateCache, setProtocolStateCache] = useState<ProtocolStateCache | null>(null);
  const [derivedProtocolState, setDerivedProtocolState] = useState<Awaited<ReturnType<ProtocolStateService["replayPublicState"]>>["derivedState"] | null>(null);
  const [derivedPublicRounds, setDerivedPublicRounds] = useState<SimpleLiveVoteSession[]>([]);
  const [coordinatorControlView, setCoordinatorControlView] = useState<CoordinatorEngineView | null>(null);
  const [coordinatorControlStateLabel, setCoordinatorControlStateLabel] = useState<string | null>(null);
  const [blindKeyDiagnosticsVersion, setBlindKeyDiagnosticsVersion] = useState(0);
  const [initialControlBackfillComplete, setInitialControlBackfillComplete] = useState(false);
  const [autoApprovalComplete, setAutoApprovalComplete] = useState(false);
  const [welcomeAckSent, setWelcomeAckSent] = useState(false);
  const [publishedVotes, setPublishedVotes] = useState<SimpleLiveVoteSession[]>([]);
  const [selectedVotingId, setSelectedVotingId] = useState("");
  const [selectedSubmittedVotingId, setSelectedSubmittedVotingId] =
    useState('');
  const [submittedVotes, setSubmittedVotes] = useState<SimpleSubmittedVote[]>([]);
  const [activeTab, setActiveTab] = useState<CoordinatorTab>("configure");
  const [participantNavSection, setParticipantNavSection] = useState<"voters" | "results">("results");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const isMobileCoordinatorViewport = useCallback(() => (
    typeof window !== "undefined"
      && typeof window.matchMedia === "function"
      && window.matchMedia("(max-width: 900px)").matches
  ), []);
  const [newRoundMode, setNewRoundMode] = useState(false);
  const [draftQuestionnaireId, setDraftQuestionnaireId] = useState("");
  const [questionnaireReadinessItems, setQuestionnaireReadinessItems] = useState<QuestionnaireReadinessItem[]>(DEFAULT_QUESTIONNAIRE_READINESS_ITEMS);
  const [questionnairePrimaryPublishAction, setQuestionnairePrimaryPublishAction] = useState<QuestionnairePrimaryPublishAction>(null);
  const [primaryPublishActionSignal, setPrimaryPublishActionSignal] = useState(0);
  const [proxySetupSignal, setProxySetupSignal] = useState(0);
  const [editPublished, setEditPublished] = useState(false);
  const [setupSignal, setSetupSignal] = useState<Pick<ReturnType<typeof guardianSignal>, "delegationStatusLabel" | "connectionTone"> | null>(null);
  const [activeReadinessItemId, setActiveReadinessItemId] = useState<QuestionnaireReadinessItem["id"] | null>("basics");
  const [pendingParticipantSettingsByNpub, setPendingParticipantSettingsByNpub] = useState<Record<string, PendingParticipantSettings>>({});
  const [queuedParticipantApprovalByNpub, setQueuedParticipantApprovalByNpub] = useState<Record<string, true>>({});
  const [setupFocusRequest, setSetupFocusRequest] = useState<{ target: QuestionnaireSetupFocusTarget; signal: number }>({
    target: "basics",
    signal: 0,
  });
  const [relaySettingsExpandSignal, setRelaySettingsExpandSignal] = useState(0);
  const [questionnaireRelaysInput, setQuestionnaireRelaysInputState] = useState(() => readStoredQuestionnaireRelayInput());
  const [questionnaireRosterAnnouncement, setQuestionnaireRosterAnnouncement] = useState<{
    questionnaireId: string;
    state: string | null;
  }>({
    questionnaireId: "",
    state: null,
  });
  const updateQuestionnaireRosterAnnouncement = useCallback((nextStatus: {
    questionnaireId: string;
    state: string | null;
  }) => {
    setQuestionnaireRosterAnnouncement((current) => {
      const nextQuestionnaireId = nextStatus.questionnaireId.trim();
      const questionnaireId = nextQuestionnaireId || current.questionnaireId;
      const state = nextStatus.state ?? current.state;
      if (current.questionnaireId === questionnaireId && current.state === state) {
        return current;
      }
      return {
        // Keep the last known questionnaire id when panel status callbacks emit transient blanks.
        questionnaireId,
        state,
      };
    });
  }, []);
  const [admittedVoters, setAdmittedVoters] = useState<Record<string, AdmittedVoterRecord>>({});
  const [admittedVoterDraftNpub, setAdmittedVoterDraftNpub] = useState("");
  const [admittedVoterStatus, setAdmittedVoterStatus] = useState<string | null>(null);
  const [admittedVoterApplyInFlight, setAdmittedVoterApplyInFlight] = useState(false);
  const [participantActionByNpub, setParticipantActionByNpub] = useState<Record<string, string>>({});
  const [participantGroupSavingByNpub, setParticipantGroupSavingByNpub] = useState<Record<string, boolean>>({});
  const participantActionInFlightRef = useRef(new Set<string>());
  const [knownVoterInviteStatus, setKnownVoterInviteStatus] = useState<string | null>(null);
  const [knownVoterInviteRefreshNonce, setKnownVoterInviteRefreshNonce] = useState(0);
  const [optionAQueueProcessingDebug, setOptionAQueueProcessingDebug] = useState<OptionAQueueProcessingDebug>({
    inFlight: false,
    runCount: 0,
    lastStartedAt: null,
    lastFinishedAt: null,
    lastElectionId: null,
    lastLocalNsecMode: null,
    lastProcessedElections: null,
    lastBlindRequestsSynced: null,
    lastSubmissionsSynced: null,
    lastBlindIssuancesDelivered: null,
    lastAcceptanceResultsDelivered: null,
    lastBlindRequestDiagnostics: null,
    lastSkippedReason: null,
    lastError: null,
  });
  const [privateInviteLinksByHash, setPrivateInviteLinksByHash] = useState<Record<string, string>>({});
  const [privateInviteDraftBallotGroup, setPrivateInviteDraftBallotGroup] = useState("");
  const [privateInviteDraftCapacity, setPrivateInviteDraftCapacity] = useState("1");
  const [privateInviteCreateCopied, setPrivateInviteCreateCopied] = useState(false);
  const [privateInviteCreateInFlight, setPrivateInviteCreateInFlight] = useState(false);
  const [expandedInviteQr, setExpandedInviteQr] = useState<InviteQrPreview | null>(null);
  const closeExpandedInviteQr = useCallback(() => setExpandedInviteQr(null), []);
  const privateInviteCreateCopiedTimerRef = useRef<number | null>(null);
  const privateInviteCreateInFlightRef = useRef(false);
  const [optimisticKnownVoterNpubs, setOptimisticKnownVoterNpubs] = useState<string[]>([]);
  const [knownVoterContactsLoading, setKnownVoterContactsLoading] = useState(false);
  const [importedKnownVoterContacts, setImportedKnownVoterContacts] = useState<ImportedKnownVoterContact[]>([]);
  const [knownVoterContactSearch, setKnownVoterContactSearch] = useState("");
  const [participantSearchQuery, setParticipantSearchQuery] = useState("");
  const [coordinatorParticipantResponseDetails, setCoordinatorParticipantResponseDetails] = useState<QuestionnaireResultsDashboardResponseDetail[]>([]);
  const participantNoteDraftsRef = useRef<Record<string, string>>({});
  const participantNoteFocusRef = useRef<{ id: string; selectionStart: number | null; selectionEnd: number | null } | null>(null);
  const [participantBallotGroupFocusId, setParticipantBallotGroupFocusId] = useState<string | null>(null);
  const { isCopied: isCopyLabelActive, showCopied: showCopyLabel } = useTransientCopiedLabel();
  const [selectedImportedKnownVoterNpubs, setSelectedImportedKnownVoterNpubs] = useState<string[]>([]);
  const [shareAssignmentsInFlight, setShareAssignmentsInFlight] =
    useState(false);
  const [
    lastSuccessfulShareAssignmentSignature,
    setLastSuccessfulShareAssignmentSignature,
  ] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const activeCoordinatorNpub = signerNpub.trim() || keypair?.npub?.trim() || "";
  const previousCoordinatorNpubRef = useRef(activeCoordinatorNpub);
  const hasUnreadMessages = useHelplineUnreadIndicator({
    actorNsec: signerNpub ? "" : (keypair?.nsec ?? ""),
    suppressUnread: activeTab === "messages",
  });
  const deploymentMode = useMemo(() => readDeploymentModeFromUrl(), []);
  const isCourseFeedbackMode = deploymentMode === "course_feedback";
  const optionASigner = useMemo(() => {
    if (!signerNpub.trim() && keypair?.nsec?.trim()) {
      return createLocalNsecSignerService(keypair.nsec);
    }
    return createSignerService();
  }, [signerNpub, keypair?.nsec]);
  const handleCoordinatorResponseDetailsChange = useCallback((responseDetails: QuestionnaireResultsDashboardResponseDetail[]) => {
    setCoordinatorParticipantResponseDetails(responseDetails);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    if (typeof window.matchMedia !== "function") {
      return;
    }
    const mobileQuery = window.matchMedia("(max-width: 900px)");
    const collapseOnMobile = () => {
      if (mobileQuery.matches) {
        setSidebarCollapsed(true);
      }
    };
    collapseOnMobile();
    mobileQuery.addEventListener("change", collapseOnMobile);
    return () => mobileQuery.removeEventListener("change", collapseOnMobile);
  }, []);

  useEffect(() => () => {
    if (privateInviteCreateCopiedTimerRef.current !== null) {
      window.clearTimeout(privateInviteCreateCopiedTimerRef.current);
    }
  }, []);

  function showPrivateInviteCreateCopied() {
    if (privateInviteCreateCopiedTimerRef.current !== null) {
      window.clearTimeout(privateInviteCreateCopiedTimerRef.current);
    }
    setPrivateInviteCreateCopied(true);
    privateInviteCreateCopiedTimerRef.current = window.setTimeout(() => {
      setPrivateInviteCreateCopied(false);
      privateInviteCreateCopiedTimerRef.current = null;
    }, PRIVATE_INVITE_CREATE_COPIED_MS);
  }

  const optionAElectionId = useMemo(() => {
    const announced = questionnaireRosterAnnouncement.questionnaireId.trim();
    if (announced) {
      return announced;
    }
    if (typeof window === "undefined") {
      return "";
    }
    const params = new URLSearchParams(window.location.search);
    return (params.get("q") ?? params.get("election_id") ?? params.get("questionnaire") ?? "").trim();
  }, [questionnaireRosterAnnouncement.questionnaireId]);
  const [selectedActiveWorkerDelegation, setSelectedActiveWorkerDelegation] = useState<WorkerDelegationCertificate | null>(null);
  const [issuerStatus, setIssuerStatus] = useState<IssuerStatus | null>(null);
  const [issuerResetNonce, setIssuerResetNonce] = useState(0);
  const handleWorkerDelegationChange = useCallback((delegation: WorkerDelegationCertificate | null) => {
    setSelectedActiveWorkerDelegation(delegation);
  }, []);
  const handlePublishedDefinitionChange = useCallback((published: boolean) => {
    setEditPublished(published);
  }, []);
  const [guardianRelays, setGuardianRelays] = useState("");
  const guardianInbox = useGuardianInbox(activeCoordinatorNpub, signerNpub ? "" : keypair?.nsec ?? "",
    activeTab === "proxy" || !!selectedActiveWorkerDelegation, guardianRelays);
  const activeGuardian = selectedActiveWorkerDelegation?.electionId === optionAElectionId ? selectedActiveWorkerDelegation : null;
  const sidebarSignal = activeTab === "proxy" && setupSignal ? setupSignal : guardianSignal({
    coordinatorNpub: activeCoordinatorNpub, questionnaireId: optionAElectionId,
    delegatedWorkerNpub: activeGuardian?.workerNpub ?? "", activeWorkerDelegation: activeGuardian,
    workerStatusNow: nowMs, selectedWorkerStatus: guardianInbox.availableWorkerStatuses.find((s) => s.workerNpub === activeGuardian?.workerNpub),
  });
  const delegationId = activeGuardian?.delegationId;
  const [seenActiveDelegation, setSeenActiveDelegation] = useState<string>();
  useEffect(() => {
    if (!delegationId || sidebarSignal.connectionTone === "active") {
      setSeenActiveDelegation(delegationId);
    }
  }, [delegationId, sidebarSignal.connectionTone]);
  const guardianLost = delegationId && seenActiveDelegation === delegationId && sidebarSignal.connectionTone !== "active";
  const handleSwitchToBrowserOnly = useCallback(async () => {
    const electionId = optionAElectionId.trim();
    if (!electionId) {
      return;
    }
    const active = loadStoredWorkerDelegation(electionId)?.activeDelegation ?? null;
    let revocation: WorkerDelegationRevocation | null = null;
    if (active) {
      revocation = createWorkerDelegationRevocation({
        delegationId: active.delegationId,
        electionId,
        coordinatorNpub: active.coordinatorNpub,
        workerNpub: active.workerNpub,
        reason: "revoked_by_coordinator",
      });
    }
    // Clear local routing first so the page unblocks even if the signer or a
    // relay is unavailable.
    storeBrowserOnlyIssuer({ electionId, revocation });
    setIssuerStatus({ mode: "browser_only" });
    // Remount the participants panel so its issuer banner re-reads the store.
    // Do not reload the page: generated plaintext admission codes are not
    // retained across reloads.
    setIssuerResetNonce((value) => value + 1);
    if (active && revocation) {
      try {
        const signer = optionASigner ?? createSignerService();
        const relays = active.controlRelays.length > 0 ? active.controlRelays : undefined;
        await publishWorkerDelegationRevocation({ signer, revocation, relays });
        await publishOptionAWorkerDelegationRevocationDm({
          signer,
          recipientNpub: active.workerNpub,
          revocation,
          relays,
        });
      } catch {
        // The local reset already unblocks this browser. The public revocation
        // can be retried from Guardian → Connection details.
      }
    }
  }, [optionAElectionId, optionASigner]);
  useEffect(() => {
    const electionId = optionAElectionId.trim();
    if (!electionId) {
      setSelectedActiveWorkerDelegation(null);
      return;
    }
    const stored = loadStoredWorkerDelegation(electionId);
    const delegation = stored?.mode === "delegated_worker" ? stored.activeDelegation : null;
    const expiresAtMs = Date.parse(delegation?.expiresAt ?? "");
    setSelectedActiveWorkerDelegation(
      delegation
      && stored?.lastRevocation?.delegationId !== delegation.delegationId
      && (!Number.isFinite(expiresAtMs) || expiresAtMs > Date.now())
        ? delegation
        : null,
    );
  }, [optionAElectionId]);
  useEffect(() => {
    setEditPublished(false);
    setSetupSignal(null);
    setIssuerStatus(null);
  }, [optionAElectionId]);
  useEffect(() => {
    participantNoteDraftsRef.current = {};
    participantNoteFocusRef.current = null;
    setParticipantBallotGroupFocusId(null);
    setPendingParticipantSettingsByNpub({});
  }, [activeCoordinatorNpub, optionAElectionId]);
  useEffect(() => {
    if (previousCoordinatorNpubRef.current && previousCoordinatorNpubRef.current !== activeCoordinatorNpub) {
      setQuestionnaireRosterAnnouncement({ questionnaireId: "", state: null });
      setDraftQuestionnaireId("");
      setSelectedVotingId("");
      setNewRoundMode(false);
      setQuestionnaireReadinessItems(DEFAULT_QUESTIONNAIRE_READINESS_ITEMS);
      setQuestionnairePrimaryPublishAction(null);
      setActiveReadinessItemId("basics");
      setSelectedActiveWorkerDelegation(null);
    }
    previousCoordinatorNpubRef.current = activeCoordinatorNpub;
  }, [activeCoordinatorNpub]);
  const questionnaireFlowActive = isCourseFeedbackMode || optionAElectionId.length > 0;
  const optionACoordinatorRuntime = useMemo(() => (
    optionAElectionId
      ? new QuestionnaireOptionACoordinatorRuntime(
        optionASigner,
        optionAElectionId,
        signerNpub.trim() ? undefined : keypair?.nsec,
      )
      : null
  ), [keypair?.nsec, optionAElectionId, optionASigner, signerNpub]);
  useEffect(() => {
    return () => {
      optionACoordinatorRuntime?.dispose();
    };
  }, [optionACoordinatorRuntime]);
  useEffect(() => {
    if (!activeCoordinatorNpub.trim()) {
      setAdmittedVoters({});
      return;
    }
    setAdmittedVoters(loadAdmittedVoters({ coordinatorNpub: activeCoordinatorNpub }));
  }, [activeCoordinatorNpub]);
  const admittedVoterEntries = useMemo(
    () => Object.values(admittedVoters)
      .filter((entry) => entry.npub.trim().length > 0)
      .sort((left, right) => left.admittedAt.localeCompare(right.admittedAt)),
    [admittedVoters],
  );
  const admittedVoterNpubs = useMemo(
    () => admittedVoterEntries.map((entry) => entry.npub.trim()).filter((entry) => entry.length > 0),
    [admittedVoterEntries],
  );
  const canApplyAdmissionsOnPublish = admittedVoterNpubs.length > 0;
  const canStartNewRound = useMemo(() => {
    const questionnaireId = questionnaireRosterAnnouncement.questionnaireId.trim();
    const summaryState = questionnaireId
      ? loadElectionSummary(questionnaireId)?.state ?? null
      : null;
    return canStartQuestionnaireRound({
      questionnaireId,
      state: questionnaireRosterAnnouncement.state,
      summaryState,
    });
  }, [questionnaireRosterAnnouncement.questionnaireId, questionnaireRosterAnnouncement.state]);
  const admittedVoterNpubKey = useMemo(
    () => admittedVoterNpubs.join("|"),
    [admittedVoterNpubs],
  );
  const admittedVoterWorkerConfigKey = useMemo(
    () => admittedVoterEntries
      .map((entry) => `${entry.npub.trim()}:${entry.proxyVoter === true ? "proxy" : "single"}:${entry.ballotGroup ?? ""}`)
      .filter((entry) => entry.length > 0)
      .sort()
      .join("|"),
    [admittedVoterEntries],
  );
  const optionAKnownVoters = useMemo(() => {
    const runtimeWhitelist = Object.values(optionACoordinatorRuntime?.getSnapshot()?.whitelist ?? {});
    if (!activeCoordinatorNpub.trim() || !optionAElectionId.trim()) {
      return runtimeWhitelist;
    }
    const persisted = loadCoordinatorState({
      coordinatorNpub: activeCoordinatorNpub,
      electionId: optionAElectionId,
    });
    const persistedWhitelist = Object.values(persisted?.whitelist ?? {});
    const mergedByNpub = new Map<string, (typeof runtimeWhitelist)[number]>();
    for (const entry of persistedWhitelist) {
      const npub = entry.invitedNpub.trim();
      if (!npub) {
        continue;
      }
      mergedByNpub.set(npub, entry);
    }
    for (const entry of runtimeWhitelist) {
      const npub = entry.invitedNpub.trim();
      if (!npub) {
        continue;
      }
      mergedByNpub.set(npub, entry);
    }
    return [...mergedByNpub.values()];
  }, [activeCoordinatorNpub, optionACoordinatorRuntime, optionAElectionId, knownVoterInviteRefreshNonce]);
  const visibleOptionAKnownVoters = useMemo(() => {
    const byNpub = new Map<string, (typeof optionAKnownVoters)[number]>();
    for (const entry of optionAKnownVoters) {
      const npub = entry.invitedNpub.trim();
      if (!npub) {
        continue;
      }
      byNpub.set(npub, entry);
    }
    for (const npub of optimisticKnownVoterNpubs) {
      const normalized = npub.trim();
      if (!normalized || byNpub.has(normalized)) {
        continue;
      }
      byNpub.set(normalized, {
        electionId: optionAElectionId || "",
        invitedNpub: normalized,
        addedAt: new Date().toISOString(),
        claimState: "invited",
      });
    }
    return [...byNpub.values()];
  }, [optimisticKnownVoterNpubs, optionAElectionId, optionAKnownVoters]);
  const optionAPendingAuthorizations = useMemo(
    () => optionACoordinatorRuntime?.getPendingAuthorizations() ?? [],
    [optionACoordinatorRuntime, knownVoterInviteRefreshNonce],
  );
  const privateInviteStatusPublishedRef = useRef<Record<string, string>>({});
  const privateInviteCodeEntries = useMemo(() => {
    const entries = Object.values(optionACoordinatorRuntime?.getSnapshot()?.bearerInviteCodes ?? {});
    return entries.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }, [optionACoordinatorRuntime, knownVoterInviteRefreshNonce]);
  const privateInviteStatusPublishKey = useMemo(() => (
    privateInviteCodeEntries
      .map((entry) => `${entry.electionId}:${entry.codeHash}:${entry.state}:${(entry.redeemedNpubs ?? []).join(",")}:${entry.maxRedemptions ?? 1}:${entry.redeemedAt ?? ""}:${entry.revokedAt ?? ""}`)
      .sort()
      .join("|")
  ), [privateInviteCodeEntries]);
  const paperBallotAdmissionsKey = useMemo(() => paperBallotAdmissionsWorkerConfigKey(
    Object.values(optionACoordinatorRuntime?.getSnapshot()?.paperBallotAdmissions ?? {}),
  ), [knownVoterInviteRefreshNonce, optionACoordinatorRuntime]);
  const activeQuestionnaireWorkerConfigKey = useMemo(() => {
    const electionId = optionAElectionId.trim();
    if (!electionId) {
      return "";
    }
    const delegation = selectWorkerDelegationForConfig({
      electionId,
      selectedDelegation: selectedActiveWorkerDelegation,
      storedDelegation: loadStoredWorkerDelegation(electionId),
    });
    if (!delegation) {
      return "";
    }
    const whitelistKey = Object.values(optionACoordinatorRuntime?.getSnapshot()?.whitelist ?? {})
      .map((entry) => `${entry.invitedNpub.trim()}:${entry.credentialsPerVoter === 2 ? "proxy" : "single"}:${entry.ballotGroup ?? ""}`)
      .filter((entry) => entry.length > 1)
      .sort()
      .join("|");
    const privateInviteKey = privateInviteCodeEntries
        .map((entry) => `${entry.codeHash}:${entry.state}:${(entry.redeemedNpubs ?? []).join(",")}:${entry.maxRedemptions ?? 1}:${entry.ballotGroup ?? ""}:${entry.credentialsPerVoter === 2 ? "proxy" : "single"}`)
      .sort()
      .join("|");
    return `${electionId}:${delegation.delegationId}:${whitelistKey}:${privateInviteKey}:${paperBallotAdmissionsKey}:${admittedVoterWorkerConfigKey}`;
  }, [admittedVoterWorkerConfigKey, knownVoterInviteRefreshNonce, optionACoordinatorRuntime, optionAElectionId, paperBallotAdmissionsKey, privateInviteCodeEntries, selectedActiveWorkerDelegation]);
  useEffect(() => {
    const coordinatorNsec = keypair?.nsec?.trim() ?? "";
    const coordinatorNpub = activeCoordinatorNpub.trim();
    if (!coordinatorNsec || !coordinatorNpub || privateInviteCodeEntries.length === 0) {
      return;
    }
    let cancelled = false;
    for (const entry of privateInviteCodeEntries) {
      const codeHash = entry.codeHash.trim().toLowerCase();
      const questionnaireId = entry.electionId.trim();
      if (!codeHash || !questionnaireId) {
        continue;
      }
      const publishKey = `${questionnaireId}:${codeHash}`;
      const publishSignature = [
        entry.state,
        (entry.redeemedNpubs ?? []).join(","),
        String(entry.maxRedemptions ?? 1),
        entry.redeemedAt ?? "",
        entry.revokedAt ?? "",
      ].join(":");
      if (privateInviteStatusPublishedRef.current[publishKey] === publishSignature) {
        continue;
      }
      privateInviteStatusPublishedRef.current[publishKey] = publishSignature;
      void (async () => {
        const redeemedNpub = entry.redeemedNpub?.trim() ?? "";
        const redeemedNpubHash = entry.state === "redeemed" && redeemedNpub
          ? await hashQuestionnairePrivateInviteClaim({ codeHash, npub: redeemedNpub })
          : null;
        if (cancelled) {
          return;
        }
        const definition = readCachedQuestionnaireDefinition(questionnaireId);
        const summary = loadElectionSummary(questionnaireId);
        await publishQuestionnairePrivateInviteStatus({
          coordinatorNsec,
          relays: definition?.questionnaireRelays ?? summary?.questionnaireRelays,
          statusEvent: {
            schemaVersion: 1,
            eventType: "questionnaire_private_invite_status",
            questionnaireId,
            codeHash,
            state: entry.state,
            coordinatorPubkey: coordinatorNpub,
            createdAt: Math.floor(Date.now() / 1000),
            redeemedNpubHash,
            redemptionCount: (entry.redeemedNpubs ?? (entry.redeemedNpub ? [entry.redeemedNpub] : [])).length,
            maxRedemptions: entry.maxRedemptions ?? 1,
            redeemedAt: entry.redeemedAt ?? null,
            revokedAt: entry.revokedAt ?? null,
          },
        });
      })().catch(() => {
        if (privateInviteStatusPublishedRef.current[publishKey] === publishSignature) {
          delete privateInviteStatusPublishedRef.current[publishKey];
        }
      });
    }
    return () => {
      cancelled = true;
    };
  }, [activeCoordinatorNpub, keypair?.nsec, privateInviteCodeEntries, privateInviteStatusPublishKey]);
  const currentQuestionnaireBlindRequestKey = useMemo(() => (
    visibleOptionAKnownVoters
      .filter((entry) => entry.claimState === "blind_request_received")
      .map((entry) => entry.invitedNpub.trim())
      .filter((entry) => entry.length > 0)
      .sort()
      .join("|")
  ), [visibleOptionAKnownVoters]);
  const optionAParticipantSubmissionEntries = useMemo(() => {
    const snapshot = optionACoordinatorRuntime?.getSnapshot();
    if (!snapshot) {
      return [];
    }
    const responseDetailBySubmissionId = new Map(
      coordinatorParticipantResponseDetails.map((entry) => [entry.response.responseId, entry]),
    );
    return Object.values(snapshot.receivedSubmissions)
      .filter((submission) => submission.electionId === snapshot.election.electionId)
      .map((submission) => {
        const invitedNpub =
          submission.responseNpub?.trim()
          || submission.invitedNpub?.trim()
          || submission.submissionId;
        return {
          submission,
          acceptance: snapshot.acceptanceResults[submission.submissionId] ?? null,
          responseDetail: responseDetailBySubmissionId.get(submission.submissionId) ?? null,
          invitedNpub,
        };
      })
      .sort((left, right) => {
        const leftSubmittedAt = Date.parse(left.submission.submittedAt);
        const rightSubmittedAt = Date.parse(right.submission.submittedAt);
        return (Number.isFinite(rightSubmittedAt) ? rightSubmittedAt : 0) - (Number.isFinite(leftSubmittedAt) ? leftSubmittedAt : 0);
      });
  }, [coordinatorParticipantResponseDetails, knownVoterInviteRefreshNonce, optionACoordinatorRuntime]);
  const admittedVoterDisplayRows = useMemo(() => {
    const admittedEntryByNpub = new Map(
      admittedVoterEntries
        .map((entry) => [entry.npub.trim(), entry] as const)
        .filter(([npub]) => npub.length > 0),
    );
    const byNpub = new Map<string, {
      npub: string;
      admittedEntry: (typeof admittedVoterEntries)[number] | null;
      currentQuestionnaireEntry: (typeof visibleOptionAKnownVoters)[number] | null;
      pendingAuthorization: (typeof optionAPendingAuthorizations)[number] | null;
      privateInviteEntry: BearerInviteCodeEntry | null;
      submissionEntry: (typeof optionAParticipantSubmissionEntries)[number] | null;
      responseDetail: QuestionnaireResultsDashboardResponseDetail | null;
      order: number;
    }>();
    let nextOrder = 0;
    const chooseSubmissionEntry = (
      current: (typeof optionAParticipantSubmissionEntries)[number] | null,
      next: (typeof optionAParticipantSubmissionEntries)[number],
    ) => {
      if (!current) {
        return next;
      }
      if (next.acceptance?.accepted && current.acceptance?.accepted !== true) {
        return next;
      }
      if (current.acceptance?.accepted && next.acceptance?.accepted !== true) {
        return current;
      }
      const currentSubmittedAt = Date.parse(current.submission.submittedAt);
      const nextSubmittedAt = Date.parse(next.submission.submittedAt);
      return (Number.isFinite(nextSubmittedAt) ? nextSubmittedAt : 0) > (Number.isFinite(currentSubmittedAt) ? currentSubmittedAt : 0)
        ? next
        : current;
    };
    const ensureRow = (npubValue: string) => {
      const npub = npubValue.trim();
      if (!npub) {
        return null;
      }
      const existing = byNpub.get(npub);
      if (existing) {
        return existing;
      }
      const row = {
        npub,
        admittedEntry: null,
        currentQuestionnaireEntry: null,
        pendingAuthorization: null,
        privateInviteEntry: null,
        submissionEntry: null,
        responseDetail: null,
        order: nextOrder,
      };
      nextOrder += 1;
      byNpub.set(npub, row);
      return row;
    };
    const attachAdmittedEntry = (row: ReturnType<typeof ensureRow>) => {
      if (!row) {
        return;
      }
      row.admittedEntry = admittedEntryByNpub.get(row.npub) ?? null;
    };
    for (const entry of visibleOptionAKnownVoters) {
      const row = ensureRow(entry.invitedNpub);
      if (row) {
        attachAdmittedEntry(row);
        row.currentQuestionnaireEntry = entry;
      }
    }
    for (const entry of optionAPendingAuthorizations) {
      const row = ensureRow(entry.invitedNpub);
      if (row) {
        attachAdmittedEntry(row);
        row.pendingAuthorization = entry;
      }
    }
    const claimantNpubByInviteHash = new Map(
      visibleOptionAKnownVoters.flatMap((entry) => {
        const inviteCodeHash = entry.inviteCodeHash?.trim().toLowerCase();
        return inviteCodeHash ? [[inviteCodeHash, entry.invitedNpub] as const] : [];
      }),
    );
    const privateInviteRowKey = (entry: BearerInviteCodeEntry) => {
      const redeemedNpub = entry.redeemedNpub?.trim() ?? "";
      return redeemedNpub || claimantNpubByInviteHash.get(entry.codeHash.trim().toLowerCase()) || `private-invite:${entry.codeHash}`;
    };
    for (const entry of privateInviteCodeEntries) {
      const row = ensureRow(privateInviteRowKey(entry));
      if (row && !row.privateInviteEntry) {
        attachAdmittedEntry(row);
        row.privateInviteEntry = entry;
      }
    }
    for (const entry of optionAParticipantSubmissionEntries) {
      const row = ensureRow(entry.invitedNpub);
      if (row) {
        attachAdmittedEntry(row);
        row.submissionEntry = chooseSubmissionEntry(row.submissionEntry, entry);
      }
    }
    const knownSubmissionIds = new Set(optionAParticipantSubmissionEntries.map((entry) => entry.submission.submissionId));
    for (const detail of coordinatorParticipantResponseDetails) {
      if (knownSubmissionIds.has(detail.response.responseId)) {
        continue;
      }
      const row = ensureRow(detail.response.authorPubkey || detail.response.responseId);
      if (row) {
        attachAdmittedEntry(row);
        row.responseDetail = detail;
      }
    }

    return [...byNpub.values()].filter((row) => (
      row.admittedEntry
      || row.currentQuestionnaireEntry
      || row.pendingAuthorization
      || row.privateInviteEntry
    )).sort((left, right) => {
      const priority = (row: typeof left) => {
        if (row.pendingAuthorization) {
          return 0;
        }
        if (row.currentQuestionnaireEntry || row.privateInviteEntry) {
          return 1;
        }
        if (row.submissionEntry || row.responseDetail) {
          return 2;
        }
        return 3;
      };
      const priorityDelta = priority(left) - priority(right);
      return priorityDelta || left.order - right.order;
    });
  }, [admittedVoterEntries, coordinatorParticipantResponseDetails, optionACoordinatorRuntime, optionAParticipantSubmissionEntries, optionAPendingAuthorizations, privateInviteCodeEntries, visibleOptionAKnownVoters]);
  const participantReceivedVoteCount = useMemo(() => {
    const responseIds = new Set(optionAParticipantSubmissionEntries.map((entry) => entry.submission.submissionId));
    for (const detail of coordinatorParticipantResponseDetails) {
      responseIds.add(detail.response.responseId);
    }
    return responseIds.size;
  }, [coordinatorParticipantResponseDetails, optionAParticipantSubmissionEntries]);
  const admittedVoterSummaryLabel = useMemo(() => {
    const currentOnlyCount = admittedVoterDisplayRows
      .filter((row) => !row.admittedEntry && !row.pendingAuthorization && row.currentQuestionnaireEntry)
      .length;
    const parts = [`${admittedVoterEntries.length} ${t("invited")}`];
    if (optionAPendingAuthorizations.length > 0) {
      parts.push(`${optionAPendingAuthorizations.length} ${t("pending")}`);
    }
    if (currentOnlyCount > 0) {
      parts.push(`${currentOnlyCount} ${t("activeCount")}`);
    }
    if (participantReceivedVoteCount > 0) {
      parts.push(`${participantReceivedVoteCount} ${t(participantReceivedVoteCount === 1 ? "vote" : "votes")}`);
    }
    return parts.join(" · ");
  }, [admittedVoterDisplayRows, admittedVoterEntries.length, optionAPendingAuthorizations.length, participantReceivedVoteCount, t]);
  const optionAHasInviteQueue = optionAPendingAuthorizations.length > 0;
  const optionABlindSigningPublicKey = optionACoordinatorRuntime?.getSnapshot()?.election.blindSigningPublicKey ?? null;
  const optionAAcceptedResponses = useMemo(() => {
    const snapshot = optionACoordinatorRuntime?.getSnapshot();
    if (!snapshot) {
      return [];
    }
    return Object.values(snapshot.acceptanceResults)
      .filter((result) => result.accepted)
      .map((result) => snapshot.receivedSubmissions[result.submissionId])
      .filter((submission): submission is BallotSubmission => Boolean(submission))
      .map((submission) => optionASubmissionToAcceptedResponse(submission, {
        coordinatorNsec: keypair?.nsec ?? null,
      }))
      .sort((left, right) => left.payload.submittedAt - right.payload.submittedAt);
  }, [optionACoordinatorRuntime, keypair?.nsec, knownVoterInviteRefreshNonce]);

  useEffect(() => {
    setKnownVoterInviteStatus(null);
    setOptimisticKnownVoterNpubs([]);
    setPrivateInviteLinksByHash({});
    setPrivateInviteDraftBallotGroup("");
  }, [optionAElectionId]);
  const optionAAcceptedCount = Math.max(optionACoordinatorRuntime?.getAcceptedUniqueCount() ?? 0, optionAAcceptedResponses.length);
  const optionAKnownVoterCount = Math.max(followers.length, visibleOptionAKnownVoters.length, admittedVoterNpubs.length);
  const publicQuestionnaireInviteUrl = useMemo(() => {
    const electionId = optionAElectionId.trim();
    if (!electionId) {
      return "";
    }
    const cachedDefinition = readCachedQuestionnaireDefinition(electionId);
    const summary = loadElectionSummary(electionId);
    return buildQuestionnaireInviteUrl({
      electionId,
      coordinatorNpub: activeCoordinatorNpub.trim() || summary?.coordinatorNpub || cachedDefinition?.coordinatorPubkey || undefined,
      relays: cachedDefinition?.questionnaireRelays ?? summary?.questionnaireRelays ?? null,
      login: false,
      autoRequestBallot: true,
    });
  }, [activeCoordinatorNpub, optionAElectionId, knownVoterInviteRefreshNonce]);
  const publicQuestionnaireInviteCopy = useMemo(() => {
    const electionId = optionAElectionId.trim();
    const cachedDefinition = electionId ? readCachedQuestionnaireDefinition(electionId) : null;
    const electionSummary = electionId ? loadElectionSummary(electionId) : null;
    const title =
      resolveLocalised(cachedDefinition?.title ?? "", "en").trim()
      || electionSummary?.title?.trim()
      || questionPrompt.trim()
      || "Vote";
    const description =
      resolveLocalised(cachedDefinition?.description ?? "", "en").trim()
      || electionSummary?.description?.trim()
      || "";
    return { title, description };
  }, [knownVoterInviteRefreshNonce, optionAElectionId, questionPrompt]);
  const publicQuestionnaireInviteShareSubject = useMemo(() => (
    buildQuestionnaireInviteShareSubject({ title: publicQuestionnaireInviteCopy.title })
  ), [publicQuestionnaireInviteCopy.title]);
  const publicQuestionnaireInviteShareText = useMemo(() => (
    publicQuestionnaireInviteUrl
      ? buildQuestionnaireInviteShareText({
        title: publicQuestionnaireInviteCopy.title,
        description: publicQuestionnaireInviteCopy.description,
        inviteUrl: publicQuestionnaireInviteUrl,
      })
      : ""
  ), [publicQuestionnaireInviteCopy.description, publicQuestionnaireInviteCopy.title, publicQuestionnaireInviteUrl]);
  const activeVoterGroupOptions = useMemo(() => {
    const electionId = optionAElectionId.trim();
    const definition = electionId ? readCachedQuestionnaireDefinition(electionId) : null;
    const usedGroupIds = new Set(
      definition?.questions.map((question) => questionRequiredScope(question)).filter((group): group is string => Boolean(group)) ?? [],
    );
    const labelsById = new Map((definition?.voterGroups ?? []).map((group) => [group.id, group.label]));
    return [
      { value: "", label: "Main" },
      ...[...usedGroupIds].map((value) => ({ value, label: labelsById.get(value) ?? `Legacy group ${value}` })),
    ];
  }, [knownVoterInviteRefreshNonce, optionAElectionId]);
  const hasActiveVoterGroups = activeVoterGroupOptions.length > 1;
  const filteredAdmittedVoterDisplayRows = useMemo(() => {
    const query = participantSearchQuery.trim().toLowerCase();
    if (!query) {
      return admittedVoterDisplayRows;
    }
    return admittedVoterDisplayRows.filter((row) => {
      const submissionEntry = row.submissionEntry;
      const submission = submissionEntry?.submission ?? null;
      const responseDetail = submissionEntry?.responseDetail ?? row.responseDetail;
      const assignedGroup = normaliseQuestionnaireBallotGroup(
        row.admittedEntry?.ballotGroup ?? row.privateInviteEntry?.ballotGroup ?? row.currentQuestionnaireEntry?.ballotGroup,
      ) ?? "";
      const assignedGroupLabel = activeVoterGroupOptions.find((option) => option.value === assignedGroup)?.label ?? "";
      const searchableValues = [
        row.npub,
        deriveActorDisplayId(row.npub),
        row.admittedEntry?.note ?? "",
        row.currentQuestionnaireEntry?.claimState ?? "",
        row.pendingAuthorization ? `wants access ${row.pendingAuthorization.requestCount}` : "",
        row.privateInviteEntry?.codeHash ?? "",
        row.privateInviteEntry?.note ?? "",
        row.privateInviteEntry?.state ?? "",
        assignedGroup,
        assignedGroupLabel,
        submission?.submissionId ?? "",
        submission?.invitedNpub ?? "",
        submission?.responseNpub ?? "",
        submission?.responseNpub ? deriveIdentityWords(submission.responseNpub) : "",
        responseDetail?.response.authorPubkey ? deriveIdentityWords(responseDetail.response.authorPubkey) : "",
        submission?.tokenCommitment ?? "",
        submission?.nullifier ?? "",
        submissionEntry?.acceptance?.reason ?? "",
        submissionEntry?.acceptance?.accepted === true ? "accepted vote accepted" : "",
        submissionEntry?.acceptance?.accepted === false ? "rejected invalid vote rejected" : "",
      ];
      return (
        searchableValues.some((value) => value.toLowerCase().includes(query))
        || (responseDetail ? questionnaireResponseDetailMatchesSearch(responseDetail, query) : false)
      );
    });
  }, [activeVoterGroupOptions, admittedVoterDisplayRows, participantSearchQuery]);
  const participantRosterTotalCount = admittedVoterDisplayRows.length;
  const participantRosterVisibleCount = filteredAdmittedVoterDisplayRows.length;
  type ParticipantDisplayRow = (typeof filteredAdmittedVoterDisplayRows)[number];
  const participantTableColumnsRef = useRef<ColumnDef<ParticipantDisplayRow>[] | null>(null);
  const participantTableColumns = useMemo<ColumnDef<ParticipantDisplayRow>[]>(() => {
    const rowState = (participant: ParticipantDisplayRow) => {
      const currentQuestionnaireEntry = participant.currentQuestionnaireEntry;
      const pendingAuthorization = participant.pendingAuthorization;
      const privateInviteEntry = participant.privateInviteEntry;
      const pendingSettings = pendingAuthorization ? pendingParticipantSettingsByNpub[participant.npub] : undefined;
      const submissionEntry = participant.submissionEntry;
      const responseDetail = submissionEntry?.responseDetail ?? participant.responseDetail;
      const responseIdentityNpub = submissionEntry?.submission.responseNpub?.trim()
        || responseDetail?.response.authorPubkey?.trim()
        || "";
      const privateInviteRedeemedNpub = privateInviteEntry?.redeemedNpub?.trim()
        || (privateInviteEntry
          && currentQuestionnaireEntry?.inviteCodeHash?.trim().toLowerCase() === privateInviteEntry.codeHash.trim().toLowerCase()
          ? currentQuestionnaireEntry.invitedNpub
          : "");
      const isUnclaimedPrivateInvite = Boolean(privateInviteEntry && !privateInviteRedeemedNpub);
      const privateInviteUrl = privateInviteEntry ? getPrivateInviteCodeLink(privateInviteEntry.codeHash) : "";
      const privateInviteActive = privateInviteEntry?.state === "available";
      const canSharePrivateInvite = privateInviteActive && privateInviteUrl.length > 0;
      const ballotReceivedAck = Boolean(currentQuestionnaireEntry?.ballotReceivedAt)
        || (currentQuestionnaireEntry?.claimState === "blind_signature_issued"
        && hasAcknowledgedBlindIssuanceForNpub(
          optionACoordinatorRuntime?.getSnapshot()?.issuedBlindResponses,
          optionACoordinatorRuntime?.getSnapshot()?.pendingBlindRequests,
          participant.npub,
          optionAElectionId,
        ));
      const privateInviteStatusIndicator = privateInviteEntry
        ? privateInviteVoterStatusIndicator({
          state: privateInviteEntry.state,
          redeemedNpub: privateInviteRedeemedNpub,
          claimState: currentQuestionnaireEntry?.claimState ?? null,
          markedUsedAt: privateInviteEntry.markedUsedAt ?? null,
          redemptionCount: (privateInviteEntry.redeemedNpubs ?? (privateInviteEntry.redeemedNpub ? [privateInviteEntry.redeemedNpub] : [])).length,
          maxRedemptions: privateInviteEntry.maxRedemptions ?? 1,
        })
        : null;
      const statusIndicator = pendingAuthorization
        ? pendingAuthorisationStatusIndicator()
        : currentQuestionnaireEntry
          ? ballotReceivedAck
            ? ballotReceivedStatusIndicator()
            : whitelistStatusIndicator(currentQuestionnaireEntry.claimState)
          : privateInviteStatusIndicator
            ? privateInviteStatusIndicator
            : null;
      const statusLabel = pendingAuthorization
        ? `Requested (${pendingAuthorization.requestCount})`
        : statusIndicator?.label ?? null;
      const isPrivateInviteClaimant = Boolean(currentQuestionnaireEntry?.inviteCodeHash?.trim() || privateInviteEntry);
      const isResultOnlyParticipant = Boolean(
        (submissionEntry || participant.responseDetail)
        && !participant.admittedEntry
        && !currentQuestionnaireEntry
        && !pendingAuthorization
        && !privateInviteEntry,
      );
      const canUseCurrentInviteActions = Boolean(
        optionAElectionId.trim()
        && activeCoordinatorNpub.trim()
        && !isPrivateInviteClaimant
        && !isResultOnlyParticipant,
      );
      const canToggleProxyVoter = Boolean(
        !isPrivateInviteClaimant
        && !isResultOnlyParticipant
        && (participant.admittedEntry || currentQuestionnaireEntry || pendingAuthorization),
      );
      const isProxyPrivateInvite = Boolean(
        privateInviteEntry?.credentialsPerVoter === 2
        || (isPrivateInviteClaimant && currentQuestionnaireEntry?.credentialsPerVoter === 2),
      );
      return {
        currentQuestionnaireEntry,
        pendingAuthorization,
        privateInviteEntry,
        responseIdentityWords: responseIdentityNpub ? deriveIdentityWords(responseIdentityNpub) : "",
        isUnclaimedPrivateInvite,
        isPrivateInviteClaimant,
        isProxyPrivateInvite,
        privateInviteUrl,
        privateInviteActive,
        canSharePrivateInvite,
        statusIndicator,
        statusLabel,
        isResultOnlyParticipant,
        canUseCurrentInviteActions,
        canToggleProxyVoter,
        canSetBallotGroup: Boolean(participant.admittedEntry || pendingAuthorization || privateInviteEntry || currentQuestionnaireEntry),
        proxyVoterEnabled: pendingSettings?.proxyVoter
          ?? (participant.admittedEntry?.proxyVoter === true
          || currentQuestionnaireEntry?.credentialsPerVoter === 2
          || privateInviteEntry?.credentialsPerVoter === 2),
        ballotGroupValue: normaliseQuestionnaireBallotGroup(
          (Object.prototype.hasOwnProperty.call(pendingSettings ?? {}, "ballotGroup") ? pendingSettings?.ballotGroup : undefined)
          ?? participant.admittedEntry?.ballotGroup
          ?? privateInviteEntry?.ballotGroup
          ?? currentQuestionnaireEntry?.ballotGroup,
        ) ?? "",
        inviteButtonLabel: currentQuestionnaireEntry ? "Resend invite" : "Send invite",
        inviteInputId: privateInviteEntry ? `admitted-voter-private-invite-url-${privateInviteEntry.codeHash}` : "",
        noteInputId: privateInviteEntry
          ? `admitted-voter-note-private-${privateInviteEntry.codeHash}`
          : `admitted-voter-note-${participant.npub}`,
        noteValue: pendingSettings?.note ?? participant.admittedEntry?.note ?? privateInviteEntry?.note ?? "",
      };
    };

    const nextColumns: ColumnDef<ParticipantDisplayRow>[] = [
      {
        id: "number",
        header: "#",
        meta: { className: "is-number", label: "#" },
        cell: ({ row }) => row.index + 1,
      },
      {
        id: "voterId",
        header: "Voter ID",
        meta: { className: "is-voter-id", label: "Voter ID" },
        cell: ({ row }) => {
          const participant = row.original;
          const state = rowState(participant);
          const voterLabel = state.isUnclaimedPrivateInvite
            ? state.isProxyPrivateInvite ? "Proxy invite" : "Private invite"
            : state.isResultOnlyParticipant
              ? "Result only"
              : deriveActorDisplayId(participant.npub);
          const fullIdentityLabel = state.isUnclaimedPrivateInvite
            ? state.isProxyPrivateInvite ? "Unclaimed proxy private link" : "Unclaimed private link"
            : participant.npub;
          return (
            <div className='simple-admitted-voter-id-cell'>
              <div className='simple-admitted-voter-id-line'>
                <span
                  className='simple-admitted-voter-id'
                  title={fullIdentityLabel}
                  data-tooltip={fullIdentityLabel}
                >
                  {voterLabel}
                </span>
                {!state.isUnclaimedPrivateInvite ? (
                  <UiButton
                    variant='ghost'
                    icon='copy'
                    iconOnly
                    className='simple-admitted-voter-copy-npub'
                    onPress={() => void tryWriteClipboard(participant.npub)}
                    aria-label='Copy voter npub'
                    title='Copy voter npub'
                  />
                ) : null}
              </div>
              {state.responseIdentityWords ? (
                <span className='simple-identity-words-badge simple-admitted-voter-response-words'>
                  {state.responseIdentityWords}
                </span>
              ) : null}
            </div>
          );
        },
      },
      {
        id: "note",
        header: "Note",
        meta: { className: "is-note", label: "Note" },
        cell: ({ row }) => {
          const participant = row.original;
          const state = rowState(participant);
          const noteFocusState = participantNoteFocusRef.current;
          return participant.admittedEntry || state.pendingAuthorization || state.privateInviteEntry ? (
            <ParticipantNoteField
              id={state.noteInputId}
              value={state.noteValue}
              draftValue={participantNoteDraftsRef.current[state.noteInputId]}
              restoreFocus={noteFocusState?.id === state.noteInputId}
              restoreSelectionStart={noteFocusState?.selectionStart ?? null}
              restoreSelectionEnd={noteFocusState?.selectionEnd ?? null}
              onDraftChange={(note) => {
                participantNoteDraftsRef.current[state.noteInputId] = note;
              }}
              onCommit={(note) => {
                participantNoteDraftsRef.current[state.noteInputId] = note;
                if (participant.admittedEntry) {
                  updateAdmittedVoterDetails(participant.npub, { note });
                }
                if (state.pendingAuthorization && !participant.admittedEntry) {
                  setPendingParticipantSettingsByNpub((current) => ({
                    ...current,
                    [participant.npub]: {
                      ...current[participant.npub],
                      note,
                    },
                  }));
                }
                if (state.privateInviteEntry) {
                  updatePrivateInviteCodeNote(state.privateInviteEntry.codeHash, note);
                }
              }}
              onFocusStateChange={(focusState) => {
                participantNoteFocusRef.current = focusState;
              }}
            />
          ) : (
            <span className='simple-admitted-voter-empty-cell'>-</span>
          );
        },
      },
      {
        id: "state",
        header: "State",
        meta: { className: "is-state", label: "State" },
        cell: ({ row }) => {
          const state = rowState(row.original);
          return state.statusIndicator ? (
            <span className={`simple-admitted-voter-status ${state.statusIndicator.className}`} aria-label={state.statusLabel ?? state.statusIndicator.label} title={state.statusLabel ?? state.statusIndicator.label}>
              <span>{state.statusLabel ?? state.statusIndicator.label}</span>
            </span>
          ) : (
            <span className='simple-admitted-voter-pending'>Future questionnaires</span>
          );
        },
      },
      {
        id: "ballotGroup",
        header: "Voter group",
        meta: { className: "is-ballot-group", label: "Voter group" },
        cell: ({ row }) => {
          const participant = row.original;
          const state = rowState(participant);
          const ballotGroupSelectId = state.privateInviteEntry
            ? `admitted-voter-ballot-private-${state.privateInviteEntry.codeHash}`
            : `admitted-voter-ballot-${participant.npub}`;
          return state.canSetBallotGroup ? (
            <ParticipantBallotGroupSelect
              id={ballotGroupSelectId}
              value={state.ballotGroupValue}
              options={activeVoterGroupOptions}
              restoreFocus={participantBallotGroupFocusId === ballotGroupSelectId}
              onCommit={(ballotGroup) => updateParticipantBallotGroup(participant, ballotGroup)}
              onSavingChange={(saving) => {
                const npub = participant.npub.trim();
                setParticipantGroupSavingByNpub((current) => {
                  if (saving) {
                    return current[npub] ? current : { ...current, [npub]: true };
                  }
                  if (!current[npub]) {
                    return current;
                  }
                  const next = { ...current };
                  delete next[npub];
                  return next;
                });
              }}
              onFocusStateChange={(id) => {
                setParticipantBallotGroupFocusId(id);
              }}
            />
          ) : (
            <span className='simple-admitted-voter-empty-cell'>-</span>
          );
        },
      },
      {
        id: "proxyVoter",
        header: "Proxy voter",
        meta: { className: "is-toggle", label: "Proxy voter" },
        cell: ({ row }) => {
          const participant = row.original;
          const state = rowState(participant);
          return state.canToggleProxyVoter ? (
            <UiSwitch
              aria-label='Proxy voter'
              isSelected={state.proxyVoterEnabled}
              onChange={(selected) => updateParticipantProxyVoter(participant, selected)}
            />
          ) : state.isPrivateInviteClaimant ? (
            <span className={`simple-admitted-voter-proxy-label${state.proxyVoterEnabled ? " is-proxy" : ""}`}>
              {state.proxyVoterEnabled ? "2 votes" : "1 vote"}
            </span>
          ) : (
            <span className='simple-admitted-voter-empty-cell'>-</span>
          );
        },
      },
      {
        id: "actions",
        header: "Actions",
        meta: { className: "is-actions", label: "Actions" },
        cell: ({ row }) => {
          const participant = row.original;
          const state = rowState(participant);
          const participantKey = participant.npub.trim();
          const actionLabel = participantActionByNpub[participantKey];
          const groupSaving = Boolean(participantGroupSavingByNpub[participantKey]);
          return (
            <div className='simple-admitted-voter-actions'>
              {state.pendingAuthorization ? (
                <UiButton
                  icon={actionLabel || groupSaving || queuedParticipantApprovalByNpub[participantKey] ? 'spinner' : 'check'}
                  isDisabled={Boolean(actionLabel) || Boolean(queuedParticipantApprovalByNpub[participantKey])}
                  onPress={() => requestParticipantApproval(participant.npub)}
                >
                  {actionLabel || (queuedParticipantApprovalByNpub[participantKey] ? "Queued..." : groupSaving ? "Saving group..." : "Approve")}
                </UiButton>
              ) : state.canUseCurrentInviteActions ? (
                <UiButton
                  icon={actionLabel ? 'spinner' : 'send'}
                  onPress={() => void runParticipantAction(participant.npub, "Sending...", () => sendInviteToKnownVoter(participant.npub, { statusTarget: "admitted" }))}
                  isDisabled={!optionACoordinatorRuntime || Boolean(actionLabel)}
                >
                  {actionLabel || state.inviteButtonLabel}
                </UiButton>
              ) : null}
              {state.privateInviteEntry && state.canSharePrivateInvite ? (
                <>
                  <InviteQrButton
                    value={state.privateInviteUrl}
                    label='private invite link'
                    title='Private invite link'
                    onExpand={setExpandedInviteQr}
                  />
                  <UiButton
                    icon={isCopyLabelActive(`private-invite-${state.privateInviteEntry.codeHash}`) ? "check" : "copy"}
                    onPress={() => void copyPrivateInviteCodeLink(
                      state.privateInviteEntry!.codeHash,
                      `private-invite-${state.privateInviteEntry!.codeHash}`,
                    )}
                  >
                    {isCopyLabelActive(`private-invite-${state.privateInviteEntry.codeHash}`) ? "Copied" : "Copy link"}
                  </UiButton>
                  <UiButton icon='share' onPress={() => void sharePrivateInviteCodeLink(state.privateInviteEntry!.codeHash)}>
                    Share
                  </UiButton>
                </>
              ) : null}
              {state.privateInviteEntry && state.privateInviteActive ? (
                <UiButton
                  variant='danger'
                  icon='shield'
                  className='simple-private-invite-revoke-button'
                  onPress={() => revokePrivateInviteCode(state.privateInviteEntry!.codeHash)}
                >
                  Revoke
                </UiButton>
              ) : null}
              {participant.admittedEntry ? (
                <UiButton
                  icon='delete'
                  className='simple-admitted-voter-remove'
                  onPress={() => removeVoterAdmission(participant.npub)}
                >
                  Remove
                </UiButton>
              ) : null}
            </div>
          );
        },
      },
    ];
    const columns = preserveParticipantBallotGroupCellWhileFocused(
      hasActiveVoterGroups ? nextColumns : nextColumns.filter((column) => column.id !== "ballotGroup"),
      participantTableColumnsRef.current,
      participantBallotGroupFocusId,
    );
    participantTableColumnsRef.current = columns;
    return columns;
  }, [
    activeCoordinatorNpub,
    hasActiveVoterGroups,
    activeVoterGroupOptions,
    optionACoordinatorRuntime,
    optionAElectionId,
    participantActionByNpub,
    participantGroupSavingByNpub,
    participantBallotGroupFocusId,
    authorizePendingRequester,
    queuedParticipantApprovalByNpub,
    requestParticipantApproval,
    copyPrivateInviteCodeLink,
    getPrivateInviteCodeLink,
    isCopyLabelActive,
    pendingParticipantSettingsByNpub,
    removeVoterAdmission,
    revokePrivateInviteCode,
    sendInviteToKnownVoter,
    sharePrivateInviteCodeLink,
    tryWriteClipboard,
    updateAdmittedVoterDetails,
    updateParticipantBallotGroup,
    updateParticipantProxyVoter,
    updatePrivateInviteCodeNote,
  ]);
  const participantTable = useReactTable({
    data: filteredAdmittedVoterDisplayRows,
    columns: participantTableColumns,
    getRowId: (row) => row.npub,
    getCoreRowModel: getCoreRowModel(),
  });
  const filteredImportedKnownVoterContacts = useMemo(() => {
    const query = knownVoterContactSearch.trim().toLowerCase();
    if (!query) {
      return importedKnownVoterContacts;
    }
    return importedKnownVoterContacts.filter((contact) => (
      contact.npub.toLowerCase().includes(query)
      || (contact.nip05 ?? "").toLowerCase().includes(query)
      || (contact.profileName ?? "").toLowerCase().includes(query)
      || (contact.petname ?? "").toLowerCase().includes(query)
    ));
  }, [importedKnownVoterContacts, knownVoterContactSearch]);
  const selectedImportedKnownVoterSet = useMemo(
    () => new Set(selectedImportedKnownVoterNpubs),
    [selectedImportedKnownVoterNpubs],
  );
  const ticketRetryMinAgeMs = useMemo(
    () => readRuntimeIntOverride("SIMPLE_TICKET_RETRY_AGE_MS", SIMPLE_TICKET_RETRY_MIN_AGE_MS),
    [],
  );
  const ticketRetryMaxAttempts = useMemo(
    () => readRuntimeIntOverride("SIMPLE_TICKET_RETRY_MAX_ATTEMPTS", SIMPLE_TICKET_RETRY_MAX_ATTEMPTS),
    [],
  );
  const ticketSendMaxConcurrency = useMemo(
    () => readRuntimeIntOverride("SIMPLE_TICKET_SEND_MAX_CONCURRENCY", SIMPLE_TICKET_SEND_MAX_CONCURRENCY),
    [],
  );

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    // Local nsec identities should not be overridden by a stale signer npub.
    if (keypair?.nsec?.trim()) {
      setSignerNpub("");
      return;
    }
    const persisted = window.localStorage.getItem(GATEWAY_SIGNER_NPUB_STORAGE_KEY)?.trim() ?? "";
    if (persisted) {
      setSignerNpub(persisted);
      setSignerStatus(null);
    }
  }, [keypair?.nsec]);

  useEffect(() => {
    if (!optionACoordinatorRuntime || !activeCoordinatorNpub || !optionAElectionId) {
      return;
    }
    let cancelled = false;
    try {
      const cachedDefinition = readCachedQuestionnaireDefinition(optionAElectionId);
      const existingSummary = loadElectionSummary(optionAElectionId);
      const bootstrapState =
        existingSummary?.state && existingSummary.state !== "draft"
          ? existingSummary.state
          : "draft";
      optionACoordinatorRuntime.bootstrapCoordinatorNpub({
        coordinatorNpub: activeCoordinatorNpub,
        summary: {
          electionId: optionAElectionId,
          title: existingSummary?.title?.trim() || resolveLocalised(cachedDefinition?.title ?? "", "en").trim() || questionPrompt,
          description: existingSummary?.description ?? resolveLocalised(cachedDefinition?.description ?? "", "en") ?? "",
          state: bootstrapState,
          openedAt: existingSummary?.openedAt ?? (cachedDefinition?.openAt ? new Date(cachedDefinition.openAt * 1000).toISOString() : undefined),
          closedAt: existingSummary?.closedAt ?? (cachedDefinition?.closeAt ? new Date(cachedDefinition.closeAt * 1000).toISOString() : undefined),
          blindSigningPublicKey: cachedDefinition?.blindSigningPublicKey ?? existingSummary?.blindSigningPublicKey,
          questionnaireRelays: cachedDefinition?.questionnaireRelays ?? existingSummary?.questionnaireRelays,
          protocolVersion: QUESTIONNAIRE_PROTOCOL_VERSION_V2,
          flowMode: QUESTIONNAIRE_FLOW_MODE_PUBLIC_SUBMISSION_V1,
          responseMode: QUESTIONNAIRE_RESPONSE_MODE_BLIND_TOKEN,
        },
      });
      setKnownVoterInviteRefreshNonce((value) => value + 1);
      void optionACoordinatorRuntime.ensureBlindSigningPublicKey().then(() => {
        if (!cancelled) {
          setKnownVoterInviteRefreshNonce((value) => value + 1);
        }
      }).catch(() => {
        // The invite/send paths will surface key setup failures.
      });
    } catch {
      // Manual login remains available.
    }
    return () => {
      cancelled = true;
    };
  }, [activeCoordinatorNpub, optionACoordinatorRuntime, optionAElectionId, questionPrompt]);
  useEffect(() => {
    if (!optionACoordinatorRuntime || !activeCoordinatorNpub.trim() || !optionAElectionId.trim() || admittedVoterNpubs.length === 0) {
      return;
    }
    try {
      const result = optionACoordinatorRuntime.addWhitelistNpubs(admittedVoterNpubs, {
        credentialsByNpub: credentialsByAdmittedNpub(admittedVoterNpubs),
        ballotGroupsByNpub: ballotGroupsByAdmittedNpub(admittedVoterNpubs),
      });
      if (result.addedCount > 0 || result.changed) {
        setKnownVoterInviteRefreshNonce((value) => value + 1);
        void syncActiveWorkerElectionConfig().catch(() => false);
      }
    } catch {
      // Runtime bootstrap/login will retry this projection on the next identity/questionnaire change.
    }
  }, [activeCoordinatorNpub, optionACoordinatorRuntime, optionAElectionId, admittedVoterNpubKey, admittedVoterWorkerConfigKey]);
  const ticketObserveRecoveryAgeMs = useMemo(
    () => readRuntimeIntOverride("SIMPLE_TICKET_OBSERVE_RECOVERY_AGE_MS", SIMPLE_TICKET_OBSERVE_RECOVERY_AGE_MS),
    [],
  );
  const blindKeyRepublishAtRef = useRef<Record<string, number>>({});
  const autoSendInFlightRef = useRef<Set<string>>(new Set());
  const optionAAuthorizeInFlightRef = useRef<Set<string>>(new Set());
  const autoShareAssignmentAttemptRef = useRef('');
  const coordinatorControlServiceRef = useRef<CoordinatorControlService | null>(null);
  const protocolStateServiceRef = useRef<ProtocolStateService | null>(null);
  const roundBroadcastInFlightRef = useRef<string | null>(null);
  const pendingRoundOpenAttemptRef = useRef(false);
  const roundOpenRetryAttemptsRef = useRef<Record<string, number>>({});
  const identityHydrationEpochRef = useRef(0);
  const sentMlsWelcomeEventIdsRef = useRef<Record<string, string>>({});
  const sentMlsWelcomeAckIdsRef = useRef<Set<string>>(new Set());
  const isLeadCoordinator = !leadCoordinatorNpub.trim() || leadCoordinatorNpub.trim() === (keypair?.npub ?? "");
  const canShowNotifyLeadButton = Boolean(
    leadCoordinatorNpub.trim()
    && leadCoordinatorNpub.trim() !== (keypair?.npub ?? ""),
  );
  const activeShareIndex = isLeadCoordinator ? 1 : (Number.parseInt(questionShareIndex, 10) || 0);
  const hasAssignedShareIndex = !isLeadCoordinator && activeShareIndex > 0;
  const availableCoordinatorCount = Math.max(1, subCoordinators.length + 1);
  const liveVoteSourceNpub = isLeadCoordinator ? (keypair?.npub ?? "") : leadCoordinatorNpub.trim();
  const coordinatorRoster = useMemo(
    () => sortCoordinatorRoster([
      keypair?.npub ?? "",
      leadCoordinatorNpub.trim(),
      ...subCoordinators.map((application) => application.coordinatorNpub),
    ]),
    [keypair?.npub, leadCoordinatorNpub, subCoordinators],
  );
  const coordinatorHexRoster = useMemo(
    () => npubsToHexRoster(coordinatorRoster),
    [coordinatorRoster],
  );
  const singleCoordinatorMode = coordinatorHexRoster.length === 1;
  const coordinatorRuntimeEngineKind = singleCoordinatorMode ? "deterministic" : "open_mls";
  const coordinatorHexRosterSignature = useMemo(
    () => coordinatorHexRoster.join("|"),
    [coordinatorHexRoster],
  );
  const localCoordinatorHexPubkey = useMemo(
    () => npubsToHexRoster(keypair?.npub ? [keypair.npub] : [])[0] ?? "",
    [keypair?.npub],
  );
  const leadCoordinatorHexPubkey = useMemo(
    () => npubsToHexRoster(leadCoordinatorNpub.trim() ? [leadCoordinatorNpub.trim()] : [])[0] ?? "",
    [leadCoordinatorNpub],
  );
  const coordinatorElectionId = useMemo(
    () => keypair?.npub
      ? deriveCoordinatorElectionId({
          coordinatorNpub: keypair.npub,
          leadCoordinatorNpub: leadCoordinatorNpub.trim() || undefined,
        })
      : "",
    [keypair?.npub, leadCoordinatorNpub],
  );
  const visiblePublishedVotes = derivedPublicRounds.length > 0 ? derivedPublicRounds : publishedVotes;
  const selectedPublishedVote = useMemo(
    () => visiblePublishedVotes.find((vote) => vote.votingId === selectedVotingId) ?? visiblePublishedVotes[0] ?? null,
    [selectedVotingId, visiblePublishedVotes],
  );
  const selectedSubmittedVote = useMemo(
    () =>
      visiblePublishedVotes.find(
        (vote) => vote.votingId === selectedSubmittedVotingId,
      ) ??
      visiblePublishedVotes[0] ??
      null,
    [selectedSubmittedVotingId, visiblePublishedVotes],
  );
  const activeVotingId = selectedPublishedVote?.votingId ?? "";
  const activeThresholdT = selectedPublishedVote?.thresholdT ?? (Number.parseInt(questionThresholdT, 10) || undefined);
  const activeThresholdN = selectedPublishedVote?.thresholdN ?? (Number.parseInt(questionThresholdN, 10) || undefined);
  const activeBlindPrivateKey = activeVotingId ? roundBlindPrivateKeys[activeVotingId] ?? null : null;
  const activeBlindKeyAnnouncement = activeVotingId ? roundBlindKeyAnnouncements[activeVotingId] ?? null : null;
  const maxThresholdT = Math.max(
    1,
    Math.min(Number.parseInt(questionThresholdN, 10) || 1, availableCoordinatorCount),
  );
  const sentFollowAckStateRef = useRef<Record<string, string>>({});
  const sentRosterStateRef = useRef<Record<string, string>>({});
  const sentRequestAckIdsRef = useRef<Set<string>>(new Set());
  const sentSubCoordinatorAckIdsRef = useRef<Set<string>>(new Set());
  const sentAssignmentAckIdsRef = useRef<Set<string>>(new Set());
  const sentMlsWelcomeStateRef = useRef<Record<string, string>>({});
  const seenMlsWelcomeIdsRef = useRef<Set<string>>(new Set());
  const mlsBootstrapInFlightRef = useRef(false);
  const singleCoordinatorBootstrapAttemptRef = useRef("");
  const startupDiagnosticsRef = useRef<CoordinatorStartupDiagnostics>(createCoordinatorStartupDiagnostics());
  const blindKeyDiagnosticsRef = useRef<BlindKeyDiagnostics>(createBlindKeyDiagnostics());
  const startupJoinPendingSinceRef = useRef<number | null>(null);
  const startupForcedRecoveryInFlightRef = useRef(false);
  const startupForcedRecoveryAttemptedRef = useRef(false);
  const latestCoordinatorHexRosterRef = useRef<string[]>([]);
  const latestCoordinatorElectionIdRef = useRef("");
  const saveStateDebounceTimerRef = useRef<number | null>(null);
  const lastSavedStateSignatureRef = useRef<string>("");
  const optionAQueueProcessingInFlightRef = useRef(false);
  const optionAQueueLifecycleRefreshAtRef = useRef(0);
  const buildWorkerConfigRef = useRef<(questionnaireId: string) => { snapshot: WorkerElectionConfigSnapshot; delegation: WorkerDelegationCertificate; workerNpub: string; relays: string[] } | null>(() => null);
  const workerConfigSyncRef = useRef({
    inFlight: false,
    scheduled: false,
    pendingElectionIds: new Set<string>(),
    forcedElectionIds: new Set<string>(),
    approvedVoterByElectionId: new Map<string, string>(),
    waiters: new Map<string, Array<(synced: boolean) => void>>(),
  });
  const lastWorkerConfigSyncSkipReasonRef = useRef<string | null>(null);

  useEffect(() => {
    latestCoordinatorHexRosterRef.current = coordinatorHexRoster;
    latestCoordinatorElectionIdRef.current = coordinatorElectionId;
  }, [coordinatorElectionId, coordinatorHexRoster]);

  function updateStartupDiagnostics(
    update:
      | Partial<CoordinatorStartupDiagnostics>
      | ((current: CoordinatorStartupDiagnostics) => Partial<CoordinatorStartupDiagnostics>),
  ) {
    const current = startupDiagnosticsRef.current;
    const patch = typeof update === "function" ? update(current) : update;
    startupDiagnosticsRef.current = {
      ...current,
      ...patch,
    };
  }

  function updateBlindKeyDiagnostics(
    update:
      | Partial<BlindKeyDiagnostics>
      | ((current: BlindKeyDiagnostics) => Partial<BlindKeyDiagnostics>),
  ) {
    const current = blindKeyDiagnosticsRef.current;
    const patch = typeof update === "function" ? update(current) : update;
    blindKeyDiagnosticsRef.current = {
      ...current,
      ...patch,
    };
    setBlindKeyDiagnosticsVersion((value) => value + 1);
  }

  function recordStartupPublishDiagnostic(diagnostic: CoordinatorControlPublishDiagnostic) {
    const successfulRelays = diagnostic.relayResults
      .filter((entry) => entry.success)
      .map((entry) => entry.relay);
    updateStartupDiagnostics((current) => {
      const next = {
        ...current,
        startupPublishAttempted: true,
        startupPublishSucceeded: current.startupPublishSucceeded || diagnostic.relaySuccessCount > 0,
        startupPublishEventId: diagnostic.eventId,
        startupPublishEventType: diagnostic.eventType,
        startupPublishEventKind: diagnostic.kind,
        startupPublishEventTags: diagnostic.tags,
        startupPublishEventCreatedAt: diagnostic.createdAt,
        startupPublishRelayTargets: diagnostic.relayTargets,
        startupPublishRelaySuccessCount: diagnostic.relaySuccessCount,
        startupPublishRelayResults: diagnostic.relayResults.map((entry) => ({
          relay: entry.relay,
          success: entry.success,
          error: entry.error,
        })),
        startupPublishLocalEchoApplied: diagnostic.localEchoApplied,
        startupWriteSuccessRelays: uniqueRelays([
          ...current.startupWriteSuccessRelays,
          ...successfulRelays,
        ]),
      } satisfies CoordinatorStartupDiagnostics;
      return {
        ...next,
        ...reconcileStartupRelayDiagnostics(next),
      };
    });

    void (async () => {
      try {
        const kindOnlyEvents = await fetchCoordinatorControlEvents({
          electionId: diagnostic.electionId,
          coordinatorHexPubkeys: latestCoordinatorHexRosterRef.current,
          mode: "kind_only",
          limit: SIMPLE_COORDINATOR_STARTUP_BACKFILL_LIMIT,
        });
        updateStartupDiagnostics({
          startupPublishProbeEventFoundByKindOnly: kindOnlyEvents.some((event) => event.id === diagnostic.eventId),
        });
      } catch {
        updateStartupDiagnostics({
          startupPublishProbeEventFoundByKindOnly: false,
        });
      }
    })();
  }

  function getOutstandingMlsWelcomeAckNpubs() {
    if (!isLeadCoordinator) {
      return [];
    }

    const expectedSubCoordinators = subCoordinators.filter(
      (application) => application.mlsJoinPackage?.trim(),
    );

    return expectedSubCoordinators
      .map((application) => application.coordinatorNpub)
      .filter((coordinatorNpub) => {
        const welcomeEventId = sentMlsWelcomeEventIdsRef.current[coordinatorNpub];
        if (!welcomeEventId) {
          return true;
        }

        return !dmAcknowledgements.some((ack) => (
          ack.actorNpub === coordinatorNpub
          && ack.ackedAction === "simple_mls_welcome"
          && ack.ackedEventId === welcomeEventId
        ));
      });
  }

  const coordinatorEngineStatus =
    coordinatorControlServiceRef.current?.getEngineStatus() ?? null;
  const coordinatorRuntimeReadiness = useMemo<CoordinatorRuntimeReadiness | null>(() => {
    if (!coordinatorEngineStatus) {
      return null;
    }

    const mlsJoinComplete =
      coordinatorEngineStatus.engine_kind !== "open_mls"
      || singleCoordinatorMode
      || coordinatorEngineStatus.joined_group;
    const welcomeAckSatisfied =
      coordinatorEngineStatus.engine_kind !== "open_mls"
        || singleCoordinatorMode
        ? true
        : isLeadCoordinator
          ? getOutstandingMlsWelcomeAckNpubs().length === 0
          : welcomeAckSent;
    const roundOpenPublishSafe =
      mlsJoinComplete
      && welcomeAckSatisfied
      && initialControlBackfillComplete
      && autoApprovalComplete;
    const blindKeyPublishSafe =
      roundOpenPublishSafe
      && ["open", "tallied", "published", "disputed"].includes(
        coordinatorEngineStatus.public_round_visibility,
      );
    const ticketPlaneSafe =
      blindKeyPublishSafe
      && (!activeVotingId || Boolean(activeBlindKeyAnnouncement));

    let phase = "ticket_plane_safe";
    if (!mlsJoinComplete) {
      phase = "mls_join_pending";
    } else if (!welcomeAckSatisfied) {
      phase = "welcome_ack_pending";
    } else if (!initialControlBackfillComplete) {
      phase = "initial_control_backfill_pending";
    } else if (!autoApprovalComplete) {
      phase = "auto_approval_pending";
    } else if (!roundOpenPublishSafe) {
      phase = "round_open_publish_pending";
    } else if (!blindKeyPublishSafe) {
      phase = "blind_key_publish_pending";
    } else if (!ticketPlaneSafe) {
      phase = "ticket_plane_pending";
    }

    return {
      phase,
      mlsJoinComplete,
      welcomeAckSent: welcomeAckSatisfied,
      initialControlBackfillComplete,
      autoApprovalComplete,
      roundOpenPublishSafe,
      blindKeyPublishSafe,
      ticketPlaneSafe,
    };
  }, [
    activeBlindKeyAnnouncement,
    activeVotingId,
    autoApprovalComplete,
    coordinatorEngineStatus,
    initialControlBackfillComplete,
    isLeadCoordinator,
    singleCoordinatorMode,
    welcomeAckSent,
    subCoordinators,
    dmAcknowledgements,
  ]);

  useEffect(() => {
    if (singleCoordinatorMode) {
      startupJoinPendingSinceRef.current = null;
      return;
    }
    if (!coordinatorRuntimeReadiness) {
      startupJoinPendingSinceRef.current = null;
      return;
    }
    if (coordinatorRuntimeReadiness.phase === "mls_join_pending") {
      startupJoinPendingSinceRef.current = startupJoinPendingSinceRef.current ?? Date.now();
      updateStartupDiagnostics((current) => ({
        mlsJoinStartedAt: current.mlsJoinStartedAt ?? new Date().toISOString(),
      }));
      return;
    }
    startupJoinPendingSinceRef.current = null;
  }, [coordinatorRuntimeReadiness, singleCoordinatorMode]);

  useEffect(() => {
    if (!singleCoordinatorMode || !isLeadCoordinator || !keypair?.nsec) {
      return;
    }
    if (!initialControlBackfillComplete) {
      return;
    }
    const service = coordinatorControlServiceRef.current;
    if (!service) {
      return;
    }
    const status = service.getEngineStatus();
    if (status.engine_kind !== "open_mls" || status.group_ready || mlsBootstrapInFlightRef.current) {
      return;
    }
    const attemptKey = `${coordinatorElectionId}:${coordinatorHexRosterSignature}`;
    if (singleCoordinatorBootstrapAttemptRef.current === attemptKey) {
      return;
    }
    singleCoordinatorBootstrapAttemptRef.current = attemptKey;
    void ensureCoordinatorControlGroupReady();
  }, [
    coordinatorElectionId,
    coordinatorHexRosterSignature,
    initialControlBackfillComplete,
    isLeadCoordinator,
    keypair?.nsec,
    singleCoordinatorMode,
  ]);

  useEffect(() => {
    if (singleCoordinatorMode) {
      updateStartupDiagnostics({
        startupJoinFailureBucket: null,
        startupPublishAttempted: false,
        startupPublishSucceeded: false,
        startupObservedLive: true,
        startupObservedBackfill: false,
        controlCarrierFetchAttemptCount: 0,
        controlCarrierFetchLastCount: 0,
      });
      return;
    }
    if (!coordinatorEngineStatus || coordinatorEngineStatus.engine_kind !== "open_mls") {
      return;
    }
    if (coordinatorEngineStatus.joined_group || coordinatorEngineStatus.group_ready) {
      updateStartupDiagnostics({
        mlsJoinResolvedAt: startupDiagnosticsRef.current.mlsJoinResolvedAt ?? new Date().toISOString(),
        mlsJoinLastResult: "joined",
        startupJoinFailureBucket: null,
      });
      return;
    }

    if (coordinatorRuntimeReadiness?.phase !== "mls_join_pending") {
      updateStartupDiagnostics({
        startupJoinFailureBucket: null,
      });
      return;
    }

    const current = startupDiagnosticsRef.current;
    let bucket: CoordinatorStartupDiagnostics["startupJoinFailureBucket"] = null;

    if (isLeadCoordinator) {
      if (
        current.mlsWelcomePublishAttemptCount > 0
        && current.mlsWelcomePublishSuccessCount === 0
      ) {
        bucket = "publish_failure";
      } else if (
        current.mlsWelcomePublishSuccessCount > 0
        && current.controlCarrierSubscriptionObservedCount === 0
        && current.controlCarrierFetchLastCount === 0
      ) {
        bucket = "observation_failure";
      } else if (
        current.mlsWelcomePublishSuccessCount > 0
        && (current.controlCarrierSubscriptionObservedCount > 0 || current.controlCarrierFetchLastCount > 0)
      ) {
        bucket = "state_transition_failure";
      }
    } else if (
      current.mlsJoinPackagePublishAttemptCount > 0
      && current.mlsJoinPackagePublishSuccessCount === 0
    ) {
      bucket = "publish_failure";
    } else if (
      current.mlsWelcomeObservedCount === 0
      && current.mlsJoinAttemptCount === 0
    ) {
      bucket = "observation_failure";
    } else if (
      current.mlsWelcomeObservedCount > 0
      || current.mlsJoinAttemptCount > 0
    ) {
      bucket = "state_transition_failure";
    }

    if (!bucket) {
      if (
        current.controlCarrierFetchAttemptCount > 0
        && current.controlCarrierFetchLastCount === 0
        && current.controlCarrierSubscriptionObservedCount === 0
      ) {
        bucket = "observation_failure";
      } else if (
        current.mlsJoinAttemptCount > 0
        || current.controlCarrierFetchLastCount > 0
        || current.controlCarrierSubscriptionObservedCount > 0
      ) {
        bucket = "state_transition_failure";
      } else {
        bucket = "publish_failure";
      }
    }

    updateStartupDiagnostics({
      startupJoinFailureBucket: bucket,
    });
  }, [coordinatorEngineStatus, coordinatorRuntimeReadiness?.phase, isLeadCoordinator, singleCoordinatorMode]);

  useEffect(() => {
    const current = blindKeyDiagnosticsRef.current;
    let blindKeyFailureClass: BlindKeyDiagnostics["blindKeyFailureClass"] = null;
    if (coordinatorRuntimeReadiness?.phase === "blind_key_publish_pending") {
      if (!current.blindKeyPublishAttempted) {
        blindKeyFailureClass = "blind_key_not_attempted";
      } else if (!current.blindKeyPublishSucceeded) {
        blindKeyFailureClass = "blind_key_publish_unconfirmed";
      } else if (!current.blindKeyObservedBackLocally) {
        blindKeyFailureClass = "blind_key_published_not_observed";
      } else {
        blindKeyFailureClass = "blind_key_published_and_observed_but_not_applied";
      }
    }
    updateBlindKeyDiagnostics({
      blindKeyFailureClass,
    });
  }, [coordinatorRuntimeReadiness?.phase, activeBlindKeyAnnouncement?.event.id]);

  useEffect(() => {
    if (singleCoordinatorMode) {
      startupForcedRecoveryAttemptedRef.current = false;
      startupForcedRecoveryInFlightRef.current = false;
      return;
    }
    if (
      !coordinatorRuntimeReadiness
      || coordinatorRuntimeReadiness.phase !== "mls_join_pending"
      || !coordinatorEngineStatus
      || coordinatorEngineStatus.engine_kind !== "open_mls"
      || coordinatorEngineStatus.group_ready
      || coordinatorEngineStatus.joined_group
    ) {
      startupForcedRecoveryAttemptedRef.current = false;
      startupForcedRecoveryInFlightRef.current = false;
      return;
    }
    if (startupForcedRecoveryAttemptedRef.current || startupForcedRecoveryInFlightRef.current) {
      return;
    }
    const pendingSince = startupJoinPendingSinceRef.current;
    if (!pendingSince || Date.now() - pendingSince < SIMPLE_COORDINATOR_STARTUP_FORCED_RECOVERY_DELAY_MS) {
      return;
    }

    const service = coordinatorControlServiceRef.current;
    if (!service) {
      return;
    }

    startupForcedRecoveryAttemptedRef.current = true;
    startupForcedRecoveryInFlightRef.current = true;

    void (async () => {
      const startupReadRelays = normalizeRelaysRust([...SIMPLE_PUBLIC_RELAYS]).slice(0, 3);
      const since = Math.floor(pendingSince / 1000);
      updateStartupDiagnostics((current) => {
        const next = {
          ...current,
          startupForcedRecoveryAttemptCount: current.startupForcedRecoveryAttemptCount + 1,
          startupForcedRecoveryLastAttemptAt: new Date().toISOString(),
          startupForcedRecoveryLastOutcome: "pending",
          startupBackfillFilter: {
            mode: "kind_election_group",
            relays: startupReadRelays,
            kinds: [SIMPLE_COORDINATOR_CONTROL_KIND],
            tags: ["election", "group"],
            since,
            until: null,
            limit: SIMPLE_COORDINATOR_STARTUP_BACKFILL_LIMIT,
            startedAt: new Date().toISOString(),
          },
          startupReadBackfillRelays: startupReadRelays,
        } as CoordinatorStartupDiagnostics;
        return {
          ...next,
          ...reconcileStartupRelayDiagnostics(next),
        };
      });
      try {
        updateStartupDiagnostics((current) => ({
          controlCarrierFetchAttemptCount: current.controlCarrierFetchAttemptCount + 1,
          controlCarrierFetchLastAt: new Date().toISOString(),
          controlCarrierFetchLastError: null,
        }));

        const precise = await fetchCoordinatorControlEvents({
          electionId: coordinatorElectionId,
          coordinatorHexPubkeys: coordinatorHexRoster,
          mode: "kind_election_group",
          limit: SIMPLE_COORDINATOR_STARTUP_BACKFILL_LIMIT,
          since,
        });
        let events = precise;
        let kindOnlyCount = 0;
        let kindElectionCount = 0;
        let kindElectionGroupCount = precise.length;
        if (events.length === 0) {
          const kindOnly = await fetchCoordinatorControlEvents({
            electionId: coordinatorElectionId,
            coordinatorHexPubkeys: coordinatorHexRoster,
            mode: "kind_only",
            limit: SIMPLE_COORDINATOR_STARTUP_BACKFILL_LIMIT,
            since,
          });
          const kindElection = await fetchCoordinatorControlEvents({
            electionId: coordinatorElectionId,
            coordinatorHexPubkeys: coordinatorHexRoster,
            mode: "kind_election",
            limit: SIMPLE_COORDINATOR_STARTUP_BACKFILL_LIMIT,
            since,
          });
          const kindElectionGroup = await fetchCoordinatorControlEvents({
            electionId: coordinatorElectionId,
            coordinatorHexPubkeys: coordinatorHexRoster,
            mode: "kind_election_group",
            limit: SIMPLE_COORDINATOR_STARTUP_BACKFILL_LIMIT,
            since,
          });
          kindOnlyCount = kindOnly.length;
          kindElectionCount = kindElection.length;
          kindElectionGroupCount = kindElectionGroup.length;
          events = kindElectionGroup.length > 0
            ? kindElectionGroup
            : kindElection.length > 0
              ? kindElection
              : kindOnly;
        }

        updateStartupDiagnostics((current) => {
          const next = {
            ...current,
            controlCarrierFetchLastCount: events.length,
            controlCarrierFetchLastError: null,
            startupProbeKindOnlyCount: kindOnlyCount,
            startupProbeKindElectionCount: kindElectionCount,
            startupProbeKindElectionGroupCount: kindElectionGroupCount,
            startupProbeFilteredCount: kindElectionGroupCount,
            startupObservedBackfill: current.startupObservedBackfill || events.length > 0,
          } satisfies CoordinatorStartupDiagnostics;
          return {
            ...next,
            ...reconcileStartupRelayDiagnostics(next),
          };
        });

        if (events.length > 0) {
          service.ingestCoordinatorEvents(events);
          updateStartupDiagnostics((current) => ({
            controlCarrierSubscriptionObservedCount: current.controlCarrierSubscriptionObservedCount + events.length,
            controlCarrierSubscriptionLastObservedAt: new Date().toISOString(),
            controlCarrierLastObservedEventId: events[events.length - 1]?.id ?? current.controlCarrierLastObservedEventId,
            controlCarrierLastObservedSource: "periodic_backfill",
            startupObservedBackfill: true,
          }));
        }

        setCoordinatorControlCache(service.snapshot());
        setCoordinatorControlView(service.getState());
        setCoordinatorControlStateLabel(
          formatCoordinatorControlStateLabel(service.getState(), service.getEngineStatus()),
        );
        updateStartupDiagnostics({
          startupForcedRecoveryLastOutcome: service.getEngineStatus().group_ready ? "recovered" : "not_recovered",
        });
      } catch (error) {
        updateStartupDiagnostics({
          controlCarrierFetchLastCount: 0,
          controlCarrierFetchLastError: error instanceof Error ? error.message : String(error),
          startupForcedRecoveryLastOutcome: "not_recovered",
        });
      } finally {
        startupForcedRecoveryInFlightRef.current = false;
      }
    })();
  }, [
    coordinatorElectionId,
    coordinatorEngineStatus,
    coordinatorHexRoster,
    coordinatorRuntimeReadiness,
    singleCoordinatorMode,
  ]);

  useEffect(() => {
    let cancelled = false;
    const hydrationEpoch = identityHydrationEpochRef.current;

    void loadSimpleActorState("coordinator").then((storedState) => {
      if (cancelled || hydrationEpoch !== identityHydrationEpochRef.current) {
        return;
      }

      if (storedState?.keypair) {
        setKeypair(storedState.keypair);
        const cache = (storedState.cache ?? null) as Partial<SimpleCoordinatorCache> | null;
        if (cache) {
          const fallbackCoordinatorNpubs = sortCoordinatorRoster(
            Array.isArray(cache.subCoordinators)
              ? cache.subCoordinators.flatMap((application) => (
                application && typeof application.coordinatorNpub === "string"
                  ? [application.coordinatorNpub]
                  : []
              ))
              : [],
          );
          setLeadCoordinatorNpub(typeof cache.leadCoordinatorNpub === "string" ? cache.leadCoordinatorNpub : "");
          setNip65Enabled(cache?.nip65Enabled === true);
          setFollowers(Array.isArray(cache.followers) ? cache.followers : []);
          setSubCoordinators(Array.isArray(cache.subCoordinators) ? cache.subCoordinators : []);
          setTicketDeliveries(cache.ticketDeliveries && typeof cache.ticketDeliveries === "object" ? cache.ticketDeliveries : {});
          setAutoSendFollowers(
            cache.autoSendFollowers && typeof cache.autoSendFollowers === "object"
              ? cache.autoSendFollowers
              : {},
          );
          setPendingRequests(Array.isArray(cache.pendingRequests) ? cache.pendingRequests : []);
          setRegistrationStatus(typeof cache.registrationStatus === "string" ? cache.registrationStatus : null);
          setAssignmentStatus(typeof cache.assignmentStatus === "string" ? cache.assignmentStatus : null);
          setQuestionPrompt(typeof cache.questionPrompt === "string" ? cache.questionPrompt : "Should the proposal pass?");
          setQuestionThresholdT(typeof cache.questionThresholdT === "string" ? cache.questionThresholdT : "1");
          setQuestionThresholdN(typeof cache.questionThresholdN === "string" ? cache.questionThresholdN : "1");
          setQuestionShareIndex(typeof cache.questionShareIndex === "string" ? cache.questionShareIndex : "1");
          setRoundBlindPrivateKeys(
            cache.roundBlindPrivateKeys && typeof cache.roundBlindPrivateKeys === "object"
              ? cache.roundBlindPrivateKeys as Record<string, SimpleBlindPrivateKey>
              : {},
          );
          setRoundBlindKeyAnnouncements(
            cache.roundBlindKeyAnnouncements && typeof cache.roundBlindKeyAnnouncements === "object"
              ? cache.roundBlindKeyAnnouncements as Record<string, SimpleBlindKeyAnnouncement>
              : {},
          );
          setPublishStatus(typeof cache.publishStatus === "string" ? cache.publishStatus : null);
          setCoordinatorControlCache(
            cache.coordinatorControlCache && typeof cache.coordinatorControlCache === "object"
              ? cache.coordinatorControlCache as CoordinatorControlCache
              : null,
          );
          setProtocolStateCache(
            cache.protocolStateCache && typeof cache.protocolStateCache === "object"
              ? cache.protocolStateCache as ProtocolStateCache
              : null,
          );
          setPublishedVotes(
            Array.isArray(cache.publishedVotes)
              ? cache.publishedVotes
                .map((vote) => normalizeLiveVoteSession(vote, fallbackCoordinatorNpubs))
                .filter((vote): vote is SimpleLiveVoteSession => vote !== null)
              : [],
          );
          setSelectedVotingId(typeof cache.selectedVotingId === "string" ? cache.selectedVotingId : "");
          setSelectedSubmittedVotingId(
            typeof cache.selectedSubmittedVotingId === 'string'
              ? cache.selectedSubmittedVotingId
              : '',
          );
          setSubmittedVotes(Array.isArray(cache.submittedVotes) ? cache.submittedVotes : []);
        }
        setStorageLocked(false);
        setIdentityReady(true);
        return;
      }

      const nextKeypair = createSimpleCoordinatorKeypair();
      void saveSimpleActorState({
        role: "coordinator",
        keypair: nextKeypair,
        updatedAt: new Date().toISOString(),
      }).catch(() => undefined);
      setKeypair(nextKeypair);
      setStorageLocked(false);
      setIdentityReady(true);
    }).catch(async (error) => {
      if (cancelled || hydrationEpoch !== identityHydrationEpochRef.current) {
        return;
      }

      if (error instanceof SimpleActorStateLockedError || await isSimpleActorStateLocked("coordinator")) {
        setStorageLocked(true);
        setStorageStatus("Local organiser state is locked.");
        return;
      }

      const nextKeypair = createSimpleCoordinatorKeypair();
      setKeypair(nextKeypair);
      setStorageLocked(false);
      setIdentityReady(true);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    setNip65EnabledForSession(nip65Enabled);
  }, [nip65Enabled]);

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      setNowMs(Date.now());
    }, 15000);

    return () => {
      window.clearInterval(intervalId);
    };
  }, []);

  useEffect(() => {
    if (!identityReady || !keypair) {
      return;
    }

    const cache: SimpleCoordinatorCache = {
      leadCoordinatorNpub,
      nip65Enabled,
      followers,
      subCoordinators,
      ticketDeliveries,
      autoSendFollowers,
      pendingRequests,
      registrationStatus,
      assignmentStatus,
      questionPrompt,
      questionThresholdT,
      questionThresholdN,
      questionShareIndex,
      roundBlindPrivateKeys,
      roundBlindKeyAnnouncements,
      publishStatus,
      coordinatorControlCache,
      protocolStateCache,
      publishedVotes,
      selectedVotingId,
      selectedSubmittedVotingId,
      submittedVotes,
    };

    const cacheSignature = JSON.stringify({
      leadCoordinatorNpub,
      nip65Enabled,
      followers,
      subCoordinators,
      ticketDeliveries,
      autoSendFollowers,
      pendingRequests,
      registrationStatus,
      assignmentStatus,
      questionPrompt,
      questionThresholdT,
      questionThresholdN,
      questionShareIndex,
      roundBlindPrivateKeys,
      roundBlindKeyAnnouncements,
      publishStatus,
      coordinatorControlCache,
      protocolStateCache,
      publishedVotes,
      selectedVotingId,
      selectedSubmittedVotingId,
      submittedVotes,
    });
    if (cacheSignature === lastSavedStateSignatureRef.current) {
      return;
    }
    if (saveStateDebounceTimerRef.current !== null) {
      window.clearTimeout(saveStateDebounceTimerRef.current);
      saveStateDebounceTimerRef.current = null;
    }
    saveStateDebounceTimerRef.current = window.setTimeout(() => {
      saveStateDebounceTimerRef.current = null;
      lastSavedStateSignatureRef.current = cacheSignature;
      void saveSimpleActorState({
        role: 'coordinator',
        keypair,
        updatedAt: new Date().toISOString(),
        cache,
      }, storagePassphrase ? { passphrase: storagePassphrase } : undefined);
    }, 800);
    return () => {
      if (saveStateDebounceTimerRef.current !== null) {
        window.clearTimeout(saveStateDebounceTimerRef.current);
        saveStateDebounceTimerRef.current = null;
      }
    };
  }, [
    assignmentStatus,
    autoSendFollowers,
    coordinatorControlCache,
    protocolStateCache,
    followers,
    identityReady,
    keypair,
    leadCoordinatorNpub,
    nip65Enabled,
    pendingRequests,
    publishStatus,
    publishedVotes,
    roundBlindKeyAnnouncements,
    roundBlindPrivateKeys,
    questionPrompt,
    questionShareIndex,
    questionThresholdN,
    questionThresholdT,
    registrationStatus,
    selectedSubmittedVotingId,
    selectedVotingId,
    storagePassphrase,
    subCoordinators,
    submittedVotes,
    ticketDeliveries,
  ]);

  useEffect(() => {
    let cancelled = false;
    let cleanup = () => {};
    let backfillHandle: number | null = null;
    let backfillInFlight = false;

    async function setupCoordinatorControl() {
      if (!identityReady || !keypair?.npub || !keypair.nsec || !coordinatorElectionId || !localCoordinatorHexPubkey) {
        coordinatorControlServiceRef.current = null;
        singleCoordinatorBootstrapAttemptRef.current = "";
        startupDiagnosticsRef.current = createCoordinatorStartupDiagnostics();
        blindKeyDiagnosticsRef.current = createBlindKeyDiagnostics();
        setCoordinatorControlView(null);
        setCoordinatorControlStateLabel(null);
        setInitialControlBackfillComplete(false);
        setAutoApprovalComplete(false);
        setWelcomeAckSent(false);
        return;
      }

      startupDiagnosticsRef.current = createCoordinatorStartupDiagnostics();
      blindKeyDiagnosticsRef.current = createBlindKeyDiagnostics();
      singleCoordinatorBootstrapAttemptRef.current = "";
      startupForcedRecoveryAttemptedRef.current = false;
      startupForcedRecoveryInFlightRef.current = false;
      startupJoinPendingSinceRef.current = null;
      setInitialControlBackfillComplete(false);
      setAutoApprovalComplete(false);
      setWelcomeAckSent(false);

      const service = await CoordinatorControlService.create({
        electionId: coordinatorElectionId,
        localPubkey: localCoordinatorHexPubkey,
        roster: coordinatorHexRoster,
        leadPubkey: isLeadCoordinator ? localCoordinatorHexPubkey : leadCoordinatorHexPubkey || null,
        engineKind: coordinatorRuntimeEngineKind,
        snapshot: coordinatorControlCache?.snapshot ?? null,
        onPublished: recordStartupPublishDiagnostic,
      });

      if (cancelled) {
        return;
      }

      coordinatorControlServiceRef.current = service;

      const syncState = () => {
        const nextCache = service.snapshot();
        const nextView = service.getState();
        const nextStatus = service.getEngineStatus();
        setCoordinatorControlCache(nextCache);
        setCoordinatorControlView(nextView);
        setCoordinatorControlStateLabel(formatCoordinatorControlStateLabel(nextView, nextStatus));
      };

      const syncStateWithReplayWarning = () => {
        syncState();
        setCoordinatorControlStateLabel("Waiting for organiser-control replay.");
      };

      if (singleCoordinatorMode) {
        syncState();
        updateStartupDiagnostics({
          startupJoinFailureBucket: null,
          startupPublishAttempted: false,
          startupPublishSucceeded: false,
          startupObservedLive: true,
          startupObservedBackfill: false,
          controlCarrierFetchAttemptCount: 0,
          controlCarrierFetchLastCount: 0,
          startupProbeKindOnlyCount: 0,
          startupProbeFilteredCount: 0,
          startupProbeKindElectionCount: 0,
          startupProbeKindElectionGroupCount: 0,
        });
        setInitialControlBackfillComplete(true);
        setAutoApprovalComplete(true);
        return;
      }

      const startupReadRelays = normalizeRelaysRust([...SIMPLE_PUBLIC_RELAYS]).slice(0, 3);
      const startupReadKinds = [SIMPLE_COORDINATOR_CONTROL_KIND];
      const startupSinceSeconds = Math.floor(Date.now() / 1000) - 900;

      const recordStartupReadFilter = (
        target: "startupLiveFilter" | "startupBackfillFilter",
        mode: CoordinatorControlReadMode,
        options?: { since?: number },
      ) => {
        updateStartupDiagnostics((current) => {
          const next = {
            ...current,
            [target]: {
              mode,
              relays: startupReadRelays,
              kinds: startupReadKinds,
              tags: mode === "kind_only" ? [] : ["election", ...(mode === "kind_election_group" ? ["group"] : [])],
              since: options?.since ?? null,
              until: null,
              limit: SIMPLE_COORDINATOR_STARTUP_BACKFILL_LIMIT,
              startedAt: new Date().toISOString(),
            },
            startupReadLiveRelays: target === "startupLiveFilter"
              ? startupReadRelays
              : current.startupReadLiveRelays,
            startupReadBackfillRelays: target === "startupBackfillFilter"
              ? startupReadRelays
              : current.startupReadBackfillRelays,
          } as CoordinatorStartupDiagnostics;
          return {
            ...next,
            ...reconcileStartupRelayDiagnostics(next),
          };
        });
      };

      const runStartupBackfill = async (options?: {
        since?: number;
        runDiagnosticFallback?: boolean;
      }) => {
        recordStartupReadFilter("startupBackfillFilter", "kind_election_group", {
          since: options?.since,
        });
        const preciseEvents = await fetchCoordinatorControlEvents({
          electionId: coordinatorElectionId,
          coordinatorHexPubkeys: coordinatorHexRoster,
          mode: "kind_election_group",
          limit: SIMPLE_COORDINATOR_STARTUP_BACKFILL_LIMIT,
          since: options?.since,
        });
        let selectedEvents = preciseEvents;
        let kindOnlyCount = 0;
        let kindElectionCount = 0;
        let kindElectionGroupCount = preciseEvents.length;
        if (preciseEvents.length === 0 || options?.runDiagnosticFallback) {
          const kindOnlyEvents = await fetchCoordinatorControlEvents({
            electionId: coordinatorElectionId,
            coordinatorHexPubkeys: coordinatorHexRoster,
            mode: "kind_only",
            limit: SIMPLE_COORDINATOR_STARTUP_BACKFILL_LIMIT,
            since: options?.since,
          });
          const kindElectionEvents = await fetchCoordinatorControlEvents({
            electionId: coordinatorElectionId,
            coordinatorHexPubkeys: coordinatorHexRoster,
            mode: "kind_election",
            limit: SIMPLE_COORDINATOR_STARTUP_BACKFILL_LIMIT,
            since: options?.since,
          });
          const kindElectionGroupEvents = await fetchCoordinatorControlEvents({
            electionId: coordinatorElectionId,
            coordinatorHexPubkeys: coordinatorHexRoster,
            mode: "kind_election_group",
            limit: SIMPLE_COORDINATOR_STARTUP_BACKFILL_LIMIT,
            since: options?.since,
          });
          kindOnlyCount = kindOnlyEvents.length;
          kindElectionCount = kindElectionEvents.length;
          kindElectionGroupCount = kindElectionGroupEvents.length;
          if (selectedEvents.length === 0) {
            selectedEvents = kindElectionGroupEvents.length > 0
              ? kindElectionGroupEvents
              : kindElectionEvents.length > 0
                ? kindElectionEvents
                : kindOnlyEvents;
          }
        }
        updateStartupDiagnostics({
          startupProbeKindOnlyCount: kindOnlyCount,
          startupProbeKindElectionCount: kindElectionCount,
          startupProbeKindElectionGroupCount: kindElectionGroupCount,
          startupProbeFilteredCount: kindElectionGroupCount,
        });
        return selectedEvents;
      };

      syncState();

      let initialEvents: Awaited<ReturnType<typeof fetchCoordinatorControlEvents>> = [];
      updateStartupDiagnostics((current) => ({
        controlCarrierFetchAttemptCount: current.controlCarrierFetchAttemptCount + 1,
        controlCarrierFetchLastAt: new Date().toISOString(),
        controlCarrierFetchLastError: null,
      }));
      try {
        initialEvents = await runStartupBackfill({
          since: startupSinceSeconds,
          runDiagnosticFallback: true,
        });
        updateStartupDiagnostics((current) => {
          const next = {
            ...current,
            controlCarrierFetchLastCount: initialEvents.length,
            controlCarrierFetchLastError: null,
            startupObservedBackfill: current.startupObservedBackfill || initialEvents.length > 0,
          } satisfies CoordinatorStartupDiagnostics;
          return {
            ...next,
            ...reconcileStartupRelayDiagnostics(next),
          };
        });
      } catch (error) {
        updateStartupDiagnostics({
          controlCarrierFetchLastCount: 0,
          controlCarrierFetchLastError: error instanceof Error ? error.message : String(error),
        });
      }

      if (cancelled) {
        return;
      }

      if (initialEvents.length > 0) {
        try {
          service.ingestCoordinatorEvents(initialEvents);
          syncState();
          updateStartupDiagnostics((current) => ({
            controlCarrierSubscriptionObservedCount: current.controlCarrierSubscriptionObservedCount + initialEvents.length,
            controlCarrierSubscriptionLastObservedAt: new Date().toISOString(),
            controlCarrierLastObservedEventId: initialEvents[initialEvents.length - 1]?.id ?? current.controlCarrierLastObservedEventId,
            controlCarrierLastObservedSource: "initial_backfill",
            startupObservedBackfill: true,
          }));
        } catch {
          syncStateWithReplayWarning();
        }
      }
      setInitialControlBackfillComplete(true);

      const maybeApprove = async () => {
        try {
          const approval = await service.maybeAutoApproveRoundOpen({
            coordinatorNsec: keypair.nsec,
          });
          if (approval) {
            syncState();
            setPublishStatus("Organiser round-open approval sent.");
          }
        } catch {
          setPublishStatus("Organiser round-open approval failed.");
        } finally {
          setAutoApprovalComplete(true);
        }
      };

      const backfillEvents = async () => {
        if (cancelled || backfillInFlight) {
          return;
        }

        backfillInFlight = true;

        try {
          updateStartupDiagnostics((current) => ({
            controlCarrierFetchAttemptCount: current.controlCarrierFetchAttemptCount + 1,
            controlCarrierFetchLastAt: new Date().toISOString(),
            controlCarrierFetchLastError: null,
          }));
          const events = await runStartupBackfill({
            since: startupDiagnosticsRef.current.startupPublishEventCreatedAt ?? startupSinceSeconds,
            runDiagnosticFallback: true,
          });
          updateStartupDiagnostics((current) => {
            const next = {
              ...current,
              controlCarrierFetchLastCount: events.length,
              controlCarrierFetchLastError: null,
              startupObservedBackfill: current.startupObservedBackfill || events.length > 0,
            } satisfies CoordinatorStartupDiagnostics;
            return {
              ...next,
              ...reconcileStartupRelayDiagnostics(next),
            };
          });

          if (cancelled || !coordinatorControlServiceRef.current) {
            return;
          }

          if (events.length > 0) {
            try {
              coordinatorControlServiceRef.current.ingestCoordinatorEvents(events);
              syncState();
              updateStartupDiagnostics((current) => ({
                controlCarrierSubscriptionObservedCount: current.controlCarrierSubscriptionObservedCount + events.length,
                controlCarrierSubscriptionLastObservedAt: new Date().toISOString(),
                controlCarrierLastObservedEventId: events[events.length - 1]?.id ?? current.controlCarrierLastObservedEventId,
                controlCarrierLastObservedSource: "periodic_backfill",
                startupObservedBackfill: true,
              }));
            } catch {
              syncStateWithReplayWarning();
            }
          }

          await maybeApprove();
        } catch (error) {
          updateStartupDiagnostics({
            controlCarrierFetchLastCount: 0,
            controlCarrierFetchLastError: error instanceof Error ? error.message : String(error),
          });
        } finally {
          backfillInFlight = false;
        }
      };

      await maybeApprove();
      backfillHandle = window.setInterval(() => {
        void backfillEvents();
      }, SIMPLE_COORDINATOR_CONTROL_BACKFILL_INTERVAL_MS);

      recordStartupReadFilter("startupLiveFilter", "kind_election_group", {
        since: startupSinceSeconds,
      });
      const unsubscribe = subscribeCoordinatorControl({
        electionId: coordinatorElectionId,
        coordinatorHexPubkeys: coordinatorHexRoster,
        mode: "kind_election_group",
        since: startupSinceSeconds,
        onEvents: (events) => {
          if (!coordinatorControlServiceRef.current) {
            return;
          }

          if (events.length > 0) {
            updateStartupDiagnostics((current) => {
              const next = {
                ...current,
                controlCarrierSubscriptionObservedCount: current.controlCarrierSubscriptionObservedCount + events.length,
                controlCarrierSubscriptionLastObservedAt: new Date().toISOString(),
                controlCarrierLastObservedEventId: events[events.length - 1]?.id ?? current.controlCarrierLastObservedEventId,
                controlCarrierLastObservedSource: "subscription",
                startupObservedLive: true,
              } satisfies CoordinatorStartupDiagnostics;
              return {
                ...next,
                ...reconcileStartupRelayDiagnostics(next),
              };
            });
          }

          try {
            coordinatorControlServiceRef.current.ingestCoordinatorEvents(events);
            syncState();
          } catch {
            syncStateWithReplayWarning();
          }
          void maybeApprove();
        },
      });

      cleanup = () => {
        unsubscribe();
        if (backfillHandle !== null) {
          window.clearInterval(backfillHandle);
          backfillHandle = null;
        }
      };
    }

    void setupCoordinatorControl();

    return () => {
      cancelled = true;
      cleanup();
    };
  }, [
    coordinatorElectionId,
    coordinatorHexRosterSignature,
    coordinatorRuntimeEngineKind,
    identityReady,
    isLeadCoordinator,
    leadCoordinatorHexPubkey,
    localCoordinatorHexPubkey,
    singleCoordinatorMode,
    keypair?.npub,
    keypair?.nsec,
  ]);

  useEffect(() => {
    if (isLeadCoordinator || !keypair?.nsec) {
      return;
    }

    return subscribeSimpleCoordinatorMlsWelcomes({
      coordinatorNsec: keypair.nsec,
      onWelcomes: (welcomes) => {
        const service = coordinatorControlServiceRef.current;
        if (!service || service.getEngineStatus().engine_kind !== "open_mls") {
          return;
        }

        for (const welcome of welcomes) {
          if (
            welcome.electionId !== coordinatorElectionId
            || welcome.leadCoordinatorNpub !== leadCoordinatorNpub.trim()
            || seenMlsWelcomeIdsRef.current.has(welcome.id)
          ) {
            continue;
          }

          seenMlsWelcomeIdsRef.current.add(welcome.id);
          updateStartupDiagnostics((current) => ({
            mlsWelcomeObservedCount: current.mlsWelcomeObservedCount + 1,
            mlsWelcomeLastObservedAt: new Date().toISOString(),
          }));
          try {
            updateStartupDiagnostics((current) => ({
              mlsJoinAttemptCount: current.mlsJoinAttemptCount + 1,
              mlsJoinLastAttemptAt: new Date().toISOString(),
            }));
            const joined = service.joinSupervisoryGroup(welcome.welcomeBundle);
            if (joined) {
              updateStartupDiagnostics({
                mlsJoinLastResult: "joined",
                mlsJoinResolvedAt: startupDiagnosticsRef.current.mlsJoinResolvedAt ?? new Date().toISOString(),
              });
              setCoordinatorControlCache(service.snapshot());
              setCoordinatorControlView(service.getState());
              setCoordinatorControlStateLabel(
                formatCoordinatorControlStateLabel(service.getState(), service.getEngineStatus()),
              );
              setRegistrationStatus("Organiser MLS join completed.");

              void (async () => {
                try {
                  updateStartupDiagnostics((current) => ({
                    controlCarrierFetchAttemptCount: current.controlCarrierFetchAttemptCount + 1,
                    controlCarrierFetchLastAt: new Date().toISOString(),
                    controlCarrierFetchLastError: null,
                  }));
                  const startupReadRelays = normalizeRelaysRust([...SIMPLE_PUBLIC_RELAYS]).slice(0, 3);
                  updateStartupDiagnostics((current) => {
                    const next = {
                      ...current,
                      startupBackfillFilter: {
                        mode: "kind_election_group",
                        relays: startupReadRelays,
                        kinds: [SIMPLE_COORDINATOR_CONTROL_KIND],
                        tags: ["election", "group"],
                        since: startupDiagnosticsRef.current.startupPublishEventCreatedAt ?? Math.floor(Date.now() / 1000) - 900,
                        until: null,
                        limit: SIMPLE_COORDINATOR_STARTUP_BACKFILL_LIMIT,
                        startedAt: new Date().toISOString(),
                      },
                      startupReadBackfillRelays: startupReadRelays,
                    } as CoordinatorStartupDiagnostics;
                    return {
                      ...next,
                      ...reconcileStartupRelayDiagnostics(next),
                    };
                  });
                  const events = await fetchCoordinatorControlEvents({
                    electionId: coordinatorElectionId,
                    coordinatorHexPubkeys: coordinatorHexRoster,
                    mode: "kind_election_group",
                    limit: SIMPLE_COORDINATOR_STARTUP_BACKFILL_LIMIT,
                    since: startupDiagnosticsRef.current.startupPublishEventCreatedAt
                      ?? Math.floor(Date.now() / 1000) - 900,
                  });
                  updateStartupDiagnostics((current) => {
                    const next = {
                      ...current,
                      controlCarrierFetchLastCount: events.length,
                      controlCarrierFetchLastError: null,
                      startupObservedBackfill: current.startupObservedBackfill || events.length > 0,
                    } satisfies CoordinatorStartupDiagnostics;
                    return {
                      ...next,
                      ...reconcileStartupRelayDiagnostics(next),
                    };
                  });
                  if (events.length > 0) {
                    service.ingestCoordinatorEvents(events);
                    updateStartupDiagnostics((current) => {
                      const next = {
                        ...current,
                        controlCarrierSubscriptionObservedCount: current.controlCarrierSubscriptionObservedCount + events.length,
                        controlCarrierSubscriptionLastObservedAt: new Date().toISOString(),
                        controlCarrierLastObservedEventId: events[events.length - 1]?.id ?? current.controlCarrierLastObservedEventId,
                        controlCarrierLastObservedSource: "post_join_backfill",
                        startupObservedBackfill: true,
                      } satisfies CoordinatorStartupDiagnostics;
                      return {
                        ...next,
                        ...reconcileStartupRelayDiagnostics(next),
                      };
                    });
                  }
                  const approval = await service.maybeAutoApproveRoundOpen({
                    coordinatorNsec: keypair.nsec,
                  });
                  setCoordinatorControlCache(service.snapshot());
                  setCoordinatorControlView(service.getState());
                  setCoordinatorControlStateLabel(
                    formatCoordinatorControlStateLabel(service.getState(), service.getEngineStatus()),
                  );
                  if (approval) {
                    setPublishStatus("Organiser round-open approval sent.");
                  }

                  const coordinatorSecretKey = decodeNsec(keypair?.nsec ?? "");
                  const coordinatorNpub = keypair?.npub ?? "";
                  if (
                    coordinatorSecretKey
                    && coordinatorNpub
                    && !sentMlsWelcomeAckIdsRef.current.has(welcome.dmEventId)
                  ) {
                    sentMlsWelcomeAckIdsRef.current.add(welcome.dmEventId);
                    try {
                      await sendSimpleDmAcknowledgement({
                        senderSecretKey: coordinatorSecretKey,
                        recipientNpub: welcome.leadCoordinatorNpub,
                        actorNpub: coordinatorNpub,
                        ackedAction: "simple_mls_welcome",
                        ackedEventId: welcome.dmEventId,
                      });
                      setWelcomeAckSent(true);
                    } catch {
                      sentMlsWelcomeAckIdsRef.current.delete(welcome.dmEventId);
                    }
                  }
                } catch {
                  updateStartupDiagnostics({
                    controlCarrierFetchLastCount: 0,
                    controlCarrierFetchLastError: "post_join_control_backfill_failed",
                  });
                  setCoordinatorControlStateLabel("Waiting for organiser-control replay.");
                }
              })();
            } else {
              updateStartupDiagnostics({
                mlsJoinLastResult: "not_joined",
              });
            }
          } catch {
            updateStartupDiagnostics({
              mlsJoinLastResult: "failed",
            });
            seenMlsWelcomeIdsRef.current.delete(welcome.id);
          }
        }
      },
    });
  }, [coordinatorElectionId, isLeadCoordinator, keypair?.npub, keypair?.nsec, leadCoordinatorNpub]);

  useEffect(() => {
    if (!pendingRoundOpenAttemptRef.current || !isLeadCoordinator || roundBroadcastInFlightRef.current) {
      return;
    }

    const service = coordinatorControlServiceRef.current;
    if (!service) {
      return;
    }

    const status = service.getEngineStatus();
    if (status.engine_kind !== "open_mls") {
      return;
    }

    if (!status.group_ready || getOutstandingMlsWelcomeAckNpubs().length > 0) {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      if (!pendingRoundOpenAttemptRef.current || roundBroadcastInFlightRef.current) {
        return;
      }

      const latestService = coordinatorControlServiceRef.current;
      if (!latestService) {
        return;
      }

      const latestStatus = latestService.getEngineStatus();
      if (latestStatus.engine_kind !== "open_mls" || !latestStatus.group_ready) {
        return;
      }

      if (getOutstandingMlsWelcomeAckNpubs().length > 0) {
        return;
      }

      pendingRoundOpenAttemptRef.current = false;
      void broadcastQuestion();
    }, SIMPLE_COORDINATOR_ROUND_OPEN_POST_WELCOME_GRACE_MS);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [
    dmAcknowledgements,
    isLeadCoordinator,
    questionPrompt,
    questionThresholdN,
    questionThresholdT,
    subCoordinators,
  ]);

  useEffect(() => {
    if (!isLeadCoordinator || roundBroadcastInFlightRef.current) {
      return;
    }

    const service = coordinatorControlServiceRef.current;
    const latestRound = coordinatorControlView?.latest_round ?? null;
    if (!service || !latestRound || latestRound.phase !== "open_proposed") {
      return;
    }

    if (
      !latestRound.prompt
      || latestRound.threshold_t == null
      || latestRound.threshold_n == null
      || latestRound.missing_open_committers.length === 0
    ) {
      return;
    }

    const retryKey = latestRound.round_id;
    const attemptCount = roundOpenRetryAttemptsRef.current[retryKey] ?? 0;
    if (attemptCount >= SIMPLE_COORDINATOR_ROUND_OPEN_RETRY_MAX_ATTEMPTS) {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      const latestService = coordinatorControlServiceRef.current;
      const currentRound = latestService?.getState().latest_round ?? null;
      if (
        !latestService
        || !currentRound
        || currentRound.round_id !== retryKey
        || currentRound.phase !== "open_proposed"
        || currentRound.missing_open_committers.length === 0
        || !currentRound.prompt
        || currentRound.threshold_t == null
        || currentRound.threshold_n == null
        || !keypair?.nsec
      ) {
        return;
      }

      roundOpenRetryAttemptsRef.current[retryKey] = attemptCount + 1;
      const localPubkey = localCoordinatorHexPubkey;
      const localCommitMissing = Boolean(
        localPubkey && currentRound.missing_open_committers.includes(localPubkey),
      );

      if (localCommitMissing) {
        setPublishStatus(
          `Retrying round-open commit (${attemptCount + 1}/${SIMPLE_COORDINATOR_ROUND_OPEN_RETRY_MAX_ATTEMPTS})...`,
        );

        void latestService.maybeAutoApproveRoundOpen({
          coordinatorNsec: keypair.nsec,
        }).then((approval) => {
          setCoordinatorControlCache(latestService.snapshot());
          setCoordinatorControlView(latestService.getState());
          setCoordinatorControlStateLabel(
            formatCoordinatorControlStateLabel(
              latestService.getState(),
              coordinatorControlServiceRef.current?.getEngineStatus() ?? null,
            ),
          );
          if (approval) {
            setPublishStatus("Organiser round-open approval sent.");
          } else {
            setPublishStatus("Round-open commit retry had nothing to send.");
          }
        }).catch(() => {
          setPublishStatus("Round-open retry failed.");
        });
        return;
      }

      setPublishStatus(
        `Retrying round-open proposal (${attemptCount + 1}/${SIMPLE_COORDINATOR_ROUND_OPEN_RETRY_MAX_ATTEMPTS})...`,
      );

      void latestService.publishRoundOpenFlow({
        coordinatorNsec: keypair.nsec,
        roundId: currentRound.round_id,
        prompt: currentRound.prompt,
        thresholdT: currentRound.threshold_t,
        thresholdN: currentRound.threshold_n,
        roster: coordinatorHexRoster,
      }).then((result) => {
        setCoordinatorControlCache(latestService.snapshot());
        setCoordinatorControlView(result.state);
        setCoordinatorControlStateLabel(
          formatCoordinatorControlStateLabel(
            result.state,
            coordinatorControlServiceRef.current?.getEngineStatus() ?? null,
          ),
        );
        setPublishStatus(
          result.state.latest_round?.phase === "open"
            ? "Organiser round open agreed. Broadcasting vote..."
            : "Round-open proposal resent. Waiting for organiser approvals.",
        );
      }).catch(() => {
        setPublishStatus("Round-open retry failed.");
      });
    }, SIMPLE_COORDINATOR_ROUND_OPEN_RETRY_DELAY_MS);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [
    coordinatorControlView,
    coordinatorHexRoster,
    isLeadCoordinator,
    keypair?.nsec,
    localCoordinatorHexPubkey,
  ]);

  useEffect(() => {
    let cancelled = false;

    async function replayProtocolState() {
      if (!identityReady || !keypair?.npub) {
        protocolStateServiceRef.current = null;
        setDerivedProtocolState(null);
        setDerivedPublicRounds([]);
        return;
      }

      const service = protocolStateServiceRef.current ?? await ProtocolStateService.create({
        electionId: SIMPLE_PUBLIC_ELECTION_ID,
        snapshot: protocolStateCache,
      });
      protocolStateServiceRef.current = service;

      const replay = service.replayPublicState({
        electionId: SIMPLE_PUBLIC_ELECTION_ID,
        authorPubkey: keypair.npub,
        rounds: publishedVotes,
        votes: submittedVotes,
      });
      const nextCache = service.snapshot();

      if (cancelled) {
        return;
      }

      setDerivedProtocolState(replay.derivedState);
      setDerivedPublicRounds(replay.roundSessions);
      setProtocolStateCache(nextCache);
    }

    void replayProtocolState();

    return () => {
      cancelled = true;
    };
  }, [identityReady, keypair?.npub, publishedVotes, submittedVotes]);

  useEffect(() => {
    const coordinatorNsec = keypair?.nsec ?? "";

    if (!coordinatorNsec) {
      setFollowers([]);
      return;
    }

    setFollowers([]);

    return subscribeSimpleCoordinatorFollowers({
      coordinatorNsec,
      onFollowers: (nextFollowers) => {
        setFollowers((current) => mergeSimpleFollowersRust(current, nextFollowers));
      },
    });
  }, [keypair?.nsec]);

  useEffect(() => {
    if (!isLeadCoordinator || !keypair?.nsec || !coordinatorControlView?.latest_round) {
      return;
    }

    const latestRound = coordinatorControlView.latest_round;
    if (latestRound.phase !== "open") {
      return;
    }

    if (!latestRound.prompt || latestRound.threshold_t == null || latestRound.threshold_n == null) {
      return;
    }

    const authorizedCoordinatorNpubs = latestRound.coordinator_roster.flatMap((pubkey) => {
      try {
        return [nip19.npubEncode(pubkey)];
      } catch {
        return [];
      }
    });

    if (publishedVotes.some((vote) => vote.votingId === latestRound.round_id)) {
      return;
    }

    if (roundBroadcastInFlightRef.current === latestRound.round_id) {
      return;
    }

    roundBroadcastInFlightRef.current = latestRound.round_id;
    setPublishStatus("Organiser round open agreed. Broadcasting vote...");

    void publishSimpleLiveVote({
      coordinatorNsec: keypair.nsec,
      prompt: latestRound.prompt,
      votingId: latestRound.round_id,
      thresholdT: latestRound.threshold_t,
      thresholdN: latestRound.threshold_n,
      authorizedCoordinatorNpubs,
    }).then((result) => {
      setPublishedVotes((current) => {
        const nextVote = {
          votingId: result.votingId,
          prompt: latestRound.prompt ?? "",
          coordinatorNpub: result.coordinatorNpub,
          createdAt: result.createdAt,
          thresholdT: latestRound.threshold_t ?? undefined,
          thresholdN: latestRound.threshold_n ?? undefined,
          authorizedCoordinatorNpubs,
          eventId: result.eventId,
        };
        return [nextVote, ...current.filter((vote) => vote.votingId !== nextVote.votingId)];
      });
      setSelectedVotingId(result.votingId);
      setSelectedSubmittedVotingId(result.votingId);
      setPublishStatus(result.successes > 0 ? "Vote broadcast." : "Vote broadcast failed.");
      roundBroadcastInFlightRef.current = null;
    }).catch(() => {
      setPublishStatus("Vote broadcast failed.");
      roundBroadcastInFlightRef.current = null;
    });
  }, [coordinatorControlView, isLeadCoordinator, keypair?.nsec, publishedVotes]);

  useEffect(() => {
    const actorNsec = keypair?.nsec ?? "";

    if (!actorNsec) {
      setDmAcknowledgements([]);
      return;
    }

    setDmAcknowledgements([]);

    return subscribeSimpleDmAcknowledgements({
      actorNsec,
      onAcknowledgements: (nextAcknowledgements) => {
        setDmAcknowledgements(nextAcknowledgements);
      },
    });
  }, [keypair?.nsec]);

  useEffect(() => {
    const leadCoordinatorNsec = keypair?.nsec ?? "";

    if (!leadCoordinatorNsec || !isLeadCoordinator) {
      setSubCoordinators([]);
      return;
    }

    setSubCoordinators([]);

    return subscribeSimpleSubCoordinatorApplications({
      leadCoordinatorNsec,
      onApplications: (nextApplications) => {
        setSubCoordinators(nextApplications);
      },
    });
  }, [isLeadCoordinator, keypair?.nsec]);

  useEffect(() => {
    const coordinatorNsec = keypair?.nsec ?? "";

    if (!coordinatorNsec || isLeadCoordinator || !leadCoordinatorNpub.trim()) {
      return;
    }

    return subscribeSimpleCoordinatorShareAssignments({
      coordinatorNsec,
      onAssignments: (nextAssignments) => {
        const activeLeadCoordinatorNpub = leadCoordinatorNpub.trim();
        if (!activeLeadCoordinatorNpub) {
          return;
        }

        const latestAssignment = nextAssignments.find((assignment) => (
          assignment.leadCoordinatorNpub === activeLeadCoordinatorNpub
          && assignment.coordinatorNpub === (keypair?.npub ?? "")
        ));

        if (!latestAssignment) {
          return;
        }

        setQuestionShareIndex(String(latestAssignment.shareIndex));
        if (latestAssignment.thresholdN && latestAssignment.thresholdN > 0) {
          setQuestionThresholdN(String(latestAssignment.thresholdN));
        }
        setRegistrationStatus(null);
        setAssignmentStatus(`Assigned share index ${latestAssignment.shareIndex} by the lead organiser.`);

        if (!latestAssignment.dmEventId || sentAssignmentAckIdsRef.current.has(latestAssignment.dmEventId)) {
          return;
        }

        const coordinatorSecretKey = decodeNsec(coordinatorNsec);

        if (!coordinatorSecretKey || !keypair?.npub) {
          return;
        }

        sentAssignmentAckIdsRef.current.add(latestAssignment.dmEventId);
        void sendSimpleDmAcknowledgement({
          senderSecretKey: coordinatorSecretKey,
          recipientNpub: latestAssignment.leadCoordinatorNpub,
          actorNpub: keypair.npub,
          ackedAction: "simple_share_assignment",
          ackedEventId: latestAssignment.dmEventId,
        }).catch(() => {
          sentAssignmentAckIdsRef.current.delete(latestAssignment.dmEventId);
        });
      },
    });
  }, [coordinatorId, isLeadCoordinator, keypair?.nsec, keypair?.npub, leadCoordinatorNpub]);

  useEffect(() => {
    const npub = activeCoordinatorNpub;

    if (!npub) {
      setCoordinatorId("pending");
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent(SIMPLE_IDENTITY_UPDATED_EVENT, {
          detail: { role: "coordinator", npub: "", nsec: "" },
        }));
      }
      return;
    }

    setCoordinatorId(deriveActorDisplayId(npub));
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(SIMPLE_IDENTITY_UPDATED_EVENT, {
        detail: { role: "coordinator", npub, nsec: keypair?.nsec?.trim() ?? "" },
      }));
    }
  }, [activeCoordinatorNpub, keypair?.nsec]);

  useEffect(() => {
    if (isLeadCoordinator) {
      setQuestionShareIndex("1");
    }
  }, [isLeadCoordinator, leadCoordinatorNpub]);

  useEffect(() => {
    if (!isLeadCoordinator) {
      return;
    }

    setQuestionThresholdN(String(availableCoordinatorCount));
  }, [availableCoordinatorCount, isLeadCoordinator]);

  useEffect(() => {
    if (!isLeadCoordinator) {
      return;
    }

    setQuestionThresholdT((current) => {
      const parsed = Number.parseInt(current, 10);
      const nextValue = Number.isFinite(parsed)
        ? Math.min(Math.max(parsed, 1), maxThresholdT)
        : maxThresholdT;
      return String(nextValue);
    });
  }, [availableCoordinatorCount, isLeadCoordinator, questionThresholdN]);

  useEffect(() => {
    const coordinatorNpub = keypair?.npub ?? "";
    const activeRound = selectedPublishedVote;

    if (isCourseFeedbackMode) {
      return;
    }

    if (!coordinatorNpub || !activeRound || !activeRound.authorizedCoordinatorNpubs.includes(coordinatorNpub)) {
      return;
    }

    if (roundBlindPrivateKeys[activeRound.votingId]) {
      return;
    }

    let cancelled = false;
    void generateSimpleBlindKeyPair().then((nextBlindKey) => {
      if (!cancelled) {
        setRoundBlindPrivateKeys((current) => ({
          ...current,
          [activeRound.votingId]: nextBlindKey,
        }));
      }
    }).catch(() => {
      if (!cancelled) {
        setPublishStatus("Blind signing key generation failed.");
      }
    });

    return () => {
      cancelled = true;
    };
  }, [isCourseFeedbackMode, keypair?.npub, roundBlindPrivateKeys, selectedPublishedVote]);

  useEffect(() => {
    const coordinatorNsec = keypair?.nsec ?? "";
    const coordinatorNpub = keypair?.npub ?? "";
    const activeRound = selectedPublishedVote;

    if (isCourseFeedbackMode) {
      return;
    }

    if (
      !coordinatorNsec
      || !coordinatorNpub
      || !activeRound
      || !activeRound.authorizedCoordinatorNpubs.includes(coordinatorNpub)
    ) {
      return;
    }

    const blindPrivateKey = roundBlindPrivateKeys[activeRound.votingId];
    if (!blindPrivateKey) {
      return;
    }

    let cancelled = false;
    void publishBlindKeyForRound({
      votingId: activeRound.votingId,
      blindPrivateKey,
    }).catch(() => {
      if (!cancelled) {
        setPublishStatus("Blind signing key announcement failed.");
      }
    });

    return () => {
      cancelled = true;
    };
  }, [isCourseFeedbackMode, keypair?.npub, keypair?.nsec, publishedVotes, roundBlindKeyAnnouncements, roundBlindPrivateKeys, selectedPublishedVote]);

  useEffect(() => {
    const coordinatorNsec = keypair?.nsec ?? "";
    if (!coordinatorNsec) {
      setPendingRequests([]);
      return;
    }

    if (isCourseFeedbackMode) {
      setPendingRequests([]);
      return;
    }

    setPendingRequests([]);

    return subscribeSimpleShardRequests({
      coordinatorNsec,
      onRequests: (nextRequests) => {
        setPendingRequests(nextRequests);
      },
    });
  }, [isCourseFeedbackMode, keypair?.nsec]);

  useEffect(() => {
    if (!activeBlindKeyAnnouncement) {
      return;
    }
    updateBlindKeyDiagnostics({
      blindKeyObservedBackLocally: true,
      blindKeyEventId: activeBlindKeyAnnouncement.event.id,
    });
  }, [activeBlindKeyAnnouncement]);

  useEffect(() => {
    const coordinatorSecretKey = decodeNsec(keypair?.nsec ?? "");
    const coordinatorNpub = keypair?.npub ?? "";

    if (!coordinatorSecretKey || !coordinatorNpub) {
      return;
    }

    const coordinatorRoster = isLeadCoordinator
      ? sortCoordinatorRoster([
          coordinatorNpub,
          ...subCoordinators.map((application) => application.coordinatorNpub),
        ])
      : [];

    for (const follower of followers) {
      if (!follower.dmEventId) {
        continue;
      }

      const rosterSignature = isLeadCoordinator
        ? `follow:${coordinatorRoster.join("|")}`
        : "follow";
      if (sentFollowAckStateRef.current[follower.dmEventId] === rosterSignature) {
        continue;
      }

      sentFollowAckStateRef.current[follower.dmEventId] = rosterSignature;
      void sendSimpleDmAcknowledgement({
        senderSecretKey: coordinatorSecretKey,
        recipientNpub: follower.voterNpub,
        actorNpub: coordinatorNpub,
        ackedAction: "simple_coordinator_follow",
        ackedEventId: follower.dmEventId,
        coordinatorNpubs: isLeadCoordinator ? coordinatorRoster : undefined,
        votingId: follower.votingId,
      }).catch(() => {
        delete sentFollowAckStateRef.current[follower.dmEventId];
      });
    }
  }, [followers, isLeadCoordinator, keypair?.nsec, keypair?.npub, subCoordinators]);

  useEffect(() => {
    const coordinatorSecretKey = decodeNsec(keypair?.nsec ?? "");
    const coordinatorNpub = keypair?.npub ?? "";

    if (!isLeadCoordinator || !coordinatorSecretKey || !coordinatorNpub || followers.length === 0) {
      return;
    }

    const coordinatorRoster = sortCoordinatorRoster([
      coordinatorNpub,
      ...subCoordinators.map((application) => application.coordinatorNpub),
    ]);
    const publishableQuestionnaireId =
      questionnaireRosterAnnouncement.questionnaireId.trim()
      && (
        questionnaireRosterAnnouncement.state === "open"
        || questionnaireRosterAnnouncement.state === "published"
      )
        ? questionnaireRosterAnnouncement.questionnaireId.trim()
        : "";
    const publishableQuestionnaireState = publishableQuestionnaireId
      ? questionnaireRosterAnnouncement.state
      : null;
    const rosterSignature = [
      coordinatorRoster.join("|"),
      publishableQuestionnaireId,
      publishableQuestionnaireState ?? "",
    ].join("|");

    for (const follower of followers) {
      if (sentRosterStateRef.current[follower.voterNpub] === rosterSignature) {
        continue;
      }

      sentRosterStateRef.current[follower.voterNpub] = rosterSignature;
      void sendSimpleCoordinatorRoster({
        leadCoordinatorSecretKey: coordinatorSecretKey,
        recipientNpub: follower.voterNpub,
        leadCoordinatorNpub: coordinatorNpub,
        coordinatorNpubs: coordinatorRoster,
        questionnaireId: publishableQuestionnaireId || undefined,
        questionnaireState: publishableQuestionnaireState ?? undefined,
      }).catch(() => {
        delete sentRosterStateRef.current[follower.voterNpub];
      });
    }
  }, [followers, isLeadCoordinator, keypair?.nsec, keypair?.npub, questionnaireRosterAnnouncement, subCoordinators]);

  useEffect(() => {
    const coordinatorSecretKey = decodeNsec(keypair?.nsec ?? "");
    const coordinatorNpub = keypair?.npub ?? "";

    if (!coordinatorSecretKey || !coordinatorNpub) {
      return;
    }

    for (const request of pendingRequests) {
      if (!request.dmEventId || sentRequestAckIdsRef.current.has(request.dmEventId)) {
        continue;
      }

      sentRequestAckIdsRef.current.add(request.dmEventId);
      void sendSimpleDmAcknowledgement({
        senderSecretKey: coordinatorSecretKey,
        recipientNpub: request.replyNpub,
        actorNpub: coordinatorNpub,
        ackedAction: "simple_shard_request",
        ackedEventId: request.dmEventId,
        votingId: request.votingId,
        requestId: request.blindRequest.requestId,
      }).catch(() => {
        sentRequestAckIdsRef.current.delete(request.dmEventId);
      });
    }
  }, [coordinatorId, keypair?.nsec, keypair?.npub, pendingRequests]);

  useEffect(() => {
    const coordinatorSecretKey = decodeNsec(keypair?.nsec ?? "");
    const coordinatorNpub = keypair?.npub ?? "";

    if (!isLeadCoordinator || !coordinatorSecretKey || !coordinatorNpub) {
      return;
    }

    for (const application of subCoordinators) {
      if (!application.dmEventId || sentSubCoordinatorAckIdsRef.current.has(application.dmEventId)) {
        continue;
      }

      sentSubCoordinatorAckIdsRef.current.add(application.dmEventId);
      void sendSimpleDmAcknowledgement({
        senderSecretKey: coordinatorSecretKey,
        recipientNpub: application.coordinatorNpub,
        actorNpub: coordinatorNpub,
        ackedAction: "simple_subcoordinator_join",
        ackedEventId: application.dmEventId,
      }).catch(() => {
        sentSubCoordinatorAckIdsRef.current.delete(application.dmEventId);
      });
    }
  }, [coordinatorId, isLeadCoordinator, keypair?.nsec, keypair?.npub, subCoordinators]);

  useEffect(() => {
    if (!liveVoteSourceNpub) {
      setPublishedVotes([]);
      return;
    }

    if (isCourseFeedbackMode) {
      setPublishedVotes([]);
      return;
    }

    setPublishedVotes([]);

    return subscribeSimpleLiveVotes({
      coordinatorNpub: liveVoteSourceNpub,
      onSessions: (nextVotes) => {
        setPublishedVotes(
          nextVotes
            .map((vote) => normalizeLiveVoteSession(vote))
            .filter((vote): vote is SimpleLiveVoteSession => vote !== null),
        );
      },
    });
  }, [isCourseFeedbackMode, liveVoteSourceNpub]);

  useEffect(() => {
    if (!visiblePublishedVotes.length) {
      setSelectedVotingId("");
      setSelectedSubmittedVotingId('');
      return;
    }

    if (!isLeadCoordinator) {
      setSelectedVotingId(visiblePublishedVotes[0].votingId);
    } else {
      setSelectedVotingId((current) =>
        visiblePublishedVotes.some((vote) => vote.votingId === current)
          ? current
          : visiblePublishedVotes[0].votingId,
      );
    }

    setSelectedSubmittedVotingId((current) =>
      visiblePublishedVotes.some((vote) => vote.votingId === current)
        ? current
        : visiblePublishedVotes[0].votingId,
    );
  }, [isLeadCoordinator, visiblePublishedVotes]);

  useEffect(() => {
    const votingId = selectedSubmittedVote?.votingId ?? '';

    if (!votingId) {
      setSubmittedVotes([]);
      return;
    }

    if (isCourseFeedbackMode) {
      setSubmittedVotes([]);
      return;
    }

    setSubmittedVotes([]);

    return subscribeSimpleSubmittedVotes({
      votingId,
      onVotes: (nextVotes) => {
        setSubmittedVotes(nextVotes);
      },
    });
  }, [isCourseFeedbackMode, selectedSubmittedVote?.votingId]);

  function refreshIdentity() {
    let nextQuestionnaireId = "";
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(GATEWAY_SIGNER_NPUB_STORAGE_KEY);
      nextQuestionnaireId = resetStoredQuestionnaireDraftId();
    }
    setSignerNpub("");
    setSignerStatus(null);
    identityHydrationEpochRef.current += 1;
    const nextKeypair = createSimpleCoordinatorKeypair();
    void saveSimpleActorState({
      role: "coordinator",
      keypair: nextKeypair,
      updatedAt: new Date().toISOString(),
    }, storagePassphrase ? { passphrase: storagePassphrase } : undefined);
    setKeypair(nextKeypair);
    setIdentityStatus(null);
    setBackupStatus(null);
    setLeadCoordinatorNpub("");
    setFollowers([]);
    setSubCoordinators([]);
    setTicketDeliveries({});
    setAutoSendFollowers({});
    setPendingRequests([]);
    setDmAcknowledgements([]);
    setRegistrationStatus(null);
    setAssignmentStatus(null);
    setQuestionPrompt("Should the proposal pass?");
    setQuestionThresholdT("1");
    setQuestionThresholdN("1");
    setQuestionShareIndex("1");
    setRoundBlindPrivateKeys({});
    setRoundBlindKeyAnnouncements({});
    setPublishStatus(null);
    setCoordinatorControlCache(null);
    setCoordinatorControlView(null);
    setCoordinatorControlStateLabel(null);
    setShareAssignmentsInFlight(false);
    setLastSuccessfulShareAssignmentSignature('');
    setPublishedVotes([]);
    setSelectedVotingId("");
    setSelectedSubmittedVotingId('');
    setSubmittedVotes([]);
    setNewRoundMode(false);
    setDraftQuestionnaireId(nextQuestionnaireId);
    setQuestionnaireRosterAnnouncement({ questionnaireId: "", state: null });
    setQuestionnaireReadinessItems(DEFAULT_QUESTIONNAIRE_READINESS_ITEMS);
    setQuestionnairePrimaryPublishAction(null);
    setActiveReadinessItemId("basics");
    setSelectedActiveWorkerDelegation(null);
    setActiveTab("configure");
    sentFollowAckStateRef.current = {};
    sentRosterStateRef.current = {};
    sentRequestAckIdsRef.current.clear();
    sentSubCoordinatorAckIdsRef.current.clear();
    sentAssignmentAckIdsRef.current.clear();
    autoShareAssignmentAttemptRef.current = '';
    coordinatorControlServiceRef.current = null;
    blindKeyDiagnosticsRef.current = createBlindKeyDiagnostics();
    roundBroadcastInFlightRef.current = null;
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(QUESTIONNAIRE_ID_RESET_EVENT, {
        detail: { questionnaireId: nextQuestionnaireId },
      }));
    }
  }

  function signOutSignerSession() {
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(GATEWAY_SIGNER_NPUB_STORAGE_KEY);
    }
    setSignerNpub("");
    setSignerStatus(null);
  }

  async function loginWithSigner() {
    try {
      const signer = createSignerService();
      const rawPubkey = await signer.getPublicKey();
      const npub = rawPubkey.startsWith("npub1") ? rawPubkey : nip19.npubEncode(rawPubkey);
      if (typeof window !== "undefined") {
        window.localStorage.setItem(GATEWAY_SIGNER_NPUB_STORAGE_KEY, npub);
      }
      setSignerNpub(npub);
      setSignerStatus("Signer connected.");
    } catch (error) {
      if (error instanceof SignerServiceError) {
        setSignerStatus(error.message);
        return;
      }
      setSignerStatus("Signer login failed.");
    }
  }

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const handleLogin = () => {
      void loginWithSigner();
    };
    const handleSignOut = () => {
      signOutSignerSession();
    };
    const handleNewIdentity = () => {
      refreshIdentity();
    };
    window.addEventListener("auditable-voting:coordinator-login", handleLogin);
    window.addEventListener("auditable-voting:coordinator-signout", handleSignOut);
    window.addEventListener("auditable-voting:coordinator-new", handleNewIdentity);
    return () => {
      window.removeEventListener("auditable-voting:coordinator-login", handleLogin);
      window.removeEventListener("auditable-voting:coordinator-signout", handleSignOut);
      window.removeEventListener("auditable-voting:coordinator-new", handleNewIdentity);
    };
  }, [loginWithSigner, refreshIdentity, signOutSignerSession]);

  async function sharePublicQuestionnaireInvite() {
    if (!publicQuestionnaireInviteUrl) {
      setKnownVoterInviteStatus("Publish or open a questionnaire first.");
      return;
    }
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: publicQuestionnaireInviteShareSubject,
          text: publicQuestionnaireInviteShareText,
          url: publicQuestionnaireInviteUrl,
        });
        setKnownVoterInviteStatus("Invite share opened.");
        return;
      } catch (error) {
        if (typeof DOMException !== "undefined" && error instanceof DOMException && error.name === "AbortError") {
          setKnownVoterInviteStatus("Invite share cancelled.");
          return;
        }
      }
    }

    await tryWriteClipboard(publicQuestionnaireInviteUrl);
    setKnownVoterInviteStatus("");
  }

  async function copyPublicQuestionnaireInviteLink() {
    const copied = await tryWriteClipboard(publicQuestionnaireInviteUrl);
    if (copied) {
      showCopyLabel("public-questionnaire-invite");
    }
    setKnownVoterInviteStatus("");
  }

  async function copyPrivateInviteCodeLink(codeHash: string, copiedLabelKey?: string) {
    const inviteUrl = getPrivateInviteCodeLink(codeHash);
    if (!inviteUrl) {
      setAdmittedVoterStatus("This private link is not available in this page session. Create a new private link if you need another link.");
      return;
    }
    const copied = await tryWriteClipboard(inviteUrl);
    if (copied && copiedLabelKey) {
      showCopyLabel(copiedLabelKey);
    }
    setAdmittedVoterStatus("Private link copied.");
  }

  async function sharePrivateInviteCodeLink(codeHash: string) {
    const inviteUrl = getPrivateInviteCodeLink(codeHash);
    if (!inviteUrl) {
      setAdmittedVoterStatus("This private link is not available in this page session. Create a new private link if you need another link.");
      return;
    }
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: buildQuestionnaireInviteShareSubject({ title: publicQuestionnaireInviteCopy.title }),
          text: buildQuestionnaireInviteShareText({
            title: publicQuestionnaireInviteCopy.title,
            description: publicQuestionnaireInviteCopy.description,
            inviteUrl,
          }),
          url: inviteUrl,
        });
        setAdmittedVoterStatus("Private invite share opened.");
        return;
      } catch (error) {
        if (typeof DOMException !== "undefined" && error instanceof DOMException && error.name === "AbortError") {
          setAdmittedVoterStatus("Private invite share cancelled.");
          return;
        }
      }
    }

    await tryWriteClipboard(inviteUrl);
    setAdmittedVoterStatus("Private link copied.");
  }

  function getPrivateInviteCodeLink(codeHash: string) {
    const inviteUrl = privateInviteLinksByHash[codeHash] ?? "";
    if (!inviteUrl) {
      return "";
    }
    const entry = optionACoordinatorRuntime?.getSnapshot()?.bearerInviteCodes[codeHash] ?? null;
    return setPrivateInviteUrlBallotGroup(
      setPrivateInviteUrlAutoBallot(inviteUrl, true),
      entry?.ballotGroup,
    );
  }

  function normaliseInviteNpubList(values: string[]) {
    return [...new Set(
      values
        .map((value) => normalizeInviteNpubInput(value) ?? "")
        .filter((value) => value.length > 0),
    )];
  }

  function refreshAdmittedVoterRoster(next?: Record<string, AdmittedVoterRecord>) {
    if (!activeCoordinatorNpub.trim()) {
      setAdmittedVoters({});
      return {};
    }
    const roster = next ?? loadAdmittedVoters({ coordinatorNpub: activeCoordinatorNpub });
    setAdmittedVoters(roster);
    return roster;
  }

  function buildQuestionnaireRuntimeForProjection(questionnaireId: string) {
    const electionId = questionnaireId.trim();
    if (!electionId || !activeCoordinatorNpub.trim()) {
      return null;
    }
    const cachedDefinition = readCachedQuestionnaireDefinition(electionId);
    const summary = loadElectionSummary(electionId);
    const runtimeSummary: Partial<ElectionSummary> = {
      title: resolveLocalised(cachedDefinition?.title ?? "", "en") || summary?.title,
      description: resolveLocalised(cachedDefinition?.description ?? "", "en") || summary?.description,
      state: summary?.state ?? "open",
      openedAt: summary?.openedAt ?? (cachedDefinition?.openAt ? new Date(cachedDefinition.openAt * 1000).toISOString() : undefined),
      closedAt: summary?.closedAt ?? (cachedDefinition?.closeAt ? new Date(cachedDefinition.closeAt * 1000).toISOString() : undefined),
      blindSigningPublicKey: cachedDefinition?.blindSigningPublicKey ?? summary?.blindSigningPublicKey,
      questionnaireRelays: cachedDefinition?.questionnaireRelays ?? summary?.questionnaireRelays,
      issueBlindTokensWorker: summary?.issueBlindTokensWorker ?? null,
      protocolVersion: cachedDefinition?.protocolVersion ?? summary?.protocolVersion,
      flowMode: cachedDefinition?.flowMode ?? summary?.flowMode,
      responseMode: cachedDefinition?.responseMode ?? summary?.responseMode,
    };
    if (optionACoordinatorRuntime && electionId === optionAElectionId.trim()) {
      optionACoordinatorRuntime.bootstrapCoordinatorNpub({
        coordinatorNpub: activeCoordinatorNpub,
        summary: runtimeSummary,
        startDmSubscriptions: false,
        recoverSelfState: false,
        publishSelfState: false,
      });
      return {
        runtime: optionACoordinatorRuntime,
        dispose: () => undefined,
      };
    }
    const runtime = new QuestionnaireOptionACoordinatorRuntime(
      optionASigner,
      electionId,
      signerNpub.trim() ? undefined : keypair?.nsec,
    );
    runtime.bootstrapCoordinatorNpub({
      coordinatorNpub: activeCoordinatorNpub,
      summary: runtimeSummary,
      startDmSubscriptions: false,
      recoverSelfState: false,
      publishSelfState: false,
    });
    return {
      runtime,
      dispose: () => runtime.dispose(),
    };
  }

  function credentialsByAdmittedNpub(npubs: string[], voters = admittedVoters) {
    return Object.fromEntries(
      npubs.map((npub) => [npub, voters[npub]?.proxyVoter === true ? 2 : 1] as const),
    ) as Record<string, 1 | 2>;
  }

  function ballotGroupsByAdmittedNpub(npubs: string[], voters = admittedVoters) {
    return Object.fromEntries(
      npubs
        .map((npub) => [npub, normaliseQuestionnaireBallotGroup(voters[npub]?.ballotGroup)] as const)
        .filter((entry): entry is readonly [string, string] => Boolean(entry[1])),
    ) as Record<string, string>;
  }

  function projectNpubsToQuestionnaire(npubs: string[], questionnaireId = optionAElectionId.trim(), voters = admittedVoters) {
    const electionId = questionnaireId.trim();
    const runtimeHandle = buildQuestionnaireRuntimeForProjection(electionId);
    if (!runtimeHandle || npubs.length === 0) {
      return 0;
    }
    try {
      const result = runtimeHandle.runtime.addWhitelistNpubs(npubs, {
        credentialsByNpub: credentialsByAdmittedNpub(npubs, voters),
        ballotGroupsByNpub: ballotGroupsByAdmittedNpub(npubs, voters),
      });
      if (result.addedCount > 0 || result.changed) {
        setKnownVoterInviteRefreshNonce((value) => value + 1);
        if (electionId === optionAElectionId.trim()) {
          void syncActiveWorkerElectionConfig().catch(() => false);
        }
      }
      return result.addedCount;
    } finally {
      runtimeHandle.dispose();
    }
  }

  function projectNpubsToActiveQuestionnaire(npubs: string[], voters = admittedVoters) {
    return projectNpubsToQuestionnaire(npubs, optionAElectionId.trim(), voters);
  }

  async function runParticipantAction(npub: string, label: string, action: () => void | Promise<unknown>) {
    const key = npub.trim();
    if (!key || participantActionInFlightRef.current.has(key)) {
      return;
    }
    participantActionInFlightRef.current.add(key);
    setParticipantActionByNpub((current) => ({ ...current, [key]: label }));
    // Let the disabled in-flight state paint before relay and worker work begins.
    await new Promise<void>((resolve) => globalThis.setTimeout(resolve, 0));
    try {
      await action();
    } finally {
      participantActionInFlightRef.current.delete(key);
      setParticipantActionByNpub((current) => {
        if (!current[key]) {
          return current;
        }
        const next = { ...current };
        delete next[key];
        return next;
      });
    }
  }

  function updateAdmittedVoterDetails(npub: string, patch: { note?: string; proxyVoter?: boolean; ballotGroup?: string | null }) {
    if (!activeCoordinatorNpub.trim()) {
      return;
    }
    const next = updateAdmittedVoter({
      coordinatorNpub: activeCoordinatorNpub,
      npub,
      patch,
    });
    refreshAdmittedVoterRoster(next);
  }

  function updateParticipantBallotGroup(participant: ParticipantDisplayRow, ballotGroup: string | null) {
    const nextBallotGroup = normaliseQuestionnaireBallotGroup(ballotGroup);
    const coordinatorNpub = activeCoordinatorNpub.trim();
    const participantNpub = participant.npub.trim();
    const hasWhitelistEntry = Boolean(optionACoordinatorRuntime?.getSnapshot()?.whitelist?.[participantNpub]);
    const isPendingManualApproval = Boolean(participant.pendingAuthorization && !participant.currentQuestionnaireEntry && !hasWhitelistEntry);
    if (isPendingManualApproval && participantNpub) {
      setPendingParticipantSettingsByNpub((current) => ({
        ...current,
        [participantNpub]: {
          ...current[participantNpub],
          ballotGroup: nextBallotGroup,
        },
      }));
      setKnownVoterInviteRefreshNonce((value) => value + 1);
      return Promise.resolve();
    }
    if (participant.admittedEntry && coordinatorNpub && participantNpub) {
      const next = updateAdmittedVoter({
        coordinatorNpub,
        npub: participantNpub,
        patch: { ballotGroup: nextBallotGroup },
      });
      refreshAdmittedVoterRoster(next);
    }
    if (participant.privateInviteEntry) {
      optionACoordinatorRuntime?.setBearerInviteCodeBallotGroup(participant.privateInviteEntry.codeHash, nextBallotGroup);
    }
    if (optionACoordinatorRuntime && participantNpub) {
      if (hasWhitelistEntry) {
        optionACoordinatorRuntime.setWhitelistBallotGroup(participantNpub, nextBallotGroup);
      }
    }
    setKnownVoterInviteRefreshNonce((value) => value + 1);
    if (!buildActiveWorkerElectionConfigSnapshot()) {
      return Promise.resolve();
    }
    return syncActiveWorkerElectionConfig().then((synced) => {
      if (!synced) {
        setAdmittedVoterStatus("Voter group changed locally, but the audit proxy configuration did not reach a relay. Try again before approving this voter.");
      }
    }).catch(() => {
      setAdmittedVoterStatus("Voter group changed locally, but the audit proxy configuration could not be sent. Try again before approving this voter.");
    });
  }

  function updateParticipantProxyVoter(participant: ParticipantDisplayRow, proxyVoter: boolean) {
    const coordinatorNpub = activeCoordinatorNpub.trim();
    const npub = participant.npub.trim();
    if (!coordinatorNpub || !npub) {
      return;
    }
    const hasWhitelistEntry = Boolean(optionACoordinatorRuntime?.getSnapshot()?.whitelist?.[npub]);
    const isPendingManualApproval = Boolean(participant.pendingAuthorization && !participant.currentQuestionnaireEntry && !hasWhitelistEntry);
    if (isPendingManualApproval) {
      setPendingParticipantSettingsByNpub((current) => ({
        ...current,
        [npub]: {
          ...current[npub],
          proxyVoter,
        },
      }));
      setKnownVoterInviteRefreshNonce((value) => value + 1);
      return;
    }
    setPendingParticipantSettingsByNpub((current) => ({
      ...current,
      [npub]: {
        ...current[npub],
        proxyVoter,
      },
    }));
    let next = admittedVoters;
    if (!next[npub]) {
      next = upsertAdmittedVoters({
        coordinatorNpub,
        npubs: [npub],
        source: "manual",
      }).voters;
    }
    next = updateAdmittedVoter({
      coordinatorNpub,
      npub,
      patch: { proxyVoter },
    });
    refreshAdmittedVoterRoster(next);
    if (optionACoordinatorRuntime && optionAElectionId.trim()) {
      optionACoordinatorRuntime.setWhitelistCredentialsPerVoter(npub, proxyVoter ? 2 : 1);
      setKnownVoterInviteRefreshNonce((value) => value + 1);
      void (async () => {
        try {
          await syncActiveWorkerElectionConfig().catch(() => false);
        } finally {
          setPendingParticipantSettingsByNpub((current) => {
            const pending = current[npub];
            if (!pending || !Object.prototype.hasOwnProperty.call(pending, "proxyVoter")) {
              return current;
            }
            const { proxyVoter: _proxyVoter, ...rest } = pending;
            if (Object.keys(rest).length === 0) {
              const next = { ...current };
              delete next[npub];
              return next;
            }
            return { ...current, [npub]: rest };
          });
        }
      })();
    }
  }

  function admitVotersToRoster(values: string[], source: AdmittedVoterRecord["source"], options?: { silent?: boolean }) {
    const coordinatorNpub = activeCoordinatorNpub.trim();
    if (!coordinatorNpub) {
      if (!options?.silent) {
        setAdmittedVoterStatus("Login as organiser before inviting voters.");
      }
      return {
        npubs: [] as string[],
        addedCount: 0,
        projectedCount: 0,
      };
    }
    const npubs = normaliseInviteNpubList(values);
    if (npubs.length === 0) {
      if (!options?.silent) {
        setAdmittedVoterStatus("Enter a valid voter npub or nostr:nprofile.");
      }
      return {
        npubs,
        addedCount: 0,
        projectedCount: 0,
      };
    }
    const result = upsertAdmittedVoters({
      coordinatorNpub,
      npubs,
      source,
    });
    refreshAdmittedVoterRoster(result.voters);
    const projectionNpubs = npubs;
    let projectedCount = 0;
    try {
      projectedCount = projectNpubsToActiveQuestionnaire(projectionNpubs, result.voters);
    } catch {
      projectedCount = 0;
    }
    if (!options?.silent) {
      const admittedCopy = result.addedCount > 0
        ? `Invited ${result.addedCount} voter${result.addedCount === 1 ? "" : "s"}`
        : "Those voters were already invited";
      const questionnaireCopy = optionAElectionId.trim()
        ? projectedCount > 0
          ? `; ${projectedCount} added to this questionnaire.`
          : "; they were already eligible for this questionnaire."
        : ".";
      setAdmittedVoterStatus(`${admittedCopy}${questionnaireCopy}`);
    }
    return {
      npubs,
      addedCount: result.addedCount,
      projectedCount,
    };
  }

  async function inviteDraftVoter() {
    const rawValue = admittedVoterDraftNpub.trim();
    if (!rawValue) {
      return;
    }
    const npub = normalizeInviteNpubInput(rawValue);
    if (!npub) {
      setAdmittedVoterStatus("Enter a valid voter npub or nostr:nprofile.");
      setKnownVoterInviteStatus(null);
      return;
    }
    if (!optionACoordinatorRuntime || !optionAElectionId.trim()) {
      const result = admitVotersToRoster([npub], "manual");
      if (result.npubs.length > 0) {
        setAdmittedVoterDraftNpub("");
      }
      setKnownVoterInviteStatus(null);
      return;
    }
    setAdmittedVoterDraftNpub("");
    setInviteFeedbackStatus(`Inviting ${deriveActorDisplayId(npub)}...`, "admitted");
    setKnownVoterInviteRefreshNonce((value) => value + 1);
    await sendInviteToKnownVoter(npub, { statusTarget: "admitted" });
  }

  function removeVoterAdmission(npub: string) {
    if (!activeCoordinatorNpub.trim()) {
      return;
    }
    const next = removeAdmittedVoter({
      coordinatorNpub: activeCoordinatorNpub,
      npub,
    });
    refreshAdmittedVoterRoster(next);
    setAdmittedVoterStatus(`Removed ${deriveActorDisplayId(npub)} from future questionnaire invites. Existing questionnaire state is unchanged.`);
  }

  async function applyAdmissionRosterToCurrentQuestionnaire(options?: {
    questionnaireId?: string;
    suppressUnchangedStatus?: boolean;
  }) {
    const questionnaireId = (options?.questionnaireId ?? optionAElectionId).trim();
    if (!questionnaireId) {
      setAdmittedVoterStatus("Publish or open a questionnaire before applying invited voters.");
      return;
    }
    if (admittedVoterNpubs.length === 0) {
      setAdmittedVoterStatus("Add at least one invited voter before applying.");
      return;
    }
    if (admittedVoterApplyInFlight) {
      return;
    }
    setAdmittedVoterApplyInFlight(true);
    try {
      setAdmittedVoterStatus("Applying invited voters to this questionnaire...");
      if (questionnaireId !== optionAElectionId.trim()) {
        setQuestionnaireRosterAnnouncement((current) => ({
          questionnaireId,
          state: current.questionnaireId === questionnaireId && current.state !== "draft" ? current.state : "open",
        }));
      }
      const addedCount = projectNpubsToQuestionnaire(admittedVoterNpubs, questionnaireId, admittedVoters);
      const cachedDefinition = readCachedQuestionnaireDefinition(questionnaireId);
      const summary = loadElectionSummary(questionnaireId);
      const coordinatorNsec = keypair?.nsec?.trim() ?? "";
      const coordinatorNpub = activeCoordinatorNpub.trim();
      const announcementState: "open" | "published" = questionnaireRosterAnnouncement.state === "published" ? "published" : "open";
      let announcementText = "Public questionnaire metadata is already available for voters to discover.";
      if (coordinatorNsec && coordinatorNpub) {
        const announcement = {
          schemaVersion: 1 as const,
          eventType: "questionnaire_admission_announcement" as const,
          questionnaireId,
          coordinatorPubkey: coordinatorNpub,
          title: resolveLocalised(cachedDefinition?.title ?? "", "en").trim() || summary?.title?.trim() || questionnaireId,
          description: resolveLocalised(cachedDefinition?.description ?? "", "en") || (summary?.description ?? ""),
          state: announcementState,
          createdAt: Math.floor(Date.now() / 1000),
          openAt: cachedDefinition?.openAt ?? (summary?.openedAt ? Math.floor(Date.parse(summary.openedAt) / 1000) : null),
          closeAt: cachedDefinition?.closeAt ?? (summary?.closedAt ? Math.floor(Date.parse(summary.closedAt) / 1000) : null),
          blindSigningPublicKey: cachedDefinition?.blindSigningPublicKey ?? summary?.blindSigningPublicKey ?? null,
          questionnaireRelays: cachedDefinition?.questionnaireRelays ?? summary?.questionnaireRelays,
        };
        const result = await publishQuestionnaireAdmissionAnnouncement({
          coordinatorNsec,
          announcement,
          relays: announcement.questionnaireRelays,
        });
        announcementText = result.successes > 0
          ? `published one public questionnaire announcement (${result.successes}/${result.relayResults.length} relays)`
          : "public questionnaire announcement publish failed";
      } else {
        announcementText = "could not republish the public questionnaire announcement because the local organiser nsec is unavailable";
      }
      await syncActiveWorkerElectionConfig(questionnaireId).catch(() => false);
      if (addedCount > 0) {
        setAdmittedVoterStatus(
          `Green-lit ${addedCount} invited voter${addedCount === 1 ? "" : "s"} for this questionnaire; ${announcementText}. Voters discover it publicly and request blind ballots when they answer.`,
        );
      } else if (options?.suppressUnchangedStatus) {
        setAdmittedVoterStatus(null);
      } else {
        setAdmittedVoterStatus(`${announcementText}.`);
      }
    } catch (error) {
      setAdmittedVoterStatus(error instanceof Error ? error.message : "Could not apply invited voters.");
    } finally {
      setAdmittedVoterApplyInFlight(false);
    }
  }

  useEffect(() => {
    if (!activeCoordinatorNpub.trim() || !optionACoordinatorRuntime) {
      return;
    }
    const snapshot = optionACoordinatorRuntime.getSnapshot();
    const privateInviteClaimants = Object.values(snapshot?.whitelist ?? {})
      .filter((entry) => entry.inviteCodeHash?.trim())
      .map((entry) => entry.invitedNpub.trim())
      .filter((npub) => npub.length > 0 && !admittedVoters[npub]);
    if (privateInviteClaimants.length === 0) {
      return;
    }
    const result = upsertAdmittedVoters({
      coordinatorNpub: activeCoordinatorNpub,
      npubs: privateInviteClaimants,
      source: "private_invite",
    });
    const inviteDetailsByNpub = new Map(
      Object.values(snapshot?.bearerInviteCodes ?? {})
        .map((entry) => [entry.redeemedNpub?.trim() ?? "", {
          note: entry.note?.trim() ?? "",
          ballotGroup: normaliseQuestionnaireBallotGroup(entry.ballotGroup),
        }] as const)
        .filter(([npub]) => npub.length > 0),
    );
    let nextVoters = result.voters;
    let detailsChanged = false;
    for (const npub of privateInviteClaimants) {
      const details = inviteDetailsByNpub.get(npub);
      const voter = nextVoters[npub];
      if (!details || !voter) {
        continue;
      }
      const note = voter.note?.trim() ? voter.note : details.note;
      const ballotGroup = normaliseQuestionnaireBallotGroup(voter.ballotGroup) ?? details.ballotGroup;
      if (note === voter.note && ballotGroup === normaliseQuestionnaireBallotGroup(voter.ballotGroup)) {
        continue;
      }
      nextVoters = {
        ...nextVoters,
        [npub]: {
          ...voter,
          note,
          ballotGroup,
          lastUpdatedAt: new Date().toISOString(),
        },
      };
      detailsChanged = true;
    }
    if (detailsChanged) {
      saveAdmittedVoters({ coordinatorNpub: activeCoordinatorNpub, voters: nextVoters });
      refreshAdmittedVoterRoster(nextVoters);
    } else {
      refreshAdmittedVoterRoster(result.voters);
    }
  }, [activeCoordinatorNpub, optionACoordinatorRuntime, knownVoterInviteRefreshNonce, admittedVoterNpubKey]);

  function buildActiveWorkerElectionConfigSnapshot(questionnaireId = optionAElectionId): { snapshot: WorkerElectionConfigSnapshot; delegation: WorkerDelegationCertificate; workerNpub: string; relays: string[] } | null {
    const electionId = questionnaireId.trim();
    const coordinatorNpub = activeCoordinatorNpub.trim();
    if (!electionId || !coordinatorNpub) {
      return null;
    }
    const delegation = selectWorkerDelegationForConfig({
      electionId,
      selectedDelegation: selectedActiveWorkerDelegation,
      storedDelegation: loadStoredWorkerDelegation(electionId),
    });
    if (!delegation) {
      return null;
    }
    const needsConfig = delegation.capabilities.includes("issue_blind_tokens")
      || delegation.capabilities.includes("close_questionnaire")
      || delegation.capabilities.includes("publish_result_summary");
    if (!needsConfig) {
      return null;
    }
    // The active runtime is authoritative: local storage can lag a just-approved voter.
    const coordinatorState = electionId === optionAElectionId.trim()
      ? optionACoordinatorRuntime?.getSnapshot() ?? null
      : loadCoordinatorState({ coordinatorNpub, electionId });
    if (!coordinatorState) {
      return null;
    }
    const cachedDefinition = readCachedQuestionnaireDefinition(electionId);
    const expectedBlindKeyId = cachedDefinition?.blindSigningPublicKey?.keyId
      ?? coordinatorState.election.blindSigningPublicKey?.keyId
      ?? "";
    let blindSigningPrivateKey = coordinatorState.blindSigningPrivateKey ?? null;
    if (delegation.capabilities.includes("issue_blind_tokens")) {
      if (!expectedBlindKeyId) {
        return null;
      }
      if (blindSigningPrivateKey?.keyId !== expectedBlindKeyId) {
        blindSigningPrivateKey = findCoordinatorBlindSigningPrivateKey({
          coordinatorNpub,
          keyId: expectedBlindKeyId,
        })?.privateKey ?? null;
      }
      if (!blindSigningPrivateKey) {
        return null;
      }
    }
    const whitelistByNpub = new Map<string, { credentialsPerVoter: 1 | 2; ballotGroup: string | null }>();
    for (const entry of Object.values(coordinatorState.whitelist ?? {})) {
      const npub = entry.invitedNpub.trim();
      if (npub) {
        whitelistByNpub.set(npub, {
          credentialsPerVoter: entry.credentialsPerVoter === 2 ? 2 : 1,
          ballotGroup: normaliseQuestionnaireBallotGroup(entry.ballotGroup),
        });
      }
    }
    const whitelistNpubs = [...whitelistByNpub.keys()];
    const proxyVoterNpubs = [...whitelistByNpub.entries()]
      .filter(([, entry]) => entry.credentialsPerVoter === 2)
      .map(([npub]) => npub);
    const ballotGroupsByNpub: Record<string, string> = Object.fromEntries(
      [...whitelistByNpub.entries()]
        .filter(([, entry]) => Boolean(entry.ballotGroup))
        .map(([npub, entry]) => [npub, entry.ballotGroup as string] as const),
    );
    const bearerInviteCodes = Object.values(coordinatorState.bearerInviteCodes ?? {});
    const workerBearerInviteCodes = bearerInviteCodes.map(({
      note: _note,
      autoRequestBallot: _autoRequestBallot,
      markedUsedAt: _markedUsedAt,
      ...entry
    }) => entry);
    const unclaimedPrivateInviteCount = bearerInviteCodes
      .filter((entry) => entry.state !== "revoked")
      .filter((entry) => {
        const redeemedNpub = entry.redeemedNpub?.trim() ?? "";
        return !redeemedNpub || !whitelistNpubs.includes(redeemedNpub);
      }).length;
    const expectedInviteeCount = Math.max(0, optionAKnownVoterCount, whitelistNpubs.length) + unclaimedPrivateInviteCount;
    const cachedDefinitionReference = readCachedQuestionnaireDefinitionReference(electionId);
    return {
      delegation,
      workerNpub: delegation.workerNpub,
      relays: delegation.dmRelays?.length ? delegation.dmRelays : delegation.controlRelays,
      snapshot: {
        type: "worker_election_config",
        schemaVersion: 1,
        electionId,
        delegationId: delegation.delegationId,
        configVersion: 0,
        coordinatorNpub,
        workerNpub: delegation.workerNpub,
        expectedInviteeCount,
        whitelistNpubs,
        proxyVoterNpubs,
        ballotGroupsByNpub,
        bearerInviteCodes: workerBearerInviteCodes,
        paperBallotAdmissions: Object.values(coordinatorState.paperBallotAdmissions ?? {}),
        eligibilityRequired: delegation.capabilities.includes("issue_blind_tokens"),
        blindSigningPrivateKey: delegation.capabilities.includes("issue_blind_tokens")
          ? blindSigningPrivateKey
          : null,
        definitionReference: cachedDefinition
          ? buildQuestionnaireDefinitionReference({
            definition: cachedDefinition,
            definitionEventId: cachedDefinitionReference?.definitionEventId,
            definitionHash: cachedDefinitionReference?.definitionHash,
            relays: cachedDefinitionReference?.relays,
          })
          : null,
        definition: cachedDefinition,
        sentAt: new Date().toISOString(),
      },
    };
  }

  buildWorkerConfigRef.current = buildActiveWorkerElectionConfigSnapshot;

  async function syncActiveWorkerElectionConfig(questionnaireId = optionAElectionId, options?: { force?: boolean; approvedVoterNpub?: string }) {
    const electionId = questionnaireId.trim();
    if (!electionId) {
      lastWorkerConfigSyncSkipReasonRef.current = "election_id_missing";
      console.info("[worker-config] sync skipped", { reason: "election_id_missing" });
      return false;
    }
    return new Promise<boolean>((resolve) => {
      const queue = workerConfigSyncRef.current;
      queue.pendingElectionIds.add(electionId);
      if (options?.force) {
        queue.forcedElectionIds.add(electionId);
      }
      if (options?.approvedVoterNpub?.trim()) {
        queue.approvedVoterByElectionId.set(electionId, options.approvedVoterNpub.trim());
      }
      const waiters = queue.waiters.get(electionId) ?? [];
      waiters.push(resolve);
      queue.waiters.set(electionId, waiters);
      if (queue.inFlight || queue.scheduled) {
        return;
      }
      queue.scheduled = true;
      globalThis.setTimeout(() => {
        void flushWorkerConfigSyncQueue();
      }, 0);
    });
  }

  async function flushWorkerConfigSyncQueue() {
    const queue = workerConfigSyncRef.current;
    queue.scheduled = false;
    if (queue.inFlight) {
      return;
    }
    queue.inFlight = true;
    try {
      while (queue.pendingElectionIds.size > 0) {
        const electionIds = [...queue.pendingElectionIds];
        queue.pendingElectionIds.clear();
        const entries = electionIds.map((electionId) => {
          const waiters = queue.waiters.get(electionId) ?? [];
          queue.waiters.delete(electionId);
          const force = queue.forcedElectionIds.delete(electionId);
          const approvedVoterNpub = queue.approvedVoterByElectionId.get(electionId);
          queue.approvedVoterByElectionId.delete(electionId);
          return {
            electionId,
            waiters,
            sync: async () => {
              const config = buildWorkerConfigRef.current(electionId);
              if (config) {
                return publishWorkerElectionConfig(config, { force, approvedVoterNpub });
              }
              lastWorkerConfigSyncSkipReasonRef.current = "config_unavailable";
              return false;
            },
          };
        });
        await settleWorkerConfigSyncEntries(entries, (electionId, error) => {
          lastWorkerConfigSyncSkipReasonRef.current = "publication_failed";
          console.error("[worker-config] sync failed", {
            electionId,
            reason: "publication_failed",
            error: error instanceof Error ? error.message : String(error),
          });
        });
      }
    } finally {
      queue.inFlight = false;
      if (queue.pendingElectionIds.size > 0 && !queue.scheduled) {
        queue.scheduled = true;
        globalThis.setTimeout(() => {
          void flushWorkerConfigSyncQueue();
        }, 0);
      }
    }
  }

  async function publishWorkerElectionConfig(config: { snapshot: WorkerElectionConfigSnapshot; delegation: WorkerDelegationCertificate; workerNpub: string; relays: string[] }, options?: { force?: boolean; approvedVoterNpub?: string }) {
    if (config.snapshot.definitionReference && !config.snapshot.definitionReference.definitionEventId) {
      const publishedDefinition = await fetchLatestQuestionnaireDefinitionByCoordinator({
        questionnaireId: config.snapshot.electionId,
        coordinatorNpub: config.snapshot.coordinatorNpub,
        relays: config.snapshot.definitionReference.relays,
      }).catch(() => null);
      if (publishedDefinition) {
        config.snapshot.definitionReference = buildQuestionnaireDefinitionReference({
          definition: publishedDefinition.definition,
          definitionEventId: publishedDefinition.event.id,
          definitionHash: publishedDefinition.definitionHash,
          relays: publishedDefinition.definition.questionnaireRelays ?? config.snapshot.definitionReference.relays,
        });
        config.snapshot.definition = publishedDefinition.definition;
      }
    }
    // The Guardian panel may already have delivered this exact snapshot during setup.
    const syncKey = workerElectionConfigSyncKey(config.snapshot);
    const stored = loadStoredWorkerDelegation(config.snapshot.electionId);
    if (!options?.force && stored?.lastConfigSyncKey === syncKey) {
      lastWorkerConfigSyncSkipReasonRef.current = null;
      return true;
    }
    // The final coalesced snapshot gets a version immediately before it is sent.
    const configVersion = nextWorkerElectionConfigVersion({
      electionId: config.snapshot.electionId,
      delegationId: config.snapshot.delegationId,
      recoveryDelegation: config.delegation,
    });
    if (configVersion === null) {
      lastWorkerConfigSyncSkipReasonRef.current = "config_version_unavailable";
      const storedDelegationId = loadStoredWorkerDelegation(config.snapshot.electionId)?.activeDelegation?.delegationId ?? null;
      console.error("[worker-config] sync skipped", {
        electionId: config.snapshot.electionId,
        reason: "config_version_unavailable",
        force: options?.force === true,
        storedDelegationId,
        selectedDelegationId: config.delegation.delegationId,
      });
      return false;
    }
    config.snapshot.configVersion = configVersion;
    console.info("[worker-config] snapshot built", {
      electionId: config.snapshot.electionId,
      configVersion,
      whitelistCount: config.snapshot.whitelistNpubs?.length ?? 0,
      approvedVoterIncluded: Boolean(options?.approvedVoterNpub && config.snapshot.whitelistNpubs?.includes(options.approvedVoterNpub)),
      proxyVoterCount: config.snapshot.proxyVoterNpubs?.length ?? 0,
      ballotGroupCount: Object.keys(config.snapshot.ballotGroupsByNpub ?? {}).length,
      force: options?.force === true,
    });
    const result = await publishOptionAWorkerElectionConfigDm({
      signer: createSignerService(),
      recipientNpub: config.workerNpub,
      snapshot: config.snapshot,
      fallbackNsec: keypair?.nsec ?? undefined,
      relays: config.relays,
    });
    const failureCount = Math.max(0, result.relayResults.length - result.successes);
    if (failureCount > 0) {
      console.error("[worker-config] DM publish had relay failures", {
        electionId: config.snapshot.electionId,
        configVersion,
        successes: result.successes,
        failures: failureCount,
      });
    } else {
      console.info("[worker-config] DM published", {
        electionId: config.snapshot.electionId,
        configVersion,
        successes: result.successes,
        failures: failureCount,
      });
    }
    const synced = result.successes > 0;
    const latest = loadStoredWorkerDelegation(config.snapshot.electionId);
    if (synced && latest?.activeDelegation?.delegationId === config.snapshot.delegationId && latest.lastConfigVersion === configVersion) {
      upsertStoredWorkerDelegation({ ...latest, lastConfigSyncKey: syncKey, lastUpdatedAt: new Date().toISOString() });
    }
    lastWorkerConfigSyncSkipReasonRef.current = synced ? null : "publication_failed";
    return synced;
  }

  useEffect(() => {
    const electionId = optionAElectionId.trim();
    if (!activeQuestionnaireWorkerConfigKey || !electionId) {
      return;
    }
    void syncActiveWorkerElectionConfig(electionId).catch(() => false);
  }, [activeQuestionnaireWorkerConfigKey, optionAElectionId]);

  useEffect(() => {
    const electionId = optionAElectionId.trim();
    if (!currentQuestionnaireBlindRequestKey || !activeCoordinatorNpub.trim() || !electionId) {
      return;
    }
    void syncActiveWorkerElectionConfig(electionId).catch(() => false);
    void runOptionABackgroundProcessing().catch(() => {
      // Keep automatic issuance recovery best-effort; manual refresh/background processing still retries.
    });
  }, [activeCoordinatorNpub, currentQuestionnaireBlindRequestKey, optionAElectionId]);

  async function createPrivateInviteCodeLink(options?: { credentialsPerVoter?: 1 | 2; ballotGroup?: string | null; maxRedemptions?: number }) {
    const electionId = optionAElectionId.trim();
    if (!optionACoordinatorRuntime || !electionId) {
      setAdmittedVoterStatus("Publish or open a vote first.");
      return;
    }
    if (privateInviteCreateInFlightRef.current) {
      return;
    }
    privateInviteCreateInFlightRef.current = true;
    setPrivateInviteCreateInFlight(true);
    setAdmittedVoterStatus("Creating private link...");
    try {
      const cachedDefinition = readCachedQuestionnaireDefinition(electionId);
      const publishedBlindKeyId = cachedDefinition?.blindSigningPublicKey?.keyId?.trim() ?? "";
      const localBlindKeyId = optionACoordinatorRuntime.getSnapshot()?.blindSigningPrivateKey?.keyId?.trim() ?? "";
      if (publishedBlindKeyId && localBlindKeyId !== publishedBlindKeyId) {
        throw new Error("The original blind-signing key for this published questionnaire is not available in this browser. Restore the original organiser state before creating a private link.");
      }
      if (!publishedBlindKeyId) {
        await optionACoordinatorRuntime.ensureBlindSigningPublicKey();
      }
      void fetchQuestionnaireActiveWorkerDelegationForCapability({
        questionnaireId: electionId,
        capability: "issue_blind_tokens",
        coordinatorNpub: activeCoordinatorNpub.trim(),
        relays: cachedDefinition?.questionnaireRelays,
      }).then((publicDelegation) => {
        if (!publicDelegation) {
          return;
        }
        upsertStoredWorkerDelegation({
          electionId,
          mode: "delegated_worker",
          activeDelegation: publicDelegation,
          lastRevocation: null,
          lastUpdatedAt: new Date().toISOString(),
        });
        setSelectedActiveWorkerDelegation(publicDelegation);
      }).catch(() => {
        // Worker discovery is best-effort and must not delay link creation.
      });
      const credentialsPerVoter = options?.credentialsPerVoter === 2 ? 2 : 1;
      const ballotGroup = normaliseQuestionnaireBallotGroup(options?.ballotGroup);
      const inviteCode = generateQuestionnaireInviteCode();
      const inviteCodeHash = await hashQuestionnaireInviteCode(inviteCode);
      optionACoordinatorRuntime.addBearerInviteCode(inviteCodeHash, {
        credentialsPerVoter,
        ballotGroup,
        maxRedemptions: Math.max(1, Math.floor(options?.maxRedemptions ?? 1)),
      });
      const workerConfigRequired = buildActiveWorkerElectionConfigSnapshot(electionId) !== null;
      const inviteUrl = buildQuestionnaireInviteUrl({
        electionId,
        coordinatorNpub: activeCoordinatorNpub.trim() || undefined,
        inviteCode,
        relays: readCachedQuestionnaireDefinition(electionId)?.questionnaireRelays
          ?? loadElectionSummary(electionId)?.questionnaireRelays
          ?? null,
        login: false,
        autoRequestBallot: true,
        ballotGroup,
      });
      setPrivateInviteLinksByHash((current) => ({
        ...current,
        [inviteCodeHash]: inviteUrl,
      }));
      const copied = await tryWriteClipboard(inviteUrl);
      const feedback = buildPrivateInviteCreationFeedback({ credentialsPerVoter, copied });
      setKnownVoterInviteRefreshNonce((value) => value + 1);
      if (copied) {
        showPrivateInviteCreateCopied();
      } else {
        setPrivateInviteCreateCopied(false);
      }
      setAdmittedVoterStatus(feedback.status);
      window.dispatchEvent(new Event("auditable-voting:private-invite-created"));
      if (workerConfigRequired) {
        void syncActiveWorkerElectionConfig(electionId).then((synced) => {
          if (!synced) {
            setAdmittedVoterStatus("Private link created, but the audit proxy configuration is still pending. The voter request will be held until it arrives.");
          }
        }).catch(() => {
          setAdmittedVoterStatus("Private link created, but the audit proxy configuration is still pending. The voter request will be held until it arrives.");
        });
      }
    } catch (error) {
      setAdmittedVoterStatus(error instanceof Error ? error.message : "Could not create private link.");
    } finally {
      privateInviteCreateInFlightRef.current = false;
      setPrivateInviteCreateInFlight(false);
    }
  }

  function revokePrivateInviteCode(codeHash: string) {
    try {
      optionACoordinatorRuntime?.revokeBearerInviteCode(codeHash);
      setPrivateInviteLinksByHash((current) => {
        const next = { ...current };
        delete next[codeHash];
        return next;
      });
      void syncActiveWorkerElectionConfig().catch(() => false);
      setKnownVoterInviteRefreshNonce((value) => value + 1);
      setAdmittedVoterStatus("Private invite code revoked.");
    } catch (error) {
      setAdmittedVoterStatus(error instanceof Error ? error.message : "Could not revoke private invite code.");
    }
  }

  function updatePrivateInviteCodeNote(codeHash: string, note: string) {
    try {
      optionACoordinatorRuntime?.updateBearerInviteCodeNote(codeHash, note);
      setKnownVoterInviteRefreshNonce((value) => value + 1);
    } catch (error) {
      setAdmittedVoterStatus(error instanceof Error ? error.message : "Could not update private invite note.");
    }
  }

  function buildKnownVoterInviteLink(invitedNpub: string) {
    const electionId = optionAElectionId.trim();
    const coordinatorNpub = activeCoordinatorNpub.trim();
    const normalizedInvitedNpub = invitedNpub.trim();
    if (!electionId || !coordinatorNpub || !normalizedInvitedNpub) {
      return "";
    }
    const whitelistEntry = optionACoordinatorRuntime?.getSnapshot()?.whitelist?.[normalizedInvitedNpub]
      ?? optionAKnownVoters.find((entry) => entry.invitedNpub.trim() === normalizedInvitedNpub)
      ?? null;
    return buildQuestionnaireInviteUrl({
      electionId,
      coordinatorNpub,
      invitedNpub: normalizedInvitedNpub,
      relays: readCachedQuestionnaireDefinition(electionId)?.questionnaireRelays
        ?? loadElectionSummary(electionId)?.questionnaireRelays
        ?? null,
      credentialsPerVoter: whitelistEntry?.credentialsPerVoter === 2
        || admittedVoters[normalizedInvitedNpub]?.proxyVoter === true
        ? 2
        : undefined,
      ballotGroup: normaliseQuestionnaireBallotGroup(whitelistEntry?.ballotGroup ?? admittedVoters[normalizedInvitedNpub]?.ballotGroup),
    });
  }

  function setInviteFeedbackStatus(message: string, target: "known" | "admitted" = "known") {
    if (target === "admitted") {
      setAdmittedVoterStatus(message);
      return;
    }
    setKnownVoterInviteStatus(message);
  }

  async function copyKnownVoterInviteLink(invitedNpub: string, options?: { statusTarget?: "known" | "admitted" }) {
    const inviteUrl = buildKnownVoterInviteLink(invitedNpub);
    if (!inviteUrl) {
      setInviteFeedbackStatus("Publish or open a questionnaire first.", options?.statusTarget);
      return;
    }
    await tryWriteClipboard(inviteUrl);
    setInviteFeedbackStatus(`Personalised invite link copied for ${deriveActorDisplayId(invitedNpub)}.`, options?.statusTarget);
  }

  async function importKnownVotersFromContacts() {
    if (!optionACoordinatorRuntime) {
      setKnownVoterInviteStatus("Open or publish a questionnaire first.");
      return;
    }
    const sourceNpub = activeCoordinatorNpub.trim();
    if (!isValidNpub(sourceNpub)) {
      setKnownVoterInviteStatus("Login first so contacts can be imported.");
      return;
    }
    const sourceHex = npubsToHexRoster([sourceNpub])[0];
    if (!sourceHex) {
      setKnownVoterInviteStatus("Could not resolve organiser public key.");
      return;
    }
    setKnownVoterContactsLoading(true);
    try {
      const relays = selectRelaysWithBackoff(normalizeRelaysRust(SIMPLE_PUBLIC_RELAYS), 6);
      const pool = getSharedNostrPool();
      const events = await withRelayOutcomes(relays, pool.querySync(relays, {
        kinds: [3],
        authors: [sourceHex],
        limit: 20,
      }));
      const latest = [...events]
        .sort((left, right) => right.created_at - left.created_at)
        .find((event) => event.pubkey === sourceHex);
      if (!latest) {
        setKnownVoterInviteStatus("No contacts list found for this organiser.");
        return;
      }
      const contactEntries = (Array.isArray(latest.tags) ? latest.tags : [])
        .filter((tag) => Array.isArray(tag) && tag[0] === "p" && typeof tag[1] === "string" && tag[1].trim().length === 64)
        .map((tag) => ({
          hex: tag[1].trim(),
          petname: typeof tag[3] === "string" && tag[3].trim().length > 0 ? tag[3].trim() : null,
        }));
      const uniqueContactsByHex = new Map<string, { hex: string; petname: string | null }>();
      for (const entry of contactEntries) {
        if (!uniqueContactsByHex.has(entry.hex)) {
          uniqueContactsByHex.set(entry.hex, entry);
        }
      }
      if (uniqueContactsByHex.size === 0) {
        setKnownVoterInviteStatus("Contacts list is present, but contains no valid npubs.");
        return;
      }
      const uniqueHexContacts = [...uniqueContactsByHex.values()];
      const metadataEvents = await withRelayOutcomes(relays, pool.querySync(relays, {
        kinds: [0],
        authors: uniqueHexContacts.map((entry) => entry.hex),
        limit: Math.max(50, uniqueHexContacts.length * 2),
      }));
      const metadataByHex = new Map<string, { nip05: string | null; profileName: string | null }>();
      const sortedMetadataEvents = [...metadataEvents].sort((left, right) => right.created_at - left.created_at);
      for (const event of sortedMetadataEvents) {
        if (metadataByHex.has(event.pubkey)) {
          continue;
        }
        let nip05: string | null = null;
        let profileName: string | null = null;
        try {
          const profile = JSON.parse(event.content ?? "") as Record<string, unknown>;
          if (typeof profile.nip05 === "string" && profile.nip05.trim().length > 0) {
            nip05 = profile.nip05.trim();
          }
          const display = typeof profile.display_name === "string" && profile.display_name.trim().length > 0
            ? profile.display_name.trim()
            : typeof profile.name === "string" && profile.name.trim().length > 0
              ? profile.name.trim()
              : null;
          profileName = display;
        } catch {
          // ignore malformed profile metadata
        }
        metadataByHex.set(event.pubkey, { nip05, profileName });
      }
      const importedContacts = uniqueHexContacts
        .map((entry) => {
          const npub = nip19.npubEncode(entry.hex);
          if (!isValidNpub(npub)) {
            return null;
          }
          const metadata = metadataByHex.get(entry.hex);
          return {
            npub,
            nip05: metadata?.nip05 ?? null,
            profileName: metadata?.profileName ?? null,
            petname: entry.petname,
          } as ImportedKnownVoterContact;
        })
        .filter((entry): entry is ImportedKnownVoterContact => Boolean(entry))
        .sort((left, right) => {
          const leftLabel = left.profileName ?? left.petname ?? left.nip05 ?? left.npub;
          const rightLabel = right.profileName ?? right.petname ?? right.nip05 ?? right.npub;
          return leftLabel.localeCompare(rightLabel);
        });
      setImportedKnownVoterContacts(importedContacts);
      setKnownVoterContactSearch("");
      setSelectedImportedKnownVoterNpubs([]);
      const withNip05Count = importedContacts.filter((entry) => Boolean(entry.nip05)).length;
      setKnownVoterInviteStatus(
        `Imported ${importedContacts.length} contacts. ${withNip05Count} include NIP-05 metadata. Select contacts to whitelist.`,
      );
    } catch (error) {
      setKnownVoterInviteStatus(error instanceof Error ? error.message : "Could not import contacts.");
    } finally {
      setKnownVoterContactsLoading(false);
    }
  }

  async function addSelectedImportedContactsToWhitelist() {
    if (selectedImportedKnownVoterNpubs.length === 0) {
      return;
    }
    const result = admitVotersToRoster(selectedImportedKnownVoterNpubs, "contact", { silent: true });
    if (result.npubs.length === 0) {
      setKnownVoterInviteStatus("Could not add selected contacts.");
      return;
    }
    if (!optionACoordinatorRuntime || !optionAElectionId.trim()) {
      setKnownVoterInviteStatus(
        `Invited ${result.addedCount || result.npubs.length}/${selectedImportedKnownVoterNpubs.length} selected contact${selectedImportedKnownVoterNpubs.length === 1 ? "" : "s"}${optionAElectionId.trim() ? `; ${result.projectedCount} added to this questionnaire.` : "."}`,
      );
      return;
    }
    setKnownVoterInviteStatus(`Inviting ${selectedImportedKnownVoterNpubs.length} selected contact${selectedImportedKnownVoterNpubs.length === 1 ? "" : "s"}...`);
    const deliveries = await Promise.all(
      selectedImportedKnownVoterNpubs.map((npub) => sendInviteToKnownVoter(npub, {
        silent: true,
      })),
    );
    setKnownVoterInviteRefreshNonce((value) => value + 1);
    const deliveredCount = deliveries.filter((entry) => entry?.dmDelivered).length;
    setSelectedImportedKnownVoterNpubs([]);
    setKnownVoterInviteStatus(
      `Invited ${selectedImportedKnownVoterNpubs.length} selected contact${selectedImportedKnownVoterNpubs.length === 1 ? "" : "s"}; ${deliveredCount}/${selectedImportedKnownVoterNpubs.length} DM${selectedImportedKnownVoterNpubs.length === 1 ? "" : "s"} sent.`,
    );
  }

  function toggleImportedKnownVoterSelection(npub: string) {
    setSelectedImportedKnownVoterNpubs((current) => (
      current.includes(npub)
        ? current.filter((value) => value !== npub)
        : [...current, npub]
    ));
  }

  function toggleSelectAllVisibleImportedKnownVoters() {
    const visibleNpubs = filteredImportedKnownVoterContacts.map((entry) => entry.npub);
    if (visibleNpubs.length === 0) {
      return;
    }
    const allVisibleSelected = visibleNpubs.every((npub) => selectedImportedKnownVoterSet.has(npub));
    setSelectedImportedKnownVoterNpubs((current) => {
      if (allVisibleSelected) {
        return current.filter((npub) => !visibleNpubs.includes(npub));
      }
      const next = new Set(current);
      for (const npub of visibleNpubs) {
        next.add(npub);
      }
      return [...next];
    });
  }

  async function sendInviteToKnownVoter(invitedNpub: string, options?: { silent?: boolean; syncWorkerConfig?: boolean; statusTarget?: "known" | "admitted" }) {
    if (!optionACoordinatorRuntime || !optionAElectionId || !activeCoordinatorNpub) {
      return null;
    }
    try {
      admitVotersToRoster([invitedNpub], "manual", { silent: true });
      const roster = loadAdmittedVoters({ coordinatorNpub: activeCoordinatorNpub });
      const credentialsPerVoter = roster[invitedNpub]?.proxyVoter === true ? 2 : 1;
      const ballotGroup = normaliseQuestionnaireBallotGroup(roster[invitedNpub]?.ballotGroup);
      optionACoordinatorRuntime.addWhitelistNpub(invitedNpub, { credentialsPerVoter, ballotGroup });
      if (options?.syncWorkerConfig !== false && buildActiveWorkerElectionConfigSnapshot()) {
        const synced = await syncActiveWorkerElectionConfig();
        if (!synced) {
          throw new Error("Could not synchronise the approved voter with the audit proxy. Check the relay connection and try again.");
        }
      }
      const sent = await optionACoordinatorRuntime.sendInvite(invitedNpub, {
        title: questionPrompt.trim() || "Vote",
        description: "",
        voteUrl: buildKnownVoterInviteLink(invitedNpub) || buildInviteUrl({
          invite: {
            type: "election_invite",
            schemaVersion: 1,
            electionId: optionAElectionId,
            title: questionPrompt.trim() || "Vote",
            description: "",
            voteUrl: "",
            invitedNpub,
            coordinatorNpub: activeCoordinatorNpub,
            definitionReference: {
              questionnaireId: optionAElectionId,
              coordinatorNpub: activeCoordinatorNpub,
              relays: readCachedQuestionnaireDefinition(optionAElectionId)?.questionnaireRelays
                ?? loadElectionSummary(optionAElectionId)?.questionnaireRelays
                ?? undefined,
            },
            expiresAt: null,
          },
        }),
      });
      setOptimisticKnownVoterNpubs((current) => (current.includes(invitedNpub) ? current : [...current, invitedNpub]));
      if (!options?.silent) {
        setInviteFeedbackStatus(
          sent.dmDelivered
            ? `Invite DM sent to ${deriveActorDisplayId(invitedNpub)}.`
            : `Invite saved locally for ${deriveActorDisplayId(invitedNpub)}; DM delivery failed (${sent.dmFailureReason ?? "unknown error"}).`,
          options?.statusTarget,
        );
      }
      setAutoSendFollowers((current) => ({
        ...current,
        [invitedNpub]: true,
      }));
      setKnownVoterInviteRefreshNonce((value) => value + 1);
      return sent;
    } catch (error) {
      if (!options?.silent) {
        setInviteFeedbackStatus(error instanceof Error ? error.message : "Invite failed.", options?.statusTarget);
      }
      return null;
    }
  }

  async function runOptionABackgroundProcessing() {
    if (!activeCoordinatorNpub.trim() || optionAQueueProcessingInFlightRef.current) {
      setOptionAQueueProcessingDebug((current) => ({
        ...current,
        inFlight: optionAQueueProcessingInFlightRef.current,
        lastElectionId: optionAElectionId.trim() || current.lastElectionId,
        lastSkippedReason: !activeCoordinatorNpub.trim() ? "coordinator_missing" : "already_in_flight",
      }));
      return false;
    }
    const localNsecMode = Boolean(keypair?.nsec?.trim() && !signerNpub.trim());
    if (!localNsecMode && (!optionAElectionId.trim() || !optionACoordinatorRuntime)) {
      setOptionAQueueProcessingDebug((current) => ({
        ...current,
        inFlight: false,
        lastElectionId: optionAElectionId.trim() || current.lastElectionId,
        lastLocalNsecMode: localNsecMode,
        lastSkippedReason: "runtime_missing",
      }));
      return false;
    }
    const startedAt = new Date().toISOString();
    const processingElectionId = optionAElectionId.trim();
    setOptionAQueueProcessingDebug((current) => ({
      ...current,
      inFlight: true,
      runCount: current.runCount + 1,
      lastStartedAt: startedAt,
      lastFinishedAt: null,
      lastElectionId: processingElectionId || null,
      lastLocalNsecMode: localNsecMode,
      lastSkippedReason: null,
      lastError: null,
    }));
    optionAQueueProcessingInFlightRef.current = true;
    try {
      const processMountedRuntime = async () => {
        if (!optionACoordinatorRuntime) {
          return null;
        }
        // Surface public-link admission requests before slower mailbox recovery work.
        await optionACoordinatorRuntime.syncParticipantStatusesFromDm();
        const blindRequestsSynced = await optionACoordinatorRuntime.syncBlindRequestsFromDm();
        await optionACoordinatorRuntime.processPendingBlindRequests();
        await optionACoordinatorRuntime.syncBlindIssuanceAcksFromDm();
        const blindIssuancesDelivered = await optionACoordinatorRuntime.publishPendingBlindIssuancesToDm();
        const submissionsSynced = await optionACoordinatorRuntime.syncSubmissionsFromDm();
        await optionACoordinatorRuntime.processPendingSubmissions([]);
        const acceptanceResultsDelivered = await optionACoordinatorRuntime.publishPendingAcceptanceResultsToDm();
        return {
          processedElections: 1,
          blindRequestsSynced,
          submissionsSynced,
          blindIssuancesDelivered,
          acceptanceResultsDelivered,
          blindRequestDiagnosticsByElectionId: {
            [processingElectionId]: optionACoordinatorRuntime.getLastBlindRequestSyncDiagnostics(),
          },
        };
      };
      const syncStep = localNsecMode
        ? (optionACoordinatorRuntime && optionAElectionId.trim()
          ? processMountedRuntime().then((result) => result ?? {
            processedElections: 0,
            blindRequestsSynced: 0,
            submissionsSynced: 0,
            blindIssuancesDelivered: 0,
            acceptanceResultsDelivered: 0,
            blindRequestDiagnosticsByElectionId: {},
          })
          : processOptionAQueuesForCoordinatorLive({
          coordinatorNpub: activeCoordinatorNpub,
          signer: optionASigner,
          fallbackNsec: keypair?.nsec,
          preferredElectionId: optionAElectionId,
          onlyPreferredElectionId: true,
          forceRepublishIssuances: false,
          }))
        : processMountedRuntime().then((result) => result ?? {
          processedElections: 0,
          blindRequestsSynced: 0,
          submissionsSynced: 0,
          blindIssuancesDelivered: 0,
          acceptanceResultsDelivered: 0,
          blindRequestDiagnosticsByElectionId: {},
        });
      const processingResult = await syncStep;
      const queueProcessingResult = "blindRequestsSynced" in processingResult
        ? processingResult
        : {
          ...processingResult,
          blindRequestsSynced: 0,
          submissionsSynced: 0,
          blindIssuancesDelivered: 0,
          acceptanceResultsDelivered: 0,
          blindRequestDiagnosticsByElectionId: {},
        };
      const blindRequestDiagnostics = processingElectionId
        ? queueProcessingResult.blindRequestDiagnosticsByElectionId?.[processingElectionId] ?? null
        : null;
      setOptionAQueueProcessingDebug((current) => ({
        ...current,
        inFlight: false,
        lastFinishedAt: new Date().toISOString(),
        lastElectionId: processingElectionId || current.lastElectionId,
        lastLocalNsecMode: localNsecMode,
        lastProcessedElections: queueProcessingResult.processedElections,
        lastBlindRequestsSynced: queueProcessingResult.blindRequestsSynced,
        lastSubmissionsSynced: queueProcessingResult.submissionsSynced,
        lastBlindIssuancesDelivered: queueProcessingResult.blindIssuancesDelivered,
        lastAcceptanceResultsDelivered: queueProcessingResult.acceptanceResultsDelivered,
        lastBlindRequestDiagnostics: blindRequestDiagnostics,
        lastSkippedReason: null,
        lastError: null,
      }));
      setKnownVoterInviteRefreshNonce((value) => value + 1);
      return true;
    } catch (error) {
      setOptionAQueueProcessingDebug((current) => ({
        ...current,
        inFlight: false,
        lastFinishedAt: new Date().toISOString(),
        lastElectionId: processingElectionId || current.lastElectionId,
        lastLocalNsecMode: localNsecMode,
        lastError: error instanceof Error ? error.message : String(error),
      }));
      throw error;
    } finally {
      optionAQueueProcessingInFlightRef.current = false;
    }
  }

  useEffect(() => {
    if (!activeCoordinatorNpub.trim()) {
      return;
    }
    const localNsecMode = Boolean(keypair?.nsec?.trim() && !signerNpub.trim());
    if (!localNsecMode && (!optionAElectionId.trim() || !optionACoordinatorRuntime)) {
      return;
    }

    const intervalMs = localNsecMode
      ? OPTION_A_LOCAL_NSEC_BACKGROUND_PROCESS_INTERVAL_MS
      : OPTION_A_DEFAULT_BACKGROUND_PROCESS_INTERVAL_MS;

    const intervalId = window.setInterval(() => {
      void runOptionABackgroundProcessing().catch(() => {
        // Keep background processing best-effort; explicit action shows errors.
      });
    }, intervalMs);
    return () => {
      window.clearInterval(intervalId);
    };
  }, [activeCoordinatorNpub, optionACoordinatorRuntime, optionAElectionId, keypair?.nsec, signerNpub]);

  useEffect(() => {
    if (!activeCoordinatorNpub.trim()) {
      return;
    }
    const localNsecMode = Boolean(keypair?.nsec?.trim() && !signerNpub.trim());
    if (!localNsecMode && (!optionAElectionId.trim() || !optionACoordinatorRuntime)) {
      return;
    }
    const triggerRefresh = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        return;
      }
      const now = Date.now();
      if (now - optionAQueueLifecycleRefreshAtRef.current < 1_500) {
        return;
      }
      optionAQueueLifecycleRefreshAtRef.current = now;
      void runOptionABackgroundProcessing().catch(() => {
        // Keep lifecycle refresh best-effort; explicit action shows errors.
      });
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        triggerRefresh();
      }
    };
    window.addEventListener("focus", triggerRefresh);
    window.addEventListener("online", triggerRefresh);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.removeEventListener("focus", triggerRefresh);
      window.removeEventListener("online", triggerRefresh);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [activeCoordinatorNpub, optionACoordinatorRuntime, optionAElectionId, keypair?.nsec, signerNpub]);

  useEffect(() => {
    if (!activeCoordinatorNpub.trim() || !optionAElectionId.trim()) {
      return;
    }
    const localNsecMode = Boolean(keypair?.nsec?.trim() && !signerNpub.trim());
    if (!localNsecMode && !optionACoordinatorRuntime) {
      return;
    }
    const delaysMs = [1_500, 5_000, 12_000, 25_000];
    const timeoutIds = delaysMs.map((delayMs) => window.setTimeout(() => {
      void runOptionABackgroundProcessing().catch(() => {
        // Keep the burst best-effort; manual processing still surfaces errors.
      });
    }, delayMs));
    return () => {
      for (const timeoutId of timeoutIds) {
        window.clearTimeout(timeoutId);
      }
    };
  }, [activeCoordinatorNpub, optionACoordinatorRuntime, optionAElectionId, keypair?.nsec, signerNpub]);

  async function authorizePendingRequester(invitedNpub: string, options?: { statusTarget?: "known" | "admitted" }) {
    if (!optionACoordinatorRuntime) {
      setInviteFeedbackStatus("Questionnaire is still loading. Try approving this voter again in a moment.", options?.statusTarget);
      return;
    }
    const normalizedInvitedNpub = invitedNpub.trim();
    const approvalLockKey = `${optionAElectionId.trim()}:${normalizedInvitedNpub}`;
    if (!normalizedInvitedNpub) {
      return;
    }
    return runVoterApprovalLocked(optionAAuthorizeInFlightRef.current, approvalLockKey, async () => {
      console.info("[voter-approval] manual approval started", {
        electionId: optionAElectionId.trim(),
        hasVoterNpub: Boolean(normalizedInvitedNpub),
      });
      const noteInputId = `admitted-voter-note-${normalizedInvitedNpub}`;
      const noteDraft = participantNoteDraftsRef.current[noteInputId];
      const pendingSettings = pendingParticipantSettingsByNpub[normalizedInvitedNpub];
      const stagedSettings: PendingParticipantSettings | undefined = typeof noteDraft === "string"
        ? { ...pendingSettings, note: noteDraft }
        : pendingSettings;
      admitVotersToRoster([normalizedInvitedNpub], "manual", { silent: true });
      let roster = loadAdmittedVoters({ coordinatorNpub: activeCoordinatorNpub });
      if (stagedSettings) {
        const patch: { note?: string; proxyVoter?: boolean; ballotGroup?: string | null } = {};
        if (Object.prototype.hasOwnProperty.call(stagedSettings, "note")) {
          patch.note = stagedSettings.note;
        }
        if (typeof stagedSettings.proxyVoter === "boolean") {
          patch.proxyVoter = stagedSettings.proxyVoter;
        }
        if (Object.prototype.hasOwnProperty.call(stagedSettings, "ballotGroup")) {
          patch.ballotGroup = normaliseQuestionnaireBallotGroup(stagedSettings.ballotGroup);
        }
        roster = updateAdmittedVoter({
          coordinatorNpub: activeCoordinatorNpub,
          npub: normalizedInvitedNpub,
          patch,
        });
        refreshAdmittedVoterRoster(roster);
      }
      const credentialsPerVoter = (typeof stagedSettings?.proxyVoter === "boolean"
        ? stagedSettings.proxyVoter
        : roster[normalizedInvitedNpub]?.proxyVoter === true)
        ? 2
        : 1;
      const ballotGroup = Object.prototype.hasOwnProperty.call(stagedSettings ?? {}, "ballotGroup")
        ? normaliseQuestionnaireBallotGroup(stagedSettings?.ballotGroup)
        : normaliseQuestionnaireBallotGroup(roster[normalizedInvitedNpub]?.ballotGroup);
      optionACoordinatorRuntime.addWhitelistNpub(normalizedInvitedNpub, { credentialsPerVoter, ballotGroup });
      const runtimeWhitelistContainsVoter = Object.values(optionACoordinatorRuntime.getSnapshot()?.whitelist ?? {})
        .some((entry) => entry.invitedNpub.trim() === normalizedInvitedNpub);
      console.info("[voter-approval] runtime whitelist updated", {
        electionId: optionAElectionId.trim(),
        runtimeWhitelistContainsVoter,
      });
      setKnownVoterInviteRefreshNonce((value) => value + 1);
      const workerConfigSyncOptions = voterApprovalWorkerConfigSyncOptions({
        selectedDelegation: selectedActiveWorkerDelegation,
        electionId: optionAElectionId,
        approvedVoterNpub: normalizedInvitedNpub,
      });
      const workerConfigRequired = workerConfigSyncOptions !== null;
      setPendingParticipantSettingsByNpub((current) => {
        if (!current[normalizedInvitedNpub]) {
          return current;
        }
        const next = { ...current };
        delete next[normalizedInvitedNpub];
        return next;
      });
      delete participantNoteDraftsRef.current[noteInputId];
      setKnownVoterInviteRefreshNonce((value) => value + 1);
      setInviteFeedbackStatus(
        workerConfigRequired
          ? `Authorised ${deriveActorDisplayId(invitedNpub)}. Syncing audit proxy configuration; it can issue once that arrives.`
          : `Authorised ${deriveActorDisplayId(invitedNpub)}. Processing their pending ballot request...`,
        options?.statusTarget,
      );
      // Persisted whitelist state is synchronised before a worker can process this request.
      if (workerConfigSyncOptions) {
        // An approval must resend config even if an automatic sync was coalesced or deduped.
        const synced = await syncActiveWorkerElectionConfig(optionAElectionId, workerConfigSyncOptions).catch(() => false);
        if (!synced) {
          const skippedReason = lastWorkerConfigSyncSkipReasonRef.current;
          setInviteFeedbackStatus(
            skippedReason
              ? `Authorised ${deriveActorDisplayId(invitedNpub)}, but audit proxy configuration was skipped (${skippedReason}). Refresh and retry before the voter requests a ballot.`
              : `Authorised ${deriveActorDisplayId(invitedNpub)}, but the audit proxy configuration did not reach a relay. Keep the proxy online, then refresh and retry if the voter does not receive a ballot.`,
            options?.statusTarget,
          );
          return;
        }
      }
      const authorisation = await optionACoordinatorRuntime.authorizeRequester(invitedNpub, { credentialsPerVoter, ballotGroup });
      const needsScopedReplacementInvite = Boolean(ballotGroup) || authorisation.deferredVoterGroupMismatchCount > 0;
      if (needsScopedReplacementInvite) {
        const invite = await sendInviteToKnownVoter(normalizedInvitedNpub, {
          statusTarget: options?.statusTarget,
          syncWorkerConfig: false,
        });
        setInviteFeedbackStatus(
          invite?.dmDelivered
            ? `Authorised ${deriveActorDisplayId(invitedNpub)}. A group-specific ballot link was sent.`
            : `Authorised ${deriveActorDisplayId(invitedNpub)}. Send them a fresh group-specific invite link.`,
          options?.statusTarget,
        );
      }
      console.info("[voter-approval] manual approval finished", {
        electionId: optionAElectionId.trim(),
        workerConfigRequired,
      });
    }).catch((error) => {
      console.error("[voter-approval] manual approval failed", {
        electionId: optionAElectionId.trim(),
        error: "approval_failed",
      });
      setInviteFeedbackStatus(error instanceof Error ? error.message : "Authorisation failed.", options?.statusTarget);
    });
  }

  function requestParticipantApproval(npub: string) {
    const participantNpub = npub.trim();
    if (!participantNpub) {
      return;
    }
    if (participantGroupSavingByNpub[participantNpub]) {
      setQueuedParticipantApprovalByNpub((current) => ({ ...current, [participantNpub]: true }));
      return;
    }
    void runParticipantAction(
      participantNpub,
      "Approving...",
      () => authorizePendingRequester(participantNpub, { statusTarget: "admitted" }),
    );
  }

  useEffect(() => {
    for (const participantNpub of Object.keys(queuedParticipantApprovalByNpub)) {
      if (participantGroupSavingByNpub[participantNpub]) {
        continue;
      }
      setQueuedParticipantApprovalByNpub((current) => {
        if (!current[participantNpub]) {
          return current;
        }
        const next = { ...current };
        delete next[participantNpub];
        return next;
      });
      void runParticipantAction(
        participantNpub,
        "Approving...",
        () => authorizePendingRequester(participantNpub, { statusTarget: "admitted" }),
      );
    }
  }, [participantGroupSavingByNpub, queuedParticipantApprovalByNpub]);

  useEffect(() => {
    if (!optionACoordinatorRuntime || !optionAElectionId.trim() || optionAPendingAuthorizations.length === 0) {
      return;
    }
    const knownVoterSet = new Set(
      visibleOptionAKnownVoters
        .map((entry) => entry.invitedNpub.trim())
        .filter((value) => value.length > 0),
    );
    const runtimeWhitelist = optionACoordinatorRuntime.getSnapshot()?.whitelist ?? {};
    for (const pending of optionAPendingAuthorizations) {
      const invitedNpub = pending.invitedNpub.trim();
      if (!invitedNpub) {
        continue;
      }
      const isKnown = knownVoterSet.has(invitedNpub) || Boolean(runtimeWhitelist[invitedNpub]);
      if (!isKnown) {
        continue;
      }
      const key = `${optionAElectionId}:${invitedNpub}`;
      if (optionAAuthorizeInFlightRef.current.has(key)) {
        continue;
      }
      void authorizePendingRequester(invitedNpub, { statusTarget: "admitted" });
    }
  }, [optionACoordinatorRuntime, optionAElectionId, optionAPendingAuthorizations, visibleOptionAKnownVoters]);

  function restoreIdentity(nextNsec: string) {
    const trimmed = nextNsec.trim();
    const derivedNpub = deriveNpubFromNsec(trimmed);

    if (!trimmed || !derivedNpub) {
      setIdentityStatus("Enter a valid nsec.");
      return;
    }

    identityHydrationEpochRef.current += 1;
    const nextKeypair = {
      nsec: trimmed,
      npub: derivedNpub,
    };

    void saveSimpleActorState({
      role: "coordinator",
      keypair: nextKeypair,
      updatedAt: new Date().toISOString(),
    }, storagePassphrase ? { passphrase: storagePassphrase } : undefined);
    setKeypair(nextKeypair);
    setIdentityStatus("Identity restored from nsec.");
    setBackupStatus(null);
    setLeadCoordinatorNpub("");
    setFollowers([]);
    setSubCoordinators([]);
    setTicketDeliveries({});
    setAutoSendFollowers({});
    setPendingRequests([]);
    setDmAcknowledgements([]);
    setRegistrationStatus(null);
    setAssignmentStatus(null);
    setQuestionPrompt("Should the proposal pass?");
    setQuestionThresholdT("1");
    setQuestionThresholdN("1");
    setQuestionShareIndex("1");
    setRoundBlindPrivateKeys({});
    setRoundBlindKeyAnnouncements({});
    setPublishStatus(null);
    setCoordinatorControlCache(null);
    setCoordinatorControlView(null);
    setCoordinatorControlStateLabel(null);
    setShareAssignmentsInFlight(false);
    setLastSuccessfulShareAssignmentSignature('');
    setPublishedVotes([]);
    setSelectedVotingId("");
    setSelectedSubmittedVotingId('');
    setSubmittedVotes([]);
    setNewRoundMode(false);
    setActiveTab("configure");
    sentFollowAckStateRef.current = {};
    sentRosterStateRef.current = {};
    sentRequestAckIdsRef.current.clear();
    sentSubCoordinatorAckIdsRef.current.clear();
    sentAssignmentAckIdsRef.current.clear();
    autoShareAssignmentAttemptRef.current = '';
    coordinatorControlServiceRef.current = null;
    blindKeyDiagnosticsRef.current = createBlindKeyDiagnostics();
    roundBroadcastInFlightRef.current = null;
  }

  function handleLeadCoordinatorScanDetected(rawValue: string) {
    const scannedNpub = extractNpubFromScan(rawValue);
    if (!scannedNpub) {
      setLeadScannerStatus("QR did not contain a valid npub.");
      return false;
    }

    setLeadCoordinatorNpub(scannedNpub);
    if (scannedNpub.trim() !== (keypair?.npub ?? '')) {
      setQuestionShareIndex('');
    }
    setRegistrationStatus(null);
    setAssignmentStatus(null);
    setLeadScannerStatus(`Scanned ${scannedNpub.slice(0, 18)}...`);
    return true;
  }

  async function downloadBackup(passphrase?: string) {
    if (!keypair) {
      return;
    }

    const trimmedPassphrase = passphrase?.trim() ?? "";
    if (!trimmedPassphrase) {
      setBackupStatus("Enter a backup passphrase for the full local state backup.");
      return;
    }

    const cache = {
      leadCoordinatorNpub,
      nip65Enabled,
      followers,
      subCoordinators,
      ticketDeliveries,
      autoSendFollowers,
      pendingRequests,
      registrationStatus,
      assignmentStatus,
      questionPrompt,
      questionThresholdT,
      questionThresholdN,
      questionShareIndex,
      roundBlindPrivateKeys,
      roundBlindKeyAnnouncements,
      publishStatus,
      coordinatorControlCache,
      protocolStateCache,
      publishedVotes,
      selectedVotingId,
      selectedSubmittedVotingId,
      submittedVotes,
    } satisfies SimpleCoordinatorCache;

    await saveSimpleActorState({
      role: "coordinator",
      keypair: keypair as SimpleActorKeypair,
      updatedAt: new Date().toISOString(),
      cache,
    }, storagePassphrase ? { passphrase: storagePassphrase } : undefined);
    await downloadSimpleFullStateBackup({ passphrase: trimmedPassphrase });
    setBackupStatus("Encrypted full local state backup downloaded.");
  }

  async function restoreBackup(file: File, passphrase?: string) {
    try {
      const text = await file.text();
      const trimmedPassphrase = passphrase?.trim() ?? "";
      const fullBundle = parseSimpleFullStateBackupBundle(text)
        ?? (trimmedPassphrase ? await parseEncryptedSimpleFullStateBackupBundle(text, trimmedPassphrase) : null);
      if (fullBundle) {
        await restoreSimpleFullStateBackupBundle(fullBundle);
        setIdentityStatus("Full local state restored from backup.");
        setBackupStatus(`Full local state restored from ${fullBundle.exportedAt}. Reloading...`);
        window.setTimeout(() => window.location.reload(), 80);
        return;
      }
      if (!trimmedPassphrase && text.includes('"auditable-voting.full-state-backup.encrypted"')) {
        setBackupStatus("Enter the full local state backup passphrase.");
        return;
      }

      const bundle = parseSimpleActorBackupBundle(text)
        ?? (trimmedPassphrase ? await parseEncryptedSimpleActorBackupBundle(text, trimmedPassphrase) : null);
      if (!bundle || bundle.role !== "coordinator") {
        setBackupStatus("Backup file is not an organiser backup.");
        return;
      }

      await saveSimpleActorState({
        role: "coordinator",
        keypair: bundle.keypair,
        updatedAt: new Date().toISOString(),
        cache: bundle.cache,
      }, storagePassphrase ? { passphrase: storagePassphrase } : undefined);
      identityHydrationEpochRef.current += 1;
      setKeypair(bundle.keypair);
      setIdentityStatus("Full local state restored from backup.");
      setBackupStatus(`Backup restored from ${bundle.exportedAt}.`);
      const cache = (bundle.cache ?? null) as Partial<SimpleCoordinatorCache> | null;
      const fallbackCoordinatorNpubs = sortCoordinatorRoster(
        Array.isArray(cache?.subCoordinators)
          ? cache.subCoordinators.flatMap((application) => (
            application && typeof application.coordinatorNpub === "string"
              ? [application.coordinatorNpub]
              : []
          ))
          : [],
      );
      setLeadCoordinatorNpub(typeof cache?.leadCoordinatorNpub === "string" ? cache.leadCoordinatorNpub : "");
      setNip65Enabled(cache?.nip65Enabled === true);
      setFollowers(Array.isArray(cache?.followers) ? cache.followers : []);
      setSubCoordinators(Array.isArray(cache?.subCoordinators) ? cache.subCoordinators : []);
      setTicketDeliveries(
        cache?.ticketDeliveries && typeof cache.ticketDeliveries === "object" ? cache.ticketDeliveries : {},
      );
      setAutoSendFollowers(
        cache?.autoSendFollowers && typeof cache.autoSendFollowers === "object"
          ? cache.autoSendFollowers
          : {},
      );
      setPendingRequests(Array.isArray(cache?.pendingRequests) ? cache.pendingRequests : []);
      setDmAcknowledgements([]);
      setRegistrationStatus(typeof cache?.registrationStatus === "string" ? cache.registrationStatus : null);
      setAssignmentStatus(typeof cache?.assignmentStatus === "string" ? cache.assignmentStatus : null);
      setQuestionPrompt(typeof cache?.questionPrompt === "string" ? cache.questionPrompt : "Should the proposal pass?");
      setQuestionThresholdT(typeof cache?.questionThresholdT === "string" ? cache.questionThresholdT : "1");
      setQuestionThresholdN(typeof cache?.questionThresholdN === "string" ? cache.questionThresholdN : "1");
      setQuestionShareIndex(typeof cache?.questionShareIndex === "string" ? cache.questionShareIndex : "1");
      setRoundBlindPrivateKeys(
        cache?.roundBlindPrivateKeys && typeof cache.roundBlindPrivateKeys === "object"
          ? cache.roundBlindPrivateKeys as Record<string, SimpleBlindPrivateKey>
          : {},
      );
      setRoundBlindKeyAnnouncements(
        cache?.roundBlindKeyAnnouncements && typeof cache.roundBlindKeyAnnouncements === "object"
          ? cache.roundBlindKeyAnnouncements as Record<string, SimpleBlindKeyAnnouncement>
          : {},
      );
      setPublishStatus(typeof cache?.publishStatus === "string" ? cache.publishStatus : null);
      setCoordinatorControlCache(
        cache?.coordinatorControlCache && typeof cache.coordinatorControlCache === "object"
          ? cache.coordinatorControlCache as CoordinatorControlCache
          : null,
      );
      setPublishedVotes(
        Array.isArray(cache?.publishedVotes)
          ? cache.publishedVotes
            .map((vote) => normalizeLiveVoteSession(vote, fallbackCoordinatorNpubs))
            .filter((vote): vote is SimpleLiveVoteSession => vote !== null)
          : [],
      );
      setSelectedVotingId(typeof cache?.selectedVotingId === "string" ? cache.selectedVotingId : "");
      setSelectedSubmittedVotingId(
        typeof cache?.selectedSubmittedVotingId === 'string'
          ? cache.selectedSubmittedVotingId
          : '',
      );
      setSubmittedVotes(Array.isArray(cache?.submittedVotes) ? cache.submittedVotes : []);
      setNewRoundMode(false);
      setActiveTab("configure");
      sentFollowAckStateRef.current = {};
      sentRosterStateRef.current = {};
      sentRequestAckIdsRef.current.clear();
      sentSubCoordinatorAckIdsRef.current.clear();
      sentAssignmentAckIdsRef.current.clear();
    } catch {
      setBackupStatus("Backup restore failed.");
    }
  }

  async function unlockLocalState(passphrase: string) {
    const trimmed = passphrase.trim();
    if (!trimmed) {
      setStorageStatus("Enter the passphrase.");
      return;
    }

    try {
      const storedState = await loadSimpleActorStateWithOptions("coordinator", { passphrase: trimmed });
      if (!storedState?.keypair) {
        setStorageStatus("No organiser state was found.");
        return;
      }

      const cache = (storedState.cache ?? null) as Partial<SimpleCoordinatorCache> | null;
      const fallbackCoordinatorNpubs = sortCoordinatorRoster(
        Array.isArray(cache?.subCoordinators)
          ? cache.subCoordinators.flatMap((application) => (
            application && typeof application.coordinatorNpub === "string"
              ? [application.coordinatorNpub]
              : []
          ))
          : [],
      );
      setStoragePassphrase(trimmed);
      identityHydrationEpochRef.current += 1;
      setKeypair(storedState.keypair);
      setLeadCoordinatorNpub(typeof cache?.leadCoordinatorNpub === "string" ? cache.leadCoordinatorNpub : "");
      setFollowers(Array.isArray(cache?.followers) ? cache.followers : []);
      setSubCoordinators(Array.isArray(cache?.subCoordinators) ? cache.subCoordinators : []);
      setTicketDeliveries(cache?.ticketDeliveries && typeof cache.ticketDeliveries === "object" ? cache.ticketDeliveries : {});
      setAutoSendFollowers(
        cache?.autoSendFollowers && typeof cache.autoSendFollowers === "object"
          ? cache.autoSendFollowers
          : {},
      );
      setPendingRequests(Array.isArray(cache?.pendingRequests) ? cache.pendingRequests : []);
      setRegistrationStatus(typeof cache?.registrationStatus === "string" ? cache.registrationStatus : null);
      setAssignmentStatus(typeof cache?.assignmentStatus === "string" ? cache.assignmentStatus : null);
      setQuestionPrompt(typeof cache?.questionPrompt === "string" ? cache.questionPrompt : "Should the proposal pass?");
      setQuestionThresholdT(typeof cache?.questionThresholdT === "string" ? cache.questionThresholdT : "1");
      setQuestionThresholdN(typeof cache?.questionThresholdN === "string" ? cache.questionThresholdN : "1");
      setQuestionShareIndex(typeof cache?.questionShareIndex === "string" ? cache.questionShareIndex : "1");
      setRoundBlindPrivateKeys(cache?.roundBlindPrivateKeys && typeof cache.roundBlindPrivateKeys === "object" ? cache.roundBlindPrivateKeys as Record<string, SimpleBlindPrivateKey> : {});
      setRoundBlindKeyAnnouncements(cache?.roundBlindKeyAnnouncements && typeof cache.roundBlindKeyAnnouncements === "object" ? cache.roundBlindKeyAnnouncements as Record<string, SimpleBlindKeyAnnouncement> : {});
      setPublishStatus(typeof cache?.publishStatus === "string" ? cache.publishStatus : null);
      setCoordinatorControlCache(
        cache?.coordinatorControlCache && typeof cache.coordinatorControlCache === "object"
          ? cache.coordinatorControlCache as CoordinatorControlCache
          : null,
      );
      setPublishedVotes(
        Array.isArray(cache?.publishedVotes)
          ? cache.publishedVotes
            .map((vote) => normalizeLiveVoteSession(vote, fallbackCoordinatorNpubs))
            .filter((vote): vote is SimpleLiveVoteSession => vote !== null)
          : [],
      );
      setSelectedVotingId(typeof cache?.selectedVotingId === "string" ? cache.selectedVotingId : "");
      setSelectedSubmittedVotingId(typeof cache?.selectedSubmittedVotingId === "string" ? cache.selectedSubmittedVotingId : "");
      setSubmittedVotes(Array.isArray(cache?.submittedVotes) ? cache.submittedVotes : []);
      setNewRoundMode(false);
      setActiveTab("configure");
      setStorageLocked(false);
      setStorageStatus("Local organiser state unlocked.");
      setIdentityReady(true);
    } catch {
      setStorageStatus("Unlock failed.");
    }
  }

  async function protectLocalState(passphrase: string) {
    if (!passphrase.trim() || !keypair) {
      setStorageStatus("Enter a passphrase first.");
      return;
    }
    setStoragePassphrase(passphrase.trim());
    setStorageStatus("Local organiser state will be stored encrypted.");
  }

  async function disableLocalStateProtection(currentPassphrase?: string) {
    if (!keypair) {
      return;
    }
    if (!storagePassphrase && !currentPassphrase?.trim()) {
      setStorageStatus("Enter the current passphrase to remove protection.");
      return;
    }
    setStoragePassphrase("");
    setStorageStatus("Local organiser state protection removed.");
  }

  function getThresholdLabel() {
    const configuredT = Number.parseInt(questionThresholdT, 10);
    const configuredN = Number.parseInt(questionThresholdN, 10);
    if (configuredT > 0 && configuredN > 0) {
      return `${configuredT} of ${configuredN}`;
    }

    return "1 of 1";
  }

  function getThresholdNumbers() {
    const configuredT = Number.parseInt(questionThresholdT, 10);
    const configuredN = Number.parseInt(questionThresholdN, 10);
    if (configuredT > 0 && configuredN > 0) {
      return { thresholdT: configuredT, thresholdN: configuredN };
    }

    return { thresholdT: 1, thresholdN: 1 };
  }

  async function publishBlindKeyForRound(input: {
    votingId: string;
    blindPrivateKey: SimpleBlindPrivateKey;
    force?: boolean;
  }) {
    const coordinatorNsec = keypair?.nsec ?? "";
    const coordinatorNpub = keypair?.npub ?? "";
    const activeRound =
      publishedVotes.find((vote) => vote.votingId === input.votingId) ?? null;

    if (
      !coordinatorNsec ||
      !coordinatorNpub ||
      !activeRound ||
      !activeRound.authorizedCoordinatorNpubs.includes(coordinatorNpub)
    ) {
      return null;
    }

    const existingAnnouncement = roundBlindKeyAnnouncements[input.votingId];
    const existingAnnouncementKeyId = existingAnnouncement?.publicKey?.keyId;
    if (!input.force && existingAnnouncementKeyId === input.blindPrivateKey.keyId) {
      updateBlindKeyDiagnostics({
        blindKeyObservedBackLocally: true,
        blindKeyEventId: existingAnnouncement?.event.id ?? blindKeyDiagnosticsRef.current.blindKeyEventId,
      });
      return existingAnnouncement ?? null;
    }

    updateBlindKeyDiagnostics((current) => ({
      blindKeyPublishAttempted: true,
      blindKeyPublishStartedAt: new Date().toISOString(),
      blindKeyPublishAttemptCount: current.blindKeyPublishAttemptCount + 1,
      blindKeyPublishLastError: null,
    }));
    let result: Awaited<ReturnType<typeof publishSimpleBlindKeyAnnouncement>>;
    try {
      result = await publishSimpleBlindKeyAnnouncement({
        coordinatorNsec,
        votingId: input.votingId,
        publicKey: input.blindPrivateKey,
      });
    } catch (error) {
      updateBlindKeyDiagnostics({
        blindKeyPublishSucceeded: false,
        blindKeyPublishLastError: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }

    const nextAnnouncement: SimpleBlindKeyAnnouncement = {
      coordinatorNpub,
      votingId: input.votingId,
      publicKey: input.blindPrivateKey,
      createdAt: result.createdAt,
      event: result.event,
    };

    setRoundBlindKeyAnnouncements((current) => ({
      ...current,
      [input.votingId]: nextAnnouncement,
    }));
    updateBlindKeyDiagnostics({
      blindKeyPublishSucceeded: result.successes > 0,
      blindKeyPublishSucceededAt: result.successes > 0 ? new Date().toISOString() : null,
      blindKeyObservedBackLocally: true,
      blindKeyEventId: result.eventId,
      blindKeyRelayTargets: result.relayResults.map((entry) => entry.relay),
      blindKeyRelaySuccessCount: result.successes,
      blindKeyPublishLastError: result.successes > 0
        ? null
        : result.relayResults.find((entry) => !entry.success)?.error
          ?? "blind_key_publish_unconfirmed",
    });

    return nextAnnouncement;
  }

  async function republishActiveBlindKey() {
    if (!activeVotingId || !activeBlindPrivateKey) {
      return;
    }

    setPublishStatus("Republishing blind key...");

    try {
      const result = await publishBlindKeyForRound({
        votingId: activeVotingId,
        blindPrivateKey: activeBlindPrivateKey,
        force: true,
      });
      setPublishStatus(result ? "Blind key republished." : "Blind key republish failed.");
    } catch {
      setPublishStatus("Blind key republish failed.");
    }
  }

  async function ensureBlindKeyAnnouncementForRound(input: {
    votingId: string;
    blindPrivateKey: SimpleBlindPrivateKey;
    forceRepublish?: boolean;
  }) {
    const coordinatorNpub = keypair?.npub ?? "";
    if (!coordinatorNpub) {
      return null;
    }

    const existingAnnouncement = roundBlindKeyAnnouncements[input.votingId];
    if (existingAnnouncement && !input.forceRepublish) {
      updateBlindKeyDiagnostics({
        blindKeyObservedBackLocally: true,
        blindKeyEventId: existingAnnouncement.event.id,
      });
      return existingAnnouncement;
    }

    if (!input.forceRepublish) {
      try {
        const fetchedAnnouncement = await fetchLatestSimpleBlindKeyAnnouncement({
          coordinatorNpub,
          votingId: input.votingId,
        });
        if (fetchedAnnouncement) {
          setRoundBlindKeyAnnouncements((current) => ({
            ...current,
            [input.votingId]: fetchedAnnouncement,
          }));
          updateBlindKeyDiagnostics({
            blindKeyObservedBackLocally: true,
            blindKeyEventId: fetchedAnnouncement.event.id,
          });
          return fetchedAnnouncement;
        }
      } catch {
        // Fall through to republish with the local private key.
      }
    }

    return publishBlindKeyForRound({
      votingId: input.votingId,
      blindPrivateKey: input.blindPrivateKey,
      force: true,
    });
  }

  async function sendTicket(
    follower: SimpleCoordinatorFollower,
    options?: { preSendDelayMs?: number },
  ) {
    const coordinatorNpub = keypair?.npub ?? "";
    const coordinatorSecretKey = decodeNsec(keypair?.nsec ?? "");
    const votingId = selectedPublishedVote?.votingId ?? "";
    const prompt = selectedPublishedVote?.prompt ?? "";
    const matchingRequest = findLatestRoundRequest(pendingRequests, follower.voterNpub, votingId);

    if (
      !coordinatorNpub
      || !coordinatorSecretKey
      || !activeBlindPrivateKey
      || !matchingRequest
      || !coordinatorId
      || coordinatorId === "pending"
      || !votingId
      || !prompt
      || activeShareIndex <= 0
    ) {
      return;
    }

    if (options?.preSendDelayMs && options.preSendDelayMs > 0) {
      await wait(options.preSendDelayMs);
    }

    const keyAnnouncement = await ensureBlindKeyAnnouncementForRound({
      votingId,
      blindPrivateKey: activeBlindPrivateKey,
    });
    if (!keyAnnouncement) {
      setTicketDeliveries((current) => ({
        ...current,
        [`${follower.voterNpub}:${votingId}`]: {
          status: "Blind key announcement unavailable.",
          attempts: (current[`${follower.voterNpub}:${votingId}`]?.attempts ?? 0) + 1,
          lastAttemptAt: new Date().toISOString(),
        },
      }));
      return;
    }

    const ticketStatusKey = `${follower.voterNpub}:${votingId}`;
    setTicketDeliveries((current) => ({
      ...current,
      [ticketStatusKey]: {
        status: "Sending ticket...",
        requestId: matchingRequest.id,
        ticketBuiltAt: current[ticketStatusKey]?.ticketBuiltAt ?? new Date().toISOString(),
        ticketPublishStartedAt: new Date().toISOString(),
        ticketStillMissing: true,
        resendCount: (current[ticketStatusKey]?.attempts ?? 0) > 0
          ? (current[ticketStatusKey]?.resendCount ?? 0) + 1
          : (current[ticketStatusKey]?.resendCount ?? 0),
        attempts: (current[ticketStatusKey]?.attempts ?? 0) + 1,
        lastAttemptAt: new Date().toISOString(),
        relayResults: undefined,
      },
    }));

    try {
      if (activeShareIndex > 1) {
        await wait((activeShareIndex - 1) * SIMPLE_TICKET_SEND_STAGGER_MS);
      }
      const thresholdLabel = activeThresholdT && activeThresholdN
        ? `${activeThresholdT} of ${activeThresholdN}`
        : getThresholdLabel();
      const result = await sendSimpleRoundTicket({
        coordinatorSecretKey,
        blindPrivateKey: activeBlindPrivateKey,
        keyAnnouncementEvent: keyAnnouncement.event,
        recipientNpub: matchingRequest.replyNpub,
        coordinatorNpub,
        thresholdLabel,
        request: matchingRequest,
        votingPrompt: prompt,
        shareIndex: activeShareIndex,
        thresholdT: activeThresholdT,
        thresholdN: activeThresholdN,
        attemptNo: (ticketDeliveries[ticketStatusKey]?.attempts ?? 0) + 1,
        supersedesEventId: ticketDeliveries[ticketStatusKey]?.eventId,
        ticketId: ticketDeliveries[ticketStatusKey]?.responseId,
      });

      setTicketDeliveries((current) => {
        const previousDelivery = current[ticketStatusKey];
        const priorEventIds = Array.from(new Set([
          ...(previousDelivery?.priorEventIds ?? []),
          ...(previousDelivery?.eventId && previousDelivery.eventId !== result.eventId
            ? [previousDelivery.eventId]
            : []),
        ]));
        const priorResponseIds = Array.from(new Set([
          ...(previousDelivery?.priorResponseIds ?? []),
          ...(previousDelivery?.responseId && previousDelivery.responseId !== result.responseId
            ? [previousDelivery.responseId]
            : []),
        ]));

        return {
          ...current,
          [ticketStatusKey]: {
          status: result.successes > 0 ? "Ticket sent." : "Ticket send failed.",
          eventId: result.eventId,
          requestId: matchingRequest.id,
          responseId: result.responseId,
          resendCount: previousDelivery?.eventId
            ? (previousDelivery?.resendCount ?? 0) + 1
            : (previousDelivery?.resendCount ?? 0),
          ticketBuiltAt: previousDelivery?.ticketBuiltAt ?? new Date().toISOString(),
          ticketPublishStartedAt: previousDelivery?.ticketPublishStartedAt ?? new Date().toISOString(),
          ticketPublishSucceededAt: result.successes > 0 ? new Date().toISOString() : previousDelivery?.ticketPublishSucceededAt,
          ticketLastBackfillAttemptAt: previousDelivery?.ticketLastBackfillAttemptAt,
          ticketStillMissing: result.successes > 0,
          ticketRelayTargets: result.relayResults.map((entry) => entry.relay),
          ticketRelaySuccessCount: result.relayResults.filter((entry) => entry.success).length,
          ticketPublishEventKind: result.eventKind,
          ticketPublishEventCreatedAt: result.eventCreatedAt,
          ticketPublishEventTags: result.eventTags,
          ticketPublishEventContent: result.eventContent,
          priorEventIds,
          priorResponseIds,
          attempts: (previousDelivery?.attempts ?? 0) + 1,
          lastAttemptAt: new Date().toISOString(),
          relayResults: result.relayResults,
        },
        };
      });
    } catch {
      setTicketDeliveries((current) => ({
        ...current,
        [ticketStatusKey]: {
          status: "Ticket send failed.",
          requestId: matchingRequest.id,
          ticketBuiltAt: current[ticketStatusKey]?.ticketBuiltAt ?? new Date().toISOString(),
          ticketPublishStartedAt: current[ticketStatusKey]?.ticketPublishStartedAt ?? new Date().toISOString(),
          ticketStillMissing: true,
          attempts: current[ticketStatusKey]?.attempts ?? 1,
          lastAttemptAt: new Date().toISOString(),
          relayResults: undefined,
        },
      }));
    }
  }

  async function resendRoundInfo(follower: SimpleCoordinatorFollower) {
    const coordinatorNsec = keypair?.nsec ?? "";
    const votingId = selectedPublishedVote?.votingId ?? "";
    const prompt = selectedPublishedVote?.prompt ?? "";

    if (!coordinatorNsec || !votingId || !prompt || !activeBlindPrivateKey) {
      return;
    }

    const followerId = deriveActorDisplayId(follower.voterNpub);
    setPublishStatus(`Resending round info for Voter ${followerId}...`);

    try {
      let announcementRepublished = false;

      if (isLeadCoordinator) {
        const result = await publishSimpleLiveVote({
          coordinatorNsec,
          prompt,
          votingId,
          thresholdT: selectedPublishedVote?.thresholdT,
          thresholdN: selectedPublishedVote?.thresholdN,
          authorizedCoordinatorNpubs: selectedPublishedVote?.authorizedCoordinatorNpubs,
        });
        announcementRepublished = result.successes > 0;
      }

      const keyAnnouncement = await ensureBlindKeyAnnouncementForRound({
        votingId,
        blindPrivateKey: activeBlindPrivateKey,
        forceRepublish: true,
      });

      if (keyAnnouncement && (announcementRepublished || !isLeadCoordinator)) {
        setPublishStatus(`Round info resent for Voter ${followerId}.`);
      } else {
        setPublishStatus(`Round info resend failed for Voter ${followerId}.`);
      }
    } catch {
      setPublishStatus(`Round info resend failed for Voter ${followerId}.`);
    }
  }

  async function broadcastQuestion() {
    const prompt = questionPrompt.trim();

    if (!keypair?.nsec || !prompt || !isLeadCoordinator) {
      return;
    }

    pendingRoundOpenAttemptRef.current = true;

    const service = coordinatorControlServiceRef.current;
    if (!service) {
      setPublishStatus("Organiser control engine is not ready.");
      return;
    }

    if (!(await ensureCoordinatorControlGroupReady())) {
      return;
    }

    setPublishStatus("Proposing round open...");

    try {
      const threshold = getThresholdNumbers();
      const roundId = crypto.randomUUID();
      const result = await service.publishRoundOpenFlow({
        coordinatorNsec: keypair.nsec,
        roundId,
        prompt,
        thresholdT: threshold.thresholdT,
        thresholdN: threshold.thresholdN,
        roster: coordinatorHexRoster,
      });
      setCoordinatorControlCache(service.snapshot());
      setCoordinatorControlView(result.state);
      setCoordinatorControlStateLabel(
        formatCoordinatorControlStateLabel(
          result.state,
          coordinatorControlServiceRef.current?.getEngineStatus() ?? null,
        ),
      );
      pendingRoundOpenAttemptRef.current = false;
      setSelectedVotingId(roundId);
      setSelectedSubmittedVotingId(roundId);
      setPublishStatus(
        result.state.latest_round?.phase === "open"
          ? "Organiser round open agreed. Broadcasting vote..."
          : "Round-open proposal sent. Waiting for organiser approvals.",
      );
    } catch {
      setCoordinatorControlCache(service.snapshot());
      setCoordinatorControlView(service.getState());
      setCoordinatorControlStateLabel(
        formatCoordinatorControlStateLabel(
          service.getState(),
          coordinatorControlServiceRef.current?.getEngineStatus() ?? null,
        ),
      );
      pendingRoundOpenAttemptRef.current = false;
      setPublishStatus("Round-open proposal failed.");
    }
  }

  function selectRound(votingId: string) {
    setSelectedVotingId(votingId);
  }

  function selectTab(nextTab: CoordinatorTab) {
    setActiveTab(nextTab);
    if (nextTab === "messages" || nextTab === "settings") {
      setActiveReadinessItemId(null);
    }
    if (isMobileCoordinatorViewport()) {
      setSidebarCollapsed(true);
    }
  }

  useEffect(() => {
    const panel = document.querySelector<HTMLElement>('.simple-coordinator-page > .simple-voter-tab-panel');
    if (!panel) return;
    panel.tabIndex = -1;
    panel.focus({ preventScroll: true });
    document.documentElement.scrollTop = 0;
  }, [activeTab, participantNavSection]);

  function openQuestionnaireProxy(questionnaireId: string) {
    updateQuestionnaireRosterAnnouncement({ questionnaireId, state: null });
    selectTab("proxy");
  }

  const handleQuestionnaireReadinessChange = useCallback((items: QuestionnaireReadinessItem[]) => {
    setQuestionnaireReadinessItems(items);
  }, []);

  function startNewRound() {
    if (!canStartNewRound) {
      setAdmittedVoterStatus("Publish or open the questionnaire before starting a new round.");
      selectTab("configure");
      return;
    }
    let nextQuestionnaireId = "";
    if (typeof window !== "undefined") {
      nextQuestionnaireId = resetStoredQuestionnaireDraftId();
      window.dispatchEvent(new CustomEvent(QUESTIONNAIRE_ID_RESET_EVENT, {
        detail: { questionnaireId: nextQuestionnaireId },
      }));
    }
    setDraftQuestionnaireId(nextQuestionnaireId);
    setQuestionnaireRosterAnnouncement({
      questionnaireId: nextQuestionnaireId,
      state: "draft",
    });
    setNewRoundMode(true);
    selectTab("configure");
  }

  async function handlePublishedQuestionnaire(questionnaireId: string) {
    if (admittedVoterNpubs.length > 0) {
      await applyAdmissionRosterToCurrentQuestionnaire({
        questionnaireId,
        suppressUnchangedStatus: true,
      });
    }
    if (newRoundMode) {
      setNewRoundMode(false);
      setDraftQuestionnaireId("");
    }
    selectTab("proxy");
  }

  function openInviteVotersSection() {
    setParticipantNavSection('voters');
    selectTab("participants");
    if (typeof window === "undefined") {
      return;
    }
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const inviteSection = document.getElementById("coordinator-invite-voters-section");
        if (typeof inviteSection?.scrollIntoView !== "function") {
          return;
        }
        inviteSection.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
      });
    });
  }

  function handleReadinessAction(item: QuestionnaireReadinessItem) {
    const setupTargets: Partial<Record<NonNullable<QuestionnaireReadinessItem["action"]>, QuestionnaireSetupFocusTarget>> = {
      setup_basics: "basics",
      setup_questions: "questions",
    };
    const setupTarget = item.action ? setupTargets[item.action] : undefined;
    if (setupTarget) {
      setActiveReadinessItemId(item.id);
      selectTab("configure");
      setSetupFocusRequest((current) => ({
        target: setupTarget,
        signal: current.signal + 1,
      }));
      return;
    }
    if (item.action === "open_session") {
      setActiveReadinessItemId(item.id);
      selectTab("participants");
      return;
    }
    if (item.action === "setup_proxy") {
      setActiveReadinessItemId(item.id);
      selectTab("proxy");
      setProxySetupSignal((current) => current + 1);
      return;
    }
    if (item.action === "invite_voters") {
      openInviteVotersSection();
    }
  }

  function handleQuestionnairePrimaryPublishActionChange(nextAction: QuestionnairePrimaryPublishAction) {
    setQuestionnairePrimaryPublishAction((currentAction) => (
      currentAction?.label === nextAction?.label && currentAction?.disabled === nextAction?.disabled
        ? currentAction
        : nextAction
    ));
  }

  const setQuestionnaireRelaysInput = useCallback((value: string) => {
    setQuestionnaireRelaysInputState(value);
    writeStoredQuestionnaireRelayInput(value);
  }, []);

  function openQuestionnaireRelaySettings() {
    selectTab("settings");
    setRelaySettingsExpandSignal((current) => current + 1);
    if (typeof window === "undefined") {
      return;
    }
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        document.getElementById("coordinator-relays-settings")?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
      });
    });
  }

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const handleMenuNavigation = (event: Event) => {
      const nextTab = (event as CustomEvent<{ tab?: CoordinatorTab }>).detail?.tab;
      if (nextTab === "configure") {
        setNewRoundMode(false);
        setActiveTab("configure");
        if (window.matchMedia("(max-width: 900px)").matches) {
          setSidebarCollapsed(true);
        }
        return;
      }
      if (nextTab === "proxy" || nextTab === "participants" || nextTab === "messages" || nextTab === "settings") {
        setActiveTab(nextTab);
        if (window.matchMedia("(max-width: 900px)").matches) {
          setSidebarCollapsed(true);
        }
      }
    };
    window.addEventListener(SIMPLE_COORDINATOR_MENU_NAV_EVENT, handleMenuNavigation);
    return () => window.removeEventListener(SIMPLE_COORDINATOR_MENU_NAV_EVENT, handleMenuNavigation);
  }, []);

  async function submitToLeadCoordinator() {
    const coordinatorNpub = keypair?.npub ?? "";
    const coordinatorSecretKey = decodeNsec(keypair?.nsec ?? "");
    const nextLeadCoordinatorNpub = leadCoordinatorNpub.trim();

    if (
      !coordinatorNpub
      || !coordinatorSecretKey
      || !nextLeadCoordinatorNpub
      || nextLeadCoordinatorNpub === coordinatorNpub
      || coordinatorId === "pending"
    ) {
      return;
    }

    setRegistrationStatus("Notifying lead organiser...");

    try {
      const service = coordinatorControlServiceRef.current ?? (
        coordinatorElectionId && localCoordinatorHexPubkey
          ? await CoordinatorControlService.create({
            electionId: coordinatorElectionId,
            localPubkey: localCoordinatorHexPubkey,
            roster: coordinatorHexRoster,
            leadPubkey: isLeadCoordinator ? localCoordinatorHexPubkey : leadCoordinatorHexPubkey || null,
            engineKind: coordinatorRuntimeEngineKind,
            snapshot: coordinatorControlCache?.snapshot ?? null,
            onPublished: recordStartupPublishDiagnostic,
          })
          : null
      );
      if (service && coordinatorControlServiceRef.current !== service) {
        coordinatorControlServiceRef.current = service;
        setCoordinatorControlCache(service.snapshot());
        setCoordinatorControlView(service.getState());
        setCoordinatorControlStateLabel(
          formatCoordinatorControlStateLabel(service.getState(), service.getEngineStatus()),
        );
      }
      const mlsJoinPackage = service?.getEngineStatus().engine_kind === "open_mls"
        ? service.exportSupervisoryJoinPackage() ?? undefined
        : undefined;
      updateStartupDiagnostics((current) => ({
        mlsJoinPackagePublishAttemptCount: current.mlsJoinPackagePublishAttemptCount + 1,
        mlsJoinPackageLastPublishAt: new Date().toISOString(),
      }));
      const result = await sendSimpleSubCoordinatorJoin({
        coordinatorSecretKey,
        leadCoordinatorNpub: nextLeadCoordinatorNpub,
        coordinatorNpub,
        mlsJoinPackage,
      });
      updateStartupDiagnostics((current) => ({
        mlsJoinPackagePublishSuccessCount: current.mlsJoinPackagePublishSuccessCount + (result.successes > 0 ? 1 : 0),
        mlsJoinPackagePublishFailureCount: current.mlsJoinPackagePublishFailureCount + (result.successes > 0 ? 0 : 1),
        mlsJoinPackageLastRelayResults: result.relayResults.map((entry) => ({
          relay: entry.relay,
          success: entry.success,
          error: entry.error,
        })),
      }));

      setRegistrationStatus(
        result.successes > 0
          ? "Lead organiser notified. Waiting for share index assignment."
          : "Lead organiser notification failed.",
      );
    } catch {
      updateStartupDiagnostics((current) => ({
        mlsJoinPackagePublishFailureCount: current.mlsJoinPackagePublishFailureCount + 1,
      }));
      setRegistrationStatus("Lead organiser notification failed.");
    }
  }

  async function ensureCoordinatorControlGroupReady() {
    const service = coordinatorControlServiceRef.current;
    if (!service) {
      setPublishStatus("Organiser control engine is not ready.");
      return false;
    }

    const status = service.getEngineStatus();
    if (status.engine_kind !== "open_mls") {
      return true;
    }

    if (status.group_ready && (!isLeadCoordinator || getOutstandingMlsWelcomeAckNpubs().length === 0)) {
      return true;
    }

    if (!isLeadCoordinator) {
      setPublishStatus("Waiting for MLS welcome from the lead organiser.");
      return false;
    }

    if (mlsBootstrapInFlightRef.current) {
      setPublishStatus("Preparing organiser MLS group...");
      return false;
    }

    mlsBootstrapInFlightRef.current = true;
    setPublishStatus("Preparing organiser MLS group...");
    updateStartupDiagnostics((current) => ({
      mlsWelcomePublishAttemptCount: current.mlsWelcomePublishAttemptCount + 1,
      mlsWelcomeLastPublishAt: new Date().toISOString(),
    }));
    try {
      const joinPackages = subCoordinators
        .map((application) => application.mlsJoinPackage?.trim() ?? "")
        .filter((value) => value.length > 0);
      const welcomeBundle = service.bootstrapSupervisoryGroup(joinPackages);
      setCoordinatorControlCache(service.snapshot());
      setCoordinatorControlView(service.getState());
      setCoordinatorControlStateLabel(
        formatCoordinatorControlStateLabel(service.getState(), service.getEngineStatus()),
      );

      if (welcomeBundle) {
        const leadCoordinatorSecretKey = decodeNsec(keypair?.nsec ?? "");
        const leadCoordinatorNpub = keypair?.npub ?? "";
        if (!leadCoordinatorSecretKey || !leadCoordinatorNpub) {
          setPublishStatus("Organiser MLS bootstrap failed.");
          return false;
        }

        for (const application of subCoordinators) {
          const signature = `${coordinatorElectionId}:${application.id}:${welcomeBundle}`;
          if (sentMlsWelcomeStateRef.current[application.coordinatorNpub] === signature) {
            continue;
          }
          sentMlsWelcomeStateRef.current[application.coordinatorNpub] = signature;
          const welcomeResult = await sendSimpleCoordinatorMlsWelcome({
            leadCoordinatorSecretKey,
            leadCoordinatorNpub,
            coordinatorNpub: application.coordinatorNpub,
            electionId: coordinatorElectionId,
            welcomeBundle,
          });
          sentMlsWelcomeEventIdsRef.current[application.coordinatorNpub] = welcomeResult.eventId;
          updateStartupDiagnostics((current) => ({
            mlsWelcomePublishSuccessCount: current.mlsWelcomePublishSuccessCount + (welcomeResult.successes > 0 ? 1 : 0),
            mlsWelcomePublishFailureCount: current.mlsWelcomePublishFailureCount + (welcomeResult.successes > 0 ? 0 : 1),
            mlsWelcomeLastRelayResults: welcomeResult.relayResults.map((entry) => ({
              relay: entry.relay,
              success: entry.success,
              error: entry.error,
            })),
          }));
        }
      }

      const outstandingCoordinatorNpubs = subCoordinators
        .filter((application) => application.mlsJoinPackage?.trim())
        .map((application) => application.coordinatorNpub)
        .filter((coordinatorNpub) => {
          const welcomeEventId = sentMlsWelcomeEventIdsRef.current[coordinatorNpub];
          if (!welcomeEventId) {
            return true;
          }

          return !dmAcknowledgements.some((ack) => (
            ack.actorNpub === coordinatorNpub
            && ack.ackedAction === "simple_mls_welcome"
            && ack.ackedEventId === welcomeEventId
          ));
        });

      if (outstandingCoordinatorNpubs.length > 0) {
        setPublishStatus(
          `Waiting for MLS welcome acknowledgements from ${formatCoordinatorList(outstandingCoordinatorNpubs)}.`,
        );
        return false;
      }

      setPublishStatus(null);
      return service.getEngineStatus().group_ready;
    } catch {
      updateStartupDiagnostics((current) => ({
        mlsWelcomePublishFailureCount: current.mlsWelcomePublishFailureCount + 1,
      }));
      setPublishStatus("Organiser MLS bootstrap failed.");
      return false;
    } finally {
      mlsBootstrapInFlightRef.current = false;
    }
  }

  async function distributeShareIndexes(options?: {
    automatic?: boolean;
    signature?: string;
  }) {
    const leadCoordinatorSecretKey = decodeNsec(keypair?.nsec ?? '');
    const leadCoordinatorNpub = keypair?.npub ?? '';

    if (
      !isLeadCoordinator ||
      !leadCoordinatorSecretKey ||
      !leadCoordinatorNpub ||
      subCoordinators.length === 0
    ) {
      return;
    }

    setShareAssignmentsInFlight(true);
    setAssignmentStatus(
      options?.automatic
        ? 'Sending share indexes automatically...'
        : 'Sending share indexes...',
    );

    try {
      const thresholdN = Number.parseInt(questionThresholdN, 10) || undefined;
      const sortedApplications = [...subCoordinators].sort(
        (left, right) =>
          left.createdAt.localeCompare(right.createdAt) ||
          left.coordinatorNpub.localeCompare(right.coordinatorNpub),
      );

      const results = await Promise.all(
        sortedApplications.map(async (application, index) => {
          const shareIndex = index + 2;
          const result = await sendSimpleShareAssignment({
            leadCoordinatorSecretKey,
            leadCoordinatorNpub,
            coordinatorNpub: application.coordinatorNpub,
            shareIndex,
            thresholdN,
          });
          return result.successes > 0;
        }),
      );

      setAssignmentStatus(
        results.every(Boolean)
          ? options?.automatic
            ? 'Share indexes sent automatically.'
            : 'Share indexes sent.'
          : 'Some share index assignments failed.',
      );
      if (results.every(Boolean) && options?.signature) {
        setLastSuccessfulShareAssignmentSignature(options.signature);
      }
    } catch {
      setAssignmentStatus('Share index distribution failed.');
    } finally {
      setShareAssignmentsInFlight(false);
    }
  }

  useEffect(() => {
    const knownFollowerNpubs = new Set(followers.map((follower) => follower.voterNpub));
    setAutoSendFollowers((current) => {
      let changed = false;
      const next = Object.fromEntries(
        Object.entries(current).filter(([voterNpub]) => {
          const keep = knownFollowerNpubs.has(voterNpub);
          if (!keep) {
            changed = true;
          }
          return keep;
        }),
      );
      return changed ? next : current;
    });
  }, [followers]);

  const selectedRoundId = selectedSubmittedVote?.votingId ?? "";
  const selectedRoundSummary = useMemo(
    () => derivedProtocolState?.ballot_state.round_summaries.find((summary) => summary.round_id === selectedRoundId) ?? null,
    [derivedProtocolState, selectedRoundId],
  );
  const acceptedVotes = useMemo(
    () => derivedProtocolState?.ballot_state.accepted_ballots.filter((entry) => entry.round_id === selectedRoundId) ?? [],
    [derivedProtocolState, selectedRoundId],
  );
  const rejectedVotes = useMemo(
    () => derivedProtocolState?.ballot_state.rejected_ballots.filter((entry) => entry.round_id === selectedRoundId) ?? [],
    [derivedProtocolState, selectedRoundId],
  );
  const validYesCount = selectedRoundSummary?.yes_count ?? 0;
  const validNoCount = selectedRoundSummary?.no_count ?? 0;
  const yesValidatedVotes = acceptedVotes.filter((entry) => entry.choice === "Yes");
  const noValidatedVotes = acceptedVotes.filter((entry) => entry.choice === "No");
  const yesRejectedVotes = rejectedVotes.filter((entry) => entry.choice === "Yes");
  const noRejectedVotes = rejectedVotes.filter((entry) => entry.choice === "No");
  const activeAcceptedVotes = useMemo(
    () => derivedProtocolState?.ballot_state.accepted_ballots.filter(
      (entry) => entry.round_id === (selectedPublishedVote?.votingId ?? ""),
    ) ?? [],
    [derivedProtocolState, selectedPublishedVote?.votingId],
  );
  const activeRejectedVotes = useMemo(
    () => derivedProtocolState?.ballot_state.rejected_ballots.filter(
      (entry) => entry.round_id === (selectedPublishedVote?.votingId ?? ""),
    ) ?? [],
    [derivedProtocolState, selectedPublishedVote?.votingId],
  );
  const activeAcceptedTicketIds = useMemo(
    () =>
      new Set(
        activeAcceptedVotes
          .map((vote) => vote.ticket_id?.trim())
          .filter((value): value is string => Boolean(value)),
      ),
    [activeAcceptedVotes],
  );
  const activeAcceptedRequestIds = useMemo(
    () =>
      new Set(
        activeAcceptedVotes
          .map((vote) => vote.request_id?.trim())
          .filter((value): value is string => Boolean(value)),
      ),
    [activeAcceptedVotes],
  );
  const activeAcceptedVoterPubkeys = useMemo(
    () =>
      new Set(
        activeAcceptedVotes
          .map((vote) => vote.voter_pubkey?.trim())
          .filter((value): value is string => Boolean(value)),
      ),
    [activeAcceptedVotes],
  );
  const acceptedBallotsByRequestId = useMemo(() => {
    const map = new Map<string, Array<{
      eventId: string;
      requestId?: string;
      ticketId?: string;
      roundId: string;
      voterPubkey: string;
      choice: string;
    }>>();
    for (const ballot of activeAcceptedVotes) {
      const key = ballot.request_id?.trim();
      if (!key) {
        continue;
      }
      const next = map.get(key) ?? [];
      next.push({
        eventId: ballot.event_id,
        requestId: ballot.request_id,
        ticketId: ballot.ticket_id,
        roundId: ballot.round_id,
        voterPubkey: ballot.voter_pubkey,
        choice: ballot.choice,
      });
      map.set(key, next);
    }
    return map;
  }, [activeAcceptedVotes]);
  const acceptedBallotsByTicketId = useMemo(() => {
    const map = new Map<string, Array<{
      eventId: string;
      requestId?: string;
      ticketId?: string;
      roundId: string;
      voterPubkey: string;
      choice: string;
    }>>();
    for (const ballot of activeAcceptedVotes) {
      const key = ballot.ticket_id?.trim();
      if (!key) {
        continue;
      }
      const next = map.get(key) ?? [];
      next.push({
        eventId: ballot.event_id,
        requestId: ballot.request_id,
        ticketId: ballot.ticket_id,
        roundId: ballot.round_id,
        voterPubkey: ballot.voter_pubkey,
        choice: ballot.choice,
      });
      map.set(key, next);
    }
    return map;
  }, [activeAcceptedVotes]);
  const deliveryCompletionAcknowledgements = useMemo(() => {
    if (!selectedPublishedVote?.votingId) {
      return [] as Array<{ actorNpub: string; ackedAction: string; ackedEventId: string; responseId: string }>;
    }
    const synthetic: Array<{ actorNpub: string; ackedAction: string; ackedEventId: string; responseId: string }> = [];
    for (const [key, delivery] of Object.entries(ticketDeliveries)) {
      const [voterNpub, votingId] = key.split(":");
      if (votingId !== selectedPublishedVote.votingId) {
        continue;
      }
      const responseId = delivery.responseId?.trim();
      if (!responseId || !activeAcceptedTicketIds.has(responseId)) {
        continue;
      }
      synthetic.push({
        actorNpub: voterNpub,
        ackedAction: "simple_round_ticket",
        ackedEventId: responseId,
        responseId,
      });
    }
    return synthetic;
  }, [activeAcceptedTicketIds, selectedPublishedVote?.votingId, ticketDeliveries]);
  const submittedVoteNumbers = useMemo(() => {
    const nextNumbers = new Map<string, number>();
    [...acceptedVotes, ...rejectedVotes].forEach((entry, index) => {
      nextNumbers.set(entry.event_id, index + 1);
    });
    return nextNumbers;
  }, [acceptedVotes, rejectedVotes]);
  const visibleFollowers = activeVotingId
    ? followers.filter((follower) => !follower.votingId || follower.votingId === activeVotingId)
    : followers;
  const canIssueTickets = Boolean(
    keypair?.nsec &&
    activeBlindPrivateKey &&
    !isCourseFeedbackMode &&
    (isLeadCoordinator || activeShareIndex > 0),
  );
  const coordinatorFollowerRows = useMemo(() => buildCoordinatorFollowerRowsRust({
    followers,
    selectedPublishedVotingId: selectedPublishedVote?.votingId ?? null,
    pendingRequests: pendingRequests.map((request) => ({
      voterNpub: request.voterNpub,
      votingId: request.votingId,
      createdAt: request.createdAt,
    })),
    ticketDeliveries,
    acknowledgements: [
      ...dmAcknowledgements.map((ack) => ({
        actorNpub: ack.actorNpub,
        ackedAction: ack.ackedAction,
        ackedEventId: ack.ackedEventId,
        responseId: ack.responseId,
      })),
      ...deliveryCompletionAcknowledgements,
    ],
    canIssueTickets,
  }), [
    canIssueTickets,
    dmAcknowledgements,
    deliveryCompletionAcknowledgements,
    followers,
    pendingRequests,
    selectedPublishedVote?.votingId,
    ticketDeliveries,
  ]);
  const enhancedCoordinatorFollowerRows = useMemo(() => coordinatorFollowerRows.map((row) => {
    const selectedVotingId = selectedPublishedVote?.votingId ?? "";
    const ticketStatusKey = selectedVotingId ? `${row.voterNpub}:${selectedVotingId}` : "";
    const delivery = ticketStatusKey ? ticketDeliveries[ticketStatusKey] : undefined;
    const ticketSent = Boolean(delivery?.status?.startsWith("Ticket sent."));
    const ackSeen = Boolean(
      row.receipt?.tone === "ok"
      || (delivery?.responseId
        && dmAcknowledgements.some((ack) => (
          ack.ackedAction === "simple_round_ticket"
          && ack.responseId === delivery.responseId
        ))),
    );
    const requestId = delivery?.requestId?.trim() || pendingRequests.find(
      (request) =>
        request.voterNpub === row.voterNpub
        && request.votingId === selectedVotingId,
    )?.id?.trim();
    const requestMailboxId = (
      requestId
        ? pendingRequests.find((request) => request.id === requestId)?.mailboxId
        : pendingRequests.find(
          (request) =>
            request.voterNpub === row.voterNpub
            && request.votingId === selectedVotingId,
        )?.mailboxId
    )?.trim();
    const ticketPublishMailboxId = Array.isArray(delivery?.ticketPublishEventTags)
      ? delivery.ticketPublishEventTags.find((tag) => tag[0] === "mailbox")?.[1]?.trim()
      : undefined;
    const mailboxIdConsistentPublishRequest = Boolean(
      requestMailboxId
      && ticketPublishMailboxId
      && requestMailboxId === ticketPublishMailboxId,
    );
    const ticketId = delivery?.responseId?.trim();
    const acceptedByTicket = Boolean(ticketId && activeAcceptedTicketIds.has(ticketId));
    const acceptedByRequest = Boolean(requestId && activeAcceptedRequestIds.has(requestId));
    const acceptedByVoterPubkeyFallback = activeAcceptedVoterPubkeys.has(row.voterNpub);
    const ballotAccepted = Boolean(
      acceptedByTicket
      || acceptedByRequest
      || acceptedByVoterPubkeyFallback,
    );
    const ticketDeliveryConfirmed = isDeliveryConfirmed({ ackSeen, ballotAccepted });
    const attempts = Number(delivery?.attempts ?? 0);
    const publishStarted = Boolean(delivery?.ticketPublishStartedAt);
    const publishSucceeded = Boolean(delivery?.ticketPublishSucceededAt);
    const publishSucceededAtMs = Date.parse(delivery?.ticketPublishSucceededAt ?? "");
    const observeRecoveryAgeElapsed = Number.isFinite(publishSucceededAtMs)
      ? nowMs - publishSucceededAtMs >= ticketObserveRecoveryAgeMs
      : false;
    const retryAgeElapsed = Boolean(
      delivery?.lastAttemptAt
      && Number.isFinite(Date.parse(delivery.lastAttemptAt))
      && nowMs - Date.parse(delivery.lastAttemptAt) >= ticketRetryMinAgeMs,
    );
    let resendBlockedReason: string | null = null;
    if (ticketDeliveryConfirmed) {
      resendBlockedReason = "ticket_already_observed";
    } else if (!delivery) {
      resendBlockedReason = "publish_not_started";
    } else if (!publishStarted) {
      resendBlockedReason = "publish_not_started";
    } else if (attempts >= ticketRetryMaxAttempts) {
      resendBlockedReason = "retry_cap_reached";
    } else if (publishSucceeded && !observeRecoveryAgeElapsed) {
      resendBlockedReason = "observe_recovery_age_not_elapsed";
    } else if (publishSucceeded && !delivery?.ticketLastBackfillAttemptAt) {
      resendBlockedReason = "backfill_not_attempted";
    } else if (!retryAgeElapsed) {
      resendBlockedReason = "retry_age_not_elapsed";
    }
    const resendEligible = resendBlockedReason === null;

    const receipt = ballotAccepted
      ? { tone: "ok", text: "Valid ballot accepted." }
      : ticketSent && !ackSeen
        ? { tone: "pending", text: "Ticket issued. Waiting for acknowledgement or valid ballot submission." }
        : row.receipt;
    const ticketStillMissing = Boolean(ticketSent && !ballotAccepted && !ackSeen);
    const rowInFlight = autoSendInFlightRef.current.has(ticketStatusKey);
    const requestCreatedAtMs = requestId
      ? Date.parse(
        pendingRequests.find((request) => request.id === requestId)?.createdAt ?? "",
      )
      : Number.NaN;
    const sendAttempted = Boolean(delivery?.attempts && delivery.attempts > 0);
    const sendStartedAt = delivery?.ticketPublishStartedAt ?? null;
    let sendBlockedReason: string | null = null;
    if (isCourseFeedbackMode) {
      sendBlockedReason = "course_feedback_legacy_round_bypassed";
    } else if (!selectedVotingId) {
      sendBlockedReason = "no_active_round";
    } else if (!autoSendFollowers[row.voterNpub]) {
      sendBlockedReason = "not_selected_for_auto_send";
    } else if (ticketDeliveryConfirmed) {
      sendBlockedReason = "ticket_already_complete";
    } else if (!requestId) {
      sendBlockedReason = "waiting_for_request";
    } else if (!row.canSendTicket) {
      sendBlockedReason = "row_not_sendable";
    } else if (Boolean(delivery?.ticketPublishStartedAt)) {
      sendBlockedReason = "ticket_already_started";
    } else if (rowInFlight) {
      sendBlockedReason = "send_in_flight";
    } else if (autoSendInFlightRef.current.size >= ticketSendMaxConcurrency) {
      sendBlockedReason = "concurrency_limit";
    }
    const sendEligible = sendBlockedReason === null;

    return {
      ...row,
      receipt,
      ackSeen,
      ballotAccepted,
      acceptedByRequest,
      acceptedByTicket,
      acceptedByVoterPubkeyFallback,
      requestId,
      requestMailboxId,
      ticketId,
      ticketPublishMailboxId,
      mailboxIdConsistentPublishRequest,
      ticketDeliveryConfirmed,
      ticketSent,
      ticketPublishEventId: delivery?.eventId ?? null,
      ticketBuiltAt: delivery?.ticketBuiltAt,
      ticketPublishStartedAt: delivery?.ticketPublishStartedAt,
      ticketPublishSucceededAt: delivery?.ticketPublishSucceededAt,
      ticketLastBackfillAttemptAt: delivery?.ticketLastBackfillAttemptAt,
      ticketResentCount: delivery?.resendCount ?? 0,
      ticketRelayTargets: delivery?.ticketRelayTargets ?? [],
      ticketRelaySuccessCount: delivery?.ticketRelaySuccessCount ?? 0,
      ticketRelayResults: delivery?.relayResults ?? [],
      ticketPublishEventKind: delivery?.ticketPublishEventKind ?? null,
      ticketPublishEventCreatedAt: delivery?.ticketPublishEventCreatedAt ?? null,
      ticketPublishEventTags: delivery?.ticketPublishEventTags ?? [],
      ticketPublishEventContent: delivery?.ticketPublishEventContent ?? null,
      ticketStillMissing,
      sendEligible,
      sendBlockedReason,
      sendAttempted,
      sendStartedAt,
      requestCreatedAtMs: Number.isFinite(requestCreatedAtMs) ? requestCreatedAtMs : null,
      resendEligible,
      resendBlockedReason,
    };
  }), [
    activeAcceptedRequestIds,
    activeAcceptedTicketIds,
    activeAcceptedVoterPubkeys,
    autoSendFollowers,
    coordinatorFollowerRows,
    dmAcknowledgements,
    isCourseFeedbackMode,
    ticketSendMaxConcurrency,
    pendingRequests,
    nowMs,
    selectedPublishedVote?.votingId,
    ticketObserveRecoveryAgeMs,
    ticketRetryMaxAttempts,
    ticketRetryMinAgeMs,
    ticketDeliveries,
  ]);
  useEffect(() => {
    const waitingForAcknowledgements = enhancedCoordinatorFollowerRows.filter(
      (row) => row.ticketSent && !row.ackSeen,
    ).length;
    const waitingForCompletionConfirmation = enhancedCoordinatorFollowerRows.filter(
      (row) => row.ticketSent && !row.ticketDeliveryConfirmed,
    ).length;
    const sendQueueEligibleCount = enhancedCoordinatorFollowerRows.filter((row) => row.sendEligible).length;
    const sendQueueStartedCount = enhancedCoordinatorFollowerRows.filter((row) => row.sendAttempted).length;
    const sendQueueBlockedRows = enhancedCoordinatorFollowerRows.filter((row) => !row.sendEligible);
    const sendQueueBlockedCount = sendQueueBlockedRows.length;
    const sendQueueBlockedReasons = sendQueueBlockedRows.reduce((acc, row) => {
      const key = String(row.sendBlockedReason ?? "unknown");
      acc[key] = (acc[key] ?? 0) + 1;
      return acc;
    }, {} as Record<string, number>);
    const sendQueueInFlightCount = autoSendInFlightRef.current.size;
    const sendQueueUnsentCount = enhancedCoordinatorFollowerRows.filter((row) => !row.sendAttempted).length;
    const ticketSendStartedTimestamps = enhancedCoordinatorFollowerRows
      .map((row) => Date.parse(row.sendStartedAt ?? ""))
      .filter((value) => Number.isFinite(value));
    const lastTicketSendStartedAt = ticketSendStartedTimestamps.length > 0
      ? new Date(Math.max(...ticketSendStartedTimestamps)).toISOString()
      : null;
    const roundOpenAt = selectedPublishedVote?.createdAt ?? null;
    const matchedRequestIds = new Set(
      enhancedCoordinatorFollowerRows
        .filter((row) => row.ballotAccepted && row.requestId)
        .map((row) => String(row.requestId)),
    );
    const matchedTicketIds = new Set(
      enhancedCoordinatorFollowerRows
        .filter((row) => row.ballotAccepted && row.ticketId)
        .map((row) => String(row.ticketId)),
    );
    const unmatchedAcceptedBallots = activeAcceptedVotes
      .filter((entry) => {
        const requestId = entry.request_id?.trim();
        const ticketId = entry.ticket_id?.trim();
        if (!requestId && !ticketId) {
          return true;
        }
        return Boolean(
          (requestId && !matchedRequestIds.has(requestId))
          || (ticketId && !matchedTicketIds.has(ticketId)),
        );
      })
      .map((entry) => ({
        eventId: entry.event_id,
        voterPubkey: entry.voter_pubkey,
        requestId: entry.request_id,
        ticketId: entry.ticket_id,
        roundId: entry.round_id,
      }));
    const rowsWithoutAcceptedBallot = enhancedCoordinatorFollowerRows
      .filter((row) => !row.ballotAccepted)
      .map((row) => ({
        voterPubkey: row.voterNpub,
        ticketSent: row.ticketSent,
        requestId: row.requestId ?? null,
        requestMailboxId: row.requestMailboxId ?? null,
        ticketId: row.ticketId ?? null,
      }));
    const ticketPublishStartedCount = enhancedCoordinatorFollowerRows.filter(
      (row) => Boolean(row.ticketPublishStartedAt),
    ).length;
    const ticketPublishSucceededCount = enhancedCoordinatorFollowerRows.filter(
      (row) => Boolean(row.ticketPublishSucceededAt),
    ).length;
    const ticketStillMissingCount = enhancedCoordinatorFollowerRows.filter(
      (row) => row.ticketStillMissing,
    ).length;
    const ticketResentCount = enhancedCoordinatorFollowerRows.reduce(
      (total, row) => total + Number(row.ticketResentCount ?? 0),
      0,
    );
    const owner = globalThis as typeof globalThis & {
      __simpleCoordinatorDebug?: unknown;
    };
    owner.__simpleCoordinatorDebug = {
      engineStatus: coordinatorEngineStatus,
      runtimeReadiness: coordinatorRuntimeReadiness,
      startupDiagnostics: startupDiagnosticsRef.current,
      blindKeyDiagnostics: blindKeyDiagnosticsRef.current,
      controlStateLabel: coordinatorControlStateLabel,
      waitingForAcknowledgements,
      waitingForCompletionConfirmation,
      sendQueueEligibleCount,
      sendQueueStartedCount,
      sendQueueBlockedCount,
      sendQueueBlockedReasons,
      deploymentMode,
      courseFeedbackAcceptanceEnabled: isCourseFeedbackMode,
      legacyRoundGatingBypassed: isCourseFeedbackMode,
      optionAQueueProcessing: optionAQueueProcessingDebug,
      sendQueueInFlightCount,
      sendQueueUnsentCount,
      roundOpenAt,
      lastTicketSendStartedAt,
      ticketPublishStartedCount,
      ticketPublishSucceededCount,
      ticketStillMissingCount,
      ticketResentCount,
      acceptedBallotCount: activeAcceptedVotes.length,
      rejectedBallotCount: activeRejectedVotes.length,
      acceptedBallotsByRequestId: Array.from(acceptedBallotsByRequestId.entries()),
      acceptedBallotsByTicketId: Array.from(acceptedBallotsByTicketId.entries()),
      unmatchedAcceptedBallots,
      rowsWithoutAcceptedBallot,
      acceptedBallots: activeAcceptedVotes.map((entry) => ({
        eventId: entry.event_id,
        voterPubkey: entry.voter_pubkey,
        requestId: entry.request_id,
        ticketId: entry.ticket_id,
        roundId: entry.round_id,
      })),
      rejectedBallots: activeRejectedVotes.map((entry) => ({
        eventId: entry.event_id,
        voterPubkey: entry.voter_pubkey,
        code: entry.reason.code,
        detail: entry.reason.detail,
      })),
      voters: enhancedCoordinatorFollowerRows.map((row) => ({
        voterPubkey: row.voterNpub,
        ticketSent: row.ticketSent,
        ticketAckSeen: row.ackSeen,
        ballotAccepted: row.ballotAccepted,
        acceptedByRequest: row.acceptedByRequest,
        acceptedByTicket: row.acceptedByTicket,
        requestId: row.requestId,
        ticketPublishEventId: row.ticketPublishEventId,
        requestMailboxId: row.requestMailboxId,
        ticketPublishMailboxId: row.ticketPublishMailboxId,
        mailboxIdConsistentPublishRequest: row.mailboxIdConsistentPublishRequest,
        ticketId: row.ticketId,
        ticketBuiltAt: row.ticketBuiltAt,
        ticketPublishStartedAt: row.ticketPublishStartedAt,
        ticketPublishSucceededAt: row.ticketPublishSucceededAt,
        ticketLastBackfillAttemptAt: row.ticketLastBackfillAttemptAt,
        ticketResentCount: row.ticketResentCount,
        ticketRelayTargets: row.ticketRelayTargets,
        ticketRelaySuccessCount: row.ticketRelaySuccessCount,
        ticketRelayResults: row.ticketRelayResults,
        ticketPublishEventKind: row.ticketPublishEventKind,
        ticketPublishEventCreatedAt: row.ticketPublishEventCreatedAt,
        ticketPublishEventTags: row.ticketPublishEventTags,
        ticketPublishEventContent: row.ticketPublishEventContent,
        ticketStillMissing: row.ticketStillMissing,
        sendEligible: row.sendEligible,
        sendBlockedReason: row.sendBlockedReason,
        sendAttempted: row.sendAttempted,
        sendStartedAt: row.sendStartedAt,
        requestCreatedAtMs: row.requestCreatedAtMs,
        resendEligible: row.resendEligible,
        resendBlockedReason: row.resendBlockedReason,
        ticketDeliveryConfirmed: row.ticketDeliveryConfirmed,
      })),
    };
  }, [
    acceptedBallotsByRequestId,
    acceptedBallotsByTicketId,
    blindKeyDiagnosticsVersion,
    deploymentMode,
    isCourseFeedbackMode,
    selectedPublishedVote?.createdAt,
    coordinatorControlStateLabel,
    coordinatorEngineStatus,
    coordinatorRuntimeReadiness,
    activeAcceptedVotes,
    activeRejectedVotes,
    enhancedCoordinatorFollowerRows,
    optionAQueueProcessingDebug,
  ]);
  const expectedSubCoordinatorCount = Math.max(0, (Number.parseInt(questionThresholdN, 10) || 1) - 1);
  const voteBroadcasted = publishStatus?.startsWith("Vote broadcast.") ?? false;
  const desiredShareAssignmentSignature = useMemo(
    () =>
      isLeadCoordinator && subCoordinators.length > 0
        ? buildShareAssignmentSignature(
            subCoordinators,
            Number.parseInt(questionThresholdN, 10) || undefined,
          )
        : '',
    [isLeadCoordinator, questionThresholdN, subCoordinators],
  );
  const shareAssignmentsCurrent = Boolean(
    desiredShareAssignmentSignature &&
    lastSuccessfulShareAssignmentSignature === desiredShareAssignmentSignature,
  );
  const shareAssignmentButtonLabel = !subCoordinators.length
    ? 'No share indexes needed'
    : shareAssignmentsInFlight
      ? 'Sending share indexes...'
      : shareAssignmentsCurrent
        ? 'Resend share indexes'
        : assignmentStatus?.toLowerCase().includes('fail') ||
            assignmentStatus?.toLowerCase().includes('some')
          ? 'Retry share indexes'
          : 'Send share indexes';

  useEffect(() => {
    if (!desiredShareAssignmentSignature) {
      autoShareAssignmentAttemptRef.current = '';
      setLastSuccessfulShareAssignmentSignature('');
    }
  }, [desiredShareAssignmentSignature]);

  useEffect(() => {
    if (
      !isLeadCoordinator ||
      !desiredShareAssignmentSignature ||
      shareAssignmentsInFlight ||
      autoShareAssignmentAttemptRef.current === desiredShareAssignmentSignature
    ) {
      return;
    }

    autoShareAssignmentAttemptRef.current = desiredShareAssignmentSignature;
    void distributeShareIndexes({
      automatic: true,
      signature: desiredShareAssignmentSignature,
    });
  }, [
    desiredShareAssignmentSignature,
    isLeadCoordinator,
    shareAssignmentsInFlight,
  ]);

  useEffect(() => {
    if (!selectedPublishedVote || !activeBlindPrivateKey || !keypair?.npub) {
      return;
    }

    const waitingFollowerCount = visibleFollowers.filter((follower) => (
      !findLatestRoundRequest(pendingRequests, follower.voterNpub, selectedPublishedVote.votingId)
    )).length;

    if (waitingFollowerCount === 0 && activeBlindKeyAnnouncement) {
      return;
    }

    let cancelled = false;

    const refreshBlindKeyAnnouncement = () => {
      const now = Date.now();
      const lastRepublishAt = blindKeyRepublishAtRef.current[selectedPublishedVote.votingId] ?? 0;
      if (now - lastRepublishAt < 8000) {
        return;
      }

      blindKeyRepublishAtRef.current[selectedPublishedVote.votingId] = now;
      void ensureBlindKeyAnnouncementForRound({
        votingId: selectedPublishedVote.votingId,
        blindPrivateKey: activeBlindPrivateKey,
        forceRepublish: waitingFollowerCount > 0 || !activeBlindKeyAnnouncement,
      }).catch(() => {
        if (!cancelled) {
          setPublishStatus("Blind signing key announcement failed.");
        }
      });
    };

    refreshBlindKeyAnnouncement();
    const intervalId = window.setInterval(refreshBlindKeyAnnouncement, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [
    activeBlindKeyAnnouncement,
    activeBlindPrivateKey,
    keypair?.npub,
    pendingRequests,
    selectedPublishedVote,
    visibleFollowers,
  ]);

  useEffect(() => {
    const knownParticipants = sortCoordinatorRoster([
      leadCoordinatorNpub,
      ...followers.map((follower) => follower.voterNpub),
      ...subCoordinators.map((application) => application.coordinatorNpub),
    ]);
    if (knownParticipants.length === 0) {
      return;
    }

    void primeNip65RelayHints(knownParticipants, SIMPLE_PUBLIC_RELAYS);
  }, [followers, leadCoordinatorNpub, subCoordinators]);

  useEffect(() => {
    if (!activeVotingId) {
      return;
    }

    const enhancedById = new Map(
      enhancedCoordinatorFollowerRows.map((row) => [row.id, row]),
    );
    const firstSendCandidates = visibleFollowers
      .map((follower) => {
        const ticketStatusKey = `${follower.voterNpub}:${activeVotingId}`;
        const row = enhancedById.get(follower.id);
        if (!row?.sendEligible || autoSendInFlightRef.current.has(ticketStatusKey)) {
          return null;
        }
        return {
          follower,
          requestCreatedAtMs: Number.isFinite(Number(row.requestCreatedAtMs))
            ? Number(row.requestCreatedAtMs)
            : Number.MAX_SAFE_INTEGER,
          voterId: follower.voterId,
          ticketStatusKey,
        };
      })
      .filter((value): value is {
        follower: SimpleCoordinatorFollower;
        requestCreatedAtMs: number;
        voterId: string;
        ticketStatusKey: string;
      } => Boolean(value))
      .sort((left, right) => (
        left.requestCreatedAtMs - right.requestCreatedAtMs
        || left.voterId.localeCompare(right.voterId)
      ));

    for (const candidate of firstSendCandidates) {
      if (autoSendInFlightRef.current.size >= ticketSendMaxConcurrency) {
        break;
      }
      autoSendInFlightRef.current.add(candidate.ticketStatusKey);
      void sendTicket(candidate.follower, { preSendDelayMs: randomHumanActionDelayMs() }).finally(() => {
        autoSendInFlightRef.current.delete(candidate.ticketStatusKey);
      });
    }
  }, [
    activeVotingId,
    enhancedCoordinatorFollowerRows,
    nowMs,
    ticketSendMaxConcurrency,
    visibleFollowers,
  ]);

  useEffect(() => {
    if (!activeVotingId) {
      return;
    }

    const retryFollowerIds = new Set(selectTicketRetryTargetsRust({
      followers: visibleFollowers.map((follower) => ({
        id: follower.id,
        voterNpub: follower.voterNpub,
        voterId: follower.voterId,
        votingId: follower.votingId ?? null,
        createdAt: follower.createdAt,
      })),
      selectedPublishedVotingId: activeVotingId,
      ticketDeliveries,
      acknowledgements: [
        ...dmAcknowledgements.map((ack) => ({
          actorNpub: ack.actorNpub,
          ackedAction: ack.ackedAction,
          ackedEventId: ack.ackedEventId,
          responseId: ack.responseId,
        })),
        ...deliveryCompletionAcknowledgements,
      ],
      nowMs,
      minRetryAgeMs: ticketRetryMinAgeMs,
      maxAttempts: ticketRetryMaxAttempts,
    }));
    for (const row of enhancedCoordinatorFollowerRows) {
      if (row.resendEligible && row.ticketSent) {
        retryFollowerIds.add(row.id);
      }
    }
    const unsentEligibleCount = enhancedCoordinatorFollowerRows.filter((row) => row.sendEligible).length;

    if (unsentEligibleCount > 0) {
      return;
    }

    if (retryFollowerIds.size === 0) {
      return;
    }

    const enhancedById = new Map(
      enhancedCoordinatorFollowerRows.map((row) => [row.id, row]),
    );
    const resendCandidates = visibleFollowers
      .map((follower) => {
        const ticketStatusKey = `${follower.voterNpub}:${activeVotingId}`;
        const row = enhancedById.get(follower.id);
        if (!retryFollowerIds.has(follower.id) || !autoSendFollowers[follower.voterNpub] || !row?.resendEligible) {
          return null;
        }
        const lastAttemptMs = Date.parse(row.ticketPublishSucceededAt ?? row.ticketPublishStartedAt ?? "");
        return {
          follower,
          ticketStatusKey,
          lastAttemptMs: Number.isFinite(lastAttemptMs) ? lastAttemptMs : 0,
          voterId: follower.voterId,
        };
      })
      .filter((value): value is {
        follower: SimpleCoordinatorFollower;
        ticketStatusKey: string;
        lastAttemptMs: number;
        voterId: string;
      } => Boolean(value))
      .sort((left, right) => (
        left.lastAttemptMs - right.lastAttemptMs
        || left.voterId.localeCompare(right.voterId)
      ));

    for (const candidate of resendCandidates) {
      if (autoSendInFlightRef.current.size >= ticketSendMaxConcurrency) {
        break;
      }
      const follower = candidate.follower;
      const ticketStatusKey = candidate.ticketStatusKey;
      const existingBeforeResend = ticketDeliveries[ticketStatusKey];
      if (existingBeforeResend?.ticketPublishSucceededAt && !existingBeforeResend.ticketLastBackfillAttemptAt) {
        setTicketDeliveries((current) => {
          const existing = current[ticketStatusKey];
          if (!existing) {
            return current;
          }
          return {
            ...current,
            [ticketStatusKey]: {
              ...existing,
              ticketLastBackfillAttemptAt: new Date().toISOString(),
              ticketStillMissing: true,
            },
          };
        });
        continue;
      }
      setTicketDeliveries((current) => {
        const existing = current[ticketStatusKey];
        if (!existing) {
          return current;
        }
        return {
          ...current,
          [ticketStatusKey]: {
            ...existing,
            ticketLastBackfillAttemptAt: new Date().toISOString(),
            ticketStillMissing: true,
          },
        };
      });
      if (autoSendInFlightRef.current.has(ticketStatusKey)) {
        continue;
      }

      autoSendInFlightRef.current.add(ticketStatusKey);
      void sendTicket(follower, { preSendDelayMs: randomHumanActionDelayMs() }).finally(() => {
        autoSendInFlightRef.current.delete(ticketStatusKey);
      });
    }
  }, [
    activeVotingId,
    autoSendFollowers,
    enhancedCoordinatorFollowerRows,
    deliveryCompletionAcknowledgements,
    dmAcknowledgements,
    nowMs,
    ticketDeliveries,
    ticketRetryMaxAttempts,
    ticketRetryMinAgeMs,
    ticketSendMaxConcurrency,
    visibleFollowers,
  ]);

  const questionnaireReadinessRequiredItems = questionnaireReadinessItems.filter((item) => !item.optional);
  const questionnaireSetupReadinessItems = questionnaireReadinessItems.filter((item) => item.group === "questionnaire");
  const sessionReadinessItems = questionnaireReadinessItems.filter((item) => item.group !== "questionnaire");

  function renderReadinessRow(item: QuestionnaireReadinessItem, index: number) {
    const isActive = activeReadinessItemId === item.id && (
      (item.id === "proxy" && activeTab === "proxy")
      || ((item.id === "basics" || item.id === "answers") && activeTab === "configure")
      || (item.id === "publish" && (activeTab === "configure" || activeTab === "participants"))
    );
    const isPrimaryPublishAction = item.id === "publish" && questionnairePrimaryPublishAction;
    const isDisabled = item.disabled || (isPrimaryPublishAction ? questionnairePrimaryPublishAction.disabled : false);
    const className = `simple-sidebar-readiness-button${item.complete ? " is-complete" : " is-pending"}${item.optional ? " is-optional" : ""}${isDisabled ? " is-disabled" : ""}${(item.action || isPrimaryPublishAction) && !isDisabled ? " is-action" : ""}${isActive ? " is-active" : ""}`;
    const label = isPrimaryPublishAction ? questionnairePrimaryPublishAction.label : `${item.label}: ${questionnaireReadinessStatusLabel(item, locale)}`;
    const content = (
      <>
        <span className='simple-sidebar-readiness-entry-main'>
          <span className={`simple-sidebar-readiness-entry-icon${item.complete ? " is-complete" : " is-pending"}`} aria-hidden='true'>
            <UiIcon name={questionnaireReadinessEntryIcon(item)} />
          </span>
          <span className='simple-sidebar-readiness-copy'>
            <span className='simple-sidebar-readiness-label'>{isPrimaryPublishAction ? questionnairePrimaryPublishAction.label : item.label}</span>
          </span>
        </span>
        <span className='simple-sidebar-readiness-status'>
          <UiIcon name='chevronRight' className='simple-sidebar-readiness-chevron' />
        </span>
      </>
    );
    return item.action || isPrimaryPublishAction ? (
      <UiButton
        key={item.id}
        data-demo-target={isPrimaryPublishAction ? "publish" : undefined}
        icon={false}
        className={className}
        aria-current={isActive ? "page" : undefined}
        aria-label={label}
        isDisabled={isDisabled}
        onPress={() => isPrimaryPublishAction
          ? (setActiveReadinessItemId(item.id), setPrimaryPublishActionSignal((current) => current + 1))
          : handleReadinessAction(item)}
      >
        {content}
      </UiButton>
    ) : (
      <div
        key={item.id}
        className={className}
        aria-current={isActive ? "page" : undefined}
        aria-label={label}
      >
        {content}
      </div>
    );
  }

  function renderCompactReadinessItem(item: QuestionnaireReadinessItem, index: number) {
    const isActive = activeReadinessItemId === item.id && (
      (item.id === "proxy" && activeTab === "proxy")
      || ((item.id === "basics" || item.id === "answers") && activeTab === "configure")
      || (item.id === "publish" && (activeTab === "configure" || activeTab === "participants"))
    );
    const isPrimaryPublishAction = item.id === "publish" && questionnairePrimaryPublishAction;
    const isDisabled = item.disabled || (isPrimaryPublishAction ? questionnairePrimaryPublishAction.disabled : false);
    const className = `simple-sidebar-readiness-compact-button${item.complete ? " is-complete" : " is-pending"}${item.optional ? " is-optional" : ""}${isDisabled ? " is-disabled" : ""}${(item.action || isPrimaryPublishAction) && !isDisabled ? " is-action" : ""}${item.group === "questionnaire" ? " is-questionnaire" : ""}${isActive ? " is-active" : ""}`;
    const label = isPrimaryPublishAction ? questionnairePrimaryPublishAction.label : `${item.label}: ${questionnaireReadinessStatusLabel(item, locale)}`;
    const content = (
      <span className={`simple-sidebar-readiness-entry-icon${item.complete ? " is-complete" : " is-pending"}`} aria-hidden='true'>
        <UiIcon name={questionnaireReadinessEntryIcon(item)} />
      </span>
    );
    return item.action || isPrimaryPublishAction ? (
      <UiButton
        key={item.id}
        data-demo-target={isPrimaryPublishAction ? "publish" : undefined}
        icon={false}
        className={className}
        aria-current={isActive ? "page" : undefined}
        title={isPrimaryPublishAction ? questionnairePrimaryPublishAction.label : `${item.shortLabel}: ${questionnaireReadinessStatusLabel(item, locale)}`}
        aria-label={label}
        isDisabled={isDisabled}
        onPress={() => isPrimaryPublishAction
          ? (setActiveReadinessItemId(item.id), setPrimaryPublishActionSignal((current) => current + 1))
          : handleReadinessAction(item)}
      >
        {content}
      </UiButton>
    ) : (
      <span
        key={item.id}
        className={className}
        aria-current={isActive ? "page" : undefined}
        title={`${item.shortLabel}: ${questionnaireReadinessStatusLabel(item, locale)}`}
        aria-label={label}
      >
        {content}
      </span>
    );
  }

  if (storageLocked && !identityReady) {
    return (
      <SimpleUnlockGate
        roleLabel="Organiser"
        status={storageStatus}
        onUnlock={unlockLocalState}
        onReset={async () => {
          await clearSimpleActorState("coordinator");
          setStorageLocked(false);
          setStoragePassphrase("");
          const nextKeypair = createSimpleCoordinatorKeypair();
          await saveSimpleActorState({
            role: "coordinator",
            keypair: nextKeypair,
            updatedAt: new Date().toISOString(),
          });
          setKeypair(nextKeypair);
          setIdentityReady(true);
          setStorageStatus("Locked local organiser state reset.");
        }}
      />
    );
  }

  return (
    <main className={`simple-voter-shell simple-coordinator-shell${sidebarCollapsed ? " is-sidebar-collapsed" : ""}`}>
      <aside className='simple-coordinator-sidebar' aria-label={t("organiserMenu")}>
        <div className='simple-coordinator-sidebar-top'>
          <UiButton
            icon={sidebarCollapsed ? "chevronRight" : "chevronLeft"}
            iconOnly
            className='simple-coordinator-sidebar-collapse'
            aria-label={sidebarCollapsed ? t("expandOrganiser") : t("collapseOrganiser")}
            aria-pressed={sidebarCollapsed}
            onPress={() => setSidebarCollapsed((current) => !current)}
          />
          <div className='simple-coordinator-sidebar-menu-slot'>
            {accountMenu ?? (
              <UiButton
                icon='add'
                className='simple-role-switch-toggle'
                onPress={() => {
                  if (typeof window !== "undefined") {
                    window.dispatchEvent(new Event("auditable-voting:coordinator-new"));
                  }
                }}
              >
                {t("newIdentityLabel")}
              </UiButton>
            )}
          </div>
        </div>
        <nav className='simple-coordinator-sidebar-readiness simple-coordinator-sidebar-tabs' aria-label={t("questionnaireNav")}>
          <UiButton icon={false} aria-current={activeTab === 'configure' ? 'step' : undefined} className={`simple-coordinator-nav-button${activeTab === 'configure' ? ' is-active' : ''}${editPublished ? ' is-confirmed' : ''}`} onPress={() => selectTab('configure')}><span className='simple-organiser-step-number' aria-hidden='true'>1</span>{t("prepare")}</UiButton>
          <UiButton icon={false} aria-current={activeTab === 'proxy' ? 'step' : undefined}
            aria-label={t("guardian")} aria-describedby='guardian-sidebar-status'
            title={`${t("guardian")} · ${t(sidebarSignal.delegationStatusLabel)}`}
            className={`simple-coordinator-nav-button${activeTab === 'proxy' ? ' is-active' : ''}`}
            onPress={() => selectTab('proxy')}>
            <span className='simple-organiser-step-number' aria-hidden='true'>2</span>{t("guardian")}
            {guardianLost ? <span className='guardian-dot' data-tone={sidebarSignal.connectionTone} aria-hidden='true' /> : null}
          </UiButton>
          <span id='guardian-sidebar-status' hidden>{t(sidebarSignal.delegationStatusLabel)}</span>
          <UiButton icon={false} aria-current={activeTab === 'participants' && participantNavSection === 'voters' ? 'step' : undefined} className={`simple-coordinator-nav-button${activeTab === 'participants' && participantNavSection === 'voters' ? ' is-active' : ''}`} onPress={() => {
            setParticipantNavSection('voters');
            selectTab('participants');
            scheduleAfterNextPaint(() => document.getElementById('coordinator-invite-voters-section')?.scrollIntoView({ block: 'start' }));
          }}><span className='simple-organiser-step-number' aria-hidden='true'>3</span>{t("readinessVoters")}</UiButton>
          <UiButton id='coordinator-results-nav' icon={false} aria-current={activeTab === 'participants' && participantNavSection === 'results' ? 'step' : undefined} className={`simple-coordinator-nav-button${activeTab === 'participants' && participantNavSection === 'results' ? ' is-active' : ''}`} onPress={() => {
            setParticipantNavSection('results');
            selectTab('participants');
          }}><span className='simple-organiser-step-number' aria-hidden='true'>4</span>{t("results")}</UiButton>
          <UiButton icon='message' aria-label={hasUnreadMessages ? t("messageNew") : t("tabMessages")} className={`simple-coordinator-nav-button${activeTab === 'messages' ? ' is-active' : ''}${hasUnreadMessages ? ' has-unread-message' : ''}`} onPress={() => selectTab('messages')}>{t("tabMessages")}</UiButton>
          <UiButton icon='settings' className={`simple-coordinator-nav-button${activeTab === 'settings' ? ' is-active' : ''}`} onPress={() => selectTab('settings')}>{t("tabSettings")}</UiButton>
        </nav>
        {!sidebarCollapsed ? <div className='simple-shell-controls'><LanguageSwitcher /></div> : null}
      </aside>
      {!sidebarCollapsed ? (
        <button
          type='button'
          className='simple-coordinator-sidebar-backdrop'
          aria-label='Close organiser menu'
          onClick={() => setSidebarCollapsed(true)}
        />
      ) : null}
      <section className='simple-voter-page simple-coordinator-page'>
        {signerNpub ? <p className='simple-voter-note simple-signed-in-note'>Signed in as {signerNpub}</p> : null}
        {signerStatus && signerStatus !== `Signed in as ${signerNpub}.` ? <p className='simple-voter-note'>{signerStatus}</p> : null}

        {activeTab === 'configure' ? (
          <section
            className='simple-voter-tab-panel'
            role='tabpanel'
            aria-label={t("questionSetup")}
          >
            <QuestionnaireCoordinatorPanel
              key={`${activeCoordinatorNpub}:configure`}
              coordinatorNsec={keypair?.nsec ?? null}
              coordinatorNpub={keypair?.npub ?? null}
              knownVoterCount={optionAKnownVoterCount}
              optionAAcceptedCount={optionAAcceptedCount}
              optionAAcceptedResponses={optionAAcceptedResponses}
              blindSigningPublicKey={optionABlindSigningPublicKey}
              onEnsureBlindSigningPublicKey={optionACoordinatorRuntime
                ? () => optionACoordinatorRuntime.ensureBlindSigningPublicKey()
                : undefined}
              view='build'
              onAddSession={startNewRound}
              canAddSession={canStartNewRound}
              questionnaireRelaysInput={questionnaireRelaysInput}
              onQuestionnaireRelaysInputChange={setQuestionnaireRelaysInput}
              onConfigureQuestionnaireRelays={openQuestionnaireRelaySettings}
              onConfigureWorker={openQuestionnaireProxy}
              onWorkerDelegationChange={handleWorkerDelegationChange}
              onPublishedDefinitionChange={handlePublishedDefinitionChange}
              guardianInbox={guardianInbox}
              onGuardianRelaysChange={setGuardianRelays}
              initialQuestionnaireId={optionAElectionId}
              setupFocusTarget={setupFocusRequest.target}
              setupFocusSignal={setupFocusRequest.signal}
              newRoundMode={newRoundMode}
              draftQuestionnaireId={draftQuestionnaireId}
              canApplyAdmissionsOnPublish={canApplyAdmissionsOnPublish}
              onAfterPublishQuestionnaire={handlePublishedQuestionnaire}
              onReadinessChange={handleQuestionnaireReadinessChange}
              onPrimaryPublishActionChange={handleQuestionnairePrimaryPublishActionChange}
              primaryPublishActionSignal={primaryPublishActionSignal}
              onStatusChange={updateQuestionnaireRosterAnnouncement}
            />
          </section>
        ) : null}

        {activeTab === 'proxy' ? (
          <section
            className='simple-voter-tab-panel'
            role='tabpanel'
            aria-label={t("guardian")}
          >
            <QuestionnaireCoordinatorPanel
              key={`${activeCoordinatorNpub}:proxy`}
              coordinatorNsec={keypair?.nsec ?? null}
              coordinatorNpub={keypair?.npub ?? null}
              knownVoterCount={optionAKnownVoterCount}
              optionAAcceptedCount={optionAAcceptedCount}
              optionAAcceptedResponses={optionAAcceptedResponses}
              blindSigningPublicKey={optionABlindSigningPublicKey}
              onEnsureBlindSigningPublicKey={optionACoordinatorRuntime
                ? () => optionACoordinatorRuntime.ensureBlindSigningPublicKey()
                : undefined}
              view='build'
              buildPage='proxy'
              onGuardianSignal={setSetupSignal}
              onAddSession={startNewRound}
              canAddSession={canStartNewRound}
              questionnaireRelaysInput={questionnaireRelaysInput}
              onQuestionnaireRelaysInputChange={setQuestionnaireRelaysInput}
              onConfigureQuestionnaireRelays={openQuestionnaireRelaySettings}
              onConfigureWorker={openQuestionnaireProxy}
              onWorkerDelegationChange={handleWorkerDelegationChange}
              onPublishedDefinitionChange={handlePublishedDefinitionChange}
              guardianInbox={guardianInbox}
              onGuardianRelaysChange={setGuardianRelays}
              initialQuestionnaireId={optionAElectionId}
              proxySetupSignal={proxySetupSignal}
              newRoundMode={newRoundMode}
              draftQuestionnaireId={draftQuestionnaireId}
              canApplyAdmissionsOnPublish={canApplyAdmissionsOnPublish}
              onAfterPublishQuestionnaire={handlePublishedQuestionnaire}
              onReadinessChange={handleQuestionnaireReadinessChange}
              onPrimaryPublishActionChange={handleQuestionnairePrimaryPublishActionChange}
              primaryPublishActionSignal={primaryPublishActionSignal}
              onStatusChange={updateQuestionnaireRosterAnnouncement}
            />
          </section>
        ) : null}


        {activeTab === 'participants' ? (
          <section
            className='simple-voter-tab-panel'
            role='tabpanel'
            aria-label={participantNavSection === 'voters' ? t('readinessVoters') : t('results')}
          >
            <QuestionnaireCoordinatorPanel
              key={`${activeCoordinatorNpub}:participants:${issuerResetNonce}`}
              hideResults={participantNavSection !== 'results'}
              coordinatorNsec={keypair?.nsec ?? null}
              coordinatorNpub={keypair?.npub ?? null}
              knownVoterCount={optionAKnownVoterCount}
              optionAAcceptedCount={optionAAcceptedCount}
              optionAAcceptedResponses={optionAAcceptedResponses}
              blindSigningPublicKey={optionABlindSigningPublicKey}
              onEnsureBlindSigningPublicKey={optionACoordinatorRuntime
                ? () => optionACoordinatorRuntime.ensureBlindSigningPublicKey()
                : undefined}
              view='responses'
              initialQuestionnaireId={optionAElectionId}
              onAddSession={startNewRound}
              canAddSession={canStartNewRound}
              questionnaireRelaysInput={questionnaireRelaysInput}
              onWorkerDelegationChange={handleWorkerDelegationChange}
              onPublishedDefinitionChange={handlePublishedDefinitionChange}
              guardianInbox={guardianInbox}
              onGuardianRelaysChange={setGuardianRelays}
              onIssuerStatusChange={setIssuerStatus}
              onResponseDetailsChange={handleCoordinatorResponseDetailsChange}
              onOpenObserver={onOpenObserver}
              onStatusChange={updateQuestionnaireRosterAnnouncement}
            />
            <div hidden={participantNavSection !== 'voters'}>
            <div id='coordinator-invite-voters-section' className='simple-session-invites'>
              <SimpleCollapsibleSection
                title={t("readinessVoters")}
                hideToggle
                headerAction={(
                  <div className='simple-invite-share-heading simple-admitted-voters-heading'>
                    <span className='simple-admitted-voter-count simple-admitted-voter-count-header'>
                      {admittedVoterSummaryLabel}
                    </span>
                    <UiButton
                      icon='invite'
                      className='simple-voter-secondary'
                      onPress={() => {
                        const field = document.getElementById('coordinator-add-voter-npub');
                        field?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        (field as HTMLInputElement | null)?.focus();
                      }}
                    >
                      {t("addVoters")}
                    </UiButton>
                  </div>
                )}
              >
                <div className='simple-invite-share-panel simple-admitted-voters-panel' aria-label={t("readinessVoters")}>
	                  <div className='simple-participants-subsection' aria-label={t("participants")}>
                    <div className='simple-participants-header'>
                      <div className='simple-invite-share-copy'>
                        <h3 className='simple-voter-question'>{t("participants")}</h3>
                      </div>
                  </div>
                  <UiTextField
                    inputClassName='simple-voter-input'
                    inputProps={{
                      id: 'coordinator-participant-search',
                      value: participantSearchQuery,
                      onChange: (event) => setParticipantSearchQuery(event.target.value),
                      'aria-label': t("searchParticipants"),
                              placeholder: t("searchParticipants"),
                    }}
                  />
                  {participantRosterTotalCount === 0 ? (
                    <p className='simple-voter-empty'>
                      {t("newVotersHint")}
                    </p>
                  ) : participantRosterVisibleCount === 0 ? (
                    <p className='simple-voter-empty'>
                      {t("noParticipants")}
                    </p>
                  ) : (
                    <UiDataTable
                      table={participantTable}
                      ariaLabel={t("participants")}
                      getRowClassName={(row) => row.privateInviteEntry ? "simple-admitted-private-invite-row" : undefined}
                    />
	                  )}
	                </div>
	                  <div className='simple-invite-share-panel simple-invite-share-panel-combined' aria-label={t("inviteVoters")}>
	                    <div className='simple-invite-share-heading simple-admitted-voters-heading'>
	                      <div className='simple-invite-share-copy'>
	                        <h3 className='simple-voter-question simple-invite-section-title'>
	                          <UiIcon name='invite' />
	                          <span>{t("inviteVoters")}</span>
	                        </h3>
	                      </div>
	                      <UiButton
	                        icon={knownVoterContactsLoading ? "spinner" : "users"}
	                        className='simple-voter-secondary'
	                        onPress={() => void importKnownVotersFromContacts()}
	                        isDisabled={knownVoterContactsLoading || !activeCoordinatorNpub}
	                      >
	                        <span>{knownVoterContactsLoading ? t('importing') : t('importContacts')}</span>
	                      </UiButton>
	                    </div>
	                    <div className='simple-voter-add-row simple-voter-add-row-with-scan simple-admitted-voters-add-row'>
	                      <UiTextField
	                        inputClassName='simple-voter-input simple-voter-input-inline'
	                        inputProps={{
	                          id: 'coordinator-add-voter-npub',
	                          'aria-label': t("voterNpub"),
	                          value: admittedVoterDraftNpub,
	                          placeholder: t("npubPrompt"),
	                          onChange: (event) => setAdmittedVoterDraftNpub(event.target.value),
	                          onKeyDown: (event) => {
	                            if (event.key === "Enter") {
	                              event.preventDefault();
	                              void inviteDraftVoter();
	                            }
	                          },
	                        }}
	                      />
	                      <UiButton
	                        icon='invite'
	                        className='simple-voter-secondary'
	                        isDisabled={!admittedVoterDraftNpub.trim() || !activeCoordinatorNpub.trim()}
	                        onPress={() => void inviteDraftVoter()}
	                      >
	                        <span>{t("invite")}</span>
	                      </UiButton>
	                    </div>
	                    {importedKnownVoterContacts.length > 0 ? (
	                      <div className='simple-voter-field-stack simple-imported-contact-panel'>
	                        <label className='simple-voter-label' htmlFor='known-voter-contact-search'>
	                          {t("importedContacts")}
	                        </label>
	                        <UiTextField
	                          inputClassName='simple-voter-input'
	                          inputProps={{
	                            id: 'known-voter-contact-search',
	                            'aria-label': 'Search imported contacts',
	                            value: knownVoterContactSearch,
	                            onChange: (event) => setKnownVoterContactSearch(event.target.value),
	                            placeholder: t("searchNpub"),
	                          }}
	                        />
	                        <div className='simple-voter-action-row simple-voter-action-row-inline'>
	                          <UiButton
	                            icon={filteredImportedKnownVoterContacts.length > 0 && filteredImportedKnownVoterContacts.every((entry) => selectedImportedKnownVoterSet.has(entry.npub)) ? "cancel" : "check"}
	                            className='simple-voter-secondary'
	                            onPress={toggleSelectAllVisibleImportedKnownVoters}
	                            isDisabled={filteredImportedKnownVoterContacts.length === 0}
	                          >
	                            {filteredImportedKnownVoterContacts.length > 0 && filteredImportedKnownVoterContacts.every((entry) => selectedImportedKnownVoterSet.has(entry.npub))
	                              ? 'Clear visible'
	                              : 'Select all visible'}
	                          </UiButton>
	                          <p className='simple-voter-note'>
	                            {selectedImportedKnownVoterNpubs.length} selected
	                          </p>
	                        </div>
	                        <div className='simple-imported-contact-list' role='list' aria-label='Imported contact candidates'>
	                          {filteredImportedKnownVoterContacts.length > 0 ? filteredImportedKnownVoterContacts.map((contact) => {
	                            const label = contact.profileName ?? contact.petname ?? contact.nip05 ?? deriveActorDisplayId(contact.npub);
	                            return (
	                              <label key={contact.npub} className='simple-imported-contact-row' role='listitem'>
	                                <input
	                                  type='checkbox'
	                                  checked={selectedImportedKnownVoterSet.has(contact.npub)}
	                                  onChange={() => toggleImportedKnownVoterSelection(contact.npub)}
	                                />
	                                <span className='simple-imported-contact-copy'>
	                                  <span className='simple-imported-contact-primary'>{label}</span>
	                                  <span className='simple-imported-contact-secondary'>
	                                    {contact.nip05 ? `${contact.nip05} · ` : ''}{contact.npub}
	                                  </span>
	                                </span>
	                              </label>
	                            );
	                          }) : (
	                            <p className='simple-voter-note'>{t("noContacts")}</p>
	                          )}
	                        </div>
	                        <div className='simple-voter-action-row simple-voter-action-row-inline'>
	                          <UiButton
	                            icon='invite'
	                            className='simple-voter-secondary'
	                            onPress={() => void addSelectedImportedContactsToWhitelist()}
	                            isDisabled={selectedImportedKnownVoterNpubs.length === 0}
	                          >
	                            <span>{t("inviteSelected")}</span>
	                          </UiButton>
	                        </div>
	                      </div>
	                    ) : null}
	                    {knownVoterInviteStatus ? <p className='simple-voter-note'>{knownVoterInviteStatus}</p> : null}
	                    {admittedVoterStatus ? <p className='simple-voter-note'>{admittedVoterStatus}</p> : null}
                      <details className='simple-organiser-disclosure'>
                        <summary>{t("paperBallots")}</summary>
                        <PaperBallotCoordinatorPanel key={optionAElectionId} voterUrl={publicQuestionnaireInviteUrl} electionId={optionAElectionId} definition={readCachedQuestionnaireDefinition(optionAElectionId)} runtime={optionACoordinatorRuntime} onAdmissionsChanged={() => setKnownVoterInviteRefreshNonce((value) => value + 1)} />
                      </details>
	                    {optionAElectionId ? (
	                      <>
                      <div id='demo-general-invite' className='simple-general-invite-block' aria-label='Share questionnaire link'>
	                        <div className='simple-invite-share-heading simple-general-invite-heading'>
	                          <div className='simple-invite-share-copy'>
	                            <h3 className='simple-voter-question simple-invite-section-title'>
	                              <UiIcon name='share' />
	                              <span>{t("generalInvite")}</span>
	                            </h3>
	                          </div>
	                          <div className='simple-general-invite-controls'>
	                            <UiButton
	                              icon={isCopyLabelActive("public-questionnaire-invite") ? "check" : "copy"}
	                              iconOnly
                              className='simple-voter-secondary'
                              data-demo-action='general-invite'
	                              aria-label={isCopyLabelActive("public-questionnaire-invite") ? "Copied general invite link" : "Copy general invite link"}
	                              title={isCopyLabelActive("public-questionnaire-invite") ? t("actionCopied") : t("copyGeneral")}
	                              onPress={() => void copyPublicQuestionnaireInviteLink()}
	                              isDisabled={!publicQuestionnaireInviteUrl}
	                            />
	                            <InviteQrButton
	                              value={publicQuestionnaireInviteUrl}
	                              label='general invite link'
	                              title={t("generalLink")}
	                              onExpand={setExpandedInviteQr}
	                            />
	                          </div>
	                        </div>
	                      </div>
                      <details className='simple-organiser-disclosure'>
                        <summary>{t("privateInvites")}</summary>
                      <section id='demo-private-invite' className='simple-private-invite-section' aria-label={t("privateInvites")}>
	                        <div className='simple-private-invite-section-heading'>
	                          <h3 className='simple-voter-question simple-invite-section-title'>
	                            <UiIcon name='key' />
	                            <span>{t("privateInvites")}</span>
	                          </h3>
	                          <UiSelect
	                            selectClassName='simple-voter-input'
	                            aria-label='Voter group for new private invite'
	                            value={privateInviteDraftBallotGroup}
	                            onChange={(event) => setPrivateInviteDraftBallotGroup(event.target.value)}
	                          >
	                            {activeVoterGroupOptions.map((option) => (
	                              <option key={option.value || 'main'} value={option.value}>{option.label}</option>
	                            ))}
	                          </UiSelect>
	                          <label className='simple-private-invite-capacity'>
	                            <span>{t("maximumVoters")}</span>
	                            <input
	                              className='simple-voter-input'
	                              aria-label='Maximum voters for new private invite'
	                              type='number'
	                              min='1'
	                              max='10000'
	                              value={privateInviteDraftCapacity}
	                              onChange={(event) => setPrivateInviteDraftCapacity(event.target.value)}
	                            />
	                          </label>
	                        </div>
	                        <div className='simple-private-invite-action-grid'>
	                          <UiButton
	                            icon={privateInviteCreateInFlight ? "spinner" : privateInviteCreateCopied ? "check" : "key"}
                            className='simple-voter-secondary'
	                            onPress={() => void createPrivateInviteCodeLink({ ballotGroup: privateInviteDraftBallotGroup, maxRedemptions: Math.max(1, Math.min(10000, Number.parseInt(privateInviteDraftCapacity, 10) || 1)) })}
	                            isDisabled={!publicQuestionnaireInviteUrl || !optionACoordinatorRuntime || privateInviteCreateInFlight}
	                          >
	                            <span>{privateInviteCreateInFlight ? t("creatingPrivate") : privateInviteCreateCopied ? t("actionCopied") : t("createPrivate")}</span>
	                          </UiButton>
	                          <UiButton
	                            icon={privateInviteCreateInFlight ? "spinner" : privateInviteCreateCopied ? "check" : "key"}
	                            className='simple-voter-secondary'
	                            onPress={() => void createPrivateInviteCodeLink({ credentialsPerVoter: 2, ballotGroup: privateInviteDraftBallotGroup, maxRedemptions: Math.max(1, Math.min(10000, Number.parseInt(privateInviteDraftCapacity, 10) || 1)) })}
	                            isDisabled={!publicQuestionnaireInviteUrl || !optionACoordinatorRuntime || privateInviteCreateInFlight}
	                          >
	                            <span>{privateInviteCreateInFlight ? t("creatingPrivate") : privateInviteCreateCopied ? t("actionCopied") : t("createProxy")}</span>
	                          </UiButton>
	                        </div>
                      </section>
                      </details>
	                      </>
	                    ) : null}
	                  </div>
	                </div>
	              </SimpleCollapsibleSection>
            </div>
            <details className='simple-organiser-disclosure simple-organiser-preview-tools'>
              <summary>{t("residentEmail")}</summary>
              <DeliveryPanel
                key={optionAElectionId}
                electionId={optionAElectionId}
                definition={readCachedQuestionnaireDefinition(optionAElectionId)}
                runtime={optionACoordinatorRuntime}
                voterUrl={publicQuestionnaireInviteUrl}
                signer={optionASigner}
                issuerStatus={issuerStatus}
                onSwitchToBrowserOnly={() => { void handleSwitchToBrowserOnly(); }}
                onAdmissionsChanged={() => setKnownVoterInviteRefreshNonce((value) => value + 1)}
              />
            </details>
            </div>
          </section>
        ) : null}

        {activeTab === 'messages' ? (
          <section
            className='simple-voter-tab-panel'
            role='tabpanel'
            aria-label={t("tabMessages")}
          >
            <SimpleMessagesPanel
              role='coordinator'
              actorNpub={activeCoordinatorNpub}
              actorNsec={signerNpub ? "" : (keypair?.nsec ?? "")}
            />
          </section>
        ) : null}

        {activeTab === 'settings' ? (
          <section
            className='simple-voter-tab-panel'
            role='tabpanel'
            aria-label={t("tabSettings")}
          >
            <SimpleIdentityPanel
              npub={activeCoordinatorNpub}
              nsec={signerNpub ? '' : (keypair?.nsec ?? '')}
              title={t("identityLabel")}
              onRestoreNsec={restoreIdentity}
              onLogin={() => void loginWithSigner()}
              restoreMessage={identityStatus}
              onDownloadBackup={identityReady ? downloadBackup : undefined}
              onRestoreBackupFile={restoreBackup}
              backupMessage={backupStatus}
              backupPassphraseRequired={true}
              onProtectLocalState={
                identityReady ? protectLocalState : undefined
              }
              onDisableLocalStateProtection={
                identityReady ? disableLocalStateProtection : undefined
              }
              localStateProtected={Boolean(storagePassphrase)}
              localStateMessage={storageStatus}
            />
            <section
              className='simple-settings-card'
              aria-label='Relay hint settings'
            >
              <h3 className='simple-voter-question'>{t("relayHints")}</h3>
              <label className='simple-settings-toggle'>
                <input
                  type='checkbox'
                  checked={nip65Enabled}
                  onChange={(event) => setNip65Enabled(event.target.checked)}
                />
                <span>{t("useHints")}</span>
              </label>
            </section>
            <div id='coordinator-relays-settings'>
              <SimpleRelayPanel
                expandSignal={relaySettingsExpandSignal}
                questionnaireRelaysInput={questionnaireRelaysInput}
                onQuestionnaireRelaysInputChange={setQuestionnaireRelaysInput}
              />
            </div>
          </section>
        ) : null}
        {activeTab === 'configure' || activeTab === 'proxy' || activeTab === 'participants' ? (
          <nav className='simple-organiser-next' aria-label={t("nextStep")}>
            {activeTab !== 'configure' ? <UiButton icon='chevronLeft' className='simple-voter-secondary' onPress={() => {
              if (activeTab === 'proxy') selectTab('configure');
              else if (participantNavSection === 'voters') selectTab('proxy');
              else setParticipantNavSection('voters');
            }}>{t('actionBack')}: {activeTab === 'proxy' ? t('prepare') : participantNavSection === 'voters' ? t('guardian') : t('readinessVoters')}</UiButton> : null}
            {activeTab !== 'participants' || participantNavSection === 'voters' ? <UiButton icon='chevronRight' className='simple-voter-secondary' onPress={() => {
              if (activeTab === 'configure') { selectTab('proxy'); }
              else if (activeTab === 'proxy') { setParticipantNavSection('voters'); selectTab('participants'); }
              else setParticipantNavSection('results');
            }}>{activeTab === 'proxy' && sidebarSignal.connectionTone === 'sent' ? t('addVoters') : `${t('actionNext')}: ${activeTab === 'configure' ? t('guardian') : activeTab === 'proxy' ? t('readinessVoters') : t('results')}`}</UiButton> : null}
          </nav>
        ) : null}
        <InviteQrOverlay preview={expandedInviteQr} onClose={closeExpandedInviteQr} />
      </section>
    </main>
  );
}
