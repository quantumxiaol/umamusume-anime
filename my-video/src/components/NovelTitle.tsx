import {
  AbsoluteFill,
  Freeze,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { titlePhase } from "../lib/novel-presentation";
import { getSubtitleUiScale } from "../lib/subtitle-theme";
import type { BackgroundElement } from "../lib/types";
import { Background } from "./Background";

export const NovelTitle: React.FC<{
  title: string;
  firstShot?: BackgroundElement;
  project: string;
  duration: number;
}> = ({ title, firstShot, project, duration }) => {
  const frame = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();
  const scale = getSubtitleUiScale(width, height);
  const phase = titlePhase(frame, duration, fps);
  const fontSize = title.length > 32 ? 68 : title.length > 18 ? 82 : 98;
  return (
    <AbsoluteFill style={{ backgroundColor: "#19202b" }}>
      {firstShot && (
        <Freeze frame={0}>
          <Background item={firstShot} project={project} />
        </Freeze>
      )}
      <AbsoluteFill
        style={{
          opacity: phase.veil,
          background:
            "linear-gradient(0deg, rgba(16,22,33,.82), transparent 82%), linear-gradient(90deg, rgba(20,26,37,.7), rgba(20,26,37,.28) 70%, rgba(20,26,37,.16))",
        }}
      />
      <div
        style={{
          position: "absolute",
          left: "14%",
          right: "12%",
          bottom: "23%",
          opacity: phase.ink,
          color: "#fff9ed",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 18 * scale,
            marginBottom: 16 * scale,
            color: "#f0d1a4",
            font: `600 ${24 * scale}px 'PingFang SC', 'Noto Sans CJK SC', sans-serif`,
            letterSpacing: 4 * scale,
          }}
        >
          <span
            style={{
              width: 48 * scale,
              height: 2 * scale,
              backgroundColor: "currentColor",
            }}
          />
          赛马娘同人故事
        </div>
        <div
          style={{
            fontFamily:
              "'Songti SC', 'Noto Serif CJK SC', 'Hiragino Mincho ProN', serif",
            fontWeight: 700,
            fontSize: fontSize * scale,
            lineHeight: 1.22,
            letterSpacing: 3 * scale,
            textWrap: "balance",
            overflowWrap: "anywhere",
            whiteSpace: "pre-line",
            textShadow: `0 ${2 * scale}px ${9 * scale}px rgba(10,16,26,.55)`,
          }}
        >
          {title}
        </div>
      </div>
    </AbsoluteFill>
  );
};
