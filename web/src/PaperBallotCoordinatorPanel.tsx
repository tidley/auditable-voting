import { useTSafe } from "./i18n/LanguageContext";
import { useEffect, useMemo, useRef, useState } from "react";
import type { QuestionnaireDefinition } from "./questionnaireProtocol";
import { buildPaperBallotDocument } from './paperBallotDocument';
import { generatePaperBallot } from "./paperBallot";
import type { QuestionnaireOptionACoordinatorRuntime } from "./questionnaireOptionARuntime";
import { isLoopbackVoterUrl } from './otpDelivery/issuerStatus';
import { buildQuestionnaireInviteUrl } from './questionnaireInvite';
import { batchDefaultExpiry, createPaperBallotAdmissionSheet, normalisePaperBallotMasterlistNumber, paperBallotExpiryToIsoUtc, type PrintablePaperBallotAdmission } from "./paperBallotAdmission";
import { UiButton, UiTextArea } from "./ui/DesignLayer";
import UiDateTimeField from './ui/UiDateTimeField';

// Copy public routing fields only. Never print auto-request flags, fragments or private invites.
function publicPaperLink(value: string | undefined, electionId: string) {
  if (!value || isLoopbackVoterUrl(value)) return;
  let url: URL;
  try { url = new URL(value); } catch { return; }
  if (url.protocol !== 'https:' || url.origin !== window.location.origin || url.searchParams.get('q') !== electionId) return;
  return buildQuestionnaireInviteUrl({
    electionId, login: false, admissionByCode: true, coordinatorNpub: url.searchParams.get('coordinator'), relays: url.searchParams.getAll('relay'),
  });
}

export default function PaperBallotCoordinatorPanel(props: {
  voterUrl?: string;
  electionId: string;
  definition: QuestionnaireDefinition | null;
  runtime: QuestionnaireOptionACoordinatorRuntime | null;
  onAdmissionsChanged?: () => void;
}) {
  const t = useTSafe();
  const [masterlistNumbers, setMasterlistNumbers] = useState("");
  const [createdAt] = useState(Date.now);
  const [customExpiry, setExpiresAt] = useState<string>();
  const startsAt = Math.max(createdAt, (props.definition?.openAt ?? 0) * 1000);
  const expiresAt = customExpiry ?? batchDefaultExpiry(new Date(startsAt), props.definition?.closeAt);
  const [sheet, setSheet] = useState<PrintablePaperBallotAdmission[]>([]);
  const [busy, setBusy] = useState(false);
  const voterLink = publicPaperLink(props.voterUrl, props.electionId);
  const { total, fresh, skipped } = useMemo(() => {
    const numbers = masterlistNumbers.split(/[\n,]+/).map(normalisePaperBallotMasterlistNumber).filter(Boolean);
    const existing = new Set(sheet.map(entry => entry.masterlistNumber));
    const fresh = [...new Set(numbers)].filter(number => !existing.has(number));
    return { total: numbers.length, fresh, skipped: numbers.length - fresh.length };
  }, [masterlistNumbers, sheet]);
  const [status, setStatus] = useState("");
  const [printFile, setPrintFile] = useState<Blob>();
  const [printDocumentUrl, setPrintDocumentUrl] = useState('');
  const generating = useRef(false);

  useEffect(() => {
    if (!printFile) return;
    const url = URL.createObjectURL(printFile);
    setPrintDocumentUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [printFile]);

  async function generate() {
    if (generating.current) return;
    if (!props.runtime || !props.definition || props.definition.questionnaireId !== props.electionId) {
      setStatus(t("paperBefore"));
      return;
    }
    const expiry = paperBallotExpiryToIsoUtc(expiresAt);
    const expiryMs = Date.parse(expiry);
    if (!total) {
      setStatus(t("paperNeedNumber"));
      return;
    }
    if (!fresh.length) {
      setStatus(t("paperExisting"));
      return;
    }
    if (!Number.isFinite(expiryMs) || expiryMs <= Date.now()) {
      setStatus(t("paperFuture"));
      return;
    }
    if (expiryMs <= props.definition.openAt * 1000) {
      setStatus(t("paperAfter"));
      return;
    }
    if (expiryMs > props.definition.closeAt * 1000) {
      setStatus(t("paperWithin"));
      return;
    }
    generating.current = true;
    setBusy(true);
    setStatus(t("paperPreparing"));
    try {
      const next = await createPaperBallotAdmissionSheet({
        electionId: props.electionId,
        masterlistNumbers: fresh,
        expiresAt: expiry,
      });
      if (!next.length) {
        setStatus(t("paperInputs"));
        return;
      }
      const batch = [...sheet, ...next];
      const html = buildPaperBallotDocument(batch.map(entry => generatePaperBallot({
        definition: props.definition!, masterlistNumber: entry.masterlistNumber, code: entry.code, expiresAt: entry.admission.expiresAt,
      })), voterLink);
      const file = new Blob([html], { type: 'text/html;charset=utf-8' });
      props.runtime.addPaperBallotAdmissions(next.map((entry) => entry.admission));
      setPrintFile(file);
      setSheet(batch);
      setStatus(`${batch.length} ${t(batch.length === 1 ? "paperReady" : "paperSeveralReady")}`);
      props.onAdmissionsChanged?.();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : t("paperError"));
    } finally {
      generating.current = false;
      setBusy(false);
    }
  }

  return <section className='simple-settings-card' aria-label={t("paperPrinted")}>
    <h3 className='simple-voter-question'>{t("paperPrinted")}</h3>
    <p className='simple-voter-note'>{t("paperOne")}</p>
    <p className='simple-voter-note'>{t("paperPrint")}</p>
    <details className='simple-organiser-disclosure'>
      <summary>{t("paperExpiryInfo")}</summary>
      <p className='simple-voter-note'>{t("paperPrivacy")}</p>
    </details>
    <p className='simple-voter-note'>{t("paperNumbers")}</p>
    <UiTextArea
      label={t("paperList")}
      textAreaClassName='simple-voter-input'
      isDisabled={busy}
      textAreaProps={{ value: masterlistNumbers, rows: 3, placeholder: "ML-001\nML-002", onChange: (event) => { setMasterlistNumbers(event.target.value); setStatus(""); } }}
    />
    {(fresh.length > 0 || (total > 0 && !status)) && <p className='simple-voter-note' aria-live='polite'>
      {fresh.length} {t(fresh.length === 1 ? "paperNew" : "paperNewMany")}{skipped ? ` · ${skipped} ${t(skipped === 1 ? "paperDuplicate" : "paperDuplicates")}` : ''}
    </p>}
    <UiDateTimeField isDisabled={busy} label={t("paperExpiry")} value={expiresAt} onChange={setExpiresAt} />
    <p className='simple-voter-note'>{t("paperTime")}</p>
    <div className='simple-voter-action-row simple-voter-action-row-inline'>
      <UiButton icon='key' variant={fresh.length ? 'primary' : 'secondary'} onPress={() => void generate()} isDisabled={!props.electionId || busy}>{t("paperGenerate")}</UiButton>
    </div>
    {status ? <p className='simple-voter-note' role='status'>{status}</p> : null}
    {printDocumentUrl && !busy ? <>
      <div className='simple-voter-action-row simple-voter-action-row-inline'>
        <a className='av-ui-button av-ui-button-primary' href={printDocumentUrl} target='_blank' rel='noopener noreferrer'>{t("paperOpen")}</a>
        <a className='av-ui-button av-ui-button-secondary' href={printDocumentUrl} download={`paper-ballots-${props.electionId.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 100)}.html`}>{t("paperDownload")}</a>
      </div>
      <p className='simple-voter-note'>{t("paperSave")}</p>
      {!voterLink && <p className='simple-voter-note'>{t("paperNoLink")}</p>}
    </> : null}
  </section>;
}
