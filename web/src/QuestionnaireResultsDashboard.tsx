import { useLocaleSafe, useTSafe } from "./i18n/LanguageContext";
import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { getCoreRowModel, useReactTable, type ColumnDef } from "@tanstack/react-table";
import {
  Button as AriaButton,
  Disclosure as AriaDisclosure,
} from "react-aria-components";
import {
  CalendarDays,
  CircleCheck,
  CircleHelp,
  Clock3,
  Copy,
  FileText,
  Activity,
  UserRound,
  Users,
} from "lucide-react";
import TokenFingerprint from "./TokenFingerprint";
import { deriveActorDisplayId, formatQuestionnaireDisplayId } from "./actorDisplay";
import { deriveIdentityWords } from "./identityWords";
import { UiButton, UiDataTable, UiSwitch, UiTextField } from "./ui/DesignLayer";
import {
  calculateRankQuestionScores,
  normaliseRankedOptionIds,
} from "./questionnaireProtocol";
import { resolveLocalised, translatedText } from "./i18n/resolveLocale";
import { buildQuestionLabelMap } from "./questionnaireEditorTree";
import type {
  QuestionnaireQuestion,
  QuestionnaireResponseAnswer,
  QuestionnaireResultPackReference,
  QuestionnaireResultQuestionSummary,
} from "./questionnaireProtocol";
import {
  deriveHumanReadableResults,
  type HumanReadableResults,
} from "./humanReadableResults";

const SUBMITTED_VOTES_PAGE_SIZE = 100;

function AuditorDropdown({
  className = "",
  headClassName = "",
  defaultOpen = false,
  title,
  children,
}: {
  className?: string;
  headClassName?: string;
  defaultOpen?: boolean;
  title: ReactNode;
  children: ReactNode;
}) {
  const bodyId = useId();

  return (
    <AriaDisclosure
      defaultExpanded={defaultOpen}
      className={({ isExpanded }) => `simple-auditor-dropdown ${isExpanded ? "is-open" : "is-closed"} ${className}`.trim()}
    >
      {({ isExpanded }) => {
        const hiddenBodyProps = isExpanded ? {} : ({ inert: "" } as Record<string, string>);
        return (
          <>
            <AriaButton
              slot='trigger'
              type='button'
              className={`simple-auditor-dropdown-head ${headClassName}`.trim()}
              aria-controls={bodyId}
            >
              {title}
            </AriaButton>
            <div
              id={bodyId}
              className='simple-auditor-dropdown-body'
              aria-hidden={!isExpanded}
              {...hiddenBodyProps}
            >
              <div className='simple-auditor-dropdown-body-inner'>
                {children}
              </div>
            </div>
          </>
        );
      }}
    </AriaDisclosure>
  );
}

export type QuestionnaireResultsDashboardQuestionnaire = {
  questionnaireId: string;
  title: string;
  description?: string | null;
  createdAt?: number | null;
  openAt?: number | null;
  closeAt?: number | null;
  closedAt?: number | null;
  resultPublishedAt?: number | null;
  state?: string | null;
  resultPack?: QuestionnaireResultPackReference | null;
  questions: QuestionnaireQuestion[];
};

export type QuestionnaireResultsDashboardResponseDetail = {
  event: {
    id: string;
    created_at?: number | null;
  };
  accepted: boolean;
  rejectionReason?: string | null;
  includedInLatestPublish?: boolean;
  decryptedAnswerQuestionIds?: string[];
  response: {
    responseId: string;
    authorPubkey: string;
    submittedAt?: number | null;
    tokenNullifier?: string | null;
    tokenCommitment?: string | null;
    answers?: QuestionnaireResponseAnswer[];
  };
};

type QuestionnaireResultsDashboardProps = {
  questionnaire: QuestionnaireResultsDashboardQuestionnaire | null;
  questionSummaries: QuestionnaireResultQuestionSummary[];
  responseDetails: QuestionnaireResultsDashboardResponseDetail[];
  provisionalResponseDetails?: QuestionnaireResultsDashboardResponseDetail[];
  displayValidCount: number;
  displayInvalidCount?: number;
  loadedValidCount?: number;
  loadedInvalidCount?: number;
  publishedTotalsAvailable?: boolean;
  showSubmittedVotes?: boolean;
  variant?: "default" | "session";
  topControls?: ReactNode;
  coordinatorLabel?: string;
  coordinatorText: string;
  publishedAtLabel: string;
  publishedAtTime?: number | null;
  /** SHA-256 digest over the canonical result summary (the re-foldable proof). */
  resultHash?: string | null;
  canExportResults?: boolean;
  onExportResults?: () => void;
  actions?: ReactNode;
  responseDecryptControls?: ReactNode;
  fallbackQuestionSummaryNote?: string | null;
  emptyQuestionSummaryText?: string;
  emptySelectionText?: string;
  emptyResponsesText?: string;
  emptyResponseSelectionText?: string;
};

export function questionnaireResponseDetailMatchesSearch(
  entry: QuestionnaireResultsDashboardResponseDetail,
  searchQuery: string,
) {
  const query = searchQuery.trim().toLowerCase();
  if (!query) {
    return true;
  }
  const submitterIdentityFull = entry.response.authorPubkey.trim();
  const submitterIdentityShort = deriveActorDisplayId(submitterIdentityFull);
  const submitterIdentityWords = deriveIdentityWords(submitterIdentityFull);
  return (
    entry.response.responseId.toLowerCase().includes(query)
    || submitterIdentityShort.toLowerCase().includes(query)
    || submitterIdentityWords.toLowerCase().includes(query)
    || submitterIdentityFull.toLowerCase().includes(query)
    || (entry.response.tokenNullifier ?? "").toLowerCase().includes(query)
    || (entry.rejectionReason ?? "").toLowerCase().includes(query)
  );
}

function compareResponseDetailsByShortId(
  left: QuestionnaireResultsDashboardResponseDetail,
  right: QuestionnaireResultsDashboardResponseDetail,
) {
  const leftShortId = deriveActorDisplayId(left.response.authorPubkey).toLowerCase();
  const rightShortId = deriveActorDisplayId(right.response.authorPubkey).toLowerCase();
  const shortIdOrder = leftShortId.localeCompare(rightShortId, undefined, { numeric: true });
  if (shortIdOrder !== 0) {
    return shortIdOrder;
  }
  const leftResponseId = left.response.responseId.toLowerCase();
  const rightResponseId = right.response.responseId.toLowerCase();
  const responseIdOrder = leftResponseId.localeCompare(rightResponseId, undefined, { numeric: true });
  if (responseIdOrder !== 0) {
    return responseIdOrder;
  }
  return String(left.event.id).localeCompare(String(right.event.id));
}

export default function QuestionnaireResultsDashboard({
  questionnaire,
  questionSummaries,
  responseDetails,
  provisionalResponseDetails = [],
  displayValidCount,
  displayInvalidCount = responseDetails.filter((entry) => !entry.accepted).length,
  loadedValidCount,
  loadedInvalidCount,
  publishedTotalsAvailable = false,
  showSubmittedVotes = true,
  variant = "default",
  topControls,
  coordinatorLabel: suppliedCoordinatorLabel,
  coordinatorText,
  publishedAtLabel,
  publishedAtTime,
  resultHash = null,
  canExportResults = false,
  onExportResults,
  actions,
  responseDecryptControls,
  fallbackQuestionSummaryNote = null,
  emptyQuestionSummaryText: suppliedEmptyQuestionSummaryText,
  emptySelectionText: suppliedEmptySelectionText,
  emptyResponsesText: suppliedEmptyResponsesText,
  emptyResponseSelectionText: suppliedEmptyResponseSelectionText,
}: QuestionnaireResultsDashboardProps) {
  const t = useTSafe();
  const coordinatorLabel = suppliedCoordinatorLabel ?? t("roleOrganiser");
  const emptyQuestionSummaryText = suppliedEmptyQuestionSummaryText ?? t("noPublishedResults");
  const emptySelectionText = suppliedEmptySelectionText ?? t("selectResultsRound");
  const emptyResponsesText = suppliedEmptyResponsesText ?? t("noRoundResponses");
  const emptyResponseSelectionText = suppliedEmptyResponseSelectionText ?? t("selectResponsesRound");
  const [voterSearchQuery, setVoterSearchQuery] = useState("");
  const [resultSearchQuery, setResultSearchQuery] = useState("");
  const [showInvalidVotes, setShowInvalidVotes] = useState(false);
  const [submittedPageIndex, setSubmittedPageIndex] = useState(0);
  const [freeTextViewerQuestionId, setFreeTextViewerQuestionId] = useState<string | null>(null);

  const { locale } = useLocaleSafe();
  const displayQuestions = useMemo(() => questionnaire?.questions.map(question => {
    const prompt = resolveLocalised(translatedText(question.prompt, question.translations?.prompt), locale);
    if (!("options" in question)) return { ...question, prompt };
    const options = question.options.map(option => ({
      ...option, label: resolveLocalised(translatedText(option.label, option.translations?.label), locale),
    }));
    return { ...question, prompt, options };
  }) ?? [], [questionnaire?.questions, locale]);
  const selectedQuestionById = useMemo(
    () => new Map(displayQuestions.map(question => [question.questionId, question])),
    [displayQuestions],
  );
  const selectedQuestionNumberById = useMemo(
    () => buildQuestionLabelMap(questionnaire?.questions ?? []),
    [questionnaire?.questions],
  );
  const acceptedQuestionResponseCountById = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of responseDetails) {
      if (!entry.accepted || !Array.isArray(entry.response.answers)) {
        continue;
      }
      const answeredQuestionIds = new Set<string>();
      for (const answer of entry.response.answers) {
        answeredQuestionIds.add(answer.questionId);
      }
      for (const questionId of answeredQuestionIds) {
        counts.set(questionId, (counts.get(questionId) ?? 0) + 1);
      }
    }
    return counts;
  }, [responseDetails]);
  const acceptedQuestionLatestAtById = useMemo(() => {
    const latestByQuestionId = new Map<string, number>();
    for (const entry of responseDetails) {
      if (!entry.accepted || !Array.isArray(entry.response.answers)) {
        continue;
      }
      const eventTime = Number(entry.event.created_at ?? entry.response.submittedAt ?? 0);
      const submittedAt = Number(entry.response.submittedAt ?? 0);
      const entryTime = Math.max(eventTime, submittedAt);
      const answeredQuestionIds = new Set<string>();
      for (const answer of entry.response.answers) {
        answeredQuestionIds.add(answer.questionId);
      }
      for (const questionId of answeredQuestionIds) {
        latestByQuestionId.set(questionId, Math.max(latestByQuestionId.get(questionId) ?? 0, entryTime));
      }
    }
    return latestByQuestionId;
  }, [responseDetails]);
  const invalidResponseCount = useMemo(
    () => responseDetails.filter((entry) => !entry.accepted).length,
    [responseDetails],
  );
  const hasInvalidResponses = invalidResponseCount > 0;
  const loadedAcceptedCount = loadedValidCount ?? responseDetails.filter((entry) => entry.accepted).length;
  const loadedRejectedCount = loadedInvalidCount ?? invalidResponseCount;
  const loadedTotalCount = loadedAcceptedCount + loadedRejectedCount;
  const acceptedLoadedQuestionSummaryById = useMemo(() => {
    const summaries = buildLoadedQuestionSummaries(
      questionnaire?.questions ?? [],
      responseDetails.filter((entry) => entry.accepted),
    );
    return new Map(summaries.map((summary) => [summary.questionId, summary]));
  }, [questionnaire?.questions, responseDetails]);
  const { summaries: provisionalDeltaQuestionSummaryById, answerCount: provisionalPendingResponseCount } = useMemo(() => {
    // A delayed provisional event can be timestamped after the final ballot.
    const acceptedAuthors = new Set(responseDetails.filter((entry) => entry.accepted)
      .map((entry) => entry.response.authorPubkey.trim()).filter(Boolean));
    return buildPendingProvisionalQuestionSummaries(
      questionnaire?.questions ?? [],
      provisionalResponseDetails.filter((entry) => !acceptedAuthors.has(entry.response.authorPubkey.trim())),
      acceptedQuestionLatestAtById,
    );
  }, [acceptedQuestionLatestAtById, provisionalResponseDetails, questionnaire?.questions, responseDetails]);
  const effectiveQuestionSummaries = useMemo(() => {
    if (publishedTotalsAvailable) {
      return questionSummaries;
    }
    const combined = new Map<string, QuestionnaireResultQuestionSummary>();
    for (const [questionId, summary] of acceptedLoadedQuestionSummaryById) {
      combined.set(questionId, summary);
    }
    for (const [questionId, summary] of provisionalDeltaQuestionSummaryById) {
      combined.set(questionId, addQuestionSummaries(combined.get(questionId), summary));
    }
    return (questionnaire?.questions ?? [])
      .map((question) => combined.get(question.questionId))
      .filter((summary): summary is QuestionnaireResultQuestionSummary => Boolean(summary));
  }, [
    acceptedLoadedQuestionSummaryById,
    provisionalDeltaQuestionSummaryById,
    publishedTotalsAvailable,
    questionSummaries,
    questionnaire?.questions,
  ]);

  const humanReadableResults = useMemo<HumanReadableResults>(() => deriveHumanReadableResults({
    acceptedResponseCount: publishedTotalsAvailable ? displayValidCount : loadedAcceptedCount,
    rejectedResponseCount: publishedTotalsAvailable ? displayInvalidCount : loadedRejectedCount,
    questionSummaries: effectiveQuestionSummaries,
    questions: displayQuestions,
  }), [
    publishedTotalsAvailable,
    displayValidCount,
    displayInvalidCount,
    loadedAcceptedCount,
    loadedRejectedCount,
    effectiveQuestionSummaries,
    displayQuestions,
  ]);

  useEffect(() => {
    if (!hasInvalidResponses && showInvalidVotes) {
      setShowInvalidVotes(false);
    }
  }, [hasInvalidResponses, showInvalidVotes]);

  const filteredResponseDetails = useMemo(() => {
    const visibilityFiltered = showInvalidVotes
      ? responseDetails.filter((entry) => !entry.accepted)
      : responseDetails.filter((entry) => entry.accepted);
    return visibilityFiltered
      .filter((entry) => questionnaireResponseDetailMatchesSearch(entry, voterSearchQuery))
      .sort(compareResponseDetailsByShortId);
  }, [responseDetails, showInvalidVotes, voterSearchQuery]);
  const filteredQuestionSummaries = useMemo(
    () => effectiveQuestionSummaries.filter((summary) => (
      questionSummaryMatchesSearch(summary, selectedQuestionById.get(summary.questionId), resultSearchQuery, t)
    )),
    [effectiveQuestionSummaries, resultSearchQuery, selectedQuestionById, t],
  );
  const submittedPageCount = Math.max(1, Math.ceil(filteredResponseDetails.length / SUBMITTED_VOTES_PAGE_SIZE));
  const clampedSubmittedPageIndex = Math.min(submittedPageIndex, submittedPageCount - 1);
  const visibleResponseDetails = useMemo(() => {
    const pageStart = clampedSubmittedPageIndex * SUBMITTED_VOTES_PAGE_SIZE;
    return filteredResponseDetails.slice(pageStart, pageStart + SUBMITTED_VOTES_PAGE_SIZE);
  }, [clampedSubmittedPageIndex, filteredResponseDetails]);
  const visibleResponseStart = filteredResponseDetails.length > 0
    ? clampedSubmittedPageIndex * SUBMITTED_VOTES_PAGE_SIZE + 1
    : 0;
  const visibleResponseEnd = Math.min(
    filteredResponseDetails.length,
    visibleResponseStart + visibleResponseDetails.length - 1,
  );
  const shouldShowSubmittedPager = filteredResponseDetails.length > SUBMITTED_VOTES_PAGE_SIZE;

  useEffect(() => {
    setSubmittedPageIndex(0);
  }, [showInvalidVotes, voterSearchQuery]);

  useEffect(() => {
    if (submittedPageIndex !== clampedSubmittedPageIndex) {
      setSubmittedPageIndex(clampedSubmittedPageIndex);
    }
  }, [clampedSubmittedPageIndex, submittedPageIndex]);

  const displayTotalCount = Math.max(0, displayValidCount + displayInvalidCount);
  const displayValidityPercent = displayTotalCount > 0
    ? ((displayValidCount / displayTotalCount) * 100).toFixed(1)
    : "0.0";
  const displayValidityPercentNumber = Number(displayValidityPercent);
  const displayValidityPercentLabel = displayTotalCount > 0
    ? `${Math.round(displayValidityPercentNumber)}%`
    : "0%";
  const publishedProgressLabel = `${displayValidCount}/${displayTotalCount || 0} ${t("acceptedShort")} (${displayValidityPercentLabel})`;
  const loadedAcceptedPercent = loadedTotalCount > 0
    ? Math.round((loadedAcceptedCount / loadedTotalCount) * 100)
    : 0;
  const loadedProgressLabel = `${loadedAcceptedCount}/${loadedTotalCount || 0} ${t("acceptedShort")} (${loadedAcceptedPercent}%)`;
  const visibleTotalCount = publishedTotalsAvailable ? displayTotalCount : loadedTotalCount;
  const visibleProgressLabel = publishedTotalsAvailable ? publishedProgressLabel : loadedProgressLabel;
  const provisionalLabel = !publishedTotalsAvailable && provisionalPendingResponseCount > 0
    ? <small className="simple-provisional-count">{t("provisionalAnswers")} · {provisionalPendingResponseCount}</small>
    : null;
  const closingStatus = getClosingStatus(questionnaire, t);
  const questionnaireDescription = questionnaire?.description?.trim() ?? "";
  const isSessionVariant = variant === "session";
  const baseSummaryIncludesPending = !publishedTotalsAvailable;

  const renderAnswerList = (entry: QuestionnaireResultsDashboardResponseDetail) => (
    <ol className='simple-auditor-answer-list'>
      {entry.response.answers?.map((answer) => {
        const question = selectedQuestionById.get(answer.questionId);
        const questionNumber = selectedQuestionNumberById.get(answer.questionId);
        const prompt = `${questionNumber ? `${t("questionPrefix")}${questionNumber}. ` : ""}${resolveLocalised(question?.prompt ?? "", "en") || answer.questionId}`;
        const answerWasDecrypted = isAnswerDecrypted(entry, answer);
        if (answer.answerType === "yes_no") {
          return (
            <li key={`${entry.event.id}:${answer.questionId}`}>
              <span className='simple-auditor-answer-prompt'>{prompt}</span>
              <div className='simple-auditor-answer-values'>
                <span className='simple-auditor-answer-chip'>{answer.value ? t("answerYes") : t("answerNo")}</span>
                {answerWasDecrypted ? <DecryptedAnswerBadge /> : null}
              </div>
            </li>
          );
        }
        if (answer.answerType === "multiple_choice") {
          const selectedLabels = answer.selectedOptionIds.map((optionId) => (
            question?.type === "multiple_choice"
              ? resolveLocalised(question.options.find((option) => option.optionId === optionId)?.label ?? "", "en") || optionId
              : optionId
          ));
          return (
            <li key={`${entry.event.id}:${answer.questionId}`}>
              <span className='simple-auditor-answer-prompt'>{prompt}</span>
              <div className='simple-auditor-answer-values'>
                {selectedLabels.length > 0 ? selectedLabels.map((label) => (
                  <span key={label} className='simple-auditor-answer-chip'>{label}</span>
                )) : (
                  <span className='simple-auditor-answer-chip'>{t("noOption")}</span>
                )}
                {answerWasDecrypted ? <DecryptedAnswerBadge /> : null}
              </div>
            </li>
          );
        }
        if (answer.answerType === "rank") {
          const rankedLabels = answer.rankedOptionIds.map((optionId) => (
            question?.type === "rank"
              ? resolveLocalised(question.options.find((option) => option.optionId === optionId)?.label ?? "", "en") || optionId
              : optionId
          ));
          return (
            <li key={`${entry.event.id}:${answer.questionId}`}>
              <span className='simple-auditor-answer-prompt'>{prompt}</span>
              <div className='simple-auditor-answer-values'>
                {rankedLabels.length > 0 ? rankedLabels.map((label, labelIndex) => (
                  <span key={`${label}:${labelIndex}`} className='simple-auditor-answer-chip'>{labelIndex + 1}. {label}</span>
                )) : (
                  <span className='simple-auditor-answer-chip'>{t("noRanked")}</span>
                )}
                {answerWasDecrypted ? <DecryptedAnswerBadge /> : null}
              </div>
            </li>
          );
        }
        return (
          <li key={`${entry.event.id}:${answer.questionId}`} className='simple-auditor-answer-item-free-text'>
            <span className='simple-auditor-answer-prompt'>{prompt}</span>
            <div className='simple-auditor-answer-free-text-row'>
              <div className='simple-auditor-answer-free-text'>{answer.text || t("emptyAnswer")}</div>
              {answerWasDecrypted ? <DecryptedAnswerBadge /> : null}
            </div>
          </li>
        );
      })}
    </ol>
  );

  const renderResponseDisclosure = (entry: QuestionnaireResultsDashboardResponseDetail) => (
    Array.isArray(entry.response.answers) && entry.response.answers.length > 0 ? (
      <details className='simple-auditor-response-disclosure'>
        <summary>
          <span>{t("responses")} ({entry.response.answers.length})</span>
        </summary>
        <div className='simple-auditor-response-set'>
          {renderAnswerList(entry)}
        </div>
      </details>
    ) : (
      <p className='simple-voter-note'>{t("encrypted")}</p>
    )
  );

  const renderResponseIdentityWords = (identity: string) => {
    const words = deriveIdentityWords(identity);
    return words ? (
      <span className='simple-identity-words-badge'>
        {words}
      </span>
    ) : null;
  };

  const sessionResponseColumns: ColumnDef<QuestionnaireResultsDashboardResponseDetail>[] = [
    {
      id: "marker",
      header: t("identityMarker"),
      meta: { className: "is-marker", label: t("identityMarker") },
      cell: ({ row }) => {
        const entry = row.original;
        return (
          <div className='simple-session-response-marker-cell'>
            <span className='simple-response-short-id'>{deriveActorDisplayId(entry.response.authorPubkey)}</span>
            <TokenFingerprint
              tokenId={entry.response.authorPubkey}
              compact
              hideMetadata
              fingerprintTitle={t("colourHint")}
            />
          </div>
        );
      },
    },
    {
      id: "identity",
      header: t("submitterIdentity"),
      meta: { className: "is-identity", label: t("submitterIdentity") },
      cell: ({ row }) => (
        <div className='simple-response-identity-cell' title={row.original.response.authorPubkey}>
          {renderResponseIdentityWords(row.original.response.authorPubkey)}
        </div>
      ),
    },
    {
      id: "submitted",
      header: t("submittedAt"),
      meta: { className: "is-time", label: t("submittedAt") },
      cell: ({ row }) => formatQuestionnaireTime(t, row.original.response.submittedAt ?? row.original.event.created_at ?? 0),
    },
    {
      id: "responseId",
      header: t("responseId"),
      meta: { className: "is-response-id", label: t("responseId") },
      cell: ({ row }) => <span className='simple-session-response-id'>{row.original.response.responseId}</span>,
    },
    {
      id: "answers",
      header: t("answerList"),
      meta: { className: "is-answers", label: t("answerList") },
      cell: ({ row }) => renderResponseDisclosure(row.original),
    },
    {
      id: "status",
      header: t("statusLabel"),
      meta: { className: "is-status", label: t("statusLabel") },
      cell: ({ row }) => {
        const entry = row.original;
        return (
          <>
            <span className={`simple-auditor-status-chip${entry.accepted ? " simple-auditor-status-chip-accepted" : " simple-auditor-status-chip-invalid"}`}>
              {entry.accepted ? t("accepted") : t("invalid")}
            </span>
            {!entry.accepted ? (
              <p className='simple-auditor-invalid-reason'>
                {t("invalidReason")} {formatInvalidReason(entry.rejectionReason, t)}
              </p>
            ) : null}
          </>
        );
      },
    },
  ];
  const sessionResponseTable = useReactTable({
    data: visibleResponseDetails,
    columns: sessionResponseColumns,
    getCoreRowModel: getCoreRowModel(),
  });
  const questionSummaryContent = filteredQuestionSummaries.length > 0 ? (
    <>
      <div className='simple-auditor-question-grid simple-session-question-grid'>
        {filteredQuestionSummaries.map((summary) => {
          const questionNumber = selectedQuestionNumberById.get(summary.questionId);
          const questionTitle = resolveLocalised(selectedQuestionById.get(summary.questionId)?.prompt ?? "", "en") || `${t("voterQuestion")} ${summary.questionId}`;
          const questionResponseCount = acceptedQuestionResponseCountById.get(summary.questionId)
            ?? (publishedTotalsAvailable
              ? getSummaryResponseCount(summary, displayValidCount)
              : getSummaryVisibleResponseCount(summary));
          const pendingSummary = getCompatiblePendingSummary(
            summary,
            provisionalDeltaQuestionSummaryById.get(summary.questionId),
          );
          return (
            <article key={`${summary.questionId}:${summary.answerType}`} className='simple-auditor-question-card simple-session-question-card'>
              <div className='simple-auditor-question-card-head'>
                <p className='simple-session-question-number'>{t("questionPrefix")}{questionNumber ?? "?"}</p>
                <p className='simple-auditor-question-response-count'>
                  <span>{questionResponseCount} {t(questionResponseCount === 1 ? "responseShort" : "responsesShort")}</span>
                </p>
              </div>
              <div className='simple-auditor-question-card-content'>
                <h3 className='simple-voter-question'>{questionTitle}</h3>
                {summary.answerType === "yes_no" ? (
                  <YesNoSummaryCard
                    summary={summary}
                    pendingSummary={pendingSummary}
                    baseSummaryIncludesPending={baseSummaryIncludesPending}
                  />
                ) : summary.answerType === "multiple_choice" ? (
                  <MultipleChoiceSummaryCard
                    summary={summary}
                    question={selectedQuestionById.get(summary.questionId)}
                    responseCount={questionResponseCount}
                    pendingSummary={pendingSummary}
                    baseSummaryIncludesPending={baseSummaryIncludesPending}
                  />
                ) : summary.answerType === "rank" ? (
                  <RankSummaryCard
                    summary={summary}
                    question={selectedQuestionById.get(summary.questionId)}
                    pendingSummary={pendingSummary}
                    baseSummaryIncludesPending={baseSummaryIncludesPending}
                  />
                ) : (
                  <div className='simple-auditor-free-text-cardlet'>
                    <UiButton
                      icon='view'
                      className='simple-auditor-text-button'
                      onPress={() => setFreeTextViewerQuestionId(summary.questionId)}
                    >
                      {t("viewAnswers")}
                    </UiButton>
                  </div>
                )}
              </div>
            </article>
          );
        })}
      </div>
      {fallbackQuestionSummaryNote ? (
        <p className='simple-voter-note'>{fallbackQuestionSummaryNote}</p>
      ) : null}
    </>
  ) : effectiveQuestionSummaries.length > 0 && resultSearchQuery.trim() ? (
    <p className='simple-voter-empty'>{t("emptyFilter")}</p>
  ) : (
    <p className='simple-voter-empty'>{emptyQuestionSummaryText}</p>
  );
  const resultSummary = (
    <div className='simple-session-results-summary' aria-label={t("resultsSummary")}>
      <span><Users aria-hidden='true' /><strong>{loadedTotalCount}</strong><small>{t("responses")}</small></span>
      <span><CircleCheck aria-hidden='true' /><strong>{loadedAcceptedCount}</strong><small>{t("acceptedVotes")}</small></span>
      <span><Activity aria-hidden='true' /><strong>{provisionalPendingResponseCount}</strong><small>{t("provisionalAnswers")}</small></span>
    </div>
  );
  const submittedVotesContent = questionnaire ? (
    responseDetails.length > 0 ? (
      <>
        <div className={`simple-auditor-submitted-toolbar${isSessionVariant ? " simple-session-submitted-toolbar" : ""}`}>
          {!isSessionVariant ? (
            <div className='simple-auditor-submitted-stat'>
              <p className='simple-auditor-summary-label'>{t("loadedResponses")}</p>
              <p className='simple-auditor-score'>{responseDetails.length}</p>
            </div>
          ) : null}
          <div className='simple-auditor-submitted-filter'>
            <UiTextField
              label={t("filterVotes")}
              fieldClassName='simple-auditor-submitted-search-field'
              inputProps={{
                id: "simple-auditor-submitted-search",
                value: voterSearchQuery,
                onChange: (event) => setVoterSearchQuery(event.target.value),
                placeholder: t("searchID"),
              }}
            />
            {hasInvalidResponses ? (
              <UiSwitch
                className='simple-auditor-invalid-toggle'
                isSelected={showInvalidVotes}
                onChange={setShowInvalidVotes}
                label={t(invalidResponseCount === 1 ? "oneInvalidOnly" : "invalidOnly").replace("{n}", String(invalidResponseCount))}
              />
            ) : null}
          </div>
          {responseDecryptControls ? (
            <div className='simple-auditor-submitted-decrypt'>
              {responseDecryptControls}
            </div>
          ) : null}
        </div>
        {filteredResponseDetails.length > 0 ? (
          <div className='simple-auditor-submitted-pager' aria-label={t("votePages")}>
            <p>
              {t("showPage")} {visibleResponseStart}-{visibleResponseEnd} {t("pageOf")} {filteredResponseDetails.length}
              {" "}
              <span>{t("sortedById")}</span>
            </p>
            {shouldShowSubmittedPager ? (
              <div className='simple-auditor-submitted-pager-actions'>
                <UiButton
                  icon='chevronLeft'
                  className='simple-auditor-pager-button'
                  onPress={() => setSubmittedPageIndex((previous) => Math.max(0, previous - 1))}
                  isDisabled={clampedSubmittedPageIndex <= 0}
                  aria-label={t("previousVotes")}
                >
                  {t("actionPrevious")}
                </UiButton>
                <UiButton
                  icon='chevronRight'
                  iconPosition='end'
                  className='simple-auditor-pager-button'
                  onPress={() => setSubmittedPageIndex((previous) => Math.min(submittedPageCount - 1, previous + 1))}
                  isDisabled={clampedSubmittedPageIndex >= submittedPageCount - 1}
                  aria-label={t("nextVotes")}
                >
                  {t("actionNext")}
                </UiButton>
              </div>
            ) : null}
          </div>
        ) : null}
        {isSessionVariant ? (
          <div className='simple-session-table-wrap simple-session-submissions-table'>
            <UiDataTable
              table={sessionResponseTable}
              ariaLabel={t("submittedTable")}
            />
          </div>
        ) : (
          <ul className='simple-voter-list simple-auditor-result-list'>
            {visibleResponseDetails.map((entry) => (
              <li key={entry.event.id} className='simple-voter-list-item'>
                <div className='simple-auditor-result-row'>
                  <div className='simple-auditor-result-marker'>
                    <div className='simple-auditor-result-marker-label'>
                      <span>{deriveActorDisplayId(entry.response.authorPubkey)}</span>
                    </div>
                    <TokenFingerprint
                      tokenId={entry.response.authorPubkey}
                      compact
                      large
                      hideMetadata
                      fingerprintTitle={t("colourHint")}
                    />
                    {!entry.accepted ? (
                      <p className='simple-auditor-status-chip simple-auditor-status-chip-invalid'>
                        {t("invalid")}
                      </p>
                    ) : null}
                  </div>
                  <div className='simple-auditor-result-body'>
                    <dl className='simple-auditor-submission-meta'>
                      <div className='simple-auditor-submission-meta-identity'>
                        <dd title={entry.response.authorPubkey}>
                          {renderResponseIdentityWords(entry.response.authorPubkey)}
                        </dd>
                      </div>
                      <div className='simple-auditor-submission-meta-time'>
                        <dt>{t("submittedAt")}</dt>
                        <dd>{formatQuestionnaireTime(t, entry.response.submittedAt ?? entry.event.created_at ?? 0)}</dd>
                      </div>
                      <div className='simple-auditor-submission-meta-response'>
                        <dt>{t("responseId")}</dt>
                        <dd>{entry.response.responseId}</dd>
                      </div>
                    </dl>
                    {!entry.accepted ? (
                      <p className='simple-auditor-invalid-reason'>
                        {t("invalidReason")} {formatInvalidReason(entry.rejectionReason, t)}
                      </p>
                    ) : null}
                    {renderResponseDisclosure(entry)}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
        {filteredResponseDetails.length === 0 ? (
          <p className='simple-voter-empty'>{t("noVoterFilter")}</p>
        ) : null}
      </>
    ) : (
      <p className='simple-voter-empty'>{emptyResponsesText}</p>
    )
  ) : (
    <p className='simple-voter-empty'>{emptyResponseSelectionText}</p>
  );

  return (
    <>
      <section className={`simple-voter-section simple-auditor-panel simple-auditor-results-dashboard${isSessionVariant ? " simple-session-results-dashboard" : ""}`}>
        {isSessionVariant && topControls ? (
          <div className='simple-session-toolbar'>
            {topControls}
          </div>
        ) : null}
        {isSessionVariant ? (
          <div className='simple-session-results-heading'>
          <h2 className='simple-voter-section-title'>{publishedTotalsAvailable ? t("publishedResults") : t("liveResults")}</h2>
            {actions ? <div className='simple-session-results-actions'>{actions}</div> : null}
            <div className='simple-session-live-status' aria-label={t("liveStatus")}>
              <span className='simple-session-live-status-value'>
                {visibleProgressLabel}{provisionalLabel}
              </span>
              <StackedResultBar
                finalValue={publishedTotalsAvailable ? displayValidCount : loadedAcceptedCount}
                pendingValue={0}
                maxValue={Math.max(visibleTotalCount, 1)}
              />
            </div>
          </div>
        ) : null}
        {questionnaire ? (
          <>
            {isSessionVariant && questionnaireDescription ? (
              <p className='simple-session-questionnaire-description'>{questionnaireDescription}</p>
            ) : null}
            {isSessionVariant ? resultSummary : null}
            {isSessionVariant ? (
              <div className='simple-session-result-legend' aria-label={t("voteLegend")}>
                <span><i className='is-submitted' aria-hidden='true' />{publishedTotalsAvailable ? t("publishedResults") : t("acceptedVotes")}</span>
                {!publishedTotalsAvailable ? <span><i className='is-live' aria-hidden='true' />{t("provisionalAnswers")}</span> : null}
              </div>
            ) : null}
            {!isSessionVariant && (actions || (canExportResults && onExportResults)) ? (
              <div className='simple-auditor-results-hero'>
                {actions ?? (canExportResults && onExportResults ? (
                  <UiButton
                    icon='export'
                    className='simple-auditor-export-button'
                    onPress={onExportResults}
                  >
                    {t("exportResults")}
                  </UiButton>
                ) : null)}
              </div>
            ) : null}

            {!isSessionVariant ? (
              <AuditorDropdown
                className='simple-auditor-status-grid simple-auditor-summary-island'
                headClassName='simple-auditor-summary-island-head'
                title={(
                  <span className='simple-voter-section-title' role='heading' aria-level={2}>
                    {formatQuestionnaireDisplayId(questionnaire.questionnaireId)}
                  </span>
                )}
              >
                <section className='simple-auditor-status-card'>
                  <dl className='simple-auditor-status-details'>
                    <div className='simple-auditor-status-detail-row'>
                      <span className='simple-auditor-status-icon' aria-hidden='true'><CircleHelp /></span>
                      <div>
                        <dt>{t("voterQuestion")}</dt>
                        <dd>{questionnaire.title}</dd>
                      </div>
                    </div>
                    {questionnaireDescription ? (
                      <div className='simple-auditor-status-detail-row'>
                        <span className='simple-auditor-status-icon' aria-hidden='true'><FileText /></span>
                        <div>
                          <dt>{t("voteDescription")}</dt>
                          <dd>{questionnaireDescription}</dd>
                        </div>
                      </div>
                    ) : null}
                    <div className='simple-auditor-status-detail-row'>
                      <span className='simple-auditor-status-icon' aria-hidden='true'><CalendarDays /></span>
                      <div>
                        <dt>{publishedAtLabel}</dt>
                        <dd>{formatQuestionnaireTime(t, publishedAtTime)}</dd>
                      </div>
                    </div>
                    {closingStatus ? (
                      <div className='simple-auditor-status-detail-row'>
                        <span className='simple-auditor-status-icon' aria-hidden='true'><Clock3 /></span>
                        <div>
                          <dt>{closingStatus.heading}</dt>
                          <dd>{closingStatus.label}</dd>
                        </div>
                      </div>
                    ) : null}
                  </dl>
                </section>
                <section className='simple-auditor-status-card simple-auditor-total-card'>
                  <span className='simple-auditor-status-icon' aria-hidden='true'><Users /></span>
                  <p className='simple-auditor-summary-label'>{t("responses")}</p>
                  <StackedResultBar
                    finalValue={publishedTotalsAvailable ? displayValidCount : loadedAcceptedCount}
                    pendingValue={0}
                    maxValue={Math.max(visibleTotalCount, 1)}
                  />
                  <p className='simple-auditor-status-value'>
                    {visibleProgressLabel}{provisionalLabel}
                  </p>
                </section>
                <section className='simple-auditor-status-card simple-auditor-status-card-wide'>
                  <div className='simple-auditor-status-detail-row'>
                    <span className='simple-auditor-status-icon' aria-hidden='true'><UserRound /></span>
                    <div>
                      <p className='simple-auditor-summary-label'>{coordinatorLabel}</p>
                      <div className='simple-auditor-status-value simple-auditor-copy-value'>
                        <span className='simple-auditor-copy-value-text'>{coordinatorText}</span>
                        <button
                          type='button'
                          className='simple-auditor-copy-value-button'
                          aria-label={t("copyRole").replace("{role}", coordinatorLabel.toLowerCase())}
                          onClick={() => {
                            if (typeof navigator !== "undefined" && navigator.clipboard) {
                              void navigator.clipboard.writeText(coordinatorText);
                            }
                          }}
                        >
                          <Copy aria-hidden='true' />
                        </button>
                      </div>
                    </div>
                  </div>
                </section>
              </AuditorDropdown>
            ) : null}

            {!isSessionVariant ? (
              <AuditorDropdown
                className='simple-auditor-results-dropdown'
                headClassName='simple-auditor-results-dropdown-head'
                defaultOpen
                title={<span className='simple-voter-section-title simple-auditor-results-subtitle' role='heading' aria-level={2}>{t("results")}</span>}
              >
                {resultSummary}
                <HumanReadableResultsSummary results={humanReadableResults} />
                {effectiveQuestionSummaries.length > 0 ? (
                  <UiTextField
                    label={t("resultFilter")}
                    fieldClassName='simple-auditor-results-filter'
                    inputProps={{
                      id: 'simple-auditor-results-search',
                      value: resultSearchQuery,
                      onChange: (event) => setResultSearchQuery(event.target.value),
                      placeholder: t("resultSearch"),
                    }}
                  />
                ) : null}
                {questionSummaryContent}
              </AuditorDropdown>
            ) : questionSummaryContent}

            {!isSessionVariant ? (
              <AuditorDropdown
                className='simple-auditor-verification-dropdown'
                headClassName='simple-auditor-verification-dropdown-head'
                title={<span className='simple-voter-section-title simple-auditor-results-subtitle' role='heading' aria-level={2}>{t("verificationPack")}</span>}
              >
                <ResultVerificationPack
                  resultHash={resultHash}
                  resultPack={questionnaire.resultPack}
                  onExportResults={canExportResults && onExportResults ? onExportResults : undefined}
                />
              </AuditorDropdown>
            ) : null}
          </>
        ) : emptySelectionText ? (
          <p className='simple-voter-empty simple-auditor-empty-panel'>{emptySelectionText}</p>
        ) : null}
      </section>

      {showSubmittedVotes ? (
        isSessionVariant ? (
          <section className='simple-voter-section simple-auditor-submissions-section simple-session-submissions-section'>
            <div className='simple-auditor-submissions-header'>
              <h2 className='simple-voter-section-title'>{t("submittedVotes")}</h2>
            </div>
            {submittedVotesContent}
          </section>
        ) : (
          <AuditorDropdown
            className='simple-auditor-submissions-section simple-auditor-submissions-dropdown'
            headClassName='simple-auditor-submissions-dropdown-head'
            defaultOpen
            title={<span className='simple-voter-section-title' role='heading' aria-level={2}>{t("submittedVotes")}</span>}
          >
            <div className='simple-auditor-submissions-dropdown-body'>
              {submittedVotesContent}
            </div>
          </AuditorDropdown>
        )
      ) : null}

      {freeTextViewerQuestionId && questionnaire ? (
        <section
          className='token-fingerprint-overlay'
          role='dialog'
          aria-modal='true'
          aria-label={t("freeTextResponses")}
          onClick={() => setFreeTextViewerQuestionId(null)}
        >
          <UiButton
            icon='cancel'
            className='token-fingerprint-overlay-close'
            onPress={() => setFreeTextViewerQuestionId(null)}
          >
            {t("actionClose")}
          </UiButton>
          <div className='token-fingerprint-overlay-card simple-auditor-full-results-card' onClick={(event) => event.stopPropagation()}>
            <h3 className='simple-voter-question'>
              {resolveLocalised(selectedQuestionById.get(freeTextViewerQuestionId)?.prompt ?? "", "en") || freeTextViewerQuestionId}
            </h3>
            <ul className='simple-voter-list'>
              {responseDetails
                .filter((entry) => Array.isArray(entry.response.answers))
                .map((entry) => {
                  const freeText = entry.response.answers?.find((answer) => (
                    answer.questionId === freeTextViewerQuestionId && answer.answerType === "free_text"
                  ));
                  if (!freeText || freeText.answerType !== "free_text") {
                    return null;
                  }
                  return (
                    <li key={`${entry.event.id}:free-text`} className='simple-voter-list-item'>
                      <p className='simple-voter-note'>{entry.response.authorPubkey}</p>
                      <div className='simple-auditor-answer-free-text-row'>
                        <p className='simple-voter-question'>{freeText.text || t("emptyAnswer")}</p>
                        {isAnswerDecrypted(entry, freeText) ? <DecryptedAnswerBadge /> : null}
                      </div>
                    </li>
                  );
                })
                .filter(Boolean)}
            </ul>
            {!responseDetails.some((entry) => (
              Array.isArray(entry.response.answers)
              && entry.response.answers.some((answer) => answer.questionId === freeTextViewerQuestionId && answer.answerType === "free_text")
            )) ? (
              <p className='simple-voter-empty'>{t("noFreeText")}</p>
            ) : null}
          </div>
        </section>
      ) : null}
    </>
  );
}

function formatPercent(value: number) {
  return value % 1 === 0 ? String(value) : value.toFixed(1);
}

/**
 * The default, human-readable presentation of a result: plain counts plus a
 * per-question demographic breakdown (community/country and other tallies).
 * Renders the same numbers the verification pack commits to, without the
 * cryptographic detail.
 */
function HumanReadableResultsSummary({ results }: { results: HumanReadableResults }) {
  const t = useTSafe();
  return (
    <section className='simple-human-results' aria-label={t("resultsGlance")}>
      <p className='simple-human-results-counts'>
        <strong>{results.acceptedResponseCount}</strong> {t("acceptedShort")}
        {results.rejectedResponseCount > 0 ? (
          <span> · <strong>{results.rejectedResponseCount}</strong> {t("rejectedShort")}</span>
        ) : null}
        <span> {t("voterOf")} <strong>{results.totalResponseCount}</strong> {t("responsesShort")}</span>
      </p>
      {results.breakdowns.length > 0 ? (
        <dl className='simple-human-results-breakdown'>
          {results.breakdowns.map((breakdown) => (
            <div key={breakdown.questionId} className='simple-human-results-question'>
              <dt className='simple-human-results-question-prompt'>
                {breakdown.questionNumber !== null ? `${t("questionPrefix")}${breakdown.questionNumber}. ` : ""}{breakdown.prompt}
              </dt>
              <dd className='simple-human-results-question-entries'>
                {breakdown.entries.length > 0 ? (
                  breakdown.entries.map((entry) => (
                    <span key={entry.label} className='simple-human-results-entry'>
                      <span className='simple-human-results-entry-label'>
                        {breakdown.answerType === "yes_no" ? t(entry.label === "Yes" ? "answerYes" : "answerNo") : entry.label}
                      </span>
                      {" "}
                      <strong>{entry.count}</strong>
                      <span className='simple-human-results-entry-percent'> ({formatPercent(entry.percent)}%)</span>
                    </span>
                  ))
                ) : (
                  <span className='simple-human-results-entry-single'>{breakdown.responseCount} {t("writtenResponses")}</span>
                )}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </section>
  );
}

/**
 * The verifiable cryptographic pack, kept behind a link for auditors: the
 * re-foldable proof (`resultHash`) plus the raw CSV result pack. The
 * `resultHash` is a SHA-256 digest over the canonical result summary, so an
 * auditor can re-derive it from the published counts and question tallies.
 */
function ResultVerificationPack({
  resultHash,
  resultPack,
  onExportResults,
}: {
  resultHash: string | null | undefined;
  resultPack: QuestionnaireResultPackReference | null | undefined;
  onExportResults?: () => void;
}) {
  const t = useTSafe();
  return (
    <div className='simple-verification-pack'>
      <p className='simple-voter-note'>
        {t("hashHelp")}
      </p>
      {resultHash ? (
        <div className='simple-verification-pack-hash'>
          <p className='simple-auditor-summary-label'>{t("hashLabel")}</p>
          <div className='simple-auditor-copy-value'>
            <span className='simple-auditor-copy-value-text'>{resultHash}</span>
            <button
              type='button'
              className='simple-auditor-copy-value-button'
              aria-label={t("copyHash")}
              onClick={() => {
                if (typeof navigator !== "undefined" && navigator.clipboard) {
                  void navigator.clipboard.writeText(resultHash);
                }
              }}
            >
              <Copy aria-hidden='true' />
            </button>
          </div>
        </div>
      ) : (
        <p className='simple-voter-note'>{t("noHash")}</p>
      )}
      {resultPack?.url ? (
        <div className='simple-auditor-result-pack-links'>
          <a href={resultPack.url} target='_blank' rel='noreferrer'>{t("downloadPack")}</a>
          {(resultPack.mirrors ?? []).slice(0, 3).map((mirror, index) => (
            <a key={mirror.url} href={mirror.url} target='_blank' rel='noreferrer'>{t("mirrorLabel")} {index + 1}</a>
          ))}
        </div>
      ) : null}
      {onExportResults ? (
        <UiButton icon='export' className='simple-auditor-export-button' onPress={onExportResults}>
          {t("exportResults")}
        </UiButton>
      ) : null}
    </div>
  );
}

function isAnswerDecrypted(
  entry: QuestionnaireResultsDashboardResponseDetail,
  answer: QuestionnaireResponseAnswer,
) {
  return (entry.decryptedAnswerQuestionIds ?? []).includes(answer.questionId);
}

function DecryptedAnswerBadge() {
  const t = useTSafe();
  return (
    <span
      className='simple-auditor-answer-decrypted-badge'
      title={t("decryptedHint")}
    >
      {t("decryptedBadge")}
    </span>
  );
}

function PeopleIcon() {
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

function YesNoSummaryCard({
  summary,
  pendingSummary,
  baseSummaryIncludesPending,
}: {
  summary: Extract<QuestionnaireResultQuestionSummary, { answerType: "yes_no" }>;
  pendingSummary: QuestionnaireResultQuestionSummary | null;
  baseSummaryIncludesPending: boolean;
}) {
  const t = useTSafe();
  const pendingYesNo = pendingSummary?.answerType === "yes_no" ? pendingSummary : null;
  const rows = [
    {
      label: "Yes",
      baseCount: summary.yesCount,
      pendingCount: pendingYesNo?.yesCount ?? 0,
      className: "is-yes",
    },
    {
      label: "No",
      baseCount: summary.noCount,
      pendingCount: pendingYesNo?.noCount ?? 0,
      className: "is-no",
    },
  ].map((row) => ({
    ...row,
    layers: splitLayerValue(row.baseCount, row.pendingCount, baseSummaryIncludesPending),
  }));
  const total = rows.reduce((sum, row) => sum + row.layers.totalValue, 0);
  const sortedRows = [...rows].sort((left, right) => {
    if (right.layers.finalValue !== left.layers.finalValue) {
      return right.layers.finalValue - left.layers.finalValue;
    }
    if (right.layers.pendingValue !== left.layers.pendingValue) {
      return right.layers.pendingValue - left.layers.pendingValue;
    }
    return left.label === "Yes" ? -1 : 1;
  });
  const leadingValue = Math.max(...sortedRows.map((row) => row.layers.totalValue));
  return (
    <div className='simple-auditor-option-bars simple-auditor-boolean-bars'>
      {sortedRows.map((row) => {
        const percent = total > 0 ? (row.layers.totalValue / total) * 100 : 0;
        return (
          <div key={row.label} className={`simple-auditor-option-bar-row simple-auditor-boolean-bar-row ${row.className}${row.layers.totalValue > 0 && row.layers.totalValue === leadingValue ? " is-leading" : ""}`}>
            <div className='simple-auditor-option-bar-label'>
              <span>{t(row.label === "Yes" ? "answerYes" : "answerNo")}</span>
              <strong>{formatVoteShare(t, row.layers.finalValue, row.layers.pendingValue, percent)}</strong>
            </div>
            <StackedResultBar
              finalValue={row.layers.finalValue}
              pendingValue={row.layers.pendingValue}
              maxValue={total}
            />
          </div>
        );
      })}
    </div>
  );
}

function MultipleChoiceSummaryCard({
  summary,
  question,
  responseCount,
  pendingSummary,
  baseSummaryIncludesPending,
}: {
  summary: Extract<QuestionnaireResultQuestionSummary, { answerType: "multiple_choice" }>;
  question: QuestionnaireQuestion | undefined;
  responseCount: number;
  pendingSummary: QuestionnaireResultQuestionSummary | null;
  baseSummaryIncludesPending: boolean;
}) {
  const t = useTSafe();
  const pendingMultipleChoice = pendingSummary?.answerType === "multiple_choice" ? pendingSummary : null;
  const rows = getMultipleChoiceSummaryEntries(summary, question)
    .map(([optionId, baseCount]) => {
      const layers = splitLayerValue(
        baseCount,
        pendingMultipleChoice?.optionCounts[optionId] ?? 0,
        baseSummaryIncludesPending,
      );
      return { optionId, baseCount, layers };
    });
  const maxCount = Math.max(1, ...rows.map((row) => row.layers.totalValue));
  const totalResponses = Math.max(responseCount, ...rows.map((row) => row.layers.totalValue));
  return (
    <div className='simple-auditor-option-bars'>
      {rows
        .map((row) => {
          const label = question?.type === "multiple_choice"
            ? resolveLocalised(question.options.find((option) => option.optionId === row.optionId)?.label ?? "", "en") || row.optionId
            : row.optionId;
          const percentOfResponses = totalResponses > 0 ? (row.layers.totalValue / totalResponses) * 100 : 0;
          return { label, percentOfResponses, row };
        })
        .sort((left, right) => (
          right.row.layers.finalValue - left.row.layers.finalValue
          || right.row.layers.pendingValue - left.row.layers.pendingValue
          || left.label.localeCompare(right.label)
        ))
        .map(({ label, percentOfResponses, row }) => (
            <div key={row.optionId} className='simple-auditor-option-bar-row'>
              <div className='simple-auditor-option-bar-label'>
                <span>{label}</span>
                <strong>{formatVoteShare(t, row.layers.finalValue, row.layers.pendingValue, percentOfResponses)}</strong>
              </div>
              <StackedResultBar
                finalValue={row.layers.finalValue}
                pendingValue={row.layers.pendingValue}
                maxValue={maxCount}
              />
            </div>
        ))}
    </div>
  );
}

function RankSummaryCard({
  summary,
  question,
  pendingSummary,
  baseSummaryIncludesPending,
}: {
  summary: Extract<QuestionnaireResultQuestionSummary, { answerType: "rank" }>;
  question: QuestionnaireQuestion | undefined;
  pendingSummary: QuestionnaireResultQuestionSummary | null;
  baseSummaryIncludesPending: boolean;
}) {
  const t = useTSafe();
  const pendingRank = pendingSummary?.answerType === "rank" ? pendingSummary : null;
  const firstChoiceScore = question?.type === "rank" ? String(question.options.length) : "1";
  const rows = getRankSummaryEntries(summary, question)
    .map(([optionId, baseScore]) => {
      const layers = splitLayerValue(
        baseScore,
        pendingRank?.optionScores[optionId] ?? 0,
        baseSummaryIncludesPending,
      );
      const firstChoiceLayers = splitLayerValue(
        summary.rankCounts[optionId]?.[firstChoiceScore] ?? 0,
        pendingRank?.rankCounts[optionId]?.[firstChoiceScore] ?? 0,
        baseSummaryIncludesPending,
      );
      return { optionId, layers, firstChoiceLayers };
    })
    .sort((left, right) => (
      right.layers.finalValue - left.layers.finalValue
      || right.layers.pendingValue - left.layers.pendingValue
      || left.optionId.localeCompare(right.optionId)
    ));
  const bestScore = Math.max(1, ...rows.map((row) => row.layers.totalValue));
  return (
    <div className='simple-auditor-option-bars'>
      {rows
        .map((row, index) => {
          const label = question?.type === "rank"
            ? resolveLocalised(question.options.find((option) => option.optionId === row.optionId)?.label ?? "", "en") || row.optionId
            : row.optionId;
          return (
            <div key={row.optionId} className='simple-auditor-option-bar-row'>
              <div className='simple-auditor-option-bar-label'>
                <span>{index + 1}. {label}</span>
                <strong>
                  {formatRankShare(
                    t,
                    row.layers.totalValue,
                    row.firstChoiceLayers.totalValue,
                    row.layers.pendingValue,
                  )}
                </strong>
              </div>
              <StackedResultBar
                finalValue={row.layers.finalValue}
                pendingValue={row.layers.pendingValue}
                maxValue={bestScore}
                minimumPercent={8}
              />
            </div>
          );
        })}
    </div>
  );
}

function splitLayerValue(baseValue: number, pendingValue: number, baseIncludesPending: boolean) {
  const normalisedBaseValue = Math.max(0, Number(baseValue) || 0);
  const normalisedPendingValue = Math.max(0, Number(pendingValue) || 0);
  const finalValue = baseIncludesPending
    ? Math.max(0, normalisedBaseValue - normalisedPendingValue)
    : normalisedBaseValue;
  const livePendingValue = baseIncludesPending
    ? Math.min(normalisedBaseValue, normalisedPendingValue)
    : normalisedPendingValue;
  return {
    finalValue,
    pendingValue: livePendingValue,
    totalValue: finalValue + livePendingValue,
  };
}

function StackedResultBar({
  finalValue,
  pendingValue,
  maxValue,
  minimumPercent = 4,
}: {
  finalValue: number;
  pendingValue: number;
  maxValue: number;
  minimumPercent?: number;
}) {
  const final = Math.max(0, finalValue);
  const pending = Math.max(0, pendingValue);
  const total = final + pending;
  const totalWidth = total > 0 && maxValue > 0
    ? Math.min(100, Math.max(minimumPercent, (total / maxValue) * 100))
    : 0;
  const finalWidth = total > 0 ? (totalWidth * final) / total : 0;
  const pendingWidth = total > 0 ? totalWidth - finalWidth : 0;
  return (
    <div
      className={`simple-auditor-results-progress simple-auditor-results-progress-stacked${pending > 0 ? " has-live-pending" : ""}`}
      aria-hidden='true'
    >
      {finalWidth > 0 ? (
        <span className='simple-auditor-results-progress-final' style={{ width: `${finalWidth}%` }} />
      ) : null}
      {pendingWidth > 0 ? (
        <span className='simple-auditor-results-progress-live' style={{ width: `${pendingWidth}%` }} />
      ) : null}
    </div>
  );
}

function formatQuestionnaireTime(t: ReturnType<typeof useTSafe>, unix: number | null | undefined) {
  if (!unix) {
    return t("notSetValue");
  }
  return new Date(unix * 1000).toLocaleString();
}

function formatVoteShare(t: ReturnType<typeof useTSafe>, finalCount: number, liveCount: number, percent: number) {
  const total = finalCount + liveCount;
  return `${percent.toFixed(0)}% (${total})${liveCount > 0 ? ` · ${liveCount} ${t("liveShort")}` : ""}`;
}

function formatRankShare(t: ReturnType<typeof useTSafe>, score: number, firstChoices: number, livePendingScore: number) {
  return `${score} ${t("rankPoints")} · ${firstChoices} ${t("rankFirst")}${livePendingScore > 0 ? ` · ${livePendingScore} ${t("liveShort")}` : ""}`;
}

function questionSummaryMatchesSearch(
  summary: QuestionnaireResultQuestionSummary,
  question: QuestionnaireQuestion | undefined,
  searchQuery: string,
  t: ReturnType<typeof useTSafe>,
) {
  const query = searchQuery.trim().toLowerCase();
  if (!query) {
    return true;
  }
  const values = [
    summary.questionId,
    summary.answerType,
    summary.answerType.replaceAll("_", " "),
    t(({ yes_no: "questionTypeYesNo", multiple_choice: "questionTypeMultipleChoice", rank: "questionTypeRank", free_text: "questionTypeFreeText" } as const)[summary.answerType]),
    question?.prompt,
    question?.type,
    ...(question && "options" in question ? question.options.flatMap((option) => [option.optionId, option.label]) : []),
  ];
  return values.some((value) => String(value ?? "").toLowerCase().includes(query));
}

function buildLoadedQuestionSummaries(
  questions: QuestionnaireQuestion[],
  acceptedResponses: QuestionnaireResultsDashboardResponseDetail[],
): QuestionnaireResultQuestionSummary[] {
  return questions.map((question): QuestionnaireResultQuestionSummary => {
    if (question.type === "yes_no") {
      let yesCount = 0;
      let noCount = 0;
      for (const entry of acceptedResponses) {
        const answer = entry.response.answers?.find((candidate) => candidate.questionId === question.questionId);
        if (answer?.answerType !== "yes_no") {
          continue;
        }
        if (answer.value) {
          yesCount += 1;
        } else {
          noCount += 1;
        }
      }
      return {
        questionId: question.questionId,
        answerType: "yes_no",
        yesCount,
        noCount,
      };
    }

    if (question.type === "multiple_choice") {
      const optionCounts = Object.fromEntries(question.options.map((option) => [option.optionId, 0]));
      for (const entry of acceptedResponses) {
        const answer = entry.response.answers?.find((candidate) => candidate.questionId === question.questionId);
        if (answer?.answerType !== "multiple_choice") {
          continue;
        }
        for (const optionId of answer.selectedOptionIds) {
          if (Object.prototype.hasOwnProperty.call(optionCounts, optionId)) {
            optionCounts[optionId] += 1;
          }
        }
      }
      return {
        questionId: question.questionId,
        answerType: "multiple_choice",
        optionCounts,
      };
    }

    if (question.type === "rank") {
      const optionScores = Object.fromEntries(question.options.map((option) => [option.optionId, 0]));
      const rankCounts: Record<string, Record<string, number>> = Object.fromEntries(
        question.options.map((option) => [option.optionId, {}]),
      );
      let blankResponseCount = 0;
      for (const entry of acceptedResponses) {
        const answer = entry.response.answers?.find((candidate) => candidate.questionId === question.questionId);
        const rankedOptionIds = answer?.answerType === "rank"
          ? normaliseRankedOptionIds(question, answer.rankedOptionIds)
          : [];
        if (rankedOptionIds.length === 0) {
          blankResponseCount += 1;
        }
        const responseScores = calculateRankQuestionScores(question, rankedOptionIds);
        for (const [optionId, score] of Object.entries(responseScores)) {
          optionScores[optionId] = (optionScores[optionId] ?? 0) + score;
          const scoreKey = String(score);
          rankCounts[optionId][scoreKey] = (rankCounts[optionId][scoreKey] ?? 0) + 1;
        }
      }
      return {
        questionId: question.questionId,
        answerType: "rank",
        optionScores,
        rankCounts,
        responseCount: acceptedResponses.length,
        blankResponseCount,
      };
    }

    let freeTextCount = 0;
    for (const entry of acceptedResponses) {
      const answer = entry.response.answers?.find((candidate) => candidate.questionId === question.questionId);
      if (answer?.answerType === "free_text" && answer.text.trim()) {
        freeTextCount += 1;
      }
    }
    return {
      questionId: question.questionId,
      answerType: "free_text",
      freeTextCount,
    };
  });
}

function buildPendingProvisionalQuestionSummaries(
  questions: QuestionnaireQuestion[],
  provisionalResponses: QuestionnaireResultsDashboardResponseDetail[],
  acceptedLatestAtByQuestionId: Map<string, number>,
) {
  const summaries = new Map<string, QuestionnaireResultQuestionSummary>();
  let answerCount = 0;
  for (const question of questions) {
    const latestAcceptedAt = acceptedLatestAtByQuestionId.get(question.questionId) ?? 0;
    const candidateResponses = provisionalResponses
      .filter((entry) => (
        entry.accepted
        && Array.isArray(entry.response.answers)
        && entry.response.answers.some((answer) => answer.questionId === question.questionId)
      ))
      .filter((entry) => {
        if (latestAcceptedAt <= 0) {
          return true;
        }
        const eventTime = Number(entry.event.created_at ?? entry.response.submittedAt ?? 0);
        const submittedAt = Number(entry.response.submittedAt ?? 0);
        return Math.max(eventTime, submittedAt) > latestAcceptedAt;
      });
    const latestByAnonymousAuthor = new Map<string, QuestionnaireResultsDashboardResponseDetail>();
    for (const entry of candidateResponses) {
      const key = entry.response.authorPubkey.trim() || entry.response.responseId;
      const existing = latestByAnonymousAuthor.get(key);
      const entryTime = Number(entry.event.created_at ?? entry.response.submittedAt ?? 0);
      const existingTime = existing ? Number(existing.event.created_at ?? existing.response.submittedAt ?? 0) : -1;
      if (!existing || entryTime >= existingTime) {
        latestByAnonymousAuthor.set(key, entry);
      }
    }
    const latestCandidateResponses = [...latestByAnonymousAuthor.values()]
      .sort((left, right) => (
        Number(right.event.created_at ?? right.response.submittedAt ?? 0)
        - Number(left.event.created_at ?? left.response.submittedAt ?? 0)
      ));
    const pendingCount = latestCandidateResponses.length;
    if (pendingCount <= 0) {
      continue;
    }
    const pendingResponses = latestCandidateResponses.slice(0, pendingCount).map((entry) => ({
      ...entry,
      response: {
        ...entry.response,
        answers: entry.response.answers?.filter((answer) => answer.questionId === question.questionId) ?? [],
      },
    }));
    const summary = buildLoadedQuestionSummaries([question], pendingResponses)[0];
    if (summary && questionSummaryHasVisibleValue(summary)) {
      answerCount += pendingCount;
      summaries.set(question.questionId, summary);
    }
  }
  return { summaries, answerCount };
}

function getCompatiblePendingSummary(
  summary: QuestionnaireResultQuestionSummary,
  pendingSummary: QuestionnaireResultQuestionSummary | undefined,
): QuestionnaireResultQuestionSummary | null {
  if (!pendingSummary || pendingSummary.answerType !== summary.answerType) {
    return null;
  }
  return pendingSummary;
}

function addQuestionSummaries(
  left: QuestionnaireResultQuestionSummary | undefined,
  right: QuestionnaireResultQuestionSummary,
): QuestionnaireResultQuestionSummary {
  if (!left || left.answerType !== right.answerType || left.questionId !== right.questionId) {
    return right;
  }
  if (left.answerType === "yes_no" && right.answerType === "yes_no") {
    return {
      questionId: left.questionId,
      answerType: "yes_no",
      yesCount: left.yesCount + right.yesCount,
      noCount: left.noCount + right.noCount,
    };
  }
  if (left.answerType === "multiple_choice" && right.answerType === "multiple_choice") {
    const optionIds = new Set([...Object.keys(left.optionCounts), ...Object.keys(right.optionCounts)]);
    return {
      questionId: left.questionId,
      answerType: "multiple_choice",
      optionCounts: Object.fromEntries([...optionIds].map((optionId) => [
        optionId,
        (left.optionCounts[optionId] ?? 0) + (right.optionCounts[optionId] ?? 0),
      ])),
    };
  }
  if (left.answerType === "rank" && right.answerType === "rank") {
    const optionIds = new Set([...Object.keys(left.optionScores), ...Object.keys(right.optionScores)]);
    return {
      questionId: left.questionId,
      answerType: "rank",
      optionScores: Object.fromEntries([...optionIds].map((optionId) => [
        optionId,
        (left.optionScores[optionId] ?? 0) + (right.optionScores[optionId] ?? 0),
      ])),
      rankCounts: mergeRankCounts(left.rankCounts, right.rankCounts, (a, b) => a + b),
      responseCount: left.responseCount + right.responseCount,
      blankResponseCount: left.blankResponseCount + right.blankResponseCount,
    };
  }
  if (left.answerType === "free_text" && right.answerType === "free_text") {
    return {
      questionId: left.questionId,
      answerType: "free_text",
      freeTextCount: left.freeTextCount + right.freeTextCount,
    };
  }
  return right;
}

function mergeRankCounts(
  left: Record<string, Record<string, number>>,
  right: Record<string, Record<string, number>>,
  merge: (left: number, right: number) => number,
) {
  const optionIds = new Set([...Object.keys(left), ...Object.keys(right)]);
  return Object.fromEntries([...optionIds].map((optionId) => {
    const scoreIds = new Set([
      ...Object.keys(left[optionId] ?? {}),
      ...Object.keys(right[optionId] ?? {}),
    ]);
    return [
      optionId,
      Object.fromEntries([...scoreIds].map((scoreId) => [
        scoreId,
        merge(left[optionId]?.[scoreId] ?? 0, right[optionId]?.[scoreId] ?? 0),
      ])),
    ];
  }));
}

function questionSummaryHasVisibleValue(summary: QuestionnaireResultQuestionSummary) {
  return getSummaryVisibleResponseCount(summary) > 0
    || (summary.answerType === "rank" && Object.values(summary.optionScores).some((score) => score > 0));
}

function getSummaryVisibleResponseCount(summary: QuestionnaireResultQuestionSummary) {
  if (summary.answerType === "yes_no") {
    return summary.yesCount + summary.noCount;
  }
  if (summary.answerType === "multiple_choice") {
    return Math.max(0, ...Object.values(summary.optionCounts));
  }
  if (summary.answerType === "rank") {
    return summary.responseCount;
  }
  return summary.freeTextCount;
}

function getSummaryResponseCount(summary: QuestionnaireResultQuestionSummary, displayValidCount: number) {
  if (summary.answerType === "yes_no") {
    return summary.yesCount + summary.noCount;
  }
  if (summary.answerType === "multiple_choice") {
    return displayValidCount;
  }
  if (summary.answerType === "rank") {
    return summary.responseCount;
  }
  return summary.freeTextCount;
}

function formatInvalidReason(reason: string | null | undefined, t: ReturnType<typeof useTSafe>) {
  const normalised = reason?.trim() ?? "";
  if (!normalised) {
    return t("noReason");
  }
  const labels: Record<string, string> = {
    duplicate_nullifier: t("repeatToken"),
    duplicate_response: t("repeatResponse"),
    invalid_token_proof: t("invalidProof"),
    unknown_token_proof: t("unknownProof"),
    invalid_payload_shape: t("invalidPayload"),
    questionnaire_closed: t("closedReason"),
  };
  return labels[normalised] ?? normalised.replaceAll("_", " ");
}

const QUESTIONNAIRE_TIMER_DISABLED_CLOSE_SECONDS = 5_256_000 * 60;

function hasScheduledClose(questionnaire: QuestionnaireResultsDashboardQuestionnaire | null) {
  const closeAt = questionnaire?.closeAt ?? null;
  if (!closeAt || !Number.isFinite(closeAt)) {
    return false;
  }
  const startsAt = questionnaire?.openAt ?? questionnaire?.createdAt ?? null;
  if (startsAt && Number.isFinite(startsAt)) {
    return closeAt - startsAt < QUESTIONNAIRE_TIMER_DISABLED_CLOSE_SECONDS;
  }
  return true;
}

function getClosingStatus(questionnaire: QuestionnaireResultsDashboardQuestionnaire | null, t: ReturnType<typeof useTSafe>) {
  const isClosed = questionnaire?.state === "closed" || questionnaire?.state === "results_published";
  const heading = isClosed ? t("statusClosed") : t("closingLabel");
  if (!questionnaire) {
    return null;
  }
  if (isClosed) {
    const closedAt = questionnaire.closedAt ?? questionnaire.resultPublishedAt ?? questionnaire.closeAt ?? null;
    return { heading, label: closedAt ? formatQuestionnaireTime(t, closedAt) : t("statusClosed") };
  }
  if (!hasScheduledClose(questionnaire)) {
    return null;
  }
  return { heading, label: formatQuestionnaireTime(t, questionnaire.closeAt) };
}

function getMultipleChoiceSummaryEntries(
  summary: Extract<QuestionnaireResultQuestionSummary, { answerType: "multiple_choice" }>,
  question: QuestionnaireQuestion | undefined,
) {
  if (question?.type === "multiple_choice") {
    return question.options.map((option) => [option.optionId, summary.optionCounts[option.optionId] ?? 0] as const);
  }
  return Object.entries(summary.optionCounts);
}

function getRankSummaryEntries(
  summary: Extract<QuestionnaireResultQuestionSummary, { answerType: "rank" }>,
  question: QuestionnaireQuestion | undefined,
) {
  const entries = question?.type === "rank"
    ? question.options.map((option) => [option.optionId, summary.optionScores[option.optionId] ?? 0] as const)
    : Object.entries(summary.optionScores);
  return [...entries].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]));
}
