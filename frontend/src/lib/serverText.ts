/**
 * The server's own sentences, in the language of the page.
 *
 * The backend writes a vault's `reason` and each line of the explanation in
 * English, and sends a stable code next to each: `reason_code` and
 * `reason_parts` for the reason, and `code` for an explanation line. In English
 * the page shows the sentence exactly as received. In another language it builds
 * the sentence from the code, with the words in `COPY.serverText`.
 *
 * A code this client has no words for, a sentence with a part it does not know,
 * and a record from before the codes existed all show the server's English
 * sentence. A wrong translation is worse than a correct sentence in the wrong
 * language, so there is no guessing.
 */
import type { ExplanationItem, VaultView } from "./api";
import { COPY, DEFAULT_LANGUAGE, getCopyLanguage } from "./copy";

/** The word that stands for the gap in a reason shape. */
const GAP = "{reasons}";

/** The value of `key` in `table`, or undefined. Only the table's own keys count, so "constructor" is not a code. */
function own(table: Readonly<Record<string, string>>, key: string | undefined): string | undefined {
  if (key === undefined || !Object.prototype.hasOwnProperty.call(table, key)) return undefined;
  return table[key];
}

/** Joins items as "a", "a and b" or "a, b and c", with the word for "and" of the current language. */
function joinPlain(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} ${COPY.serverText.and} ${items[items.length - 1] ?? ""}`;
}

/** True when the page is in a language that needs the codes. */
function translating(): boolean {
  return getCopyLanguage() !== DEFAULT_LANGUAGE;
}

/**
 * The reason of a vault in the language of the page. In English, and whenever a
 * code is missing or unknown, it is `view.reason` as it arrived.
 */
export function reasonText(view: Pick<VaultView, "reason" | "reason_code" | "reason_parts">): string {
  if (!translating()) return view.reason;
  const shape = own(COPY.serverText.reasonShape, view.reason_code);
  if (shape === undefined) return view.reason;
  if (!shape.includes(GAP)) return view.reason_parts === undefined || view.reason_parts.length === 0 ? shape : view.reason;
  const parts = view.reason_parts ?? [];
  if (parts.length === 0) return view.reason;
  const words = parts.map((code) => own(COPY.serverText.reasonPart, code));
  if (words.some((word) => word === undefined)) return view.reason;
  return shape.replace(GAP, joinPlain(words as string[]));
}

/** One line of the explanation in the language of the page, or the server's own sentence. */
export function explanationText(item: Pick<ExplanationItem, "reason" | "code">): string {
  if (!translating()) return item.reason;
  return own(COPY.serverText.explanation, item.code) ?? item.reason;
}
