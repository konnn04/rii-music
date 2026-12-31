import { create } from "zustand";

const KEY = "rii-sidebar";

/** Desktop sidebar reduced to its icons (remembered on this device). */
export const useSidebar = create<{ collapsed: boolean }>(() => ({ collapsed: localStorage.getItem(KEY) === "small" }));

export function toggleSidebar() {
  const collapsed = !useSidebar.getState().collapsed;
  useSidebar.setState({ collapsed });
  localStorage.setItem(KEY, collapsed ? "small" : "wide");
}
