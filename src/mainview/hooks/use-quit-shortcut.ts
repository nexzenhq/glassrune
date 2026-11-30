import { useEffect } from "react";
import { quitApp } from "@/lib/ipc";
import { detectPlatform } from "@/lib/platform";
import { useSettingsStore } from "@/stores/settings-store";

// Quit guard for Cmd+Q (Ctrl+Q off macOS), modelled on t3code's QuitHold.
// The webview sees the keydown before the app menu's Quit key equivalent, so
// preventDefault here keeps the native menu from quitting at once. Clicking
// Quit in the menu (or the Dock) still quits immediately.

export const QUIT_HOLD_DURATION_MS = 800;
export const QUIT_DOUBLE_PRESS_MS = 500;
/** Hold hint stays up this long after release so "press twice" is readable. */
const HOLD_HINT_LINGER_MS = 1200;
// macOS drops the letter keyup while Cmd is down, so a completed hold waits
// for Cmd keyup or a quiet period after the last auto-repeat. Quitting while
// Q still repeats would type q's into whatever app comes forward next.
const QUIT_HOLD_RELEASE_GRACE_MS = 600;
const QUIT_HOLD_REPEAT_CADENCE_MULTIPLIER = 2;
// macOS sends no Q keyup while Cmd stays down, so letting go of Q only shows
// up as auto-repeat stopping. Before the first repeat we wait out the system
// "delay until repeat"; after it, a gap of a few cadences means Q is up.
const FIRST_REPEAT_TIMEOUT_MS = 650;
const REPEAT_GAP_MIN_MS = 120;
const REPEAT_GAP_CADENCE_MULTIPLIER = 3;

export type QuitShortcutMode = "hold" | "double-press" | "direct";

export interface QuitHint {
  mode: "hold" | "double-press";
  /** Bumped per press so the progress animation restarts. */
  pressId: number;
  /** False after release: the hint lingers but the progress resets. */
  holding: boolean;
}

// -- Tiny external store the overlay subscribes to --

let hint: QuitHint | null = null;
const listeners = new Set<() => void>();

function setHint(next: QuitHint | null) {
  hint = next;
  for (const listener of listeners) listener();
}

export function subscribeQuitHint(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function readQuitHint(): QuitHint | null {
  return hint;
}

function readMode(): QuitShortcutMode {
  const value = useSettingsStore.getState().settings["window.quit-shortcut"];
  return value === "double-press" || value === "direct" ? value : "hold";
}

export function useQuitShortcut() {
  useEffect(() => {
    const isMac = detectPlatform() === "macos";
    const modifierKey = isMac ? "meta" : "control";

    let mode: QuitShortcutMode | null = null;
    let holding = false;
    let armed = false;
    let quitOnRelease = false;
    let heldSince = 0;
    let lastPressAt = 0;
    let lastRepeatAt = 0;
    let repeatCadenceMs = 0;
    let pressId = 0;
    let timer: number | undefined;
    let repeatGapTimer: number | undefined;
    let quitting = false;

    const clearRepeatGap = () => {
      window.clearTimeout(repeatGapTimer);
      repeatGapTimer = undefined;
    };

    const clearTimer = () => {
      window.clearTimeout(timer);
      timer = undefined;
      clearRepeatGap();
    };

    /** (Re)start the "Q was let go" detector for an in-progress hold. */
    const watchRepeatGap = (ms: number) => {
      clearRepeatGap();
      repeatGapTimer = window.setTimeout(() => {
        repeatGapTimer = undefined;
        if (holding && !quitOnRelease) release();
      }, ms);
    };

    const quitNow = () => {
      if (quitting) return;
      quitting = true;
      clearTimer();
      setHint(null);
      void quitApp().finally(() => {
        // The before-quit handler can veto; let the next press try again.
        quitting = false;
      });
    };

    /** Drop the in-flight press. A hold hint lingers; a double-press hint
     *  survives until its own window closes. */
    const release = () => {
      const wasMode = mode;
      holding = false;
      armed = false;
      quitOnRelease = false;
      lastRepeatAt = 0;
      repeatCadenceMs = 0;
      if (wasMode === "double-press") return;
      mode = null;
      clearTimer();
      if (wasMode === "hold" && hint) {
        setHint({ ...hint, holding: false });
        timer = window.setTimeout(() => setHint(null), HOLD_HINT_LINGER_MS);
      }
    };

    const reset = () => {
      holding = false;
      armed = false;
      quitOnRelease = false;
      mode = null;
      lastPressAt = 0;
      clearTimer();
      setHint(null);
    };

    const quitAfterQuietPeriod = () => {
      clearTimer();
      const quietMs = Math.max(
        QUIT_HOLD_RELEASE_GRACE_MS,
        repeatCadenceMs * QUIT_HOLD_REPEAT_CADENCE_MULTIPLIER,
      );
      timer = window.setTimeout(quitNow, quietMs);
    };

    const isQuitChord = (e: KeyboardEvent) =>
      (isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) &&
      !e.altKey &&
      !e.shiftKey &&
      (e.key.toLowerCase() === "q" || e.code === "KeyQ");

    function onKeyDown(e: KeyboardEvent) {
      const key = e.key.toLowerCase();

      if (quitOnRelease) {
        // Swallow trailing repeats until the quiet period ends.
        if (key === "q") {
          e.preventDefault();
          e.stopPropagation();
          trackRepeat(e);
          quitAfterQuietPeriod();
        }
        return;
      }

      if (!isQuitChord(e)) {
        if (key === modifierKey) return;
        // Any other key cancels a pending press (also covers a missing keyup).
        if (!e.repeat && (holding || hint)) {
          lastPressAt = 0;
          reset();
        }
        return;
      }

      e.preventDefault();
      e.stopPropagation();

      if (e.repeat) {
        trackRepeat(e);
        if (mode === "hold" && armed && Date.now() - heldSince >= QUIT_HOLD_DURATION_MS) {
          armed = false;
          quitOnRelease = true;
          quitAfterQuietPeriod();
        } else if (mode === "hold" && armed) {
          watchRepeatGap(
            Math.max(REPEAT_GAP_MIN_MS, repeatCadenceMs * REPEAT_GAP_CADENCE_MULTIPLIER),
          );
        }
        return;
      }

      const now = Date.now();
      const previousPressAt = lastPressAt;
      lastPressAt = now;
      const nextMode = readMode();

      if (nextMode === "direct") {
        quitNow();
        return;
      }
      if (previousPressAt !== 0 && now - previousPressAt <= QUIT_DOUBLE_PRESS_MS) {
        quitNow();
        return;
      }

      clearTimer();
      mode = nextMode;
      holding = true;
      heldSince = now;
      pressId += 1;

      if (nextMode === "double-press") {
        setHint({ mode: "double-press", pressId, holding: false });
        timer = window.setTimeout(() => {
          mode = null;
          lastPressAt = 0;
          setHint(null);
        }, QUIT_DOUBLE_PRESS_MS);
        return;
      }

      armed = true;
      setHint({ mode: "hold", pressId, holding: true });
      // Watchdog: no repeats arrived (key released without a keyup we saw).
      timer = window.setTimeout(release, QUIT_HOLD_DURATION_MS + QUIT_HOLD_RELEASE_GRACE_MS);
      watchRepeatGap(FIRST_REPEAT_TIMEOUT_MS);
    }

    function trackRepeat(e: KeyboardEvent) {
      if (!e.repeat) return;
      const now = Date.now();
      repeatCadenceMs = now - (lastRepeatAt === 0 ? heldSince : lastRepeatAt);
      lastRepeatAt = now;
    }

    function onKeyUp(e: KeyboardEvent) {
      const key = e.key.toLowerCase();
      if (key !== "q" && key !== modifierKey) return;
      if (quitOnRelease) {
        // Cmd up ends the repeats for sure; Q up may still have one in flight.
        if (key === modifierKey) quitNow();
        else quitAfterQuietPeriod();
        return;
      }
      if (holding) release();
    }

    function onBlur() {
      if (quitOnRelease) {
        quitNow();
        return;
      }
      reset();
    }

    // Capture phase: runs before CodeMirror and the app shortcut handler.
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", onBlur);
      clearTimer();
      setHint(null);
    };
  }, []);
}
