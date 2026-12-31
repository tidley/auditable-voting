import type { SupportedLocale } from "../i18n/types";
import type { EmailDeliveryBundleRow } from "./csv";

export const emailLanguages: readonly SupportedLocale[];
export function buildAdmissionEmail(row: EmailDeliveryBundleRow, subjectOverride?: string, languages?: SupportedLocale[]): {
  to: string;
  subject: string;
  text: string;
  html: string;
};
