import assert from "node:assert/strict";
import { cameraCutIndex, cameraOffset } from "../src/lib/camera-cut";
import { markPhase } from "../src/lib/emotion-mark";
import {
  buildCaptionRuns,
  captionAtFrame,
  titlePhase,
} from "../src/lib/novel-presentation";
import { staticFramePlan } from "../src/lib/static-frame-plan";
import {
  lineCueTime,
  spriteBrightness,
  spriteTransform,
} from "../src/lib/sprite-motion";
import type { EmotionMarkCue, SpriteMotion, Timeline } from "../src/lib/types";
import type { z } from "zod";
import type { TimelineSchema } from "../src/lib/types";

const timeline = {
  elements: [
    { startMs: 0, endMs: 5100, imageUrl: "a" },
    { startMs: 5100, endMs: 6000, imageUrl: "b" },
  ],
  text: [{ startMs: 3, endMs: 4999, id: "a", subtitleJa: "hello" }],
  audio: [],
} as unknown as z.infer<typeof TimelineSchema>;
const plan = staticFramePlan(timeline, 60, 60, 0, 419);
const rep = (f: number) => plan.representatives[plan.indices[f]];
assert.equal(plan.indices.length, 420);
assert.equal(rep(0), rep(59)); // Static intro.
assert.notEqual(rep(60), rep(61)); // Fractional subtitle entry.
assert.equal(rep(100), rep(200)); // Stable caption hold.
assert.notEqual(rep(359), rep(360)); // Caption exit into the gap.
assert.notEqual(rep(365), rep(366)); // Background boundary.
const slice = staticFramePlan(timeline, 60, 60, 120, 200);
assert.deepEqual(slice.representatives, [120]); // Chunk begins mid-hold.
const animated = {
  ...timeline,
  elements: [
    {
      ...timeline.elements[0],
      animations: [
        { type: "scale", startMs: 0, endMs: 5000, from: 1, to: 1.1 },
      ],
    },
  ],
} as z.infer<typeof TimelineSchema>;
assert.equal(
  staticFramePlan(animated, 60, 60, 100, 200).representatives.length,
  101,
);

const cues: SpriteMotion[] = [
  { type: "jump", startMs: 153, endMs: 713 },
  { type: "sway", startMs: 610, endMs: 1510 },
  { type: "nod", startMs: 1732, endMs: 2212 },
  { type: "tilt", direction: "left", startMs: 2127, endMs: 2727 },
  { type: "spin", startMs: 2760, endMs: 3610 },
];
const gestures: Timeline = {
  shortTitle: "Cues",
  elements: [
    {
      startMs: 17,
      endMs: 4000,
      imageUrl: "stage",
      spriteLayers: cues.map((motion, i) => ({
        imageUrl: String(i),
        x: 0,
        y: 0,
        width: 16,
        height: 32,
        motion,
      })),
    },
  ],
  text: [],
  audio: [],
};
for (const cue of cues) {
  assert.equal(spriteTransform(cue, cue.startMs), undefined);
  assert.ok(spriteTransform(cue, (cue.startMs + cue.endMs) / 2));
  assert.equal(spriteTransform(cue, cue.endMs), undefined);
}
for (const type of ["sway", "tilt", "spin"] as const) {
  const right = { type, startMs: 100, endMs: 900, direction: "right" as const };
  assert.notEqual(
    spriteTransform(right, 300),
    spriteTransform({ ...right, direction: "left" }, 300),
  );
}
const mark: EmotionMarkCue = {
  type: "heart",
  startMs: 483,
  endMs: 2483,
  x: 0.8,
  y: 0.12,
  size: 0.1,
};
const short: EmotionMarkCue = {
  ...mark,
  type: "tears",
  startMs: 680,
  endMs: 735,
};
assert.equal(markPhase(mark, 483 - 1e-10)?.phase, "enter");
assert.equal(markPhase(mark, 613)?.phase, "hold");
assert.equal(markPhase(mark, 2440)?.phase, "exit");
assert.equal(markPhase(mark, 2483), null);
assert.equal(markPhase(short, 706)?.phase, "hold");
const actor = { imageUrl: "actor", x: 0, y: 0, width: 64, height: 128 };
const handoff = { from: 0.76, to: 1, durationMs: 160 };
assert.equal(spriteBrightness(handoff, 0), 0.76);
assert.equal(spriteBrightness(handoff, 80), 0.88);
assert.equal(spriteBrightness(handoff, 160), 1);
const handoffStage = {
  ...gestures.elements[0],
  spriteLayers: [{ ...actor, speakerFocus: handoff }],
};
const split: Timeline = {
  ...gestures,
  elements: [
    { ...handoffStage, endMs: 80 },
    { startMs: 80, endMs: 117, imageUrl: "cup" },
    { ...handoffStage, startMs: 117, endMs: 1000, cueOffsetMs: 100 },
  ],
};
for (const fps of [30, 60]) {
  const first = Math.ceil(fps + fps * 0.117);
  const splitPlan = staticFramePlan(split, fps, fps, first, fps * 2 - 1);
  const level = (frame: number) =>
    spriteBrightness(
      handoff,
      lineCueTime(split.elements[2], ((frame - fps) * 1000) / fps - 117),
    );
  assert.ok(level(first) > 0.88);
  for (const [offset, index] of splitPlan.indices.entries()) {
    assert.equal(
      level(first + offset),
      level(splitPlan.representatives[index]),
    );
  }
  assert.ok(splitPlan.representatives.length <= 6);
}
const marked: Timeline = {
  ...gestures,
  elements: [
    {
      ...gestures.elements[0],
      spriteLayers: [
        { ...actor, emotionMark: mark },
        { ...actor, emotionMark: short, motion: cues[0] },
      ],
    },
  ],
};
for (const fps of [30, 60]) {
  const start = fps + (17 * fps) / 1000;
  const poses = (frame: number) =>
    cues.map((cue) => spriteTransform(cue, ((frame - start) / fps) * 1000));
  // Mid-gesture chunk boundaries and overlapping cues on different actors.
  for (const [first, last] of [
    [0, fps * 5 - 1],
    [fps + 11, fps * 3 + 8],
  ]) {
    const chunk = staticFramePlan(gestures, fps, fps, first, last);
    for (const [offset, index] of chunk.indices.entries()) {
      assert.deepEqual(
        poses(chunk.representatives[index]),
        poses(first + offset),
      );
    }
  }
  assert.deepEqual(
    staticFramePlan(gestures, fps, fps, Math.ceil(fps * 4.7), fps * 5 - 1)
      .representatives,
    [Math.ceil(fps * 4.7)],
  );
  const markState = (frame: number) => {
    const ms = ((frame - start) / fps) * 1000;
    return [
      markPhase(mark, ms),
      markPhase(short, ms),
      spriteTransform(cues[0], ms),
    ];
  };
  for (const [first, last] of [
    [0, 4 * fps],
    [Math.floor(1.7 * fps), Math.floor(3.8 * fps)],
  ]) {
    const chunk = staticFramePlan(marked, fps, fps, first, last);
    for (const [offset, index] of chunk.indices.entries()) {
      assert.deepEqual(
        markState(chunk.representatives[index]),
        markState(first + offset),
      );
    }
  }
  assert.deepEqual(
    staticFramePlan(marked, fps, fps, 2 * fps, 3 * fps).representatives,
    [2 * fps],
  );
}
const cuts = [
  { atMs: 483, zoom: 2, centerX: 0.8, centerY: 0.4 },
  { atMs: 983, zoom: 1, centerX: 0.5, centerY: 0.5 },
];
const framed: Timeline = {
  shortTitle: "Cuts",
  text: [],
  audio: [],
  elements: [{ startMs: 17, endMs: 2017, imageUrl: "stage", cameraCuts: cuts }],
};
assert.equal(cameraCutIndex(cuts, 482.99), -1);
assert.equal(cameraCutIndex(cuts, 483 - 1e-10), 0);
assert.equal(cameraOffset(0, 2), 0);
assert.equal(cameraOffset(1, 2), -1);
assert.equal(cameraOffset(0.5, 2), -0.5);
for (const fps of [30, 60]) {
  const first = Math.ceil(fps + (17 * fps) / 1000);
  const cutFrame = fps * 1.5;
  const last = fps * 3 - 1;
  assert.deepEqual(
    staticFramePlan(framed, fps, fps, first, last).representatives,
    [first, cutFrame, fps * 2],
  );
  // A chunk starting within a close-up holds that same framing through the next cut.
  assert.deepEqual(
    staticFramePlan(framed, fps, fps, cutFrame + 3, last).representatives,
    [cutFrame + 3, fps * 2],
  );
}
const speaker = {
  kind: "dialogue" as const,
  speakerId: "sky",
  speakerLabel: "星云天空",
  subtitleJa: "はい。",
};
const vn: Timeline = {
  shortTitle: "共犯者",
  presentation: "vn",
  elements: [{ startMs: 0, endMs: 2000, imageUrl: "stage" }],
  text: [
    { ...speaker, startMs: 17, endMs: 400 },
    {
      ...speaker,
      startMs: 500,
      endMs: 903,
      speakerId: "uma_sky",
      continuePanel: true,
      subtitleZh: "稍等。",
    },
    {
      ...speaker,
      speakerId: "trainer",
      speakerLabel: "训练员",
      startMs: 1003,
      endMs: 1250,
    },
    { ...speaker, startMs: 1501, endMs: 1800 },
  ],
  audio: [],
};
const runs = buildCaptionRuns(vn.text);
assert.deepEqual(buildCaptionRuns([...vn.text].reverse()), runs);
assert.deepEqual(
  runs.map((run) => run.items.length),
  [2, 1, 1],
);
for (const fps of [30, 60]) {
  const at = (ms: number) =>
    captionAtFrame(runs, Math.ceil((ms * fps) / 1000), fps);
  assert.equal(at(0), null);
  assert.deepEqual(at(17), { runIndex: 0, lineIndex: 0 });
  assert.deepEqual(at(400), { runIndex: 0, lineIndex: -1 });
  assert.deepEqual(at(500), { runIndex: 0, lineIndex: 1 });
  assert.deepEqual(at(903), { runIndex: -1, lineIndex: -1 });
  assert.deepEqual(at(1003), { runIndex: 1, lineIndex: 0 });
  assert.equal(at(1250), null);
  assert.equal(at(1800), null);
  assert.deepEqual(titlePhase(Math.floor(fps / 2), fps, fps), {
    ink: 1,
    veil: 1,
  });
  assert.deepEqual(titlePhase(fps - 1, fps, fps), { ink: 0, veil: 0 });
  const visible = (frame: number) =>
    frame < fps
      ? titlePhase(frame, fps, fps)
      : captionAtFrame(runs, frame - fps, fps);
  for (const start of [0, fps + Math.ceil(fps * 0.43)]) {
    const chunk = staticFramePlan(vn, fps, fps, start, 3 * fps - 1);
    for (const [offset, index] of chunk.indices.entries()) {
      assert.deepEqual(
        visible(start + offset),
        visible(chunk.representatives[index]),
      );
    }
    assert.ok(chunk.representatives.length < chunk.indices.length / 2);
  }
}
console.log(
  "static frame plan: boundaries, fractional timing, holds, chunks, animation fallback passed",
);
