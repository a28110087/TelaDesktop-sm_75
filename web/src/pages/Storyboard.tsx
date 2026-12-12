import { Card, CardBody, usePageMeta } from "../components/ui";

export function StoryboardPage({
  initialId,
  onNavigate,
}: {
  initialId: string;
  onNavigate: (hash: string) => void;
}) {
  usePageMeta("故事板", "多镜头编辑器");
  return (
    <div className="page">
      <Card>
        <CardBody>
          <p className="muted">故事板 {initialId || "（新建）"}</p>
          <button type="button" onClick={() => onNavigate("#/tools")}>
            返回工具
          </button>
        </CardBody>
      </Card>
    </div>
  );
}
