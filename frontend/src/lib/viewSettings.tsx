/**
 * How the page is shown: the Standard view that RukPay has always had, or the
 * Simple view for people with little digital experience or failing eyesight.
 *
 * The choice lives in memory only, in this component state. It is not in
 * `localStorage`, a cookie or the URL, so a reload returns to the Standard view.
 * That is the answer to the storage question of issue #13: the smoke checks stay
 * as strict as they are, and a saved choice waits for the payer settings of #11.
 *
 * The Simple view works by scaling the root font size. Every size in the app is
 * in `rem` (Tailwind), so text, buttons, spacing and icons grow together, and a
 * 48 pixel target becomes 60 pixels at 125 percent and 72 at 150 percent.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { speechSupported, stopSpeaking } from "./speech";

/** The two steps of the Simple view's text size. */
export type TextSize = "large" | "larger";
/** The root font size, in percent of the browser's own size, for each step. */
export const TEXT_PERCENT: Readonly<Record<TextSize, number>> = { large: 125, larger: 150 };
/** The browser's default root font size in pixels. */
export const BASE_FONT_PX = 16;
/** The smallest hit area the Standard view allows, in pixels. */
export const STANDARD_TARGET_PX = 48;
/** The smallest hit area the Simple view allows, in pixels. */
export const SIMPLE_TARGET_PX = 56;
/** The hit area Tailwind's `min-h-12` and `min-w-12` give, in rem. */
export const TARGET_REM = 3;

export interface ViewSettings {
  /** True in the Simple view. */
  simple: boolean;
  size: TextSize;
  /** The Listen buttons show only when this is on, in the Simple view, and the browser can speak. */
  readAloud: boolean;
}

export interface ViewControls extends ViewSettings {
  setSimple(on: boolean): void;
  setSize(size: TextSize): void;
  setReadAloud(on: boolean): void;
}

/** The root font size in percent for these settings: 100 in the Standard view. */
export function rootPercent(settings: ViewSettings): number {
  return settings.simple ? TEXT_PERCENT[settings.size] : 100;
}

/** The size in pixels of a hit area of `TARGET_REM`, at a root font size of `percent`. */
export function targetPixels(percent: number): number {
  return TARGET_REM * BASE_FONT_PX * (percent / 100);
}

const STANDARD: ViewControls = {
  simple: false,
  size: "large",
  readAloud: false,
  setSimple: () => undefined,
  setSize: () => undefined,
  setReadAloud: () => undefined,
};

const ViewSettingsContext = createContext<ViewControls>(STANDARD);

/** The settings and the way to change them. Without a provider these are the Standard view. */
export function useViewSettings(): ViewControls {
  return useContext(ViewSettingsContext);
}

/** True when the Listen buttons should show. */
export function useListening(): boolean {
  const { simple, readAloud } = useViewSettings();
  return simple && readAloud && speechSupported();
}

/**
 * Holds the settings and applies them to the page: `data-view="simple"` and the
 * root font size on `<html>`. Both are removed again in the Standard view, so
 * that view is exactly the page it was before.
 */
export function ViewSettingsProvider({ children }: { children: ReactNode }) {
  const [simple, setSimpleState] = useState(false);
  const [size, setSize] = useState<TextSize>("large");
  const [readAloud, setReadAloud] = useState(false);

  const setSimple = useCallback((on: boolean) => {
    setSimpleState(on);
    if (!on) stopSpeaking();
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (simple) {
      root.setAttribute("data-view", "simple");
      root.style.fontSize = `${TEXT_PERCENT[size]}%`;
    } else {
      root.removeAttribute("data-view");
      root.style.removeProperty("font-size");
    }
    return () => {
      root.removeAttribute("data-view");
      root.style.removeProperty("font-size");
    };
  }, [simple, size]);

  // Speech stops when the toggle goes off and when the page goes away.
  useEffect(() => {
    if (!readAloud) stopSpeaking();
  }, [readAloud]);
  useEffect(() => stopSpeaking, []);

  const value = useMemo<ViewControls>(
    () => ({ simple, size, readAloud, setSimple, setSize, setReadAloud }),
    [simple, size, readAloud, setSimple],
  );
  return <ViewSettingsContext.Provider value={value}>{children}</ViewSettingsContext.Provider>;
}
