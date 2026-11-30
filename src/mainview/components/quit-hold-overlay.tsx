import { useSyncExternalStore } from "react";
import { QUIT_HOLD_DURATION_MS, readQuitHint, subscribeQuitHint } from "@/hooks/use-quit-shortcut";
import { detectPlatform } from "@/lib/platform";

const SHORTCUT = detectPlatform() === "macos" ? "⌘Q" : "Ctrl+Q";

/** Centered glass pill shown while the quit shortcut is guarded. In hold mode
 *  an accent fill sweeps left to right over the hold duration. */
export function QuitHoldOverlay() {
  const hint = useSyncExternalStore(subscribeQuitHint, readQuitHint, readQuitHint);
  if (!hint) return null;

  const message =
    hint.mode === "hold"
      ? `Hold ${SHORTCUT} or press twice to quit`
      : `Press ${SHORTCUT} again to quit`;

  return (
    <div
      role="status"
      aria-live="assertive"
      className="pointer-events-none fixed inset-x-0 top-[22%] z-[1000] flex justify-center px-4"
    >
      <div className="surface-card quit-hold-pill relative overflow-hidden px-7 py-3.5 text-[22px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
        {hint.mode === "hold" && hint.holding && (
          <span
            key={hint.pressId}
            aria-hidden
            className="quit-hold-progress absolute inset-y-0 left-0"
            style={{ animationDuration: `${QUIT_HOLD_DURATION_MS}ms` }}
          />
        )}
        <span className="relative">{message}</span>
      </div>
    </div>
  );
}
