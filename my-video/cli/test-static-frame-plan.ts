import assert from "node:assert/strict";
import { cameraCutIndex, cameraOffset } from "../src/lib/camera-cut";
import { staticFramePlan } from "../src/lib/static-frame-plan";
import { spriteTransform } from "../src/lib/sprite-motion";
import type { SpriteMotion, Timeline } from "../src/lib/types";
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
    staticFramePlan(gestures, fps, fps, fps * 4, fps * 5 - 1).representatives,
    [fps * 4],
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
console.log(
  "static frame plan: boundaries, fractional timing, holds, chunks, animation fallback passed",
);
