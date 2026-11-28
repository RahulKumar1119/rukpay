import { within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { COPY } from "../lib/copy";
import { maskAccount, maskPhone, maskUpi } from "../lib/privacyMasker";
import { userPhone } from "../test/appHarness";
import { BENEFICIARIES_URL, callsTo, makeBeneficiary, openManager, refusal } from "../test/beneficiaryStubs";

const { beneficiary: text } = COPY;

// The raw details live only in these constants, so a leak is easy to find.
const RAW_ACCOUNT = "123456789012";
const RAW_UPI = "rahul.k@okaxis";
const RAW_PHONE = "9876543210";

const idField = () => userPhone().getByLabelText(/Account number|UPI id|Phone number/) as HTMLInputElement;
const nickname = () => userPhone().getByLabelText(text.labelLabel) as HTMLInputElement;
const kindRadio = (name: string) => userPhone().getByRole("radio", { name }) as HTMLInputElement;
const addButton = () => userPhone().getByRole("button", { name: text.add });

function everyPlaceRawTextCouldBe(): string {
  const values = Array.from(document.querySelectorAll("input")).map((input) => (input as HTMLInputElement).value);
  return [document.body.innerHTML, document.body.textContent ?? "", ...values].join("\n");
}

describe("adding a recipient", () => {
  it("offers account, UPI and phone with account selected, and a nickname field of 40 characters", async () => {
    await openManager();
    const radios = userPhone().getAllByRole("radio") as HTMLInputElement[];
    expect(radios.map((r) => r.closest("label")?.textContent)).toEqual([text.kindAccount, text.kindUpi, text.kindPhone]);
    expect(radios[0]?.checked).toBe(true);
    expect(nickname().maxLength).toBe(40);
    expect(idField().autocomplete).toBe("off");
    expect(idField().getAttribute("spellcheck")).toBe("false");
    expect(userPhone().getByRole("switch", { name: text.lateNightLabel })).not.toBeChecked();
    expect(userPhone().getByRole("switch", { name: text.unknownCallLabel })).not.toBeChecked();
  });

  it.each([
    ["Account", RAW_ACCOUNT, maskAccount(RAW_ACCOUNT)],
    ["UPI", RAW_UPI, maskUpi(RAW_UPI)],
    ["Phone", RAW_PHONE, maskPhone(RAW_PHONE)],
  ])("sends the mask for %s and keeps the raw text nowhere", async (kindName, raw, masked) => {
    const log = vi.spyOn(console, "log");
    const warn = vi.spyOn(console, "warn");
    const error = vi.spyOn(console, "error");
    const { user, fetchStub } = await openManager();
    fetchStub.respond(201, makeBeneficiary({ label: "Aunt", identifier_masked: masked }));
    await user.click(kindRadio(kindName));
    await user.type(nickname(), "Aunt");
    await user.click(userPhone().getByRole("switch", { name: text.unknownCallLabel }));
    await user.type(idField(), raw);

    await user.click(addButton());

    const calls = callsTo(fetchStub.calls, BENEFICIARIES_URL, "POST");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body).toEqual({
      label: "Aunt",
      identifier_masked: masked,
      is_late_night: false,
      active_unknown_call: true,
    });
    await userPhone().findByRole("heading", { name: "Aunt" });
    expect(idField().value).toBe("");
    expect(JSON.stringify(fetchStub.calls)).not.toContain(raw);
    expect(everyPlaceRawTextCouldBe()).not.toContain(raw);
    for (const spy of [log, warn, error]) expect(JSON.stringify(spy.mock.calls)).not.toContain(raw);
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it("names the identifier field for the chosen kind", async () => {
    const { user } = await openManager();
    expect(userPhone().getByLabelText(text.idLabelAccount)).toBeInTheDocument();
    await user.click(kindRadio("UPI"));
    expect(userPhone().getByLabelText(text.idLabelUpi)).toBeInTheDocument();
    await user.click(kindRadio("Phone"));
    expect(userPhone().getByLabelText(text.idLabelPhone)).toBeInTheDocument();
  });

  it("sends the two switch positions as typed on the form", async () => {
    const { user, fetchStub } = await openManager();
    fetchStub.respond(201, makeBeneficiary({ label: "Raj" }));
    await user.type(nickname(), "Raj");
    await user.click(userPhone().getByRole("switch", { name: text.lateNightLabel }));
    await user.type(idField(), RAW_ACCOUNT);

    await user.click(addButton());

    expect(callsTo(fetchStub.calls, BENEFICIARIES_URL, "POST")[0]?.body).toMatchObject({ is_late_night: true, active_unknown_call: false });
  });

  it("sends nothing for a detail that cannot be masked, clears the field, and keeps kind, nickname and switches", async () => {
    const { user, fetchStub } = await openManager();
    await user.click(kindRadio("UPI"));
    await user.type(nickname(), "Neha");
    await user.click(userPhone().getByRole("switch", { name: text.lateNightLabel }));
    await user.type(idField(), "nodomainhere");

    await user.click(addButton());

    expect(callsTo(fetchStub.calls, BENEFICIARIES_URL, "POST")).toHaveLength(0);
    expect(userPhone().getByText(text.notMasked)).toBeInTheDocument();
    expect(idField()).toHaveAttribute("aria-invalid", "true");
    expect(idField().value).toBe("");
    expect(kindRadio("UPI").checked).toBe(true);
    expect(nickname().value).toBe("Neha");
    expect(userPhone().getByRole("switch", { name: text.lateNightLabel })).toBeChecked();
    expect(everyPlaceRawTextCouldBe()).not.toContain("nodomainhere");

    // The message stays until the next press of Add.
    await user.type(nickname(), "x");
    expect(userPhone().getByText(text.notMasked)).toBeInTheDocument();
    fetchStub.respond(201, makeBeneficiary({ label: "Nehax" }));
    await user.type(idField(), "neha@okaxis");
    await user.click(addButton());
    await userPhone().findByRole("heading", { name: "Nehax" });
    expect(userPhone().queryByText(text.notMasked)).not.toBeInTheDocument();
  });

  it("clears the field on every press, even when the server refuses", async () => {
    const { user, fetchStub } = await openManager();
    fetchStub.respond(400, refusal("invalid_request", "Please use a nickname."));
    await user.type(idField(), RAW_ACCOUNT);

    await user.click(addButton());

    expect(idField().value).toBe("");
    expect(await userPhone().findByText("Please use a nickname.")).toBeInTheDocument();
    expect(everyPlaceRawTextCouldBe()).not.toContain(RAW_ACCOUNT);
  });

  it("says RukPay will wait longer beside a new recipient with the pressure flag, until a button of that row is pressed", async () => {
    const { user, fetchStub } = await openManager();
    const view = makeBeneficiary({ label: "Hurry", pressure_flag: true });
    fetchStub.respond(201, view);
    await user.type(nickname(), "Hurry");
    await user.type(idField(), RAW_ACCOUNT);

    await user.click(addButton());

    const row = () => within(userPhone().getByRole("heading", { name: "Hurry" }).closest("li") as HTMLElement);
    expect(await row().findByText(text.pressureAdded)).toBeInTheDocument();
    await user.click(row().getByRole("button", { name: text.showHistory }).closest("div")!.querySelector("button")!);
    expect(row().queryByText(text.pressureAdded)).not.toBeInTheDocument();
  });

  it("shows the unreachable notice and retries the same masked body, with no raw text anywhere", async () => {
    const { user, fetchStub } = await openManager();
    fetchStub.reject();
    await user.type(nickname(), "Retry");
    await user.type(idField(), RAW_ACCOUNT);
    await user.click(addButton());
    await userPhone().findByText(COPY.unreachable.message);

    fetchStub.respond(201, makeBeneficiary({ label: "Retry" }));
    await user.click(userPhone().getByRole("button", { name: COPY.unreachable.retry }));

    await userPhone().findByRole("heading", { name: "Retry" });
    const calls = callsTo(fetchStub.calls, BENEFICIARIES_URL, "POST");
    expect(calls).toHaveLength(2);
    expect(calls[1]?.body).toEqual(calls[0]?.body);
    expect(JSON.stringify(fetchStub.calls)).not.toContain(RAW_ACCOUNT);
    expect(everyPlaceRawTextCouldBe()).not.toContain(RAW_ACCOUNT);
  });
});
