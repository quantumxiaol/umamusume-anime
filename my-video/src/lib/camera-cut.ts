import type { CameraCut } from "./types";

// Holds are static. Both the composition and the chunk planner must switch
// at the same original frame, including a seek into the middle of a hold.
export function cameraCutIndex(cuts: CameraCut[], localMs: number): number {
  // Fractional Sequence starts can put a frame a few ulps below an exact ms.
  const localMicros = Math.round(localMs * 1000);
  for (let i = cuts.length - 1; i >= 0; i--) {
    if (localMicros >= cuts[i].atMs * 1000) return i;
  }
  return -1;
}

export function cameraOffset(center: number, zoom: number): number {
  return Math.max(1 - zoom, Math.min(0, 0.5 - center * zoom));
}
