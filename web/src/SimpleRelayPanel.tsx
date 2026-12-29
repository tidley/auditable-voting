import { useTSafe } from "./i18n/LanguageContext";
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import SimpleCollapsibleSection from './SimpleCollapsibleSection';
import {
  DEFAULT_QUESTIONNAIRE_RELAYS,
  normalizeQuestionnaireRelays,
  questionnaireRelaysForMetadata,
} from './questionnaireRelays';
import { SIMPLE_MAILBOX_RELAYS } from './simpleMailbox';
import { SIMPLE_DM_RELAYS } from './simpleShardDm';
import { SIMPLE_PUBLIC_RELAYS } from './simpleVotingSession';
import { getSharedNostrRelayManagerSnapshot } from './sharedNostrPool';
import { UiButton, UiSwitch, UiTextField } from './ui/DesignLayer';

type RelayStrength = 'checking' | 'strong' | 'fair' | 'weak' | 'offline';

const relayLabels = { checking: "relayChecking", strong: "relayGood", fair: "relayOkay", weak: "relaySlow", offline: "relayOffline" } as const;

type RelayProbe = {
  relay: string;
  strength: RelayStrength;
  latencyMs?: number;
};

const RELAY_PROBE_TIMEOUT_MS = 10000;
const RELAY_PROBE_CONCURRENCY = 2;
const RELAY_PROBE_ATTEMPTS = 2;

function classifyRelayStrength(latencyMs: number): RelayStrength {
  if (latencyMs < 400) {
    return 'strong';
  }
  if (latencyMs < 900) {
    return 'fair';
  }
  return 'weak';
}

async function attemptRelayProbe(relay: string): Promise<RelayProbe> {
  const startedAt = performance.now();
  await new Promise<void>((resolve, reject) => {
    const socket = new WebSocket(relay);
    let settled = false;
    let opened = false;

    const finish = (fn: () => void) => {
      if (settled) {
        return;
      }
      settled = true;
      window.clearTimeout(timeoutId);
      socket.onopen = null;
      socket.onerror = null;
      socket.onclose = null;
      fn();
    };

    const timeoutId = window.setTimeout(() => {
      try {
        socket.close();
      } catch {
        // Ignore close failures from abandoned sockets.
      }
      finish(() => reject(new Error('Timed out')));
    }, RELAY_PROBE_TIMEOUT_MS);

    socket.onopen = () => {
      opened = true;
      try {
        socket.close(1000, 'relay probe complete');
      } catch {
        // Ignore close failures after a successful open.
      }
      finish(resolve);
    };

    socket.onerror = () => {
      finish(() => reject(new Error('Connection failed')));
    };

    socket.onclose = (event) => {
      if (opened || event.code === 1000) {
        finish(resolve);
        return;
      }
      finish(() => reject(new Error(event.reason || `Closed (${event.code})`)));
    };
  });

  const latencyMs = Math.round(performance.now() - startedAt);
  const strength = classifyRelayStrength(latencyMs);
  return {
    relay,
    strength,
    latencyMs,
  };
}

async function probeRelay(relay: string): Promise<RelayProbe> {
  let bestProbe: RelayProbe | null = null;
  for (let attempt = 0; attempt < RELAY_PROBE_ATTEMPTS; attempt += 1) {
    try {
      const probe = await attemptRelayProbe(relay);
      if (!bestProbe || (probe.latencyMs ?? Infinity) < (bestProbe.latencyMs ?? Infinity)) {
        bestProbe = probe;
      }
      if (probe.strength !== 'weak') {
        return probe;
      }
    } catch {
      // Retry once before calling a browser-side relay probe offline.
    }
  }
  if (bestProbe) {
    return bestProbe;
  }
  return {
    relay,
    strength: 'offline',
  };
}

async function probeRelaysInBatches(
  relays: string[],
  onProbe: (probe: RelayProbe) => void,
) {
  for (let index = 0; index < relays.length; index += RELAY_PROBE_CONCURRENCY) {
    const batch = relays.slice(index, index + RELAY_PROBE_CONCURRENCY);
    const results = await Promise.all(batch.map((relay) => probeRelay(relay)));
    for (const result of results) {
      onProbe(result);
    }
  }
}

function RelayProbeList({
  title,
  relays,
  probesByRelay,
  renderRelayAction,
}: {
  title: string;
  relays: string[];
  probesByRelay: Map<string, RelayProbe>;
  renderRelayAction?: (relay: string) => ReactNode;
}) {
  const t = useTSafe();
  const probes = useMemo(
    () => relays.map((relay) => probesByRelay.get(relay) ?? ({
      relay,
      strength: 'checking' as const,
    })),
    [probesByRelay, relays],
  );

  return (
    <div className='simple-relay-group'>
      <h3 className='simple-relay-heading'>{title}</h3>
      <ul className='simple-relay-list'>
        {probes.map((probe) => (
          <li key={probe.relay} className='simple-relay-item'>
            <code className='simple-relay-url'>{probe.relay}</code>
            <span className={`simple-relay-status is-${probe.strength}`}>
              {t(relayLabels[probe.strength])}
              {probe.latencyMs ? ` · ${probe.latencyMs} ms` : ''}
            </span>
            {renderRelayAction ? renderRelayAction(probe.relay) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function SimpleRelayPanel({
  expandSignal,
  questionnaireRelaysInput,
  onQuestionnaireRelaysInputChange,
  standalone = false,
}: {
  expandSignal?: number;
  questionnaireRelaysInput?: string;
  onQuestionnaireRelaysInputChange?: (value: string) => void;
  standalone?: boolean;
}) {
  const t = useTSafe();
  const [questionnaireRelayDraft, setQuestionnaireRelayDraft] = useState("");
  const publicRelays = useMemo(
    () => Array.from(new Set(SIMPLE_PUBLIC_RELAYS)),
    [],
  );
  const dmRelays = useMemo(() => Array.from(new Set(SIMPLE_DM_RELAYS)), []);
  const mailboxRelays = useMemo(() => Array.from(new Set(SIMPLE_MAILBOX_RELAYS)), []);
  const editableQuestionnaireRelays = typeof questionnaireRelaysInput === "string" && Boolean(onQuestionnaireRelaysInputChange);
  const configuredQuestionnaireRelays = useMemo(
    () => normalizeQuestionnaireRelays(questionnaireRelaysInput),
    [questionnaireRelaysInput],
  );
  const questionnaireRelayMetadata = questionnaireRelaysForMetadata(configuredQuestionnaireRelays) ?? [];
  const [useDefaultQuestionnaireRelays, setUseDefaultQuestionnaireRelays] = useState(configuredQuestionnaireRelays.length === 0);
  useEffect(() => {
    if (configuredQuestionnaireRelays.length > 0) {
      setUseDefaultQuestionnaireRelays(false);
    }
  }, [configuredQuestionnaireRelays.length]);
  const displayedQuestionnaireRelays = useDefaultQuestionnaireRelays
    ? DEFAULT_QUESTIONNAIRE_RELAYS
    : configuredQuestionnaireRelays;
  const allDisplayedRelays = useMemo(
    () => Array.from(new Set([
      ...displayedQuestionnaireRelays,
      ...publicRelays,
      ...dmRelays,
      ...mailboxRelays,
    ])),
    [displayedQuestionnaireRelays, dmRelays, mailboxRelays, publicRelays],
  );
  const [probesByRelay, setProbesByRelay] = useState<Map<string, RelayProbe>>(() => new Map());
  const [relayManagerSnapshot, setRelayManagerSnapshot] = useState(() => getSharedNostrRelayManagerSnapshot());
  useEffect(() => {
    const intervalId = window.setInterval(() => {
      setRelayManagerSnapshot(getSharedNostrRelayManagerSnapshot());
    }, 1000);
    return () => window.clearInterval(intervalId);
  }, []);
  useEffect(() => {
    let cancelled = false;
    setProbesByRelay(new Map(allDisplayedRelays.map((relay) => [relay, {
      relay,
      strength: 'checking',
    }])));

    void probeRelaysInBatches(allDisplayedRelays, (probe) => {
      if (cancelled) {
        return;
      }
      setProbesByRelay((current) => {
        const next = new Map(current);
        next.set(probe.relay, probe);
        return next;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [allDisplayedRelays]);
  const questionnaireRelayStatus = !useDefaultQuestionnaireRelays && questionnaireRelayMetadata.length > 0
    ? `${questionnaireRelayMetadata.length} custom relay${questionnaireRelayMetadata.length === 1 ? "" : "s"} will be published in new questionnaire metadata.`
    : !useDefaultQuestionnaireRelays
      ? t("relayNeed")
      : "";

  const setQuestionnaireRelays = (relays: string[]) => {
    onQuestionnaireRelaysInputChange?.(relays.join("\n"));
  };

  const addQuestionnaireRelay = () => {
    const nextRelay = normalizeQuestionnaireRelays(questionnaireRelayDraft)[0];
    if (!nextRelay) {
      return;
    }
    setUseDefaultQuestionnaireRelays(false);
    setQuestionnaireRelays([...displayedQuestionnaireRelays, nextRelay]);
    setQuestionnaireRelayDraft("");
  };

  const removeQuestionnaireRelay = (relay: string) => {
    const nextRelays = displayedQuestionnaireRelays.filter((entry) => entry !== relay);
    if (nextRelays.length === 0) {
      setUseDefaultQuestionnaireRelays(true);
    }
    setQuestionnaireRelays(nextRelays);
  };

  return (
    <SimpleCollapsibleSection
      title={t("relaysLabel")}
      titleToggleLabel={standalone ? undefined : t("relaysLabel")}
      defaultCollapsed={!standalone}
      renderWhenExpanded={!standalone}
      expandSignal={expandSignal}
      hideToggle={standalone}
    >
      {editableQuestionnaireRelays ? (
        <div className='simple-relay-group'>
          <div className='simple-relay-settings-head'>
            <h3 className='simple-relay-heading'>{t("relaysLabel")}</h3>
            <UiSwitch
              className={`simple-relay-default-toggle${useDefaultQuestionnaireRelays ? " is-on" : ""}`}
              label={t("relayDefault")}
              isSelected={useDefaultQuestionnaireRelays}
              onChange={(useDefaults) => {
                  setUseDefaultQuestionnaireRelays(useDefaults);
                  if (useDefaults) {
                    onQuestionnaireRelaysInputChange?.("");
                    setQuestionnaireRelayDraft("");
                  }
              }}
            />
          </div>
          {questionnaireRelayStatus ? <p className='simple-voter-note'>{questionnaireRelayStatus}</p> : null}
          <div className='simple-voter-action-row simple-voter-action-row-inline simple-voter-action-row-tight'>
            <UiTextField
              inputClassName='simple-voter-input simple-voter-input-inline'
              isDisabled={useDefaultQuestionnaireRelays}
              inputProps={{
                value: questionnaireRelayDraft,
                placeholder: "wss://relay.example",
                onChange: (event) => setQuestionnaireRelayDraft(event.target.value),
              }}
            />
            <UiButton
              icon='add'
              className='simple-voter-secondary'
              onPress={addQuestionnaireRelay}
              isDisabled={useDefaultQuestionnaireRelays || normalizeQuestionnaireRelays(questionnaireRelayDraft).length === 0}
            >
              {t("relayAdd")}
            </UiButton>
          </div>
          <RelayProbeList
            title={useDefaultQuestionnaireRelays ? t("relayDefaults") : t("relayCustom")}
            relays={displayedQuestionnaireRelays}
            probesByRelay={probesByRelay}
            renderRelayAction={useDefaultQuestionnaireRelays
              ? undefined
              : (relay) => (
                <UiButton
                  icon='delete'
                  className='simple-voter-secondary simple-relay-remove-button'
                  onPress={() => removeQuestionnaireRelay(relay)}
                >
                  {t("remove")}
                </UiButton>
              )}
          />
        </div>
      ) : null}
      <div className='simple-relay-group' aria-label='Relay connection diagnostics'>
        <h3 className='simple-relay-heading'>{t("relayDiagnostics")}</h3>
        <p className='simple-voter-note'>
          {t("relaySockets")} {relayManagerSnapshot.activeOpenWebSockets}; {t("relayConnecting")} {relayManagerSnapshot.activeConnectingWebSockets}.
        </p>
        {relayManagerSnapshot.relays.length > 0 ? (
          <div className='simple-voter-table-wrap'>
            <table className='simple-voter-table'>
              <thead>
                <tr>
                  <th scope='col'>{t("relay")}</th>
                  <th scope='col'>{t("Active")}</th>
                  <th scope='col'>{t("attempts")}</th>
                  <th scope='col'>OK</th>
                  <th scope='col'>{t("failed")}</th>
                  <th scope='col'>{t("skipped")}</th>
                </tr>
              </thead>
              <tbody>
                {relayManagerSnapshot.relays.map((entry) => (
                  <tr key={entry.relay}>
                    <th scope='row'>{entry.relay}</th>
                    <td>{entry.activeSockets}</td>
                    <td>{entry.attempts}</td>
                    <td>{entry.successes}</td>
                    <td>{entry.failures}</td>
                    <td>{entry.skipped}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className='simple-voter-note'>{t("relayNone")}</p>
        )}
      </div>
      <RelayProbeList title={t("relayPublic")} relays={publicRelays} probesByRelay={probesByRelay} />
      <RelayProbeList title={t("relayDM")} relays={dmRelays} probesByRelay={probesByRelay} />
      <RelayProbeList title={t("relayMailbox")} relays={mailboxRelays} probesByRelay={probesByRelay} />
    </SimpleCollapsibleSection>
  );
}
