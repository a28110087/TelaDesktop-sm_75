import { useMutation } from "@tanstack/react-query";
import { Clipboard, Copy, Download, Settings2, Sparkles, Wand2, X } from "lucide-react";
import { useMemo, useState } from "react";
import { api, ApiError } from "../../lib/api";
import { useLlmStatus } from "../../lib/queries";
import type { H3Mode, PromptAction, PromptOptimizeResult, Spec } from "../../lib/types";
import { toast } from "../../stores/toasts";
import { Badge, Button, InlineAlert, Spinner, Tooltip } from "../ui";

const TARGETS: H3Mode[] = ["T2VA", "I2VA", "FL2VA", "L2VA", "Ref2VA"];

const TARGET_LABELS: Record<H3Mode, string> = {
  T2VA: "文生视频",
  I2VA: "首帧",
  FL2VA: "首尾帧",
  L2VA: "尾帧",
  Ref2VA: "参考生视频",
};

const FIELD_LABELS: Record<string, string> = {
  integrated_multimodal_description: "integrated_multimodal_description",
  overall_soundscape: "overall_soundscape",
  non_diegetic_music: "non_diegetic_music",
  subject_definitions: "subject_definitions",
  summary: "summary",
  retention_analysis: "retention_analysis",
  detailed_description: "detailed_description",
};

const ACTIONS: { key: PromptAction; label: string }[] = [
  { key: "draft", label: "扩写" },
  { key: "rewrite", label: "改写" },
  { key: "polish", label: "润色" },
  { key: "translate", label: "中译英" },
];

function targetForSpec(spec: Spec | null): H3Mode {
  if (!spec) return "T2VA";
  const mode = spec.mode || "";
  if (mode.startsWith("ref2va") || mode === "viggle-remake") return "Ref2VA";
  if (mode === "i2v") {
    if (spec.lastFrame && !spec.firstFrame) return "L2VA";
    return "I2VA";
  }
  if (mode === "fl2va-keyframes") {
    if (spec.firstFrame && spec.lastFrame) return "FL2VA";
    if (spec.lastFrame) return "L2VA";
    return "I2VA";
  }
  return "T2VA";
}

function modeForTarget(target: H3Mode): string {
  switch (target) {
    case "Ref2VA":
      return "ref2va-multi";
    case "I2VA":
      return "i2v";
    case "FL2VA":
    case "L2VA":
      return "fl2va-keyframes";
    default:
      return "t2v";
  }
}

function labelsForSpec(spec: Spec | null, target: H3Mode) {
  if (!spec) return [];
  if (target === "Ref2VA") {
    const counts = { image: 0, video: 0, audio: 0 };
    return (spec.refs || []).map((ref) => {
      const kind = ref.kind === "video" || ref.kind === "audio" ? ref.kind : "image";
      counts[kind] += 1;
      const prefix = kind === "video" ? "Video" : kind === "audio" ? "Audio" : "Picture";
      return {
        label: `<${prefix} ${counts[kind]}>`,
        note: ref.path?.split(/[\\/]/).pop() || kind,
      };
    });
  }
  const labels: { label: string; note: string }[] = [];
  if (spec.firstFrame) labels.push({ label: "<Picture 1>", note: spec.firstFrame.split(/[\\/]/).pop() || "首帧" });
  if (spec.lastFrame) {
    labels.push({
      label: `<Picture ${labels.length + 1}>`,
      note: spec.lastFrame.split(/[\\/]/).pop() || "尾帧",
    });
  }
  return labels;
}

export function PromptAssistantPanel({
  spec = null,
  onApply,
  onOpenSettings,
  variant = "page",
}: {
  spec?: Spec | null;
  onApply?: (text: string) => void;
  onOpenSettings: () => void;
  variant?: "page" | "dialog";
}) {
  const statusQuery = useLlmStatus();
  const initialTarget = targetForSpec(spec);
  const initialText = (spec?.prompt.text || "").trim();
  const [target, setTarget] = useState<H3Mode>(initialTarget);
  const [action, setAction] = useState<PromptAction>("draft");
  // Opening the assistant from the workbench carries the current prompt into
  // the short-brief field, so the user can trim it instead of retyping.
  const [brief, setBrief] = useState(initialText);
  const [existing, setExisting] = useState(initialText);
  const [duration, setDuration] = useState(() => {
    const frames = spec?.output.frames ?? 121;
    return Number((frames / 24).toFixed(2));
  });
  const [shots, setShots] = useState(1);
  const [refs, setRefs] = useState<{ kind: "image" | "video" | "audio"; note: string }[]>([
    { kind: "image", note: "" },
  ]);
  const [firstFrame, setFirstFrame] = useState(Boolean(spec?.firstFrame));
  const [lastFrame, setLastFrame] = useState(Boolean(spec?.lastFrame));
  const [result, setResult] = useState<PromptOptimizeResult | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  const derivedLabels = useMemo(
    () => (spec ? labelsForSpec(spec, target) : []),
    [spec, target],
  );

  const status = statusQuery.data;
  const unsupported = Boolean(
    spec &&
      ["image-16mp", "image-4-8mp", "long-video", "storyboard", "inpaint", "refmod", "quantize"].includes(
        spec.mode,
      ),
  );
  const providerLabel =
    status?.provider === "local"
      ? `本地 · ${status.local.modelLabel || status.local.state}`
      : status?.provider === "cloud"
        ? `云端 · ${status.cloud.model || "未配置"}`
        : "未启用";

  const buildSpec = (): Spec => {
    if (spec) return spec;
    const mode = modeForTarget(target);
    const list = refs
      .filter((item) => item.note.trim())
      .map((item, index) => ({
        id: `r${index + 1}`,
        kind: item.kind,
        path: `standalone-${index + 1}.${item.kind === "video" ? "mp4" : item.kind === "audio" ? "wav" : "png"}`,
        name: item.note.trim(),
      }));
    return {
      mode,
      output: { frames: Math.max(1, Math.round(duration * 24)) },
      refs: list,
      firstFrame: target === "I2VA" || target === "FL2VA" ? "standalone-first.png" : "",
      lastFrame: target === "L2VA" || target === "FL2VA" ? "standalone-last.png" : "",
      prompt: { text: existing, negative: "", fileMode: false },
    } as unknown as Spec;
  };

  const optimize = useMutation({
    mutationFn: () =>
      api.optimizePrompt({
        spec: buildSpec(),
        brief,
        action,
        options: {
          durationSeconds: duration,
          shots,
          existingPrompt: action === "draft" ? "" : existing,
          target,
        },
      }),
    onMutate: () => {
      setPending(true);
      setError("");
      setResult(null);
    },
    onSuccess: (data) => setResult(data),
    onError: (err) => {
      setError(
        err instanceof ApiError
          ? `${err.message}${err.detail ? ` · ${err.detail}` : ""}`
          : String(err),
      );
    },
    onSettled: () => setPending(false),
  });

  const cancel = async () => {
    try {
      await api.cancelOptimize("");
      toast.info("已请求取消", "当前请求会尽快停止");
    } catch (err) {
      toast.error("无法取消", err instanceof ApiError ? err.message : String(err));
    }
  };

  const copy = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.prompt.text);
      toast.success("已复制提示词");
    } catch {
      toast.error("复制失败", "请手动选择文本复制");
    }
  };

  const download = () => {
    if (!result) return;
    const blob = new Blob([result.prompt.text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `h3-${result.prompt.h3Mode.toLowerCase()}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const addRef = () => setRefs((items) => [...items, { kind: "image", note: "" }]);

  return (
    <div className={variant === "dialog" ? "prompt-assistant is-dialog" : "prompt-assistant"}>
      <div className="pa-status">
        <Badge tone={status?.canOptimize ? "success" : "warn"}>{providerLabel}</Badge>
        {status?.reason && <span className="muted small">{status.reason}</span>}
        <span className="spacer" />
        <Button variant="ghost" size="sm" icon={<Settings2 size={13} />} onClick={onOpenSettings}>
          设置
        </Button>
      </div>

      <div className={variant === "dialog" ? "pa-grid is-dialog" : "pa-grid"}>
        <section className="pa-card">
          <header className="pa-card-head">
            <Wand2 size={15} />
            <h3>输入</h3>
          </header>
          <div className="pa-card-body">
            <div className="form-grid-2">
              <label className="field">
                <span className="field-label">目标格式</span>
                <select
                  className="input"
                  value={target}
                  disabled={Boolean(spec)}
                  onChange={(event) => setTarget(event.target.value as H3Mode)}
                >
                  {TARGETS.map((item) => (
                    <option key={item} value={item}>
                      {item} · {TARGET_LABELS[item]}
                    </option>
                  ))}
                </select>
                {spec && <span className="field-hint">跟随当前工作台模式</span>}
              </label>
              <label className="field">
                <span className="field-label">扩写方式</span>
                <div className="segmented pa-actions">
                  {ACTIONS.map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      className={action === item.key ? "is-active" : ""}
                      onClick={() => setAction(item.key)}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </label>
            </div>

            <div className="form-grid-2">
              <label className="field">
                <span className="field-label">时长（秒）</span>
                <input
                  className="input"
                  type="number"
                  min={1}
                  max={15}
                  step={0.1}
                  value={duration}
                  onChange={(event) => setDuration(Number(event.target.value) || 5)}
                />
              </label>
              <label className="field">
                <span className="field-label">镜头数</span>
                <input
                  className="input"
                  type="number"
                  min={1}
                  max={8}
                  value={shots}
                  onChange={(event) => setShots(Math.max(1, Number(event.target.value) || 1))}
                />
              </label>
            </div>

            <label className="field">
              <span className="field-label">
                {action === "draft" ? "简短描述" : "现有提示词"}
              </span>
              <textarea
                className="input textarea mono"
                rows={variant === "dialog" ? 5 : 8}
                value={action === "draft" ? brief : existing}
                onChange={(event) =>
                  action === "draft" ? setBrief(event.target.value) : setExisting(event.target.value)
                }
                placeholder={
                  action === "draft"
                    ? "一句话描述镜头、主体、动作与声音…"
                    : "粘贴已有提示词，按目标格式重写…"
                }
                spellCheck={false}
              />
            </label>
            {action === "draft" && initialText && brief === initialText && (
              <span className="field-hint">
                已带入当前提示词，可以删减成一句简短描述后再生成。
              </span>
            )}

            {spec ? (
              <div className="pa-labels">
                <span className="field-label">可用参考标签</span>
                {derivedLabels.length === 0 ? (
                  <span className="muted small">当前草稿没有参考素材或首尾帧</span>
                ) : (
                  derivedLabels.map((item) => (
                    <span key={item.label} className="badge badge-neutral mono">
                      {item.label} · {item.note}
                    </span>
                  ))
                )}
              </div>
            ) : (
              <div className="pa-labels">
                <div className="row gap-2">
                  <span className="field-label">参考标签（可选）</span>
                  <span className="spacer" />
                  <Button variant="ghost" size="sm" onClick={addRef}>
                    + 添加
                  </Button>
                </div>
                {refs.map((item, index) => (
                  <div className="pa-ref-row" key={index}>
                    <select
                      className="input"
                      value={item.kind}
                      onChange={(event) =>
                        setRefs((items) =>
                          items.map((value, i) =>
                            i === index
                              ? { ...value, kind: event.target.value as "image" | "video" | "audio" }
                              : value,
                          ),
                        )
                      }
                    >
                      <option value="image">Picture</option>
                      <option value="video">Video</option>
                      <option value="audio">Audio</option>
                    </select>
                    <input
                      className="input"
                      value={item.note}
                      placeholder="备注，如「女主角参考图」"
                      onChange={(event) =>
                        setRefs((items) =>
                          items.map((value, i) =>
                            i === index ? { ...value, note: event.target.value } : value,
                          ),
                        )
                      }
                    />
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label="删除参考"
                      onClick={() => setRefs((items) => items.filter((_, i) => i !== index))}
                    >
                      <X size={13} />
                    </button>
                  </div>
                ))}
                <div className="row gap-3 small">
                  <label className="row gap-1">
                    <input
                      type="checkbox"
                      checked={firstFrame}
                      onChange={(event) => setFirstFrame(event.target.checked)}
                    />
                    有首帧
                  </label>
                  <label className="row gap-1">
                    <input
                      type="checkbox"
                      checked={lastFrame}
                      onChange={(event) => setLastFrame(event.target.checked)}
                    />
                    有尾帧
                  </label>
                  <span className="muted">用于 I2VA / FL2VA / L2VA 的 Picture 编号</span>
                </div>
              </div>
            )}

            <div className="row gap-2">
              <Button
                variant="primary"
                icon={pending ? <Spinner size={14} /> : <Sparkles size={14} />}
                onClick={() => optimize.mutate()}
                disabled={pending || !status?.canOptimize || unsupported}
                loading={pending}
              >
                {pending ? "生成中…" : "生成提示词"}
              </Button>
              {pending && (
                <Button variant="secondary" onClick={() => void cancel()}>
                  取消
                </Button>
              )}
              {!status?.canOptimize && (
                <Button variant="ghost" size="sm" onClick={onOpenSettings}>
                  去配置
                </Button>
              )}
            </div>
            {unsupported && (
              <InlineAlert tone="warn" title="当前模式暂不支持">
                长视频分窗、故事板逐镜、静图与局部重绘不在本版范围；可在工具中心
                `#/tools/prompt` 单独生成 H3 提示词后手动拆分。
              </InlineAlert>
            )}
          </div>
        </section>

        <section className="pa-card">
          <header className="pa-card-head">
            <Clipboard size={15} />
            <h3>结果</h3>
            {result && (
              <>
                <span className="spacer" />
                <Badge tone="success">
                  {result.prompt.h3Mode} · {result.prompt.charCount} 字符
                </Badge>
              </>
            )}
          </header>
          <div className="pa-card-body">
            {error && (
              <InlineAlert tone="danger" title="生成失败">
                {error}
              </InlineAlert>
            )}
            {!result && !error && (
              <p className="muted small">
                生成结果会显示在这里。字段完整度、警告与参考标签都会在应用前标出。
              </p>
            )}
            {result && (
              <>
                <div className="pa-meta muted small">
                  <span>{result.meta.model || result.meta.provider}</span>
                  <span>{result.meta.elapsedMs} ms</span>
                  <span>
                    字段 {Object.keys(result.prompt.sections).length}/
                    {result.prompt.format === "ref2va" ? 6 : 3}
                  </span>
                  {result.meta.repaired && <Badge tone="warn">已补齐</Badge>}
                </div>
                <div className="pa-sections">
                  {Object.entries(result.prompt.sections).map(([field, value]) => (
                    <div className="pa-section" key={field}>
                      <code className="pa-section-label">{FIELD_LABELS[field] || field}</code>
                      <pre className="preformatted small">{value}</pre>
                    </div>
                  ))}
                </div>
                {result.prompt.missing.length > 0 && (
                  <InlineAlert tone="warn" title={`缺少 ${result.prompt.missing.length} 个字段`}>
                    {result.prompt.missing.join("、")}
                  </InlineAlert>
                )}
                {result.prompt.warnings.length > 0 && (
                  <ul className="plain-list small warn-text">
                    {result.prompt.warnings.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                )}
                <div className="row gap-2">
                  <Tooltip content="复制完整提示词">
                    <span>
                      <Button variant="secondary" size="sm" icon={<Copy size={13} />} onClick={() => void copy()}>
                        复制
                      </Button>
                    </span>
                  </Tooltip>
                  <Button variant="ghost" size="sm" icon={<Download size={13} />} onClick={download}>
                    下载 .txt
                  </Button>
                  <span className="spacer" />
                  {onApply && (
                    <Button variant="primary" size="sm" onClick={() => onApply(result.prompt.text)}>
                      应用
                    </Button>
                  )}
                </div>
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
