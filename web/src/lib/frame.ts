// The desktop app's window has no system frame on Windows: the page draws the
// title bar. An older app (or macOS / Linux) keeps the system's, and then the
// "frame_state" command is missing or says so.

import { create } from "zustand";
import { isDesktop } from "./desktop";

export const useFrame = create<{ custom: boolean; maximized: boolean }>(() => ({ custom: false, maximized: false }));

const invoke = <T>(cmd: string, args?: Record<string, unknown>) => window.__TAURI__?.core?.invoke<T>(cmd, args);

let started = false;
export function initFrame() {
  if (started || !isDesktop()) return;
  started = true;
  const read = async () => {
    try {
      const st = await invoke<{ custom: boolean; maximized: boolean }>("frame_state");
      if (!st?.custom) return;
      useFrame.setState(st);
      document.documentElement.style.setProperty("--titlebar-h", "36px");
    } catch {
      /* the system frame is there */
    }
  };
  void read();
  let timer = 0;
  window.addEventListener("resize", () => {
    if (!useFrame.getState().custom) return;
    clearTimeout(timer);
    timer = window.setTimeout(() => void read(), 120);
  });
}

export const frameCmd = (cmd: "minimize" | "maximize" | "close" | "drag") => void invoke("frame_cmd", { cmd })?.catch(() => {});
