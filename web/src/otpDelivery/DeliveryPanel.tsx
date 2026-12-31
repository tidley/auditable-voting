import { AlertCircle, CheckCircle2, Copy, Download, Info, Mail, Send, Upload, Users } from "lucide-react";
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
import { emailSenderEndpoints, extractBundleElectionId, nip98Authorization } from "./relayAuth";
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

type SenderChoice = SenderTransport | "temporary" | "";

interface SenderHealth {
  smtp2go?: boolean;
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
  return { service: health.service, smtp2go: health.smtp2go === true, transports, maxRecipients: health.maxRecipients, emailLanguages: health.emailLanguages };
}

function useSender(url: string | null) {
  const [result, setResult] = useState<{ url: string; health: SenderHealth | null }>();
  useEffect(() => {
    if (url === null) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
    let active = true;
    setResult(undefined);
    void probeSenderHealth(emailSenderEndpoints(url), controller.signal)
      .then(health => { if (active) setResult({ url, health }); })
      .catch(() => { if (active) setResult({ url, health: null }); })
      .finally(() => clearTimeout(timeout));
    return () => {
      active = false;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [url]);
  return result && result.url === url ? result.health : undefined;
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
      <Copy size={15} aria-hidden="true" />{isCopied(key) ? t("actionCopied") : t("copyEmail")}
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
  const [sender, setSender] = useState<SenderChoice>("");
  const temporaryUrl = import.meta.env.VITE_TEMPORARY_EMAIL_RELAY_URL?.trim();
  const transport: SenderTransport = sender === "cashu" ? "cashu" : "smtp";
  const [relayUrl, setRelayUrl] = useState(readStoredRelayUrl);
  const configured = useSender(relayUrl);
  const temporary = useSender(sender === "temporary" && temporaryUrl ? temporaryUrl : null);
  const senderHealth = sender === "temporary" ? temporary : configured;
  const relayEndpoints = emailSenderEndpoints(sender === "temporary" ? temporaryUrl || "" : relayUrl);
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
            setDeliveryBundle({ csv: text, recipients, count, fileName: file.name, electionId: extractBundleElectionId(text), voteUrl: recipients[0].voteUrl });
            setRows([]);
            setIssued([]);
            setRevealed(new Set());
            setCsvErrors([]);
            setDelivery({});
            setSameMachineTest(false);
            setSender("");
            setStatus("");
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
            setSender("");
            setSameMachineTest(false);
            setDelivery({});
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
    if (!sender || sending) return;
    if (issuerReadiness.level === "red") {
      setStatus(`${t("issuerBlocked")} ${issuerReadiness.title}. ${issuerReadiness.detail}`);
      return;
    }
    if (!voterLinkReady) {
      setStatus("Cannot send to residents: the voter link is a loopback address. Enable the same-machine test option or use a public voter URL.");
      return;
    }
    if (!canSend) return;
    const bundleCsv = buildIssuedBundle();
    if (!bundleCsv) {
      setStatus("Publish and open the questionnaire before sending email.");
      return;
    }
    const endpoints = relayEndpoints;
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
      } catch {
        setStatus(endpoints.remote
          ? "The remote email relay is not reachable. Check the URL, CORS and relay status."
          : 'Local email sender is not reachable. Start it with "npm --prefix web run email:dev" (it starts the sender before Vite) and retry; recipients already sent are skipped.');
        return;
      }
      if (languages.some(lang => !(health.emailLanguages ?? ["en"]).includes(lang))) {
        setStatus(t("mailLanguageUnsupported"));
        return;
      }
      if (health.smtp2go !== senderHealth?.smtp2go || health.maxRecipients < (deliveryBundle?.count ?? issued.length)) {
        setStatus(t("senderChanged"));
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
            method: "POST", redirect: "error",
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
    const safeElectionId = (deliveryBundle?.electionId || props.electionId).replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 100);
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
  const effectiveVoterUrl = deliveryBundle?.voteUrl ?? props.voterUrl;
  const voterLinkLoopback = isLoopbackVoterUrl(effectiveVoterUrl);
  const voterLinkReady = Boolean(effectiveVoterUrl) && (!voterLinkLoopback || sameMachineTest);
  const issuerReadiness = deriveIssuerReadiness(props.issuerStatus, Date.now(), locale);
  const hasSenderOptions = Boolean(temporaryUrl || configured?.transports.length);
  const senderReady = Boolean(senderHealth?.transports.includes(transport))
    && (sender !== "temporary" || senderHealth?.smtp2go === true);
  const overLimit = senderHealth && (deliveryBundle?.count ?? issued.length) > senderHealth.maxRecipients;
  const languageSupported = languages.every(lang => (senderHealth?.emailLanguages ?? ["en"]).includes(lang));
  const canSend = issuerReadiness.level !== "red"
    && voterLinkReady
    && Boolean(sender) && senderReady && languageSupported && !overLimit
    && !sending
    && !(relayEndpoints.remote && !props.signer);

  const expiryFormat = new Intl.DateTimeFormat(locale === "en" ? "en-GB" : locale, {
    dateStyle: "medium", timeStyle: "short", timeZone: "UTC",
  });
  const feedback = status && <p className="simple-voter-note invitation-feedback" role="status">{status}</p>;
  const languagePicker = <fieldset className="resident-languages" disabled={sending}>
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
    </fieldset>;

  return <section className="simple-voter-section simple-delivery-panel" aria-label={t("residentEmail")}>
    <input ref={importRef} type="file" accept=".csv,text/csv" hidden disabled={sending}
      aria-label="Import resident, delivery results, or exported delivery bundle CSV" onChange={event => void handleImport(event)} />
    {!hasBundle && <>
      <h4 className="delivery-step"><span className="simple-organiser-step-number">1</span>{t("addResidents")}</h4>
      {!rows.length && <p className="simple-voter-note">{t("noResidents")}</p>}
      <div className="simple-voter-action-row simple-voter-action-row-inline" aria-label="Resident table actions">
        <button type="button" className="simple-voter-secondary" disabled={sending} onClick={() => importRef.current?.click()}>{t("importList")}</button>
        <button type="button" className="simple-voter-secondary" disabled={hasCodes} onClick={addRow}>{t("addRow")}</button>
        {hasRows && !hasCodes && <button type="button" className="simple-voter-secondary" onClick={exportCsv}>{t("exportList")}</button>}
      </div>
      {rows.length > 0 && languagePicker}
      {hasCodes && <p className="simple-voter-note">{t("manualMail")}</p>}
    </>}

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

    {hasCodes || deliveryBundle ? <div className="invitation-layout">
      {deliveryBundle ? <section className="invitation-review" aria-label={t("reviewInvitations")}>
        <div className="invitation-title">
          <div role="status">
            <span className="invitation-kicker"><Users size={17} aria-hidden="true" />
              {t(deliveryBundle.count === 1 ? "oneRecipient" : "manyRecipients").replace("{n}", String(deliveryBundle.count))}
            </span>
            <h4>{deliveryBundle.recipients[0].questionnaireTitle || deliveryBundle.electionId}</h4>
          </div>
          <button type="button" className="simple-voter-secondary" disabled={sending} onClick={() => importRef.current?.click()}>
            <Upload size={16} aria-hidden="true" />{t("changeFile")}
          </button>
        </div>
        <p className="simple-voter-note">{t("reuseAdmissions")}</p>
        <ul className="invitation-recipients">
          {deliveryBundle.recipients.map((row, index) => {
            const result = delivery[row.mastersListNumber];
            const expiry = Date.parse(row.expiresAt);
            return <li key={`${row.mastersListNumber}-${index}`} className="resident-email-row">
              <div className="invitation-person">
                {row.name && <strong>{row.name}</strong>}
                <span>{row.email}</span>
                {Number.isFinite(expiry) && <time dateTime={row.expiresAt}>
                  {t("mailExpires").replace("{time}", expiryFormat.format(expiry))}
                </time>}
                {result && <strong className={result.ok ? "invitation-ok" : "invitation-problem"}>
                  {result.ok ? t("sent") : `${t("failed")} · ${result.detail}`}
                </strong>}
              </div>
              {voterLinkReady && <CopyEmail languages={languages} row={row} />}
            </li>;
          })}
        </ul>
        {voterLinkReady && <p className="simple-voter-note">{t("manualMail")}</p>}
        <details className="simple-organiser-disclosure invitation-details">
          <summary>{t("invitationDetails")}</summary>
          <p>{deliveryBundle.fileName}</p>
          <p><strong>{t("voterLinkLabel")}</strong> {effectiveVoterUrl || t("missingLink")}</p>
          <button type="button" className="simple-voter-secondary" onClick={exportCsv} disabled={sending}>
            <Download size={16} aria-hidden="true" />{t("exportCodes")}
          </button>
          <p className="simple-voter-note">{t("privateBundle")}</p>
        </details>
      </section> : <div className="invitation-review">
        <h4 className="delivery-step"><span className="simple-organiser-step-number">3</span>{t("deliverCodes")}</h4>
        <p className="simple-voter-note">{t("privateExport")}</p>
        <button type="button" className="simple-voter-secondary" onClick={exportCsv} disabled={sending}>
          <Download size={16} aria-hidden="true" />{t("exportCodes")}
        </button>
        <details className="simple-organiser-disclosure invitation-details">
          <summary>{t("reviewLink")}</summary>
          <p>{effectiveVoterUrl || t("missingLink")}</p>
        </details>
      </div>}

      <div className="invitation-send">
        {deliveryBundle && languagePicker}
        <label className="simple-voter-field" htmlFor="email-sender-transport">
          <span>{t("emailSender")}</span>
          <select id="email-sender-transport" aria-label={t("emailSender")} className="simple-voter-input simple-delivery-transport"
            value={sender} disabled={sending || !hasSenderOptions}
            onChange={event => setSender(event.target.value as SenderChoice)}>
            <option value="">-</option>
            {temporaryUrl && <option value="temporary">{t("tempSmtp")}</option>}
            {configured?.transports.includes("smtp") && <option value="smtp">
              {configured.smtp2go && !temporaryUrl ? t("tempSmtp") : t("smtp")}
            </option>}
            {!relayUrl.trim() && configured?.transports.includes("cashu") && <option value="cashu">cashu.email</option>}
          </select>
        </label>
        <div className="invitation-readiness" role="status" aria-label="Delivery readiness">
          <div className="invitation-check">
            {sender && senderReady ? <CheckCircle2 size={17} className="invitation-ok" aria-hidden="true" /> : <Mail size={17} aria-hidden="true" />}
            <span>{!sender && hasSenderOptions ? t("chooseSender") : senderHealth === undefined ? t("checking") : senderReady ? t("readyToSend") : t("notConnected")}</span>
          </div>
          <div className="invitation-check">
            {issuerReadiness.level === "red" ? <AlertCircle className="invitation-problem" size={17} aria-hidden="true" /> : <Info size={17} aria-hidden="true" />}
            <span>{hasBundle && issuerReadiness.level !== "red" ? t("originalIssuer") : <><strong>{t("issuerLabel")}</strong> {issuerReadiness.title}. {issuerReadiness.detail}</>}</span>
          </div>
          {issuerReadiness.level === "red" && props.onSwitchToBrowserOnly && (
            <button type="button" className="simple-voter-secondary" onClick={props.onSwitchToBrowserOnly}>{t("switchBrowser")}</button>
          )}
          {!effectiveVoterUrl && <strong className="invitation-problem">{t("missingLink")}</strong>}
          {voterLinkLoopback && <label>
            <input type="checkbox" aria-label={t("sameMachine")} checked={sameMachineTest} disabled={sending} onChange={event => setSameMachineTest(event.target.checked)} />
            {" "}{t("loopbackOnly")} {t("sameMachine")}
          </label>}
          {sender && relayEndpoints.remote && !props.signer && <p>{t("mailSignerRequired")}</p>}
          {sender && senderHealth && overLimit && <p className="invitation-problem">{t("batchLimit").replace("{n}", String(senderHealth.maxRecipients))}</p>}
          {sender && senderReady && !languageSupported && <p>{t("mailLanguageUnsupported")}</p>}
        </div>

        {senderHealth === null && (sender || !temporaryUrl || relayEndpoints.remote) && <p className="simple-voter-note">
          {relayEndpoints.remote
            ? <>{t("relay")} <code>{relayEndpoints.base}</code> {t("relayDown")}</>
            : hostedOrigin
              ? <>{hasBundle ? t("mailLocalImport") : t("senderExport")}{" "}
                <a href="http://127.0.0.1:4319/dashboard.html?role=coordinator" target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{t("openLocalSender")}</a>
              </>
              : <>{t("senderOffline")} <code>npm --prefix web run email:dev</code> {t("senderLocal")}</>}
        </p>}
        {sender && senderHealth?.smtp2go && relayEndpoints.remote && <p className="simple-voter-note">{t("sharedSenderHint")}</p>}
        {sender && senderHealth && relayEndpoints.remote && <p className="simple-voter-note">{t("sendingThrough")} <code>{relayEndpoints.base}</code>. {t("relaySees")}</p>}
        <div className="invitation-actions">
          <button type="button" className="simple-voter-primary" disabled={!canSend} onClick={() => void sendEmails()}>
            <Send size={17} aria-hidden="true" />{sending ? t("sendingMail") : t("sendMail")}
          </button>
        </div>
        {senderHealth && (!senderHealth.transports.length || (sender && !senderReady)) && <p className="simple-voter-note">{t("senderCredentials")}</p>}
        {feedback}
        <details className="simple-organiser-disclosure invitation-details">
          <summary>{t("remoteRelay")}</summary>
          <label className="simple-voter-field">
            <span>{t("relayUrl")}</span>
            <input className="simple-voter-input" aria-label={locale === "en" ? "Remote email relay URL" : t("relayUrl")} value={relayUrl} disabled={sending}
              onChange={event => { setSender(""); setRelayUrl(event.target.value); }} placeholder="https://mail.example.org"
              autoComplete="off" spellCheck={false} />
          </label>
          <p className="simple-voter-note">{t("trustedRelay")}</p>
        </details>
      </div>
    </div> : feedback}
  </section>;
}
