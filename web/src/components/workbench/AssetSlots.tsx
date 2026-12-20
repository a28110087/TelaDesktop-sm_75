import clsx from "clsx";
import {
  ArrowDown,
  ArrowUp,
  FileAudio,
  Film,
  ImageIcon,
  LibraryBig,
  Plus,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, ApiError } from "../../lib/api";
import type { AssetProbe, LibraryItem, Spec } from "../../lib/types";
import { countPictureRefs } from "../../lib/spec";
import { bytes } from "../../lib/format";
import { toast } from "../../stores/toasts";
import { useWorkbench } from "../../stores/workbench";
import { Button, IconButton, Input, Tooltip } from "../ui";
import { LibraryPickerDialog } from "../library/LibraryPickerDialog";

const IMAGE_FILTERS = [{ label: "图片", pattern: "*.png;*.jpg;*.jpeg;*.webp;*.bmp;*.tif;*.tiff" }];
const VIDEO_FILTERS = [{ label: "视频", pattern: "*.mp4;*.mov;*.mkv;*.webm;*.avi;*.m4v" }];
const AUDIO_FILTERS = [{ label: "音频", pattern: "*.wav;*.mp3;*.flac;*.m4a;*.aac;*.ogg;*.opus" }];
/**
 * Default filter for the material slot: every supported kind at once.
 *
 * The common dialog lists the filters in a dropdown in its bottom-right corner,
 * so switching to a specific kind is one click away — but it must not *start*
 * on "图片", which hid every video and audio file the user meant to add. The
 * combined entry comes first because the dialog opens on filter #1.
 */
const ANY_MEDIA = [
  {
    label: "全部素材",
    pattern: [IMAGE_FILTERS, VIDEO_FILTERS, AUDIO_FILTERS].map((group) => group[0].pattern).join(";"),
  },
  ...IMAGE_FILTERS,
  ...VIDEO_FILTERS,
  ...AUDIO_FILTERS,
];

/**
 * What each mode expects in its slots, shown only when the slots are empty.
 * Prompt-only modes (`inputs: []`) are absent on purpose: their card is not
 * rendered at all, so a hint there would never appear.
 */
const MODE_EMPTY_HINT: Record<string, string> = {
  "ref2va-swap": "放入 guide 视频与被替换人物的参考图；动作与音频取自视频。",
  "ref2va-multi": "人物、道具、场景各一张，顺序即 <Picture N> 的编号顺序。",
  i2v: "只需要一张首帧图；尾帧留空即自由生成。",
  "fl2va-keyframes": "首帧与尾帧都要给；中间过程由引擎插值。",
  "viggle-remake": "放入源视频与 sheet / RefMod，重制时保留动作节奏。",
  "long-video": "参考图可选；长视频的分镜靠提示词按窗口分段。",
  "image-16mp": "参考图可选；高分辨率静图渲染更久、更容易 OOM。",
  "image-4-8mp": "参考图可选；适合快速迭代构图。",
};

function kindOf(path: string): "image" | "video" | "audio" {
  const suffix = path.split(".").pop()?.toLowerCase() ?? "";
  if (["mp4", "mov", "mkv", "webm", "avi", "m4v"].includes(suffix)) return "video";
  if (["wav", "mp3", "flac", "m4a", "aac", "ogg", "opus"].includes(suffix)) return "audio";
  return "image";
}

export function AssetSlots({
  spec,
  onChange,
  inputs = null,
  modeLabel = "",
  disabled = false,
  getLatestSpec,
  variant = "card",
  title = "素材槽",
  pickTitle,
  emptyHint,
  note,
  frames = ["firstFrame", "lastFrame"],
  promptRefs = false,
  layout = "rows",
  defaultSizeExpr = "",
  showPromptOnly = true,
  showSizeInput = true,
}: {
  spec: Spec;
  onChange: (spec: Spec) => void;
  /**
   * Slots the current mode consumes (`refs` / `frames`), from the mode metadata.
   * `null` means the metadata has not loaded yet - show everything rather than
   * flashing an empty card and then re-filling it.
   */
  inputs?: string[] | null;
  modeLabel?: string;
  disabled?: boolean;
  /**
   * A fresh read of the spec while the native file dialog is open. The
   * workbench keeps its spec in a Zustand store; the storyboard editor passes
   * its own ref so adding material cannot overwrite edits made in the meantime
   * (or write the wrong page's spec).
   */
  getLatestSpec?: () => Spec | undefined;
  /**
   * `card` is the workbench's standalone 素材槽; `block` is a `form-block`
   * section for the storyboard side column, without the outer card chrome.
   */
  variant?: "card" | "block";
  title?: string;
  pickTitle?: string;
  /** Replaces the mode-derived empty-state line (e.g. optional global refs). */
  emptyHint?: ReactNode;
  /** Extra explanatory line under the slot list. */
  note?: ReactNode;
  /**
   * Which keyframe slots to show. The prompt assistant's I2VA / L2VA targets
   * only accept one of them; the workbench keeps the default (both).
   */
  frames?: ("firstFrame" | "lastFrame")[];
  /** tela 0.5.20+: show the per-ref `:prompt` (prompt-encoder only) toggle. */
  promptRefs?: boolean;
  /**
   * `rows` is the workbench's compact list. `cards` is the 极简生成 layout:
   * horizontal 3:2 cards without the prompt-only checkbox or size modifier.
   */
  layout?: "rows" | "cards";
  /** Size modifier written to newly added image/video refs (e.g. `"max"`). */
  defaultSizeExpr?: string;
  /** Force-hide the per-ref prompt-only toggle (cards mode always hides it). */
  showPromptOnly?: boolean;
  /** Force-hide the per-ref size modifier input (cards mode always hides it). */
  showSizeInput?: boolean;
}) {
  const [probes, setProbes] = useState<Record<string, AssetProbe>>({});
  const [busy, setBusy] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const getLatest =
    getLatestSpec ?? (() => useWorkbench.getState().spec ?? undefined);

  const refs = spec.refs ?? [];
  const cards = layout === "cards";
  const promptOnlyVisible = showPromptOnly && !cards;
  const sizeInputVisible = showSizeInput && !cards;
  const showRefs = inputs === null || inputs.includes("refs");
  const showFirst = (inputs === null || inputs.includes("frames")) && frames.includes("firstFrame");
  const showLast = (inputs === null || inputs.includes("frames")) && frames.includes("lastFrame");
  const showFrames = showFirst || showLast;
  // Engine labels: images are <Picture N>, videos <Video K>, audio <Audio N>.
  // Keep the slot badges and the reference-range warning on the same numbering.
  const pictureCount = refs.filter((ref) => ref.kind === "image").length;
  const videoCount = refs.filter((ref) => ref.kind === "video").length;
  const referenced = countPictureRefs(spec.prompt?.text ?? "");
  // Values survive a mode switch (the picker promises that), so a mode can hold
  // material it no longer displays. build_args still emits those flags, so warn
  // instead of letting them travel invisibly.
  const hiddenRefs = !showRefs ? refs.length : 0;
  const hiddenFrames =
    (showFirst || !spec.firstFrame ? 0 : 1) + (showLast || !spec.lastFrame ? 0 : 1);

  // Probe every path we do not have a result for yet (survives draft reloads).
  // Depend on a stable string key instead of `probes` itself: including the
  // state we write here made the effect re-run on its own results.
  const probeKey = useMemo(
    () =>
      JSON.stringify(
        refs
          .map((ref) => ref.path)
          .concat([spec.firstFrame, spec.lastFrame].filter(Boolean))
          .filter((path) => path && !probes[path]),
      ),
    [probes, refs, spec.firstFrame, spec.lastFrame],
  );

  useEffect(() => {
    let missing: string[] = [];
    try {
      missing = JSON.parse(probeKey) as string[];
    } catch {
      missing = [];
    }
    if (missing.length === 0) return;
    let cancelled = false;
    api
      .probeAssets(missing)
      .then((result) => {
        if (cancelled) return;
        setProbes((current) => {
          const next = { ...current };
          for (const asset of result.assets) next[asset.path] = asset;
          return next;
        });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [probeKey]);

  const pick = useCallback(
    async (kind: "media" | "image") => {
      if (busy) return;
      setBusy(true);
      try {
        const result = await api.pick({
          kind: "file",
          title: pickTitle ?? (kind === "media" ? "添加参考素材" : "选择图片"),
          filters: kind === "media" ? ANY_MEDIA : IMAGE_FILTERS,
        });
        if (result.paths.length === 0) return;
        const probed = await api.probeAssets(result.paths);
        const usable = probed.assets.filter((asset) => {
          if (asset.kind) return true;
          toast.warn("已跳过不支持的素材", `${asset.name} 不是图片 / 视频 / 音频`);
          return false;
        });
        if (usable.length === 0) return;
        setProbes((current) => {
          const next = { ...current };
          for (const asset of usable) next[asset.path] = asset;
          return next;
        });
        // Read the freshest spec from the store: the dialog is modal, but other
        // edits (probe results, a draft reload) can land while it is open, and
        // this callback closes over `spec` from an earlier render.
        const latest = getLatest() ?? spec;
        const nextRefs = [...latest.refs];
        for (const asset of usable) {
          const kind = asset.kind || kindOf(asset.path);
          const ref: Spec["refs"][number] = {
            id: `r${nextRefs.length + 1}`,
            kind,
            path: asset.path,
          };
          if (defaultSizeExpr && kind !== "audio") ref.sizeExpr = defaultSizeExpr;
          nextRefs.push(ref);
        }
        onChange({ ...latest, refs: nextRefs.map((ref, index) => ({ ...ref, id: `r${index + 1}` })) });
      } catch (error) {
        toast.error("无法添加素材", error instanceof ApiError ? error.message : String(error));
      } finally {
        setBusy(false);
      }
    },
    [busy, defaultSizeExpr, getLatest, onChange, pickTitle, spec],
  );

  const addFromLibrary = useCallback(
    (items: LibraryItem[]) => {
      const latest = getLatest() ?? spec;
      const existing = new Set(latest.refs.map((ref) => ref.path));
      const additions: { item: LibraryItem; kind: "image" | "video" | "audio" }[] = [];
      for (const item of items) {
        if (item.kind !== "image" && item.kind !== "video" && item.kind !== "audio") continue;
        if (!item.exists || existing.has(item.path)) continue;
        existing.add(item.path);
        additions.push({ item, kind: item.kind });
      }
      if (additions.length === 0) {
        toast.info("没有可添加的作品", "已选作品可能已在素材槽里，或文件已被移动 / 删除。");
        return;
      }
      // Seed the probe cache from the library row so the new rows show
      // dimensions immediately instead of flashing 读取中….
      setProbes((current) => {
        const next = { ...current };
        for (const { item, kind } of additions) {
          next[item.path] = {
            path: item.path,
            exists: item.exists,
            kind,
            name: item.name,
            sizeBytes: item.sizeBytes,
            width: item.width,
            height: item.height,
            durationS: item.durationS,
            error: "",
          };
        }
        return next;
      });
      const nextRefs = [...latest.refs];
      for (const { item, kind } of additions) {
        const ref: Spec["refs"][number] = { id: `r${nextRefs.length + 1}`, kind, path: item.path };
        if (defaultSizeExpr && kind !== "audio") ref.sizeExpr = defaultSizeExpr;
        nextRefs.push(ref);
      }
      onChange({ ...latest, refs: nextRefs.map((ref, index) => ({ ...ref, id: `r${index + 1}` })) });
      toast.success(`已从作品库添加 ${additions.length} 项素材`, "顺序即参考编号顺序");
    },
    [defaultSizeExpr, getLatest, onChange, spec],
  );

  const pickFrame = useCallback(
    async (which: "firstFrame" | "lastFrame") => {
      if (busy) return;
      setBusy(true);
      try {
        const result = await api.pick({
          kind: "file",
          title: which === "firstFrame" ? "选择首帧" : "选择尾帧",
          filters: IMAGE_FILTERS,
        });
        if (result.paths.length === 0) return;
        const probed = await api.probeAssets([result.paths[0]]);
        const asset = probed.assets[0];
        if (asset?.kind !== "image") {
          toast.warn("请选择图片文件");
          return;
        }
        setProbes((current) => ({ ...current, [asset.path]: asset }));
        const latest = getLatest() ?? spec;
        onChange({ ...latest, [which]: asset.path });
      } catch (error) {
        toast.error("无法选择首尾帧", error instanceof ApiError ? error.message : String(error));
      } finally {
        setBusy(false);
      }
    },
    [busy, getLatest, onChange, spec],
  );

  const removeRef = (index: number) => {
    const next = refs.filter((_, position) => position !== index);
    onChange({ ...spec, refs: next.map((ref, position) => ({ ...ref, id: `r${position + 1}` })) });
  };

  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= refs.length) return;
    const next = [...refs];
    [next[index], next[target]] = [next[target], next[index]];
    onChange({ ...spec, refs: next.map((ref, position) => ({ ...ref, id: `r${position + 1}` })) });
  };

  const setSizeExpr = (index: number, value: string) => {
    const next = refs.map((ref, position) =>
      position === index ? { ...ref, sizeExpr: value.trim() || undefined } : ref,
    );
    onChange({ ...spec, refs: next });
  };

  const setPromptOnly = (index: number, value: boolean) => {
    const next = refs.map((ref, position) => {
      if (position !== index) return ref;
      if (!value) {
        const copy = { ...ref };
        delete copy.promptOnly;
        return copy;
      }
      return { ...ref, promptOnly: true };
    });
    onChange({ ...spec, refs: next });
  };

  const renderThumb = (path: string, kind: "image" | "video" | "audio") => {
    const probe = probes[path];
    if (kind === "image" && probe?.exists) {
      return <img className="asset-thumb" src={api.mediaUrl(path)} alt="" loading="lazy" />;
    }
    return (
      <span className={clsx("asset-thumb is-icon", kind === "audio" && "is-audio")}>
        {kind === "video" ? <Film size={18} /> : kind === "audio" ? <FileAudio size={18} /> : <ImageIcon size={18} />}
      </span>
    );
  };

  const slotLabelFor = (index: number, kind: string) => {
    if (kind === "image") {
      return `P${refs.slice(0, index + 1).filter((item) => item.kind === "image").length}`;
    }
    if (kind === "video") {
      return `V${refs.slice(0, index + 1).filter((item) => item.kind === "video").length}`;
    }
    return "A";
  };

  const renderMeta = (path: string) => {
    const probe = probes[path];
    return (
      <>
        {probe ? (
          <>
            {probe.width && probe.height ? <span>{probe.width}×{probe.height}</span> : null}
            {probe.sizeBytes > 0 ? <span>{bytes(probe.sizeBytes)}</span> : null}
            {probe.durationS ? <span>{probe.durationS.toFixed(1)}s</span> : null}
            {probe.error ? (
              <Tooltip content={probe.error}>
                <span className="warn-text row gap-1">
                  <TriangleAlert size={11} /> {probe.error}
                </span>
              </Tooltip>
            ) : null}
          </>
        ) : (
          <span className="muted">读取中…</span>
        )}
      </>
    );
  };

  // Prompt-only modes (t2v / pi-H3 / long video / storyboard / quantize) have
  // nothing to pick, so the whole card goes away instead of showing an empty
  // shell. If material is left over from another mode, keep the card so the
  // notice below can offer to clear it.
  if (!showRefs && !showFirst && !showLast && hiddenRefs === 0 && hiddenFrames === 0) return null;

  const subtitle = !showRefs
    ? "首帧 / 尾帧作为关键帧约束"
    : !showFrames
      ? "顺序即 <Picture 1..N> / <Video 1> / <Audio 1>"
      : "参考素材，或首帧 / 尾帧关键帧";

  const content = (
    <>
      <div className="row gap-2 wrap">
        {showRefs && (
          <>
            <Button variant="secondary" size="sm" icon={<Plus size={14} />} loading={busy} onClick={() => void pick("media")} disabled={disabled}>
              添加素材
            </Button>
            {/* Same source as 添加素材, but the files are picked from the
                works that already exist in the library (including the ones
                rendered this session). */}
            <Button
              variant="secondary"
              size="sm"
              icon={<LibraryBig size={14} />}
              onClick={() => setLibraryOpen(true)}
              disabled={disabled || busy}
            >
              从作品库选
            </Button>
          </>
        )}
        {showFrames && (
          <>
            {showFirst && (
              <Button variant="ghost" size="sm" icon={<ImageIcon size={14} />} onClick={() => void pickFrame("firstFrame")} disabled={disabled || busy}>
                首帧
              </Button>
            )}
            {showLast && (
              <Button variant="ghost" size="sm" icon={<ImageIcon size={14} />} onClick={() => void pickFrame("lastFrame")} disabled={disabled || busy}>
                尾帧
              </Button>
            )}
          </>
        )}
        <span className="spacer" />
        {showRefs && (
          <span className="muted small">
            图片 {pictureCount} · 视频 {videoCount} · 提示词引用 {referenced.length > 0 ? referenced.join(", ") : "—"}
          </span>
        )}
      </div>

      {(hiddenRefs > 0 || hiddenFrames > 0) && (
        <div className="asset-empty">
          <TriangleAlert size={16} />
          <span>
            {modeLabel || "当前模式"}不使用素材槽，已保留的
            {hiddenRefs > 0 ? ` ${hiddenRefs} 项参考素材` : ""}
            {hiddenRefs > 0 && hiddenFrames > 0 ? "、" : ""}
            {hiddenFrames > 0 ? ` ${hiddenFrames} 个首尾帧` : ""}
            仍会随命令提交。切回原模式可继续使用，或在此清空。
          </span>
          <Button
            variant="ghost"
            size="sm"
            icon={<Trash2 size={13} />}
            disabled={disabled}
            onClick={() => onChange({ ...spec, refs: [], firstFrame: "", lastFrame: "" })}
          >
            清空
          </Button>
        </div>
      )}

      {showFrames && (spec.firstFrame || spec.lastFrame) && (
        <div className={clsx("frame-row", cards && "is-cards")}>
          {(["firstFrame", "lastFrame"] as const).map((which) =>
            spec[which] && ((which === "firstFrame" && showFirst) || (which === "lastFrame" && showLast)) ? (
              <div key={which} className="frame-chip">
                {renderThumb(spec[which], "image")}
                <span className="frame-chip-text">
                  <span className="frame-chip-label">{which === "firstFrame" ? "首帧" : "尾帧"}</span>
                  <span className="truncate small mono">{spec[which].split(/[\\/]/).pop()}</span>
                </span>
                <IconButton label={`移除${which === "firstFrame" ? "首帧" : "尾帧"}`} onClick={() => onChange({ ...spec, [which]: "" })}>
                  <X size={13} />
                </IconButton>
              </div>
            ) : null,
          )}
        </div>
      )}

      {showRefs && (
        refs.length === 0 ? (
          <div className="asset-empty">
            <ImageIcon size={16} />
            <span>
              {emptyHint ??
                (inputs?.includes("frames")
                  ? "还没有参考素材。也可以只填首帧 / 尾帧。"
                  : "还没有素材。这个模式需要至少 1 个参考图 / 视频。")}
            </span>
            {/* Mode-specific guidance lives inside the empty state, not next
                to the filled list: it explains what to drop in, so it is
                noise once there is something to look at. */}
            {!emptyHint && MODE_EMPTY_HINT[spec.mode] && (
              <span className="muted small">{MODE_EMPTY_HINT[spec.mode]}</span>
            )}
          </div>
        ) : cards ? (
          <ul className="asset-card-grid">
            {refs.map((ref, index) => (
              <li key={`${ref.path}-${index}`} className="asset-card" data-field={`refs.${index}`}>
                {renderThumb(ref.path, ref.kind)}
                <span className="asset-card-overlay">
                  <span className="asset-card-top">
                    <span className="asset-card-slot">{slotLabelFor(index, ref.kind)}</span>
                    <span className="asset-card-kind badge badge-neutral">{ref.kind}</span>
                  </span>
                  <span className="asset-card-bottom">
                    <span className="asset-name truncate" title={ref.path}>
                      {ref.path.split(/[\\/]/).pop()}
                    </span>
                    <span className="asset-meta">{renderMeta(ref.path)}</span>
                    <span className="asset-card-actions">
                      <IconButton label="上移" onClick={() => move(index, -1)} disabled={index === 0}>
                        <ArrowUp size={13} />
                      </IconButton>
                      <IconButton label="下移" onClick={() => move(index, 1)} disabled={index === refs.length - 1}>
                        <ArrowDown size={13} />
                      </IconButton>
                      <IconButton label="移除" tone="danger" onClick={() => removeRef(index)} disabled={disabled}>
                        <Trash2 size={13} />
                      </IconButton>
                    </span>
                  </span>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <ol className="asset-list">
            {refs.map((ref, index) => (
              <li key={`${ref.path}-${index}`} className="asset-row" data-field={`refs.${index}`}>
                <span className="asset-slot-no">{slotLabelFor(index, ref.kind)}</span>
                {renderThumb(ref.path, ref.kind)}
                <span className="asset-main">
                  <span className="asset-name truncate">{ref.path.split(/[\\/]/).pop()}</span>
                  <span className="asset-meta">
                    <span className="badge badge-neutral">{ref.kind}</span>
                    {renderMeta(ref.path)}
                  </span>
                </span>
                {promptOnlyVisible && promptRefs && ref.kind !== "audio" && (
                  <label
                    className={clsx("asset-prompt-only", ref.promptOnly && "is-on")}
                    title="只送进提示词编码器，跳过 VAE / DiT 参考行：省显存、防抄图，但模型看不到这张图的像素。"
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(ref.promptOnly)}
                      onChange={(event) => setPromptOnly(index, event.target.checked)}
                      disabled={disabled || ref.pinnedIndex !== undefined}
                      aria-label="仅提示词参考"
                    />
                    仅提示词
                  </label>
                )}
                {sizeInputVisible && (
                  <Input
                    className="input compact asset-size-input"
                    placeholder="尺寸修饰"
                    defaultValue={ref.sizeExpr ?? ""}
                    onBlur={(event) => setSizeExpr(index, event.target.value)}
                    disabled={disabled || ref.kind === "audio"}
                    aria-label="尺寸修饰"
                  />
                )}
                <span className="asset-actions">
                  <IconButton label="上移" onClick={() => move(index, -1)} disabled={index === 0}>
                    <ArrowUp size={13} />
                  </IconButton>
                  <IconButton label="下移" onClick={() => move(index, 1)} disabled={index === refs.length - 1}>
                    <ArrowDown size={13} />
                  </IconButton>
                  <IconButton label="移除" tone="danger" onClick={() => removeRef(index)} disabled={disabled}>
                    <Trash2 size={13} />
                  </IconButton>
                </span>
              </li>
            ))}
          </ol>
        )
      )}

      {showRefs && pictureCount > 0 && referenced.some((index) => index > pictureCount) && (
        <p className="warn-text small row gap-1">
          <TriangleAlert size={12} />
          提示词引用了超出 {pictureCount} 个槽位的编号，校验会阻断。
        </p>
      )}

      {note && <span className="field-hint">{note}</span>}

      {showRefs && (
        <LibraryPickerDialog
          open={libraryOpen}
          onOpenChange={setLibraryOpen}
          existingPaths={refs.map((ref) => ref.path)}
          onPick={addFromLibrary}
        />
      )}
    </>
  );

  if (variant === "block") {
    return (
      <section className="form-block" aria-label={title}>
        <div className="form-block-head">
          <h4>{title}</h4>
          <span className="muted small">{modeLabel ? `${modeLabel} · ${subtitle}` : subtitle}</span>
        </div>
        {content}
      </section>
    );
  }

  return (
    <section className="wb-card" aria-label="参考素材">
      <header className="wb-card-head">
        <ImageIcon size={15} />
        <h3>{title}</h3>
        <span className="muted small">{modeLabel ? `${modeLabel} · ${subtitle}` : subtitle}</span>
      </header>
      <div className="wb-card-body">{content}</div>
    </section>
  );
}
