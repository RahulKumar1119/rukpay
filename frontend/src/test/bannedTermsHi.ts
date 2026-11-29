/**
 * The Hindi counterpart of `bannedTerms.ts`: the jargon and the alarming or
 * blaming phrases that no Hindi screen may show. It is the list the issue asks
 * for ("a reviewed list of jargon and alarming phrases per language"). It is
 * a first list, written beside the draft translation, and a fluent reviewer
 * should extend it. Compared as plain substrings. Test only.
 */
export const BANNED_TERMS_HI: readonly string[] = [
  // Alarming or blaming phrases, after the English list.
  "गंभीर त्रुटि",
  "सुरक्षा उल्लंघन",
  "अवैध लेन-देन",
  "अवैध लेनदेन",
  "आपका खाता ब्लॉक हो जाएगा",
  "आपका खाता बंद हो जाएगा",
  "खाता फ्रीज़",
  "धोखेबाज़ पकड़ा गया",
  "धोखेबाज पकड़ा गया",
  "अपराधी",
  "खतरा",
  "ख़तरा",
  "चेतावनी",
  "अलर्ट",
  "तुरंत कार्रवाई करें",
  "गिरफ़्तार हो जाएँगे",
  // Technical terms.
  "हेयुरिस्टिक",
  "एनॉमली",
  "अनॉमली",
  "वेलोसिटी",
  "पेलोड",
  "टेलीमेट्री",
  "क्रिप्टोग्राफ़िक",
  "क्रिप्टोग्राफिक",
  "रूल इंजन",
  "आईपी रेप्युटेशन",
  "एचमैक",
  "HMAC",
  "SSL",
  "TLS",
];

/** The banned Hindi terms found in `text`, if any. */
export function bannedTermsHiIn(text: string): string[] {
  return BANNED_TERMS_HI.filter((term) => text.includes(term));
}
