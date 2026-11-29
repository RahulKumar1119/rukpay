/**
 * Every string a person can read in the simulator, in one place, in every
 * language.
 *
 * `copy.en.ts` is the English dictionary and the reference. `copy.hi.ts` is the
 * Hindi one, with exactly the same keys. `COPY` is a live view of the dictionary
 * of the current language: reading `COPY.userPanel.prompt` gives the string in
 * the language that is set now, so a component needs no change to follow a
 * switch. `LanguageProvider` (lib/language.tsx) sets the language and re-renders
 * the page. Because `COPY` is read when a component renders, never read it at the
 * top of a module: the value would be frozen in the language of the first load.
 *
 * Components import `COPY` and read from the group for their screen. Nothing
 * else in `src/` holds user-facing text, so `allCopyFor` can be checked once per
 * language for banned terms (Requirement 13.1).
 *
 * The server's own sentences (a vault's `reason`, the explanation lines, the
 * evidence summary and error messages) are shown as received, in English. They
 * need stable message codes from the backend to be translated, which is a later
 * step of issue #12.
 */
import { EN } from "./copy.en";
import { HI } from "./copy.hi";
/** A dictionary has the keys of the English one, and a string where English has one. */
export type Dictionary<T = typeof EN> = { [K in keyof T]: T[K] extends string ? string : Dictionary<T[K]> };
/** The languages of the page. English is the default and the reference. */
export type Language = "en" | "hi";
export interface LanguageInfo {
  code: Language;
  /** The language's name in its own language, which is what a person looks for. */
  name: string;
  /** The `lang` attribute value, with the region, so a screen reader picks the right voice. */
  tag: string;
}
export const LANGUAGES: readonly LanguageInfo[] = [
  { code: "en", name: "English", tag: "en-IN" },
  { code: "hi", name: "हिन्दी", tag: "hi-IN" },
];
export const DEFAULT_LANGUAGE: Language = "en";
const DICTIONARIES: Readonly<Record<Language, Dictionary>> = { en: EN, hi: HI };
let current: Language = DEFAULT_LANGUAGE;
/** Sets the language that `COPY` reads. Only `LanguageProvider` calls it. */
export function setCopyLanguage(language: Language): void {
  current = language;
}
/** The language `COPY` reads now. */
export function getCopyLanguage(): Language {
  return current;
}
/** The dictionary of one language, whatever the current one is. */
export function dictionaryFor(language: Language): Dictionary {
  return DICTIONARIES[language];
}
const live = {} as Dictionary;
for (const key of Object.keys(EN) as (keyof Dictionary)[]) {
  Object.defineProperty(live, key, { enumerable: true, get: () => DICTIONARIES[current][key] });
}
/** The strings of the current language. */
export const COPY: Dictionary = live;
/**
 * One group of `COPY`, as an object that is safe to keep at the top of a module:
 * each property is read from the current language when it is used, not when the
 * module loads. `const text = liveGroup("scenario")` then follows a language
 * switch like `COPY.scenario` does.
 */
export function liveGroup<K extends keyof Dictionary>(key: K): Dictionary[K] {
  return new Proxy({} as object, {
    get: (_target, property) => Reflect.get(Object(COPY[key]), property),
    has: (_target, property) => property in Object(COPY[key]),
  }) as Dictionary[K];
}

/**
 * The groups of `COPY` that the risk-intelligence feature added. The tests of
 * the new copy rules (no Avoid_Word, simulation wording, reading level) check
 * these groups only, because the older strings predate the rules. A later group
 * is added here when it is added to `COPY`.
 */
export const NEW_COPY_GROUPS: readonly (keyof typeof COPY)[] = ["explanation", "simulationNotice", "phoneNav", "scenario", "beneficiary", "verification", "viewControls"];

/** How many questions the reality check asks. */
export const QUESTION_COUNT = EN.realityCheck.questions.length;

/** The progress line for question number `current`, counting from 1: "Question 1 of 3", or "सवाल 1 / 3" in Hindi. */
export function questionProgress(current: number): string {
  const q = COPY.realityCheck;
  return `${q.progress} ${current} ${q.of} ${QUESTION_COUNT}`;
}

/** A whole number as plain digits. Exact for any integer a JSON number can hold, so a big value never turns into "1e+21". */
function wholeText(n: number): string {
  return Number.isInteger(n) ? BigInt(n).toString() : String(n);
}
/** "point" for one, "points" for any other number. */
function pointWord(n: number): string {
  return Math.abs(n) === 1 ? COPY.explanation.point : COPY.explanation.points;
}
/**
 * The points of one Contribution as text: a sign, the whole number and the
 * word, such as "+20 points", "-5 points" or "+1 point". The number is the one
 * the server sent. Nothing is added up, rounded or changed. It lives here, with
 * the other text builders, so `ALL_COPY` can include sample outputs.
 */
export function pointsText(points: number): string {
  return `${points < 0 ? "-" : "+"}${wholeText(Math.abs(points))} ${pointWord(points)}`;
}
/** The last line of the explanation card: "Total: 90 points". `total` is the score the server sent. */
export function totalText(total: number): string {
  return `${COPY.explanation.total}: ${wholeText(total)} ${pointWord(total)}`;
}
/** The progress line of the recipient check: "Question 1 of 3". */
export function verificationProgress(current: number): string {
  const v = COPY.verification;
  return `${v.progress} ${current} ${v.of} ${v.questions.length}`;
}
/**
 * How long ago something happened, from whole hours: "less than 1 hour ago" for 0,
 * "2 hours ago" under 48 hours, and whole days rounded down from 48 hours, such as
 * "2 days ago". A negative or fractional number is read as the whole hours below it,
 * and never as less than 0.
 */
export function agoText(hours: number): string {
  const b = COPY.beneficiary;
  const whole = Math.max(0, Math.floor(hours));
  if (whole < 1) return `${b.lessThanHour} ${b.ago}`;
  if (whole < 48) return `${wholeText(whole)} ${whole === 1 ? b.hour : b.hours} ${b.ago}`;
  const days = Math.floor(whole / 24);
  return `${wholeText(days)} ${days === 1 ? b.day : b.days} ${b.ago}`;
}
/** The sentence for ADDED_RECENTLY: "Added 2 hours ago", or "Added less than 1 hour ago". */
export function addedText(hours: number): string {
  return `${COPY.beneficiary.added} ${agoText(hours)}`;
}
/**
 * A few outputs of the text builders this feature added. `ALL_COPY` holds them,
 * so the calm-copy checks cover text that is built and not only text that is
 * written out. A later text builder adds its samples here.
 */
export const NEW_COPY_HELPER_SAMPLES: readonly string[] = [
  pointsText(20),
  pointsText(-5),
  pointsText(1),
  pointsText(-1),
  pointsText(0),
  totalText(90),
  totalText(1),
  totalText(0),
  agoText(0),
  agoText(1),
  agoText(2),
  agoText(47),
  agoText(48),
  agoText(72),
  agoText(500),
  addedText(0),
  addedText(2),
  verificationProgress(1),
  verificationProgress(2),
  verificationProgress(3),
];
function collect(value: unknown, out: string[]): void {
  if (typeof value === "string") {
    out.push(value);
  } else if (Array.isArray(value)) {
    value.forEach((item: unknown) => collect(item, out));
  } else if (typeof value === "object" && value !== null) {
    Object.values(value).forEach((item: unknown) => collect(item, out));
  }
}

function listAllCopy(): string[] {
  const out: string[] = [];
  collect(COPY, out);
  for (let n = 1; n <= QUESTION_COUNT; n++) out.push(questionProgress(n));
  out.push(...NEW_COPY_HELPER_SAMPLES);
  return out;
}

/**
 * Every user-facing string of one language, so one test can check all of it for
 * banned terms. It walks the dictionary, so a string added there is covered
 * without a second edit. The text builders run in that language too.
 */
export function allCopyFor(language: Language): string[] {
  const before = current;
  current = language;
  try {
    return listAllCopy();
  } finally {
    current = before;
  }
}
/** Every English string. See `allCopyFor`. */
export const ALL_COPY: string[] = allCopyFor("en");
