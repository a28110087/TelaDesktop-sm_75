import clsx from "clsx";
import { Clock, Cpu, FileText, Gauge, ScanEye } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { Job } from "../../lib/types";
import { api } from "../../lib/api";
import { Badge, Button, KeyValue, Progress } from "../ui";
import { dateTime } from "../../lib/format";
import { STATUS_LABEL, STATUS_TONE, formatDuration, statusIcon } from "./JobList";
import { ArtifactList, CommandBlock, ErrorCard, LogPanel } from "./LogPanel";
import type { JobLogLine } from "../../lib/types";

/** Human labels for the phases the runner reports from tela's log lines. */
const PHASE_LABEL: Record<string, string> = {
  starting: "启动引擎",
  loading: "加载权重",
  encoding: "编码提示词",
  sampling: "采样中",
  rendering: "渲染中",
  decoding: "解码 / 封装",
  saving: "写入文件",
  done: "已完成",
};

const PHASE_HINT: Record<string, string> = {
  starting: "引擎进程已启动，正在初始化。",
  loading: "正在把模型权重读入显存；这一步通常比采样更久。",
  encoding: "正在编码提示词与参考素材；出现 step n/m 后会切换为百分比。",
  decoding: "采样已完成，正在解码并封装输出。",
  saving: "正在写入输出文件。",
};

/**
 * Label for the progress card.
 *
 * A finished job must never keep describing the phase it was in when the engine
 * exited: the runner stops reporting the moment the process ends, so the last
 * live phase (usually `saving`) would stay on screen and read as "still writing
 * the output file" after the job already succeeded.
 */
function phaseLabel(status: Job["status"], phase: string | undefined): string {
  if (status === "succeeded") return PHASE_LABEL.done;
  return PHASE_LABEL[phase ?? ""] ?? "运行中";
}

/** Ticking "已运行 mm:ss" so a job without a percentage still looks alive. */
function Elapsed({ startedAt }: { startedAt: string | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  if (!startedAt) return null;
  const started = Date.parse(startedAt);
  if (!Number.isFinite(started)) return null;
  const seconds = Math.max(0, (now - started) / 1000);
  return <span className="mono small">已运行 {formatDuration(seconds)}</span>;
}

/**
 * Paint preview frames onto a canvas instead of swapping an <img> src.
 *
 * Every frame is a fresh 512x295 PNG (~300 kB, `no-store`), so swapping the
 * src made the element paint empty while the next frame was fetched/decoded —
 * a visible black flash at 4 fps. A canvas keeps the previous pixels until the
 * new bitmap has been decoded, so a slow or failed frame simply leaves the last
 * image on screen. Requests are aborted when a newer frame arrives, which also
 * coalesces frame drops instead of queueing them.
 */
function usePreviewCanvas(src: string) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    if (!src) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const controller = new AbortController();
    let cancelled = false;
    const draw = async () => {
      let context: CanvasRenderingContext2D | null = null;
      try {
        const response = await fetch(src, { cache: "no-store", signal: controller.signal });
        if (!response.ok) return;
        const blob = await response.blob();
        if (cancelled) return;
        context = canvas.getContext("2d");
        if (!context) return;
        try {
          const bitmap = await createImageBitmap(blob);
          if (cancelled) {
            bitmap.close();
            return;
          }
          // Resize only after the decode succeeded, so the canvas never shows
          // an empty frame while the next image is still in flight.
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
          context.drawImage(bitmap, 0, 0);
          bitmap.close();
        } catch {
          // Old WebView2 without createImageBitmap: decode through a blob URL.
          const url = URL.createObjectURL(blob);
          try {
            const image = new Image();
            image.src = url;
            await image.decode();
            if (cancelled) return;
            canvas.width = image.naturalWidth || canvas.width;
            canvas.height = image.naturalHeight || canvas.height;
            context.drawImage(image, 0, 0);
          } finally {
            URL.revokeObjectURL(url);
          }
        }
      } catch {
        // Aborts and transient fetch failures keep the previous frame visible.
      }
    };
    void draw();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [src]);
  return canvasRef;
}

/**
 * Live sampling preview.
 *
 * tela 0.5.22 decodes each sampling step through TAEH3 and animates up to eight
 * keyframes (~220 ms) on its HUD; the runner keeps one frame per ~240 ms.  The
 * card has to say which decoder produced the pixels: a linear projection is a
 * rough colour estimate, not a neural preview, and must not be labelled "实时".
 */
function PreviewCard({ job }: { job: Job }) {
  const preview = job.preview;
  // Hooks must run unconditionally: compute the URL before the early return.
  const src = preview ? api.jobPreviewUrl(job.id, preview.seq) : "";
  const canvasRef = usePreviewCanvas(src);
  if (!preview) return null;
  if (job.status !== "running" && job.status !== "failed" && job.status !== "cancelled") return null;
  const live = preview.source === "taeh3";
  const linear = preview.source === "linear";
  const running = job.status === "running";
  // The preview PNG keeps the render's aspect (portrait stays portrait); drive
  // the frame from it instead of assuming 16:9, so a vertical clip is shown
  // whole instead of sitting in a wide letterbox.
  const aspect = preview.width > 0 && preview.height > 0 ? preview.width / preview.height : 16 / 9;
  const step =
    typeof preview.step === "number" && typeof preview.total === "number"
      ? `第 ${preview.step} / ${preview.total} 步`
      : "采样预览";
  const size =
    preview.width && preview.height ? `${preview.width}×${preview.height}` : "等待首帧";
  const fps = live && preview.fps ? ` · ${preview.fps} fps` : "";
  const badge = live ? "TAEH3 实时" : linear ? "线性估算" : "引擎预览";
  return (
    <section className="wb-card job-preview-card">
      <header className="wb-card-head">
        <ScanEye size={15} />
        <h3>采样预览</h3>
        <Badge tone={live ? "success" : linear ? "warn" : "info"} dot={live && running}>
          {badge}
        </Badge>
        <span className="spacer" />
        <span className="muted small">{step}</span>
      </header>
      <div className="wb-card-body job-preview-body">
        <div
          className="job-preview-frame"
          style={{ "--preview-ar": aspect } as CSSProperties}
        >
          <canvas
            ref={canvasRef}
            className="job-preview-canvas"
            role="img"
            aria-label="采样过程预览"
          />
        </div>
        <div className="job-preview-meta">
          <p className="muted small">
            {!running
              ? "任务结束前的最后一帧，不是最终产物。"
              : live
                ? "TAEH3 神经解码的采样关键帧，会随每一步刷新，不是最终画质。"
                : linear
                  ? "当前是线性估算预览（未找到 TAEH3 解码器或未启用），不是神经解码画质。"
                  : "来自引擎终端 HUD 的采样预览，不是最终画质。"}
          </p>
          <p className="muted small mono">
            {size}
            {fps}
            {preview.at ? ` · ${dateTime(preview.at)}` : ""}
          </p>
        </div>
      </div>
    </section>
  );
}

export function JobDetail({
  job,
  logs,
  logsLoading,
  onReveal,
  onOpenLibrary,
}: {
  job: Job;
  logs: JobLogLine[];
  logsLoading: boolean;
  onReveal?: () => void;
  onOpenLibrary?: () => void;
}) {
  const progress = job.progress;
  // A succeeded job is done by definition; trust the status over a progress block
  // that may still carry the phase the engine was in when it exited.
  const succeeded = job.status === "succeeded";
  const pct = succeeded ? 100 : progress?.pct;
  return (
    <div className="job-detail">
      <header className="job-detail-head">
        <div className="job-detail-title">
          <h2>{job.title || job.mode}</h2>
          <p className="muted small mono">{job.id}</p>
        </div>
        <div className="row gap-2 wrap">
          <Badge tone={STATUS_TONE[job.status]} dot>
            {statusIcon(job.status)} {STATUS_LABEL[job.status]}
          </Badge>
          <Badge tone="neutral">{job.mode}</Badge>
          {job.engineVersion && <Badge tone="info">tela {job.engineVersion}</Badge>}
        </div>
      </header>

      {(job.status === "running" || job.status === "succeeded") && (
        <div className="job-progress-card">
          <div className="row gap-2">
            <Gauge size={14} />
            <span className="muted small">{phaseLabel(job.status, progress?.phase)}</span>
            {job.status === "running" && <Elapsed startedAt={job.startedAt} />}
            <span className="spacer" />
            <span className="mono small">
              {pct !== null && pct !== undefined ? `${pct.toFixed(1)}%` : "进行中（无百分比）"}
            </span>
          </div>
          {pct !== null && pct !== undefined ? (
            <Progress value={pct} height={6} />
          ) : (
            <Progress indeterminate height={6} />
          )}
          <p className="muted small">
            {succeeded
              ? typeof progress?.step === "number" && typeof progress?.total === "number"
                ? `已完成，共 ${progress.total} 步`
                : "已完成，产物已写入输出目录。"
              : pct === null || pct === undefined
                ? PHASE_HINT[progress?.phase ?? ""] ??
                  "引擎还没有输出可解析的进度，先显示已运行时长；出现 step n/m 后会切换为百分比。"
                : typeof progress?.step === "number" && typeof progress?.total === "number"
                  ? `第 ${progress.step} / ${progress.total} 步`
                  : "已解析到百分比"}
          </p>
        </div>
      )}

      <PreviewCard job={job} />

      {job.error && (
        <ErrorCard error={job.error} exitCode={job.exitCode} rawTail={logs.slice(-30).map((item) => item.line).join("\n")} />
      )}

      <section className="wb-card">
        <header className="wb-card-head">
          <Clock size={15} />
          <h3>运行信息</h3>
        </header>
        <div className="wb-card-body">
          <div className="job-kv-grid">
            <KeyValue label="创建">{dateTime(job.createdAt)}</KeyValue>
            <KeyValue label="开始">{job.startedAt ? dateTime(job.startedAt) : "—"}</KeyValue>
            <KeyValue label="结束">{job.finishedAt ? dateTime(job.finishedAt) : "—"}</KeyValue>
            <KeyValue label="耗时">{formatDuration(job.durationS)}</KeyValue>
            <KeyValue label="退出码">{job.exitCode ?? "—"}</KeyValue>
            <KeyValue label="PID">{job.pid ?? "—"}</KeyValue>
          </div>
          <KeyValue label="输出" mono>
            {job.outputPath || "未设置输出目录"}
          </KeyValue>
        </div>
      </section>

      <section className="wb-card">
        <header className="wb-card-head">
          <FileText size={15} />
          <h3>产物</h3>
          {job.artifacts.length > 0 && (
            <Button variant="ghost" size="sm" onClick={() => onOpenLibrary?.()}>
              在作品库查看
            </Button>
          )}
        </header>
        <div className="wb-card-body">
          <ArtifactList artifacts={job.artifacts} onReveal={onReveal} />
          <p className="muted small">图片显示缩略图，视频可直接播放；完整参数与一键复现在作品库。</p>
        </div>
      </section>

      <section className="wb-card">
        <header className="wb-card-head">
          <Cpu size={15} />
          <h3>命令</h3>
        </header>
        <div className="wb-card-body">
          {job.display ? (
            <CommandBlock argv={job.argv ?? []} display={job.display} jobId={job.id} />
          ) : (
            <p className="muted small">没有命令记录。</p>
          )}
        </div>
      </section>

      <section className="wb-card">
        <header className="wb-card-head">
          <span className={clsx("status-dot", job.status === "running" ? "is-ok" : "")} />
          <h3>日志</h3>
          <span className="muted small">stdout + stderr 合并</span>
        </header>
        <div className="wb-card-body">
          <LogPanel lines={logs} loading={logsLoading} />
        </div>
      </section>
    </div>
  );
}

export function EmptyDetail() {
  return (
    <div className="job-detail-empty">
      <Clock size={22} />
      <h3>选择一个任务</h3>
      <p className="muted small">左侧列表里的任务会显示进度、诊断、产物与完整日志。</p>
    </div>
  );
}
