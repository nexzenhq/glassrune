import { create } from "zustand";

export type CommandPaletteIntent = "search" | "create-file";

interface UIState {
  isCommandPaletteOpen: boolean;
  commandPaletteIntent: CommandPaletteIntent;
  commandPaletteSearch: string;

  openCommandPalette: (intent?: CommandPaletteIntent) => void;
  closeCommandPalette: () => void;
  /** Close the palette if it already shows `intent`, else open or switch to it. */
  toggleCommandPalette: (intent: CommandPaletteIntent) => void;
  setCommandPaletteSearch: (search: string) => void;
}

export const useUIStore = create<UIState>((set, get) => ({
  isCommandPaletteOpen: false,
  commandPaletteIntent: "search",
  commandPaletteSearch: "",

  openCommandPalette: (intent = "search") =>
    set({ isCommandPaletteOpen: true, commandPaletteIntent: intent, commandPaletteSearch: "" }),
  closeCommandPalette: () =>
    set({
      isCommandPaletteOpen: false,
      commandPaletteIntent: "search",
      commandPaletteSearch: "",
    }),
  toggleCommandPalette: (intent) => {
    const { isCommandPaletteOpen, commandPaletteIntent, openCommandPalette, closeCommandPalette } =
      get();
    if (isCommandPaletteOpen && commandPaletteIntent === intent) closeCommandPalette();
    else openCommandPalette(intent);
  },
  setCommandPaletteSearch: (search: string) => set({ commandPaletteSearch: search }),
}));
