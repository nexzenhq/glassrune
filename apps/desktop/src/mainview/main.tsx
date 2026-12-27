import "./wdyr";
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { ErrorBoundary } from "./components/error-boundary";
import { holdInput } from "./lib/input-hold";
import {
	installTitleBarDoubleClick,
	listen,
	setFlushHandler,
	setRemoteEditHandler,
} from "./lib/native";
import { acceptRemoteEdit } from "./lib/remote-edit";
import { flushSaves } from "./lib/save";
import { mark } from "./lib/startup-metrics";
import { subscribeToDrive } from "./stores/drive-store";
import { subscribeToUpdates } from "./stores/update-store";

mark("script-eval");
installTitleBarDoubleClick();
setFlushHandler(() => {
	holdInput(true);
	return flushSaves();
});
void listen("input:resume", () => holdInput(false));
setRemoteEditHandler(acceptRemoteEdit);
subscribeToUpdates();
subscribeToDrive();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
	<React.StrictMode>
		<ErrorBoundary>
			<App />
		</ErrorBoundary>
	</React.StrictMode>,
);
