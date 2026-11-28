import { CharacterAlignmentResponseModel } from "@elevenlabs/elevenlabs-js/api";
import { z } from "zod";

const BackgroundTransitionTypeSchema = z.union([
  z.literal("fade"),
  z.literal("blur"),
  z.literal("none"),
]);

const TimelineElementSchema = z.object({
  startMs: z.number(),
  endMs: z.number(),
});

const ElementAnimationSchema = TimelineElementSchema.extend({
  type: z.literal("scale"),
  from: z.number(),
  to: z.number(),
});

const SpriteMotionSchema = z
  .object({
    type: z.enum(["jump", "sway", "nod", "tilt", "spin"]),
    direction: z.enum(["left", "right"]).optional(),
    startMs: z.number().int().nonnegative(),
    endMs: z.number().int().positive(),
  })
  .refine(({ startMs, endMs }) => endMs > startMs);

const EmotionMarkSchema = z
  .object({
    type: z.enum([
      "anger",
      "tears",
      "sweat",
      "surprise",
      "sparkle",
      "confusion",
      "heart",
    ]),
    startMs: z.number().int().nonnegative(),
    endMs: z.number().int().positive(),
    x: z.number(),
    y: z.number(),
    size: z.number().positive(),
  })
  .refine(({ startMs, endMs }) => endMs > startMs);

const SpriteLayerSchema = z.object({
  imageUrl: z.string(),
  x: z.number().int(),
  y: z.number().int(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  speakerFocus: z
    .object({
      from: z.number().min(0).max(1),
      to: z.number().min(0).max(1),
      durationMs: z.number().int().nonnegative(),
    })
    .optional(),
  motion: SpriteMotionSchema.optional(),
  emotionMark: EmotionMarkSchema.optional(),
});

const CameraCutSchema = z.object({
  atMs: z.number().int().nonnegative(),
  zoom: z.number().min(1),
  centerX: z.number().min(0).max(1),
  centerY: z.number().min(0).max(1),
});

const BackgroundElementSchema = TimelineElementSchema.extend({
  id: z.string().optional(),
  sourceLineId: z.string().optional(),
  cueOffsetMs: z.number().int().nonnegative().optional(),
  imageUrl: z.string(),
  spriteLayers: z.array(SpriteLayerSchema).optional(),
  cameraCuts: z
    .array(CameraCutSchema)
    .refine((cuts) =>
      cuts.every((cut, i) => i === 0 || cut.atMs > cuts[i - 1].atMs),
    )
    .optional(),
  enterTransition: BackgroundTransitionTypeSchema.optional(),
  exitTransition: BackgroundTransitionTypeSchema.optional(),
  animations: z.array(ElementAnimationSchema).optional(),
});

const SubtitleKindSchema = z.enum(["dialogue", "narration"]);

const SubtitlePositionSchema = z.enum(["top", "bottom", "center"]);

const TextElementSchema = TimelineElementSchema.extend({
  id: z.string().optional(),
  kind: SubtitleKindSchema.optional(),
  speakerId: z.string().optional(),
  speakerLabel: z.string().optional(),
  continuePanel: z.boolean().optional(),
  subtitleJa: z.string().optional(),
  subtitleZh: z.string().optional(),
  text: z.string().optional(),
  position: SubtitlePositionSchema.optional(),
  animations: z.array(ElementAnimationSchema).optional(),
}).refine(
  ({ text, subtitleJa, subtitleZh }) =>
    Boolean(text?.trim() || subtitleJa?.trim() || subtitleZh?.trim()),
  {
    message: "Subtitle requires text, subtitleJa, or subtitleZh",
  },
);

const AudioElementSchema = TimelineElementSchema.extend({
  audioUrl: z.string(),
});

const TimelineSchema = z.object({
  shortTitle: z.string(),
  presentation: z.enum(["classic", "vn"]).optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  elements: z.array(BackgroundElementSchema),
  text: z.array(TextElementSchema),
  audio: z.array(AudioElementSchema),
});

export type BackgroundTransitionType = z.infer<
  typeof BackgroundTransitionTypeSchema
>;

export type TimelineElement = z.infer<typeof TimelineElementSchema>;
export type ElementAnimation = z.infer<typeof ElementAnimationSchema>;
export type SpriteMotion = z.infer<typeof SpriteMotionSchema>;
export type SpriteLayer = z.infer<typeof SpriteLayerSchema>;
export type EmotionMarkCue = z.infer<typeof EmotionMarkSchema>;
export type CameraCut = z.infer<typeof CameraCutSchema>;
export type BackgroundElement = z.infer<typeof BackgroundElementSchema>;
export type SubtitleKind = z.infer<typeof SubtitleKindSchema>;
export type SubtitlePosition = z.infer<typeof SubtitlePositionSchema>;
export type TextElement = z.infer<typeof TextElementSchema>;
export type AudioElement = z.infer<typeof AudioElementSchema>;
export type Timeline = z.infer<typeof TimelineSchema>;

export {
  AudioElementSchema,
  BackgroundElementSchema,
  BackgroundTransitionTypeSchema,
  ElementAnimationSchema,
  SubtitleKindSchema,
  SubtitlePositionSchema,
  TextElementSchema,
  TimelineElementSchema,
  TimelineSchema,
};

export const StoryScript = z.object({
  text: z.string(),
});

export const StoryWithImages = z.object({
  result: z.array(
    z.object({
      text: z.string(),
      imageDescription: z.string(),
    }),
  ),
});

export const VoiceDescriptorSchema = z.object({
  id: z.string(),
  name: z.string(),
});

export type VoiceDescriptor = z.infer<typeof VoiceDescriptorSchema>;

export interface StoryMetadataWithDetails {
  shortTitle: string;
  content: ContentItemWithDetails[];
}

export interface ContentItemWithDetails {
  text: string;
  imageDescription: string;
  uid: string;
  audioTimestamps: CharacterAlignmentResponseModel;
}
