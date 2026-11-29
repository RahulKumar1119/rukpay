/**
 * Number formatting for the screens, through `Intl` so the grouping follows the
 * Indian convention: 85000 shows as ₹85,000. The locale follows the language of
 * the page. The digits stay 0 to 9 in every language, as Indian apps show them.
 */
import { getCopyLanguage, LANGUAGES } from "./copy";
const formatters = new Map<string, Intl.NumberFormat>();
/** The formatter for the current language, made once per language. */
function rupees(): Intl.NumberFormat {
  const tag = LANGUAGES.find((language) => language.code === getCopyLanguage())?.tag ?? "en-IN";
  let formatter = formatters.get(tag);
  if (!formatter) {
    formatter = new Intl.NumberFormat(`${tag}-u-nu-latn`, {
      style: "currency",
      currency: "INR",
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    });
    formatters.set(tag, formatter);
  }
  return formatter;
}
/** An amount in whole rupees with the ₹ sign. */
export function formatRupees(amount: number): string {
  return rupees().format(amount);
}
