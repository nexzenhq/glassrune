import {
	closeCurrentWindow,
	minimizeCurrentWindow,
	toggleMaximizeCurrentWindow,
} from "@/lib/native";
import { HAS_WINDOW_CONTROLS } from "@/lib/platform";

const CONTROLS = [
	{ label: "Minimize", path: "M2 6h8", onClick: minimizeCurrentWindow },
	{ label: "Maximize", path: "M2.5 2.5h7v7h-7z", onClick: toggleMaximizeCurrentWindow },
	{ label: "Close", path: "M2.5 2.5l7 7m0-7-7 7", onClick: closeCurrentWindow },
];

/** Minimize, maximize and close for platforms where the native title bar is
 *  hidden without replacement buttons. Sized like the Windows 11 ones. */
export function WindowControls() {
	if (!HAS_WINDOW_CONTROLS) return null;
	return (
		<div className="electrobun-webkit-app-region-no-drag fixed top-0 right-0 z-[60] flex h-8">
			{CONTROLS.map(({ label, path, onClick }) => (
				<button
					key={label}
					type="button"
					aria-label={label}
					title={label}
					onClick={() => void onClick()}
					className={`grid w-[46px] place-items-center text-[var(--text-secondary)] outline-offset-[-2px] ${
						label === "Close"
							? "hover:bg-[#c42b1c] hover:text-white"
							: "hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)]"
					}`}
				>
					<svg
						viewBox="0 0 12 12"
						aria-hidden
						className="size-3"
						fill="none"
						stroke="currentColor"
						strokeWidth="1.2"
					>
						<path d={path} />
					</svg>
				</button>
			))}
		</div>
	);
}
