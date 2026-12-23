import { BookOpen } from "lucide-react";
import type { MinimalProfile, MvRenderSettings } from "../../lib/types";
import { ModelReadDialog } from "../models/ModelReadDialog";

/**
 * MV 制作「渲染设置」的必读弹窗。每一镜都是固定的 ref2va-multi 极简生成
 * Spec，所以依赖模型与目录结构和极简生成共用同一份模型探测结果。
 */
export function MvReadDialog({
  open,
  onOpenChange,
  profile,
  settings,
  onOpenAssets,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  profile: MinimalProfile;
  settings: Partial<MvRenderSettings>;
  onOpenAssets: () => void;
}) {
  const { fixed } = profile;
  const selectedCheckpoint =
    profile.checkpoints.find((item) => item.selected)?.name || fixed.checkpointExpected;
  const dependencies = profile.dependencies.filter((dep) => dep.key !== "loraFl2va");
  const aspect = settings.aspect || fixed.aspect;
  const megapixels = settings.megapixels ?? fixed.megapixels;

  return (
    <ModelReadDialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        <span className="row gap-2">
          <BookOpen size={18} /> MV 制作 · 必读
        </span>
      }
      description="逐镜渲染与极简生成共用同一套固定模型与采样；渲染设置里只可改基础模型、比例、分辨率与 SelfLift。"
      itemsTitle="固定参数"
      items={[
        {
          label: "主模型",
          value: `当前选择：${selectedCheckpoint}；可在渲染设置切换`,
        },
        {
          label: "LoRA",
          value: `${fixed.loraRef2va} · ${fixed.loraMode} · ${fixed.loraStrength}（每镜固定）`,
        },
        { label: "采样器", value: fixed.sampler },
        { label: "步数", value: `${fixed.steps}` },
        {
          label: "SelfLift",
          value: `${fixed.latentUpscaler} · ${fixed.stage1Steps}+${fixed.stage2Steps} · ${fixed.scale}×（默认启用，可在渲染设置关闭）`,
        },
        { label: "DiT 精度", value: `跟随主模型（默认 dit=${fixed.quantDit}）` },
        { label: "视频比例 / 分辨率", value: `${aspect} / ${megapixels} MP` },
        { label: "音频", value: "每镜复用原音频切片（audio.mode=forced），不生成新音频" },
        { label: "模式", value: "每镜 ref2va-multi；提示词引用 <Picture 1> 时才传歌手图" },
      ]}
      dependencies={dependencies}
      modelsRoot={profile.modelsRoot}
      selectedCheckpointName={selectedCheckpoint}
      audioVaeRequiredLabel="必需"
      onOpenAssets={onOpenAssets}
    />
  );
}
