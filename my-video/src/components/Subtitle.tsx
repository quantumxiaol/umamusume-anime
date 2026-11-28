import React from "react";
import {
  AbsoluteFill,
  interpolate,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import {
  normalizeSubtitleElement,
  type NormalizedSubtitle,
} from "../lib/subtitle-normalize";
import { getSubtitleUiScale, storySubtitleTheme } from "../lib/subtitle-theme";
import type { TextElement } from "../lib/types";
import { OutlinedText } from "./OutlinedText";

const clamp = {
  extrapolateLeft: "clamp",
  extrapolateRight: "clamp",
} as const;

export const SubtitleText: React.FC<{
  subtitle: NormalizedSubtitle;
  uiScale: number;
  active?: boolean;
}> = ({ subtitle, uiScale, active = true }) => {
  const textProps = {
    fontSize: storySubtitleTheme.bodyFontSize * uiScale,
    fontWeight: storySubtitleTheme.bodyWeight,
    lineHeight: storySubtitleTheme.bodyLineHeight,
    uiScale,
  };
  const textStyle = {
    whiteSpace: "pre-wrap",
    textAlign: "left",
    wordBreak: "normal",
    lineBreak: "strict",
    overflowWrap: "break-word",
  } as const;
  return (
    <>
      {subtitle.subtitleJa && (
        <OutlinedText
          {...textProps}
          role={active ? "ja" : undefined}
          style={textStyle}
        >
          {subtitle.subtitleJa}
        </OutlinedText>
      )}
      {subtitle.subtitleZh && (
        <OutlinedText
          {...textProps}
          role={active ? "zh" : undefined}
          style={{
            ...textStyle,
            marginTop: subtitle.subtitleJa
              ? storySubtitleTheme.languageGap * uiScale
              : 0,
          }}
        >
          {subtitle.subtitleZh}
        </OutlinedText>
      )}
    </>
  );
};

const Subtitle: React.FC<{
  item: TextElement;
  durationInFrames: number;
}> = ({ item, durationInFrames }) => {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  return (
    <SubtitleLayout
      item={item}
      durationInFrames={durationInFrames}
      frame={frame}
      width={width}
      height={height}
    />
  );
};

// Shared by the movie and browser-based preflight: no second approximation of layout.
export const SubtitleLayout: React.FC<{
  item: TextElement;
  durationInFrames: number;
  frame: number;
  width: number;
  height: number;
}> = ({ item, durationInFrames, frame, width, height }) => {
  const subtitle = normalizeSubtitleElement(item);
  const uiScale = getSubtitleUiScale(width, height);
  const lastFrame = Math.max(0, Math.ceil(durationInFrames) - 1);
  const enterEnd = Math.min(storySubtitleTheme.enterFrames - 1, lastFrame);
  const exitStart = Math.max(
    enterEnd,
    lastFrame - (storySubtitleTheme.exitFrames - 1),
  );
  const dividerEnd = Math.min(
    storySubtitleTheme.dividerEnterFrames - 1,
    lastFrame,
  );
  const enterOpacity =
    enterEnd === 0 ? 1 : interpolate(frame, [0, enterEnd], [0, 1], clamp);
  const exitOpacity =
    exitStart === lastFrame
      ? 1
      : interpolate(frame, [exitStart, lastFrame], [1, 0], clamp);
  const opacity = Math.min(enterOpacity, exitOpacity);
  const translateY =
    enterEnd === 0
      ? 0
      : interpolate(
          frame,
          [0, enterEnd],
          [storySubtitleTheme.enterOffsetY * uiScale, 0],
          clamp,
        );
  const dividerProgress =
    dividerEnd === 0 ? 1 : interpolate(frame, [0, dividerEnd], [0, 1], clamp);
  const hasSpeaker =
    subtitle.kind !== "narration" && Boolean(subtitle.speakerLabel);
  if (!subtitle.subtitleJa && !subtitle.subtitleZh) {
    return null;
  }

  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <AbsoluteFill
        style={{
          background: storySubtitleTheme.backdrop,
          opacity,
        }}
      />

      <div
        data-subtitle-role="box"
        style={{
          position: "absolute",
          left: width * storySubtitleTheme.leftRatio,
          width: width * storySubtitleTheme.widthRatio,
          bottom: storySubtitleTheme.bottom * uiScale,
          opacity,
          transform: `translateY(${translateY}px)`,
        }}
      >
        <div>
          {hasSpeaker ? (
            <OutlinedText
              role="speaker"
              fontSize={storySubtitleTheme.speakerFontSize * uiScale}
              fontWeight={storySubtitleTheme.speakerWeight}
              lineHeight={1.15}
              uiScale={uiScale}
              style={{
                marginBottom: 4 * uiScale,
                textAlign: "center",
                width: `${storySubtitleTheme.speakerAnchorWidthRatio * 100}%`,
              }}
            >
              {subtitle.speakerLabel}
            </OutlinedText>
          ) : null}
          <div
            style={{
              width: "100%",
              height: storySubtitleTheme.dividerHeight * uiScale,
              backgroundColor: "rgba(255, 255, 255, 0.96)",
              boxShadow: `0 ${1 * uiScale}px ${3 * uiScale}px rgba(0, 0, 0, 0.72)`,
              transform: `scaleX(${dividerProgress})`,
              transformOrigin: "left center",
            }}
          />
        </div>

        <div
          style={{
            marginLeft: storySubtitleTheme.bodyIndent * uiScale,
            marginRight: storySubtitleTheme.bodyIndent * uiScale,
            marginTop: storySubtitleTheme.dividerGap * uiScale,
          }}
        >
          <SubtitleText subtitle={subtitle} uiScale={uiScale} />
        </div>
      </div>
    </AbsoluteFill>
  );
};

export default Subtitle;
