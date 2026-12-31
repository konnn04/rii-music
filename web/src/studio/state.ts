import { create } from "zustand";
import { usePlayer } from "@/player/store";

/** The "look & lyrics" drawer, and the CSS being tried in its editor (not saved yet).
    `lyricsTools`: the full player asks its lyrics for the timing / search dialog. */
export const useStudio = create<{ panel: boolean; draft: string | null; lyricsTools: boolean }>(() => ({ panel: false, draft: null, lyricsTools: false }));

/** Open the drawer; `show` also opens the full player behind it (desktop). */
export function openStudioPanel(show = false) {
  if (show && matchMedia("(min-width: 1024px)").matches) usePlayer.getState().setLyricsFull(true);
  useStudio.setState({ panel: true });
}
export const closeStudioPanel = () => useStudio.setState({ panel: false, draft: null });
