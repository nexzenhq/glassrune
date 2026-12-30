import { AppLayout } from "./components/app-layout";
import { CommandPalette } from "./components/command-palette";
import { QuitHoldOverlay } from "./components/quit-hold-overlay";
import { UpdateOverlay } from "./components/update-overlay";
import { JoinCanvasDialog } from "./components/join-canvas-dialog";
import { WindowControls } from "./components/window-controls";
import { WindowTitle } from "./components/window-title";
import { useIsStartupResolved } from "./hooks/use-workspace";
import { useFileWatcher } from "./hooks/use-file-watcher";
import { useKeyboardShortcuts } from "./hooks/use-keyboard-shortcuts";
import { useMenuEvents } from "./hooks/use-menu-events";
import { useOpenDrop } from "./hooks/use-open-drop";
import { useQuitShortcut } from "./hooks/use-quit-shortcut";
import "./lib/global-recents";
import "./lib/standalone-watch";
import "./App.css";

function App() {
	const isStartupResolved = useIsStartupResolved();

	useFileWatcher();
	useKeyboardShortcuts();
	useMenuEvents();
	useOpenDrop();
	useQuitShortcut();

	if (!isStartupResolved) {
		return (
			<>
				<WindowControls />
				<QuitHoldOverlay />
			</>
		);
	}

	return (
		<>
			<WindowTitle />
			<AppLayout />
			<CommandPalette />
			<JoinCanvasDialog />
			<WindowControls />
			<QuitHoldOverlay />
			<UpdateOverlay />
		</>
	);
}

export default App;
