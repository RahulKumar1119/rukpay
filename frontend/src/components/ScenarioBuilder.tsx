import { Loader2 } from "lucide-react";
import { useRef, type FormEvent } from "react";
import type { BeneficiaryView } from "../lib/api";
import { COPY, liveGroup } from "../lib/copy";
import {
  DEMO_CONTACTS,
  FIELD_ORDER,
  FRAUD_SCENARIOS,
  type FieldName,
  type RecipientChoice,
} from "../lib/scenario";
import type { FieldMessage, ScenarioFormApi } from "../lib/useScenarioForm";
import { useSavedRecipients } from "../lib/useSavedRecipients";
import type { Simulator } from "../lib/useSimulator";
import { SimulationNotice } from "./SimulationNotice";
import { BUTTON_ACTION, BUTTON_QUIET, CHOICE_ROW, FIELD } from "./ui";

const text = liveGroup("scenario");

/** The label and placeholder of a field, in the current language. */
function fieldCopy(field: FieldName): { label: string; placeholder: string } {
  switch (field) {
    case "amount":
      return { label: text.amountLabel, placeholder: text.amountPlaceholder };
    case "hours":
      return { label: text.hoursLabel, placeholder: text.hoursPlaceholder };
    case "retries":
      return { label: text.retriesLabel, placeholder: text.retriesPlaceholder };
  }
}

/** A calm message. The container around it stays in the page, so a screen reader announces each new message. */
function Message({ id, message }: { id: string; message: FieldMessage | undefined }) {
  return (
    <div id={id} aria-live="polite">
      {message && (
        <p className="rounded-xl border-2 border-amber-ink bg-amber-surface p-3 text-lg font-semibold text-amber-text">
          {message.text}
        </p>
      )}
    </div>
  );
}

/** What the form keeps of a saved recipient the server listed. */
function savedChoice(b: BeneficiaryView): RecipientChoice {
  return { kind: "saved", id: b.beneficiary_id, label: b.label, masked: b.identifier_masked, ageHours: b.age_hours };
}

/**
 * The custom payment screen: three numbers, two switches, a recipient chosen
 * from a list, three well-known stories and one Simulate button.
 *
 * Nothing here accepts a typed recipient. The number fields take any text, with
 * paste left alone, and say in calm words beside the field what is needed when
 * a value is not a whole number in range. The simulation notice stays on screen
 * in every state (Requirements 5, 6, 7 and 8).
 */
export function ScenarioBuilder({ sim, form }: { sim: Simulator; form: ScenarioFormApi }) {
  const busy = sim.state.busy;
  const saved = useSavedRecipients();
  const refs = {
    amount: useRef<HTMLInputElement>(null),
    hours: useRef<HTMLInputElement>(null),
    retries: useRef<HTMLInputElement>(null),
  };
  const disabled = busy;
  const hoursReadOnly = form.form.recipient.kind === "saved";

  const onSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (disabled) return;
    const result = form.submit();
    if (!result.ok) {
      refs[result.field].current?.focus();
      return;
    }
    void sim.startScenario(result.scenario).then((outcome) => {
      if (outcome.kind === "rejected") form.reject(outcome.field, outcome.message);
    });
  };

  const selectedDemo = form.form.recipient.kind === "demo" ? form.form.recipient.id : null;
  const selectedSaved = form.form.recipient.kind === "saved" ? form.form.recipient.id : null;

  return (
    <div className="flex flex-col gap-5">
      <section aria-labelledby="scenario-title" className="flex flex-col gap-3">
        <h2 id="scenario-title" className="text-balance text-2xl font-bold">
          {COPY.phoneNav.custom}
        </h2>
        <p className="text-lg">{text.intro}</p>
        <SimulationNotice />
      </section>

      <section aria-labelledby="scenario-stories" className="flex flex-col gap-3">
        <h3 id="scenario-stories" className="text-xl font-semibold">
          {text.fraudHeading}
        </h3>
        <ul className="flex flex-col gap-4">
          {FRAUD_SCENARIOS.map((story) => (
            <li key={story.id} className="flex flex-col gap-2">
              <button
                type="button"
                disabled={disabled}
                aria-describedby={`story-${story.id}`}
                onClick={() => form.applyScenario(story)}
                className={`${BUTTON_QUIET} w-full`}
              >
                {story.label}
              </button>
              <p id={`story-${story.id}`} className="text-base">
                {story.description}
              </p>
            </li>
          ))}
        </ul>
      </section>

      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-5">
        {FIELD_ORDER.map((field) => {
          const message = form.messages[field];
          const id = `scenario-${field}`;
          const readOnly = field === "hours" && hoursReadOnly;
          return (
            <div key={field} className="flex flex-col gap-2">
              <label htmlFor={id} className="text-lg font-semibold">
                {fieldCopy(field).label}
              </label>
              <input
                ref={refs[field]}
                id={id}
                name={field}
                type="text"
                inputMode="numeric"
                autoComplete="off"
                spellCheck={false}
                placeholder={fieldCopy(field).placeholder}
                value={form.form[field]}
                readOnly={readOnly}
                aria-invalid={message ? true : undefined}
                aria-describedby={
                  [message ? `${id}-message` : null, readOnly ? `${id}-note` : null].filter(Boolean).join(" ") || undefined
                }
                onChange={(e) => form.setField(field, e.target.value)}
                className={FIELD}
              />
              {readOnly && (
                <p id={`${id}-note`} className="text-base">
                  {text.savedAge}
                </p>
              )}
              <Message id={`${id}-message`} message={message} />
            </div>
          );
        })}

        <div className="flex flex-col gap-3">
          <label className={CHOICE_ROW}>
            <input
              type="checkbox"
              role="switch"
              name="lateNight"
              checked={form.form.lateNight}
              onChange={(e) => form.setField("lateNight", e.target.checked)}
              className="h-6 w-6 shrink-0 accent-slate-700"
            />
            <span>{text.lateNightLabel}</span>
          </label>
          <label className={CHOICE_ROW}>
            <input
              type="checkbox"
              role="switch"
              name="unknownCall"
              checked={form.form.unknownCall}
              onChange={(e) => form.setField("unknownCall", e.target.checked)}
              className="h-6 w-6 shrink-0 accent-slate-700"
            />
            <span>{text.unknownCallLabel}</span>
          </label>
        </div>

        <fieldset className="flex min-w-0 flex-col gap-4 border-0 p-0">
          <legend className="mb-2 text-lg font-semibold">{text.recipientLegend}</legend>

          <div role="radiogroup" aria-labelledby="scenario-demo-heading" className="flex flex-col gap-3">
            <h3 id="scenario-demo-heading" className="text-base font-bold">
              {text.demoGroup}
            </h3>
            {DEMO_CONTACTS.map((contact) => (
              <label key={contact.id} className={CHOICE_ROW}>
                <input
                  type="radio"
                  name="recipient"
                  value={`demo-${contact.id}`}
                  checked={selectedDemo === contact.id}
                  onChange={() => form.selectRecipient({ kind: "demo", id: contact.id })}
                  className="h-6 w-6 shrink-0 accent-slate-700"
                />
                <span className="flex min-w-0 flex-col">
                  <span className="break-words font-semibold">{contact.label}</span>
                  <span translate="no" className="break-words text-base tabular-nums">
                    {contact.masked}
                  </span>
                </span>
              </label>
            ))}
          </div>

          <div role="radiogroup" aria-labelledby="scenario-saved-heading" className="flex flex-col gap-3">
            <h3 id="scenario-saved-heading" className="text-base font-bold">
              {text.savedGroup}
            </h3>
            <div aria-live="polite">
              {saved.status === "loading" && <p className="text-base">{text.loadingSaved}</p>}
              {saved.status === "failed" && <p className="text-base">{text.savedLoadFailed}</p>}
              {saved.status === "empty" && <p className="text-base">{text.savedEmpty}</p>}
            </div>
            {saved.recipients.map((b) => (
              <label key={b.beneficiary_id} className={CHOICE_ROW}>
                <input
                  type="radio"
                  name="recipient"
                  value={`saved-${b.beneficiary_id}`}
                  checked={selectedSaved === b.beneficiary_id}
                  onChange={() => form.selectRecipient(savedChoice(b))}
                  className="h-6 w-6 shrink-0 accent-slate-700"
                />
                <span className="flex min-w-0 flex-col">
                  <span className="break-words font-semibold">{b.label}</span>
                  <span translate="no" className="break-words text-base tabular-nums">
                    {b.identifier_masked}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <Message id="scenario-form-message" message={form.messages.form} />

        <button type="submit" disabled={disabled} className={`${BUTTON_ACTION} w-full`}>
          {text.simulate}
        </button>
        {disabled && (
          <p role="status" className="flex items-center gap-3 text-lg font-semibold">
            <Loader2 aria-hidden="true" className="h-6 w-6 shrink-0 animate-spin motion-reduce:animate-none" />
            <span>{text.checking}</span>
          </p>
        )}
      </form>
    </div>
  );
}
