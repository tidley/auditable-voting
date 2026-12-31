import type { SupportedLocale } from "../i18n/types";
import { buildAdmissionEmail, emailLanguages } from "./admissionLink.mjs";
import { useLocaleSafe, useTSafe } from "../i18n/LanguageContext";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import type { QuestionnaireDefinition } from "../questionnaireProtocol";
import type { QuestionnaireOptionACoordinatorRuntime } from "../questionnaireOptionARuntime";
import {
  batchDefaultExpiry,
  createPaperBallotAdmissionSheet,
  formatPaperBallotCode,
  paperBallotExpiryToIsoUtc,
  type PrintablePaperBallotAdmission,
} from "../paperBallotAdmission";
import { parseResidentCsv, type ResidentEntry } from "../residentRegister";
import { tryWriteClipboard } from "../clipboard";
import { useTransientCopiedLabel } from "../useTransientCopiedLabel";
import {
  buildEmailDeliveryBundleCsv,
  buildResidentCsv,
  escapeCsvField,
  parseResultsCsv,
  readDeliveryRows,
  type EmailDeliveryBundleRow,
  type DeliveryResultRow,
} from "./csv";
import UiDateTimeField from "../ui/UiDateTimeField";
import { resolveLocalised } from "../i18n/resolveLocale";
import type { SignerService } from "../services/signerService";
import { emailSenderEndpoints, extractBundleElectionId, extractBundleVoteUrl, nip98Authorization } from "./relayAuth";
import { deriveIssuerReadiness, isLoopbackVoterUrl, type IssuerStatus } from "./issuerStatus";

interface IssuedEmailAdmission {
  resident: ResidentEntry;
  admission: PrintablePaperBallotAdmission;
}

interface DraftResident {
  id: string;
  mastersListNumber: string;
  name: string;
  email: string;
  phone: string;
}

interface DeliveryPanelProps {
  electionId: string;
  definition: QuestionnaireDefinition | null;
  runtime: QuestionnaireOptionACoordinatorRuntime | null;
  voterUrl: string;
  signer?: SignerService | null;
  issuerStatus?: IssuerStatus | null;
  onSwitchToBrowserOnly?: () => void;
  onAdmissionsChanged?: () => void;
}

type SenderTransport = "smtp" | "cashu";

interface SenderHealth {
  emailLanguages?: SupportedLocale[];
  service: string;
  transports: SenderTransport[];
  maxRecipients: number;
}

const HEALTH_TIMEOUT_MS = 4_000;
const SEND_RETRY_DELAY_MS = 250;
const RELAY_URL_STORAGE_KEY = "app:auditable-voting:email-relay-url";

function readStoredRelayUrl(): string {
  try {
    return window.localStorage.getItem(RELAY_URL_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

function timeoutSignal(ms: number): AbortSignal | undefined {
  return typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
    ? AbortSignal.timeout(ms)
    : undefined;
}

async function probeSenderHealth(endpoints: ReturnType<typeof emailSenderEndpoints>, signal?: AbortSignal): Promise<SenderHealth> {
  const response = await fetch(endpoints.health, {
    cache: "no-store",
    headers: { accept: "application/json" },
    signal,
  });
  if (!response.ok) throw new Error("Email sender unavailable.");
  const health = await response.json() as Partial<SenderHealth>;
  const expectedService = endpoints.remote ? "auditable-voting-email-relay" : "auditable-voting-email-sender";
  if (health.service !== expectedService || !Array.isArray(health.transports) || typeof health.maxRecipients !== "number") {
    throw new Error("Email sender unavailable.");
  }
  const transports = health.transports.filter((value): value is SenderTransport => value === "smtp" || value === "cashu");
  return { service: health.service, transports, maxRecipients: health.maxRecipients, emailLanguages: health.emailLanguages };
}

export { batchDefaultExpiry } from '../paperBallotAdmission';

function csvHeader(csv: string): string[] {
  const first = csv.split(/\r?\n/).find((line) => line.trim());
  return (first ?? "").replace(/^\uFEFF/, "").split(",").map((value) => value.trim().toLowerCase());
}

function draftFromResident(resident: ResidentEntry, id: string): DraftResident {
  return {
    id,
    mastersListNumber: String(resident.mastersListNumber),
    name: resident.name ?? "",
    email: resident.email,
    phone: resident.phone ?? "",
  };
}

export function emailVoterUrl(voterUrl: string): string {
  try {
    const url = new URL(voterUrl);
    url.searchParams.delete("request_ballot");
    url.searchParams.delete("auto_request");
    url.searchParams.set("admission", "code");
    return url.toString().replace(/\?$/, "");
  } catch {
    return voterUrl;
  }
}

function CopyEmail({ row, languages }: { row: EmailDeliveryBundleRow; languages: SupportedLocale[] }) {
  const t = useTSafe();
  const { isCopied, showCopied } = useTransientCopiedLabel();
  const [manual, setManual] = useState("");
  const key = row.mastersListNumber;
  const languageKey = languages.join(",");
  useEffect(() => setManual(""), [row.email, row.code, row.voteUrl, languageKey]);

  async function copyEmail() {
    let text: string;
    try {
      text = buildAdmissionEmail(row, "", languages).text;
    } catch {
      setManual(t("invalidMailRow"));
      return;
    }
    if (await tryWriteClipboard(text)) {
      setManual("");
      showCopied(key);
    } else {
      setManual(text);
    }
  }

  return <div className="resident-copy">
    <button className="simple-voter-secondary" type="button" onClick={() => void copyEmail()}
      aria-label={`${t("copyEmail")} · ${row.email}`}>
      {isCopied(key) ? t("actionCopied") : t("copyEmail")}
    </button>
    {manual && <div>
      <label>{t("mailFallback")}
        <textarea className="simple-voter-input" readOnly rows={6} value={manual} onFocus={event => event.target.select()} />
      </label>
      <button type="button" className="simple-voter-secondary" onClick={() => setManual("")}>{t("hide")}</button>
    </div>}
  </div>;
}

export default function DeliveryPanel(props: DeliveryPanelProps) {
  const t = useTSafe();
  const { locale } = useLocaleSafe();
  const [chosenLanguages, setChosenLanguages] = useState<SupportedLocale[] | null>(null);
  const languages = chosenLanguages ?? [locale];
  const allSelected = languages.length === emailLanguages.length;
  const hostedOrigin = typeof window !== "undefined"
    && !["localhost", "127.0.0.1", "::1", "[::1]"].includes(window.location.hostname);
  const [rows, setRows] = useState<DraftResident[]>([]);
  const [csvErrors, setCsvErrors] = useState<string[]>([]);
  const [issued, setIssued] = useState<IssuedEmailAdmission[]>([]);
  const [deliveryBundle, setDeliveryBundle] = useState<{ csv: string; recipients: EmailDeliveryBundleRow[]; count: number; fileName: string; electionId: string; voteUrl: string } | null>(null);
  const [sameMachineTest, setSameMachineTest] = useState(false);
  const [revealed, setRevealed] = useState<Set<number>>(() => new Set());
  const [expiresAt, setExpiresAt] = useState(() => batchDefaultExpiry());
  const [status, setStatus] = useState("");
  const [delivery, setDelivery] = useState<Record<string, DeliveryResultRow>>({});
  const [senderHealth, setSenderHealth] = useState<SenderHealth | null>(null);
  const [senderCheck, setSenderCheck] = useState<"checking" | "available" | "unavailable">("checking");
  const [transport, setTransport] = useState<SenderTransport>("smtp");
  const [relayUrl, setRelayUrl] = useState(readStoredRelayUrl);
  const [sending, setSending] = useState(false);
  const generating = useRef(false);
  const importRef = useRef<HTMLInputElement>(null);
  const nextRowId = useRef(0);
  const { isCopied, showCopied } = useTransientCopiedLabel();

  useEffect(() => {
    try {
      if (relayUrl.trim()) window.localStorage.setItem(RELAY_URL_STORAGE_KEY, relayUrl);
      else window.localStorage.removeItem(RELAY_URL_STORAGE_KEY);
    } catch {
      // Storage may be unavailable; the field still works for this session.
    }
  }, [relayUrl]);

  useEffect(() => {
    const controller = new AbortController();
    const endpoints = emailSenderEndpoints(relayUrl);
    let active = true;
    setSenderCheck("checking");
    void probeSenderHealth(endpoints, controller.signal)
      .then((health) => {
        if (!active) return;
        setSenderHealth(health);
        setTransport((current) => health.transports.includes(current) ? current : health.transports[0] ?? "smtp");
        setSenderCheck("available");
      })
      .catch(() => {
        if (active) setSenderCheck("unavailable");
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [relayUrl]);

  function newRowId() {
    nextRowId.current += 1;
    return `resident-row-${nextRowId.current}`;
  }

  function updateRow(id: string, field: keyof Omit<DraftResident, "id">, value: string) {
    setRows((current) => current.map((row) => row.id === id ? { ...row, [field]: value } : row));
    setCsvErrors([]);
  }

  function validateRows() {
    const populated = rows.filter((row) => [row.mastersListNumber, row.name, row.email, row.phone].some((value) => value.trim()));
    if (!populated.length) {
      return { residents: [] as ResidentEntry[], errors: ["Add at least one resident."], populated };
    }
    const csv = [
      "masters_list_number,email,phone,name",
      ...populated.map((row) => [row.mastersListNumber, row.email, row.phone, row.name].map(escapeCsvField).join(",")),
    ].join("\n");
    const result = parseResidentCsv(csv);
    return { ...result, populated };
  }

  async function handleImport(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const header = csvHeader(text);
      if (header.includes("code") && header.includes("expires_at") && header.includes("vote_url")) {
        if (issued.length) {
          setStatus("This page already holds a generated batch. Export or send it first, then reload before loading an exported bundle.");
        } else if (!["masters_list_number", "email", "code", "expires_at", "questionnaire_title", "vote_url"].every((name) => header.includes(name))) {
          setStatus("This is not a complete exported admission bundle. Export the bundle from Resident email admission and try again.");
        } else {
          const recipients = readDeliveryRows(text);
          const count = recipients.length;
          if (count < 1) {
            setStatus("The exported bundle contains no recipients.");
          } else {
            setDeliveryBundle({ csv: text, recipients, count, fileName: file.name, electionId: extractBundleElectionId(text), voteUrl: extractBundleVoteUrl(text) });
            setRows([]);
            setIssued([]);
            setRevealed(new Set());
            setCsvErrors([]);
            setDelivery({});
            setStatus(`Exported delivery bundle loaded: ${count} recipient${count === 1 ? "" : "s"}. These codes are already registered; sending will not create new codes.`);
          }
        }
      } else if (header[0] === "masterslistnumber" && header.includes("ok") && header.includes("detail")) {
        const results = parseResultsCsv(text);
        if (!results.length) {
          setStatus("The delivery-results CSV contains no rows.");
        } else {
          setDelivery(Object.fromEntries(results.map((result) => [result.mastersListNumber, result])));
          setStatus(`${results.length} delivery status row${results.length === 1 ? "" : "s"} imported.`);
        }
      } else if (header.includes("masters_list_number")) {
        if (issued.length) {
          setStatus("Codes have already been generated. Delivery results can be imported, but the roster cannot be replaced.");
        } else {
          const result = parseResidentCsv(text);
          if (result.errors.length) {
            setCsvErrors(result.errors);
            setStatus("");
          } else {
            setDeliveryBundle(null);
            setRows(result.residents.map((resident) => draftFromResident(resident, newRowId())));
            setRevealed(new Set());
            setCsvErrors([]);
            setStatus(`${result.residents.length} resident${result.residents.length === 1 ? "" : "s"} imported.`);
          }
        }
      } else {
        setStatus("This CSV type is not recognised. Use a resident roster or delivery-results file.");
      }
    } catch {
      setStatus("The CSV could not be read.");
    }
    event.target.value = "";
  }

  function addRow() {
    setRows((current) => [...current, { id: newRowId(), mastersListNumber: "", name: "", email: "", phone: "" }]);
    setStatus("");
  }

  function removeRow(id: string) {
    setRows((current) => current.filter((row) => row.id !== id));
    setCsvErrors([]);
  }

  function applyDefaults() {
    setExpiresAt(batchDefaultExpiry());
    setStatus("Default expiry set to 24 hours from now.");
  }

  async function generate() {
    if (generating.current) return;
    if (issued.length) {
      setStatus("Codes have already been generated. Export the existing bundle; do not issue replacements.");
      return;
    }
    if (!props.runtime || !props.definition || props.definition.questionnaireId !== props.electionId || !props.voterUrl) {
      setStatus("Open and publish the questionnaire before generating resident email admissions.");
      return;
    }
    const expiry = paperBallotExpiryToIsoUtc(expiresAt);
    if (!Number.isFinite(Date.parse(expiry)) || Date.parse(expiry) <= Date.now()) {
      setStatus("Code expiry must be in the future.");
      return;
    }
    const validation = validateRows();
    if (validation.errors.length) {
      setCsvErrors(validation.errors);
      setStatus("");
      return;
    }
    generating.current = true;
    try {
      const sheet = await createPaperBallotAdmissionSheet({
        electionId: props.electionId,
        masterlistNumbers: validation.residents.map((resident) => String(resident.mastersListNumber)),
        expiresAt: expiry,
      });
      if (sheet.length !== validation.residents.length) {
        setStatus("Check the expiry and resident details. No codes were generated.");
        return;
      }
      const canonicalRows = validation.populated.map((row, index) => draftFromResident(validation.residents[index], row.id));
      setRows(canonicalRows);
      props.runtime.addPaperBallotAdmissions(sheet.map((entry) => entry.admission));
      props.onAdmissionsChanged?.();
      setIssued(sheet.map((admission, index) => ({ admission, resident: validation.residents[index] })));
      setCsvErrors([]);
      setStatus(`${sheet.length} admission code${sheet.length === 1 ? "" : "s"} saved. Send email or export the bundle now; plaintext codes are not retained after reload.`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not generate admission codes.");
    } finally {
      generating.current = false;
    }
  }

  function toggleReveal(master: number) {
    setRevealed((current) => {
      const next = new Set(current);
      if (next.has(master)) next.delete(master);
      else next.add(master);
      return next;
    });
  }

  function download(csv: string, filename: string) {
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  function deliveryRowFor({ resident, admission }: IssuedEmailAdmission): EmailDeliveryBundleRow {
    return {
      mastersListNumber: String(resident.mastersListNumber),
      email: resident.email,
      phone: resident.phone,
      name: resident.name ?? "",
      code: admission.code,
      expiresAt: admission.admission.expiresAt,
      questionnaireTitle: resolveLocalised(props.definition?.title ?? "", "en").trim() || "Auditable voting questionnaire",
      voteUrl: emailVoterUrl(props.voterUrl),
    };
  }

  function buildIssuedBundle() {
    if (deliveryBundle) return deliveryBundle.csv;
    if (!issued.length || !props.voterUrl) return "";
    return buildEmailDeliveryBundleCsv(issued.map(deliveryRowFor));
  }

  function applyDeliveryResults(results: Array<{ master: string; ok: boolean; detail: string; ref?: string }>) {
    if (!results.length) return;
    setDelivery((current) => ({
      ...current,
      ...Object.fromEntries(results.map((result) => [result.master, {
        mastersListNumber: result.master,
        ok: result.ok,
        detail: result.detail,
        ref: result.ref,
      }])),
    }));
  }

  async function sendEmails() {
    if (sending) return;
    if (issuerReadiness.level === "red") {
      setStatus(`${t("issuerBlocked")} ${issuerReadiness.title}. ${issuerReadiness.detail}`);
      return;
    }
    if (!voterLinkReady) {
      setStatus("Cannot send to residents: the voter link is a loopback address. Enable the same-machine test option or use a public voter URL.");
      return;
    }
    const bundleCsv = buildIssuedBundle();
    if (!bundleCsv) {
      setStatus("Publish and open the questionnaire before sending email.");
      return;
    }
    const endpoints = emailSenderEndpoints(relayUrl);
    setSending(true);
    setStatus(endpoints.remote ? t("checkRemote") : "Checking the local email sender…");
    try {
      // The mount-time check can be minutes stale: the companion may have
      // restarted (or the dev proxy may have lost its socket) since then.
      // Re-probe immediately before the POST so an unavailable sender produces
      // an actionable message instead of an opaque 502.
      let health: SenderHealth;
      try {
        health = await probeSenderHealth(endpoints, timeoutSignal(HEALTH_TIMEOUT_MS));
        setSenderHealth(health);
        setSenderCheck("available");
      } catch {
        setSenderCheck("unavailable");
        setStatus(endpoints.remote
          ? "The remote email relay is not reachable. Check the URL, CORS and relay status."
          : 'Local email sender is not reachable. Start it with "npm --prefix web run email:dev" (it starts the sender before Vite) and retry; recipients already sent are skipped.');
        return;
      }
      if (languages.some(lang => !(health.emailLanguages ?? ["en"]).includes(lang))) {
        setStatus(t("mailLanguageUnsupported"));
        return;
      }
      if (!health.transports.includes(transport)) {
        setStatus(`The email sender has no ${transport === "smtp" ? "SMTP" : "cashu.email"} credentials configured.`);
        return;
      }
      if (endpoints.remote && !props.signer) {
        setStatus("Connect a coordinator signer before sending through a remote relay.");
        return;
      }
      const relayElectionId = deliveryBundle?.electionId || props.electionId;
      if (endpoints.remote && !relayElectionId) {
        setStatus("The bundle does not include an election ID. Select the questionnaire or load an exported bundle before using a remote relay.");
        return;
      }

      setStatus(`Sending ${deliveryBundle?.count ?? issued.length} email${(deliveryBundle?.count ?? issued.length) === 1 ? "" : "s"} through ${transport === "smtp" ? "SMTP" : "cashu.email"}…`);
      const postBatch = async () => {
        if (endpoints.remote && props.signer) {
          const body = JSON.stringify({ electionId: relayElectionId, bundleCsv, languages });
          const authorization = await nip98Authorization(props.signer, endpoints.send, body);
          return fetch(endpoints.send, {
            method: "POST",
            headers: { "content-type": "application/json", accept: "application/json", authorization },
            body,
          });
        }
        return fetch(endpoints.send, {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({ transport, bundleCsv, languages }),
        });
      };
      const readPayload = async (response: Response) => await response.json().catch(() => ({})) as {
        error?: string;
        code?: string;
        sent?: number;
        skipped?: number;
        failed?: number;
        notAttempted?: number;
        satsSpent?: number;
        capUsedToday?: number;
        capRemaining?: number;
        results?: Array<{ master: string; ok: boolean; detail: string; ref?: string }>;
      };
      const retryableStatus = (status: number) => status === 502 || status === 503 || status === 504;
      let response = await postBatch();
      let payload = await readPayload(response);
      const proxyFailure = !endpoints.remote && retryableStatus(response.status)
        && (payload.code === "proxy_unreachable" || !payload.error);
      if (proxyFailure) {
        // A proxy-level 502/503/504 means the request never reached the send
        // handler, but a response can also be lost after the handler ran. The
        // sender's ledger fingerprints every recipient, so one retry is safe:
        // anything already delivered comes back as "already sent".
        setStatus("The local sender did not answer through the dev proxy; retrying once — already-sent recipients are skipped…");
        await new Promise((resolve) => setTimeout(resolve, SEND_RETRY_DELAY_MS));
        response = await postBatch();
        payload = await readPayload(response);
      }
      applyDeliveryResults(payload.results ?? []);
      if (!response.ok) {
        if (payload.error) throw new Error(payload.error);
        if (!endpoints.remote && retryableStatus(response.status)) {
          throw new Error(`the dev proxy could not reach the local email sender (HTTP ${response.status}) after one retry. Start the companion with "npm --prefix web run email:dev" and retry; the ledger skips recipients already sent.`);
        }
        if (!endpoints.remote && response.status === 403) {
          throw new Error("Open the organiser directly at the address printed by the local sender, then import the same export again.");
        }
        throw new Error(endpoints.remote ? "The relay rejected the batch." : `The local sender rejected the batch (HTTP ${response.status}).`);
      }
      const notAttempted = payload.notAttempted ?? 0;
      const capSuffix = transport === "cashu" && typeof payload.satsSpent === "number"
        ? ` ${payload.satsSpent} sats; daily cap ${payload.capUsedToday ?? 0}/100 used, ${payload.capRemaining ?? 0} remaining.`
        : "";
      setStatus(`Email delivery: ${payload.sent ?? 0} sent, ${payload.skipped ?? 0} already sent, ${payload.failed ?? 0} failed${notAttempted ? `, ${notAttempted} not attempted` : ""}.${capSuffix}`);
    } catch (error) {
      setStatus(`Email sending failed: ${error instanceof Error ? error.message : "local sender unavailable"}`);
    } finally {
      setSending(false);
    }
  }

  function exportCsv() {
    const safeElectionId = props.electionId.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 100);
    if (deliveryBundle) {
      download(deliveryBundle.csv, `resident-admission-emails-${safeElectionId}.csv`);
      setStatus("Delivery bundle exported again. It contains contact details and plaintext codes; keep it private.");
      return;
    }
    if (issued.length) {
      const csv = buildIssuedBundle();
      if (!csv) {
        setStatus("Reopen the published questionnaire before exporting the email bundle.");
        return;
      }
      download(csv, `resident-admission-emails-${safeElectionId}.csv`);
      setStatus("Email bundle exported. It contains contact details and plaintext codes; keep it private.");
      return;
    }
    const validation = validateRows();
    if (validation.errors.length) {
      setCsvErrors(validation.errors);
      setStatus("");
      return;
    }
    download(buildResidentCsv(validation.residents.map((resident) => ({
      mastersListNumber: String(resident.mastersListNumber),
      email: resident.email,
      phone: resident.phone,
      name: resident.name,
    }))), `resident-contacts-${safeElectionId}.csv`);
    setStatus("Resident CSV exported.");
  }

  const hasBundle = Boolean(deliveryBundle);
  const hasCodes = issued.length > 0;
  const showDelivery = hasCodes || Object.keys(delivery).length > 0;
  const hasRows = rows.some((row) => [row.mastersListNumber, row.name, row.email, row.phone].some((value) => value.trim()));
  const relayEndpoints = emailSenderEndpoints(relayUrl);
  const effectiveVoterUrl = deliveryBundle?.voteUrl || props.voterUrl;
  const voterLinkLoopback = isLoopbackVoterUrl(effectiveVoterUrl);
  const voterLinkReady = !voterLinkLoopback || sameMachineTest;
  const issuerReadiness = deriveIssuerReadiness(props.issuerStatus, Date.now(), locale);
  const canSend = issuerReadiness.level !== "red"
    && voterLinkReady
    && senderCheck === "available"
    && !sending
    && !(relayEndpoints.remote && !props.signer);

  return <section className="simple-voter-section simple-delivery-panel" aria-label={t("residentEmail")}>
    <h4 className="delivery-step"><span className="simple-organiser-step-number">1</span>{t("addResidents")}</h4>
    {!rows.length && !hasBundle && <p className="simple-voter-note">{t("noResidents")}</p>}

    <div className="simple-voter-action-row simple-voter-action-row-inline" aria-label="Resident table actions">
      <button type="button" className="simple-voter-secondary" onClick={() => importRef.current?.click()}>{t("importList")}</button>
      <button type="button" className="simple-voter-secondary" disabled={Boolean(issued.length) || hasBundle} onClick={addRow}>{t("addRow")}</button>
      {hasRows && !issued.length && <button type="button" className="simple-voter-secondary" onClick={exportCsv}>{t("exportList")}</button>}
      <input ref={importRef} type="file" accept=".csv,text/csv" hidden aria-label="Import resident, delivery results, or exported delivery bundle CSV" onChange={(event) => void handleImport(event)} />
    </div>

    {hasBundle ? <div className="simple-voter-note" role="status" aria-label="Loaded delivery bundle">
      Loaded <strong>{deliveryBundle?.count}</strong> recipient{deliveryBundle?.count === 1 ? "" : "s"} from <code>{deliveryBundle?.fileName}</code>. Sending reuses these codes. Export before reloading.
    </div> : null}

    {(rows.length > 0 || hasBundle) && <fieldset className="resident-languages" disabled={sending}>
      <legend>{t("mailLanguages")}</legend>
      <div>
        {emailLanguages.map(lang => {
          const checked = languages.includes(lang);
          return <label key={lang}>
            <input type="checkbox" checked={checked} disabled={checked && languages.length === 1}
              onChange={() => setChosenLanguages(checked ? languages.filter(l => l !== lang) : [...languages, lang])} />
            <span lang={lang}>{{ en: "English", fr: "Français", ta: "தமிழ்" }[lang]}</span>
          </label>;
        })}
        <button type="button" className="simple-voter-secondary"
          onClick={() => setChosenLanguages(allSelected ? null : [...languages, ...emailLanguages.filter(l => !languages.includes(l))])}>
          {allSelected ? t("mailDefault") : t("mailAll")}
        </button>
      </div>
      <p className="simple-voter-note">{t("mailLanguageHint")}</p>
    </fieldset>}
    {(hasCodes || hasBundle) && <p className="simple-voter-note">{t("manualMail")}</p>}
    {deliveryBundle?.recipients.map((row, index) => <div key={`${row.mastersListNumber}-${index}`} className="resident-email-row">
      <span>{row.email}</span>
      {voterLinkReady && <CopyEmail languages={languages} row={row} />}
    </div>)}

    {rows.length ? <div className="simple-resident-table-wrap">
      <table className="simple-resident-table" aria-label={t("residentRoster")}>
      <thead><tr>
        <th scope="col">{t("number")}</th>
        <th scope="col">{t("name")}</th>
        <th scope="col">{t("email")}</th>
        <th scope="col">{t("phone")}</th>
        {hasCodes && <th scope="col">{t("code")}</th>}
        {showDelivery && <th scope="col">{t("delivery")}</th>}
        {!hasCodes && <th scope="col">{t("remove")}</th>}
      </tr></thead>
      <tbody>{rows.map((resident) => {
        const master = resident.mastersListNumber.trim();
        const entry = issued.find((candidate) => String(candidate.resident.mastersListNumber) === master);
        const isRevealed = entry ? revealed.has(entry.resident.mastersListNumber) : false;
        const copyKey = `email-admission-${master}`;
        const copied = isCopied(copyKey);
        const deliveryRow = delivery[master];
        return <tr key={resident.id}>
          <td data-label={t("number")}><input className="simple-voter-input" aria-label={`Master-list number for row ${resident.id}`} value={resident.mastersListNumber} disabled={hasCodes} onChange={(event) => updateRow(resident.id, "mastersListNumber", event.target.value)} /></td>
          <td data-label={t("name")}><input className="simple-voter-input" aria-label={`Name for row ${resident.id}`} value={resident.name} disabled={hasCodes} onChange={(event) => updateRow(resident.id, "name", event.target.value)} /></td>
          <td data-label={t("email")}><input type="email" className="simple-voter-input" aria-label={`Email for row ${resident.id}`} value={resident.email} disabled={hasCodes} onChange={(event) => updateRow(resident.id, "email", event.target.value)} /></td>
          <td data-label={t("phone")}><input type="tel" className="simple-voter-input" aria-label={`Phone for row ${resident.id}`} value={resident.phone} disabled={hasCodes} onChange={(event) => updateRow(resident.id, "phone", event.target.value)} /></td>
          {hasCodes && <td data-label={t("code")}>{entry ? <div className="simple-voter-action-row simple-voter-action-row-inline" aria-label={`Code for resident ${master}`}>
            <code>{isRevealed ? formatPaperBallotCode(entry.admission.code) : "•••••-•••••"}</code>
            <button type="button" className="simple-voter-secondary" aria-label={`${isRevealed ? t("hide") : t("guardianReveal")} code for resident ${master}`} onClick={() => toggleReveal(entry.resident.mastersListNumber)}>{isRevealed ? t("hide") : t("guardianReveal")}</button>
            {isRevealed ? <button type="button" className="simple-voter-secondary" aria-label={`${copied ? t("actionCopied") : t("actionCopy")} code for resident ${master}`} onClick={() => void (async () => {
              const copiedToClipboard = await tryWriteClipboard(formatPaperBallotCode(entry.admission.code));
              if (copiedToClipboard) showCopied(copyKey);
              else setStatus("Clipboard access was unavailable. Keep the code revealed and copy it manually.");
            })()}>{copied ? t("actionCopied") : t("actionCopy")}</button> : null}
          </div> : <span className="simple-voter-note">{t("notGenerated")}</span>}</td>}
          {showDelivery && <td data-label={t("delivery")}>{deliveryRow ? <span title={deliveryRow.detail}>{deliveryRow.ok ? t("sent") : deliveryRow.detail.startsWith("not attempted") ? `${t("notSent")}: ${deliveryRow.detail.slice("not attempted: ".length)}` : `${t("failed")}: ${deliveryRow.detail}`}</span> : <span>{t("notSent")}</span>}
            {entry && voterLinkReady && <CopyEmail languages={languages} row={deliveryRowFor(entry)} />}
          </td>}
          {!hasCodes && <td className="resident-remove"><button type="button" className="simple-voter-secondary" aria-label={`Remove resident row ${resident.id}`} onClick={() => removeRow(resident.id)}>{t("remove")}</button></td>}
        </tr>;
      })}</tbody>
      </table>
    </div> : null}

    {csvErrors.length ? <div className="simple-voter-note" role="alert" aria-label="Resident CSV errors">
      <ul>{csvErrors.map((error) => <li key={error}>{error}</li>)}</ul>
    </div> : null}

    {!hasBundle && rows.length > 0 ? <>
      <h4 className="delivery-step"><span className="simple-organiser-step-number">2</span>{t("prepareCodes")}</h4>
      <UiDateTimeField label={t("paperExpiry")} value={expiresAt} onChange={setExpiresAt} isDisabled={Boolean(issued.length)} />
      <p className="simple-voter-note">{t("localEmailTime")}</p>
      <div className="simple-voter-action-row simple-voter-action-row-inline">
        <button type="button" className="simple-voter-secondary" disabled={Boolean(issued.length)} onClick={applyDefaults}>{t("setDefaults")}</button>
        {!issued.length ? <button type="button" className="simple-voter-primary" disabled={!expiresAt || !hasRows} onClick={() => void generate()}>{t("generateCodes")}</button> : null}
      </div>
    </> : null}

    {issued.length || hasBundle ? <>
      <h4 className="delivery-step"><span className="simple-organiser-step-number">3</span>{t("deliverCodes")}</h4>
      <p className="simple-voter-note">{t("privateExport")}</p>
      <div className="simple-voter-action-row">
        <button type="button" className="simple-voter-secondary" onClick={exportCsv}>{t("exportCodes")}</button>
      </div>
      <details className="simple-organiser-disclosure">
        <summary>{t("remoteRelay")}</summary>
      <label className="simple-voter-field">
        <span>{t("relayUrl")}</span>
        <input
          className="simple-voter-input"
          aria-label="Remote email relay URL"
          value={relayUrl}
          onChange={(event) => setRelayUrl(event.target.value)}
          placeholder="https://mail.example.org"
          autoComplete="off"
          spellCheck={false}
        />
      </label>
      <p className="simple-voter-note">{t("trustedRelay")}</p>
      </details>
    </> : null}

    {issued.length || hasBundle ? <div className="simple-voter-note" role='status' aria-label='Delivery readiness'>
      <p>
        <strong>{t("voterLinkLabel")}</strong>{" "}
        {voterLinkLoopback
          ? <>{t("loopbackOnly")} <label><input type="checkbox" checked={sameMachineTest} onChange={(event) => setSameMachineTest(event.target.checked)} /> {t("sameMachine")}</label></>
          : effectiveVoterUrl ? `${t("publicLink")} ${effectiveVoterUrl}` : t("missingLink")}
      </p>
      <p><strong>{t("issuerLabel")}</strong> {hasBundle && issuerReadiness.level !== "red" ? t("originalIssuer") : <>{issuerReadiness.title}. {issuerReadiness.detail}</>}</p>
      {issuerReadiness.level === "red" && props.onSwitchToBrowserOnly ? (
        <p>
          <button
            type="button"
            className="simple-voter-secondary"
            onClick={props.onSwitchToBrowserOnly}
          >
            {t("switchBrowser")}
          </button>
        </p>
      ) : null}
      <p><strong>{t("emailTransport")}</strong> {senderCheck === "available" ? t("readyToSend") : senderCheck === "checking" ? t("checking") : t("notConnected")}</p>
    </div> : null}

    {issued.length || hasBundle ? <div className="simple-voter-action-row simple-voter-action-row-inline" aria-label="Local email sender">
      {senderCheck === "checking" ? <p className="simple-voter-note">{relayEndpoints.remote ? t("checkRemote") : t("checkLocal")}</p> : null}
      {senderCheck === "unavailable" ? <p className="simple-voter-note">
        {relayEndpoints.remote
          ? <>{t("relay")} <code>{relayEndpoints.base}</code> {t("relayDown")}</>
          : hostedOrigin
            ? <>{t("senderExport")}{" "}
              <a href="http://127.0.0.1:4319/dashboard.html?role=coordinator" target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{t("openLocalSender")}</a>
            </>
            : <>{t("senderOffline")} <code>npm --prefix web run email:dev</code> {t("senderLocal")}</>}
      </p> : null}
      {senderCheck === "available" && relayEndpoints.remote ? <p className="simple-voter-note">{t("sendingThrough")} <code>{relayEndpoints.base}</code>. {t("relaySees")}</p> : null}
      {senderCheck === "available" && senderHealth?.transports.length ? <>
        <label htmlFor="email-sender-transport">{t("emailSender")}</label>
        <select
          id="email-sender-transport"
          className="simple-voter-input simple-delivery-transport"
          aria-label="Email sender"
          value={transport}
          disabled={sending || relayEndpoints.remote}
          onChange={(event) => setTransport(event.target.value as SenderTransport)}
        >
          {senderHealth.transports.includes("smtp") ? <option value="smtp">{t("smtp")}</option> : null}
          {!relayEndpoints.remote && senderHealth.transports.includes("cashu") ? <option value="cashu">cashu.email</option> : null}
        </select>
        <button type="button" className="simple-voter-secondary" disabled={!canSend} onClick={() => void sendEmails()}>
          {sending ? t("sendingMail") : t("sendMail")}
        </button>
      </> : null}
      {senderCheck === "available" && !senderHealth?.transports.length ? <p className="simple-voter-note">{t("senderCredentials")}</p> : null}
    </div> : null}

    {status ? <p className="simple-voter-note" role="status">{status}</p> : null}
  </section>;
}
