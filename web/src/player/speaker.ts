// Loa phát: which speaker or headphones this device plays through. Browsers only
// name the speakers after microphone permission (asked when the list is opened;
// the microphone is closed again at once), or show their own picker (Firefox).

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { toast } from "@/components/ui/Toast";
import { t } from "@/i18n";
import { engine, isIOS } from "./engine";

export type Speaker = { id: string; label: string };

/** The chosen speaker (id "" = the system's default one); `using` is false while it can't be used. */
export const useSpeaker = create<Speaker & { using: boolean }>()(
  persist((): Speaker & { using: boolean } => ({ id: "", label: "", using: true }), { name: "rii-speaker", partialize: ({ id, label }) => ({ id, label }) as Speaker & { using: boolean } }),
);

type Picker = { selectAudioOutput?: () => Promise<MediaDeviceInfo> };
const media = () => navigator.mediaDevices as (MediaDevices & Picker) | undefined;

/** Computers only: phones switch speakers in the system, and hide them from pages. */
export const speakersSupported =
  !isIOS &&
  !/Android|Mobile/i.test(navigator.userAgent) &&
  !!media()?.enumerateDevices &&
  typeof HTMLMediaElement !== "undefined" &&
  "setSinkId" in HTMLMediaElement.prototype;

export const hasOwnPicker = () => !!media()?.selectAudioOutput;

/** The speakers, or null while the browser won't name them yet. */
export async function listSpeakers(): Promise<Speaker[] | null> {
  const all = (await media()!.enumerateDevices()).filter((d) => d.kind === "audiooutput");
  const named = all.filter((d) => d.deviceId && d.label);
  if (!named.length) return null;
  // "default" and "communications" repeat a real speaker.
  return named.filter((d) => d.deviceId !== "default" && d.deviceId !== "communications").map((d) => ({ id: d.deviceId, label: d.label }));
}

/** Ask for the permission that makes the browser name the speakers. */
export async function unlockSpeakers(): Promise<Speaker[] | null> {
  const s = await media()!.getUserMedia({ audio: true });
  try {
    const list = await listSpeakers();
    await follow(false); // the speaker of last time may be usable again
    return list;
  } finally {
    s.getTracks().forEach((x) => x.stop());
  }
}

export async function pickSpeaker(s: Speaker) {
  await engine.setSpeaker(s.id);
  useSpeaker.setState({ ...s, using: true });
}

/** The browser's own picker (Firefox). */
export async function openOwnPicker() {
  const d = await media()!.selectAudioOutput!();
  await pickSpeaker({ id: d.deviceId === "default" ? "" : d.deviceId, label: d.label });
}

/** Move to the chosen speaker when it can be used, to the system's one when it can't. */
async function follow(quiet: boolean) {
  const { id, label, using } = useSpeaker.getState();
  if (!id) return;
  const list = await listSpeakers().catch(() => null);
  if (!list) return;
  const here = list.some((s) => s.id === id);
  if (here === using) return;
  try {
    await engine.setSpeaker(here ? id : "");
    useSpeaker.setState({ using: here });
    if (!quiet) toast(t(here ? "sound.speaker.back" : "sound.speaker.gone", { name: label }));
  } catch {
    /* stays where it was */
  }
}

/** Start on the speaker chosen last time, and follow it being unplugged and plugged back. */
export function initSpeaker() {
  if (!speakersSupported) return;
  const { id, label } = useSpeaker.getState();
  // Refused: unplugged, or the permission was for one visit only.
  const lost = () => {
    useSpeaker.setState({ using: false });
    toast(t("sound.speaker.lost", { name: label }));
  };
  engine.onSpeakerLost = lost;
  if (id) engine.setSpeaker(id).then(() => follow(true), lost);
  media()!.addEventListener("devicechange", () => void follow(false));
}
