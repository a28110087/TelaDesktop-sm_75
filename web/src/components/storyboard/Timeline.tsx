import { FPS, formatFrames } from "../../lib/spec";
import type { StoryboardShot } from "../../lib/types";
import { shotFrames } from "./ShotCard";

/**
 * Horizontal duration bar. Widths come from the resolved per-shot frame counts,
 * so the strip matches the shots the engine will actually draw rather than the
 * text the user typed.
 *
 * The trailing total is OUR sum over shots — tela does not sum shot lengths
 * under `--shots`, so the label is an estimate, not a number the engine reports.
 * It sits outside the `role="list"` box so it is not announced as a shot.
 */
export function Timeline({ shots, globalFrames }: { shots: StoryboardShot[]; globalFrames: number }) {
  if (shots.length === 0) {
    return (
      <div className="shot-timeline-row">
        <span className="muted small">还没有镜头</span>
      </div>
    );
  }

  const frames = shots.map((shot) => shotFrames(shot, globalFrames));
  const total = frames.reduce((sum, value) => sum + value, 0);
  let elapsed = 0;
  return (
    <div className="shot-timeline-row">
      <div className="shot-timeline" role="list" aria-label="镜头时间轴">
        {shots.map((_shot, index) => {
          const start = elapsed;
          elapsed += frames[index];
          return (
            <span
              key={index}
              role="listitem"
              className="shot-timeline-seg"
              style={{ flexGrow: frames[index] }}
              title={`第 ${index + 1} 镜 · ${formatFrames(frames[index])} · ${(start / FPS).toFixed(2)}–${(
                elapsed / FPS
              ).toFixed(2)} 秒`}
            >
              {index + 1}
            </span>
          );
        })}
      </div>
      <span className="shot-timeline-total muted small">估算合计 {formatFrames(total)}（引擎不求和）</span>
    </div>
  );
}
