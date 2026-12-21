import { useState } from "react";
import { Eye, EyeOff, Globe2, RefreshCw, ShieldCheck } from "lucide-react";
import { ApiError } from "../../lib/api";
import { useAccessInfo } from "../../lib/access";
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardFooter,
  CardHeader,
  CopyButton,
  InlineAlert,
  KeyValue,
  Spinner,
} from "../ui";

/**
 * LAN access card.
 *
 * Shows how the local API is reachable right now: the bound host, the LAN
 * URLs other devices can use, and the access secret. The secret is masked by
 * default because the card is on screen while other people may be around.
 */
export function LanAccessCard() {
  const access = useAccessInfo();
  const [revealed, setRevealed] = useState(false);
  const info = access.data;
  const secret = info?.secret ?? null;

  return (
    <Card>
      <CardHeader
        title="局域网访问"
        subtitle="本地 API 的绑定地址与访问口令"
        icon={<Globe2 size={18} />}
        actions={
          <Button
            variant="ghost"
            size="sm"
            icon={<RefreshCw size={13} />}
            onClick={() => void access.refetch()}
            aria-label="刷新访问信息"
          />
        }
      />
      <CardBody>
        {access.isLoading ? (
          <div className="row gap-2">
            <Spinner size={14} />
            <span className="muted small">正在读取访问信息…</span>
          </div>
        ) : access.isError ? (
          <InlineAlert tone="danger" title="无法读取访问信息">
            {access.error instanceof ApiError
              ? `${access.error.message}${access.error.detail ? `（${access.error.detail}）` : ""}`
              : String(access.error)}
          </InlineAlert>
        ) : !info ? (
          <p className="muted small">访问信息不可用。</p>
        ) : (
          <>
            <KeyValue label="绑定地址" mono>
              {info.bindHost}
            </KeyValue>
            <KeyValue label="可达范围">
              {info.loopback ? (
                <Badge tone="success">仅本机</Badge>
              ) : (
                <Badge tone="warn">局域网可访问</Badge>
              )}
            </KeyValue>
            <KeyValue label="访问口令">
              {info.secretRequired ? (
                info.secretSet ? (
                  <Badge tone="success">已设置</Badge>
                ) : (
                  <Badge tone="danger">未设置</Badge>
                )
              ) : (
                <Badge tone="neutral">无需口令</Badge>
              )}
            </KeyValue>

            {info.lanUrls.length > 0 ? (
              <div className="field">
                <span className="field-label">局域网地址</span>
                {info.lanUrls.map((url) => (
                  <div key={url} className="row gap-2" style={{ justifyContent: "space-between" }}>
                    <span className="mono small">{url}</span>
                    <CopyButton value={url} label="复制地址" size="sm" />
                  </div>
                ))}
              </div>
            ) : null}

            {info.secretRequired ? (
              <div className="field">
                <span className="field-label">访问口令</span>
                {secret ? (
                  <>
                    <div className="row gap-2" style={{ justifyContent: "space-between" }}>
                      {/* Fixed-length mask: the bullet count must not leak the password length. */}
                      <span className="mono small">{revealed ? secret : "•".repeat(12)}</span>
                      <div className="row gap-2">
                        <Button
                          variant="ghost"
                          size="sm"
                          icon={revealed ? <EyeOff size={13} /> : <Eye size={13} />}
                          onClick={() => setRevealed((current) => !current)}
                          aria-label={revealed ? "隐藏口令" : "显示口令"}
                          aria-pressed={revealed}
                        />
                        <CopyButton value={secret} label="复制口令" size="sm" />
                      </div>
                    </div>
                    <span className="field-hint">口令等同管理员权限：复制后请及时清理剪贴板。</span>
                  </>
                ) : (
                  // 防御性分支：正常部署里到不了这里——远端没过口令门打不开 SPA，
                  // 本机或已过门的请求都能拿到 secret。保留它以防契约变化后界面崩溃。
                  <span className="field-hint">
                    口令已设置，但当前会话看不到它（远程且未通过口令校验）。在本机访问时会显示完整口令。
                  </span>
                )}
              </div>
            ) : null}
          </>
        )}
      </CardBody>
      <CardFooter>
        <span className="muted small">
          <ShieldCheck size={12} /> 局域网访问必须带口令：远程打开时在地址后加 <span className="mono">?k=口令</span>，
          或在启动前设置环境变量 <span className="mono">TELA_SHARED_SECRET</span>。
        </span>
      </CardFooter>
    </Card>
  );
}
