import { useMutation } from "@tanstack/react-query";
import { FileAudio, Mic, Play } from "lucide-react";
import { useState } from "react";
import { api, ApiError } from "../lib/api";
import { useAudioStatus } from "../lib/queries";
import { basename } from "../lib/format";
import { PathPicker } from "../components/PathPicker";
import { AudioJobPanel } from "../components/audio/AudioJobPanel";
import { AudioStatusCard } from "../components/audio/AudioStatusCard";
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  InlineAlert,
  Select,
  usePageMeta,
} from "../components/ui";
import { toast } from "../stores/toasts";

const LANGUAGES: { value: string; label: string }[] = [
  { value: "auto", label: "自动检测" },
  { value: "zh", label: "中文" },
  { value: "en", label: "English" },
  { value: "yue", label: "粤语" },
  { value: "ja", label: "日本語" },
  { value: "ko", label: "한국어" },
  { value: "fr", label: "Français" },
  { value: "de", label: "Deutsch" },
  { value: "es", label: "Español" },
  { value: "it", label: "Italiano" },
  { value: "pt", label: "Português" },
  { value: "ru", label: "Русский" },
];

/** `#/audio/asr` — transcribe audio or the audio track of a video. */
export function AudioAsrPage({ onNavigate }: { onNavigate: (hash: string) => void }) {
  usePageMeta("语音识别", "从音频或视频中提取语音并生成文本或 SRT 字幕");
  const statusQuery = useAudioStatus();
  const status = statusQuery.data;
  const [sourcePath, setSourcePath] = useState("");
  const [language, setLanguage] = useState("auto");
  const [outputFormat, setOutputFormat] = useState<"text" | "srt">("text");
  const [jobId, setJobId] = useState<string | null>(null);

  const depOk = status?.dependency.state === "ok";
  const asrOk = Boolean(status?.models.asr.installed);
  const alignerOk = Boolean(status?.models.aligner.installed);
  const srtReady = outputFormat !== "srt" || (alignerOk && language !== "auto");
  const serveBlocked = Boolean(status?.serveRunning);
  const canSubmit = depOk && asrOk && srtReady && sourcePath.trim().length > 0 && !serveBlocked;

  const submit = useMutation({
    mutationFn: () =>
      api.audioAsr({ sourcePath: sourcePath.trim(), language, outputFormat, title: `语音识别 · ${basename(sourcePath)}` }),
    onSuccess: (result) => {
      setJobId(result.job.id);
      toast.success("语音识别任务已入队", "结果会显示在本页，也可到队列查看日志");
    },
    onError: (err) => toast.error("无法开始语音识别", err instanceof ApiError ? err.message : String(err)),
  });

  return (
    <div className="page audio-page">
      <div className="dub-head">
        <div className="dub-head-title">
          <h2>
            <Mic size={18} /> 语音识别
          </h2>
          <p className="muted small">
            使用 audio.cpp 的 Qwen3-ASR 识别语音；视频会自动提取音轨，SRT 模式额外使用 Qwen3-ForcedAligner 生成时间轴。
          </p>
        </div>
        <div className="dub-head-actions">
          <Button
            variant="primary"
            icon={<Play size={14} />}
            loading={submit.isPending}
            disabled={!canSubmit}
            onClick={() => submit.mutate()}
          >
            开始识别
          </Button>
        </div>
      </div>

      {serveBlocked && (
        <InlineAlert tone="warn" title="tela serve 正在运行">
          音频推理与 tela serve 共用同一块 GPU；请先到「服务」页停止 serve 再开始识别。
        </InlineAlert>
      )}

      <div className="audio-grid">
        <div className="audio-main">
          <Card>
            <CardHeader title="输入文件" subtitle="音频或视频，视频会先提取音轨" icon={<FileAudio size={18} />} />
            <CardBody>
              <label className="field">
                <span className="field-label">音频 / 视频文件</span>
                <PathPicker
                  value={sourcePath}
                  onChange={setSourcePath}
                  kind="file"
                  title="选择音频或视频文件"
                  filters={[
                    {
                      label: "音频与视频",
                      pattern: "*.wav;*.mp3;*.flac;*.m4a;*.aac;*.ogg;*.opus;*.mp4;*.mov;*.mkv;*.webm;*.avi;*.m4v",
                    },
                  ]}
                  hint="支持常见音频格式与 mp4 / mov / mkv / webm 等视频格式。"
                />
              </label>

              <div className="audio-form-row">
                <label className="field">
                  <span className="field-label">语言</span>
                  <Select value={language} onChange={(event) => setLanguage(event.target.value)}>
                    {LANGUAGES.map((item) => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </Select>
                  {outputFormat === "srt" && language === "auto" && (
                    <span className="field-hint warn-text">SRT 模式需要明确指定语言，无法使用自动检测。</span>
                  )}
                </label>
                <label className="field">
                  <span className="field-label">输出格式</span>
                  <Select
                    value={outputFormat}
                    onChange={(event) => setOutputFormat(event.target.value as "text" | "srt")}
                  >
                    <option value="text">纯文本</option>
                    <option value="srt">SRT 字幕（带时间轴）</option>
                  </Select>
                </label>
              </div>

              {outputFormat === "srt" && !alignerOk && (
                <InlineAlert tone="warn" title="缺少对齐器模型">
                  请先把 Qwen3-ForcedAligner-0.6B-GGUF 放到模型目录的 audio_models 下；缺少对齐器时无法可靠生成时间戳，也不会输出没有时间信息的假 SRT。
                </InlineAlert>
              )}
            </CardBody>
          </Card>

          <AudioJobPanel jobId={jobId} kind="asr" onNavigate={onNavigate} />
        </div>

        <aside className="audio-side">
          <AudioStatusCard
            status={status}
            loading={statusQuery.isLoading}
            models={["asr"]}
            optional={["aligner"]}
            onNavigate={onNavigate}
          />
        </aside>
      </div>
    </div>
  );
}
