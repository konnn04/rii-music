// One beat for everything that moves in the player. On a fast screen (144 Hz),
// effects that each skip frames on their own still make the whole window be put
// together again for almost every frame. Those that ask here draw in the same
// one, some 35 times a second (30 on a 60 Hz screen).

let last = 0;
let drawing = 0;

/** In a requestAnimationFrame callback, with its time: draw now? Everyone in the same frame gets the same answer. */
export function onTick(now: number): boolean {
  if (now !== drawing && now - last >= 26) last = drawing = now;
  return now === drawing;
}
