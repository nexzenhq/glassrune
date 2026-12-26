import { Component, type ErrorInfo, type ReactNode } from "react";
import * as editorApi from "@/hooks/editor-api";

interface Props {
	children: ReactNode;
}

interface State {
	error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
	state: State = { error: null };

	static getDerivedStateFromError(error: Error): State {
		return { error };
	}

	componentDidCatch(error: Error, info: ErrorInfo) {
		console.error("[ErrorBoundary]", error, info.componentStack);
	}

	handleRetry = () => {
		// Close the active file to avoid re-triggering the same crash
		const activeFilePath = editorApi.getActiveFilePath();
		if (activeFilePath) editorApi.closeActiveTab();
		this.setState({ error: null });
	};

	render() {
		if (this.state.error) {
			return (
				<div className="h-screen overflow-auto bg-[#1e1e1e] p-8 font-mono text-[13px] text-[#ff6b6b]">
					<h2 className="mb-4">Something went wrong</h2>
					<pre className="break-words whitespace-pre-wrap">
						{this.state.error.message}
					</pre>
					<pre className="mt-4 text-[13px] break-words whitespace-pre-wrap text-[#888]">
						{this.state.error.stack}
					</pre>
					<button
						type="button"
						onClick={this.handleRetry}
						className="mt-6 rounded border border-[#555] bg-[#333] px-4 py-2 text-[#ccc]"
					>
						Try again
					</button>
				</div>
			);
		}

		return this.props.children;
	}
}
