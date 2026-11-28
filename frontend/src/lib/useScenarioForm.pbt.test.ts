import { act, renderHook } from "@testing-library/react";
import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PBT_RUNS } from "../test/pbt";
import { modelValid } from "../test/wholeNumberModel";
import { COPY } from "./copy";
import {
  formReducer,
  initialFormState,
  useScenarioForm,
  type FormAction,
  type FormState,
  type Messages,
  type ScenarioFormApi,
} from "./useScenarioForm";
import { FRAUD_SCENARIOS, type FieldName, type RecipientChoice } from "./scenario";

/** Runs per property that renders a hook. The spec asks for at least 100. */
const HOOK_RUNS = 150;

afterEach(() => {
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// The operations a person can do, and a model of what Requirement 5.4 says
// happens to the messages. The model is written from the requirement and keeps
// its own table of contact ages and story values, so it shares nothing with
// the code under test except the texts of copy.ts.
// ---------------------------------------------------------------------------

type Slot = FieldName | "form";
interface Msg {
  text: string;
  source: "client" | "server";
}
interface Model {
  amount: string;
  hours: string;
  retries: string;
  lateNight: boolean;
  unknownCall: boolean;
  recipient: { kind: "none" } | { kind: "demo"; id: string } | { kind: "saved"; id: string };
  messages: Partial<Record<Slot, Msg>>;
  note: string | null;
}

type Op =
  | { t: "edit"; field: FieldName; text: string }
  | { t: "toggle"; field: "lateNight" | "unknownCall"; value: boolean }
  | { t: "choose"; who: RecipientChoice }
  | { t: "story"; index: 0 | 1 | 2 }
  | { t: "preset" }
  | { t: "submit" }
  | { t: "reject"; field: string | undefined; text: string }
  | { t: "leave" }
  | { t: "wait"; ms: number };

const CONTACT_HOURS: Record<string, number> = { shop: 720, friend: 2400, new: 6, fresh: 1 };
const STORIES = [
  { amount: "60000", hours: "2", retries: "0", lateNight: true, unknownCall: true, note: COPY.scenario.digitalText },
  { amount: "12500", hours: "5", retries: "1", lateNight: false, unknownCall: true, note: COPY.scenario.courierText },
  { amount: "4999", hours: "3", retries: "2", lateNight: false, unknownCall: false, note: COPY.scenario.kycText },
] as const;
const CLIENT_TEXT: Record<FieldName, string> = {
  amount: COPY.scenario.amountError,
  hours: COPY.scenario.hoursError,
  retries: COPY.scenario.retriesError,
};
const SERVER_SLOT: Record<string, Slot> = { amount_inr: "amount", beneficiary_age_hours: "hours", rapid_retry_count: "retries" };
const ORDER: readonly FieldName[] = ["amount", "hours", "retries"];

const START: Model = {
  amount: "",
  hours: "",
  retries: "",
  lateNight: false,
  unknownCall: false,
  recipient: { kind: "none" },
  messages: {},
  note: null,
};

/** The edit rule: a client message goes when the new value passes, a server message on any edit, and the message above the button on any change. */
function afterEdit(m: Model, field: FieldName, text: string): Model {
  const messages = { ...m.messages };
  delete messages.form;
  const own = messages[field];
  if (own !== undefined && (own.source === "server" || modelValid(field, text))) delete messages[field];
  return { ...m, [field]: text, messages };
}

function step(m: Model, op: Op): Model {
  switch (op.t) {
    case "edit":
      // The hours of a saved recipient are read-only. An edit to the text it already has is no edit.
      if (op.field === "hours" && m.recipient.kind === "saved") return m;
      if (m[op.field] === op.text) return m;
      return afterEdit(m, op.field, op.text);
    case "toggle": {
      if (m[op.field] === op.value) return m;
      const messages = { ...m.messages };
      delete messages.form;
      return { ...m, [op.field]: op.value, messages };
    }
    case "choose": {
      const who = op.who;
      if (who.kind === m.recipient.kind && (who.kind === "none" || (m.recipient.kind !== "none" && who.id === m.recipient.id))) return m;
      let hours = m.hours;
      if (who.kind === "demo") hours = String(CONTACT_HOURS[who.id]);
      if (who.kind === "saved") hours = String(who.ageHours);
      const recipient: Model["recipient"] = who.kind === "none" ? { kind: "none" } : { kind: who.kind, id: who.id };
      const moved: Model = { ...m, recipient };
      if (hours !== m.hours) return afterEdit(moved, "hours", hours);
      const messages = { ...m.messages };
      delete messages.form;
      return { ...moved, messages };
    }
    case "story": {
      const s = STORIES[op.index];
      // A saved recipient is cleared. A demo contact stays (Requirement 7.8, design conflict C-2).
      const recipient: Model["recipient"] = m.recipient.kind === "demo" ? m.recipient : { kind: "none" };
      return { ...m, amount: s.amount, hours: s.hours, retries: s.retries, lateNight: s.lateNight, unknownCall: s.unknownCall, recipient, messages: {}, note: s.note };
    }
    case "preset":
      return { ...m, messages: {} };
    case "submit": {
      const bad = ORDER.filter((field) => !modelValid(field, m[field]));
      if (bad.length === 0) return { ...m, messages: {} };
      const messages = { ...m.messages };
      for (const field of bad) messages[field] = { text: CLIENT_TEXT[field], source: "client" };
      return { ...m, messages };
    }
    case "reject": {
      const slot: Slot = (op.field !== undefined && Object.prototype.hasOwnProperty.call(SERVER_SLOT, op.field) ? SERVER_SLOT[op.field] : undefined) ?? "form";
      return { ...m, messages: { ...m.messages, [slot]: { text: op.text, source: "server" } } };
    }
    case "leave":
      return { ...m, messages: {}, note: null };
    case "wait":
      return m;
  }
}

function action(op: Op): FormAction | null {
  switch (op.t) {
    case "edit":
      return { type: "SET_FIELD", field: op.field, value: op.text };
    case "toggle":
      return { type: "SET_FIELD", field: op.field, value: op.value };
    case "choose":
      return { type: "SELECT_RECIPIENT", recipient: op.who };
    case "story":
      return { type: "APPLY_SCENARIO", scenario: FRAUD_SCENARIOS[op.index] };
    case "preset":
      return { type: "CLEAR_MESSAGES" };
    case "submit":
      return { type: "SUBMIT" };
    case "reject":
      return { type: "REJECT", field: op.field, message: op.text };
    case "leave":
      return { type: "LEAVE" };
    case "wait":
      return null;
  }
}

// ---------------------------------------------------------------------------
// Generators
// ---------------------------------------------------------------------------

const text = fc.oneof(
  { weight: 4, arbitrary: fc.constantFrom("1", "25000", "0", "00", "007", " 5 ", "9007199254740991", "12") },
  { weight: 4, arbitrary: fc.constantFrom("", " ", "-5", "12.5", "abc", "9007199254740992", "1e3", "1,000", "5 5", "\t5") },
  { weight: 1, arbitrary: fc.string({ maxLength: 5 }) },
);
const saved = fc.record({
  kind: fc.constant("saved" as const),
  id: fc.constantFrom("a".repeat(32), "b".repeat(32)),
  label: fc.constantFrom("Aunt", "Uncle"),
  masked: fc.constantFrom("XXXX-XXXX-9001", "+91-XXXXXX3210", "r***@okaxis"),
  ageHours: fc.constantFrom(0, 5, 96, 3000),
});
const who: fc.Arbitrary<RecipientChoice> = fc.oneof(
  fc.constant<RecipientChoice>({ kind: "none" }),
  fc.constantFrom("shop", "friend", "new", "fresh").map((id): RecipientChoice => ({ kind: "demo", id })),
  saved,
);
const op: fc.Arbitrary<Op> = fc.oneof(
  { weight: 6, arbitrary: fc.record({ t: fc.constant("edit" as const), field: fc.constantFrom<FieldName>("amount", "hours", "retries"), text }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant("toggle" as const), field: fc.constantFrom("lateNight" as const, "unknownCall" as const), value: fc.boolean() }) },
  { weight: 3, arbitrary: fc.record({ t: fc.constant("choose" as const), who }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant("story" as const), index: fc.constantFrom<0 | 1 | 2>(0, 1, 2) }) },
  { weight: 1, arbitrary: fc.constant<Op>({ t: "preset" }) },
  { weight: 5, arbitrary: fc.constant<Op>({ t: "submit" }) },
  {
    weight: 3,
    arbitrary: fc.record({
      t: fc.constant("reject" as const),
      field: fc.constantFrom<string | undefined>(undefined, "amount_inr", "beneficiary_age_hours", "rapid_retry_count", "beneficiary_id", "label", "constructor", "__proto__", "toString", ""),
      text: fc.constantFrom("The amount must be above 0.", "Please check this and try again."),
    }),
  },
  { weight: 1, arbitrary: fc.constant<Op>({ t: "leave" }) },
  { weight: 3, arbitrary: fc.integer({ min: 1, max: 600_000 }).map((ms): Op => ({ t: "wait", ms })) },
);
const ops = fc.array(op, { minLength: 1, maxLength: 28 });

/** Does `o` through the hook's commands, as a screen would. Returns what `submit` returned, if that is what `o` was. */
function perform(api: ScenarioFormApi, o: Op, advance: (ms: number) => void = () => undefined): ReturnType<ScenarioFormApi["submit"]> | undefined {
  switch (o.t) {
    case "edit":
      api.setField(o.field, o.text);
      return undefined;
    case "toggle":
      api.setField(o.field, o.value);
      return undefined;
    case "choose":
      api.selectRecipient(o.who);
      return undefined;
    case "story":
      api.applyScenario(FRAUD_SCENARIOS[o.index]);
      return undefined;
    case "preset":
      api.clearMessages();
      return undefined;
    case "submit":
      return api.submit();
    case "reject":
      api.reject(o.field, o.text);
      return undefined;
    case "leave":
      api.leave();
      return undefined;
    case "wait":
      advance(o.ms);
      return undefined;
  }
}

/** What the screen can see, as plain data. */
function visible(s: Pick<ScenarioFormApi, "form" | "messages" | "note">): Model {
  const { recipient, ...values } = s.form;
  return {
    ...values,
    recipient: recipient.kind === "none" ? { kind: "none" } : { kind: recipient.kind, id: recipient.id },
    messages: { ...s.messages },
    note: s.note,
  };
}

const withoutUndefined = (messages: Messages): Messages => JSON.parse(JSON.stringify(messages)) as Messages;

describe("form message properties", () => {
  // Feature: risk-intelligence, Property 34: Form messages stay until the stated events
  // Validates: Requirements 5.4, 26.7
  it("Property 34: after any run of operations the form, the messages and the note are the model's, so a message is present exactly until its removal event", () => {
    fc.assert(
      fc.property(ops, (run) => {
        let model = START;
        let state: FormState = initialFormState;
        for (const o of run) {
          model = step(model, o);
          const a = action(o);
          if (a) state = formReducer(state, a);
          expect(withoutUndefined(visible(state).messages)).toEqual(withoutUndefined(model.messages));
          expect(visible(state)).toEqual(model);
        }
      }),
      { numRuns: PBT_RUNS },
    );
  });

  // Feature: risk-intelligence, Property 34: Form messages stay until the stated events
  // Validates: Requirements 5.4, 26.7
  it("Property 34: through the hook, with fake time passing between the operations, the messages are the model's and the submit result is right", () => {
    vi.useFakeTimers();
    fc.assert(
      fc.property(ops, (run) => {
        const { result, unmount } = renderHook(() => useScenarioForm());
        let model = START;
        for (const o of run) {
          const before = model;
          model = step(model, o);
          let outcome: ReturnType<ScenarioFormApi["submit"]> | undefined;
          act(() => {
            outcome = perform(result.current, o, (ms) => void vi.advanceTimersByTime(ms));
          });
          if (o.t === "submit") {
            const bad = ORDER.filter((field) => !modelValid(field, before[field]));
            if (bad.length === 0) expect(outcome?.ok).toBe(true);
            else expect(outcome).toEqual({ ok: false, field: bad[0] });
          }
          expect(withoutUndefined(visible(result.current).messages)).toEqual(withoutUndefined(model.messages));
          expect(visible(result.current)).toEqual(model);
        }
        unmount();
      }),
      { numRuns: HOOK_RUNS },
    );
  });

  // Feature: risk-intelligence, Property 34: Form messages stay until the stated events
  // Validates: Requirements 5.4, 26.7
  it("Property 34: time alone never removes a message, a note or a value, however much passes", () => {
    vi.useFakeTimers();
    fc.assert(
      fc.property(ops, fc.array(fc.integer({ min: 1, max: 3_600_000 }), { minLength: 1, maxLength: 6 }), (run, waits) => {
        const { result, unmount } = renderHook(() => useScenarioForm());
        for (const o of run) act(() => void perform(result.current, o));
        const before = JSON.stringify(visible(result.current));
        for (const ms of waits) act(() => void vi.advanceTimersByTime(ms));
        act(() => void vi.runOnlyPendingTimers());
        expect(JSON.stringify(visible(result.current))).toBe(before);
        expect(vi.getTimerCount()).toBe(0);
        unmount();
      }),
      { numRuns: HOOK_RUNS },
    );
  });

  // Feature: risk-intelligence, Property 34: Form messages stay until the stated events
  // Validates: Requirements 5.4
  it("Property 34: a client message beside a field stays through every other change and goes only when its own field becomes valid", () => {
    const field = fc.constantFrom<FieldName>("amount", "hours", "retries");
    fc.assert(
      fc.property(field, ops, (target, run) => {
        // Make the target field invalid, then press Simulate so it has a client message.
        let state = formReducer(initialFormState, { type: "SUBMIT" });
        expect(state.messages[target]?.source).toBe("client");
        for (const o of run) {
          // Leave the target and the story, the preset, the submit, the reject and the leave out, so only the other rules are tested.
          if (o.t !== "toggle" && !(o.t === "edit" && o.field !== target) && !(o.t === "choose" && o.who.kind === "none") && o.t !== "wait") continue;
          const a = action(o);
          if (a) state = formReducer(state, a);
          expect(state.messages[target]).toEqual({ text: CLIENT_TEXT[target], source: "client" });
        }
        // Correcting the field removes its message and no other.
        const fixed = formReducer(state, { type: "SET_FIELD", field: target, value: "5" });
        expect(fixed.messages[target]).toBeUndefined();
        for (const other of ORDER) if (other !== target) expect(fixed.messages[other]).toEqual(state.messages[other]);
      }),
      { numRuns: PBT_RUNS },
    );
  });
});

describe("form message examples", () => {
  const press = (state: FormState, a: FormAction): FormState => formReducer(state, a);

  it("starts empty, with no recipient, no message and no note", () => {
    expect(initialFormState).toEqual({
      form: { amount: "", hours: "", retries: "", lateNight: false, unknownCall: false, recipient: { kind: "none" } },
      messages: {},
      note: null,
    });
  });

  it("puts the three calm messages beside the three empty fields and sends nothing", () => {
    const state = press(initialFormState, { type: "SUBMIT" });
    expect(state.messages).toEqual({
      amount: { text: "Please enter a whole number of 1 or more.", source: "client" },
      hours: { text: "Please enter a whole number of 0 or more.", source: "client" },
      retries: { text: "Please enter a whole number of 0 or more.", source: "client" },
    });
    expect(state.form).toEqual(initialFormState.form);
  });

  it("keeps a client message while the value is still wrong, and removes it when the value is corrected", () => {
    let state = press(initialFormState, { type: "SUBMIT" });
    state = press(state, { type: "SET_FIELD", field: "amount", value: "0" });
    expect(state.messages.amount?.source).toBe("client");
    state = press(state, { type: "SET_FIELD", field: "amount", value: "12.5" });
    expect(state.messages.amount?.source).toBe("client");
    state = press(state, { type: "SET_FIELD", field: "amount", value: "12" });
    expect(state.messages.amount).toBeUndefined();
    expect(state.messages.hours).toBeDefined();
  });

  it("puts a server message beside the field it names, in the server's own words, and removes it on any edit of that field", () => {
    let state = press(initialFormState, { type: "SET_FIELD", field: "amount", value: "5" });
    state = press(state, { type: "REJECT", field: "amount_inr", message: "The amount is too large for this demo." });
    expect(state.messages.amount).toEqual({ text: "The amount is too large for this demo.", source: "server" });
    // An edit that stays in range still ends it, because the person has changed the value.
    state = press(state, { type: "SET_FIELD", field: "amount", value: "50" });
    expect(state.messages.amount).toBeUndefined();
  });

  it("maps each server field to its input and any other field, or none, to the message above the button", () => {
    const where = (field: string | undefined): string[] =>
      Object.keys(press(initialFormState, { type: "REJECT", field, message: "Please try again." }).messages);
    expect(where("amount_inr")).toEqual(["amount"]);
    expect(where("beneficiary_age_hours")).toEqual(["hours"]);
    expect(where("rapid_retry_count")).toEqual(["retries"]);
    for (const other of [undefined, "", "beneficiary_id", "label", "amount", "hours", "constructor", "__proto__", "toString", "hasOwnProperty"]) {
      expect(where(other), String(other)).toEqual(["form"]);
    }
  });

  it("ends the message above the button on a change to any field, switch or recipient, and not on a repeat of what is already there", () => {
    const base = press(press(initialFormState, { type: "SET_FIELD", field: "amount", value: "5" }), { type: "REJECT", field: undefined, message: "Please try again." });
    expect(base.messages.form).toBeDefined();
    expect(press(base, { type: "SET_FIELD", field: "amount", value: "5" }).messages.form).toBeDefined();
    expect(press(base, { type: "SET_FIELD", field: "lateNight", value: false }).messages.form).toBeDefined();
    expect(press(base, { type: "SET_FIELD", field: "amount", value: "6" }).messages.form).toBeUndefined();
    expect(press(base, { type: "SET_FIELD", field: "retries", value: "1" }).messages.form).toBeUndefined();
    expect(press(base, { type: "SET_FIELD", field: "unknownCall", value: true }).messages.form).toBeUndefined();
    expect(press(base, { type: "SELECT_RECIPIENT", recipient: { kind: "demo", id: "shop" } }).messages.form).toBeUndefined();
  });

  it("removes every message on a Preset press, a story press, a valid Simulate and on leaving, and the note only on a story or leaving", () => {
    const failing = press(press(initialFormState, { type: "SUBMIT" }), { type: "REJECT", field: undefined, message: "Please try again." });
    expect(Object.keys(failing.messages).length).toBe(4);
    expect(press(failing, { type: "CLEAR_MESSAGES" }).messages).toEqual({});
    const story = press(failing, { type: "APPLY_SCENARIO", scenario: FRAUD_SCENARIOS[1] });
    expect(story.messages).toEqual({});
    expect(story.note).toBe(COPY.scenario.courierText);
    expect(press(story, { type: "CLEAR_MESSAGES" }).note).toBe(COPY.scenario.courierText);
    expect(press(story, { type: "SUBMIT" }).note).toBe(COPY.scenario.courierText);
    expect(press(story, { type: "SET_FIELD", field: "amount", value: "1" }).note).toBe(COPY.scenario.courierText);
    expect(press(story, { type: "APPLY_SCENARIO", scenario: FRAUD_SCENARIOS[2] }).note).toBe(COPY.scenario.kycText);
    const left = press(failing, { type: "LEAVE" });
    expect(left.messages).toEqual({});
    expect(left.note).toBeNull();
    expect(press(story, { type: "LEAVE" }).note).toBeNull();
    // A valid Simulate clears them too.
    let valid = press(initialFormState, { type: "SUBMIT" });
    for (const [field, value] of [["amount", "5"], ["hours", "0"], ["retries", "0"]] as const) valid = press(valid, { type: "SET_FIELD", field, value });
    valid = press(valid, { type: "REJECT", field: undefined, message: "Please try again." });
    expect(valid.messages.form).toBeDefined();
    expect(press(valid, { type: "SUBMIT" }).messages).toEqual({});
  });

  it("keeps the values when the person leaves, and keeps other messages when a bad Simulate adds its own", () => {
    const filled = press(press(initialFormState, { type: "SET_FIELD", field: "amount", value: "5" }), { type: "SET_FIELD", field: "lateNight", value: true });
    expect(press(filled, { type: "LEAVE" }).form).toEqual(filled.form);
    const withServer = press(filled, { type: "REJECT", field: "amount_inr", message: "The amount is too large for this demo." });
    const bad = press(withServer, { type: "SUBMIT" });
    expect(bad.messages.amount).toEqual({ text: "The amount is too large for this demo.", source: "server" });
    expect(bad.messages.hours?.source).toBe("client");
  });

  it("fills the hours of a demo contact and leaves them editable, and fills a saved recipient's age and makes it read-only", () => {
    let state = press(initialFormState, { type: "SELECT_RECIPIENT", recipient: { kind: "demo", id: "friend" } });
    expect(state.form.hours).toBe("2400");
    state = press(state, { type: "SET_FIELD", field: "hours", value: "10" });
    expect(state.form.hours).toBe("10");
    // Choosing the same contact again changes nothing, so an edited age stays.
    expect(press(state, { type: "SELECT_RECIPIENT", recipient: { kind: "demo", id: "friend" } })).toBe(state);

    const aunt: RecipientChoice = { kind: "saved", id: "c".repeat(32), label: "Aunt", masked: "XXXX-XXXX-9001", ageHours: 96 };
    state = press(state, { type: "SELECT_RECIPIENT", recipient: aunt });
    expect(state.form.hours).toBe("96");
    expect(press(state, { type: "SET_FIELD", field: "hours", value: "1" })).toBe(state);
    expect(press(state, { type: "SET_FIELD", field: "amount", value: "7" }).form.hours).toBe("96");
  });

  it("holds only the facts of a recipient, so no extra text can be stored in the form", () => {
    const extra = { kind: "saved", id: "c".repeat(32), label: "Aunt", masked: "XXXX-XXXX-9001", ageHours: 96, secret: "9876543210", raw: "r@okaxis" } as unknown as RecipientChoice;
    const state = press(initialFormState, { type: "SELECT_RECIPIENT", recipient: extra });
    expect(Object.keys(state.form.recipient).sort()).toEqual(["ageHours", "id", "kind", "label", "masked"]);
    expect(JSON.stringify(state)).not.toContain("9876543210");
    expect(JSON.stringify(state)).not.toContain("r@okaxis");
    // A demo choice that is not in the list is refused.
    expect(press(initialFormState, { type: "SELECT_RECIPIENT", recipient: { kind: "demo", id: "9876543210@okaxis" } })).toBe(initialFormState);
  });

  it("keeps a demo contact on a story press and clears a saved recipient (design conflict C-2)", () => {
    const demo = press(initialFormState, { type: "SELECT_RECIPIENT", recipient: { kind: "demo", id: "shop" } });
    const afterDemo = press(demo, { type: "APPLY_SCENARIO", scenario: FRAUD_SCENARIOS[0] });
    expect(afterDemo.form.recipient).toEqual({ kind: "demo", id: "shop" });
    expect(afterDemo.form.hours).toBe("2");

    const saved = press(initialFormState, { type: "SELECT_RECIPIENT", recipient: { kind: "saved", id: "d".repeat(32), label: "Aunt", masked: "XXXX-XXXX-9001", ageHours: 96 } });
    const afterSaved = press(saved, { type: "APPLY_SCENARIO", scenario: FRAUD_SCENARIOS[0] });
    expect(afterSaved.form.recipient).toEqual({ kind: "none" });
    expect(afterSaved.form.hours).toBe("2");
  });
});

describe("the hook keeps everything in memory", () => {
  it("uses no storage, cookie, history, address or console, and keeps the same command functions from render to render", () => {
    const reads = [vi.spyOn(Storage.prototype, "getItem"), vi.spyOn(Document.prototype, "cookie", "get")];
    const writes = [
      vi.spyOn(Storage.prototype, "setItem"),
      vi.spyOn(Storage.prototype, "removeItem"),
      vi.spyOn(Storage.prototype, "clear"),
      vi.spyOn(Document.prototype, "cookie", "set"),
      vi.spyOn(window.history, "pushState"),
      vi.spyOn(window.history, "replaceState"),
    ];
    const consoleCalls = (["log", "info", "warn", "error", "debug"] as const).map((name) => vi.spyOn(console, name).mockImplementation(() => undefined));
    const address = window.location.href;
    const { result } = renderHook(() => useScenarioForm());
    const first = { ...result.current };

    fc.assert(
      fc.property(ops, (run) => {
        for (const o of run) act(() => void perform(result.current, o));
      }),
      { numRuns: HOOK_RUNS },
    );

    for (const spy of [...reads, ...writes, ...consoleCalls]) expect(spy).not.toHaveBeenCalled();
    expect(window.location.href).toBe(address);
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(document.cookie).toBe("");
    for (const name of ["setField", "selectRecipient", "applyScenario", "submit", "reject", "clearMessages", "leave"] as const) {
      expect(result.current[name], name).toBe(first[name]);
    }
  });

  it("reads the newest values when a command follows another in the same update", () => {
    const { result } = renderHook(() => useScenarioForm());
    let outcome: ReturnType<ScenarioFormApi["submit"]> | undefined;
    act(() => {
      result.current.setField("amount", "450");
      result.current.setField("hours", "720");
      result.current.setField("retries", "0");
      outcome = result.current.submit();
    });
    expect(outcome?.ok).toBe(true);
    if (outcome?.ok) expect(outcome.scenario.request).toEqual({ amount_inr: 450, beneficiary_age_hours: 720, is_late_night: false, active_unknown_call: false, rapid_retry_count: 0 });
  });

  it("returns the first bad field in screen order", () => {
    const { result } = renderHook(() => useScenarioForm());
    let outcome: ReturnType<ScenarioFormApi["submit"]> | undefined;
    act(() => {
      result.current.setField("amount", "5");
      outcome = result.current.submit();
    });
    expect(outcome).toEqual({ ok: false, field: "hours" });
    act(() => {
      result.current.setField("hours", "5");
      outcome = result.current.submit();
    });
    expect(outcome).toEqual({ ok: false, field: "retries" });
  });
});
