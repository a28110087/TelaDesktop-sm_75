import { ChevronDown, ChevronUp, Copy, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { FPS, formatFrames, framesForDuration, isFrameGridValid, nearestGrid } from "../../lib/spec";
import type { StoryboardShot } from "../../lib/types";
import { Badge, IconButton, Input, Select } from "../ui";

/** How a shot decides its length: inherit the global frames, or override. */
type LengthMode = "inherit" | "frames" | "seconds";

/**
 * Resolve the frame count a shot will actually render at.
 *
 * `frames` wins over `seconds` (the engine does the same), `seconds` is snapped
 * with the same `framesForDuration` the backend uses, and a shot that specifies
 * neither falls back to the global `--frames` value. Keep this in one place:
 * the card badge, the timeline and the page's totals must not disagree.
 */
export function shotFrames(shot: StoryboardShot, globalFrames: number): number {
  if (typeof shot.frames === "number" && shot.frames > 0) return shot.frames;
  // 300 s is the engine's ceiling for a shot's `seconds` (long-video bound);
  // passing it keeps the snapping identical to `validate.storyboard_totals`.
  // The floor is 1 frame, not 1 second: a shot may legitimately be a single
  // frame, and a 1 s floor would rewrite 1 / 5 / 22-frame shots to 39 frames.
  if (typeof shot.seconds === "number" && shot.seconds > 0) return framesForDuration(shot.seconds, 300, 1 / FPS);
  return globalFrames;
}

/**
 * One shot. Only the keys tela reads are editable (`prompt` / `frames` /
 * `seconds` / `seed` / `prompt_neg`); anything else would be dropped by
 * `storyboard_payload` on the way to the engine, so it is not offered here.
 */
export function ShotCard({
  shot,
  index,
  total,
  globalFrames,
  onChange,
  onMove,
  onDuplicate,
  onRemove,
  disabled = false,
}: {
  shot: StoryboardShot;
  index: number;
  total: number;
  globalFrames: number;
  onChange: (next: StoryboardShot) => void;
  onMove: (delta: number) => void;
  onDuplicate: () => void;
  onRemove: () => void;
  disabled?: boolean;
}) {
  const lengthMode: LengthMode =
    typeof shot.frames === "number" ? "frames" : typeof shot.seconds === "number" ? "seconds" : "inherit";
  const resolved = shotFrames(shot, globalFrames);
  const gridOk = isFrameGridValid(resolved);
  // Unique per shot: the index is the shot's position, so the label/input pair
  // stays unambiguous for screen readers even with 100 cards on the page.
  const promptNegId = `shot-${index}-prompt-neg`;

  // Hold the caret while the parent hands back a normalized copy of the shot:
  // the draft is only trusted while the incoming prompt is still the value we
  // last emitted, so a shot that was moved/duplicated into this slot never shows
  // the previous occupant's text. Same idea as PromptEditor's `lastEmitted`.
  const [promptDraft, setPromptDraft] = useState<string | null>(null);
  const lastEmitted = useRef("");
  useEffect(() => {
    if (promptDraft !== null && shot.prompt !== lastEmitted.current) setPromptDraft(null);
  }, [promptDraft, shot.prompt]);
  const promptValue = promptDraft !== null && shot.prompt === lastEmitted.current ? promptDraft : shot.prompt;

  const writePrompt = (value: string) => {
    setPromptDraft(value);
    lastEmitted.current = value;
    onChange({ ...shot, prompt: value });
  };

  // `prompt_neg` is a real per-shot key (`normalize_shot` keeps it and the
  // import path round-trips it), but the backend *drops* a blank one instead of
  // storing `""`. Mirror that: an empty / whitespace-only value deletes the key
  // so the saved shot stays canonical and the dirty signature does not churn
  // between `undefined` and `""`. The text itself is kept exactly as typed —
  // trimming on every keystroke would eat the space between words.
  const writePromptNeg = (value: string) => {
    const next: StoryboardShot = { ...shot };
    if (value.trim()) next.prompt_neg = value;
    else delete next.prompt_neg;
    onChange(next);
  };

  const changeLengthMode = (mode: LengthMode) => {
    const next: StoryboardShot = { ...shot };
    delete next.frames;
    delete next.seconds;
    if (mode === "frames") next.frames = resolved;
    // Three decimals, not one. The engine's frame grid is 17k+5, so on the 24 fps
    // timeline the useful granularity is 1/24 s ≈ 0.0417 s: rounding to one
    // decimal (e.g. 90 帧 -> 3.8 s) makes `framesForDuration` come back to 107 帧,
    // i.e. merely switching the dropdown to 秒数 silently rewrites the shot's
    // length for 60 of the 201 grid values. Three decimals round-trip every grid
    // value exactly, so the toggle is a pure representation change. `shotFrames`
    // reads the value back with a 1-frame floor, so the 1 帧 still rounds to 1.
    if (mode === "seconds") next.seconds = Math.round((resolved / FPS) * 1000) / 1000;
    onChange(next);
  };

  return (
    <article className="shot-card" data-shot={index + 1} data-field={`storyboard.shots.${index}`}>
      <header className="shot-head">
        <span className="shot-index" aria-hidden>
          {index + 1}
        </span>
        <Badge tone={gridOk ? "neutral" : "warn"}>{formatFrames(resolved)}</Badge>
        <span className="spacer" />
        <IconButton label={`上移第 ${index + 1} 镜`} onClick={() => onMove(-1)} disabled={disabled || index === 0}>
          <ChevronUp size={13} />
        </IconButton>
        <IconButton
          label={`下移第 ${index + 1} 镜`}
          onClick={() => onMove(1)}
          disabled={disabled || index === total - 1}
        >
          <ChevronDown size={13} />
        </IconButton>
        <IconButton label={`复制第 ${index + 1} 镜`} onClick={onDuplicate} disabled={disabled}>
          <Copy size={13} />
        </IconButton>
        <IconButton
          label={`删除第 ${index + 1} 镜`}
          tone="danger"
          onClick={onRemove}
          disabled={disabled || total <= 1}
        >
          <Trash2 size={13} />
        </IconButton>
      </header>

      <textarea
        className="input shot-prompt"
        rows={4}
        value={promptValue}
        placeholder="这一镜要发生什么：主体、动作、镜头、光线、声音…"
        onChange={(event) => writePrompt(event.target.value)}
        aria-label={`第 ${index + 1} 镜提示词`}
        spellCheck={false}
        disabled={disabled}
        // Matches the `field` the backend puts on rule-30 issues, so
        // IssueList's 定位字段 can scroll the offending control into view.
        data-field={`storyboard.shots.${index}.prompt`}
      />

      <div className="shot-fields">
        <label className="field">
          <span className="field-label">时长来源</span>
          <Select
            value={lengthMode}
            onChange={(event) => changeLengthMode(event.target.value as LengthMode)}
            aria-label={`第 ${index + 1} 镜时长来源`}
            disabled={disabled}
          >
            <option value="inherit">跟随全局（{formatFrames(globalFrames)}）</option>
            <option value="frames">指定帧数</option>
            <option value="seconds">指定秒数</option>
          </Select>
        </label>

        {lengthMode === "frames" && (
          // A <div>, not a <label>: the snap button is a second interactive
          // element, and a label may only own one control.
          <div className="field" data-field={`storyboard.shots.${index}.frames`}>
            <span className="field-label">帧数（1 或 5+17k）</span>
            <Input
              type="number"
              min={1}
              value={shot.frames ?? resolved}
              onChange={(event) => {
                const value = Number(event.target.value);
                onChange({ ...shot, frames: Number.isFinite(value) ? Math.max(1, Math.round(value)) : 1 });
              }}
              aria-label={`第 ${index + 1} 镜帧数`}
              disabled={disabled}
            />
            {!gridOk && (
              <button
                type="button"
                className="link-btn"
                onClick={() => onChange({ ...shot, frames: nearestGrid(resolved) })}
                disabled={disabled}
              >
                吸附到 {nearestGrid(resolved)}
              </button>
            )}
            <span className="field-hint">必须是 1 或 ≥5 的 17k+5 帧；不在网格上引擎会拒绝整块故事板。</span>
          </div>
        )}

        {lengthMode === "seconds" && (
          <label className="field" data-field={`storyboard.shots.${index}.seconds`}>
            <span className="field-label">秒数</span>
            <Input
              type="number"
              step="0.001"
              // One frame is the shortest shot the engine accepts, so the floor
              // is 1/24 s rather than a whole second.
              min={1 / FPS}
              value={shot.seconds ?? 1}
              onChange={(event) => {
                const value = Number(event.target.value);
                onChange({ ...shot, seconds: Number.isFinite(value) && value > 0 ? value : 1 / FPS });
              }}
              aria-label={`第 ${index + 1} 镜秒数`}
              disabled={disabled}
            />
            <span className="field-hint">
              换算成帧时吸附到 1 或 17k+5 网格（约 {formatFrames(resolved)}）。
            </span>
          </label>
        )}

        <label className="field">
          <span className="field-label">seed（可空）</span>
          <Input
            type="number"
            min={0}
            value={shot.seed ?? ""}
            placeholder="跟随全局"
            onChange={(event) => {
              const next: StoryboardShot = { ...shot };
              const raw = event.target.value.trim();
              if (!raw) delete next.seed;
              else next.seed = Math.max(0, Math.round(Number(raw) || 0));
              onChange(next);
            }}
            aria-label={`第 ${index + 1} 镜 seed`}
            disabled={disabled}
          />
        </label>
      </div>

      {/* Secondary, single-row control: `prompt_neg` is part of the engine's
          shot whitelist but is only used occasionally, so it stays a compact
          line under the length/seed fields instead of a second prompt box. */}
      <label
        className="field shot-neg"
        htmlFor={promptNegId}
        data-field={`storyboard.shots.${index}.prompt_neg`}
      >
        <span className="field-label">
          负面提示词（<code className="mono">prompt_neg</code>，可空）
        </span>
        <Input
          id={promptNegId}
          value={shot.prompt_neg ?? ""}
          placeholder="这一镜不想出现的内容；留空会从镜头里删掉这个字段"
          onChange={(event) => writePromptNeg(event.target.value)}
          aria-label={`第 ${index + 1} 镜负面提示词`}
          disabled={disabled}
        />
      </label>

      {!shot.prompt.trim() && (
        <p className="field-error" role="alert">
          这一镜还没有提示词，引擎会拒绝整块故事板。
        </p>
      )}
    </article>
  );
}
