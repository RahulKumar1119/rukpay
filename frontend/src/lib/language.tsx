/**
 * The language of the page. English is the default and nothing changes for it.
 *
 * The choice lives in memory only, like the Simple view (lib/viewSettings.tsx):
 * it is not in `localStorage`, a cookie or the URL, so a reload returns to
 * English. That is the storage decision of issues #12 and #13 together. A saved
 * choice waits for the payer settings of issue #11.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { DEFAULT_LANGUAGE, LANGUAGES, setCopyLanguage, type Language } from "./copy";
import { stopSpeaking } from "./speech";

export interface LanguageControls {
  language: Language;
  setLanguage(language: Language): void;
}

const LanguageContext = createContext<LanguageControls>({ language: DEFAULT_LANGUAGE, setLanguage: () => undefined });

/** The language and the way to change it. Without a provider this is English. */
export function useLanguage(): LanguageControls {
  return useContext(LanguageContext);
}

/** The `lang` attribute value for a language, such as "hi-IN". */
export function langTag(language: Language): string {
  return LANGUAGES.find((info) => info.code === language)?.tag ?? "en-IN";
}

/**
 * Holds the language, tells `COPY` which one to read, and sets `lang` on
 * `<html>` so a screen reader picks the right voice. `COPY` is set while this
 * renders, before any child reads it. A component that shows text must call
 * `useLanguage()` somewhere above it, or sit under one that does, so that a
 * switch re-renders it: `App` does, and everything is inside `App`.
 */
export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<Language>(DEFAULT_LANGUAGE);
  setCopyLanguage(language);

  const setLanguage = useCallback((next: Language) => {
    // A voice that is reading in the old language stops, because it would
    // finish a sentence the page no longer shows.
    stopSpeaking();
    setLanguageState(next);
  }, []);

  useEffect(() => {
    // English leaves the page's own lang="en" alone, so nothing changes for it.
    if (language === DEFAULT_LANGUAGE) return undefined;
    const root = document.documentElement;
    const before = root.lang;
    root.lang = langTag(language);
    return () => {
      root.lang = before;
    };
  }, [language]);

  const value = useMemo(() => ({ language, setLanguage }), [language, setLanguage]);
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}
