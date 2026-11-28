import { Check } from "lucide-react";
import { COPY } from "../lib/copy";
import type { PhoneScreen } from "../lib/simulatorReducer";
import { BUTTON_ACTION, BUTTON_QUIET } from "./ui";

/**
 * The screens of the payer's phone that exist so far, in order. The saved
 * recipients screen joins this list with the recipients manager.
 */
const SCREENS: readonly PhoneScreen[] = ["pay", "custom"];

export interface PhoneNavProps {
  current: PhoneScreen;
  onSelect(screen: PhoneScreen): void;
}

/**
 * Chooses which screen the payer's phone shows. The selected choice has
 * `aria-current="page"`, a check mark and a filled style, so it is not told
 * apart by color alone. Choosing one sends nothing and leaves the vault alone.
 */
export function PhoneNav({ current, onSelect }: PhoneNavProps) {
  return (
    <nav aria-label={COPY.phoneNav.groupLabel}>
      <ul className="grid grid-cols-2 gap-3">
        {SCREENS.map((screen) => {
          const selected = screen === current;
          return (
            <li key={screen} className="flex">
              <button
                type="button"
                aria-current={selected ? "page" : undefined}
                onClick={() => onSelect(screen)}
                className={`${selected ? BUTTON_ACTION : BUTTON_QUIET} w-full text-base ${selected ? "font-bold" : ""}`}
              >
                {selected && <Check aria-hidden="true" className="h-5 w-5 shrink-0" />}
                <span>{COPY.phoneNav[screen]}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
