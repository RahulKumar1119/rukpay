import { Check } from "lucide-react";
import { COPY, LANGUAGES } from "../lib/copy";
import { useLanguage } from "../lib/language";
import { BUTTON_ACTION, BUTTON_QUIET } from "./ui";

/**
 * Chooses the language of the page. No sign-in. Each name is written in its own
 * language and marked with its own `lang`, so a screen reader says it with the
 * right voice and a person finds their language even when the page is in
 * another. The chosen one has a check mark and a filled style, so it is not
 * told apart by color alone.
 */
export function LanguageSwitch() {
  const { language, setLanguage } = useLanguage();
  return (
    <div role="group" aria-label={COPY.viewControls.languageGroup} className="flex flex-wrap gap-3">
      {LANGUAGES.map((info) => {
        const selected = info.code === language;
        return (
          <button
            key={info.code}
            type="button"
            lang={info.tag}
            aria-pressed={selected}
            onClick={() => setLanguage(info.code)}
            className={selected ? BUTTON_ACTION : BUTTON_QUIET}
          >
            {selected && <Check aria-hidden="true" className="h-5 w-5 shrink-0" />}
            {info.name}
          </button>
        );
      })}
    </div>
  );
}
