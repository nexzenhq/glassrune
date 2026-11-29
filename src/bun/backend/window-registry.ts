// Port of Writer's `AppState` window lookups (state.rs) and the routing
// decisions from `lib.rs`. Electrobun-free so it stays unit-testable; the
// native wiring lives in src/bun/index.ts.

import type { PendingOpenPayload } from "../../shared/rpc";
import type { WindowState } from "./window-state";

export interface RegisteredWindow {
  id: number;
  isMain: boolean;
  state: WindowState;
}

export class WindowRegistry<W extends RegisteredWindow> {
  private readonly windows = new Map<number, W>();

  add(win: W) {
    this.windows.set(win.id, win);
  }

  remove(id: number): W | undefined {
    const win = this.windows.get(id);
    this.windows.delete(id);
    return win;
  }

  get(id: number): W | undefined {
    return this.windows.get(id);
  }

  all(): W[] {
    return [...this.windows.values()];
  }

  main(): W | undefined {
    return this.all().find((w) => w.isMain);
  }

  /** A window hosting or about to host `path` (pending opens count, so two
   *  quick requests don't race before the new window hydrates). */
  findByWorkspace(path: string): W | undefined {
    return this.all().find(
      (w) => w.state.workspaceRoot === path || w.state.hasPendingWorkspace(path),
    );
  }

  /** A standalone window hosting or about to host `path`. */
  findByStandaloneFile(path: string): W | undefined {
    return this.all().find((w) => w.state.standaloneFile === path || w.state.hasPendingFile(path));
  }
}

/** What to do with a Finder / Dock open (Writer's `RunEvent::Opened`). */
export type OpenRoute =
  | { action: "queue"; windowId: number }
  | { action: "reveal"; windowId: number }
  | { action: "startup" }
  | { action: "newWindow" }
  | { action: "queueMain"; windowId: number }
  | { action: "none" };

export function routeOpen<W extends RegisteredWindow>(
  registry: WindowRegistry<W>,
  payload: PendingOpenPayload,
  isVisible: (win: W) => boolean,
): OpenRoute {
  const existing = payload.workspace
    ? registry.findByWorkspace(payload.workspace)
    : payload.file
      ? registry.findByStandaloneFile(payload.file)
      : undefined;
  if (!payload.workspace && !payload.file) return { action: "none" };
  if (existing) {
    // A workspace window gets the payload (it may carry a file); a
    // standalone window already hosting the exact file is just raised.
    return payload.workspace
      ? { action: "queue", windowId: existing.id }
      : { action: "reveal", windowId: existing.id };
  }
  const main = registry.main();
  if (!main) return { action: "newWindow" };
  if (main.state.trySetStartupOpen(payload)) return { action: "startup" };
  // Warm start with the main window visible: keep its editor state and open
  // a new window. Otherwise the hidden main window is still hydrating, so
  // queue the open for its startup drainer.
  return isVisible(main) ? { action: "newWindow" } : { action: "queueMain", windowId: main.id };
}
