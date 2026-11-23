import {
  AbsoluteFill,
  Img,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { IMAGE_HEIGHT, IMAGE_WIDTH } from "../lib/constants";
import { cameraCutIndex, cameraOffset } from "../lib/camera-cut";
import { spriteTransform } from "../lib/sprite-motion";
import { BackgroundElement } from "../lib/types";
import { calculateBlur, getImagePath } from "../lib/utils";
import { EmotionMark } from "./EmotionMark";

const EXTRA_SCALE = 0;

export const Background: React.FC<{
  item: BackgroundElement;
  project: string;
}> = ({ item, project }) => {
  const frame = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();
  const localMs = (frame / fps) * 1000;

  const imageRatio = IMAGE_WIDTH / IMAGE_HEIGHT;
  const compositionRatio = width / height;
  const baseWidth = compositionRatio > imageRatio ? width : height * imageRatio;
  const baseHeight =
    compositionRatio > imageRatio ? width / imageRatio : height;
  let animScale = 1 + EXTRA_SCALE;

  const currentScaleAnim = item.animations?.find(
    (anim) =>
      anim.type === "scale" && anim.startMs <= localMs && anim.endMs >= localMs,
  );

  if (currentScaleAnim) {
    const progress =
      (localMs - currentScaleAnim.startMs) /
      (currentScaleAnim.endMs - currentScaleAnim.startMs);
    animScale =
      EXTRA_SCALE +
      progress * (currentScaleAnim.to - currentScaleAnim.from) +
      currentScaleAnim.from;
  }

  const imgScale = animScale;
  const top = -(baseHeight * imgScale - height) / 2;
  const left = -(baseWidth * imgScale - width) / 2;

  const blur = calculateBlur({ item, localMs });
  const maxBlur = 25;

  const currentBlur = maxBlur * blur;
  const cut = item.cameraCuts?.[cameraCutIndex(item.cameraCuts, localMs)];
  const zoom = cut?.zoom ?? 1;
  const stageStyle: React.CSSProperties = {
    width: baseWidth * imgScale,
    height: baseHeight * imgScale,
    position: "absolute",
    top: cut ? top * zoom + height * cameraOffset(cut.centerY, zoom) : top,
    left: cut ? left * zoom + width * cameraOffset(cut.centerX, zoom) : left,
    ...(zoom !== 1
      ? { transform: `scale(${zoom})`, transformOrigin: "top left" }
      : {}),
    ...(currentBlur > 0
      ? {
          filter: `blur(${currentBlur}px)`,
          WebkitFilter: `blur(${currentBlur}px)`,
        }
      : {}),
  };
  const image = staticFile(getImagePath(project, item.imageUrl));
  if (!item.spriteLayers?.length) {
    return (
      <AbsoluteFill>
        <Img src={image} style={stageStyle} />
      </AbsoluteFill>
    );
  }

  const scaleX = (baseWidth * imgScale) / width;
  const scaleY = (baseHeight * imgScale) / height;
  return (
    <div style={stageStyle}>
      <Img
        src={image}
        style={{ width: "100%", height: "100%", display: "block" }}
      />
      {item.spriteLayers.map((layer, index) => (
        <div
          key={index}
          style={{
            position: "absolute",
            left: layer.x * scaleX,
            top: layer.y * scaleY,
            width: layer.width * scaleX,
            height: layer.height * scaleY,
            transformOrigin: "50% 100%",
            transform: layer.motion
              ? spriteTransform(layer.motion, localMs)
              : undefined,
          }}
        >
          <Img
            src={staticFile(getImagePath(project, layer.imageUrl))}
            style={{ width: "100%", height: "100%", display: "block" }}
          />
          {layer.emotionMark && (
            <EmotionMark
              cue={layer.emotionMark}
              localMs={localMs}
              actorHeight={layer.height * scaleY}
            />
          )}
        </div>
      ))}
    </div>
  );
};
