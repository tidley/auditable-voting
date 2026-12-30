import type { PaperBallot } from "./paperBallot";
import { resolveLocalised } from "./i18n/resolveLocale";
import { buildQuestionLabelMap } from './questionnaireEditorTree';
import { formatPaperBallotCode } from './paperBallotAdmission';

export default function PaperBallotPrint({ ballot, qrSize }: { ballot: PaperBallot; qrSize?: number }) {
  const questionLabels = buildQuestionLabelMap(ballot.questions);
  return <article className="ballot-print">
    <header className="ballot-header">
      <h1 className="ballot-title">{ballot.questionnaireTitle}</h1>
      <p className="ballot-id">Ballot ID: {ballot.questionnaireId}</p>
    </header>
    <section className="ballot-info">
      {qrSize && <svg className="ballot-qr" role="img" aria-label="Scan to open the questionnaire" viewBox={`-4 -4 ${qrSize + 8} ${qrSize + 8}`}>
        <rect x="-4" y="-4" width={qrSize + 8} height={qrSize + 8} fill="white" />
        <use href="#voting-qr" />
      </svg>}
      <h2 className="ballot-section-title">Vote online</h2>
      <p>Admission code: <code>{formatPaperBallotCode(ballot.code)}</code></p>
      <p>Use by {ballot.expiresAt.slice(0, 16).replace('T', ' ')} UTC · Keep private</p>
      <ol>
        <li>{qrSize ? 'Scan the QR or open the link from your organiser.' : 'Open the link from your organiser.'}</li>
        <li>Enter the code. Select <strong>Use admission code</strong>.</li>
        <li>Answer online. Select <strong>Submit</strong>. Open <strong>Vote reference</strong>.</li>
      </ol>
      <p>Each code works once. Retry in the same browser.</p>
      <p>Master-list number{/[A-Z]/i.test(ballot.code) ? ' (enter with this older code)' : ' (reference only)'}: <strong>{ballot.masterlistNumber}</strong></p>
    </section>
    <section className="ballot-questions">
      <h2 className="ballot-section-title">Worksheet · Marks on paper do not count</h2>
      <p>* Required if shown. Skip questions that do not apply.</p>
      {ballot.questions.map((question) => <div key={question.questionId} className="ballot-question">
        {question.conditionInstruction ? <p className="ballot-condition">{question.conditionInstruction}</p> : null}
        <p className="ballot-question-prompt">{questionLabels.get(question.questionId)}. {resolveLocalised(question.prompt, "en")}{question.required ? " *" : ""}</p>
        {question.type === "rank" && <p>Start at 1 for your first choice.{question.minimumRanked > 0 && ` Rank at least ${question.minimumRanked}.`}</p>}
        {question.type === "multiple_choice" && <p>{question.multiSelect ? 'Choose all that apply.' : 'Choose one.'}</p>}
        {question.type === "yes_no" ? <p>☐ Yes　 ☐ No</p> : null}
        {question.type === "free_text" ? <div className="ballot-blank-lines">{[0, 1, 2, 3].map((line) => <div key={line} className="ballot-blank-line" />)}</div> : null}
        {question.type === "multiple_choice" || question.type === "rank" ? question.options.map((option) => <p className="ballot-option" key={option.optionId}>{question.type === "rank" ? "___" : "☐"} {resolveLocalised(option.label, "en")}</p>) : null}
      </div>)}
    </section>
  </article>;
}
