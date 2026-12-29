import { t } from "../i18n/uiStrings";
import type { SupportedLocale } from "../i18n/types";

export type IssuerMode = "browser_only" | "delegated_worker";

export interface IssuerStatus {
  mode: IssuerMode;
  workerNpub?: string | null;
  heartbeatAt?: string | null;
  delegationId?: string | null;
  summaryIssuerNpub?: string | null;
  roundConfirmed?: boolean;
}

export type IssuerReadinessLevel = "green" | "amber" | "red";

export interface IssuerReadiness {
  level: IssuerReadinessLevel;
  title: string;
  detail: string;
}

export const ISSUER_HEARTBEAT_STALE_MS = 5 * 60 * 1000;

export function deriveIssuerReadiness(status: IssuerStatus | null | undefined, nowMs = Date.now(), locale: SupportedLocale = "en"): IssuerReadiness {
  if (!status) {
    return {
      level: "amber",
      title: t("issuerUnknown", locale),
      detail: t("issuerVerify", locale),
    };
  }
  const summaryIssuerNpub = status.summaryIssuerNpub?.trim() ?? "";
  const workerNpub = status.workerNpub?.trim() ?? "";
  if (status.mode === "browser_only") {
    if (summaryIssuerNpub) {
      return {
        level: "red",
        title: t("issuerRoutes", locale),
        detail: t("issuerRevoke", locale),
      };
    }
    return {
      level: "amber",
      title: t("browserOnly", locale),
      detail: t("issuerKeepTab", locale),
    };
  }
  if (!status.delegationId || !workerNpub) {
    return {
      level: "red",
      title: t("issuerInactive", locale),
      detail: t("issuerSwitch", locale),
    };
  }
  if (summaryIssuerNpub && summaryIssuerNpub !== workerNpub) {
    return {
      level: "red",
      title: t("issuerMismatch", locale),
      detail: t("issuerWrong", locale),
    };
  }
  const heartbeatMs = Date.parse(status.heartbeatAt ?? "");
  if (!Number.isFinite(heartbeatMs)) {
    return {
      level: "red",
      title: t("issuerMissing", locale),
      detail: t("issuerCheck", locale),
    };
  }
  if (nowMs - heartbeatMs > ISSUER_HEARTBEAT_STALE_MS) {
    return {
      level: "red",
      title: t("issuerStale", locale),
      detail: t("issuerRestart", locale),
    };
  }
  if (status.roundConfirmed === false) {
    return {
      level: "amber",
      title: t("Guardian online", locale),
      detail: t("issuerWaiting", locale),
    };
  }
  return {
    level: "green",
    title: t("issuerReady", locale),
    detail: t("heartbeatReceived", locale).replace("{time}", new Date(heartbeatMs).toLocaleString(locale)),
  };
}

export function isLoopbackVoterUrl(value: string): boolean {
  try {
    const hostname = new URL(value).hostname.toLowerCase();
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1" || hostname === "[::1]";
  } catch {
    return false;
  }
}
