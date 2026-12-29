import type { QuestionnaireDefinition, QuestionnaireQuestion } from "./questionnaireProtocol";
import { resolveLocalised } from "./i18n/resolveLocale";
import { buildQuestionLabelMap } from './questionnaireEditorTree';

export type PaperBallotQuestion = QuestionnaireQuestion & { conditionInstruction?: string };

export interface PaperBallot {
  questionnaireId: string;
  questionnaireTitle: string;
  questions: PaperBallotQuestion[];
  masterlistNumber: string;
  code: string;
  expiresAt: string;
  generatedAt: number;
}

// This object is for the current print session only. Never persist it.
export function generatePaperBallot(input: {
  definition: QuestionnaireDefinition;
  masterlistNumber: string;
  code: string;
  expiresAt: string;
}): PaperBallot {
  const questionLabels = buildQuestionLabelMap(input.definition.questions);
  return {
    questionnaireId: input.definition.questionnaireId,
    questionnaireTitle: resolveLocalised(input.definition.title, "en"),
    masterlistNumber: input.masterlistNumber,
    code: input.code,
    expiresAt: input.expiresAt,
    generatedAt: Date.now(),
    questions: input.definition.questions.map((question) => {
      const condition = question.showIf;
      if (!condition) return { ...question };
      const parent = input.definition.questions.find(candidate => candidate.questionId === condition.dependsOnQuestionId);
      const label = questionLabels.get(condition.dependsOnQuestionId) ?? condition.dependsOnQuestionId;
      const answer = condition.requiredAnswer;
      const requirement = answer.answerType === "yes_no"
        ? `${answer.value ? "Yes" : "No"} for question ${label}.`
        : `all of these for question ${label}: ${answer.selectedOptionIds.map(id => parent?.type === "multiple_choice"
          ? resolveLocalised(parent.options.find(option => option.optionId === id)?.label, "en") || id : id).join("; ")}.${parent?.type === "multiple_choice" && parent.multiSelect ? " Other choices are OK." : ""}`;
      return { ...question, conditionInstruction: `Answer only if you chose ${requirement} Otherwise leave blank.` };
    }),
  };
}
