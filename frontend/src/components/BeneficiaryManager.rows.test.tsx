import { act, fireEvent, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { COPY } from "../lib/copy";
import { userPhone } from "../test/appHarness";
import {
  ALL_INDICATOR_SENTENCES,
  ALL_INDICATORS,
  aunt,
  BENEFICIARIES_URL,
  callsTo,
  historyEntries,
  makeBeneficiary,
  oneUrl,
  openManager,
  refusal,
  shop,
} from "../test/beneficiaryStubs";

const { beneficiary: text } = COPY;
const rowOf = (label: string) => within(userPhone().getByRole("heading", { name: label }).closest("li") as HTMLElement);

describe("the saved recipients list", () => {
  it("shows each recipient as the server sent it, in plain words and in server order", async () => {
    await openManager([shop(), aunt()]);

    const labels = userPhone()
      .getAllByRole("heading", { level: 3 })
      .map((h) => h.textContent)
      .filter((t) => t === "Corner shop" || t === "Aunt");
    expect(labels).toEqual(["Corner shop", "Aunt"]);
    const shopRow = rowOf("Corner shop");
    expect(shopRow.getByText("s***@okaxis")).toBeInTheDocument();
    expect(shopRow.getByText(text.trustTrusted)).toBeInTheDocument();
    expect(shopRow.getByText(text.careStandard)).toBeInTheDocument();
    expect(shopRow.getByText("30 hours ago")).toBeInTheDocument();
    expect(rowOf("Aunt").getByText("4 days ago")).toBeInTheDocument();
    expect(rowOf("Aunt").getByText(text.trustNew)).toBeInTheDocument();
    // The codes of the server never reach the page.
    expect(userPhone().queryByText(/\b(NEW|TRUSTED|EXTRA_CARE|STANDARD)\b/)).not.toBeInTheDocument();
  });

  it("writes one sentence for each indicator, in the order received, and none for an empty list", async () => {
    await openManager([
      makeBeneficiary({ label: "Everything", age_hours: 2, indicators: ALL_INDICATORS, protection_level: "EXTRA_CARE" }),
      makeBeneficiary({ label: "Nothing", indicators: [] }),
    ]);

    const items = within(userPhone().getByRole("heading", { name: "Everything" }).closest("li") as HTMLElement)
      .getAllByRole("listitem")
      .map((li) => li.textContent);
    expect(items).toEqual(ALL_INDICATOR_SENTENCES);
    expect(rowOf("Nothing").queryAllByRole("listitem")).toHaveLength(0);
  });

  it("says a recipient was added less than 1 hour ago when its age is 0", async () => {
    await openManager([makeBeneficiary({ label: "New", age_hours: 0, indicators: ["ADDED_RECENTLY"] })]);
    expect(rowOf("New").getAllByText("Added less than 1 hour ago")).toHaveLength(1);
  });

  it("offers all seven actions on every recipient", async () => {
    await openManager([aunt(), shop()]);
    for (const label of ["Aunt", "Corner shop"]) {
      const row = rowOf(label);
      for (const name of [text.check, text.trust, text.removeTrust, text.keepCare, text.rename, text.remove, text.showHistory]) {
        expect(row.getByRole("button", { name })).toBeInTheDocument();
      }
    }
  });

  it("says there are no recipients for an empty list", async () => {
    await openManager([]);
    expect(userPhone().getByText(text.empty)).toBeInTheDocument();
  });

  it("shows the shared-data note, the nickname prompt and the simulation notice", async () => {
    await openManager([]);
    expect(userPhone().getByText(text.sharedNote)).toBeInTheDocument();
    expect(userPhone().getByText(text.nicknamePrompt)).toBeInTheDocument();
    expect(userPhone().getByText(COPY.simulationNotice)).toBeInTheDocument();
  });
});

describe("the actions on a recipient", () => {
  it("keeps a not_ready message beside its row until one of its buttons is pressed", async () => {
    const a = aunt();
    const b = shop();
    const { user, fetchStub } = await openManager([a, b]);
    fetchStub.respond(409, refusal("not_ready", "RukPay needs more time before it can trust this recipient."));

    await user.click(rowOf("Aunt").getByRole("button", { name: text.trust }));

    expect(await rowOf("Aunt").findByText("RukPay needs more time before it can trust this recipient.")).toBeInTheDocument();
    expect(rowOf("Corner shop").queryByText(/needs more time/)).not.toBeInTheDocument();
    // 60 simulated seconds change nothing.
    vi.useFakeTimers();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    vi.useRealTimers();
    expect(rowOf("Aunt").getByText(/needs more time/)).toBeInTheDocument();
    // A button of another row leaves it alone.
    fireEvent.click(rowOf("Corner shop").getByRole("button", { name: text.rename }));
    expect(rowOf("Aunt").getByText(/needs more time/)).toBeInTheDocument();
    // A button of its own row removes it.
    fireEvent.click(rowOf("Aunt").getByRole("button", { name: text.rename }));
    expect(rowOf("Aunt").queryByText(/needs more time/)).not.toBeInTheDocument();
  });

  it("sends Trust this recipient with the two switches of the add form, and shows the row the server returns", async () => {
    const a = aunt();
    const { user, fetchStub } = await openManager([a]);
    await user.click(userPhone().getByRole("switch", { name: text.lateNightLabel }));
    fetchStub.respond(200, { ...a, trust_level: "TRUSTED" });

    await user.click(rowOf("Aunt").getByRole("button", { name: text.trust }));

    const calls = callsTo(fetchStub.calls, oneUrl(a.beneficiary_id), "PATCH");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body).toEqual({ trust_level: "TRUSTED", is_late_night: true, active_unknown_call: false });
    expect(await rowOf("Aunt").findByText(text.trustTrusted)).toBeInTheDocument();
  });

  it("sends Remove trust and Keep extra care with just the one field", async () => {
    const a = aunt();
    const { user, fetchStub } = await openManager([a]);
    fetchStub.respond(200, { ...a, trust_level: "NEW" }).respond(200, { ...a, protection_level: "EXTRA_CARE" });

    await user.click(rowOf("Aunt").getByRole("button", { name: text.removeTrust }));
    await user.click(rowOf("Aunt").getByRole("button", { name: text.keepCare }));

    const calls = callsTo(fetchStub.calls, oneUrl(a.beneficiary_id), "PATCH");
    expect(calls.map((c) => c.body)).toEqual([{ trust_level: "NEW" }, { protection_level: "EXTRA_CARE" }]);
    expect(await rowOf("Aunt").findByText(text.careExtra)).toBeInTheDocument();
  });

  it("sends nothing on the first tap of Remove and exactly one DELETE on the second", async () => {
    const a = aunt();
    const { user, fetchStub } = await openManager([a, shop()]);
    fetchStub.respond(200, { removed: true });

    await user.click(rowOf("Aunt").getByRole("button", { name: text.remove }));
    expect(callsTo(fetchStub.calls, oneUrl(a.beneficiary_id))).toHaveLength(0);
    expect(rowOf("Aunt").getByText(text.removeNote)).toBeInTheDocument();
    expect(rowOf("Aunt").queryByRole("button", { name: text.remove })).not.toBeInTheDocument();
    expect(rowOf("Aunt").getByRole("button", { name: text.cancel })).toBeInTheDocument();

    await user.click(rowOf("Aunt").getByRole("button", { name: text.confirmRemove }));

    expect(callsTo(fetchStub.calls, oneUrl(a.beneficiary_id), "DELETE")).toHaveLength(1);
    expect(userPhone().queryByRole("heading", { name: "Aunt" })).not.toBeInTheDocument();
    expect(userPhone().getByRole("heading", { name: "Corner shop" })).toBeInTheDocument();
  });

  it("keeps the recipient and sends nothing when Remove is cancelled", async () => {
    const a = aunt();
    const { user, fetchStub } = await openManager([a]);

    await user.click(rowOf("Aunt").getByRole("button", { name: text.remove }));
    await user.click(rowOf("Aunt").getByRole("button", { name: text.cancel }));

    expect(rowOf("Aunt").getByRole("button", { name: text.remove })).toBeInTheDocument();
    expect(rowOf("Aunt").queryByText(text.removeNote)).not.toBeInTheDocument();
    expect(callsTo(fetchStub.calls, oneUrl(a.beneficiary_id))).toHaveLength(0);
  });

  it("renames with a field filled with the current label, and Save sends the label only", async () => {
    const a = aunt();
    const { user, fetchStub } = await openManager([a]);
    fetchStub.respond(200, { ...a, label: "Auntie" });

    await user.click(rowOf("Aunt").getByRole("button", { name: text.rename }));
    const field = rowOf("Aunt").getByLabelText(text.renameLabel) as HTMLInputElement;
    expect(field.value).toBe("Aunt");
    await user.clear(field);
    await user.type(field, "Auntie");
    await user.click(rowOf("Aunt").getByRole("button", { name: text.save }));

    const calls = callsTo(fetchStub.calls, oneUrl(a.beneficiary_id), "PATCH");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body).toEqual({ label: "Auntie" });
    expect(await userPhone().findByRole("heading", { name: "Auntie" })).toBeInTheDocument();
  });

  it("closes the rename field on Cancel and sends nothing", async () => {
    const a = aunt();
    const { user, fetchStub } = await openManager([a]);
    await user.click(rowOf("Aunt").getByRole("button", { name: text.rename }));
    await user.click(rowOf("Aunt").getByRole("button", { name: text.cancel }));

    expect(rowOf("Aunt").queryByLabelText(text.renameLabel)).not.toBeInTheDocument();
    expect(callsTo(fetchStub.calls, oneUrl(a.beneficiary_id))).toHaveLength(0);
  });

  it("lists the history newest first as plain sentences, and hides it on a second press", async () => {
    const a = aunt();
    const now = Math.floor(Date.now() / 1000);
    const { user, fetchStub } = await openManager([a]);
    fetchStub.respond(200, { ...a, history: historyEntries(now) });

    await user.click(rowOf("Aunt").getByRole("button", { name: text.showHistory }));

    const heading = await rowOf("Aunt").findByRole("heading", { name: text.historyHeading });
    const items = within(heading.parentElement as HTMLElement).getAllByRole("listitem");
    expect(items.map((li) => li.textContent)).toEqual([
      "Payment simulated, ₹18,000, 2 hours ago",
      "Checked and passed, 2 days ago",
      "Added to your list, 4 days ago",
    ]);
    expect(callsTo(fetchStub.calls, oneUrl(a.beneficiary_id), "GET")).toHaveLength(1);
    await user.click(rowOf("Aunt").getByRole("button", { name: text.hideHistory }));
    expect(rowOf("Aunt").queryByText(/Checked and passed/)).not.toBeInTheDocument();
    expect(callsTo(fetchStub.calls, oneUrl(a.beneficiary_id), "GET")).toHaveLength(1);
  });

  it("replaces the row with the view in a state_conflict answer and keeps the message beside it", async () => {
    const a = aunt();
    const { user, fetchStub } = await openManager([a]);
    fetchStub.respond(409, refusal("state_conflict", "This recipient changed. Please look again.", { ...a, label: "Changed elsewhere", trust_level: "TRUSTED" }));

    await user.click(rowOf("Aunt").getByRole("button", { name: text.keepCare }));

    expect(await userPhone().findByRole("heading", { name: "Changed elsewhere" })).toBeInTheDocument();
    expect(rowOf("Changed elsewhere").getByText("This recipient changed. Please look again.")).toBeInTheDocument();
    expect(rowOf("Changed elsewhere").getByText(text.trustTrusted)).toBeInTheDocument();
  });

  it("shows any other error message beside its row and leaves the rest of the list as it was", async () => {
    const { user, fetchStub } = await openManager([aunt(), shop()]);
    fetchStub.respond(400, refusal("invalid_request", "Please use a shorter nickname."));

    await user.click(rowOf("Aunt").getByRole("button", { name: text.keepCare }));

    expect(await rowOf("Aunt").findByText("Please use a shorter nickname.")).toBeInTheDocument();
    expect(rowOf("Corner shop").queryByText(/shorter/)).not.toBeInTheDocument();
  });

  it("shows the unreachable notice, leaves the list as it was, and retries the same request", async () => {
    const a = aunt();
    const { user, fetchStub } = await openManager([a]);
    fetchStub.reject();

    await user.click(rowOf("Aunt").getByRole("button", { name: text.keepCare }));

    await userPhone().findByText(COPY.unreachable.message);
    expect(userPhone().getByRole("heading", { name: "Aunt" })).toBeInTheDocument();
    fetchStub.respond(200, { ...a, protection_level: "EXTRA_CARE" });
    await user.click(userPhone().getByRole("button", { name: COPY.unreachable.retry }));

    await rowOf("Aunt").findByText(text.careExtra);
    const calls = callsTo(fetchStub.calls, oneUrl(a.beneficiary_id), "PATCH");
    expect(calls).toHaveLength(2);
    expect(calls[1]?.body).toEqual(calls[0]?.body);
    expect(userPhone().queryByText(COPY.unreachable.message)).not.toBeInTheDocument();
  });

  it("asks the server for the list once when the screen opens", async () => {
    const { fetchStub } = await openManager([aunt()]);
    expect(callsTo(fetchStub.calls, BENEFICIARIES_URL, "GET")).toHaveLength(1);
  });
});
