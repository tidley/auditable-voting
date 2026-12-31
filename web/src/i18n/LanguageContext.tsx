import {
  createContext,
  useCallback,
  useEffect,
  useLayoutEffect,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { type SupportedLocale } from "./types";
import { detectLocale, LOCALE_STORAGE_KEY } from "./resolveLocale";
import { t, type UiStringKey } from "./uiStrings";
import type { QuestionnaireDefinition } from "../questionnaireProtocol";
import { translatedText } from "./resolveLocale";

type RoundText = Pick<QuestionnaireDefinition, "title" | "description" | "translations" | "questions">;
type Languages = Record<SupportedLocale, boolean>;
const allLanguages: Languages = { en: true, fr: true, ta: true };

function hasTranslation(round: RoundText, language: "fr" | "ta") {
  function available(base: unknown, translations: unknown) {
    const text = translatedText(base, translations);
    return typeof text !== "string" && Boolean(text[language]?.trim());
  }
  return available(round.title, round.translations?.title)
    || available(round.description, round.translations?.description)
    || round.questions.some(question =>
      available(question.prompt, question.translations?.prompt)
      || ("options" in question && question.options.some(option => available(option.label, option.translations?.label))));
}

/** Only the displayed round restricts the picker. Keep the saved preference intact. */
export function useRoundLanguages(round: RoundText | null) {
  const setLanguages = useContext(LanguageContext)?.setLanguages;
  const fr = !round || hasTranslation(round, "fr");
  const ta = !round || hasTranslation(round, "ta");
  useLayoutEffect(() => {
    if (!setLanguages || (fr && ta)) return;
    setLanguages({ en: true, fr, ta });
    return () => setLanguages(allLanguages);
  }, [setLanguages, fr, ta]);
}

/**
 * Context value provided by LanguageProvider.
 */
interface LanguageContextValue {
  /** Current locale */
  locale: SupportedLocale;
  languages: Languages;
  setLanguages?: (languages: Languages) => void;
  /** Change the locale and persist to localStorage */
  setLocale: (locale: SupportedLocale) => void;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

interface LanguageProviderProps {
  children: ReactNode;
  /** Override initial locale (primarily for testing) */
  initialLocale?: SupportedLocale;
}

/**
 * React context provider that manages the current locale and persists
 * user preferences to localStorage (key: `av-locale`).
 */
export function LanguageProvider({
  children,
  initialLocale,
}: LanguageProviderProps) {
  const [preferredLocale, setLocaleState] = useState<SupportedLocale>(
    () => initialLocale ?? detectLocale(),
  );

  const [languages, setLanguages] = useState(allLanguages);
  const locale = languages[preferredLocale] ? preferredLocale : "en";
  useEffect(() => { document.documentElement.lang = locale; }, [locale]);

  const setLocale = useCallback((newLocale: SupportedLocale) => {
    setLocaleState(newLocale);
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, newLocale);
    } catch {
      // localStorage unavailable; locale is still set in state.
    }
  }, []);

  const value = useMemo<LanguageContextValue>(
    () => ({ locale, setLocale, languages, setLanguages }),
    [locale, setLocale, languages],
  );

  return (
    <LanguageContext.Provider value={value}>
      {children}
    </LanguageContext.Provider>
  );
}

/**
 * Hook to access the current language context.
 * Must be used within a `<LanguageProvider>`.
 */
export function useLocale(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    throw new Error("useLocale must be used within a LanguageProvider");
  }
  return ctx;
}

/**
 * Like `useLocale`, but falls back to `en` (with a no-op setter) when no
 * `LanguageProvider` is present. Useful for components that may be rendered
 * standalone (e.g. in tests) without the provider wrapper.
 */
export function useLocaleSafe(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    return { locale: "en", setLocale: () => undefined, languages: allLanguages };
  }
  return ctx;
}

/**
 * Hook that returns a `t` function bound to the current locale.
 * Usage: `const t = useT(); t("actionSubmit")`.
 * Must be used within a `<LanguageProvider>`.
 */
export function useT(): (key: UiStringKey) => string {
  const { locale } = useLocale();
  return useCallback((key: UiStringKey) => t(key, locale), [locale]);
}

/**
 * Like `useT`, but falls back to `en` when no `LanguageProvider` is present.
 */
export function useTSafe(): (key: UiStringKey) => string {
  const { locale } = useLocaleSafe();
  return useCallback((key: UiStringKey) => t(key, locale), [locale]);
}
