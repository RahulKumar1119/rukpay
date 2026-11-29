/**
 * The pure rules of the custom payment screen: reading the three number fields,
 * the demo contacts, the three stories, and the request body.
 *
 * Nothing here reads a clock, the network, a field of the page or storage, so
 * the same arguments always give the same answer (Requirement 28.1).
 *
 * No free text ever becomes an identifier. A recipient is one of the built-in
 * demo contacts or a saved recipient the server listed, and what goes into the
 * request is that choice's masked value or id, never text the person typed
 * (Requirement 6.7).
 */
import type { EvaluateRequest } from "./api";
import { COPY } from "./copy";
import type { PaymentScenario } from "./presets";

/** The largest whole number a JSON number holds exactly: 9,007,199,254,740,991. */
export const MAX_SAFE = 9_007_199_254_740_991n;

/** The lowest value of each number field. The amount must be above 0. Hours and retries may be 0. */
export const MIN_AMOUNT = 1n;
export const MIN_HOURS = 0n;
export const MIN_RETRIES = 0n;

/** Removes space characters (U+0020) from both ends and nothing else. A tab or a no-break space stays. */
function trimSpaces(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && text.charCodeAt(start) === 0x20) start += 1;
  while (end > start && text.charCodeAt(end - 1) === 0x20) end -= 1;
  return text.slice(start, end);
}

/**
 * Reads text as a whole number from `min` to 9,007,199,254,740,991, or returns
 * `null`.
 *
 * Leading and trailing spaces are ignored. What is left must be one or more of
 * the digits 0 to 9 and nothing else, so an empty value, a sign, a decimal
 * point, an exponent letter, a thousands separator, an inner space, a tab and any
 * letter all give `null`. Leading zeros are read in decimal. The range check
 * uses the exact value, so a string of 400 digits is out of range and never
 * loses precision on the way.
 */
export function parseWholeNumber(text: string, min: bigint): number | null {
  const digits = trimSpaces(text);
  if (!/^[0-9]+$/.test(digits)) return null;
  const value = BigInt(digits);
  if (value < min || value > MAX_SAFE) return null;
  return Number(value);
}

/** The five things a person fills in. The three numbers stay as the text that was typed or pasted. */
export interface ScenarioValues {
  amount: string;
  hours: string;
  retries: string;
  lateNight: boolean;
  unknownCall: boolean;
}

/** The three number fields, in the order they appear on screen. */
export type FieldName = "amount" | "hours" | "retries";
export const FIELD_ORDER: readonly FieldName[] = ["amount", "hours", "retries"];

const MINIMUM: Record<FieldName, bigint> = { amount: MIN_AMOUNT, hours: MIN_HOURS, retries: MIN_RETRIES };

/** The lowest value `field` accepts. */
export function minimumOf(field: FieldName): bigint {
  return MINIMUM[field];
}

/** True when `text` is a whole number that `field` accepts. */
export function isValidField(field: FieldName, text: string): boolean {
  return parseWholeNumber(text, MINIMUM[field]) !== null;
}

/** The fields whose text is not a whole number in range. An empty object means every value is fine. */
export function checkValues(v: ScenarioValues): Partial<Record<FieldName, true>> {
  const bad: Partial<Record<FieldName, true>> = {};
  for (const field of FIELD_ORDER) {
    if (!isValidField(field, v[field])) bad[field] = true;
  }
  return bad;
}

// ---------------------------------------------------------------------------
// Demo contacts
// ---------------------------------------------------------------------------

/** A built-in recipient: a plain name, a masked identifier and the age the form fills in when it is chosen. */
export interface DemoContact {
  id: string;
  label: string;
  masked: string;
  defaultHours: number;
}

/**
 * Four recipients, in this order. Their masked values differ from the three
 * presets, so the presets and the contacts do not feed each other's repeat
 * counts. Each value is in a format that `store.ValidateMasked` accepts.
 */
export const DEMO_CONTACTS: readonly DemoContact[] = [
  { id: "shop", get label() { return COPY.scenario.contactShop; }, masked: "n***@okaxis", defaultHours: 720 },
  { id: "friend", get label() { return COPY.scenario.contactFriend; }, masked: "+91-XXXXXX5521", defaultHours: 2400 },
  { id: "new", get label() { return COPY.scenario.contactNew; }, masked: "XXXX-XXXX-5518", defaultHours: 6 },
  { id: "fresh", get label() { return COPY.scenario.contactFresh; }, masked: "XXXX-XXXX-7743", defaultHours: 1 },
];

/** Who the payment is for. A demo contact is named by its id and a saved recipient by the id and facts the server gave. */
export type RecipientChoice =
  | { kind: "none" }
  | { kind: "demo"; id: string }
  | { kind: "saved"; id: string; label: string; masked: string; ageHours: number };

/** Everything the form holds. */
export interface ScenarioForm extends ScenarioValues {
  recipient: RecipientChoice;
}

/** The demo contact with this id, or `undefined`. */
export function findContact(id: string): DemoContact | undefined {
  return DEMO_CONTACTS.find((contact) => contact.id === id);
}

/** A whole number as plain digits, exact for any whole number a JSON number holds. */
export function wholeText(n: number): string {
  return Number.isInteger(n) ? BigInt(n).toString() : String(n);
}

// ---------------------------------------------------------------------------
// The three stories
// ---------------------------------------------------------------------------

export interface FraudScenario {
  id: "digital" | "courier" | "kyc";
  label: string;
  description: string;
  amount: string;
  hours: string;
  retries: string;
  lateNight: boolean;
  unknownCall: boolean;
}

/**
 * The well-known stories, in screen order. Each one replaces all five values at
 * once, written as plain digits. The baseline rules give them 90, 65 and 40
 * points, which are the three states the payment screens show.
 */
export const FRAUD_SCENARIOS: readonly [FraudScenario, FraudScenario, FraudScenario] = [
  {
    id: "digital",
    get label() { return COPY.scenario.digitalLabel; },
    get description() { return COPY.scenario.digitalText; },
    amount: "60000",
    hours: "2",
    retries: "0",
    lateNight: true,
    unknownCall: true,
  },
  {
    id: "courier",
    get label() { return COPY.scenario.courierLabel; },
    get description() { return COPY.scenario.courierText; },
    amount: "12500",
    hours: "5",
    retries: "1",
    lateNight: false,
    unknownCall: true,
  },
  {
    id: "kyc",
    get label() { return COPY.scenario.kycLabel; },
    get description() { return COPY.scenario.kycText; },
    amount: "4999",
    hours: "3",
    retries: "2",
    lateNight: false,
    unknownCall: false,
  },
];

/**
 * What a story press does to a recipient who is a demo contact.
 *
 * Design conflict C-2. Requirement 6.9 says a story press clears any recipient
 * selection. Requirement 7.8 says it keeps a selected demo contact and clears
 * only a saved recipient, whose hours field is read-only. Both agree about the
 * saved recipient. The design follows 7.8, because that criterion is the one
 * written for a story press and keeping the contact keeps its masked value in
 * the repeat and pattern scoring. Setting this to `false` follows 6.9: a story
 * press then clears every recipient. Product should confirm.
 */
export const FRAUD_SCENARIO_KEEPS_DEMO_CONTACT: boolean = true;

/**
 * The form after a story press: all five values are the story's, and the
 * recipient follows conflict C-2 (see `FRAUD_SCENARIO_KEEPS_DEMO_CONTACT`). A
 * saved recipient is always cleared. `keepsDemoContact` is a parameter so both
 * readings can be tested. The form that came in is not changed.
 */
export function applyFraudScenario(
  form: ScenarioForm,
  s: FraudScenario,
  keepsDemoContact: boolean = FRAUD_SCENARIO_KEEPS_DEMO_CONTACT,
): ScenarioForm {
  const keep = keepsDemoContact && form.recipient.kind === "demo";
  return {
    amount: s.amount,
    hours: s.hours,
    retries: s.retries,
    lateNight: s.lateNight,
    unknownCall: s.unknownCall,
    recipient: keep ? form.recipient : { kind: "none" },
  };
}

// ---------------------------------------------------------------------------
// The request
// ---------------------------------------------------------------------------

const MASKED_ACCOUNT = /^XXXX-XXXX-\d{4}$/;
const MASKED_PHONE = /^\+91-X{6}\d{4}$/;

/**
 * The request field that holds a masked identifier of this format: an account
 * in `beneficiary_masked`, a phone number in `phone_masked` and a UPI id in
 * `upi_masked`. The formats are the ones `store.ValidateMasked` checks. Anything
 * else is left to the server, which rejects it, and goes in `beneficiary_masked`.
 */
export function maskedField(masked: string): "beneficiary_masked" | "upi_masked" | "phone_masked" {
  if (MASKED_ACCOUNT.test(masked)) return "beneficiary_masked";
  if (MASKED_PHONE.test(masked)) return "phone_masked";
  if (/^[A-Za-z0-9]\*\*\*@[A-Za-z0-9.-]+$/.test(masked)) return "upi_masked";
  return "beneficiary_masked";
}

/**
 * The request body for a payment. The five values are numbers and booleans,
 * and the recipient adds exactly these fields and no other:
 *
 * - a demo contact: its masked value, in the one field that matches its format;
 * - a saved recipient: `beneficiary_id`, and none of the masked fields;
 * - no recipient, or a demo id that is not in the list: none of the four.
 *
 * The three number fields must already have passed `checkValues`. A value that
 * has not is a mistake in the caller, and `RangeError` says so without
 * repeating the value.
 */
export function buildRequest(v: ScenarioValues, r: RecipientChoice): EvaluateRequest {
  const amount = parseWholeNumber(v.amount, MIN_AMOUNT);
  const hours = parseWholeNumber(v.hours, MIN_HOURS);
  const retries = parseWholeNumber(v.retries, MIN_RETRIES);
  if (amount === null || hours === null || retries === null) {
    throw new RangeError("A number field is not a whole number in range.");
  }
  const body: EvaluateRequest = {
    amount_inr: amount,
    beneficiary_age_hours: hours,
    is_late_night: v.lateNight,
    active_unknown_call: v.unknownCall,
    rapid_retry_count: retries,
  };
  if (r.kind === "demo") {
    const contact = findContact(r.id);
    if (contact) body[maskedField(contact.masked)] = contact.masked;
  } else if (r.kind === "saved") {
    body.beneficiary_id = r.id;
  }
  return body;
}

/** The payment the simulator starts: the request, and what the payer's phone shows about it. */
export function toPaymentScenario(v: ScenarioValues, r: RecipientChoice): PaymentScenario {
  let payeeLabel: string = COPY.scenario.noRecipient;
  let payeeMasked = "";
  if (r.kind === "demo") {
    const contact = findContact(r.id);
    if (contact) {
      payeeLabel = contact.label;
      payeeMasked = contact.masked;
    }
  } else if (r.kind === "saved") {
    payeeLabel = r.label;
    payeeMasked = r.masked;
  }
  return {
    payeeLabel,
    payeeMasked,
    timeLabel: v.lateNight ? COPY.scenario.timeNight : COPY.scenario.timeDay,
    request: buildRequest(v, r),
  };
}
