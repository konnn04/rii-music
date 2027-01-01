// Loader for the live sound enhancer (web/public/sound-enhance.js).
import { create } from "zustand";

/** What the enhancer found in the song that is playing (for the sound dialog). */
export type EnhanceInfo = { cutoff: number; ready: boolean };
export const useEnhanceInfo = create<EnhanceInfo>(() => ({ cutoff: 0, ready: false }));

export type Enhancer = { node: AudioWorkletNode; set(amount: number): void };

export async function createEnhancer(ctx: AudioContext): Promise<Enhancer | null> {
  if (!ctx.audioWorklet) return null; // needs HTTPS or localhost
  try {
    await ctx.audioWorklet.addModule("/sound-enhance.js");
    const node = new AudioWorkletNode(ctx, "rii-enhance", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      channelCount: 2,
      channelCountMode: "explicit",
    });
    node.port.onmessage = (e: MessageEvent<EnhanceInfo>) => {
      const was = useEnhanceInfo.getState();
      if (was.cutoff !== e.data.cutoff || was.ready !== e.data.ready) useEnhanceInfo.setState(e.data);
    };
    return { node, set: (amount) => node.port.postMessage({ amount }) };
  } catch (e) {
    console.warn("sound enhancer unavailable", e);
    return null;
  }
}
