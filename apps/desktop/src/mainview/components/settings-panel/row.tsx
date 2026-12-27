import type { ReactNode } from "react";

/** A line in a settings card: text on the left, controls on the right. */
export function Row({
	title,
	description,
	children,
}: {
	title: string;
	description: ReactNode;
	children: ReactNode;
}) {
	return (
		<div className="flex items-start justify-between gap-4 px-4 py-3.5">
			<div className="min-w-0 flex-1">
				<div className="text-[13px] font-medium text-[var(--text-primary)]">{title}</div>
				<div className="mt-0.5 text-[13px] text-[var(--text-muted)]">{description}</div>
			</div>
			<div className="flex shrink-0 items-center gap-2">{children}</div>
		</div>
	);
}
