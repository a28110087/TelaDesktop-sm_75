import { useMutation } from "@tanstack/react-query";
import { AudioWaveform, Play, UserRound } from "lucide-react";
import { useState } from "react";
import { api, ApiError } from "../lib/api";
import { useAudioStatus } from "../lib/queries";
import { PathPicker } from "../components/PathPicker";
import { AudioJobPanel } from "../components/audio/AudioJobPanel";
import { AudioStatusCard } from "../components/audio/AudioStatusCard";
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  InlineAlert,
  Input,
  Select,
  usePageMeta,
} from "../components/ui";
import { toast } from "../stores/toasts";

const MAX_TEXT = 1000;

const LANGUAGES: { value: string; label: string }[] = [
  { value: "auto", label: "自动判断" },
  { value: "zh", label: "中文" },
  { value: "en", label: "English" },
  { value: "ja", label: "日本語" },
  { value: "es", label: "Español" },
  { value: "ar", label: "العربية" },
];

/** `#/audio/clone` — read target text in the timbre of a reference recording. */
export function AudioClonePage({ onNavigate }: { onNavigate: (hash: string) => void }) {
  usePageMeta("音色克隆", "用参考音色朗读目标文本，输出 WAV");
  const statusQuery = useAudioStatus();
  const status = statusQuery.data;
  const [referencePath, setReferencePath] = useState("");
  const [text, setText] = useState("");
  const [language, setLanguage] = useState("auto");
  const [seed, setSeed] = useState("");
  const [jobId, setJobId] = useState<string | null>(null);

  const depOk = status?.dependency.state === "ok";
  const cloneOk = Boolean(status?.models.clone.installed);
  const charCount = Array.from(text).length;
  const overLimit = charCount > MAX_TEXT;
  const serveBlocked = Boolean(status?.serveRunning);
  const canSubmit =
    depOk && cloneOk && referencePath.trim().length > 0 && text.trim().length > 0 && !overLimit && !serveBlocked;

  const submit = useMutation({
    mutationFn: () =>
      api.audioClone({
        referencePath: referencePath.trim(),
        text,
        language,
        seed: seed.trim() === "" || Number.isNaN(Number(seed)) ? null : Math.max(0, Math.trunc(Number(seed))),
        title: "音色克隆",
      }),
    onSuccess: (result) => {
      setJobId(result.job.id);
      toast.success("音色克隆任务已入队", "长文本会自动分段，完成时间取决于文本长度");
    },
    onError: (err) => toast.error("无法开始音色克隆", err instanceof ApiError ? err.message : String(err)),
  });

  return (
    <div className="page audio-page">
      <div className="dub-head">
        <div className="dub-head-title">
          <h2>
            <AudioWaveform size={18} /> 音色克隆
          </h2>
          <p className="muted small">
            上传参考音色并填写目标文本（最多 {MAX_TEXT} 字），使用 audio.cpp 的 IndexTTS2.5 以参考音色朗读，输出 WAV 到输出目录的 audio/clone 下。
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
            开始克隆
          </Button>
        </div>
      </div>

      {serveBlocked && (
        <InlineAlert tone="warn" title="tela serve 正在运行">
          音频推理与 tela serve 共用同一块 GPU；请先到「服务」页停止 serve 再开始克隆。
        </InlineAlert>
      )}

      <div className="audio-grid">
        <div className="audio-main">
          <Card>
            <CardHeader
              title="参考音色与文本"
              subtitle="建议参考音色 5–15 秒、单人、无背景音乐"
              icon={<UserRound size={18} />}
            />
            <CardBody>
              <label className="field">
                <span className="field-label">参考音色</span>
                <PathPicker
                  value={referencePath}
                  onChange={setReferencePath}
                  kind="file"
                  title="选择参考音色音频"
                  filters={[{ label: "音频", pattern: "*.wav;*.mp3;*.flac;*.m4a;*.aac;*.ogg;*.opus" }]}
                  hint="上传后会统一转为 16 kHz 单声道 WAV 再交给 audio.cpp。"
                />
              </label>

              <label className="field">
                <span className="field-label">目标文本</span>
                <textarea
                  className="input textarea"
                  rows={8}
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  placeholder="输入要让参考音色朗读的文本（最多 1000 字）"
                />
                <span className={`field-hint ${overLimit ? "warn-text" : ""}`}>
                  {charCount} / {MAX_TEXT} 字
                  {overLimit ? "，已超出上限" : "；长文本会自动分段合成，稳定优先"}
                </span>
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
                </label>
                <label className="field">
                  <span className="field-label">随机种子（可选）</span>
                  <Input
                    value={seed}
                    onChange={(event) => setSeed(event.target.value)}
                    placeholder="留空随机"
                    inputMode="numeric"
                  />
                  <span className="field-hint">填写后便于复现；留空每次随机。</span>
                </label>
              </div>
            </CardBody>
          </Card>

          <AudioJobPanel jobId={jobId} kind="clone" onNavigate={onNavigate} />
        </div>

        <aside className="audio-side">
          <AudioStatusCard status={status} loading={statusQuery.isLoading} models={["clone"]} onNavigate={onNavigate} />
        </aside>
      </div>
    </div>
  );
}
