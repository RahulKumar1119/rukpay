import { describe, expect, it } from "vitest";

import { avoidWordsIn } from "../test/avoidWords";
import { longestSentenceWords, wordsOf } from "../test/readability";
import { ALL_COPY, COPY, NEW_COPY_GROUPS } from "./copy";

/**
 * The strings of the custom payment screen. The calm-copy rules for them are
 * checked by `copy.new.pbt.test.ts` through NEW_COPY_GROUPS. This file pins the
 * texts of the design's copy table and the rules that belong to this screen
 * alone: no credential word, an example in each placeholder, and a story text
 * that says it is a simulation and claims no outcome.
 */
const { scenario } = COPY;

const CREDENTIAL_WORDS = /\b(otp|pin|password|passcode|cvv)\b|account number|upi id|phone number/i;

describe("the custom payment copy", () => {
  it("is in NEW_COPY_GROUPS and in ALL_COPY, so the shared copy rules cover it", () => {
    expect(NEW_COPY_GROUPS).toContain("scenario");
    for (const text of Object.values(scenario)) expect(ALL_COPY, text).toContain(text);
  });

  it("holds the texts of the design's copy table", () => {
    expect(scenario).toMatchObject({
      intro: "Fill in a payment and see how RukPay would treat it.",
      amountLabel: "Amount in rupees",
      hoursLabel: "Hours since the recipient was added",
      retriesLabel: "Quick retries so far",
      amountPlaceholder: "For example 18000…",
      hoursPlaceholder: "For example 6…",
      retriesPlaceholder: "For example 0…",
      lateNightLabel: "It is late at night",
      unknownCallLabel: "I am on a call with someone I do not know",
      recipientLegend: "Who is the payment for?",
      demoGroup: "Demo contacts",
      savedGroup: "Saved recipients",
      loadingSaved: "Loading saved recipients…",
      savedLoadFailed: "Saved recipients cannot be shown right now. You can still use the demo contacts above.",
      savedEmpty: "No recipients are saved yet.",
      savedAge: "This age comes from the saved recipient.",
      noRecipient: "No recipient chosen",
      timeNight: "Late at night",
      timeDay: "During the day",
      simulate: "Simulate",
      checking: "Checking this payment…",
      fraudHeading: "Try a well-known story",
      amountError: "Please enter a whole number of 1 or more.",
      hoursError: "Please enter a whole number of 0 or more.",
      retriesError: "Please enter a whole number of 0 or more.",
      digitalLabel: "Digital arrest call",
      courierLabel: "Courier and customs demand",
      kycLabel: "KYC expiry notice",
      digitalText: "A caller says they are from the police and wants a payment right now. This simulation shows how RukPay treats it.",
      courierText: "A message says a parcel is stuck at customs until a fee is paid. This simulation shows how RukPay treats it.",
      kycText: "A message says your KYC check has expired and asks for a small fee. This simulation shows how RukPay treats it.",
    });
  });

  it("matches the busy line of the Preset bar, so both show the same words", () => {
    expect(scenario.checking).toBe(COPY.presetBar.checking);
  });

  it("asks for no code, password, account number, UPI id or phone number in any label, hint or placeholder", () => {
    for (const [key, text] of Object.entries(scenario)) expect(text, key).not.toMatch(CREDENTIAL_WORDS);
  });

  it("gives each placeholder an example and ends it with an ellipsis", () => {
    for (const text of [scenario.amountPlaceholder, scenario.hoursPlaceholder, scenario.retriesPlaceholder]) {
      expect(text).toMatch(/^For example [0-9]+…$/);
    }
  });

  it("says in each number message that a whole number is needed and gives the lowest value", () => {
    for (const text of [scenario.amountError, scenario.hoursError, scenario.retriesError]) expect(text).toMatch(/whole number/);
    expect(scenario.amountError).toMatch(/\b1 or more\b/);
    expect(scenario.hoursError).toMatch(/\b0 or more\b/);
    expect(scenario.retriesError).toMatch(/\b0 or more\b/);
  });

  it("keeps the two messages under the second recipient heading short, and calm, with no status code", () => {
    for (const text of [scenario.savedLoadFailed, scenario.savedEmpty]) {
      expect(wordsOf(text).length).toBeLessThanOrEqual(20);
      expect(avoidWordsIn(text)).toEqual([]);
      expect(text).not.toMatch(/\b[0-9]{3}\b/);
    }
    expect(scenario.savedLoadFailed).toMatch(/cannot be shown right now/);
    expect(scenario.savedLoadFailed).toMatch(/demo contacts/);
    expect(scenario.savedEmpty).toMatch(/no recipients are saved yet/i);
  });

  it("describes each story as a simulation, in at most 2 sentences and 30 words, and never says a payment was approved, held, blocked or cancelled", () => {
    for (const text of [scenario.digitalText, scenario.courierText, scenario.kycText]) {
      expect(text).toMatch(/simulation|simulated/i);
      expect(wordsOf(text).length).toBeLessThanOrEqual(30);
      expect(text.split(/[.!?]\s+/).filter(Boolean).length).toBeLessThanOrEqual(2);
      expect(longestSentenceWords(text)).toBeLessThanOrEqual(20);
      expect(text).not.toMatch(/approv|held|hold|block|cancel/i);
      expect(avoidWordsIn(text)).toEqual([]);
    }
  });

  it("has four plain demo contact names with no digit and no @", () => {
    const names = [scenario.contactShop, scenario.contactFriend, scenario.contactNew, scenario.contactFresh];
    expect(new Set(names).size).toBe(4);
    for (const name of names) {
      expect(name.length).toBeLessThanOrEqual(40);
      expect(name).not.toMatch(/[0-9@]/);
      expect(avoidWordsIn(name)).toEqual([]);
    }
  });
});
