import { cleanup, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { COPY } from "../lib/copy";
import { guardianPhone, HIGH_BUTTON, locked, presetButton, renderApp, userPhone } from "../test/appHarness";

const nav = () => userPhone().getByRole("navigation", { name: COPY.phoneNav.groupLabel });
const choices = () => within(nav()).getAllByRole("button");
const choice = (name: string) => within(nav()).getByRole("button", { name });
const current = () => choices().filter((b) => b.getAttribute("aria-current") === "page");

describe("the phone navigation", () => {
  it("has exactly three choices, in order, and Pay is selected at the start", () => {
    renderApp();
    expect(choices().map((b) => b.textContent)).toEqual(["Pay", "Custom payment", "Saved recipients"]);
    expect(current()).toHaveLength(1);
    expect(current()[0]).toHaveTextContent("Pay");
  });

  it("selects Pay again after a reload", async () => {
    const { user, fetchStub } = renderApp();
    fetchStub.respond(200, []);
    await user.click(choice("Saved recipients"));
    expect(current()[0]).toHaveTextContent("Saved recipients");

    cleanup();
    renderApp();
    expect(current()).toHaveLength(1);
    expect(current()[0]).toHaveTextContent("Pay");
  });

  it("marks the selected choice with more than colour: aria-current, bold text and a check icon", async () => {
    const { user, fetchStub } = renderApp();
    fetchStub.respond(200, []);
    await user.click(choice("Saved recipients"));
    const selected = choice("Saved recipients");
    expect(selected).toHaveAttribute("aria-current", "page");
    expect(selected.className).toContain("font-bold");
    expect(selected.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(choice("Pay").querySelector("svg")).toBeNull();
  });

  it("sizes every choice for a fingertip and spaces them 12 pixels apart", () => {
    renderApp();
    for (const button of choices()) expect(button.className).toContain("min-h-12");
    expect(nav().querySelector("ul")?.className).toContain("gap-3");
    expect(nav().querySelector("ul")?.className).toContain("grid-cols-3");
  });

  it("changes no address, history, storage or cookie when the screen changes", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const cookie = vi.spyOn(Document.prototype, "cookie", "set");
    const push = vi.spyOn(window.history, "pushState");
    const replace = vi.spyOn(window.history, "replaceState");
    const address = window.location.href;
    const { user, fetchStub } = renderApp();
    fetchStub.respond(200, []).respond(200, []);

    await user.click(choice("Custom payment"));
    await user.click(choice("Saved recipients"));
    await user.click(choice("Pay"));

    expect(window.location.href).toBe(address);
    expect(push).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
    expect(cookie).not.toHaveBeenCalled();
    expect(localStorage.length + sessionStorage.length).toBe(0);
    expect(document.cookie).toBe("");
  });

  it("leaves the vault, the countdown and the guardian panel as they were", async () => {
    const { user, fetchStub } = renderApp();
    fetchStub.respond(200, locked());
    await user.click(presetButton(HIGH_BUTTON));
    await userPhone().findByRole("timer");
    const approve = await guardianPhone().findByRole("button", { name: "I Spoke With Them — Safe to Approve" });
    const guardianBefore = guardianPhone().getByRole("button", { name: "I Spoke With Them — Safe to Approve" }).closest("section")?.innerHTML;
    fetchStub.respond(200, []);

    await user.click(choice("Saved recipients"));
    expect(userPhone().queryByRole("timer")).not.toBeInTheDocument();
    expect(guardianPhone().getByRole("button", { name: "I Spoke With Them — Safe to Approve" })).toBe(approve);
    await user.click(choice("Pay"));

    expect(userPhone().getByRole("timer")).toBeInTheDocument();
    expect(approve.closest("section")?.innerHTML).toBe(guardianBefore);
    // Only the list of recipients was asked for. No payment request went out again.
    expect(fetchStub.calls.filter((c) => c.url.endsWith("/transactions/evaluate"))).toHaveLength(1);
  });

  it("keeps the payer phone before the guardian phone on every screen", async () => {
    const { user, fetchStub } = renderApp();
    fetchStub.respond(200, []);
    const payer = () => screen.getByRole("region", { name: COPY.app.userPhoneLabel });
    const guardian = () => screen.getByRole("region", { name: COPY.app.guardianPhoneLabel });
    const before = () => payer().compareDocumentPosition(guardian()) & Node.DOCUMENT_POSITION_FOLLOWING;

    expect(before()).toBeTruthy();
    await user.click(choice("Custom payment"));
    expect(before()).toBeTruthy();
    await user.click(choice("Saved recipients"));
    expect(before()).toBeTruthy();
  });
});
