import type { WebviewRequests } from "../../shared/rpc";
import { commitPendingEdits } from "@/lib/pending-edits";
import { isSaveInFlight } from "@/lib/save";
import { useEditorStore } from "@/stores/editor-store";

type AcceptRemoteEdit = WebviewRequests["accept_remote_edit"];

/** Show a synced version before it reaches the disk. Checking and reloading happen
 *  in one go, so anything typed afterwards builds on the new version, and anything
 *  typed before makes sync wait instead of being thrown away. */
export function acceptRemoteEdit({
	path,
	expected,
	next,
}: AcceptRemoteEdit["params"]): AcceptRemoteEdit["response"] {
	commitPendingEdits();
	const { openFiles, reloadFromDisk } = useEditorStore.getState();
	const file = openFiles.get(path);
	if (!file) return "not-open";
	if (file.isDirty || file.isLoading || isSaveInFlight(path)) return "busy";
	if (file.diskContent === next) return "accepted";
	if (file.diskContent !== expected) return "busy";
	reloadFromDisk(path, next);
	return "accepted";
}
