import { Wrench } from "lucide-react";
import { Card, CardBody, usePageMeta } from "../components/ui";

export function ToolsPage({ onNavigate }: { onNavigate: (hash: string) => void }) {
  usePageMeta("创作工具", "故事板与 RefMod");
  return (
    <div className="page">
      <Card>
        <CardBody>
          <h2>
            <Wrench size={18} /> 创作工具
          </h2>
          <button type="button" onClick={() => onNavigate("#/tools/storyboard")}>
            打开故事板
          </button>
        </CardBody>
      </Card>
    </div>
  );
}
