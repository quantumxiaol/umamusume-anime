import type { BackgroundElement, SpriteLayer, SpriteMotion } from "./types";

export function lineCueTime(shot: BackgroundElement, localMs: number) {
  return (shot.cueOffsetMs ?? 0) + localMs;
}

export function spriteBrightness(
  cue: SpriteLayer["speakerFocus"],
  lineMs: number,
) {
  if (!cue || !cue.durationMs || lineMs >= cue.durationMs) return cue?.to ?? 1;
  const progress = Math.max(0, lineMs / cue.durationMs);
  return cue.from + (cue.to - cue.from) * progress ** 2 * (3 - 2 * progress);
}

// Use the same open interval for drawing and static-frame reuse. The exact
// endpoints are the resting pose, including when a chunk starts mid-gesture.
export function motionProgress(motion: SpriteMotion, localMs: number) {
  if (localMs <= motion.startMs || localMs >= motion.endMs) return null;
  return (localMs - motion.startMs) / (motion.endMs - motion.startMs);
}

export function spriteTransform(motion: SpriteMotion, localMs: number) {
  const t = motionProgress(motion, localMs);
  if (t === null) return undefined;
  const direction = motion.direction === "left" ? -1 : 1;
  switch (motion.type) {
    case "jump": {
      // Gather at the feet, travel in a single arc, then absorb the landing.
      const takeoff = 0.2;
      const landing = 0.76;
      if (t < takeoff || t > landing) {
        const before = t < takeoff;
        const phase = before ? t / takeoff : (t - landing) / (1 - landing);
        const squash =
          (before ? 0.028 : 0.038) * Math.sin(Math.PI * phase) ** 2;
        return `scaleY(${1 - squash})`;
      }
      const flight = (t - takeoff) / (landing - takeoff);
      return `translateY(${-5.6 * 4 * flight * (1 - flight)}%)`;
    }
    case "sway": {
      // A broad first lean and a smaller return. Skew keeps both soles planted.
      const lean = Math.sin(2 * Math.PI * t) * Math.sin(Math.PI * t);
      return `skewX(${direction * -3.8 * (1 - 0.45 * t) * lean}deg)`;
    }
    case "nod":
      return `scaleY(${1 - 0.026 * Math.sin(Math.PI * t) ** 2})`;
    case "tilt":
      return `rotate(${direction * 5.5 * Math.sin(Math.PI * t) ** 2}deg)`;
    case "spin": {
      const turn = t * t * (3 - 2 * t);
      const arc = Math.sin(2 * Math.PI * turn);
      return `translateX(${direction * 3 * arc}%) rotateY(${direction * 360 * turn}deg)`;
    }
  }
}
