/**
 * Read-aloud through the browser's own speech synthesis. Nothing is sent to a
 * server: the text is spoken on the device. It is off until a person asks.
 */

import { getCopyLanguage, LANGUAGES } from "./copy";

/** The voice language for the page's current language, such as "en-IN" or "hi-IN". */
function speechLang(): string {
  return LANGUAGES.find((info) => info.code === getCopyLanguage())?.tag ?? "en-IN";
}

/** True when this browser can speak. */
export function speechSupported(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";
}

/** Stops anything being spoken. Safe to call when speech is not supported. */
export function stopSpeaking(): void {
  if (!speechSupported()) return;
  window.speechSynthesis.cancel();
}

/** Speaks `text`, after stopping what was being spoken, so two presses never overlap. */
export function speak(text: string): void {
  if (!speechSupported() || text.trim() === "") return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = speechLang();
  utterance.rate = 0.9;
  window.speechSynthesis.speak(utterance);
}
