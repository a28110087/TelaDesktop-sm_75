import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, Download, FolderOpen, Save, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError } from "../lib/api";
import { useStoryboard, useStoryboardPreflight, useStoryboards } from "../lib/queries";
import { storyboardHash } from "../lib/router";
import { formatFrames, isFrameGridValid, mergeServerFixes } from "../lib/spec";
import type { Spec, Storyboard, StoryboardShot } from "../lib/types";
import { toast } from "../stores/toasts";
import {
  Badge,
  Button,
  Card,
  CardBody,
  EmptyState,
  IconButton,
  Input,
  Spinner,
  usePageMeta,
} from "../components/ui";
import { MAX_SHOTS, ShotList } from "../components/storyboard/ShotList";
import { StoryboardBar } from "../components/storyboard/StoryboardBar";
import { Timeline } from "../components/storyboard/Timeline";

const AUTOSAVE_MS = 800;
/** Shorter than the autosave so the footer reacts before the write lands. */
const PREFLIGHT_MS = 500;
const DEFAULT_TITLE = "新故事板";
/** `output.frames` default used only when the spec has no usable value yet. */
const FALLBACK_FRAMES = 73;

/** What the save mutation writes; the payload is also the dirty baseline. */
interface SavePayload {
  id?: string;
  title: string;
  shots: StoryboardShot[];
  spec: Spec;
}

/** A brand-new board has no spec yet; the server fills every default in. */
function emptySpec(): Spec {
  return { mode: "storyboard" } as unknown as Spec;
}

/**
 * JSON with object keys sorted at every level.
 *
 * The autosave compares this against the last write. Plain `JSON.stringify`
 * would compare key *order* too, and the adopted spec comes back from
 * `mergeServerFixes`, which preserves the local key order instead of the
 * server's — the signature would then differ on every round-trip and the
 * debounce would re-save forever. Sorting removes that false positive.
 */
function stableKey(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableKey).join(",")}]`;
  const record = value as Record<string, unknown>;
  const body = Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableKey(record[key])}`)
    .join(",");
  return `{${body}}`;
}

/**
 * `#/tools/storyboard/<id>` — the storyboard editor.
 *
 * `shots` is the edit buffer: every keystroke updates it locally, an 800 ms
 * debounce persists it, and only the normalized `spec` that comes back is
 * adopted (never the returned shots, so a save round-trip cannot overwrite what
 * the user just typed). The server owns normalization (`storyboard_payload`), so
 * this page never re-implements the frame grid or the shot allow-list.
 */
export function StoryboardPage({
  initialId,
  onNavigate,
}: {
  initialId: string;
  onNavigate: (hash: string) => void;
}) {
  usePageMeta("故事板", "多镜头卡片与时间轴，一次 --shots 渲染");
  const queryClient = useQueryClient();
  const boardsQuery = useStoryboards();
  const boardQuery = useStoryboard(initialId || null);

  const [boardId, setBoardId] = useState(initialId);
  const [title, setTitle] = useState(DEFAULT_TITLE);
  const [shots, setShots] = useState<StoryboardShot[]>([]);
  const [spec, setSpec] = useState<Spec>(emptySpec());
  const [saving, setSaving] = useState(false);
  const [rendering, setRendering] = useState(false);
  // A new board has nothing to fetch, so it counts as loaded immediately;
  // otherwise it would never autosave and could never get an id.
  const [loaded, setLoaded] = useState(!initialId);

  /**
   * One comparable string for everything this page can edit: title, shots and
   * the global frame count (the only `spec` field with a control). Deliberately
   * *not* the whole spec — the normalized copy the server returns carries every
   * default, and comparing all of it would make each adopted round-trip look
   * like a fresh edit, saving forever.
   */
  const saveSignature = (nextTitle: string, nextShots: StoryboardShot[], nextSpec: Spec): string =>
    stableKey({ title: nextTitle, shots: nextShots, frames: nextSpec.output?.frames ?? null });

  /** Signature of the last successful write (or of what was loaded). */
  const [savedSignature, setSavedSignature] = useState(() =>
    saveSignature(DEFAULT_TITLE, [], emptySpec()),
  );
  /**
   * Derived rather than assigned from several call sites: a `setDirty(false)` in
   * `onSuccess` cannot know whether the user typed while the request was in
   * flight, and would briefly claim "已保存" for a version never written.
   */
  const dirty = loaded && saveSignature(title, shots, spec) !== savedSignature;
  const boardIdRef = useRef(initialId);
  /** Serializes saves so two overlapping writes cannot create two boards. */
  const saveQueue = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    boardIdRef.current = boardId;
  }, [boardId]);

  // Adopt the server copy once, then never overwrite local edits with a refetch.
  useEffect(() => {
    if (loaded || !boardQuery.data) return;
    const board: Storyboard = boardQuery.data;
    setBoardId(board.id);
    setTitle(board.title);
    setShots(board.shots);
    setSpec(board.spec);
    setSavedSignature(saveSignature(board.title, board.shots, board.spec));
    setLoaded(true);
  }, [boardQuery.data, loaded]);

  const globalFrames = useMemo(() => {
    const frames = Number(spec.output?.frames ?? FALLBACK_FRAMES);
    return Number.isFinite(frames) && frames > 0 ? Math.round(frames) : FALLBACK_FRAMES;
  }, [spec]);

  // What the preflight is asked about: always mode "storyboard" with the local
  // inline shot list, whatever mode the stored spec happened to carry.
  const current = useMemo<Spec>(
    () => ({
      ...spec,
      mode: "storyboard",
      storyboard: { source: "inline", filePath: "", shots },
    }),
    [spec, shots],
  );
  // Debounce the preflight: `current` changes on every keystroke, and each new
  // key would be a fresh POST /api/storyboards/preflight.
  const [debounced, setDebounced] = useState<Spec | null>(null);
  useEffect(() => {
    if (!loaded) return;
    const timer = window.setTimeout(() => setDebounced(current), PREFLIGHT_MS);
    return () => window.clearTimeout(timer);
  }, [current, loaded]);
  const preflightQuery = useStoryboardPreflight(loaded ? debounced : null);
  // A verdict that describes an older spec must not gate the render button.
  // Identity is enough in the common case (`debounced` is one of our memoized
  // objects); the structural compare only runs when they differ.
  const preflightStale = useMemo(
    () => (debounced === null ? true : debounced !== current && stableKey(debounced) !== stableKey(current)),
    [debounced, current],
  );
  const preflight = !preflightStale && preflightQuery.isSuccess ? preflightQuery.data : null;

  const save = useMutation({
    mutationFn: (payload: SavePayload) => api.saveStoryboard(payload),
    onMutate: () => setSaving(true),
    onSuccess: (result, payload) => {
      setSaving(false);
      setBoardId(result.storyboard.id);
      // Keep the ref in step immediately: `render()` awaits a save and then
      // needs the new id, before the state update has re-rendered.
      boardIdRef.current = result.storyboard.id;
      // Baseline what we *sent* for title/shots (the server sanitizes them, so
      // comparing against the returned copy would look like a fresh edit every
      // round-trip and re-save forever) but the *normalized* spec, because that
      // is what gets adopted locally. `dirty` is derived from this, so an edit
      // made while the request was in flight stays dirty as it should.
      setSavedSignature(saveSignature(payload.title, payload.shots, result.storyboard.spec));
      // Adopt the server's normalization, keeping any spec edit the user made
      // while the request was in flight (same helper the workbench uses). If
      // such an edit exists the derived `dirty` stays true and the debounce
      // writes it once more — that edit must not be lost.
      setSpec((current) => mergeServerFixes(payload.spec, result.storyboard.spec, current));
      void queryClient.invalidateQueries({ queryKey: ["storyboards"] });
      if (!payload.id) {
        // First save assigns the id; reflect it in the URL without remounting.
        window.history.replaceState(null, "", storyboardHash(result.storyboard.id));
        toast.success("故事板已保存", "现在可以在底部渲染整板");
      }
    },
    onError: (error) => {
      setSaving(false);
      toast.error("保存失败", error instanceof ApiError ? error.message : String(error));
    },
  });

  /**
   * Save, serialized. Two reasons this is a chain rather than a bare
   * `mutateAsync`:
   *
   * - the first write is what creates the id, so a second request fired before
   *   it lands must not carry `id: undefined` — it would create a *second*
   *   board. The id is therefore resolved from the ref when the queued request
   *   actually runs, not when it was enqueued;
   * - it keeps the autosave and an explicit 渲染整板 from writing twice.
   */
  const persist = (payload: SavePayload): Promise<void> => {
    const run = saveQueue.current.then(() =>
      save.mutateAsync({ ...payload, id: boardIdRef.current || undefined }),
    ).then(() => undefined);
    // A failed save must not wedge the queue for later attempts.
    saveQueue.current = run.catch(() => undefined);
    return run;
  };

  // Debounced autosave. Re-runs only on real edits; the mutation object is left
  // out of the deps on purpose, otherwise every render would reset the timer and
  // starve the save.
  useEffect(() => {
    if (!loaded) return;
    if (saveSignature(title, shots, spec) === savedSignature) return;
    const timer = window.setTimeout(() => {
      void persist({ id: boardIdRef.current || undefined, title, shots, spec });
    }, AUTOSAVE_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, shots, spec, loaded, savedSignature]);

  const payloadNow = (): SavePayload => ({
    id: boardIdRef.current || undefined,
    title,
    shots,
    spec,
  });

  const saveNow = () => {
    if (saving) return;
    void persist(payloadNow());
  };

  const render = async () => {
    if (!boardIdRef.current) {
      toast.info("先保存故事板", "保存成功后即可渲染；编辑后会自动保存。");
      return;
    }
    setRendering(true);
    try {
      // The render reads the board from disk, so a pending edit has to be
      // flushed first or the engine would render the previous version.
      if (dirty) await persist(payloadNow());
      const result = await api.submitStoryboard(boardIdRef.current);
      toast.success("已加入队列", `任务 ${result.job.id}`);
      onNavigate(`#/queue/${result.job.id}`);
    } catch (error) {
      toast.error("入队失败", error instanceof ApiError ? error.message : String(error));
    } finally {
      setRendering(false);
    }
  };

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(shots, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${boardId || "storyboard"}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  const importJson = async () => {
    let path = "";
    try {
      const picked = await api.pick({
        kind: "file",
        title: "导入 storyboard.json",
        filters: [{ label: "故事板 JSON", pattern: "*.json" }],
      });
      path = picked.paths[0] ?? "";
    } catch (error) {
      toast.error("无法打开选择框", error instanceof ApiError ? error.message : String(error));
      return;
    }
    if (!path) return;
    try {
      // The picked path is on the media whitelist; that guard is what keeps the
      // page from reading arbitrary local files.
      const response = await fetch(api.mediaUrl(path));
      if (!response.ok) {
        // `/api/media/preview` only serves the media allow-list; a `.json` pick
        // comes back 403 until the local service grows a text-read route.
        throw new Error(
          response.status === 403
            ? "本地服务不允许读取 .json 文件（/api/media/preview 只放行图片 / 视频 / 音频）"
            : `读取文件失败（HTTP ${response.status}）`,
        );
      }
      const parsed: unknown = JSON.parse(await response.text());
      if (!Array.isArray(parsed)) {
        toast.error("导入失败", "只接受裸镜头数组，与 tela render --shots 使用同一格式");
        return;
      }
      // Map onto the five keys the engine reads; everything else is dropped
      // instead of being carried along to be silently discarded later.
      const next = parsed.map((item) => {
        const raw = (item ?? {}) as Partial<StoryboardShot>;
        const shot: StoryboardShot = { prompt: typeof raw.prompt === "string" ? raw.prompt : "" };
        if (typeof raw.frames === "number") shot.frames = raw.frames;
        if (typeof raw.seconds === "number") shot.seconds = raw.seconds;
        if (typeof raw.seed === "number") shot.seed = raw.seed;
        if (typeof raw.prompt_neg === "string") shot.prompt_neg = raw.prompt_neg;
        return shot;
      });
      setShots(next);
      toast.success("已导入镜头", `${next.length} 镜，稍后自动保存`);
      // Import fully replaces the shot list, so a board that reaches the shot
      // ceiling here would be silently truncated by the server on save.
      if (next.length > MAX_SHOTS) {
        toast.warn("超出上限", `故事板最多 ${MAX_SHOTS} 镜，保存时会丢弃超出的部分`);
      }
    } catch (error) {
      toast.error("导入失败", error instanceof Error ? error.message : String(error));
    }
  };

  if (initialId && boardQuery.isLoading) {
    return (
      <div className="page">
        <p className="muted row gap-1">
          <Spinner size={14} /> 正在读取故事板…
        </p>
      </div>
    );
  }

  if (initialId && boardQuery.isError) {
    return (
      <div className="page">
        <Card>
          <CardBody>
            <EmptyState
              icon={<FolderOpen size={24} />}
              title="故事板读取失败"
              description={boardQuery.error instanceof ApiError ? boardQuery.error.message : String(boardQuery.error)}
              actions={
                <>
                  <Button variant="secondary" onClick={() => void boardQuery.refetch()}>
                    重试
                  </Button>
                  <Button variant="ghost" onClick={() => onNavigate("#/tools")}>
                    返回工具页
                  </Button>
                </>
              }
            />
          </CardBody>
        </Card>
      </div>
    );
  }

  return (
    <div className="page storyboard-page">
      <Card>
        <CardBody>
          <div className="workbench-head">
            <span className="row gap-2">
              <IconButton label="返回工具页" onClick={() => onNavigate("#/tools")}>
                <ArrowLeft size={15} />
              </IconButton>
              <Input
                className="storyboard-title"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                aria-label="故事板标题"
                placeholder={DEFAULT_TITLE}
              />
              <Badge tone="accent">故事板</Badge>
            </span>
            <span className="row gap-1 wrap">
              <Button variant="ghost" size="sm" icon={<Upload size={13} />} onClick={() => void importJson()}>
                导入
              </Button>
              <Button
                variant="ghost"
                size="sm"
                icon={<Download size={13} />}
                onClick={exportJson}
                disabled={shots.length === 0}
              >
                导出 storyboard.json
              </Button>
              {dirty && (
                <Button variant="secondary" size="sm" icon={<Save size={13} />} onClick={saveNow} loading={saving}>
                  保存
                </Button>
              )}
            </span>
          </div>

          <Timeline shots={shots} globalFrames={globalFrames} />

          <p className="muted small">
            当前引擎（tela 0.5.18）对每个镜头<strong>独立生成，不做首尾帧串接</strong>；没有写自己时长的镜头使用全局{" "}
            <code className="mono">{globalFrames}</code> 帧，底部总帧是按镜头求和后的估算，不是引擎自报的总量。导出的{" "}
            <code className="mono">storyboard.json</code> 是裸镜头数组，可直接用于{" "}
            <code className="mono">tela render --shots @storyboard.json</code>——导入也只接受这种数组。
          </p>

          {preflightQuery.isError && (
            // Without this a failed preflight just leaves the footer with no
            // counts, and the render button silently looks available.
            <p className="warn-text small row gap-1" role="status">
              <AlertTriangle size={12} />
              <span>
                无法预检：{preflightQuery.error instanceof ApiError ? preflightQuery.error.message : String(preflightQuery.error)}
                。仍可渲染，问题会在入队时由后端报出。
              </span>
            </p>
          )}
        </CardBody>
      </Card>

      <div className="storyboard-body">
        <Card className="storyboard-main">
          <CardBody>
            <ShotList shots={shots} globalFrames={globalFrames} onChange={setShots} />
          </CardBody>
        </Card>

        <Card className="storyboard-side">
          <CardBody>
            <div className="form-block">
              <div className="form-block-head">
                <h4>全局帧数</h4>
                <span className="muted small">
                  {isFrameGridValid(globalFrames) ? "17k+5 网格上" : "不在 17k+5 网格上"}
                </span>
              </div>
              <label className="field">
                <span className="field-label">没写自己时长的镜头用多少帧</span>
                <Input
                  type="number"
                  min={1}
                  value={globalFrames}
                  onChange={(event) => {
                    const value = Number(event.target.value);
                    const next = Number.isFinite(value) && value > 0 ? Math.round(value) : 1;
                    setSpec((prev) => ({ ...prev, output: { ...prev.output, frames: next } }));
                  }}
                  aria-label="全局帧数"
                />
                <span className="field-hint">
                  引擎在 <code className="mono">--shots</code> 下<strong>不按镜头求和</strong>：这个值只是「没写自己时长的镜头」的默认帧数（
                  {formatFrames(globalFrames)}），时间轴与底部的总帧数是按镜头求和得到的估算。
                </span>
              </label>
            </div>

            <div className="form-block">
              <div className="form-block-head">
                <h4>其他故事板</h4>
                <span className="muted small">{boardsQuery.data?.length ?? 0}</span>
              </div>
              {boardsQuery.isLoading && (
                <p className="muted row gap-1 small">
                  <Spinner size={12} /> 正在读取…
                </p>
              )}
              {boardsQuery.isSuccess && (boardsQuery.data ?? []).length === 0 && (
                <p className="muted small">还没有其他故事板。</p>
              )}
              {(boardsQuery.data ?? []).length > 0 && (
                <ul className="checklist">
                  {(boardsQuery.data ?? []).map((item) => (
                    <li key={item.id} className={item.id === boardId ? "checklist-item is-done" : "checklist-item"}>
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() => onNavigate(storyboardHash(item.id))}
                        aria-current={item.id === boardId ? "page" : undefined}
                      >
                        {item.title || item.id}
                      </button>
                      <span className="spacer" />
                      <span className="muted small">{item.shotCount} 镜</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </CardBody>
        </Card>
      </div>

      <StoryboardBar
        preflight={preflight}
        loading={preflightStale || preflightQuery.isLoading}
        saving={saving}
        dirty={dirty}
        shotCount={shots.length}
        onRender={() => void render()}
        rendering={rendering}
        onOpenQueue={() => onNavigate("#/queue")}
      />
    </div>
  );
}
