import { Check } from "lucide-react";
import { COPY } from "../lib/copy";
import { speechSupported } from "../lib/speech";
import { useViewSettings, type TextSize } from "../lib/viewSettings";
import { BUTTON_ACTION, BUTTON_QUIET } from "./ui";

const sizes = (): readonly { size: TextSize; label: string }[] => [
  { size: "large", label: COPY.viewControls.sizeLarge },
  { size: "larger", label: COPY.viewControls.sizeLarger },
];

/** A toggle button. A selected one has a check mark and a filled style, so it is not told apart by color alone. */
function Toggle({ on, label, onPress }: { on: boolean; label: string; onPress(): void }) {
  return (
    <button type="button" aria-pressed={on} onClick={onPress} className={on ? BUTTON_ACTION : BUTTON_QUIET}>
      {on && <Check aria-hidden="true" className="h-5 w-5 shrink-0" />}
      {label}
    </button>
  );
}

/**
 * The switch to the Simple view and its options. Nobody needs to sign in to use
 * it. In the Standard view only the one switch shows. In the Simple view the
 * text size and Read aloud join it, and Read aloud shows only where the browser
 * can speak.
 */
export function ViewControls() {
  const view = useViewSettings();
  const v = COPY.viewControls;
  return (
    <section aria-label={v.groupLabel} className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-3">
        <Toggle on={view.simple} label={v.simple} onPress={() => view.setSimple(!view.simple)} />
        {view.simple && (
          <>
            <div role="group" aria-label={v.sizeGroup} className="flex flex-wrap gap-3">
              {sizes().map(({ size, label }) => (
                <Toggle key={size} on={view.size === size} label={label} onPress={() => view.setSize(size)} />
              ))}
            </div>
            {speechSupported() && (
              <Toggle on={view.readAloud} label={v.readAloud} onPress={() => view.setReadAloud(!view.readAloud)} />
            )}
          </>
        )}
      </div>
    </section>
  );
}
