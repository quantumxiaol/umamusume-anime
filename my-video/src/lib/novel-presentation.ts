import type { TextElement } from "./types";

const maxPanelGapMs = 150;

export type CaptionRun = {
  startMs: number;
  endMs: number;
  items: TextElement[];
};

export function buildCaptionRuns(items: TextElement[]): CaptionRun[] {
  const runs: CaptionRun[] = [];
  for (const item of [...items].sort((a, b) => a.startMs - b.startMs)) {
    const last = runs[runs.length - 1];
    const first = last?.items[0];
    if (
      last &&
      item.continuePanel &&
      item.kind === "dialogue" &&
      item.speakerLabel &&
      item.speakerLabel === first.speakerLabel &&
      first.kind === "dialogue" &&
      item.startMs >= last.endMs &&
      item.startMs - last.endMs <= maxPanelGapMs
    ) {
      last.items.push(item);
      last.endMs = item.endMs;
    } else {
      runs.push({ startMs: item.startMs, endMs: item.endMs, items: [item] });
    }
  }
  return runs;
}

function lastStarted(items: { startMs: number }[], frame: number, fps: number) {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (items[mid].startMs * fps <= frame * 1000) low = mid + 1;
    else high = mid;
  }
  return low - 1;
}

export function captionAtFrame(
  runs: CaptionRun[],
  bodyFrame: number,
  fps: number,
) {
  const runIndex = lastStarted(runs, bodyFrame, fps);
  const run = runs[runIndex];
  if (!run) return null;
  if (bodyFrame * 1000 >= run.endMs * fps) {
    const next = runs[runIndex + 1];
    return next && next.startMs - run.endMs <= maxPanelGapMs
      ? { runIndex: -1, lineIndex: -1 }
      : null;
  }
  const index = lastStarted(run.items, bodyFrame, fps);
  const lineIndex =
    bodyFrame * 1000 < run.items[index].endMs * fps ? index : -1;
  return { runIndex, lineIndex };
}

export function titlePhase(frame: number, duration: number, fps: number) {
  if (duration <= 1) return { ink: 1, veil: 1 };
  const enter = Math.min(1, frame / Math.max(1, Math.round(fps * 0.1)));
  const leave = Math.min(
    1,
    (duration - 1 - frame) / Math.max(1, Math.round(fps * 0.18)),
  );
  return { ink: Math.min(0.4 + 0.6 * enter, leave), veil: leave };
}
