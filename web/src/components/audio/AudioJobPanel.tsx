import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Download, FolderOpen, ListVideo, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api, ApiError } from "../../lib/api";
import { useJob } from "../../lib/queries";
import { basename, bytes } from "../../lib/format";
import { queueHash } from "../../lib/router";
import { toast } from "../../stores/toasts";
import { Badge, Button, Card, CardBody, CardHeader, CopyButton, InlineAlert } from "../ui";
import type { BadgeTone } from "../ui";

const STATUS_LABEL: Record<string, string> = {
  queued: "排队中",
  running: "运行中",
  succeeded: "已完成",
  failed: "失败",
  cancelled: "已取消",
  interrupted: "已中断",
};

const STATUS_TONE: Record<string, BadgeTone> = {
  queued: "neutral",
  running: "accent",
  succeeded: "success",
  failed: "danger",
  cancelled: "warn",
  interrupted: "warn",
};

const PHASE_LABEL: Record<string, string> = {
  starting: "准备中",
  extracting: "提取音频",
  transcribing: "语音识别",
  preparing: "准备参考音色",
  generating: "合成语音",
};

/**
 * One audio job rendered inline, so the page where the user started the work
 * shows the result without forcing a detour through the queue.  The queue page
 * remains the place for logs, history and cancellation of other jobs.
 */
export function AudioJobPanel({
  jobId,
  kind,
  onNavigate,
}: {
  jobId: string | null;
  kind: "asr" | "clone";
  onNavigate: (hash: string) => void;
}) {
  const jobQuery = useJob(jobId);
  const queryClient = useQueryClient();
  const job = jobQuery.data;
  const [text, setText] = useState("");
  const [textError, setTextError] = useState("");
  const [saving, setSaving] = useState("");

  const fileName =
    kind === "asr"
      ? (job?.spec as { outputFormat?: string } | undefined)?.outputFormat === "srt"
        ? "transcript.srt"
        : "transcript.txt"
      : "output.wav";

  const succeeded = job?.status === "succeeded";
  useEffect(() => {
    setText("");
    setTextError("");
    if (!job || !succeeded || kind !== "asr" || !jobId) return;
    let cancelled = false;
    fetch(api.audioFileUrl(jobId, fileName), { credentials: "same-origin" })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.text();
      })
      .then((value) => {
        if (!cancelled) setText(value.replace(/^\uFEFF/, ""));
      })
      .catch((err: unknown) => {
        if (!cancelled) setTextError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [job, succeeded, kind, jobId, fileName]);

  const cancel = useMutation({
    mutationFn: () => api.cancelJob(jobId as string),
    onSuccess: () => {
      toast.info("已请求取消音频任务");
      void queryClient.invalidateQueries({ queryKey: ["job", jobId] });
    },
    onError: (err) => toast.error("无法取消", err instanceof ApiError ? err.message : String(err)),
  });

  /**
   * Save through the native dialog and a backend copy.  WebView2 ignores
   * ``<a download>`` clicks, which is why the old download button did nothing.
   */
  const saveFile = async (name: string) => {
    if (!jobId || saving) return;
    const ext = (name.match(/\.[^.]+$/) || [""])[0];
    const base =
      (job?.title || name.replace(/\.[^.]+$/, "")).replace(/[\\/:*?"<>|]+/g, "-").trim() || "audio";
    const defaultName = base.toLowerCase().endsWith(ext.toLowerCase()) ? base : `${base}${ext}`;
    const filter =
      ext === ".wav"
        ? { label: "WAV 音频", pattern: "*.wav" }
        : ext === ".srt"
          ? { label: "SRT 字幕", pattern: "*.srt" }
          : { label: "文本", pattern: "*.txt" };
    setSaving(name);
    try {
      const picked = await api.pick({
        kind: "save",
        title: `保存 ${name}`,
        defaultName,
        filters: [filter],
      });
      const path = picked.paths[0] ?? "";
      if (!path) return;
      const result = await api.saveAudioFile(jobId, name, path);
      toast.success("文件已保存", `${result.path} · ${bytes(result.sizeBytes)}`);
    } catch (err) {
      toast.error("保存失败", err instanceof ApiError ? err.message : String(err));
    } finally {
      setSaving("");
    }
  };

  if (!jobId) return null;

  return (
    <Card>
      <CardHeader
        title={job?.title || (kind === "asr" ? "语音识别" : "音色克隆")}
        subtitle={job?.outputPath ? basename(job.outputPath) : undefined}
        icon={kind === "asr" ? <CheckCircle2 size={18} /> : <FolderOpen size={18} />}
        actions={
          <div className="row gap-2">
            {job && <Badge tone={STATUS_TONE[job.status] || "neutral"}>{STATUS_LABEL[job.status] || job.status}</Badge>}
            <Button variant="ghost" size="sm" icon={<ListVideo size={13} />} onClick={() => onNavigate(queueHash(jobId))}>
              队列详情
            </Button>
          </div>
        }
      />
      <CardBody>
        {jobQuery.isLoading && (
          <p className="muted small row gap-2">
            <Loader2 size={14} className="spin" /> 正在读取任务…
          </p>
        )}
        {job && (job.status === "queued" || job.status === "running") && (
          <div className="audio-job-running">
            <p className="row gap-2">
              <Loader2 size={16} className="spin" />
              <span>{job.progress ? PHASE_LABEL[job.progress.phase] || job.progress.phase : "执行中"}</span>
              <span className="muted small">· 处理完成后会自动显示结果</span>
            </p>
            <Button
              variant="ghost"
              size="sm"
              loading={cancel.isPending}
              onClick={() => cancel.mutate()}
            >
              取消
            </Button>
          </div>
        )}
        {job?.status === "failed" && (
          <InlineAlert tone="danger" title={job.error?.message || "音频任务失败"}>
            {job.error?.detail || job.error?.hint || "查看队列详情获取完整日志。"}
          </InlineAlert>
        )}
        {job?.status === "cancelled" && <InlineAlert tone="warn">任务已取消。</InlineAlert>}
        {succeeded && kind === "asr" && (
          <div className="audio-result">
            {textError ? (
              <InlineAlert tone="danger" title="无法读取转写结果">
                {textError}
              </InlineAlert>
            ) : (
              <pre className="audio-transcript">{text || "（空）"}</pre>
            )}
            <div className="row gap-2">
              <CopyButton value={text} label="复制结果" size="sm" />
              <Button
                variant="secondary"
                size="sm"
                icon={<Download size={13} />}
                loading={saving === fileName}
                onClick={() => void saveFile(fileName)}
              >
                导出{fileName}
              </Button>
              {fileName !== "transcript.txt" && (
                <Button
                  variant="ghost"
                  size="sm"
                  loading={saving === "transcript.txt"}
                  onClick={() => void saveFile("transcript.txt")}
                >
                  导出纯文本
                </Button>
              )}
            </div>
          </div>
        )}
        {succeeded && kind === "clone" && (
          <div className="audio-result">
            <audio controls src={api.audioFileUrl(jobId, "output.wav")} style={{ width: "100%" }} />
            <div className="row gap-2">
              <Button
                variant="secondary"
                size="sm"
                icon={<Download size={13} />}
                loading={saving === "output.wav"}
                onClick={() => void saveFile("output.wav")}
              >
                导出WAV
              </Button>
              <Button
                variant="ghost"
                size="sm"
                icon={<FolderOpen size={13} />}
                onClick={() =>
                  void api.revealJob(jobId).catch((err: unknown) =>
                    toast.error("无法打开输出目录", err instanceof ApiError ? err.message : String(err)),
                  )
                }
              >
                打开输出目录
              </Button>
              <span className="muted small">
                {job.artifacts?.find((item) => item.path.endsWith(".wav"))?.sizeBytes != null
                  ? bytes(job.artifacts.find((item) => item.path.endsWith(".wav"))?.sizeBytes)
                  : ""}
              </span>
            </div>
          </div>
        )}
        {!jobQuery.isLoading && !job && <InlineAlert tone="warn">找不到该音频任务。</InlineAlert>}
      </CardBody>
    </Card>
  );
}
