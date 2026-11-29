import { Clock, Loader2, Shield, ShieldCheck } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import type { BeneficiaryView, HistoryEntry } from "../lib/api";
import { ageText, careText, historyText, IDENTIFIER_KINDS, indicatorSentences, maskerFor, trustText, type IdentifierKind } from "../lib/beneficiaries";
import type { BeneficiariesApi } from "../lib/useBeneficiaries";
import { liveGroup } from "../lib/copy";
import { SimulationNotice } from "./SimulationNotice";
import { UnreachableNotice } from "./UnreachableNotice";
import { VerificationDialog } from "./VerificationDialog";
import { BUTTON_ACTION, BUTTON_QUIET, CHOICE_ROW, FIELD } from "./ui";

const text = liveGroup("beneficiary");
const REDACTED = "[REDACTED]";

const KIND_TEXT: Record<IdentifierKind, { readonly kind: string; readonly id: string }> = {
  account: { get kind() { return text.kindAccount; }, get id() { return text.idLabelAccount; } },
  upi: { get kind() { return text.kindUpi; }, get id() { return text.idLabelUpi; } },
  phone: { get kind() { return text.kindPhone; }, get id() { return text.idLabelPhone; } },
};

/** A note box. The container stays in the page, so a screen reader announces a new note. */
function Note({ id, children }: { id?: string; children?: string }) {
  return (
    <div id={id} aria-live="polite">
      {children && (
        <p className="rounded-xl border-2 border-amber-ink bg-amber-surface p-3 text-lg font-semibold text-amber-text">{children}</p>
      )}
    </div>
  );
}

interface RowProps {
  view: BeneficiaryView;
  api: BeneficiariesApi;
  lateNight: boolean;
  unknownCall: boolean;
}

/** The inline field that renames a recipient. Save sends the new nickname only. */
function RenameForm({ view, api }: { view: BeneficiaryView; api: BeneficiariesApi }) {
  const id = useId();
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  const save = (event: FormEvent) => {
    event.preventDefault();
    void api.patch(view.beneficiary_id, { label: ref.current?.value ?? view.label });
  };
  return (
    <form onSubmit={save} className="flex flex-col gap-3">
      <label htmlFor={id} className="text-lg font-semibold">
        {text.renameLabel}
      </label>
      <input
        ref={ref}
        id={id}
        name="nickname"
        type="text"
        maxLength={40}
        autoComplete="off"
        spellCheck={false}
        defaultValue={view.label}
        className={FIELD}
      />
      <div className="flex flex-wrap gap-3">
        <button type="submit" className={BUTTON_ACTION}>
          {text.save}
        </button>
        <button
          type="button"
          onClick={() => {
            api.press(view.beneficiary_id);
            api.endRename();
          }}
          className={BUTTON_QUIET}
        >
          {text.cancel}
        </button>
      </div>
    </form>
  );
}

function History({ entries }: { entries: HistoryEntry[] }) {
  // One reading of the clock for the whole list, taken when the entries arrive.
  const now = useMemo(() => Math.floor(Date.now() / 1000), [entries]);
  return (
    <div className="flex flex-col gap-2">
      <h4 className="text-lg font-bold">{text.historyHeading}</h4>
      {entries.length === 0 ? (
        <p className="text-lg">{text.historyEmpty}</p>
      ) : (
        <ol className="flex flex-col gap-2">
          {entries.map((entry, index) => (
            <li key={`${entry.at}-${entry.kind}-${index}`} className="text-lg">
              {historyText(entry, now)}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function Row({ view, api, lateNight, unknownCall }: RowProps) {
  const id = view.beneficiary_id;
  const { state } = api;
  const note = state.rowNotes[id];
  const sentences = indicatorSentences(view);
  const history = state.openHistory[id];
  const trusted = view.trust_level === "TRUSTED";
  return (
    <li className="flex flex-col gap-3 rounded-2xl border-2 border-slate-surface bg-white p-4">
      <div className="flex min-w-0 flex-col gap-1">
        <h3 className="break-words text-xl font-bold">{view.label}</h3>
        <p translate="no" className="break-words text-lg tabular-nums">
          {view.identifier_masked}
        </p>
        <p className="flex items-center gap-2 text-lg font-semibold">
          {trusted ? <ShieldCheck aria-hidden="true" className="h-6 w-6 shrink-0" /> : <Clock aria-hidden="true" className="h-6 w-6 shrink-0" />}
          <span>{trustText(view)}</span>
        </p>
        <p className="flex items-center gap-2 text-lg font-semibold">
          <Shield aria-hidden="true" className="h-6 w-6 shrink-0" />
          <span>{careText(view)}</span>
        </p>
        <p className="text-lg">{ageText(view.age_hours)}</p>
      </div>
      {sentences.length > 0 && (
        <ul className="flex flex-col gap-1">
          {sentences.map((sentence, index) => (
            <li key={`${view.indicators[index]}`} className="text-lg">
              {sentence}
            </li>
          ))}
        </ul>
      )}
      <Note>{note?.text}</Note>
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          onClick={() => {
            api.press(id);
            api.openVerify(id);
          }}
          className={BUTTON_QUIET}
        >
          {text.check}
        </button>
        <button
          type="button"
          onClick={() => void api.patch(id, { trust_level: "TRUSTED", is_late_night: lateNight, active_unknown_call: unknownCall })}
          className={BUTTON_QUIET}
        >
          {text.trust}
        </button>
        <button type="button" onClick={() => void api.patch(id, { trust_level: "NEW" })} className={BUTTON_QUIET}>
          {text.removeTrust}
        </button>
        <button type="button" onClick={() => void api.patch(id, { protection_level: "EXTRA_CARE" })} className={BUTTON_QUIET}>
          {text.keepCare}
        </button>
        <button
          type="button"
          onClick={() => {
            api.press(id);
            api.startRename(id);
          }}
          className={BUTTON_QUIET}
        >
          {text.rename}
        </button>
        {state.confirmingRemove === id ? null : (
          <button
            type="button"
            onClick={() => {
              api.press(id);
              api.confirmRemove(id);
            }}
            className={BUTTON_QUIET}
          >
            {text.remove}
          </button>
        )}
        <button type="button" onClick={() => void api.toggleHistory(id)} className={BUTTON_QUIET}>
          {history === undefined ? text.showHistory : text.hideHistory}
        </button>
      </div>
      {state.confirmingRemove === id && (
        <div className="flex flex-col gap-3">
          <p className="text-lg font-semibold">{text.removeNote}</p>
          <div className="flex flex-wrap gap-3">
            <button type="button" onClick={() => void api.remove(id)} className={BUTTON_ACTION}>
              {text.confirmRemove}
            </button>
            <button
              type="button"
              onClick={() => {
                api.press(id);
                api.cancelRemove();
              }}
              className={BUTTON_QUIET}
            >
              {text.cancel}
            </button>
          </div>
        </div>
      )}
      {state.renaming === id && <RenameForm view={view} api={api} />}
      {history !== undefined && <History entries={history} />}
    </li>
  );
}

/**
 * The saved recipients screen: a note that the list is shared demo data, the
 * simulation notice, a form that adds a recipient and the list with its actions.
 *
 * The identifier field is uncontrolled. Pressing Add reads it once into a local
 * constant, clears the field, masks the text and lets the local value go, so the
 * raw text is never in state, props, the network, storage or the console
 * (Requirements 21.3 to 21.5). The screen shows each recipient as the server sent
 * it and decides nothing about trust.
 */
export function BeneficiaryManager({ api }: { api: BeneficiariesApi }) {
  const { state } = api;
  const [kind, setKind] = useState<IdentifierKind>("account");
  const [label, setLabel] = useState("");
  const [lateNight, setLateNight] = useState(false);
  const [unknownCall, setUnknownCall] = useState(false);
  const idRef = useRef<HTMLInputElement>(null);
  const labelId = useId();
  const idFieldId = useId();
  const load = api.load;
  useEffect(() => {
    load();
  }, [load]);

  function add(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    // Read once, clear first, mask, and let the raw text go out of scope.
    const raw = idRef.current?.value ?? "";
    if (idRef.current) idRef.current.value = "";
    const masked = maskerFor(kind)(raw);
    if (masked === REDACTED) {
      api.setFormNote({ kind: "mask", text: text.notMasked });
      return;
    }
    void api.add({ label, identifier_masked: masked, is_late_night: lateNight, active_unknown_call: unknownCall });
  }

  const verifying = state.verifying;
  const maskNote = state.formNote?.kind === "mask" ? state.formNote.text : undefined;
  const errorNote = state.formNote?.kind === "error" ? state.formNote.text : undefined;
  return (
    <div className="flex flex-col gap-5">
      <section aria-labelledby="saved-title" className="flex flex-col gap-3">
        <h2 id="saved-title" className="text-balance text-2xl font-bold">
          {text.heading}
        </h2>
        <p className="text-lg">{text.sharedNote}</p>
        <SimulationNotice />
      </section>

      <form noValidate onSubmit={add} aria-labelledby="saved-add-title" className="flex flex-col gap-4">
        <h3 id="saved-add-title" className="text-xl font-semibold">
          {text.addHeading}
        </h3>
        <fieldset className="flex min-w-0 flex-col gap-3 border-0 p-0">
          <legend className="mb-2 text-lg font-semibold">{text.kindLegend}</legend>
          {IDENTIFIER_KINDS.map((option) => (
            <label key={option} className={CHOICE_ROW}>
              <input
                type="radio"
                name="kind"
                value={option}
                checked={kind === option}
                onChange={() => setKind(option)}
                className="h-6 w-6 shrink-0 accent-slate-700"
              />
              <span>{KIND_TEXT[option].kind}</span>
            </label>
          ))}
        </fieldset>

        <div className="flex flex-col gap-2">
          <label htmlFor={labelId} className="text-lg font-semibold">
            {text.labelLabel}
          </label>
          <input
            id={labelId}
            name="nickname"
            type="text"
            maxLength={40}
            autoComplete="off"
            spellCheck={false}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            aria-describedby={`${labelId}-prompt`}
            className={FIELD}
          />
          <p id={`${labelId}-prompt`} className="text-base">
            {text.nicknamePrompt}
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <label htmlFor={idFieldId} className="text-lg font-semibold">
            {KIND_TEXT[kind].id}
          </label>
          <input
            ref={idRef}
            id={idFieldId}
            name="identifier"
            type="text"
            inputMode={kind === "upi" ? "text" : "numeric"}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={maskNote ? true : undefined}
            aria-describedby={[`${idFieldId}-hint`, maskNote ? `${idFieldId}-note` : null].filter(Boolean).join(" ")}
            className={FIELD}
          />
          <p id={`${idFieldId}-hint`} className="text-base">
            {text.idHint}
          </p>
          <Note id={`${idFieldId}-note`}>{maskNote}</Note>
        </div>

        <div className="flex flex-col gap-3">
          <label className={CHOICE_ROW}>
            <input
              type="checkbox"
              role="switch"
              name="lateNight"
              checked={lateNight}
              onChange={(e) => setLateNight(e.target.checked)}
              className="h-6 w-6 shrink-0 accent-slate-700"
            />
            <span>{text.lateNightLabel}</span>
          </label>
          <label className={CHOICE_ROW}>
            <input
              type="checkbox"
              role="switch"
              name="unknownCall"
              checked={unknownCall}
              onChange={(e) => setUnknownCall(e.target.checked)}
              className="h-6 w-6 shrink-0 accent-slate-700"
            />
            <span>{text.unknownCallLabel}</span>
          </label>
          <p className="text-base">{text.switchesHint}</p>
        </div>

        <Note>{errorNote}</Note>
        <button type="submit" className={`${BUTTON_ACTION} w-full`}>
          {text.add}
        </button>
      </form>

      {state.unreachable && verifying === null && <UnreachableNotice onRetry={api.retry} />}

      <div role="group" aria-label={text.heading} className="flex flex-col gap-4">
        {state.status === "loading" && !state.unreachable && (
          <p role="status" className="flex items-center gap-3 text-lg font-semibold">
            <Loader2 aria-hidden="true" className="h-6 w-6 shrink-0 animate-spin motion-reduce:animate-none" />
            <span>{text.loading}</span>
          </p>
        )}
        {state.status === "ready" && state.items.length === 0 && <p className="text-lg">{text.empty}</p>}
        {state.items.length > 0 && (
          <ul className="flex flex-col gap-4">
            {state.items.map((view) => (
              <Row key={view.beneficiary_id} view={view} api={api} lateNight={lateNight} unknownCall={unknownCall} />
            ))}
          </ul>
        )}
      </div>

      {verifying !== null && (
        <VerificationDialog
          onSubmit={(answers) => api.verify(verifying, answers)}
          unreachable={state.unreachable !== null}
          onRetry={api.retry}
        />
      )}
    </div>
  );
}
