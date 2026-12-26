import "./wdyr";
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { ErrorBoundary } from "./components/error-boundary";
import { installTitleBarDoubleClick, setFlushHandler } from "./lib/native";
import { flushSaves } from "./lib/save";
import { mark } from "./lib/startup-metrics";

mark("script-eval");
installTitleBarDoubleClick();
setFlushHandler(flushSaves);

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
	<React.StrictMode>
		<ErrorBoundary>
			<App />
		</ErrorBoundary>
	</React.StrictMode>,
);
