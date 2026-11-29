import { Volume2 } from "lucide-react";
import { COPY } from "../lib/copy";
import { speak } from "../lib/speech";
import { useListening } from "../lib/viewSettings";
import { BUTTON_QUIET } from "./ui";

/**
 * A "Listen" button that reads `text` aloud. It shows only in the Simple view,
 * when Read aloud is on and the browser can speak, so every other screen is
 * unchanged. It speaks when pressed and never by itself, so a frightened person
 * is not startled by a voice. It is a button, so Enter and Space work.
 */
export function ListenButton({ text }: { text: string }) {
  const listening = useListening();
  if (!listening) return null;
  return (
    <button type="button" onClick={() => speak(text)} className={`${BUTTON_QUIET} self-start`}>
      <Volume2 aria-hidden="true" className="h-5 w-5 shrink-0" />
      {COPY.viewControls.listen}
    </button>
  );
}
