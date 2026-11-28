import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { COPY } from "../lib/copy";
import { userPhone } from "../test/appHarness";
import { aunt, callsTo, openManager, verifyUrl } from "../test/beneficiaryStubs";
import { VerificationDialog } from "./VerificationDialog";

const QUESTIONS = [
  "Did someone on a phone or video call ask you to add this person?",
  "Do you know this person, and have you spoken to them on a number you already had?",
  "Did anyone ask you to keep this person a secret from your family or bank?",
];
const yes = () => screen.getByRole("button", { name: "Yes" });
const no = () => screen.getByRole("button", { name: "No" });
const back = () => screen.getByRole("button", { name: "Back" });

function setup(overrides: Partial<Parameters<typeof VerificationDialog>[0]> = {}) {
  const onSubmit = vi.fn().mockResolvedValue(undefined);
  const user = userEvent.setup();
  render(<VerificationDialog onSubmit={onSubmit} unreachable={false} onRetry={() => undefined} {...overrides} />);
  return { onSubmit, user };
}

describe("the recipient check dialog", () => {
  it("is a modal dialog named by its visible heading", () => {
    setup();
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveAccessibleName(COPY.verification.title);
    expect(within(dialog).getByRole("heading", { name: COPY.verification.title })).toBeInTheDocument();
  });

  it("asks the three questions one at a time, in order, with the progress line", async () => {
    const { user } = setup();
    for (const [index, question] of QUESTIONS.entries()) {
      expect(screen.getByText(`Question ${index + 1} of 3`)).toBeInTheDocument();
      expect(screen.getByText(question)).toBeInTheDocument();
      for (const other of QUESTIONS.filter((q) => q !== question)) expect(screen.queryByText(other)).not.toBeInTheDocument();
      if (index < 2) await user.click(no());
    }
  });

  it("disables Back on question 1 and keeps the answers when going back", async () => {
    const { user, onSubmit } = setup();
    expect(back()).toBeDisabled();
    await user.click(yes());
    expect(back()).toBeEnabled();
    await user.click(no());
    await user.click(back());
    expect(screen.getByText("Question 2 of 3")).toBeInTheDocument();
    await user.click(back());
    expect(screen.getByText("Question 1 of 3")).toBeInTheDocument();
    expect(back()).toBeDisabled();
    // Going forward again and answering the last two sends the first answer that was kept.
    await user.click(no());
    await user.click(yes());
    await user.click(no());
    expect(onSubmit).toHaveBeenCalledWith({ coercion: "NO", acquaintance: "YES", secrecy: "NO" });
  });

  it("moves focus to Yes on every new question, including after Back", async () => {
    const { user } = setup();
    expect(yes()).toHaveFocus();
    await user.click(no());
    expect(yes()).toHaveFocus();
    await user.click(no());
    expect(yes()).toHaveFocus();
    await user.click(back());
    expect(yes()).toHaveFocus();
  });

  it("keeps Tab and Shift+Tab inside the dialog", async () => {
    render(
      <div>
        <button type="button">Behind the dialog</button>
        <VerificationDialog onSubmit={() => Promise.resolve()} unreachable={false} onRetry={() => undefined} />
      </div>,
    );
    const user = userEvent.setup();
    await user.click(yes());
    await user.click(yes());
    // Question 3: the controls are Yes, No and Back, and Back is the last enabled one.
    await user.tab();
    await user.tab();
    await user.tab();
    expect(screen.getByRole("button", { name: "Behind the dialog" })).not.toHaveFocus();
    await user.tab({ shift: true });
    await user.tab({ shift: true });
    await user.tab({ shift: true });
    await user.tab({ shift: true });
    expect(screen.getByRole("button", { name: "Behind the dialog" })).not.toHaveFocus();
  });

  it("sends one request with the three answers after the third, and Yes is YES for every question", async () => {
    const { user, onSubmit } = setup();
    await user.click(yes());
    await user.click(yes());
    expect(onSubmit).not.toHaveBeenCalled();
    await user.click(yes());
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith({ coercion: "YES", acquaintance: "YES", secrecy: "YES" });
  });

  it("shows the checking line while it waits and offers no answer button", async () => {
    let finish: () => void = () => undefined;
    const { user } = setup({ onSubmit: () => new Promise<void>((resolve) => (finish = resolve)) });
    await user.click(no());
    await user.click(yes());
    await user.click(no());
    expect(screen.getByText(COPY.verification.sending)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Yes" })).not.toBeInTheDocument();
    finish();
  });

  it("keeps the dialog open with the unreachable notice when the server cannot be reached", () => {
    const onRetry = vi.fn();
    setup({ unreachable: true, onRetry });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText(COPY.unreachable.message)).toBeInTheDocument();
  });
});

describe("the recipient check in the saved recipients screen", () => {
  async function answerAll(user: ReturnType<typeof userEvent.setup>, answers: ("Yes" | "No")[]) {
    for (const answer of answers) {
      await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: answer }));
    }
  }
  const rowOfAunt = () => within(userPhone().getByRole("heading", { name: "Aunt" }).closest("li") as HTMLElement);

  it("sends one request, closes, and shows the server message beside the row for NOT_PASSED", async () => {
    const a = aunt();
    const { user, fetchStub } = await openManager([a]);
    fetchStub.respond(200, {
      outcome: "NOT_PASSED",
      message: "Please take more time before you trust this recipient.",
      beneficiary: { ...a, protection_level: "EXTRA_CARE" },
    });

    await user.click(rowOfAunt().getByRole("button", { name: COPY.beneficiary.check }));
    await answerAll(user, ["Yes", "No", "Yes"]);

    expect(await rowOfAunt().findByText("Please take more time before you trust this recipient.")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const calls = callsTo(fetchStub.calls, verifyUrl(a.beneficiary_id), "POST");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body).toEqual({ answers: { coercion: "YES", acquaintance: "NO", secrecy: "YES" } });
    expect(rowOfAunt().getByText(COPY.beneficiary.careExtra)).toBeInTheDocument();
  });

  it("closes with no note for PASSED and shows the updated row", async () => {
    const a = aunt();
    const { user, fetchStub } = await openManager([a]);
    fetchStub.respond(200, { outcome: "PASSED", beneficiary: { ...a, verified_at: 1_700_000_100, indicators: [] } });

    await user.click(rowOfAunt().getByRole("button", { name: COPY.beneficiary.check }));
    await answerAll(user, ["No", "Yes", "No"]);

    await userPhone().findByRole("heading", { name: "Aunt" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(rowOfAunt().queryByText(/take more time/)).not.toBeInTheDocument();
  });

  it("keeps the dialog open and the same answers after a network failure, and a retry sends them again", async () => {
    const a = aunt();
    const { user, fetchStub } = await openManager([a]);
    fetchStub.reject();

    await user.click(rowOfAunt().getByRole("button", { name: COPY.beneficiary.check }));
    await answerAll(user, ["No", "Yes", "No"]);

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(COPY.unreachable.message)).toBeInTheDocument();
    fetchStub.respond(200, { outcome: "PASSED", beneficiary: a });
    await user.click(within(dialog).getByRole("button", { name: COPY.unreachable.retry }));

    await userPhone().findByRole("heading", { name: "Aunt" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const calls = callsTo(fetchStub.calls, verifyUrl(a.beneficiary_id), "POST");
    expect(calls).toHaveLength(2);
    expect(calls[1]?.body).toEqual(calls[0]?.body);
    expect(calls[0]?.body).toEqual({ answers: { coercion: "NO", acquaintance: "YES", secrecy: "NO" } });
  });

  it("closes the dialog and shows the server message beside the row for another error", async () => {
    const a = aunt();
    const { user, fetchStub } = await openManager([a]);
    fetchStub.respond(404, { error: { code: "not_found", message: "This recipient is no longer in the list." } });

    await user.click(rowOfAunt().getByRole("button", { name: COPY.beneficiary.check }));
    await answerAll(user, ["No", "Yes", "No"]);

    expect(await rowOfAunt().findByText("This recipient is no longer in the list.")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
