import { TriangleAlert } from "lucide-react";
import type { MinimalDependency } from "../../lib/types";
import { Button, Tooltip } from "../ui";

export function dependencyStateText(state: string): string {
  switch (state) {
    case "missing":
      return "缺失";
    case "unsupported":
      return "布局不支持";
    case "unreachable":
      return "目录层级不对";
    case "external":
      return "不在主模型根";
    default:
      return state;
  }
}

export function dependencyTooltip(dep: MinimalDependency): string {
  const name = dep.name || dep.expected;
  return `${name}${dep.dir ? ` · ${dep.dir}/` : ""}${dep.note ? ` · ${dep.note}` : ""}`;
}

/**
 * Required dependencies that are not present in the primary model root.
 * ``selfLiftEnabled`` / ``audioRequired`` let a page ignore models its current
 * spec will not consume (SelfLift off, audio disabled in 极简生成).
 */
export function dependencyProblems(
  dependencies: MinimalDependency[],
  {
    selfLiftEnabled = true,
    audioRequired = true,
  }: { selfLiftEnabled?: boolean; audioRequired?: boolean } = {},
): MinimalDependency[] {
  return dependencies.filter((dep) => {
    if (!dep.required || dep.state === "ok") return false;
    if (dep.key === "latentUpscaler" && !selfLiftEnabled) return false;
    if (dep.key === "audioVae" && !audioRequired) return false;
    return true;
  });
}

export function ModelDependencyChips({
  dependencies,
  label = "模型依赖",
}: {
  dependencies: MinimalDependency[];
  label?: string;
}) {
  return (
    <div className="minimal-fixed-bar" aria-label={label}>
      {dependencies.map((dep) => (
        <Tooltip key={dep.key} content={dependencyTooltip(dep)}>
          <span className={`minimal-fixed-chip is-${dep.state}`}>
            <span
              className={`status-dot is-${
                dep.state === "ok" ? "ok" : dep.state === "missing" ? "error" : "warn"
              }`}
            />
            {dep.label}
          </span>
        </Tooltip>
      ))}
    </div>
  );
}

export function ModelDependencyWarning({
  dependencies,
  onRead,
  onOpenAssets,
}: {
  dependencies: MinimalDependency[];
  onRead: () => void;
  onOpenAssets: () => void;
}) {
  if (dependencies.length === 0) return null;
  return (
    <div className="minimal-warning">
      <TriangleAlert size={16} />
      <div className="minimal-warning-text">
        <strong>固定依赖未就绪</strong>
        <span className="muted small">
          {dependencies
            .map((dep) => `${dep.label}（${dependencyStateText(dep.state)}）`)
            .join(" · ")}
        </span>
      </div>
      <span className="spacer" />
      <Button variant="ghost" size="sm" onClick={onRead}>
        查看必读
      </Button>
      <Button variant="secondary" size="sm" onClick={onOpenAssets}>
        打开资产页
      </Button>
    </div>
  );
}
