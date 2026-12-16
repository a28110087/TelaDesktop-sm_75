import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Clapperboard, Layers, Lock, Mic, Paintbrush, Trash2, Wand2, Wrench } from "lucide-react";
import { useState } from "react";
import { api, ApiError } from "../lib/api";
import { storyboardHash } from "../lib/router";
import { useStoryboards } from "../lib/queries";
import type { StoryboardSummary } from "../lib/types";
import { toast } from "../stores/toasts";
import {
  Badge,
  Button,
  Card,
  CardBody,
  ConfirmDialog,
  EmptyState,
  IconButton,
  Spinner,
  Tooltip,
  usePageMeta,
} from "../components/ui";

/**
 * `#/tools` — the creative toolbox. Storyboards, the prompt assistant and the
 * RefMod builder are live; 局部重绘 is listed but disabled, so the page does not
 * pretend a planned tool is available.
 */
export function ToolsPage({ onNavigate }: { onNavigate: (hash: string) => void }) {
  usePageMeta("创作工具", "故事板、提示词助手、RefMod 与配音");
  const queryClient = useQueryClient();
  const boardsQuery = useStoryboards();
  const [pendingDelete, setPendingDelete] = useState<StoryboardSummary | null>(null);

  const remove = useMutation({
    mutationFn: (board: StoryboardSummary) => api.deleteStoryboard(board.id),
    onSuccess: (_result, board) => {
      setPendingDelete(null);
      toast.success("故事板已删除", board.title);
      void queryClient.invalidateQueries({ queryKey: ["storyboards"] });
    },
    onError: (error) => toast.error("删除失败", error instanceof ApiError ? error.message : String(error)),
  });

  const boards = boardsQuery.data ?? [];

  return (
    <div className="page">
      <Card>
        <CardBody>
          <div className="workbench-head">
            <div>
              <h2>
                <Wrench size={18} /> 创作工具
              </h2>
              <p className="muted small">围绕创作流程的增强工具，复用同一套任务与资产管线。</p>
            </div>
            <Button variant="primary" icon={<Clapperboard size={15} />} onClick={() => onNavigate(storyboardHash())}>
              新建故事板
            </Button>
          </div>
        </CardBody>
      </Card>

      <div className="tools-grid">
        <Card className="tool-card">
          <CardBody>
            <div className="row gap-2">
              <Clapperboard size={18} />
              <h3>故事板</h3>
              <Badge tone="success">可用</Badge>
            </div>
            <p className="muted small">
              把多镜头写成镜头卡片，一次 <code className="mono">tela render --shots</code> 出片。当前引擎各镜独立生成，不做首尾帧串接。
            </p>
            <Button variant="secondary" size="sm" onClick={() => onNavigate(storyboardHash())}>
              打开编辑器
            </Button>
          </CardBody>
        </Card>

        <Card className="tool-card">
          <CardBody>
            <div className="row gap-2">
              <Wand2 size={18} />
              <h3>提示词助手</h3>
              <Badge tone="success">可用</Badge>
            </div>
            <p className="muted small">
              把一句描述编译成 MiniMax H3 规范提示词；支持 T2VA / I2VA / FL2VA / L2VA / Ref2VA，
              云端与本地模型二选一。
            </p>
            <Button variant="secondary" size="sm" onClick={() => onNavigate("#/tools/prompt")}>
              打开工具
            </Button>
          </CardBody>
        </Card>

        <Card className="tool-card">
          <CardBody>
            <div className="row gap-2">
              <Layers size={18} />
              <h3>RefMod 构建</h3>
              <Badge tone="success">可用</Badge>
            </div>
            <p className="muted small">
              从参考素材构建可复用的参考潜变量（.safetensors）。三步向导，产物直接写入模型根的{" "}
              <code className="mono">refmods/</code>。
            </p>
            <Button variant="secondary" size="sm" onClick={() => onNavigate("#/tools/refmod")}>
              打开构建器
            </Button>
          </CardBody>
        </Card>

        <Card className="tool-card">
          <CardBody>
            <div className="row gap-2">
              <Mic size={18} />
              <h3>配音</h3>
              <Badge tone="success">可用</Badge>
            </div>
            <p className="muted small">
              输入一段已有视频和提示词，只重新生成音频并重封装；画面不重绘，mp4 直接复制视频轨。
            </p>
            <Button variant="secondary" size="sm" onClick={() => onNavigate("#/tools/dub")}>
              打开配音
            </Button>
          </CardBody>
        </Card>

        <Card className="tool-card is-disabled">
          <CardBody>
            <div className="row gap-2">
              <Paintbrush size={18} />
              <h3>局部重绘 · FaceFix</h3>
              <Badge tone="neutral">后续</Badge>
            </div>
            <p className="muted small">遮罩画布与面部修复；当前只有参数，没有画布。</p>
            <Tooltip content="M5 后续交付">
              <span>
                <Button variant="ghost" size="sm" disabled icon={<Lock size={13} />}>
                  尚未开放
                </Button>
              </span>
            </Tooltip>
          </CardBody>
        </Card>
      </div>

      <Card>
        <CardBody>
          <div className="form-block">
            <div className="form-block-head">
              <h4>最近的故事板</h4>
              <span className="muted small">{boards.length}</span>
            </div>
            {boardsQuery.isLoading && (
              <p className="muted row gap-1">
                <Spinner size={14} /> 正在读取…
              </p>
            )}
            {boardsQuery.isError && (
              <EmptyState
                compact
                icon={<Clapperboard size={22} />}
                title="故事板读取失败"
                description={
                  boardsQuery.error instanceof ApiError ? boardsQuery.error.message : String(boardsQuery.error)
                }
                actions={
                  <Button variant="secondary" size="sm" onClick={() => void boardsQuery.refetch()}>
                    重试
                  </Button>
                }
              />
            )}
            {boardsQuery.isSuccess && boards.length === 0 && (
              <EmptyState
                compact
                icon={<Clapperboard size={22} />}
                title="还没有故事板"
                description="故事板保存在本地 config/storyboards/。"
                actions={
                  <Button variant="secondary" size="sm" onClick={() => onNavigate(storyboardHash())}>
                    新建故事板
                  </Button>
                }
              />
            )}
            {boards.length > 0 && (
              <ul className="checklist">
                {boards.map((board) => (
                  <li key={board.id} className="checklist-item">
                    <Clapperboard size={14} className="checklist-mark" aria-hidden />
                    <span className="checklist-text">
                      <span className="checklist-title">{board.title}</span>
                      <span className="checklist-desc">
                        {board.shotCount} 镜 · 更新于 {board.updatedAt || "—"}
                      </span>
                    </span>
                    <span className="row gap-1 checklist-action">
                      <Button variant="secondary" size="sm" onClick={() => onNavigate(storyboardHash(board.id))}>
                        打开
                      </Button>
                      <IconButton
                        label={`删除故事板 ${board.title}`}
                        tone="danger"
                        onClick={() => setPendingDelete(board)}
                      >
                        <Trash2 size={13} />
                      </IconButton>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </CardBody>
      </Card>

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
        title="删除故事板"
        description={`将删除「${pendingDelete?.title ?? ""}」。已入队的任务与产物不受影响。`}
        confirmLabel="删除"
        tone="danger"
        loading={remove.isPending}
        onConfirm={() => {
          if (pendingDelete) remove.mutate(pendingDelete);
        }}
      />
    </div>
  );
}
