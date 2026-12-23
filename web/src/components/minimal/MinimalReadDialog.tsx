import { BookOpen } from "lucide-react";
import type { MinimalProfile } from "../../lib/types";
import { ModelReadDialog } from "../models/ModelReadDialog";

export function MinimalReadDialog({
  open,
  onOpenChange,
  profile,
  onOpenAssets,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  profile: MinimalProfile;
  onOpenAssets: () => void;
}) {
  const { fixed } = profile;
  const selectedCheckpoint =
    profile.checkpoints.find((item) => item.selected)?.name || fixed.checkpointExpected;

  return (
    <ModelReadDialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        <span className="row gap-2">
          <BookOpen size={18} /> 极简生成 · 必读
        </span>
      }
      description="模型与采样、依赖模型与目录结构。页面可改素材、提示词、主模型、SelfLift、宽高比、分辨率、时长和模式。"
      items={[
        {
          label: "主模型",
          value: `默认名称包含 ${fixed.checkpointMatch} 的第一个；可在页面切换`,
        },
        { label: "LoRA", value: `${fixed.lora} · ${fixed.loraMode} · ${fixed.loraStrength}` },
        { label: "LoRA 切换", value: "全能参考 → Ref2VA；其他模式 → FL2VA" },
        { label: "采样器", value: fixed.sampler },
        { label: "步数", value: `${fixed.steps}` },
        {
          label: "SelfLift",
          value: `${fixed.latentUpscaler} · ${fixed.stage1Steps}+${fixed.stage2Steps} · ${fixed.scale}×（默认启用，可关闭）`,
        },
        { label: "DiT 精度", value: `跟随主模型（默认 dit=${fixed.quantDit}）` },
        { label: "宽高比 / 分辨率", value: `${fixed.aspect} / ${fixed.megapixels} MP` },
        { label: "时长", value: `${fixed.durationS} 秒` },
        { label: "音频", value: "generate（可改为沿用 / 无）" },
        { label: "seed / 元数据", value: "-1 / embed" },
      ]}
      dependencies={profile.dependencies}
      modelsRoot={profile.modelsRoot}
      selectedCheckpointName={selectedCheckpoint}
      onOpenAssets={onOpenAssets}
    />
  );
}
