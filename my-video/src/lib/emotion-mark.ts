import type { EmotionMarkCue } from "./types";

// The renderer and the chunk planner must agree even at fractional Sequence starts.
export function markPhase(cue: EmotionMarkCue, localMs: number) {
  const elapsed = Math.round(localMs * 1000) / 1000 - cue.startMs;
  const duration = cue.endMs - cue.startMs;
  if (elapsed < 0 || elapsed >= duration) return null;
  const enter = Math.min(130, duration / 4);
  const exit = Math.min(155, duration / 4);
  if (elapsed < enter)
    return { phase: "enter", progress: elapsed / enter } as const;
  if (elapsed > duration - exit) {
    return {
      phase: "exit",
      progress: (elapsed - duration + exit) / exit,
    } as const;
  }
  return { phase: "hold", progress: 1 } as const;
}
