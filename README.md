# RukPay (रुक-पे): Pause Before You Pay

[![CodeQL](https://github.com/RahulKumar1119/rukpay/actions/workflows/codeql.yml/badge.svg)](https://github.com/RahulKumar1119/rukpay/actions/workflows/codeql.yml)
[![CI](https://github.com/RahulKumar1119/rukpay/actions/workflows/ci.yml/badge.svg)](https://github.com/RahulKumar1119/rukpay/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Anti-panic behavioral payment firewall combining scam-stress detection, 15-minute cooling-off locks, and family co-approval. Built for Kiroween 2026.

> **Project status:** the app works end to end on your machine. The backend has the behavioral risk engine, the vault store (in-memory and DynamoDB), the cooling-off vault rules, the guardian flow and the HTTP API, with a local server and a Lambda entry point. The React front end shows the payer's phone and the family guardian's phone side by side, with three one-click presets. Roadmap phase 1 is built: every simulated score comes with an explanation (issue #2), the engine adds capped points from the payer's recent payments (issue #4), saved recipients have trust rules, an API and a screen (issue #5), and a custom payment screen with three named fraud stories lets a visitor try their own payment (issue #3). A one-command AWS deploy (`infra/deploy.sh` and a SAM template) is written and checked offline, but it has not been run against a real AWS account, and nothing is deployed yet. See [Status](#status) and [Risk intelligence](#risk-intelligence-roadmap-phase-1).

## The problem

In a "digital arrest" scam, a caller poses as police, CBI, customs or the bank and keeps the victim on the phone, frightened and rushed, until they transfer money. Bank warnings do not help in that moment. Flashing red banners and technical wording add to the panic, and the scammer simply tells the victim to ignore them.

RukPay does not try to out-shout the scammer. It slows the room down:

1. It scores each payment on a few signals that scams tend to share.
2. Low-risk payments go through with no friction.
3. Medium-risk payments get three calm questions first.
4. High-risk payments are held in a 15-minute protective pause, and a trusted family member is asked to approve or block them.

## How it works

### 1. Score the payment

The risk engine reads five signals and adds up points. The score is capped at 100.

| Signal | Condition | Points |
|---|---|---|
| `amount_inr` | below ₹2,000 | 0 |
| | ₹2,000 to ₹9,999 | 10 |
| | ₹10,000 to ₹24,999 | 20 |
| | ₹25,000 or more | 35 |
| `beneficiary_age_hours` | below 24 hours | 25 |
| | 24 to 71 hours | 10 |
| | 72 hours or more | 0 |
| `is_late_night` | true | 10 |
| `active_unknown_call` | true | 20 |
| `rapid_retry_count` | 0 or 1 | 0 |
| | 2 | 5 |
| | 3 or more | 10 |

The same signals always give the same score. The engine uses no clock, randomness or outside state.

### 2. Pick the first state

| Risk score | State | What happens |
|---|---|---|
| below 40 | `INSTANT_PASS` | The payment settles at once. |
| 40 to 74 | `REALITY_CHECK` | The user answers three calm questions first. |
| 75 or more | `LOCKED_15M` | The money is held for 900 seconds and a guardian is alerted. |

Three more states complete the vault life cycle: `GUARDIAN_APPROVED`, `VETOED` and `EXPIRED`. The rules for moving between states are in the `vault` package.

### 3. Demo presets

The front end has one button for each. There is no login.

| Button | Signals | Score | State |
|---|---|---|---|
| Safe daily payment | ₹450 to a known contact, daytime, no call | 0 | `INSTANT_PASS` |
| Medium-risk unusual transfer | ₹18,000 to a new contact, daytime, no call | 45 | `REALITY_CHECK` |
| High-risk panic transfer | ₹85,000 to a brand-new account at 11:45 PM during an unknown call | 90 | `LOCKED_15M` |

### 4. Guarantees the tests enforce

- A payment of ₹25,000 or more, to a beneficiary under 24 hours old, during an unknown call, always scores 75 or more and is locked. The lowest possible score for that case is 80.
- A payment below ₹2,000, to a beneficiary 72 hours old or more, in daytime, with no call and at most one retry, always scores below 40 and passes.
- Turning `active_unknown_call` on never lowers the score.

### 5. The reality check and the guardian

The reality check is built in the `vault` package, and the approve and block actions in the `guardian` package. The front end shows them as a dialog on the payer's phone and an alert on the guardian's phone.

The three reality-check questions are:

1. Are you on a call with someone claiming to be Police, CBI, Customs, RBI or your bank?
2. Did the caller ask you not to tell your family or bank staff?
3. Have you checked this person or bill without using a phone number they just sent you?

A "yes" to the first two, or a "no" to the third, locks the payment for 900 seconds. Three calm answers settle the vault and leave it in `REALITY_CHECK`. When a payment is locked, the guardian's phone shows a plain-language reason and two actions: **I Spoke With Them — Safe to Approve** (with a second confirmation tap) and **Block & Report Scam (1930)**, which cancels the transfer and shows India's National Cybercrime Helpline details.

### 6. The two phones

The front end puts the payer's phone on the left and the guardian's phone on the right, so one screen shows the whole flow. Below 1024 pixels the phones stack.

- **Live updates.** Both phones follow the same vault through the event stream. If the stream fails, they poll every two seconds, and they stop when the vault can no longer change.
- **Calm wording.** All text is in one file, `frontend/src/lib/copy.ts`, and a test checks it against a list of banned jargon and alarming phrases. The lock is always called a protective pause.
- **Nothing is kept.** The front end writes nothing to storage, cookies, the address bar or the console. It holds only masked identifiers, and it holds the guardian token in memory only.
- **Readable and easy to tap.** Every control is at least 48 by 48 pixels with 12 pixels between neighbours, and text is at least 16 pixels. Text reaches a 7:1 contrast ratio, with one exception: white on the red Block & Report buttons is 4.8:1, so those labels are large and bold. The steering colors `#92400E` on amber and white on teal `#0F766E` fall short of 7:1, so the text uses `#78350F` and a darker teal panel instead. The ratios are written beside the colors in `frontend/tailwind.config.ts`.

## Risk intelligence (roadmap phase 1)

RukPay simulates payment decisions and makes, holds or cancels no real payment. Every score, approval, hold and cancellation in this section is simulated, and none of them is a bank outcome. The work is tracked in [issue #1](https://github.com/RahulKumar1119/rukpay/issues/1) and its sub-issues [#2](https://github.com/RahulKumar1119/rukpay/issues/2), [#3](https://github.com/RahulKumar1119/rukpay/issues/3), [#4](https://github.com/RahulKumar1119/rukpay/issues/4) and [#5](https://github.com/RahulKumar1119/rukpay/issues/5). The plan is in [`risk-intelligence`](.kiro/specs/risk-intelligence).

### Explained simulated scores (issue #2, built)

Each simulated score comes with a list of the signals that added points. Each line holds a signal, its points and one calm sentence. The points add up to the simulated score, and a cap that trims the total shows as its own negative line. The simulated evaluation stores the list on the vault and never recomputes it, so every later simulated state change keeps the same explanation.

The vault view returns the list as an optional `explanation` field, so old clients and old records still work. The field is missing for a vault made before the feature and is `[]` for a simulated score of 0.

The payer's phone shows a "Why RukPay looked closer" card with every line and a total. The guardian's phone shows the three largest lines under "What RukPay noticed" while a simulated lock is on. The browser shows each sentence as plain text and each point value as received.

For the High-Risk preset on an empty history, the simulated score is 90 and the explanation is:

```json
"explanation": [
  { "signal": "amount",          "points": 35, "reason": "This is a very large payment.", "code": "amount_top" },
  { "signal": "beneficiary_age", "points": 25, "reason": "The recipient was added less than a day ago.", "code": "age_new" },
  { "signal": "late_night",      "points": 10, "reason": "The payment is being made late at night.", "code": "late_night" },
  { "signal": "unknown_call",    "points": 20, "reason": "A call from someone you do not know is going on.", "code": "unknown_call" }
]
```

### Behaviour from recent payments (issue #4, built)

Each simulated evaluation also reads the payer's recent payments and adds extra points. These points only add, so the simulated baseline score from [step 1](#1-score-the-payment) never drops.

| Signal | What it looks at | Points |
|---|---|---|
| `velocity` | payments in the last 10 minutes | 3 or 4: 5, 5 to 7: 10, 8 or more: 15 |
| `daily_frequency` | payments in the last 24 hours | 10 to 19: 5, 20 or more: 10 |
| `repeat_attempts` | payments to the same recipient in the last hour | 2 or 3: 5, 4 or more: 10 |
| `amount_deviation` | the amount against the largest recent payment, with at least 5 recent payments and an amount of ₹2,000 or more | 3 times or more: 10, 10 times or more: 15 |
| `pattern_test_then_large` | three payments of ₹1,000 or less to one recipient within an hour, then ₹10,000 or more to the same recipient | 15, once |

The behavioural points together are capped at 25 and shown as a `behaviour_cap` line when the cap trims them. The simulated total is capped at 100 and shown as a `score_cap` line. The vault `reason` gains short calm phrases for the behavioural lines, so a simulated hold explains itself in words. Window edges are exact: an event exactly one window old is outside it. Amounts and times are compared without overflow for any 64-bit value.

What the tests enforce:

- With no history, the simulated score equals the baseline score.
- A simulated payment with 75 or more baseline points always scores 75 or more and is locked in the simulation.
- A simulated payment with 0 baseline points scores at most 35 and passes in the simulation.
- The three presets keep their simulated states (`INSTANT_PASS`, `REALITY_CHECK` and `LOCKED_15M`) under any history.

The server records one history event for each simulated evaluation, after the vault is stored. An event holds a time, an amount and a masked recipient reference (or none), and nothing else. Events expire after 7 days, and the engine reads at most the newest 100. If the history cannot be read, the simulated score falls back to the baseline rules. If an event cannot be written, the simulated result does not change.

The demo has one shared payer, so every visitor of one server shares one history. Pressing the presets many times adds behavioural lines to later simulated scores. A restart clears the in-memory history.

### Saved recipients (issue #5, built)
A saved recipient is a nickname and a masked identifier that the payer keeps on a list, so that a simulated payment can name it instead of typing details. The list is shared demo data, and it holds no raw account number, UPI id or phone number.
- **Adding.** A nickname has 1 to 40 characters, no run of five or more digits and no `@`. The identifier must already be masked, and the browser masks it before it sends anything. The list holds at most 50 recipients, and an identifier that is already on it is refused. A new recipient starts as `NEW` with `EXTRA_CARE`. If the person said it was late at night or that they were on a call with a stranger, the recipient gets a pressure flag.
- **The check.** Three calm questions: did someone on a call ask you to add this person, do you know this person on a number you already had, and did anyone ask you to keep this person secret. Only no, yes, no passes. A pass records a verified time. Any other answers set the pressure flag, take trust away and keep extra care on. The server keeps the outcome and never the answers.
- **Trust is earned slowly.** `TRUSTED` needs a passed check, 72 hours since the recipient was added (168 hours when it was added under pressure), and a request that is not made under pressure. A grant moves care to `STANDARD`, unless the same request asks to keep extra care. Removing trust and turning extra care on always work. Standard care needs trust and a calm request. A refusal applies none of the changes in its request and gives one of four fixed calm texts, one for each cause.
- **History.** Each recipient keeps its last 50 events: added, checked, trusted, trust removed, extra care raised or lowered, renamed and payment. An event holds a time, a kind and, for a payment, an amount. The list shows each recipient with up to six plain sentences about why RukPay is careful with it.
- **Naming a recipient in a simulated payment.** `POST /api/v1/transactions/evaluate` takes an optional `beneficiary_id`. The server then uses the recipient's own masked identifier and ignores the request's. The age that the simulation scores is the whole hours since the recipient was added, or the smaller of that and the age in the request. A recipient on extra care adds simulated care points on top of the other points: 10 when it has not been checked or has the pressure flag, and 5 when it has been checked and has no flag. Care points never take anything away, and they stop at 10. Each simulated payment to a named recipient adds one payment event to it. A `beneficiary_id` that is not stored, has expired or has the wrong shape gets a 400 and creates no simulated vault.
- **No lost updates.** Every change carries the version that the server read. If two requests race, one wins and the other gets a 409 `state_conflict` with the current recipient, or a 404 when the winner deleted it.
- **Expiry.** A recipient record expires 30 days after its latest write.
The payer's phone has a Saved recipients screen with an add form, the list and its seven actions (check, trust, remove trust, keep extra care, rename, remove with a second tap, and show history). The identifier field is uncontrolled: its text is read once, the field is cleared, the text is masked, and the raw value never reaches state, the network, storage or the console.
### Custom payment screen and three stories (issue #3, built)
The payer's phone has three screens, chosen with a navigation bar: Pay, Custom payment and Saved recipients. The simulation notice is on the two new screens in every state. On Custom payment the person fills:
- an amount in rupees (a whole number of 1 or more), the hours since the recipient was added and the number of quick retries (whole numbers of 0 or more). Each value stops at 9,007,199,254,740,991, the largest whole number JSON holds exactly. Paste is never blocked, and a wrong value gets a calm message beside its field;
- two switches: late at night, and on a call with someone they do not know;
- a recipient, chosen from four demo contacts or from the saved recipients. Nothing can be typed there, so no raw identifier can be entered.
Pressing Simulate sends one evaluate request, and the simulated result shows on the Pay screen and on the guardian's phone like any preset. Three stories fill the form in one tap and send nothing until Simulate is pressed. On an empty history and no recipient their simulated scores are:
| Story | Values | Simulated score | State |
|---|---|---|---|
| Digital arrest call | ₹60,000, 2 hours, late at night, on a call | 90 | `LOCKED_15M` |
| Courier and customs demand | ₹12,500, 5 hours, 1 retry, on a call | 65 | `REALITY_CHECK` |
| KYC expiry notice | ₹4,999, 3 hours, 2 retries | 40 | `REALITY_CHECK` |
Each story text says "simulation" and says nothing about a real payment being approved, held or cancelled.
## Status

| Area | State |
|---|---|
| Risk engine (`backend/internal/risk`) | Built and tested |
| Vault store: types, interface, mask validation | Built and tested |
| In-memory store (`MemoryStore`) | Built and tested |
| DynamoDB store (`DynamoDBStore`) and `NewFromEnv` factory | Built. Tested against an in-process fake only. Not yet run against real DynamoDB or DynamoDB Local. |
| Table definition (`infra/dynamodb-table.json`) | Written, not deployed. The SAM template creates the same table. |
| Cooling-off vault rules (`backend/internal/vault`) and redaction (`backend/internal/redact`) | Built and tested. Spec: [`cooling-off-vault`](.kiro/specs/cooling-off-vault) |
| Guardian token, approve and veto, evidence summary and event hub (`backend/internal/guardian`) | Built and tested. Same spec. |
| HTTP API (`backend/internal/httpapi`), the local server (`cmd/server`) and the Lambda entry point (`cmd/lambda`) | Built and tested. Same spec. The Lambda function has not been deployed. |
| React front end with the two-phone demo | Built and tested: both phones, the preset bar, the reality-check dialog, the vault card with its countdown, guardian approve and block, the evidence card and the unreachable notice. Walked through once in a real browser against the local server. Not yet deployed. Spec: [`dual-screen-simulator`](.kiro/specs/dual-screen-simulator) |
| Explained scores: `risk.Assess`, the stored `explanation`, the explanation card and the guardian summary | Built and tested. Issue #2. Spec: [`risk-intelligence`](.kiro/specs/risk-intelligence) |
| Behavioural scoring and payment history (`risk`, `vault`, `store`) | Built and tested. Issue #4. Tested against the in-process fake only, not real DynamoDB. |
| Saved recipients: records in both stores, trust rules and service (`backend/internal/beneficiary`), the six `/api/v1/beneficiaries` routes, payments that name a recipient, and the Saved recipients screen | Built and tested. Issue #5. The stores are tested against the in-process fake only, not real DynamoDB. |
| Custom payment screen, three named fraud stories and the phone navigation | Built and tested. Issue #3. Not yet walked through in a real browser. |
| Simple view (bigger text, one phone at a time, optional read-aloud) | Built and tested in jsdom, and measured in headless Chrome at 320 to 1280 pixels. Issue #13, partly: see [Simple view](#simple-view). |
| Languages: English and a Hindi draft, a language switch, and a dictionary per language | Front end built and tested. Issue #12, partly: the Hindi is an unreviewed draft, and the server's own sentences stay in English. See [Languages](#languages). |
| Repo-wide import check (`backend/internal/repocheck`) | Built. No Go file imports SQLite. |
| `infra/deploy.sh` and the SAM template (table, Lambda, Function URL, IAM) and the Amplify front end | Written. Checked offline with stub `aws` and `curl`, `cfn-lint` and a SAM expansion, and by `backend/internal/repocheck/infra_test.go`. Not yet run against real AWS. |

## Architecture

```text
  User phone panel  ───────┐                      ┌───────  Guardian phone panel
  (payment simulator)      │                      │         (approve or block)
                           ▼                      ▼
                    HTTP API (net/http, SSE) ─── built
                           │
         ┌─────────────────┼──────────────────┐
         ▼                 ▼                  ▼
   risk (built)       vault (built)     guardian (built)
   signals, history   cooling-off       co-approval and veto
   → score, reasons   state machine
         │                 │
         │          beneficiary (built)
         │          saved recipients and trust rules
         └───────┬─────────┘
                 ▼
          store (built)
          VaultStore, HistoryStore,
          BeneficiaryStore interfaces
          ┌───────────┴────────────┐
          ▼                        ▼
     MemoryStore              DynamoDBStore
     local and tests          table RukPayVaults
```

The `risk` package imports `store` for the `VaultState` and `Contribution` types. `store` never imports `risk`. `beneficiary` imports `risk`, `store` and `redact`. `vault` uses `risk`, `store`, `redact` and `beneficiary`, and reaches the guardian only through two small interfaces, so it never imports `guardian`. `guardian` imports `vault`, `store` and `redact`. `httpapi` wires them all.

### Tech stack

| Layer | Choice |
|---|---|
| Backend | Go 1.21.1, standard-library `net/http` (no third-party router) |
| Persistence | Amazon DynamoDB, single table. No SQLite. |
| Local and test storage | Thread-safe in-memory store |
| Hosting | AWS Lambda (ARM64, `provided.al2023`) with a Function URL, and the front end on AWS Amplify Hosting, both in `ap-south-1`. `infra/deploy.sh` provisions it. Not deployed yet. |
| Real-time updates | Server-Sent Events, with short polling as a fallback |
| Property-based tests | [`pgregory.net/rapid`](https://pkg.go.dev/pgregory.net/rapid) |
| Front end | React 18 and TypeScript (strict), Vite, Tailwind CSS v3, `lucide-react`. Tests: Vitest, Testing Library, fast-check. |

## Repository layout

```text
rukpay/
├── backend/                     Go module github.com/RahulKumar1119/rukpay/backend
│   ├── cmd/
│   │   ├── server/              Local server, also runs as a Lambda function when AWS_LAMBDA_FUNCTION_NAME is set
│   │   └── lambda/              Lambda entry point
│   └── internal/
│       ├── beneficiary/         Saved recipients: trust rules, check outcome, history, view and service
│       ├── guardian/            Signed guardian token, approve and veto, evidence summary, event hub
│       ├── httpapi/             The twelve routes, CORS, body limit, logging, config, event stream
│       ├── redact/              Removes OTP, PIN and password values from text
│       ├── repocheck/           One test that reads every Go file of the backend and refuses a SQLite import
│       ├── risk/                Risk scoring: Signals, Validate, Score, MapState, Evaluate, and Assess (explanations, history, patterns)
│       ├── store/               VaultStore, HistoryStore, BeneficiaryStore, MemoryStore, DynamoDBStore, mask validation, factory
│       └── vault/               Cooling-off rules: transitions, lazy expiry, reality check, fast-forward, history recording
├── frontend/                    React and Vite app
│   └── src/
│       ├── components/          PhoneFrame, PhoneNav, UserPhonePanel, GuardianPhonePanel, RealityCheckModal,
│       │                        CoolingOffVaultCard, EvidenceCard, PresetBar, UnreachableNotice,
│       │                        ExplanationCard, GuardianSummary, SimulationNotice, ScenarioBuilder,
│       │                        BeneficiaryManager, VerificationDialog
│       ├── lib/                 privacyMasker, copy, api, presets, screens, countdown,
│       │                        simulatorReducer, vaultSync, useSimulator, explanation,
│       │                        scenario, useScenarioForm, useSavedRecipients,
│       │                        beneficiaries, beneficiaryReducer, useBeneficiaries
│       └── test/                Vitest setup, the fetch and EventSource stubs, property-test helpers
├── amplify.yml                  Amplify build settings, used only when the app is connected to GitHub
├── infra/
│   ├── template.yaml            SAM template: table, Lambda (arm64), Function URL, least-privilege IAM, log group
│   ├── deploy.sh                One-command deploy and destroy with the AWS CLI
│   ├── .gitignore               Ignores the build output
│   └── dynamodb-table.json      CloudFormation template for the RukPayVaults table (vaults, payment history and saved recipients share it)
├── .kiro/
│   ├── specs/                   Requirements, design and tasks for each feature
│   ├── steering/                Tech stack, anti-panic UX, skills (always on) and the roadmap (on demand)
│   ├── hooks/                   Automation hooks (run Go tests on save, PII and tone check, roadmap status)
│   └── skills/                  Repo-local skills (Go property-test conventions)
├── .github/workflows/           CodeQL analysis (Go, TypeScript) and CI (backend and frontend checks)
├── AGENTS.md                    Rules for AI coding agents working in this repo
└── LICENSE
```

## Getting started

You need Go 1.21.1. The tests need no Docker, no AWS account and no network.

```bash
git clone git@github.com:RahulKumar1119/rukpay.git
cd rukpay/backend

go vet ./...
go test -race ./...
```

Each property test runs at least 1,000 generated inputs. The tests raise `rapid`'s default of 100 on their own, so you do not need a flag. To set the count yourself:

```bash
go test -race ./... -rapid.checks=1000
```

When a property test fails, `rapid` saves the failing input under `testdata/rapid/` next to the test. Commit it as a regression case, or delete it once the bug is fixed.

### Run the server

```bash
cd backend
DEMO_MODE=true go run ./cmd/server          # memory store, random signing key, port 8080
```

`DEMO_MODE=true` also turns on the demo fast-forward route and lets the server start without `HMAC_SECRET_KEY`. Outside demo mode, set a secret key:

```bash
HMAC_SECRET_KEY="$(openssl rand -hex 32)" go run ./cmd/server
```

Try the high-risk preset:

```bash
curl -s localhost:8080/api/v1/transactions/evaluate \
  -d '{"amount_inr":85000,"beneficiary_age_hours":1,"is_late_night":true,"active_unknown_call":true,"rapid_retry_count":0}'
```

The answer holds the vault id, the state `LOCKED_15M` and a `guardian_token`. To build the Lambda binary:

```bash
GOOS=linux GOARCH=arm64 go build -tags lambda.norpc -o bootstrap ./cmd/lambda
```

### Run the front end

You need Node 22.12 or later.

```bash
cd frontend
cp .env.example .env          # VITE_API_BASE_URL=http://localhost:8080
npm install
npm run dev                   # http://localhost:5173
```

Start the backend first, in demo mode, so the "Demo: skip the wait" button works (see [Run the server](#run-the-server)). Then open the page and press a preset. There is no login.

The dev server uses port 5173 and fails if the port is taken, because the backend allows that origin by default. Other scripts: `npm run typecheck`, `npm run build` and `npm test`.

`npm run preview` serves the built bundle on port 4173. The backend refuses that origin unless you start it with `ALLOWED_ORIGIN=http://localhost:4173`.

### Use the risk engine

```go
import (
	"github.com/RahulKumar1119/rukpay/backend/internal/risk"
)

res, err := risk.Evaluate(risk.Signals{
	AmountINR:         85000,
	BeneficiaryAgeHrs: 2,
	IsLateNight:       true,
	ActiveUnknownCall: true,
	RapidRetryCount:   0,
})
// err == nil, res.Score == 90, res.State == store.StateLocked15M
```

`Evaluate` returns a `*risk.ValidationError` that names the field when `amount_inr` is 0 or less, or when `beneficiary_age_hours` or `rapid_retry_count` is negative.

`Assess` does the same scoring and also returns the explanation. It reads no clock, so the caller passes the time and the payer's recent history. With an empty history and no recipient it gives the same score and state as `Evaluate`.

```go
a, err := risk.Assess(risk.Input{
	Signals: risk.Signals{
		AmountINR: 85000, BeneficiaryAgeHrs: 2, IsLateNight: true, ActiveUnknownCall: true,
	},
	Now:            now,            // epoch seconds, read once by the caller
	History:        snapshot,       // []risk.HistoryEvent, oldest first
	BeneficiaryRef: "XXXX-XXXX-4821", // masked, or "" for none
})
// a.Score, a.State, a.Baseline, a.Behaviour, a.Explanation ([]risk.Contribution)
```

### Use the store

```go
import (
	"context"

	"github.com/RahulKumar1119/rukpay/backend/internal/store"
)

vs, err := store.NewFromEnv(ctx) // reads STORAGE_DRIVER and friends

err = vs.Create(ctx, rec)                                        // store.ErrAlreadyExists on a duplicate id
rec, err = vs.Get(ctx, id)                                       // store.ErrNotFound if missing or expired
err = vs.UpdateIf(ctx, id, store.StateLocked15M, nextRecord)     // store.ErrConditionFailed on a state mismatch
```

Check errors with `errors.Is`.

`MemoryStore` and `DynamoDBStore` also implement `HistoryStore` and `BeneficiaryStore`. `store.Extensions(vs)` returns each one, or nil when the store does not implement it.

## Deploy to AWS

`infra/deploy.sh` deploys everything to `ap-south-1` (Mumbai) and stops if `AWS_REGION` names another region. It needs the AWS CLI with credentials, Go 1.21.1, Node.js with npm, and `zip`. It does not need the SAM CLI or a GitHub connection. It has not yet been run against a real account.

```bash
./infra/deploy.sh                 # shows account, region and stack, then asks to continue
./infra/deploy.sh -y              # no prompt
./infra/deploy.sh destroy         # deletes the stack, the table and the Amplify app
```

What it does:

1. Builds the Lambda binary (`GOOS=linux GOARCH=arm64`, `-tags lambda.norpc`) and zips it as `bootstrap`.
2. Creates a private S3 bucket `rukpay-deploy-<account>-<region>` for the package, and a random HMAC key in SSM Parameter Store at `/rukpay/hmac-secret-key`. Both are reused on later runs, so guardian tokens stay valid across redeploys.
3. Deploys the stack: the `RukPayVaults` table (on demand, TTL on `expires_at`), the Lambda function, a Function URL with no authentication, and an IAM role limited to the four DynamoDB calls above.
4. Smoke-tests the Function URL: list recipients, evaluate a safe payment, read the vault, and a CORS preflight for the front end's address. Set `SKIP_SMOKE=1` to skip this.
5. Builds the front end against the Function URL (`VITE_API_BASE_URL`) and publishes `frontend/dist/` to AWS Amplify Hosting as a manual deployment, then checks that the Amplify address answers. The Amplify app is created first, so its address (`https://main.<app id>.amplifyapp.com`) is the backend's `ALLOWED_ORIGIN` from the first run. Set `SKIP_FRONTEND=1` to deploy only the backend.
6. Prints the backend and front end URLs.

Amplify publishes a zip of the build, so a push to GitHub does not redeploy the front end. Run the script again to publish a new build.

To redeploy on every push instead, connect the Amplify app to GitHub. Deploy the backend with `SKIP_FRONTEND=1`, then in the Amplify console choose GitHub, this repository and the `main` branch, tick "My app is a monorepo" and set the app root to `frontend`. Add the environment variable `VITE_API_BASE_URL` with the Function URL. The root `amplify.yml` holds the build settings (Node 22, `npm ci`, `npm run build`, output `dist`). Then run `SKIP_FRONTEND=1 ALLOWED_ORIGIN=https://main.<app id>.amplifyapp.com ./infra/deploy.sh -y` so the backend allows that address. This path has not been tried on a real account either.

Settings, all optional: `STACK_NAME` (`rukpay`), `AMPLIFY_APP` (`rukpay`), `AMPLIFY_BRANCH` (`main`), `ALLOWED_ORIGIN` (the Amplify address; set it only for a custom domain), `DEMO_MODE` (`true`), `TABLE_NAME`, `DEPLOY_BUCKET`, `HMAC_PARAM`.

The HMAC key is also a Lambda environment variable, so anyone who can read the function's configuration can read it. `destroy` leaves the SSM parameter and the S3 bucket and prints the commands to remove them.

## Configuration

The server reads these environment variables. The first three go to `store.NewFromEnv`.

| Variable | Required | Default | Meaning |
|---|---|---|---|
| `STORAGE_DRIVER` | Yes | none | `memory` or `dynamodb`. An unset, empty or unknown value is an error, so a deployment that lost its configuration fails loudly instead of quietly keeping vaults in memory. |
| `DYNAMODB_TABLE_NAME` | No | `RukPayVaults` | Table used by the `dynamodb` driver. |
| `DYNAMODB_ENDPOINT` | No | the AWS endpoint | Endpoint override, for example `http://localhost:8000` for DynamoDB Local. |

The `dynamodb` driver uses the standard AWS SDK for Go v2 credential and region lookup. The client is built without a network call, and credentials are resolved on the first request.

The HTTP service adds these. When `STORAGE_DRIVER` is unset, the service uses `memory`, while `store.NewFromEnv` on its own still requires it.

| Variable | Required | Default | Meaning |
|---|---|---|---|
| `HMAC_SECRET_KEY` | Yes, unless `DEMO_MODE=true` | none | Key that signs guardian tokens. The server refuses to start without it. In demo mode a random key is made for the life of the process. |
| `DEMO_MODE` | No | off | `true` turns on `demo-fast-forward`, which moves a lock to 3 seconds from now. Any other value leaves it off, and the route answers 404. |
| `ALLOWED_ORIGIN` | No | `http://localhost:5173` | The one browser origin that CORS allows. |
| `PORT` | No | `8080` | Port of the local server. |
| `AWS_LAMBDA_FUNCTION_NAME` | Set by AWS | none | When set, the server runs as a Lambda function and streams close after 25 seconds. |

The front end reads one variable, at build time.

| Variable | Required | Default | Meaning |
|---|---|---|---|
| `VITE_API_BASE_URL` | No | `http://localhost:8080` | The backend's address. An empty value uses the default, and a trailing slash is removed. Set it in `frontend/.env`. For a deployed backend it must be the Function URL, and the backend's `ALLOWED_ORIGIN` must be the front end's address. |

## Data model

### Vault record

One record describes one vault. It holds masked identifiers only.

| Field | Type | Notes |
|---|---|---|
| `id` | string | Vault id |
| `state` | string | One of the six vault states |
| `risk_score` | int | 0 to 100 |
| `payer_account_masked`, `beneficiary_masked` | string | `XXXX-XXXX-4821`, optional |
| `upi_masked` | string | `r***@okaxis`, optional |
| `phone_masked` | string | `+91-XXXXXX3210`, optional |
| `amount_inr` | int64 | Amount in rupees |
| `created_at` | time | Stored as Unix epoch seconds |
| `version` | int | Owned by the caller. The store never changes it. |
| `expires_at` | time | Unix epoch seconds. DynamoDB TTL attribute. |
| `lock_deadline` | int64 | When the lock ends, in epoch seconds. 0 means never locked. |
| `token_expiry` | int64 | The lock deadline as first set. A demo fast-forward never changes it. |
| `settled` | bool | The user has finished the step this state asks for |
| `reason` | string | Plain-language explanation for the user. No identifiers. |
| `reason_code`, `reason_parts` | string, list | Optional. The stable codes of `reason`: its shape and the reasons that fill its gap, so a client can write the sentence in another language. Absent for a vault made before they existed. |
| `evidence` | string | Masked report written when a vault is vetoed. Optional. |
| `explanation` | list | Optional. One entry per signal that added points: `signal`, `points`, `reason` and a stable `code` for the sentence (left out for a line stored before codes existed). Absent for a vault made before the feature, present and empty for a score of 0. |

There is no field for raw account numbers, raw UPI IDs, raw phone numbers, OTPs, PINs or passwords.

### Payment history event

One event per evaluated payment, kept for the behavioural signals.

| Field | Type | Notes |
|---|---|---|
| `event_id` | string | Its own random id |
| `at` | int64 | Evaluation time, epoch seconds |
| `amount_inr` | int64 | Amount in rupees |
| `beneficiary_ref` | string | A masked identifier, or absent |
| `expires_at` | int64 | `at` plus 7 days. Set by the service. |

### Saved recipient record

| Field | Type | Notes |
|---|---|---|
| `beneficiary_id`, `label` | string | The label is a nickname of 1 to 40 characters |
| `identifier_masked` | string | A masked identifier. A raw one is refused. |
| `added_at`, `verified_at` | int64 | Epoch seconds. `verified_at` is optional. |
| `trust_level` | string | `NEW` or `TRUSTED` |
| `protection_level` | string | `EXTRA_CARE` or `STANDARD` |
| `pressure_flag` | bool | The recipient was added under pressure |
| `version` | int | The store adds 1 on every replace |
| `payment_count`, `first_payment_amount` | int, int64 | The amount is optional |
| `history` | list | At most 50 entries: a time, a kind and, for a payment, an amount |
| `expires_at` | int64 | The latest write plus 30 days. Set by the store. |

### DynamoDB table

`infra/dynamodb-table.json` defines the table `RukPayVaults`:

- Three kinds of item share the table, told apart by the partition key `PK` (string): `VAULT#<id>` with sort key `SK` (string) `META` for a vault, `HIST#<payer>` with `E#<time>#<event id>` for a payment history event, and `BENE#<payer>` with `B#<id>` for a saved recipient.
- On-demand billing.
- TTL is enabled on `expires_at`.
- No secondary index. History is read with one `Query` on its partition, newest first, and recipients with one `Query` per page.

It is a CloudFormation template, so deploy it with CloudFormation. The AWS CLI's `create-table` command cannot read it.

```bash
aws cloudformation deploy \
  --template-file infra/dynamodb-table.json \
  --stack-name rukpay-vaults \
  --region ap-south-1
```

The function's IAM policy must allow `dynamodb:GetItem`, `dynamodb:PutItem`, `dynamodb:Query` and `dynamodb:DeleteItem` on the table. `Query` reads the payment history and the list of saved recipients, and `DeleteItem` removes a recipient. A policy with only `PutItem` and `GetItem` runs the vault flow but fails the history and recipient routes. `infra/template.yaml` grants exactly these four. It also creates the table, so deploy either it or `dynamodb-table.json`, not both: both name the table `RukPayVaults`.

The demo has one shared payer. Every visitor of one deployment shares the payment history and the list of saved recipients, until roadmap issue [#6](https://github.com/RahulKumar1119/rukpay/issues/6) adds separate accounts.

### Store behavior

- **Persistence only.** `UpdateIf` replaces a record when the stored state equals the expected state. It accepts any pair of states and does not check whether the move is allowed. The `vault` package owns those rules.
- **Atomic updates.** `MemoryStore` takes a write lock for the check and the replace. `DynamoDBStore` sends one conditional `PutItem`: `attribute_not_exists(PK)` for `Create` and `attribute_exists(PK) AND #s = :expected` for `UpdateIf`. When that condition fails, one follow-up read decides between `ErrNotFound` and `ErrConditionFailed`.
- **Expiry.** DynamoDB TTL deletion can lag, so both stores compare `expires_at` with the clock on read. A record whose `expires_at` has passed is reported as `ErrNotFound`. A zero `expires_at` never expires.
- **Copies.** `Get` returns a copy, explanation included. Changing it does not change the stored record.
- **Context.** Every method returns the context error when the context is already cancelled.

Known gap: if an expired item has not been deleted yet, `DynamoDBStore.UpdateIf` can still succeed when the state matches, while `MemoryStore.UpdateIf` returns `ErrNotFound`.

## API

One handler serves all twelve routes, locally and on Lambda. Every response is JSON except the event stream, and none is cached. Every score, approval, hold and cancellation these routes report is simulated, and none of them is a bank outcome.

| Method and path | Purpose |
|---|---|
| `POST /api/v1/transactions/evaluate` | Score the signals, store the vault, return its view |
| `POST /api/v1/vault/{id}/reality-check` | Body is exactly one of `{"answers": {"coercion", "secrecy", "verification"}}` (each `"YES"` or `"NO"`) or `{"reconfirm": true}`. Answers lock or settle a `REALITY_CHECK` vault. Reconfirm settles an `EXPIRED` one. |
| `POST /api/v1/vault/{id}/guardian-action` | `{"action": "APPROVE" or "VETO", "token", "confirmed"}`. The token is checked first. `APPROVE` needs `"confirmed": true`, the second tap. |
| `POST /api/v1/vault/{id}/demo-fast-forward` | Moves a lock to 3 seconds from now. Answers 404 unless `DEMO_MODE=true`. |
| `GET /api/v1/vault/{id}` | The current view. A locked vault includes its `guardian_token`. A vetoed one includes `evidence_summary`. |
| `GET /api/v1/events/stream?vault_id=` | Server-Sent Events: the current view first, then each change, with a `: keep-alive` comment every 15 seconds. Events never carry the token. |
| `GET /api/v1/beneficiaries` | The saved recipients as a bare array, earliest added first, without history. `[]` when there are none. |
| `POST /api/v1/beneficiaries` | `{"label", "identifier_masked", "is_late_night"?, "active_unknown_call"?}`. Answers 201 with the recipient. |
| `GET /api/v1/beneficiaries/{id}` | One recipient with its `history`, newest first, at most 50 entries. |
| `PATCH /api/v1/beneficiaries/{id}` | Any of `label`, `trust_level` (`NEW` or `TRUSTED`) and `protection_level` (`EXTRA_CARE` or `STANDARD`), with the optional `is_late_night` and `active_unknown_call` that say whether the request is made under pressure. All changes apply or none does. |
| `DELETE /api/v1/beneficiaries/{id}` | Removes the recipient and its history. Answers `{"removed": true}`. |
| `POST /api/v1/beneficiaries/{id}/verification` | `{"answers": {"coercion", "acquaintance", "secrecy"}}`, each exactly `"YES"` or `"NO"`. Answers `{"outcome": "PASSED" or "NOT_PASSED", "message"?, "beneficiary"}`. The answers are never stored. |

`POST /api/v1/transactions/evaluate` also takes an optional `beneficiary_id`, which names a saved recipient (see [Saved recipients](#saved-recipients-issue-5-built)). Leave `beneficiary_age_hours` out to use the recipient's age.

The view has `vault_id`, `state`, `settled`, `risk_score`, `remaining_seconds`, `reconfirm_required`, `reason`, `metadata` (masked identifiers and `amount_inr`), and, only when they apply, `guardian_token`, `evidence_summary` `explanation` (a list of `signal`, `points`, `reason` and `code`, missing for a vault made before the feature), and `reason_code` and `reason_parts` (the codes of `reason`, missing for a vault made before they existed).

Errors share one shape, with calm fixed messages:

```json
{ "error": { "code": "invalid_field", "message": "Please check the amount and try again.", "field": "amount_inr" } }
```

| Status | Codes |
|---|---|
| 400 | `invalid_field` (names the field, including `beneficiary_id`), `invalid_identifier`, `invalid_request` |
| 403 | `forbidden`: one identical body for a bad tag, a malformed token, another vault's token and an expired token |
| 404 | `not_found`. A missing recipient gets its own fixed message. |
| 405 | `method_not_allowed`, with an `Allow` header |
| 409 | `state_conflict`: the body also holds the current view as `vault`, or the current recipient as `beneficiary`. The recipient routes add `not_ready` (with the refused `field` and one of four fixed texts), `duplicate_beneficiary` and `beneficiary_limit`. |
| 413 | `too_large`: request bodies are limited to 64 KiB |
| 500 | `internal`: a fixed message that never includes store text |

The router is a small dispatcher in `httpapi/route.go`, because Go 1.21's `ServeMux` has no method or `{id}` patterns. CORS allows `GET`, `POST`, `PATCH`, `DELETE` and `OPTIONS`. The recipient routes keep the recipient id out of the log: a log line holds the method, the pattern with `{id}` and the status. On Lambda the stream closes after 25 seconds and the client falls back to polling the read route.

## Simple view

A switch at the top of the page, with no sign-in, for people with little digital experience or failing eyesight. The Standard view is unchanged.

- **Bigger text and controls.** Two steps, Large (125 percent) and Largest (150 percent). Every size in the app is in `rem`, so changing the root font size grows text, buttons, spacing and icons together. A 48 pixel control becomes 60 or 72 pixels, and the smallest text becomes 20 or 24 pixels. The page now follows the browser's own text size in the Standard view too, because the root size is `100%` instead of `16px`.
- **One phone at a time.** A switch picks the payer's phone or the guardian's. The hidden phone stays in the page, so a half-finished check or approval is still there when you return.
- **Block & Report stays reachable.** While a payment is held, the payer's phone shows the button on every screen, not only on Pay.
- **Read aloud, off by default.** It shows only where the browser can speak. A Listen button reads the status line or the current question when pressed, using the browser's speech on the device, and never by itself.
- **Keyboard.** A skip link comes first, every control is a real button, and the focus ring is the one used everywhere.
- **Not stored.** The choice lives in memory, so a reload returns to the Standard view. It is not in `localStorage`, a cookie or the URL, which keeps the smoke checks as strict as before. Saving it waits for the payer settings of issue #11.

Checked by an automated scan: `src/a11y.axe.test.tsx` runs axe-core (a dev dependency) over seven screens in the Standard view and at both Simple view sizes. It found two real problems, which are fixed: two regions with the same name on the saved recipients screen, and the evidence card repeating one region name on both phones. jsdom has no layout, so axe cannot check color contrast there. The class-based contrast checks in `smoke.test.ts` do that.

Checked in headless Chrome: no sideways scrolling and no target under 48 pixels from 320 to 1280 pixels wide, in the Standard view and at both Simple view sizes, on the start, held, reality-check and cancelled screens. A 360 pixel phone at a 200 percent browser zoom is only 180 CSS pixels wide, and the page does overflow there, in the Standard view too. That is below the 320 pixel width that WCAG reflow uses, and it is not fixed.

Not done, and why:

- Not tested with a screen reader (VoiceOver or NVDA). Read aloud was tested with a stubbed speech engine only.
- The copy was not reworded. The three questions and the pause message have fixed wording from the steering files, and a few longer lines (for example the recipient questions) remain over 14 words.
- A real-browser walk-through of the three presets in the Simple view has not been done by a person.

## Languages

English is the default and is unchanged. A switch at the top, with no sign-in, shows the page in Hindi (हिन्दी). Each language name is written in its own language, so a person finds theirs from any page.

- **One dictionary per language.** `frontend/src/lib/copy.en.ts` is the reference. `copy.hi.ts` must have exactly the same keys, and a test fails if a language lacks a key, has an empty string, leaves a string untranslated, or uses a Latin word other than RukPay, UPI, KYC, CBI, RBI and `cybercrime.gov.in`. Adding a language is one new file plus one line in `LANGUAGES`.
- **`COPY` follows the language.** `COPY.x.y` reads the current language when a component renders, so components did not change. Never read `COPY` at the top of a module (use `liveGroup("group")` for that), because it would freeze in the language of the first load. The text builders (`agoText`, `pointsText`, `questionProgress`, the spoken countdown) and rupee formatting follow the language too.
- **`lang` and speech.** `<html lang>` becomes `hi-IN` in Hindi, and Read aloud speaks with a Hindi voice. English leaves the page's own `lang="en"` alone.
- **Not stored.** Like the Simple view, the choice is in memory only. A reload returns to English. No `localStorage`, cookie or URL.
- **The server's sentences.** The backend still writes `reason` and each explanation line in English, and now sends a stable code next to each: `reason_code` and `reason_parts` on the vault, and `code` on each explanation line. In English the page shows the sentence as received, so nothing changes there. In Hindi it builds the sentence from the code with the words in `COPY.serverText`. A missing code, an unknown code or an unknown part shows the server's English sentence and never a guess. Two tests, one in `internal/risk` and one in `internal/vault`, read the English dictionary and fail if its line for a code is not the sentence the server writes, or if a code has no slot. A property test rebuilds `reason` from its codes for any state, signals and explanation, so the code and the sentence cannot drift apart. A code never changes once shipped.
- **Banned terms, per language.** `test/bannedTerms.ts` (English) and `test/bannedTermsHi.ts` (Hindi) hold the jargon and alarming phrases. Both run on every string and on the rendered screens. The Hindi list is a first list for a fluent reviewer to extend.
- **Tests.** `copy.languages.test.ts` checks the dictionaries, with a property test over every key. `App.language.test.tsx` renders the app in Hindi through the six vault states and the two other screens, checks that no English sentence from the dictionary is on the page, runs axe, and checks the 48 pixel and red-button rules. Measured in headless Chrome at 320, 360, 390, 640 and 1280 pixels, in Standard view and both Simple view sizes: no sideways scrolling.

Not done:

- **The Hindi is a draft.** Nobody fluent has reviewed it for tone or reading level, and I cannot. The reviewer must be recorded in the pull request before it ships. No readability grade exists for Hindi, so the tests only cap sentences at 30 words.
- **Server-written text that is still English.** The evidence summary (the shareable report with the vault id, masked identifiers, amount and times) and the error messages of the API stay in English, and so does any sentence whose code the page does not know. The vault `reason` and the explanation lines are translated; see above.
- **A message already on screen keeps its language** until it changes. An error note or a notice shown at the moment of a switch is not rewritten.
- **Other languages.** Marathi, Gujarati, Bengali, Tamil and Telugu are not started.
- **Devanagari font.** The page relies on the device's own font. It rendered correctly in Chrome here. A web font was not added.

## Privacy and safety

- Identifiers are masked before they reach the store: accounts as `XXXX-XXXX-4821`, phones as `+91-XXXXXX3210`, UPI IDs as `r***@okaxis`. `ValidateMasked` rejects anything else with `ErrUnmaskedIdentifier`, so a raw value is never written.
- OTPs, PINs and passwords have no place in any record, log line or event. Request bodies are decoded into typed structs, so an unknown field such as `otp` is dropped before it reaches the service, and `redact.Text` rewrites any such field in text the service builds.
- The server writes one log line per request: the route pattern, the status and the vault id. It never logs a body, a signal, an identifier, an amount, a token or the key, and it logs a vault id only when it has the 32-character hex shape.
- Error messages carry only the operation name and the vault id. They never include amounts, scores or identifiers, and a client error's own text is replaced by a fixed message while the original stays reachable with `errors.Is`.
- A payment history event holds only a time, an amount and a masked recipient reference. The stores refuse an unmasked reference before writing anything.
- A saved recipient holds a nickname and a masked identifier only. The browser reads the identifier field once, clears it and masks it before it sends anything, and the server refuses an unmasked value. A verification stores its outcome and never the three answers. A request field the API does not declare, such as an OTP, a PIN, a password or a CVV, is dropped, and a test sends them to every route and checks that none is stored, logged or sent back.
- Every explanation sentence is a fixed constant with no identifier, no rupee figure and no alarming word. A test scans them, so a sentence added later is checked too.
- No Go file imports SQLite, and `store`, `risk` and `vault` import no logging package. Tests check this, and `backend/internal/repocheck` reads every Go file of the backend. Only `httpapi` and the entry points write output.

## Testing

| Layer | What it covers |
|---|---|
| Unit tests | Demo presets, every tier boundary, threshold mapping, validation errors, state constants, mask formats, `NewFromEnv`, condition-expression strings, cancelled contexts |
| Property tests (`rapid`) | Every property runs at least 1,000 generated inputs. Risk: scoring against an independent reference model, determinism, lock and pass guarantees, call monotonicity. Store: round trip, duplicates, compare-and-swap, copies, expiry, unmasked identifiers, item layout, error text. Vault: the exact transition table, creation, reality-check outcomes, lazy expiry, reconfirmation, random operation sequences checked against a model, fast-forward, the read view, calm and redacted messages. Guardian: the token round trip, any single changed byte breaking a token, confirmed approval, veto evidence, refused actions on non-locked or expired vaults, and the event hub never blocking. |
| Phase 1 property tests | Risk: the explanation adds up to the score, shape and order, determinism, the baseline against an independent model and a frozen copy of the old `Evaluate`, window counts and tiers, exact amount deviation for every 64-bit amount, table-driven patterns, and the lock, pass and preset guarantees under any history. Store: the history and saved-recipient contracts on both adapters, and racing writers with one winner. Vault: the stored explanation through every state change, the history snapshot and the recorded event, every failure path, and concurrent evaluations leaving one event each. |
| Saved recipient tests | `beneficiary`: the transition table against an independent model (one second before the waiting period is refused, at it is granted), the two invariants after every operation in a run of 40, history entries in the fixed order and capped at 50, every derived field of the view for any 64-bit time, verification depending only on the outcome, label and identifier rules, and 20 or more racing requests with exactly one winner. `vault` and `httpapi`: a payment that names a recipient uses its age and identifier, writes one payment event, and degrades without an error when the read or the write fails. `httpapi`: every route, status and code, the order of the checks, the 64 KiB limit, fixed error texts that hold nothing submitted, the log lines, and sentinel OTP, PIN, password, CVV and raw identifier values sent to every route and found nowhere. |
| Compatibility tests | With no new field, an empty history and no recipient, the evaluate answer, the older routes, the state machine and the three presets are as they were. |
| Shared contract tests | The same store properties run once against `MemoryStore` and once against `DynamoDBStore` over a fake client, so both adapters face identical tests |
| Concurrency tests | 50 goroutines call `UpdateIf` on one id, and 50 to 64 goroutines approve or veto one locked vault, and many goroutines publish to and cancel hub subscriptions. Exactly one wins each time. Run with `-race`. |
| HTTP tests | The six routes, CORS, the 64 KiB limit, bad JSON, identical 403 bodies, error bodies free of store text, the event stream (first event, keep-alive, change events, disconnect, the Lambda limit), log lines, and the startup configuration |
| Import checks | No Go file of the backend imports SQLite, and `go.mod` and `go.sum` do not mention it: `backend/internal/repocheck` reads every package directory. `store`, `risk` and `vault` import no logger. `vault` starts no goroutine and no timer. |

### Front end

Run them with `npm test` in `frontend/`. Everything uses a stubbed `fetch` and a stubbed `EventSource`, so there is no network.

| Layer | What it covers |
|---|---|
| Unit tests (Vitest) | The privacy masker, the API client (base URL, JSON, timeout, abort, error mapping), the presets, the countdown hook with fake timers, the event stream and its polling fallback |
| Property tests (`fast-check`) | The masking formats, no long digit run surviving, hashing, deep and idempotent redaction, no secret in an outbound body, errors that carry the server's fields and no secrets, one screen for every view, countdown arithmetic, the reducer (token kept, foreign views dropped, newest arrival wins, no leftovers after a new preset), terminal states stopping the sync, and calm copy. Each runs 1,000 inputs, except the two that render the dialog, which run 100. |
| Explanation tests | The card and the guardian summary (order, points as text, the empty list, a missing explanation, markup kept as text), reading the explanation, and a calm-copy and reading-grade check over every new string |
| Recipient and custom payment tests | Whole-number reading for any text (empty, signs, decimals, exponents, separators, 400-digit strings, values at and above 9,007,199,254,740,992), the request body equal to the form, messages that stay until the person acts, the add form masking every kind of identifier and keeping the raw text nowhere, the recipient rows and their seven actions, the three-question dialog with its focus trap, the phone navigation, and the Simulate flow from a press to the state screen and the guardian alert. |
| Component tests (Testing Library) | The whole App: each preset, the reality-check dialog (order, Back, focus trap), the locked state, guardian approval (two taps, 403, 409), the veto and the evidence card, and the unreachable notice |
| Smoke checks | The source holds no storage, cookie, console, paste blocker or pure red. A locked-to-approved flow writes nothing. Every control is at least 48 pixels with 12 pixel gaps, text reaches 7:1, and the dependencies are React and `lucide-react` only. |

### Continuous integration

`.github/workflows/ci.yml` runs on every push and pull request to `main`. The backend job runs `gofmt`, `go vet` and `go test -race`. The front end job runs `npm ci`, the type check, the build and `npm test`. CodeQL scans both languages.

The fake DynamoDB client (`fake_dynamodb_test.go`) keeps items in memory, evaluates the two condition expressions the store uses, and stops with a clear error on any request shape it does not know, so a changed expression cannot pass silently.

## Development with Kiro

The project uses spec-driven development. Each feature has requirements, a design and a task list under `.kiro/specs/`:

| Spec | State |
|---|---|
| [`behavioral-risk-engine`](.kiro/specs/behavioral-risk-engine) | All tasks complete |
| [`cooling-off-vault`](.kiro/specs/cooling-off-vault) | All tasks complete: the store changes, `vault`, `guardian`, `httpapi` and the two entry points. |
| [`dual-screen-simulator`](.kiro/specs/dual-screen-simulator) | All tasks complete: the masker, copy, API client, presets, screens, countdown, reducer, live sync, the hook, the components, the App and the smoke checks. |
| [`risk-intelligence`](.kiro/specs/risk-intelligence) | Roadmap phase 1, with its tasks linked to issues #2 to #5. Built: explained scores (#2), behavioural scoring (#4), saved recipients with trust rules, the API and the screen (#5), the custom payment screen and the three stories (#3), and this README and the repo-wide import check. The last tasks are the full verification and the final checkpoint. |

Always-on guidance lives in `.kiro/steering/`: the tech stack, the anti-panic UX and privacy rules, and the skills each part of the code must use. A roadmap file there records the phases, their order and the open decisions, and loads when the work is about the roadmap. Two hooks in `.kiro/hooks/` run the Go tests when backend code changes and check front-end files for alarmist wording and unmasked data. A third, Roadmap status, runs by hand and lists which roadmap sub-issues are open.

## Roadmap

Built so far:

1. ~~React front end with the two-phone layout and the three one-click presets.~~ Built, with smoke checks for the project-wide rules (no storage, console or pure red, 48 pixel controls, 7:1 contrast, no state library).
2. ~~Explained scores (#2).~~ Built.
3. ~~Behavioural risk detection (#4).~~ Built.
4. ~~Saved recipients with trust rules, the API and a screen (#5).~~ Built.
5. ~~A custom payment form and three named fraud stories (#3).~~ Built.

Next, from [issue #1](https://github.com/RahulKumar1119/rukpay/issues/1), in this order. The simulation boundary applies to all of it: RukPay does not make, hold or cancel a real payment.

| Phase | Issues | What |
|---|---|---|
| 2 | [#6](https://github.com/RahulKumar1119/rukpay/issues/6), [#7](https://github.com/RahulKumar1119/rukpay/issues/7), [#8](https://github.com/RahulKumar1119/rukpay/issues/8) | Separate payer and guardian accounts, guardian devices and notifications, several guardians with an audit trail. |
| 3 | [#9](https://github.com/RahulKumar1119/rukpay/issues/9), [#10](https://github.com/RahulKumar1119/rukpay/issues/10), [#11](https://github.com/RahulKumar1119/rukpay/issues/11) | Payment history, weekly and monthly analytics, personal protection settings within safe limits. |
| 4 | [#12](https://github.com/RahulKumar1119/rukpay/issues/12), [#13](https://github.com/RahulKumar1119/rukpay/issues/13) | Hindi and regional languages, and a senior-friendly interface. |

Also open:

- Run `infra/deploy.sh` against a real AWS account, which also publishes the front end to Amplify.
- Run the DynamoDB adapter against DynamoDB Local and real DynamoDB.

## License

[MIT](LICENSE). Copyright (c) 2026 RahulKumar Surati.
