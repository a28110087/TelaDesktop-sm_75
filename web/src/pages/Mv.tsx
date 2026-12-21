import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Clapperboard,
  Film,
  Loader2,
  Play,
  RefreshCw,
  Save,
  Square,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import { api, ApiError } from "../lib/api";
import type {
  AssetProbe,
  LlmStatus,
  MvInputs,
  MvOptions,
  MvProject,
  MvProjectSummary,
  MvRenderSettings,
  MvShot,
  MvStoryboardResponse,
} from "../lib/types";
import type { BadgeTone } from "../components/ui";
import { MV_HASH, mvHash } from "../lib/router";
import {
  Badge,
  Button,
  Card,
  CardBody,
  ConfirmDialog,
  EmptyState,
  Field,
  InlineAlert,
  Input,
  Progress,
  Select,
  Spinner,
  usePageMeta,
} from "../components/ui";
import { toast } from "../stores/toasts";

const EMPTY_INPUTS: MvInputs = {
  audioPath: "",
  imagePath: "",
  songName: "",
  singerName: "网络歌手",
  style: "",
  lyrics: "",
  durationS: 0,
};

const AUDIO_FILTERS = [
  { label: "音频", pattern: "*.mp3;*.wav;*.flac;*.m4a;*.aac;*.ogg;*.opus" },
];
const IMAGE_FILTERS = [{ label: "图片", pattern: "*.png;*.jpg;*.jpeg;*.webp;*.bmp" }];

const STATUS_LABEL: Record<string, string> = {
  confirmed: "已保存",
  rendering: "生成中",
  stopped: "已终止",
  done: "已完成",
  failed: "失败",
  pending: "待生成",
  queued: "排队中",
  succeeded: "已完成",
  cancelled: "已取消",
  interrupted: "已中断",
};

function statusTone(status: string): BadgeTone {
  if (status === "done" || status === "succeeded") return "success";
  if (status === "rendering" || status === "queued") return "info";
  if (status === "failed") return "danger";
  if (status === "stopped" || status === "cancelled" || status === "interrupted") return "warn";
  return "neutral";
}

function errorText(error: unknown): string {
  if (error instanceof ApiError) return error.detail ? `${error.message}（${error.detail}）` : error.message;
  return error instanceof Error ? error.message : "操作失败";
}

function fileStem(name: string): string {
  return name.replace(/\.[^.]+$/, "");
}

function shotNumber(key: string): number {
  return Number(key.replace(/[^0-9]/g, "")) || 0;
}

function timeLabel(value: string): string {
  return value.replace(/^00:/, "");
}

function msLabel(value: number): string {
  const total = Math.max(0, Math.round(Number(value) || 0));
  const minutes = Math.floor(total / 60_000);
  const seconds = Math.floor((total % 60_000) / 1000);
  const millis = total % 1000;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(millis).padStart(3, "0")}`;
}

export function MvPage({
  projectId,
  onNavigate,
}: {
  projectId: string;
  onNavigate: (hash: string) => void;
}) {
  usePageMeta("MV 制作", "歌曲 → 分镜 → 逐镜生成 → 合成");

  const [stage, setStage] = useState<"home" | "input" | "storyboard" | "project">(
    projectId ? "project" : "home",
  );
  const [project, setProject] = useState<MvProject | null>(null);
  const [projects, setProjects] = useState<MvProjectSummary[]>([]);
  const [options, setOptions] = useState<MvOptions | null>(null);
  const [llm, setLlm] = useState<LlmStatus | null>(null);
  const [inputs, setInputs] = useState<MvInputs>(EMPTY_INPUTS);
  const [audioProbe, setAudioProbe] = useState<AssetProbe | null>(null);
  const [imageProbe, setImageProbe] = useState<AssetProbe | null>(null);
  const [draft, setDraft] = useState<MvStoryboardResponse | null>(null);
  const [settings, setSettings] = useState<Partial<MvRenderSettings>>({
    checkpoint: "",
    quantDit: "int8",
    aspect: "16:9",
    megapixels: 0.5,
    sampler: "euler",
    steps: 8,
  });
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState<"reset" | "delete" | null>(null);
  const songNameTouched = useRef(false);

  const refreshProjects = useCallback(async () => {
    try {
      const result = await api.mvProjects();
      setProjects(result.projects);
    } catch {
      // The recent list is decorative; the main action still works.
    }
  }, []);

  useEffect(() => {
    void refreshProjects();
    void api
      .mvOptions()
      .then((result) => {
        setOptions(result);
        setSettings((current) => ({
          ...current,
          checkpoint: current.checkpoint || result.defaultCheckpoint,
        }));
      })
      .catch((err) => setError(errorText(err)));
  }, [refreshProjects]);

  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    setBusy("load");
    api
      .mvProject(projectId)
      .then((result) => {
        if (cancelled) return;
        setProject(result.project);
        setSettings(result.project.render);
        setStage("project");
      })
      .catch((err) => {
        if (!cancelled) {
          setError(errorText(err));
          setStage("home");
        }
      })
      .finally(() => {
        if (!cancelled) setBusy("");
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  useEffect(() => {
    if (stage !== "input" || llm) return;
    void api.llm().then(setLlm).catch(() => undefined);
  }, [stage, llm]);

  useEffect(() => {
    if (!project) return;
    if (project.status !== "rendering" && project.final.status !== "rendering") return;
    const timer = window.setInterval(async () => {
      try {
        const result = await api.mvProject(project.id);
        setProject(result.project);
      } catch {
        // Keep the last snapshot; the next poll retries.
      }
    }, 1500);
    return () => window.clearInterval(timer);
  }, [project?.id, project?.status, project?.final.status]);

  const startNew = () => {
    setInputs(EMPTY_INPUTS);
    setAudioProbe(null);
    setImageProbe(null);
    setDraft(null);
    setProject(null);
    setError("");
    songNameTouched.current = false;
    setSettings((current) => ({ ...current, locked: false }));
    setStage("input");
  };

  const pickAudio = async () => {
    setError("");
    try {
      const picked = await api.pick({
        kind: "file",
        title: "选择歌曲音频",
        filters: AUDIO_FILTERS,
      });
      const path = picked.paths[0];
      if (!path) return;
      const probed = await api.probeAssets([path]);
      const asset = probed.assets[0];
      if (!asset || asset.kind !== "audio") {
        setError("请选择音频文件（mp3 / wav / flac / m4a / aac / ogg）");
        return;
      }
      if (!asset.durationS) {
        setError("无法读取音频时长，请确认 ffprobe 已安装");
      }
      setAudioProbe(asset);
      setInputs((current) => ({
        ...current,
        audioPath: path,
        durationS: asset.durationS ?? 0,
        songName: songNameTouched.current ? current.songName : fileStem(asset.name),
      }));
    } catch (err) {
      setError(errorText(err));
    }
  };

  const pickImage = async () => {
    setError("");
    try {
      const picked = await api.pick({
        kind: "file",
        title: "选择歌手形象参考图",
        filters: IMAGE_FILTERS,
      });
      const path = picked.paths[0];
      if (!path) return;
      const probed = await api.probeAssets([path]);
      const asset = probed.assets[0];
      if (!asset || asset.kind !== "image") {
        setError("请选择图片文件");
        return;
      }
      setImageProbe(asset);
      setInputs((current) => ({ ...current, imagePath: path }));
    } catch (err) {
      setError(errorText(err));
    }
  };

  const generate = async () => {
    setError("");
    if (!inputs.audioPath) return setError("请选择歌曲音频文件");
    if (!inputs.imagePath) return setError("请选择歌手形象参考图");
    if (!inputs.songName.trim()) return setError("歌名不能为空");
    if (!inputs.durationS) return setError("无法读取歌曲时长");
    setBusy("storyboard");
    try {
      const result = await api.mvStoryboard({
        audioPath: inputs.audioPath,
        imagePath: inputs.imagePath,
        songName: inputs.songName.trim(),
        singerName: inputs.singerName.trim() || "网络歌手",
        style: inputs.style,
        lyrics: inputs.lyrics,
      });
      setDraft(result);
      setStage("storyboard");
      toast.success("分镜已生成", `共 ${result.shotCount} 个镜头`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy("");
    }
  };

  const cancelStoryboard = async () => {
    try {
      await api.mvCancelStoryboard();
    } catch {
      // The request may already have finished.
    }
  };

  const persistDraft = async () => {
    if (!draft) return;
    if (!settings.checkpoint) return setError("请选择基础模型");
    setBusy("save");
    setError("");
    try {
      const created = await api.mvCreateProject({
        inputs: { ...inputs, songName: inputs.songName.trim(), singerName: inputs.singerName.trim() || "网络歌手" },
        storyboard: draft.storyboard,
        render: settings,
      });
      setProject(created.project);
      setSettings(created.project.render);
      setStage("project");
      onNavigate(mvHash(created.project.id));
      void refreshProjects();
      toast.success("项目已保存", "确认好分镜后点“开始生成”");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy("");
    }
  };

  const saveSettings = async () => {
    if (!project) return;
    setBusy("settings");
    setError("");
    try {
      const result = await api.mvUpdateSettings(project.id, settings);
      setProject(result.project);
      setSettings(result.project.render);
      toast.success("渲染设置已保存");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy("");
    }
  };

  const startRender = async () => {
    if (!project) return;
    setBusy("render");
    setError("");
    try {
      if (canEditSettings) {
        // The panel edits are local until saved; apply them before the worker
        // freezes the project's render settings on the first successful shot.
        const saved = await api.mvUpdateSettings(project.id, settings);
        setProject(saved.project);
      }
      const result = await api.mvRender(project.id);
      setProject(result.project);
      toast.info("已开始逐镜生成", "可在本页查看进度或随时终止");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy("");
    }
  };

  const stopRender = async () => {
    if (!project) return;
    setBusy("stop");
    try {
      const result = await api.mvStop(project.id);
      setProject(result.project);
      toast.warn("已请求终止", "当前分镜会被取消，已完成镜头保留");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy("");
    }
  };

  const merge = async () => {
    if (!project) return;
    setBusy("merge");
    setError("");
    try {
      const result = await api.mvMerge(project.id);
      setProject(result.project);
      toast.success("成片已合成");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy("");
    }
  };

  const resetRender = async () => {
    if (!project) return;
    setBusy("reset");
    try {
      const result = await api.mvResetRender(project.id);
      setProject(result.project);
      setSettings(result.project.render);
      setConfirm(null);
      toast.info("已重置渲染", "分镜保留，可以重新选择参数");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy("");
    }
  };

  const deleteProject = async () => {
    if (!project) return;
    setBusy("delete");
    try {
      await api.mvDeleteProject(project.id);
      setConfirm(null);
      setProject(null);
      setStage("home");
      onNavigate(MV_HASH);
      void refreshProjects();
      toast.success("项目已删除");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy("");
    }
  };

  const openProject = (id: string) => {
    onNavigate(mvHash(id));
  };

  const canEditSettings =
    !project || !project.shots.some((shot) => shot.status === "succeeded");
  const finished = project?.shots.filter((shot) => shot.status === "succeeded").length ?? 0;
  const total = project?.shots.length ?? 0;
  const currentJobId = project?.shots.find((shot) => shot.status === "rendering")?.jobId || "";

  return (
    <div className="page">
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16 }}>
        <div>
          <h1 style={{ margin: 0, display: "flex", alignItems: "center", gap: 8 }}>
            <Film size={22} /> MV 制作
          </h1>
          <p className="muted" style={{ margin: "6px 0 0" }}>
            输入歌曲与歌手参考图，生成结构化分镜，再逐镜渲染并合成完整 MV。
          </p>
        </div>
        <Button variant="ghost" icon={<ArrowLeft size={15} />} onClick={() => onNavigate(MV_HASH)}>
          最近项目
        </Button>
      </div>

      {error && (
        <InlineAlert tone="danger" title="操作失败">
          {error}
        </InlineAlert>
      )}

      {stage === "home" && (
        <div style={{ display: "grid", gap: 16 }}>
          <Card>
            <CardBody>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
                <div>
                  <h2 style={{ margin: 0 }}>新建 MV</h2>
                  <p className="muted" style={{ margin: "6px 0 0" }}>
                    一首歌会按歌词时间轴切成多个分镜，每个分镜独立渲染后合成。
                  </p>
                </div>
                <Button icon={<Clapperboard size={16} />} onClick={startNew}>
                  新建 MV
                </Button>
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardBody>
              <h2 style={{ marginTop: 0 }}>最近项目</h2>
              {projects.length === 0 ? (
                <EmptyState
                  icon={<Film size={22} />}
                  title="还没有 MV 项目"
                  description="点“新建 MV”，从歌曲音频和歌手参考图开始。"
                />
              ) : (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: 12 }}>
                  {projects.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className="card"
                      style={{ textAlign: "left", padding: 14, cursor: "pointer" }}
                      onClick={() => openProject(item.id)}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                        <strong style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {item.title || item.songName || item.id}
                        </strong>
                        <Badge tone={statusTone(item.status)}>{STATUS_LABEL[item.status] || item.status}</Badge>
                      </div>
                      <div className="muted" style={{ marginTop: 8, fontSize: 12 }}>
                        {item.singerName || "网络歌手"} · {item.finishedShots}/{item.shotCount} 镜
                      </div>
                      <div className="muted" style={{ marginTop: 4, fontSize: 12 }}>
                        {item.updatedAt ? new Date(item.updatedAt).toLocaleString() : ""}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </CardBody>
          </Card>
        </div>
      )}

      {stage === "input" && (
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.26fr) minmax(280px, 0.66fr)", gap: 16 }}>
          <Card>
            <CardBody>
              <h2 style={{ marginTop: 0 }}>1 · 歌曲与歌手</h2>
              <div style={{ display: "grid", gap: 14 }}>
                <Field
                  label="歌曲音频文件（必填）"
                  hint={
                    audioProbe
                      ? `${audioProbe.name} · ${audioProbe.durationS ? `${audioProbe.durationS.toFixed(3)} 秒` : "时长未知"}`
                      : "mp3 / wav / flac / m4a / aac / ogg"
                  }
                >
                  <div style={{ display: "flex", gap: 8 }}>
                    <Input readOnly value={inputs.audioPath} placeholder="未选择音频" />
                    <Button variant="secondary" onClick={() => void pickAudio()}>
                      选择音频
                    </Button>
                  </div>
                </Field>

                <Field
                  label="歌手形象参考图（必填）"
                  hint={imageProbe ? `${imageProbe.name} · ${imageProbe.width}×${imageProbe.height}` : "PNG / JPEG / WebP / BMP"}
                >
                  <div style={{ display: "flex", gap: 8 }}>
                    <Input readOnly value={inputs.imagePath} placeholder="未选择参考图" />
                    <Button variant="secondary" onClick={() => void pickImage()}>
                      选择图片
                    </Button>
                  </div>
                </Field>

                {inputs.imagePath && (
                  <img
                    src={api.mediaUrl(inputs.imagePath)}
                    alt="歌手参考图"
                    style={{ maxHeight: 180, width: "auto", borderRadius: 8, objectFit: "contain" }}
                  />
                )}

                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                  <Field label="歌名（必填）">
                    <Input
                      value={inputs.songName}
                      onChange={(event) => {
                        songNameTouched.current = true;
                        setInputs((current) => ({ ...current, songName: event.target.value }));
                      }}
                      placeholder="默认取音频文件名"
                    />
                  </Field>
                  <Field label="歌手名（选填）" hint="默认“网络歌手”">
                    <Input
                      value={inputs.singerName}
                      onChange={(event) =>
                        setInputs((current) => ({ ...current, singerName: event.target.value }))
                      }
                      placeholder="网络歌手"
                    />
                  </Field>
                </div>

                <Field label="歌曲风格（选填）" hint="留空时由模型按歌词自动匹配">
                  <Input
                    value={inputs.style}
                    onChange={(event) => setInputs((current) => ({ ...current, style: event.target.value }))}
                    placeholder="如：国风史诗 / 都市冷调 / 摇滚"
                  />
                </Field>

                <Field
                  label="歌词（选填）"
                  hint="SRT 格式带时间轴的歌词文本。留空时按纯音乐/表演镜头处理，歌手出镜但不做口型同步。"
                >
                  <textarea
                    className="input textarea"
                    rows={10}
                    value={inputs.lyrics}
                    onChange={(event) => setInputs((current) => ({ ...current, lyrics: event.target.value }))}
                    placeholder={"1\n00:00:14,990 --> 00:00:22,530\n第一句歌词\n\n2\n00:00:22,530 --> 00:00:28,530\n第二句歌词"}
                  />
                </Field>

                {llm && !llm.vision.ready && (
                  <InlineAlert tone="warn" title="分镜生成需要图像输入">
                    {llm.vision.reason || "请配置云端视觉模型，或为本地 llama.cpp 加载 mmproj。"}{" "}
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => onNavigate("#/settings/prompt")}
                    >
                      去设置
                    </button>
                  </InlineAlert>
                )}
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardBody>
              <h2 style={{ marginTop: 0 }}>生成说明</h2>
              <ul className="muted" style={{ paddingLeft: 18, lineHeight: 1.8, fontSize: 13 }}>
                <li>模型会读取歌曲时长、歌名、歌手、风格和歌词。</li>
                <li>歌手参考图作为 <code>&lt;Picture 1&gt;</code> 图像输入。</li>
                <li>返回结构化 <code>shot_1..shot_N</code> 分镜，先预览再确认。</li>
                <li>每镜复用对应时间段的原音频，不生成任何新音频。</li>
              </ul>
              <div style={{ display: "grid", gap: 8, marginTop: 16 }}>
                <Button
                  variant="primary"
                  icon={<Wand2 size={16} />}
                  onClick={() => void generate()}
                  loading={busy === "storyboard"}
                  disabled={Boolean(busy && busy !== "storyboard")}
                >
                  生成分镜
                </Button>
                {busy === "storyboard" && (
                  <Button variant="ghost" icon={<X size={15} />} onClick={() => void cancelStoryboard()}>
                    取消生成
                  </Button>
                )}
                <Button variant="ghost" onClick={() => setStage("home")}>
                  返回最近项目
                </Button>
              </div>
            </CardBody>
          </Card>
        </div>
      )}

      {stage === "storyboard" && draft && (
        <div style={{ display: "grid", gap: 16 }}>
          <Card>
            <CardBody>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 16, alignItems: "flex-start" }}>
                <div>
                  <h2 style={{ margin: 0 }}>2 · 分镜预览</h2>
                  <p className="muted" style={{ margin: "6px 0 0" }}>
                    {inputs.songName} · {draft.shotCount} 镜 · {draft.durationS.toFixed(3)} 秒
                  </p>
                </div>
                <Badge tone="success">结构化 JSON 已校验</Badge>
              </div>
              {draft.warnings.length > 0 && (
                <InlineAlert tone="warn" title="校验提示">
                  <ul style={{ margin: 0, paddingLeft: 18 }}>
                    {draft.warnings.slice(0, 5).map((item) => (
                      <li key={`${item.code}-${item.field}`}>{item.message}</li>
                    ))}
                  </ul>
                </InlineAlert>
              )}
            </CardBody>
          </Card>

          <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.17fr) minmax(300px, 0.77fr)", gap: 16 }}>
            <div style={{ display: "grid", gap: 10 }}>
              {Object.entries(draft.storyboard)
                .sort(([a], [b]) => shotNumber(a) - shotNumber(b))
                .map(([key, shot]) => (
                  <Card key={key}>
                    <CardBody>
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                        <strong>{key.replace("shot_", "镜头 ")}</strong>
                        <span className="muted" style={{ fontSize: 12 }}>
                          {timeLabel(shot.start_time)} → {timeLabel(shot.end_time)} · {shot.duration.toFixed(3)}s
                        </span>
                      </div>
                      <details style={{ marginTop: 8 }}>
                        <summary className="muted" style={{ cursor: "pointer", fontSize: 12 }}>
                          查看提示词
                        </summary>
                        <pre
                          className="cmd-block"
                          style={{ whiteSpace: "pre-wrap", maxHeight: 260, overflow: "auto", marginTop: 8 }}
                        >
                          {shot.prompt}
                        </pre>
                      </details>
                    </CardBody>
                  </Card>
                ))}
              <details>
                <summary className="muted" style={{ cursor: "pointer", fontSize: 12 }}>
                  查看原始 JSON
                </summary>
                <pre className="cmd-block" style={{ maxHeight: 320, overflow: "auto", marginTop: 8 }}>
                  {JSON.stringify(draft.storyboard, null, 2)}
                </pre>
              </details>
            </div>

            <div style={{ display: "grid", gap: 16, alignContent: "start" }}>
              <Card>
                <CardBody>
                  <h3 style={{ marginTop: 0 }}>渲染设置</h3>
                  <div style={{ display: "grid", gap: 12 }}>
                    <Field label="基础模型" hint="只列出支持 Ref2VA 的模型">
                      <Select
                        value={settings.checkpoint || ""}
                        onChange={(event) => {
                          const selected = options?.models.find((item) => item.name === event.target.value);
                          setSettings((current) => ({
                            ...current,
                            checkpoint: event.target.value,
                            quantDit: selected?.quant || current.quantDit,
                          }));
                        }}
                      >
                        <option value="">请选择</option>
                        {options?.models.map((model) => (
                          <option key={model.path} value={model.name}>
                            {model.name}{model.experimental ? "（实验）" : ""}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="视频比例">
                      <Select
                        value={settings.aspect || "16:9"}
                        onChange={(event) =>
                          setSettings((current) => ({ ...current, aspect: event.target.value }))
                        }
                      >
                        {(options?.aspects || ["16:9"]).map((aspect) => (
                          <option key={aspect} value={aspect}>
                            {aspect}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="分辨率">
                      <Select
                        value={String(settings.megapixels ?? 0.5)}
                        onChange={(event) =>
                          setSettings((current) => ({
                            ...current,
                            megapixels: Number(event.target.value),
                          }))
                        }
                      >
                        {(options?.resolutions || [{ megapixels: 0.5, label: "0.5 MP" }]).map((item) => (
                          <option key={item.megapixels} value={String(item.megapixels)}>
                            {item.label}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <div className="muted" style={{ fontSize: 12 }}>
                      固定：euler / 8 步 / SelfLift 5+3 / 2× / {settings.quantDit || "int8"}
                    </div>
                  </div>
                </CardBody>
              </Card>

              <Card>
                <CardBody>
                  <div style={{ display: "grid", gap: 8 }}>
                    <Button
                      variant="primary"
                      icon={<Save size={16} />}
                      onClick={() => void persistDraft()}
                      loading={busy === "save"}
                    >
                      确认并保存
                    </Button>
                    <Button
                      variant="warning"
                      icon={<RefreshCw size={16} />}
                      onClick={() => void generate()}
                      loading={busy === "storyboard"}
                      disabled={Boolean(busy && busy !== "storyboard")}
                    >
                      重新生成覆盖
                    </Button>
                    <Button variant="ghost" onClick={() => setStage("input")}>
                      返回修改输入
                    </Button>
                  </div>
                </CardBody>
              </Card>
            </div>
          </div>
        </div>
      )}

      {stage === "project" && project && (
        <div style={{ display: "grid", gap: 16 }}>
          <Card>
            <CardBody>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 16, alignItems: "flex-start" }}>
                <div>
                  <h2 style={{ margin: 0 }}>{project.title}</h2>
                  <p className="muted" style={{ margin: "6px 0 0" }}>
                    {project.inputs.songName} · {project.inputs.singerName} · {finished}/{total} 镜
                    {currentJobId ? ` · 当前任务 ${currentJobId}` : ""}
                  </p>
                </div>
                <Badge tone={statusTone(project.status)}>{STATUS_LABEL[project.status] || project.status}</Badge>
              </div>
              <div style={{ marginTop: 14 }}>
                <Progress value={total ? (finished / total) * 100 : 0} />
              </div>
              {project.status === "rendering" && (
                <p className="muted" style={{ margin: "10px 0 0", fontSize: 12 }}>
                  <Loader2 size={13} className="spin" /> 正在逐镜生成，每完成一镜就会落盘并出现在下方。
                </p>
              )}
            </CardBody>
          </Card>

          <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.17fr) minmax(300px, 0.77fr)", gap: 16 }}>
            <div style={{ display: "grid", gap: 10 }}>
              {project.shots.map((shot) => (
                <ShotCard key={shot.index} shot={shot} />
              ))}
            </div>
            <div style={{ display: "grid", gap: 16, alignContent: "start" }}>
              <Card>
                <CardBody>
                  <h3 style={{ marginTop: 0 }}>渲染设置</h3>
                  <div style={{ display: "grid", gap: 12 }}>
                    <Field label="基础模型">
                      {canEditSettings ? (
                        <Select
                          value={settings.checkpoint || ""}
                          onChange={(event) => {
                            const selected = options?.models.find((item) => item.name === event.target.value);
                            setSettings((current) => ({
                              ...current,
                              checkpoint: event.target.value,
                              quantDit: selected?.quant || current.quantDit,
                            }));
                          }}
                        >
                          <option value="">请选择</option>
                          {options?.models.map((model) => (
                            <option key={model.path} value={model.name}>
                              {model.name}{model.experimental ? "（实验）" : ""}
                            </option>
                          ))}
                        </Select>
                      ) : (
                        <div>{project.render.checkpoint}</div>
                      )}
                    </Field>
                    <Field label="视频比例">
                      {canEditSettings ? (
                        <Select
                          value={settings.aspect || "16:9"}
                          onChange={(event) =>
                            setSettings((current) => ({ ...current, aspect: event.target.value }))
                          }
                        >
                          {(options?.aspects || ["16:9"]).map((aspect) => (
                            <option key={aspect} value={aspect}>
                              {aspect}
                            </option>
                          ))}
                        </Select>
                      ) : (
                        <div>{project.render.aspect}</div>
                      )}
                    </Field>
                    <Field label="分辨率">
                      {canEditSettings ? (
                        <Select
                          value={String(settings.megapixels ?? 0.5)}
                          onChange={(event) =>
                            setSettings((current) => ({
                              ...current,
                              megapixels: Number(event.target.value),
                            }))
                          }
                        >
                          {(options?.resolutions || [{ megapixels: 0.5, label: "0.5 MP" }]).map((item) => (
                            <option key={item.megapixels} value={String(item.megapixels)}>
                              {item.label}
                            </option>
                          ))}
                        </Select>
                      ) : (
                        <div>{project.render.megapixels} MP</div>
                      )}
                    </Field>
                    <div className="muted" style={{ fontSize: 12 }}>
                      固定：euler / 8 步 / SelfLift 5+3 / 2× / {project.render.quantDit}
                    </div>
                    {canEditSettings ? (
                      <Button
                        variant="secondary"
                        icon={<Save size={15} />}
                        onClick={() => void saveSettings()}
                        loading={busy === "settings"}
                      >
                        保存设置
                      </Button>
                    ) : (
                      <p className="muted" style={{ margin: 0, fontSize: 12 }}>
                        首镜已生成，参数已锁定；改参数请先“重置渲染”。
                      </p>
                    )}
                    <div
                      style={{
                        display: "grid",
                        gap: 8,
                        marginTop: 4,
                        paddingTop: 12,
                        borderTop: "1px solid var(--border)",
                      }}
                    >
                      {project.status === "rendering" ? (
                        <Button
                          variant="danger"
                          icon={<Square size={16} />}
                          onClick={() => void stopRender()}
                          loading={busy === "stop"}
                        >
                          终止生成
                        </Button>
                      ) : (
                        <Button
                          variant="primary"
                          icon={<Play size={16} />}
                          onClick={() => void startRender()}
                          loading={busy === "render"}
                          disabled={project.status === "done" || Boolean(busy)}
                        >
                          {finished > 0 && finished < total ? "继续生成" : "开始生成"}
                        </Button>
                      )}
                      <Button
                        variant="warning"
                        icon={<Film size={16} />}
                        onClick={() => void merge()}
                        loading={busy === "merge"}
                        disabled={finished !== total || total === 0 || Boolean(busy && busy !== "merge")}
                      >
                        重新合成
                      </Button>
                      <Button
                        variant="warning"
                        icon={<RefreshCw size={16} />}
                        onClick={() => setConfirm("reset")}
                        disabled={Boolean(busy) || project.status === "rendering"}
                      >
                        重置渲染
                      </Button>
                      <Button
                        variant="danger"
                        icon={<Trash2 size={16} />}
                        onClick={() => setConfirm("delete")}
                        disabled={Boolean(busy) || project.status === "rendering"}
                      >
                        删除项目
                      </Button>
                    </div>
                  </div>
                </CardBody>
              </Card>

              {project.final.path && (
                <Card>
                  <CardBody>
                    <h3 style={{ marginTop: 0 }}>完整 MV</h3>
                    <video
                      key={`${project.final.path}-${project.updatedAt}`}
                      controls
                      controlsList="nodownload"
                      disablePictureInPicture
                      onContextMenu={(event) => event.preventDefault()}
                      preload="metadata"
                      src={api.mediaUrl(project.final.path)}
                      style={{ width: "100%", maxHeight: 360, background: "#000", borderRadius: 8 }}
                    />
                    <p className="muted" style={{ margin: "8px 0 0", fontSize: 12 }}>
                      成片 {project.final.videoDurationS.toFixed(2)}s · 歌曲 {project.final.audioDurationS.toFixed(2)}s
                      （以较短者为准）
                    </p>
                  </CardBody>
                </Card>
              )}
            </div>
          </div>
        </div>
      )}

      {stage === "project" && !project && (
        <Card>
          <CardBody>
            <Spinner /> 正在读取项目…
          </CardBody>
        </Card>
      )}

      <ConfirmDialog
        open={confirm === "reset"}
        onOpenChange={(open) => !open && setConfirm(null)}
        title="重置渲染？"
        description="会清空已生成的分镜视频，保留分镜 JSON 和输入；重置后可更换模型/画幅/分辨率并重新生成全部镜头。"
        confirmLabel="重置"
        tone="danger"
        loading={busy === "reset"}
        onConfirm={() => void resetRender()}
      />
      <ConfirmDialog
        open={confirm === "delete"}
        onOpenChange={(open) => !open && setConfirm(null)}
        title="删除项目？"
        description="项目 JSON、音频切片、分镜视频和成片都会被删除，无法恢复。"
        confirmLabel="删除"
        tone="danger"
        loading={busy === "delete"}
        onConfirm={() => void deleteProject()}
      />
    </div>
  );
}

function ShotCard({ shot }: { shot: MvShot }) {
  return (
    <Card>
      <CardBody>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center" }}>
          <strong>镜头 {shot.index}</strong>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <span className="muted" style={{ fontSize: 12 }}>
              {msLabel(shot.startMs)} · {shot.durationS.toFixed(3)}s · {shot.keepFrames}f
            </span>
            <Badge tone={statusTone(shot.status)}>{STATUS_LABEL[shot.status] || shot.status}</Badge>
          </div>
        </div>

        {shot.error && (
          <p style={{ color: "var(--danger-text)", fontSize: 12, margin: "8px 0 0" }}>{shot.error}</p>
        )}

        {shot.videoPath && (
          <video
            controls
            controlsList="nodownload"
            disablePictureInPicture
            onContextMenu={(event) => event.preventDefault()}
            preload="metadata"
            src={api.mediaUrl(shot.videoPath)}
            style={{ width: "100%", maxHeight: 300, marginTop: 10, background: "#000", borderRadius: 8 }}
          />
        )}

        <details style={{ marginTop: 8 }}>
          <summary className="muted" style={{ cursor: "pointer", fontSize: 12 }}>
            查看提示词
          </summary>
          <pre
            className="cmd-block"
            style={{ whiteSpace: "pre-wrap", maxHeight: 220, overflow: "auto", marginTop: 8 }}
          >
            {shot.prompt}
          </pre>
        </details>
      </CardBody>
    </Card>
  );
}
