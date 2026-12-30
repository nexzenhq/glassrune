import type { ReactNode } from "react";
import { Dialog as D } from "@base-ui/react/dialog";
import { cn } from "@/lib/utils";

export const Dialog = D.Root;

export const DialogContent = ({
	title,
	className,
	children,
	...props
}: Omit<D.Popup.Props, "title"> & { title: ReactNode }) => (
	<D.Portal>
		<D.Backdrop className="fixed inset-0 z-[110] bg-black/25" />
		<D.Popup
			// App shortcuts wait while a dialog is open.
			onKeyDown={(event) => event.stopPropagation()}
			className={cn(
				"surface-card surface-card-opaque fixed top-1/2 left-1/2 z-[110] flex max-h-[calc(100svh-2rem)] w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto rounded-2xl p-5 outline-none",
				className,
			)}
			{...props}
		>
			<D.Title className="text-[15px] font-medium text-[var(--text-primary)]">
				{title}
			</D.Title>
			{children}
		</D.Popup>
	</D.Portal>
);
