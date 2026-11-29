/**
 * The English text of every string a person can read. English is the default
 * language and the reference for the others: `copy.hi.ts` and any later language
 * must have exactly these keys (a test checks it). `copy.ts` reads the current
 * language's dictionary through `COPY`.
 *
 * The wording follows `.kiro/steering/anti-panic-ux.md`: calm, plain English
 * at a 6th-grade level. The 15-minute lock is a protective pause, never an
 * accusation, and nothing here uses technical jargon or alarming phrases.
 *
 * Exact wording that the requirements fix, such as the button labels, the three
 * questions and the unreachable message, is kept character for character.
 */
export const EN = {
  app: {
    title: "RukPay",
    tagline: "Pause before you pay.",
    userPhoneLabel: "Your phone",
    guardianPhoneLabel: "Family guardian's phone",
  },

  presetBar: {
    heading: "Try a payment",
    groupLabel: "Choose a payment to try",
    safeLabel: "Safe daily payment",
    mediumLabel: "Medium-risk unusual transfer",
    highLabel: "High-risk panic transfer",
    safePayee: "Local store",
    mediumPayee: "New contact",
    highPayee: "New account",
    safeTime: "6:30 PM",
    mediumTime: "3:15 PM",
    highTime: "11:45 PM",
    checking: "Checking this payment…",
  },

  /** The payer's phone. `status` is keyed by the screen name from `lib/screens.ts`. */
  userPanel: {
    payingLabel: "Paying",
    amountLabel: "Amount",
    prompt: "Choose a payment above to see how RukPay keeps it safe.",
    status: {
      PROMPT: "Ready when you are",
      SENT: "Payment sent",
      CHECKING: "A few quick questions first",
      CONTINUE: "Checks complete",
      LOCKED: "Your money is safe in the vault",
      RELEASED: "Payment approved by your family",
      CANCELLED: "Payment cancelled",
      RECONFIRM: "One last check",
      DONE: "Payment confirmed",
    },
    sentMessage: "Your payment has been sent. Nothing looked unusual.",
    continueMessage: "Your checks look fine.",
    continueButton: "Continue payment",
    releasedMessage: "Your family guardian approved this payment. It is on its way.",
    reconfirmMessage:
      "The 15-minute safety pause is over. Take a moment to think. Do you still want to make this payment?",
    reconfirmYes: "Yes, this is my payment",
    reconfirmCancel: "Cancel and keep my money",
    doneMessage: "Thank you. Your payment is confirmed and on its way.",
    blockHint: "If something feels wrong, you can stop this payment at any time.",
    blockButton: "Block & Report (1930)",
  },

  /** The three questions are the exact wording from the steering document. */
  realityCheck: {
    title: "Quick safety check",
    intro: "Take a breath. There is no rush. We will ask one question at a time.",
    questions: [
      "Are you currently on a phone or video call with someone claiming to be from Police, CBI, Customs, RBI, or your Bank?",
      "Did the caller ask you NOT to tell your family or bank staff about this transfer?",
      "Have you independently verified this person or bill without using a phone number they just sent you?",
    ],
    yes: "Yes",
    no: "No",
    back: "Back",
    sending: "Checking your answers…",
    earlierAnswer: "Your earlier answer:",
    progress: "Question",
    of: "of",
  },

  vaultCard: {
    title: "Safety pause is on",
    pauseMessage: "We're holding this safely for 15 minutes so you have space to verify.",
    verifyHint: "Hang up, then call a family member or your bank on a number you already know.",
    timeLeft: "Time left",
    minute: "minute",
    minutes: "minutes",
    second: "second",
    seconds: "seconds",
    and: "and",
    fastForward: "Demo: skip the wait",
  },

  guardianPanel: {
    idle: "Nothing needs your attention right now.",
    alertTitle: "Please check in with your family member",
    alertIntro: "A payment is on a 15-minute safety pause. Call them before you decide.",
    payingLabel: "Paying",
    amountLabel: "Amount",
    approve: "I Spoke With Them — Safe to Approve",
    veto: "Block & Report Scam (1930)",
    confirmQuestion: "Are you sure you spoke with them directly?",
    confirmYes: "Yes, approve",
    confirmBack: "Go back",
    approvedTitle: "Payment approved",
    approvedBody: "The payment is on its way.",
    refresh: "Refresh",
  },

  evidence: {
    title: "This payment was stopped",
    cancelled: "This transfer has been permanently cancelled. No money has left the account.",
    summaryHeading: "Summary you can share",
    summaryMissing: "The summary is not ready yet. You can still call 1930.",
    reportHeading: "Report it",
    helplineLead: "Call the National Cybercrime Helpline:",
    helplineNumber: "1930",
    helplineLabel: "Call 1930, the National Cybercrime Helpline",
    websiteLead: "Or report online:",
    websiteName: "cybercrime.gov.in",
    websiteLabel: "Open cybercrime.gov.in in a new tab",
    copyButton: "Copy summary",
    copied: "Summary copied.",
  },

  unreachable: {
    message: "We can't reach RukPay right now. Your money has not moved. Please try again.",
    retry: "Try again",
  },

  /** Keys match the `kind` of a notice in the simulator state. */
  notices: {
    BAD_REQUEST: "Something about that request did not look right. Please try again.",
    LINK_INVALID: "This approval link is no longer valid. Please refresh to see the latest.",
    ALREADY_ACTED: "Someone already acted on this payment.",
    COPY_FAILED: "Please select the text above and copy it by hand.",
  },

  common: {
    working: "One moment…",
  },
  /**
   * The score's explanation. The reasons themselves come from the server and
   * are not kept here. The points text is built by `pointsText` and
   * `totalText` below from `point` and `points`.
   */
  explanation: {
    heading: "Why RukPay looked closer",
    guardianHeading: "What RukPay noticed",
    empty: "Nothing about this payment asked for extra care.",
    total: "Total",
    point: "point",
    points: "points",
  },

  /**
   * The one sentence that says the new screens are a simulation. The custom
   * payment screen and the saved recipients screen both show it, in every state,
   * with no way to close it (Requirement 25.5).
   */
  simulationNotice: "This is a simulation of how RukPay treats payments. No real payment is made, held or cancelled.",

  /** The three screens of the payer's phone. `groupLabel` names the navigation. */
  phoneNav: {
    groupLabel: "Phone screens",
    pay: "Pay",
    custom: "Custom payment",
    saved: "Saved recipients",
  },

  /**
   * The custom payment screen. No label, hint or placeholder here asks for a
   * code, a password or a raw bank detail: the person picks a recipient from a
   * list and never types one (Requirements 5.10 and 6.7). Each story text says
   * "simulation" and says nothing about a payment being approved, held or
   * cancelled (Requirement 7.7).
   */
  scenario: {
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
    digitalText:
      "A caller says they are from the police and wants a payment right now. This simulation shows how RukPay treats it.",
    courierText:
      "A message says a parcel is stuck at customs until a fee is paid. This simulation shows how RukPay treats it.",
    kycText:
      "A message says your KYC check has expired and asks for a small fee. This simulation shows how RukPay treats it.",
    // The names of the four demo contacts. Plain names only, with no digits and no "@".
    contactShop: "Neighbourhood shop",
    contactFriend: "Family friend",
    contactNew: "New contact",
    contactFresh: "Just added contact",
  },
  /**
   * The saved recipients screen. Trust and care show as plain words, never as
   * the codes the server sends. The history and indicator sentences are the
   * ones Requirements 19.8 and 21.15 ask for.
   */
  beneficiary: {
    heading: "Saved recipients",
    sharedNote: "This list is shared demo data. Anyone using this demo can see it.",
    nicknamePrompt: "Please use a nickname, not a full name.",
    addHeading: "Add a recipient",
    labelLabel: "Nickname",
    kindLegend: "What do you have for them?",
    kindAccount: "Account",
    kindUpi: "UPI",
    kindPhone: "Phone",
    idLabelAccount: "Account number",
    idLabelUpi: "UPI id",
    idLabelPhone: "Phone number",
    idHint: "RukPay hides most of it before sending, and does not keep what you type.",
    lateNightLabel: "It is late at night right now",
    unknownCallLabel: "I am on a call with someone I do not know",
    switchesHint: "These switches also apply when you choose Trust this recipient.",
    add: "Add recipient",
    notMasked: "That detail could not be hidden. Please check it and try again.",
    pressureAdded: "RukPay will wait longer before it can trust this recipient.",
    empty: "No recipients yet. Add one above.",
    loading: "Loading saved recipients…",
    trustNew: "Not trusted yet",
    trustTrusted: "Trusted",
    careExtra: "Extra care is on",
    careStandard: "Standard care",
    check: "Check this recipient",
    trust: "Trust this recipient",
    removeTrust: "Remove trust",
    keepCare: "Keep extra care",
    rename: "Rename",
    remove: "Remove",
    showHistory: "Show history",
    hideHistory: "Hide history",
    save: "Save",
    cancel: "Cancel",
    confirmRemove: "Yes, remove",
    removeNote: "The recipient and its history will be removed from the shared list.",
    renameLabel: "New nickname",
    historyHeading: "History",
    historyEmpty: "Nothing has happened with this recipient yet.",
    // Time words. `agoText` builds "2 hours ago" and "3 days ago" from them.
    lessThanHour: "less than 1 hour",
    hour: "hour",
    hours: "hours",
    day: "day",
    days: "days",
    ago: "ago",
    added: "Added",
    // One sentence for each Risk_Indicator. ADDED_RECENTLY is built by `addedText`.
    indicatorUnderPressure: "It was added in a hurry, or the checks were not passed.",
    indicatorNotVerified: "It has not been checked yet.",
    indicatorWaiting: "RukPay is still waiting before it can be trusted.",
    indicatorFirstPaymentLarge: "The first payment was large.",
    indicatorExtraCare: "Extra care is on.",
    // One phrase for each kind of history entry.
    historyAdded: "Added to your list",
    historyVerified: "Checked and passed",
    historyNotPassed: "Checked, and extra care kept",
    historyTrusted: "Marked as trusted",
    historyTrustRemoved: "Trust removed",
    historyRaised: "Extra care turned on",
    historyLowered: "Extra care turned down",
    historyRenamed: "Renamed",
    historyPayment: "Payment simulated",
  },
  /** The three questions about a new recipient. The wording is fixed by Requirement 17.8. */
  verification: {
    title: "Check this recipient",
    intro: "Take your time. There is no rush.",
    questions: [
      "Did someone on a phone or video call ask you to add this person?",
      "Do you know this person, and have you spoken to them on a number you already had?",
      "Did anyone ask you to keep this person a secret from your family or bank?",
    ],
    yes: "Yes",
    no: "No",
    back: "Back",
    sending: "Checking your answers…",
    progress: "Question",
    of: "of",
  },
  /** The controls for the Simple view: bigger text, one phone at a time and read-aloud. */
  viewControls: {
    groupLabel: "Viewing options",
    languageGroup: "Language",
    simple: "Simple view",
    sizeGroup: "Text size",
    sizeLarge: "Large text",
    sizeLarger: "Largest text",
    readAloud: "Read aloud",
    listen: "Listen",
    phoneGroup: "Choose a phone",
    skipLink: "Skip to the main content",
  },
  /**
   * The server's own sentences, by the stable code it sends next to each one.
   * In English the page shows the sentence as received, so these are used to
   * check that the Hindi has a slot for every code, and a test in the Go
   * packages checks that each English line here is the sentence the server
   * writes. `{reasons}` marks the gap that the parts of a reason fill.
   */
  serverText: {
    and: "and",
    reasonShape: {
      instant_pass: "All clear. This payment looks like your usual kind of payment, so it can go ahead.",
      check_passed: "Thank you. Those answers look calm and clear, so this payment can go ahead.",
      approved: "Thank you. Your family guardian has confirmed this payment, so it can go ahead.",
      vetoed:
        "This payment has been cancelled and your money stays where it is. If someone pressured you to pay, you can call the National Cybercrime Helpline on 1930.",
      expired:
        "The 15-minute pause has finished. Please take a calm moment and confirm that you still want this payment to go ahead.",
      reconfirmed: "Thank you for confirming. This payment can go ahead.",
      reality_check:
        "Let's take a quick moment. Because of {reasons}, please answer three short safety questions before this payment goes ahead.",
      locked:
        "Take a breath. Because of {reasons}, RukPay has placed a 15-minute safety pause on this payment so you have space to verify.",
      locked_from_check:
        "Take a breath. Because {reasons}, RukPay has placed a 15-minute safety pause on this payment so you have space to verify.",
    },
    reasonPart: {
      large_amount: "a large amount",
      new_recipient: "a brand-new recipient",
      fairly_new_recipient: "a fairly new recipient",
      late_hour: "the late hour",
      unknown_call: "an active unknown call",
      quick_retries: "several quick retries",
      unusual_details: "a few unusual details",
      answer_on_call: "you are on a call with someone claiming to be an official",
      answer_secret: "you were asked to keep this payment secret",
      answer_not_checked: "this payment has not been checked independently yet",
      velocity: "several payments in a short time",
      daily: "many payments in one day",
      repeat: "repeated payments to the same recipient",
      deviation: "an amount well above your recent payments",
      care: "a recipient who needs extra care",
      pattern: "small payments followed by a large one",
    },
    explanation: {
      amount_mid: "This payment is bigger than a small everyday purchase.",
      amount_high: "This is a large payment.",
      amount_top: "This is a very large payment.",
      age_new: "The recipient was added less than a day ago.",
      age_recent: "The recipient was added in the last few days.",
      late_night: "The payment is being made late at night.",
      unknown_call: "A call from someone you do not know is going on.",
      retries_mid: "The payment has been tried a couple of times in a row.",
      retries_high: "The payment has been tried several times in a row.",
      velocity_low: "Several payments were made in the last few minutes.",
      velocity_mid: "Many payments were made in the last few minutes.",
      velocity_high: "A lot of payments were made in the last few minutes.",
      daily_low: "There have been quite a few payments in the last day.",
      daily_high: "There have been a lot of payments in the last day.",
      repeat_low: "A few payments went to this same recipient in the last hour.",
      repeat_high: "Many payments went to this same recipient in the last hour.",
      deviation_mid: "This payment is much larger than your recent ones.",
      deviation_high: "This payment is far larger than your recent ones.",
      behaviour_cap: "The extra points from recent activity have an upper limit.",
      score_cap: "The total cannot go above its upper limit.",
      care_list: "This recipient is on your extra-care list.",
      care_new: "This recipient is new or has not been checked yet.",
      pattern_test_then_large: "Several small payments to this recipient were followed by a large one.",
    },
  },
} as const;
