/**
 * What the custom payment form holds: the values, the messages beside them and
 * the note of the last story. All of it is in memory only. Nothing here uses
 * storage, a cookie, the address bar or the console, and no timer runs, so a
 * message stays until the person does one of the things Requirement 5.4 lists
 * (Requirements 5.4 and 26.7).
 *
 * `formReducer` is the whole logic and is a pure function. `useScenarioForm`
 * keeps one state in `App`, so the values survive a visit to another screen of
 * the phone, and hands the screens a few commands whose identities never change.
 *
 * No raw identifier can be in this state. A recipient is a demo contact's id or
 * a saved recipient's id, label, masked value and age.
 */
import { useRef, useState } from "react";

import { COPY } from "./copy";
import type { PaymentScenario } from "./presets";
import {
  applyFraudScenario,
  checkValues,
  FIELD_ORDER,
  findContact,
  isValidField,
  toPaymentScenario,
  wholeText,
  type FieldName,
  type FraudScenario,
  type RecipientChoice,
  type ScenarioForm,
  type ScenarioValues,
} from "./scenario";

/**
 * One calm message. A `client` message comes from the form's own check of the
 * value. A `server` message is the server's own text, kept as it came.
 */
export interface FieldMessage {
  text: string;
  source: "client" | "server";
}

/** The messages beside the three fields and the one above the Simulate button. */
export interface Messages {
  amount?: FieldMessage;
  hours?: FieldMessage;
  retries?: FieldMessage;
  form?: FieldMessage;
}

export interface FormState {
  form: ScenarioForm;
  messages: Messages;
  /** The description of the story pressed last. Stays until another story is pressed or the person leaves. */
  note: string | null;
}

export const initialFormState: FormState = {
  form: { amount: "", hours: "", retries: "", lateNight: false, unknownCall: false, recipient: { kind: "none" } },
  messages: {},
  note: null,
};

export type FormAction =
  | { type: "SET_FIELD"; field: keyof ScenarioValues; value: string | boolean }
  | { type: "SELECT_RECIPIENT"; recipient: RecipientChoice }
  | { type: "APPLY_SCENARIO"; scenario: FraudScenario }
  /** Simulate was pressed: bad values get a message, good values clear every message. */
  | { type: "SUBMIT" }
  | { type: "REJECT"; field: string | undefined; message: string }
  | { type: "CLEAR_MESSAGES" }
  | { type: "LEAVE" };

const CLIENT_TEXT: Record<FieldName, string> = {
  get amount() { return COPY.scenario.amountError; },
  get hours() { return COPY.scenario.hoursError; },
  get retries() { return COPY.scenario.retriesError; },
};

/**
 * The field a server `field` name points at. Any other name, or none, is the
 * message above the button. A switch and not an object lookup, so a name such as
 * "constructor" is never mistaken for a field.
 */
function serverField(name: string | undefined): FieldName | undefined {
  switch (name) {
    case "amount_inr":
      return "amount";
    case "beneficiary_age_hours":
      return "hours";
    case "rapid_retry_count":
      return "retries";
    default:
      return undefined;
  }
}

const isTextField = (field: keyof ScenarioValues): field is FieldName => field === "amount" || field === "hours" || field === "retries";

/** The messages after `field` was edited to `text`. The message above the button goes, and so does the field's own when the rules say. */
function afterEdit(messages: Messages, field: FieldName, text: string): Messages {
  const next: Messages = { ...messages };
  delete next.form;
  const own = next[field];
  // A client message goes when the new value passes. A server message goes on any edit.
  if (own !== undefined && (own.source === "server" || isValidField(field, text))) delete next[field];
  return next;
}

/** The messages after a switch or the recipient changed: only the one above the button goes. */
function afterChange(messages: Messages): Messages {
  const next: Messages = { ...messages };
  delete next.form;
  return next;
}

function sameChoice(a: RecipientChoice, b: RecipientChoice): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "none" || b.kind === "none") return true;
  return a.id === b.id;
}

/** A copy that holds exactly the facts of a choice and nothing else, whatever object came in. */
function cleanChoice(r: RecipientChoice): RecipientChoice | null {
  switch (r.kind) {
    case "none":
      return { kind: "none" };
    case "demo":
      return findContact(r.id) ? { kind: "demo", id: r.id } : null;
    case "saved":
      return { kind: "saved", id: r.id, label: r.label, masked: r.masked, ageHours: r.ageHours };
  }
}

export function formReducer(s: FormState, a: FormAction): FormState {
  switch (a.type) {
    case "SET_FIELD": {
      const { field, value } = a;
      if (isTextField(field)) {
        if (typeof value !== "string" || value === s.form[field]) return s;
        // The hours of a saved recipient are read-only. They come from the recipient.
        if (field === "hours" && s.form.recipient.kind === "saved") return s;
        return { ...s, form: { ...s.form, [field]: value }, messages: afterEdit(s.messages, field, value) };
      }
      if (typeof value !== "boolean" || value === s.form[field]) return s;
      return { ...s, form: { ...s.form, [field]: value }, messages: afterChange(s.messages) };
    }

    case "SELECT_RECIPIENT": {
      const recipient = cleanChoice(a.recipient);
      if (recipient === null || sameChoice(s.form.recipient, recipient)) return s;
      let hours = s.form.hours;
      if (recipient.kind === "demo") hours = String(findContact(recipient.id)?.defaultHours ?? hours);
      else if (recipient.kind === "saved") hours = wholeText(recipient.ageHours);
      // The recipient fills the hours field, which is an edit of that field.
      const messages = hours === s.form.hours ? afterChange(s.messages) : afterEdit(s.messages, "hours", hours);
      return { ...s, form: { ...s.form, recipient, hours }, messages };
    }

    case "APPLY_SCENARIO":
      return { form: applyFraudScenario(s.form, a.scenario), messages: {}, note: a.scenario.description };

    case "SUBMIT": {
      const bad = checkValues(s.form);
      const fields = FIELD_ORDER.filter((field) => bad[field]);
      if (fields.length === 0) return Object.keys(s.messages).length === 0 ? s : { ...s, messages: {} };
      const messages: Messages = { ...s.messages };
      for (const field of fields) messages[field] = { text: CLIENT_TEXT[field], source: "client" };
      return { ...s, messages };
    }

    case "REJECT": {
      const message: FieldMessage = { text: a.message, source: "server" };
      const field = serverField(a.field);
      return { ...s, messages: field === undefined ? { ...s.messages, form: message } : { ...s.messages, [field]: message } };
    }

    case "CLEAR_MESSAGES":
      return Object.keys(s.messages).length === 0 ? s : { ...s, messages: {} };

    case "LEAVE":
      return Object.keys(s.messages).length === 0 && s.note === null ? s : { ...s, messages: {}, note: null };
  }
}

/** What `submit` returns: the payment to start, or the first field that is not a whole number in range. */
export type SubmitResult = { ok: true; scenario: PaymentScenario } | { ok: false; field: FieldName };

export interface ScenarioFormCommands {
  /**
   * Sets a field. Setting the value it already has changes nothing. While a saved
   * recipient is chosen the hours cannot be set, because they come from it.
   */
  setField<K extends keyof ScenarioValues>(field: K, value: ScenarioValues[K]): void;
  /** A demo contact fills the hours with its default age and leaves them editable. A saved recipient fills them with its age, read-only. */
  selectRecipient(recipient: RecipientChoice): void;
  /** A story press: replaces the five values, clears every message, sets the note. Sends nothing. */
  applyScenario(scenario: FraudScenario): void;
  /** Checks the values. A bad value gets a message and nothing is sent. Good values clear every message. */
  submit(): SubmitResult;
  /** Puts the server's message beside the field it names, or above the button. */
  reject(field: string | undefined, message: string): void;
  /** Removes every message. A Preset press does this. */
  clearMessages(): void;
  /** The person leaves the screen: messages and the note go, the values stay. */
  leave(): void;
}

export interface ScenarioFormApi extends FormState, ScenarioFormCommands {}

/**
 * Owns the custom payment form. Call it once, in `App`, and pass the result
 * down. The commands read the newest state at once, even before React has
 * rendered the last change, and keep their identities from render to render.
 */
export function useScenarioForm(): ScenarioFormApi {
  const stateRef = useRef<FormState>(initialFormState);
  const [state, setState] = useState<FormState>(initialFormState);
  const commandsRef = useRef<ScenarioFormCommands | null>(null);

  if (commandsRef.current === null) {
    const send = (action: FormAction): void => {
      stateRef.current = formReducer(stateRef.current, action);
      setState(stateRef.current);
    };
    commandsRef.current = {
      setField: (field, value) => send({ type: "SET_FIELD", field, value }),
      selectRecipient: (recipient) => send({ type: "SELECT_RECIPIENT", recipient }),
      applyScenario: (scenario) => send({ type: "APPLY_SCENARIO", scenario }),
      submit: () => {
        const { form } = stateRef.current;
        send({ type: "SUBMIT" });
        const bad = checkValues(form);
        const first = FIELD_ORDER.find((field) => bad[field]);
        return first === undefined ? { ok: true, scenario: toPaymentScenario(form, form.recipient) } : { ok: false, field: first };
      },
      reject: (field, message) => send({ type: "REJECT", field, message }),
      clearMessages: () => send({ type: "CLEAR_MESSAGES" }),
      leave: () => send({ type: "LEAVE" }),
    };
  }

  return { ...state, ...commandsRef.current };
}
