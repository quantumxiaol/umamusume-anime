import { useMemo } from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import {
  buildCaptionRuns,
  captionAtFrame,
  type CaptionRun,
} from "../lib/novel-presentation";
import { normalizeSubtitleElement } from "../lib/subtitle-normalize";
import {
  gameDialogueAlignment,
  getSubtitleUiScale,
  storySubtitleTheme,
} from "../lib/subtitle-theme";
import type { TextElement } from "../lib/types";
import { OutlinedText } from "./OutlinedText";
import { SubtitleText } from "./Subtitle";

export const NovelCaptionLayout: React.FC<{
  run?: CaptionRun;
  lineIndex: number;
  width: number;
  height: number;
}> = ({ run, lineIndex, width, height }) => {
  const scale = getSubtitleUiScale(width, height);
  const first = run && normalizeSubtitleElement(run.items[0]);
  const label = first?.kind === "dialogue" ? first.speakerLabel : undefined;
  const left = width * gameDialogueAlignment.nameplateLeftRatio;
  const indent = width * gameDialogueAlignment.textLeftRatio - left;
  const textWidth =
    width * storySubtitleTheme.widthRatio -
    2 * storySubtitleTheme.bodyIndent * scale;
  return (
    <AbsoluteFill
      style={{
        pointerEvents: "none",
        background: storySubtitleTheme.backdrop,
      }}
    >
      {run && (
        <div
          data-subtitle-role="box"
          style={{
            position: "absolute",
            left,
            width: indent + textWidth,
            bottom: storySubtitleTheme.bottom * scale,
          }}
        >
          {label && (
            <div
              style={{
                width: width * gameDialogueAlignment.nameplateWidthRatio,
              }}
            >
              <OutlinedText
                role="speaker"
                fontSize={storySubtitleTheme.speakerFontSize * scale}
                fontWeight={storySubtitleTheme.speakerWeight}
                uiScale={scale}
                lineHeight={1.15}
                style={{ textAlign: "center", marginBottom: 4 * scale }}
              >
                {label}
              </OutlinedText>
              <div
                style={{
                  height: storySubtitleTheme.dividerHeight * scale,
                  background:
                    "linear-gradient(90deg, transparent, rgba(255,255,255,.8) 22%, rgba(255,255,255,.8) 78%, transparent)",
                }}
              />
            </div>
          )}
          <div
            style={{
              display: "grid",
              marginLeft: indent,
              marginTop: label ? storySubtitleTheme.dividerGap * scale : 0,
            }}
          >
            {run.items.map((item, index) => {
              const active = index === lineIndex;
              return (
                <div
                  key={index}
                  aria-hidden={!active}
                  style={{
                    gridArea: "1 / 1",
                    minWidth: 0,
                    visibility: active ? "visible" : "hidden",
                  }}
                >
                  <SubtitleText
                    subtitle={normalizeSubtitleElement(item)}
                    uiScale={scale}
                    active={active}
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}
    </AbsoluteFill>
  );
};

export const NovelCaptions: React.FC<{ items: TextElement[] }> = ({
  items,
}) => {
  const runs = useMemo(() => buildCaptionRuns(items), [items]);
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const state = captionAtFrame(runs, frame, fps);
  return (
    state && (
      <NovelCaptionLayout
        run={runs[state.runIndex]}
        lineIndex={state.lineIndex}
        width={width}
        height={height}
      />
    )
  );
};
