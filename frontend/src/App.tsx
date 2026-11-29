import { useRef, useState } from "react";
import { GuardianPhonePanel } from "./components/GuardianPhonePanel";
import { PhoneSwitch, type PhoneChoice } from "./components/PhoneSwitch";
import { PresetBar } from "./components/PresetBar";
import { UserPhonePanel } from "./components/UserPhonePanel";
import { LanguageSwitch } from "./components/LanguageSwitch";
import { ViewControls } from "./components/ViewControls";
import { LINK_BUTTON } from "./components/ui";
import { COPY } from "./lib/copy";
import { LanguageProvider, useLanguage } from "./lib/language";
import { useScenarioForm } from "./lib/useScenarioForm";
import { useSimulator } from "./lib/useSimulator";
import { ViewSettingsProvider, useViewSettings } from "./lib/viewSettings";

/**
 * Both phones side by side. At 1024 pixels and wider the payer is on the left
 * and the family guardian on the right, so one screen shows the whole flow. Below
 * that they stack. There is no login, no sign-up and nothing to set up: press a
 * preset and watch.
 *
 * The Simple view (issue #13) is a switch at the top. It makes the text and the
 * controls bigger and shows one phone at a time, with a switch between them.
 * The Standard view is the page as it was.
 */
export default function App() {
  return (
    <LanguageProvider>
      <ViewSettingsProvider>
        <Shell />
      </ViewSettingsProvider>
    </LanguageProvider>
  );
}

function Shell() {
  const sim = useSimulator();
  const form = useScenarioForm();
  const { simple } = useViewSettings();
  // Reading the language here makes this component, and so every screen below it, render again on a switch.
  useLanguage();
  const [phone, setPhone] = useState<PhoneChoice>("user");
  const mainRef = useRef<HTMLElement>(null);
  // In the Simple view the phone that is not chosen is hidden, not removed, so
  // an answer half given or a confirmation half made is still there on return.
  const showUser = !simple || phone === "user";
  const showGuardian = !simple || phone === "guardian";
  return (
    <>
      <a
        href="#main"
        onClick={(event) => {
          event.preventDefault();
          mainRef.current?.focus();
        }}
        className={`${LINK_BUTTON} sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50`}
      >
        {COPY.viewControls.skipLink}
      </a>
      <main
        id="main"
        ref={mainRef}
        tabIndex={-1}
        className="mx-auto flex min-h-screen w-full max-w-6xl flex-col gap-6 px-4 py-6 lg:px-8"
      >
        <header className="flex flex-col gap-1">
          <h1 className="text-3xl font-bold text-slate-surface">{COPY.app.title}</h1>
          <p className="text-lg text-slate-surface">{COPY.app.tagline}</p>
        </header>
        <LanguageSwitch />
        <ViewControls />
        <PresetBar busy={sim.state.busy} onSelect={(preset) => {
            form.clearMessages();
            void sim.startPreset(preset);
          }} />
        {simple && <PhoneSwitch current={phone} onSelect={setPhone} />}
        <div className="flex flex-col items-center gap-6 lg:flex-row lg:items-start lg:justify-center">
          <UserPhonePanel sim={sim} form={form} hidden={!showUser} />
          <GuardianPhonePanel sim={sim} hidden={!showGuardian} />
        </div>
      </main>
    </>
  );
}
