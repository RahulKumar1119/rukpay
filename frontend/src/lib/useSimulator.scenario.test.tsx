import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { errorBody, locked, VAULT_ID, view } from "../test/appHarness";
import { installEventSourceStub, installFetchStub, type FetchStub } from "../test/stubs";
import { API_BASE } from "./api";
import { COPY } from "./copy";
import { PRESETS, type PaymentScenario } from "./presets";
import { toPaymentScenario, type RecipientChoice, type ScenarioValues } from "./scenario";
import { initialState, reduce, type SimAction, type SimState } from "./simulatorReducer";
import { POLL_INTERVAL_MS } from "./vaultSync";
import { createSimulator, useSimulator } from "./useSimulator";

const EVALUATE_URL = `${API_BASE}/api/v1/transactions/evaluate`;

const VALUES: ScenarioValues = { amount: "18000", hours: "6", retries: "0", lateNight: false, unknownCall: true };
const SECOND: ScenarioValues = { amount: "60000", hours: "2", retries: "1", lateNight: true, unknownCall: true };
const SAVED: RecipientChoice = {
  kind: "saved",
  id: "0123456789abcdef0123456789abcdef",
  label: "Aunt",
  masked: "XXXX-XXXX-9001",
  ageHours: 96,
};
const FIRST_SCENARIO: PaymentScenario = toPaymentScenario(VALUES, { kind: "demo", id: "new" });
const SECOND_SCENARIO: PaymentScenario = toPaymentScenario({ ...SECOND, hours: "96" }, SAVED);

/** The simulator logic with the shipped reducer and no React, so a test can read the state at any moment. */
function harness() {
  let state: SimState = initialState;
  const actions: SimAction[] = [];
  const core = createSimulator({
    getState: () => state,
    dispatch: (action) => {
      actions.push(action);
      state = reduce(state, action);
    },
  });
  return {
    core,
    commands: core.commands,
    actions,
    get state(): SimState {
      return state;
    },
  };
}

const evaluateCalls = (stub: FetchStub) => stub.calls.filter((call) => call.url === EVALUATE_URL);
const noticeActions = (actions: SimAction[]) => actions.filter((action) => action.type === "NOTICE" && action.notice !== null);

afterEach(() => {
  vi.useRealTimers();
});

describe("starting a custom scenario", () => {
  it("sends one evaluate request with exactly the body it was given, and shows the vault that comes back", async () => {
    const fetchStub = installFetchStub().respond(200, locked({ guardian_token: "held-token" }));
    const ES = installEventSourceStub();
    const h = harness();

    const outcome = await h.commands.startScenario(FIRST_SCENARIO);

    expect(outcome).toEqual({ kind: "started" });
    expect(fetchStub.calls).toHaveLength(1);
    expect(fetchStub.calls[0]).toMatchObject({ method: "POST", url: EVALUATE_URL, body: FIRST_SCENARIO.request });
    expect(h.state.vault?.state).toBe("LOCKED_15M");
    expect(h.state.guardianToken).toBe("held-token");
    expect(h.state.preset).toBe(FIRST_SCENARIO);
    expect(h.state.busy).toBe(false);
    expect(h.state.notice).toBeNull();
    expect(h.state.unreachable).toBeNull();
    // A vault that can still change gets live updates.
    expect(ES.instances).toHaveLength(1);
    h.core.dispose();
  });

  it("opens no stream for a payment that is already settled", async () => {
    installFetchStub().respond(200, view("INSTANT_PASS"));
    const ES = installEventSourceStub();
    const h = harness();

    await h.commands.startScenario(FIRST_SCENARIO);

    expect(h.state.vault?.state).toBe("INSTANT_PASS");
    expect(ES.instances).toHaveLength(0);
  });

  it("sends the same request whether a Preset or a custom payment starts, and keeps the Preset behaviour", async () => {
    const fetchStub = installFetchStub().respond(200, view("INSTANT_PASS")).respond(200, view("INSTANT_PASS"));
    installEventSourceStub();
    const h = harness();

    await h.commands.startPreset(PRESETS[0]);
    await h.commands.startScenario(toPaymentScenario({ amount: "450", hours: "720", retries: "0", lateNight: false, unknownCall: false }, { kind: "none" }));

    expect(fetchStub.calls[0]).toMatchObject({ method: "POST", url: EVALUATE_URL, body: PRESETS[0].request });
    expect(fetchStub.calls[1]).toMatchObject({ method: "POST", url: EVALUATE_URL });
    expect(Object.keys(fetchStub.calls[1]?.body as object).sort()).toEqual(
      ["active_unknown_call", "amount_inr", "beneficiary_age_hours", "is_late_night", "rapid_retry_count"].sort(),
    );
  });

  it("keeps the screen the person is on while the request is in flight, and returns to pay when the answer comes", async () => {
    const fetchStub = installFetchStub();
    installEventSourceStub();
    const pending = fetchStub.defer();
    const h = harness();
    h.commands.showScreen("custom");

    const started = h.commands.startScenario(FIRST_SCENARIO);
    expect(h.state.busy).toBe(true);
    expect(h.state.phoneScreen).toBe("custom");

    pending.respond(200, view("INSTANT_PASS"));
    await started;
    expect(h.state.phoneScreen).toBe("pay");
    expect(h.state.busy).toBe(false);
  });
});

describe("discarding the previous scenario", () => {
  /** What the world looked like at the moment a request went out. */
  function watchRequests(h: ReturnType<typeof harness>, ES: ReturnType<typeof installEventSourceStub>, stub: FetchStub) {
    const seen: { vault: unknown; token: unknown; busy: boolean; streamsClosed: boolean[] }[] = [];
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === EVALUATE_URL) {
        seen.push({
          vault: h.state.vault,
          token: h.state.guardianToken,
          busy: h.state.busy,
          streamsClosed: ES.instances.map((stream) => stream.closed),
        });
      }
      return stub.fetch(input, init);
    });
    return seen;
  }

  it.each([
    ["a custom scenario", (h: ReturnType<typeof harness>) => h.commands.startScenario(SECOND_SCENARIO)],
    ["a Preset", (h: ReturnType<typeof harness>) => h.commands.startPreset(PRESETS[0])],
  ])("drops the old vault, the token and the stream before the request for %s goes out", async (_name, start) => {
    const stub = installFetchStub().respond(200, locked()).respond(200, view("INSTANT_PASS", { vault_id: "vault-2" }));
    const ES = installEventSourceStub();
    const h = harness();
    await h.commands.startScenario(FIRST_SCENARIO);
    expect(h.state.vault?.vault_id).toBe(VAULT_ID);
    expect(ES.instances).toHaveLength(1);
    const seen = watchRequests(h, ES, stub);

    await start(h);

    expect(seen).toHaveLength(1);
    expect(seen[0]?.vault).toBeNull();
    expect(seen[0]?.token).toBeNull();
    expect(seen[0]?.busy).toBe(true);
    expect(seen[0]?.streamsClosed).toEqual([true]);
    expect(h.state.vault?.vault_id).toBe("vault-2");
  });

  it("stops the poll of the old vault before the new request goes out", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const stub = installFetchStub().respond(200, locked());
    const ES = installEventSourceStub();
    const h = harness();
    await h.commands.startScenario(FIRST_SCENARIO);
    // The stream fails, so the vault is polled instead.
    stub.respond(200, locked());
    ES.latest().fail();
    await vi.advanceTimersByTimeAsync(0);
    const polls = (): number => stub.calls.filter((call) => call.method === "GET").length;
    expect(polls()).toBe(1);

    stub.respond(200, view("INSTANT_PASS", { vault_id: "vault-2" }));
    await h.commands.startScenario(SECOND_SCENARIO);
    const afterStart = polls();
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 5);

    expect(polls()).toBe(afterStart);
    expect(h.state.vault?.vault_id).toBe("vault-2");
  });

  it("ignores the answer to an older scenario when a newer one has started, and cancels its request", async () => {
    const stub = installFetchStub();
    installEventSourceStub();
    const slow = stub.defer();
    const h = harness();

    const older = h.commands.startScenario(FIRST_SCENARIO);
    const sent = stub.calls[0];
    stub.respond(200, view("INSTANT_PASS", { vault_id: "vault-new" }));
    await h.commands.startScenario(SECOND_SCENARIO);
    expect(sent?.signal?.aborted).toBe(true);

    slow.respond(200, locked({ vault_id: "vault-old" }));
    expect(await older).toEqual({ kind: "started" });
    expect(h.state.vault?.vault_id).toBe("vault-new");
    expect(h.state.preset).toBe(SECOND_SCENARIO);
  });
});

describe("when the server rejects the values (HTTP 400)", () => {
  it("returns the server's field and message, sets no notice, and frees the buttons", async () => {
    installFetchStub().respond(400, { error: { code: "invalid_field", message: "The amount must be above 0.", field: "amount_inr" } });
    installEventSourceStub();
    const h = harness();

    const outcome = await h.commands.startScenario(FIRST_SCENARIO);

    expect(outcome).toStrictEqual({ kind: "rejected", field: "amount_inr", message: "The amount must be above 0." });
    expect(h.state.notice).toBeNull();
    expect(noticeActions(h.actions)).toEqual([]);
    expect(h.state.busy).toBe(false);
    expect(h.state.unreachable).toBeNull();
    expect(h.state.vault).toBeNull();
  });

  it("leaves out the field when the server names none", async () => {
    installFetchStub().respond(400, errorBody("invalid_request", "Please check the details and try again."));
    const h = harness();

    const outcome = await h.commands.startScenario(FIRST_SCENARIO);

    expect(outcome).toStrictEqual({ kind: "rejected", message: "Please check the details and try again." });
    expect(Object.keys(outcome)).not.toContain("field");
  });

  it("passes any other field name on unchanged, for the form to place above the button", async () => {
    installFetchStub().respond(400, { error: { code: "invalid_field", message: "That recipient is not on your list.", field: "beneficiary_id" } });
    const h = harness();

    expect(await h.commands.startScenario(SECOND_SCENARIO)).toStrictEqual({
      kind: "rejected",
      field: "beneficiary_id",
      message: "That recipient is not on your list.",
    });
    expect(h.state.notice).toBeNull();
  });

  it("falls back to the calm shipped message when the server's message is empty", async () => {
    installFetchStub().respond(400, errorBody("invalid_field", ""));
    const h = harness();

    expect(await h.commands.startScenario(FIRST_SCENARIO)).toStrictEqual({ kind: "rejected", message: COPY.notices.BAD_REQUEST });
  });

  it("still becomes the calm notice for a Preset, as before", async () => {
    installFetchStub().respond(400, { error: { code: "invalid_field", message: "The amount must be above 0.", field: "amount_inr" } });
    const h = harness();

    await h.commands.startPreset(PRESETS[0]);

    expect(h.state.notice).toEqual({ kind: "BAD_REQUEST", message: "The amount must be above 0." });
    expect(h.state.busy).toBe(false);
  });

  it("shows another refusal with an error body as the calm notice, because only a 400 belongs to the form", async () => {
    installFetchStub().respond(404, errorBody("not_found", "That payment is gone."));
    const h = harness();

    const outcome = await h.commands.startScenario(FIRST_SCENARIO);

    expect(outcome.kind).toBe("started");
    expect(h.state.notice).toEqual({ kind: "BAD_REQUEST", message: "That payment is gone." });
    expect(h.state.busy).toBe(false);
  });
});

describe("when the server cannot be reached", () => {
  it.each([
    ["a network failure", (stub: FetchStub) => stub.reject()],
    ["a server error", (stub: FetchStub) => stub.respond(503, errorBody("unavailable", "Try later."))],
    ["a body that cannot be read", (stub: FetchStub) => stub.respondRaw(200, "<html>")],
  ])("sets the unreachable notice after %s and returns unreachable", async (_name, fail) => {
    fail(installFetchStub());
    const h = harness();

    const outcome = await h.commands.startScenario(FIRST_SCENARIO);

    expect(outcome).toEqual({ kind: "unreachable" });
    expect(h.state.unreachable).not.toBeNull();
    expect(h.state.unreachable?.source).toBe("action");
    expect(h.state.busy).toBe(false);
    expect(h.state.vault).toBeNull();
    expect(h.state.notice).toBeNull();
    expect(noticeActions(h.actions)).toEqual([]);
  });

  it("repeats the same scenario when the notice's retry is pressed, and shows the result", async () => {
    const stub = installFetchStub().reject().respond(200, locked({ guardian_token: "t-1" }));
    installEventSourceStub();
    const h = harness();
    await h.commands.startScenario(SECOND_SCENARIO);

    h.commands.retry();
    await vi.waitFor(() => expect(h.state.vault?.state).toBe("LOCKED_15M"));

    expect(evaluateCalls(stub)).toHaveLength(2);
    expect(evaluateCalls(stub)[1]?.body).toStrictEqual(SECOND_SCENARIO.request);
    expect(evaluateCalls(stub)[1]?.body).toStrictEqual(evaluateCalls(stub)[0]?.body);
    expect(h.state.preset).toBe(SECOND_SCENARIO);
    expect(h.state.unreachable).toBeNull();
    h.core.dispose();
  });

  it("repeats the newest failed scenario, not an earlier one", async () => {
    const stub = installFetchStub().reject().reject().respond(200, view("INSTANT_PASS"));
    const h = harness();
    await h.commands.startScenario(FIRST_SCENARIO);
    await h.commands.startScenario(SECOND_SCENARIO);

    h.commands.retry();
    await vi.waitFor(() => expect(h.state.vault?.state).toBe("INSTANT_PASS"));

    expect(evaluateCalls(stub).map((call) => call.body)).toStrictEqual([FIRST_SCENARIO.request, SECOND_SCENARIO.request, SECOND_SCENARIO.request]);
    expect(h.state.preset).toBe(SECOND_SCENARIO);
  });

  it("stays on the notice when the retry fails again, so the same retry can be pressed once more", async () => {
    const stub = installFetchStub().reject().reject().respond(200, view("INSTANT_PASS"));
    const h = harness();
    await h.commands.startScenario(FIRST_SCENARIO);

    h.commands.retry();
    await vi.waitFor(() => expect(evaluateCalls(stub)).toHaveLength(2));
    await vi.waitFor(() => expect(h.state.busy).toBe(false));
    expect(h.state.unreachable).not.toBeNull();

    h.commands.retry();
    await vi.waitFor(() => expect(h.state.vault?.state).toBe("INSTANT_PASS"));
    expect(evaluateCalls(stub).map((call) => call.body)).toStrictEqual([FIRST_SCENARIO.request, FIRST_SCENARIO.request, FIRST_SCENARIO.request]);
  });

  it("repeats a Preset's own request after a Preset fails, as before", async () => {
    const stub = installFetchStub().reject().respond(200, view("INSTANT_PASS"));
    const h = harness();
    await h.commands.startPreset(PRESETS[1]);

    h.commands.retry();
    await vi.waitFor(() => expect(h.state.vault?.state).toBe("INSTANT_PASS"));

    expect(evaluateCalls(stub).map((call) => call.body)).toStrictEqual([PRESETS[1].request, PRESETS[1].request]);
  });
});

describe("useSimulator.startScenario", () => {
  it("is a command with a steady identity that returns the outcome and updates the state", async () => {
    installFetchStub().respond(200, view("INSTANT_PASS")).respond(400, errorBody("invalid_field", "Please check the amount."));
    installEventSourceStub();
    const { result } = renderHook(() => useSimulator());
    const first = result.current.startScenario;
    act(() => result.current.showScreen("custom"));

    let outcome: unknown;
    await act(async () => {
      outcome = await result.current.startScenario(FIRST_SCENARIO);
    });
    expect(outcome).toEqual({ kind: "started" });
    expect(result.current.state.vault?.state).toBe("INSTANT_PASS");
    expect(result.current.state.phoneScreen).toBe("pay");

    await act(async () => {
      outcome = await result.current.startScenario(SECOND_SCENARIO);
    });
    expect(outcome).toEqual({ kind: "rejected", message: "Please check the amount." });
    expect(result.current.state.notice).toBeNull();
    expect(result.current.startScenario).toBe(first);
  });
});
