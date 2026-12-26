let focused: HTMLElement | null = null;

/** Stop or resume input for the whole page. Held while the app saves and quits,
 *  so nothing can be typed after a window's last save. */
export function holdInput(isHeld: boolean) {
	if (document.body.inert === isHeld) return;
	if (isHeld) {
		focused =
			document.activeElement instanceof HTMLElement ? document.activeElement : null;
		// Going inert drops focus only on the next render, too late for the next key.
		focused?.blur();
	}
	document.body.inert = isHeld;
	if (!isHeld) focused?.focus();
}
