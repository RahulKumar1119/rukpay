import { useCallback, type KeyboardEvent, type RefObject } from "react";

const FOCUSABLE = 'button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * A Tab and Shift+Tab loop over the controls inside one dialog, so focus never
 * reaches the page behind it. Give the returned handler to the dialog's
 * `onKeyDown`. It is the same loop as the reality-check dialog's.
 */
export function useFocusTrap(rootRef: RefObject<HTMLElement>): (event: KeyboardEvent<HTMLElement>) => void {
  return useCallback(
    (event) => {
      if (event.key !== "Tab") return;
      const root = rootRef.current;
      if (!root) return;
      const controls = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE));
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (!first || !last) {
        event.preventDefault();
        root.focus();
        return;
      }
      const active = document.activeElement;
      if (event.shiftKey && (active === first || active === root)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    },
    [rootRef],
  );
}
