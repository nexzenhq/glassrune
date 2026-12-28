import { Button } from "@/components/ui/button";
import { dismissEditorNotice, useEditorNoticeStore } from "./editor-notice-store";

export function EditorNoticeBanner() {
	const message = useEditorNoticeStore((s) => s.message);
	const action = useEditorNoticeStore((s) => s.action);
	if (!message) return null;
	return (
		<output
			data-over-sites
			className="surface-card pointer-events-auto absolute top-[var(--chrome-height)] left-1/2 z-30 flex max-w-[90%] -translate-x-1/2 items-center text-[13px] text-[var(--text-secondary)]"
		>
			<button
				type="button"
				onClick={dismissEditorNotice}
				className="cursor-pointer border-0 px-3 py-2 text-left"
			>
				{message}
			</button>
			{action && (
				<Button
					variant="text"
					size="inline"
					className="mr-3 font-medium text-[var(--accent)]"
					onClick={() => {
						dismissEditorNotice();
						action.run();
					}}
				>
					{action.label}
				</Button>
			)}
		</output>
	);
}
