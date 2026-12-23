import { FolderOpen, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import type { MinimalDependency } from "../../lib/types";
import { Badge, Button, Modal } from "../ui";

const STATE_LABEL: Record<MinimalDependency["state"], string> = {
  ok: "已找到",
  missing: "缺失",
  unsupported: "布局不支持",
  unreachable: "目录层级不对",
  external: "外部目录",
};

const STATE_TONE: Record<
  MinimalDependency["state"],
  "success" | "warn" | "danger" | "neutral"
> = {
  ok: "success",
  missing: "danger",
  unsupported: "danger",
  unreachable: "warn",
  external: "warn",
};

export interface ModelReadItem {
  label: string;
  value: string;
}

/**
 * Shared "必读" dialog: pinned parameters plus the full dependency list and
 * the model-directory tree. 极简生成 and MV 制作 both use the same fixed
 * ref2va-multi profile, so only the title and the parameter rows differ.
 */
export function ModelReadDialog({
  open,
  onOpenChange,
  title,
  description,
  items,
  itemsTitle = "默认参数",
  dependencies,
  modelsRoot,
  selectedCheckpointName,
  audioVaeRequiredLabel = "默认必需",
  note,
  onOpenAssets,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  items: ModelReadItem[];
  itemsTitle?: string;
  dependencies: MinimalDependency[];
  modelsRoot: string;
  selectedCheckpointName?: string;
  audioVaeRequiredLabel?: string;
  note?: string;
  onOpenAssets: () => void;
}) {
  const tree = directoryTree(dependencies, modelsRoot, selectedCheckpointName);

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      size="lg"
      footer={
        <>
          <Button variant="ghost" icon={<FolderOpen size={14} />} onClick={onOpenAssets}>
            打开模型资产页
          </Button>
          <span className="spacer" />
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            关闭
          </Button>
        </>
      }
    >
      <div className="minimal-read">
        <section>
          <h4>{itemsTitle}</h4>
          <dl className="minimal-read-grid">
            {items.map((item) => (
              <ReadItem key={item.label} label={item.label} value={item.value} />
            ))}
          </dl>
        </section>

        <section>
          <h4>依赖模型</h4>
          <div className="minimal-dep-list">
            {dependencies.map((dep) => (
              <div
                key={dep.key}
                className={`minimal-dep-row${dep.required ? "" : " is-inactive"}`}
              >
                <span className="minimal-dep-main">
                  <span className="minimal-dep-label">
                    {dep.label}
                    {dep.required ? (
                      <span className="muted small">
                        {" "}
                        · {dep.key === "audioVae" ? audioVaeRequiredLabel : "必需"}
                      </span>
                    ) : null}
                  </span>
                  <span className="mono small truncate">{dep.name || dep.expected}</span>
                  <span className="muted small">
                    {dep.dir}/ · {dep.relPath || dep.expected}
                  </span>
                </span>
                {dep.required ? (
                  <Badge tone={STATE_TONE[dep.state]}>{STATE_LABEL[dep.state]}</Badge>
                ) : (
                  <Badge tone="neutral">未使用</Badge>
                )}
              </div>
            ))}
          </div>
          <p className="field-hint row gap-1 minimal-read-note">
            <TriangleAlert size={12} />
            {note ?? "角色目录只认主模型根顶层；引擎不递归子目录，也不会跨根查找。"}
          </p>
        </section>

        <section>
          <h4>目录结构</h4>
          <p className="muted small minimal-tree-root">
            模型根：<code className="mono">{modelsRoot || "（未设置）"}</code>
          </p>
          <pre className="minimal-tree mono">{tree}</pre>
        </section>
      </div>
    </Modal>
  );
}

function ReadItem({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function directoryTree(
  dependencies: MinimalDependency[],
  modelsRoot: string,
  selectedCheckpointName?: string,
): string {
  const byDir = new Map<string, string[]>();
  for (const dep of dependencies) {
    const name =
      dep.key === "checkpoint"
        ? selectedCheckpointName || dep.name || dep.expected
        : dep.expected;
    const list = byDir.get(dep.dir) ?? [];
    list.push(name);
    byDir.set(dep.dir, list);
  }
  const lines = [`${modelsRoot || "<模型根>"}/`];
  for (const [dir, names] of byDir) {
    lines.push(`  ${dir}/`);
    for (const name of names) lines.push(`    ${name}`);
  }
  return lines.join("\n");
}
