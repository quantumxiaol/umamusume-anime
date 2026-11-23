import { Img } from "remotion";
import { markPhase } from "../lib/emotion-mark";
import type { EmotionMarkCue } from "../lib/types";

declare const require: {
  context: (
    directory: string,
    recursive: boolean,
    pattern: RegExp,
  ) => { (key: string): string; keys(): string[] };
};

// The tracked resource directory exists even when the local sticker pack is absent.
const artwork = require.context(
  "../../../resource",
  true,
  /^\.\/manga_stickers\/svg\/[a-z]+\.svg$/,
);
const available = new Set(artwork.keys());

export function EmotionMark({
  cue,
  localMs,
  actorHeight,
}: {
  cue: EmotionMarkCue;
  localMs: number;
  actorHeight: number;
}) {
  const state = markPhase(cue, localMs);
  if (!state) return null;
  const key = `./manga_stickers/svg/${cue.type}.svg`;
  if (!available.has(key))
    throw new Error(`Missing emotion mark: resource/${key.slice(2)}`);
  const { phase, progress } = state;
  const drop = cue.type === "tears" || cue.type === "sweat";
  let opacity = 1;
  let scale = 1;
  let dy = 0;
  if (phase === "enter") {
    opacity = progress;
    scale =
      1 - 0.32 * (1 - progress) ** 2 + 0.07 * Math.sin(Math.PI * progress) ** 2;
  } else if (phase === "exit") {
    opacity = 1 - progress;
    dy = drop ? 0.32 * progress : cue.type === "heart" ? -0.25 * progress : 0;
  }
  const size = actorHeight * cue.size;
  return (
    <Img
      src={artwork(key)}
      style={{
        position: "absolute",
        left: `${cue.x * 100}%`,
        top: `${cue.y * 100}%`,
        width: size,
        height: size,
        maxWidth: "none",
        opacity,
        transform: `translate(-50%, ${-50 + 100 * dy}%) scale(${scale})`,
      }}
    />
  );
}
