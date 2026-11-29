import { Check } from "lucide-react";
import { COPY } from "../lib/copy";
import { BUTTON_ACTION, BUTTON_QUIET } from "./ui";

export type PhoneChoice = "user" | "guardian";

const choices = (): readonly { id: PhoneChoice; label: string }[] => [
  { id: "user", label: COPY.app.userPhoneLabel },
  { id: "guardian", label: COPY.app.guardianPhoneLabel },
];

/**
 * In the Simple view one phone shows at a time, so one task is on screen. This
 * chooses which. The chosen one has `aria-current` and a check mark. Both
 * phones stay in the page, only hidden, so nothing a person was doing is lost.
 */
export function PhoneSwitch({ current, onSelect }: { current: PhoneChoice; onSelect(choice: PhoneChoice): void }) {
  return (
    <nav aria-label={COPY.viewControls.phoneGroup}>
      <ul className="flex flex-wrap gap-3">
        {choices().map(({ id, label }) => {
          const selected = id === current;
          return (
            <li key={id} className="flex">
              <button
                type="button"
                aria-current={selected ? "true" : undefined}
                onClick={() => onSelect(id)}
                className={selected ? BUTTON_ACTION : BUTTON_QUIET}
              >
                {selected && <Check aria-hidden="true" className="h-5 w-5 shrink-0" />}
                {label}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
