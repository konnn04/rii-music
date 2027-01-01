import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { isDesktop } from "./desktop";

// Which desktop app fits this computer, with the direct link to its installer.

type FileKey = "windows" | "macArm" | "macIntel" | "linux";
export type Os = "windows" | "mac" | "linux";
export type AppDownload = { os: Os; version: string; files: { key: FileKey; url: string }[] };

type UAData = { getHighEntropyValues?: (hints: string[]) => Promise<{ architecture?: string }> };

/** null: nothing to offer (phones, tablets, Chromebooks, TVs, ARM Linux). */
export function computerOs(ua: string, touchPoints: number): Os | null {
  if (/Android|iPhone|iPad|Mobile|CrOS|Xbox/.test(ua)) return null;
  if (ua.includes("Windows NT")) return "windows";
  if (ua.includes("Macintosh")) return touchPoints > 1 ? null : "mac"; // iPads say they are Macs
  if (/X11;.*Linux x86_64/.test(ua)) return "linux";
  return null;
}

/** Chromium tells which chip a Mac has; Safari and Firefox don't, so both files are offered there. */
async function fileKeys(os: Os): Promise<FileKey[]> {
  if (os !== "mac") return [os];
  const data = (navigator as Navigator & { userAgentData?: UAData }).userAgentData;
  const arch = await data?.getHighEntropyValues?.(["architecture"]).then((v) => v.architecture, () => undefined);
  return arch === "arm" ? ["macArm"] : arch === "x86" ? ["macIntel"] : ["macArm", "macIntel"];
}

const os = typeof navigator === "undefined" || isDesktop() ? null : computerOs(navigator.userAgent, navigator.maxTouchPoints);

/** The installer(s) for this computer; undefined while unknown or when there is none. */
export function useAppDownload(): AppDownload | undefined {
  const { data } = useQuery({
    queryKey: ["appDownloads"],
    enabled: !!os,
    staleTime: 60 * 60_000,
    retry: 1,
    queryFn: async (): Promise<AppDownload> => {
      const [d, keys] = await Promise.all([api<{ version: string; files: Partial<Record<FileKey, string>> }>("/api/app/downloads"), fileKeys(os!)]);
      return { os: os!, version: d.version, files: keys.flatMap((key) => (d.files[key] ? [{ key, url: d.files[key] }] : [])) };
    },
  });
  return data?.files.length ? data : undefined;
}
