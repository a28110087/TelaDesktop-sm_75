import { AudioLines, FolderOpen, Settings2 } from "lucide-react";
import type { AudioStatusEnvelope } from "../../lib/types";
import { api, ApiError } from "../../lib/api";
import { toast } from "../../stores/toasts";
import { Badge, Button, Card, CardBody, KeyValue } from "../ui";

export type AudioModelKey = "asr" | "aligner" | "clone";

const MODEL_LABEL: Record<AudioModelKey, string> = {
  asr: "Qwen3-ASR-1.7B-GGUF",
  aligner: "Qwen3-ForcedAligner-0.6B-GGUF",
  clone: "IndexTTS2.5-GGUF",
};

/**
 * Availability summary shared by both audio pages.  It never tries to download
 * audio models itself: the first release only reports what is on disk, so a
 * missing directory is an actionable path hint instead of a vague failure at
 * generation time.
 */
export function AudioStatusCard({
  status,
  loading,
  models,
  optional = [],
  onNavigate,
}: {
  status?: AudioStatusEnvelope;
  loading: boolean;
  models: AudioModelKey[];
  optional?: AudioModelKey[];
  onNavigate: (hash: string) => void;
}) {
  const dep = status?.dependency;
  const depOk = dep?.state === "ok";
  const missing = models.filter((key) => status && !status.models[key].installed);
  const optionalMissing = optional.filter((key) => status && !status.models[key].installed);
  const allModels = models.every((key) => status?.models[key].installed);
  const shown = [...models, ...optional.filter((key) => !models.includes(key))];

  return (
    <Card>
      <header className="card-header audio-status-header">
        <div className="card-icon">
          <AudioLines size={18} />
        </div>
        <div className="audio-status-heading">
          <div className="audio-status-title-row">
            <h2 className="card-title">运行环境</h2>
            <div className="audio-status-badges">
              <Badge tone={depOk ? "success" : dep?.state === "broken" ? "danger" : "warn"}>
                {depOk ? "audio.cpp 就绪" : dep?.state === "broken" ? "audio.cpp 不可用" : "audio.cpp 未安装"}
              </Badge>
              <Badge tone={allModels ? "success" : "warn"}>
                {allModels ? "模型就绪" : "模型缺失"}
              </Badge>
            </div>
          </div>
          <p className="card-subtitle">audio.cpp 与音频模型位于模型根目录的 audio_models 下</p>
        </div>
      </header>
      <CardBody>
        <div className="dep-facts">
          <KeyValue label="版本" mono>
            {dep?.version || "—"}
          </KeyValue>
          <KeyValue label="后端" mono>
            {dep?.backend || "—"}
          </KeyValue>
          <KeyValue label="路径" mono>
            <span title={dep?.path}>{dep?.path || "—"}</span>
          </KeyValue>
          <KeyValue label="模型目录" mono>
            <span title={status?.models.root}>{status?.models.root || "—"}</span>
          </KeyValue>
        </div>

        {status && (
          <div className="audio-model-list">
            {shown.map((key) => {
              const model = status.models[key];
              const isOptional = optional.includes(key) && !models.includes(key);
              return (
                <div className="audio-model-row" key={key}>
                  <div>
                    <strong>{MODEL_LABEL[key]}</strong>
                    <div className="muted small mono">{model.path}</div>
                  </div>
                  <Badge tone={model.installed ? "success" : isOptional ? "neutral" : "warn"}>
                    {model.installed
                      ? model.files.length
                        ? `${model.files.length} 个权重`
                        : "已就绪"
                      : isOptional
                        ? "可选未安装"
                        : "缺失"}
                  </Badge>
                </div>
              );
            })}
          </div>
        )}

        {loading && <p className="muted small">正在检测依赖与模型…</p>}
        {!loading && dep?.detail && !depOk && (
          <p className="field-hint warn-text">{dep.detail}</p>
        )}
        {!loading && missing.length > 0 && (
          <p className="field-hint">
            缺少 {missing.map((key) => MODEL_LABEL[key]).join("、")}。请把对应模型目录放入{" "}
            <code className="mono">{status?.models.root}</code>，ASR 与音色克隆各需要独立目录。
          </p>
        )}
        {!loading && missing.length === 0 && optionalMissing.length > 0 && (
          <p className="field-hint">
            纯文本识别已可用；{optionalMissing.map((key) => MODEL_LABEL[key]).join("、")} 尚未安装，SRT 字幕模式需要它提供时间轴。
          </p>
        )}

        <div className="row gap-2">
          <Button variant="secondary" size="sm" icon={<Settings2 size={13} />} onClick={() => onNavigate("#/settings/tools")}>
            打开依赖设置
          </Button>
          {status?.models.root && status.models.rootExists && (
            <Button
              variant="ghost"
              size="sm"
              icon={<FolderOpen size={13} />}
              onClick={() =>
                api.reveal(status.models.root).catch((err: unknown) =>
                  toast.error("无法打开模型目录", err instanceof ApiError ? err.message : String(err)),
                )
              }
            >
              打开模型目录
            </Button>
          )}
        </div>
      </CardBody>
    </Card>
  );
}
