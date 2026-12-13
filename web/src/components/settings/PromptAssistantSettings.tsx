import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Cloud, Cpu, KeyRound, Power, RefreshCw, Save, Sparkles, Square } from "lucide-react";
import { useEffect, useState } from "react";
import { api, ApiError } from "../../lib/api";
import { useLlmStatus } from "../../lib/queries";
import type { Bootstrap } from "../../lib/types";
import { toast } from "../../stores/toasts";
import { Badge, Button, Card, CardBody, CardHeader, InlineAlert, Spinner } from "../ui";

type Provider = "off" | "cloud" | "local";

export function PromptAssistantSettings({ bootstrap }: { bootstrap: Bootstrap }) {
  const queryClient = useQueryClient();
  const config = bootstrap.settings.settings.promptAssistant;
  const llmQuery = useLlmStatus();
  const llm = llmQuery.data;

  const [provider, setProvider] = useState<Provider>(config.provider);
  const [baseUrl, setBaseUrl] = useState(config.cloud.baseUrl);
  const [model, setModel] = useState(config.cloud.model);
  const [temperature, setTemperature] = useState(String(config.cloud.temperature));
  const [maxTokens, setMaxTokens] = useState(String(config.cloud.maxTokens));
  const [timeoutS, setTimeoutS] = useState(String(config.cloud.timeoutS));
  const [apiKey, setApiKey] = useState("");
  const [modelPath, setModelPath] = useState(config.local.modelPath);
  const [ctxSize, setCtxSize] = useState(String(config.local.ctxSize));
  const [gpuLayers, setGpuLayers] = useState(String(config.local.gpuLayers));
  const [idleMinutes, setIdleMinutes] = useState(String(config.local.idleMinutes));
  const [unload, setUnload] = useState(config.local.unloadBeforeRender);
  const [useMmproj, setUseMmproj] = useState(config.local.useMmproj);
  const [fullGuide, setFullGuide] = useState(config.defaults.fullGuide);

  useEffect(() => {
    setProvider(config.provider);
  }, [config.provider]);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["llm"] });
    void queryClient.invalidateQueries({ queryKey: ["settings"] });
    void queryClient.invalidateQueries({ queryKey: ["bootstrap"] });
  };

  const save = useMutation({
    mutationFn: (patch: Record<string, unknown>) => api.saveSettings(patch),
    onSuccess: () => {
      toast.success("设置已保存");
      invalidate();
    },
    onError: (error) =>
      toast.error("保存失败", error instanceof ApiError ? error.message : String(error)),
  });

  const saveKey = useMutation({
    mutationFn: () => api.saveLlmKey(apiKey),
    onSuccess: () => {
      toast.success("API Key 已保存");
      setApiKey("");
      invalidate();
    },
    onError: (error) =>
      toast.error("保存 Key 失败", error instanceof ApiError ? error.message : String(error)),
  });

  const clearKey = useMutation({
    mutationFn: () => api.clearLlmKey(),
    onSuccess: () => {
      toast.success("API Key 已清除");
      invalidate();
    },
    onError: (error) =>
      toast.error("清除失败", error instanceof ApiError ? error.message : String(error)),
  });

  const start = useMutation({
    mutationFn: () => api.startLlm(),
    onSuccess: () => {
      toast.info("正在加载本地模型");
      invalidate();
    },
    onError: (error) =>
      toast.error("无法启动", error instanceof ApiError ? error.message : String(error)),
  });

  const stop = useMutation({
    mutationFn: () => api.stopLlm(),
    onSuccess: () => {
      toast.success("本地模型已停止");
      invalidate();
    },
    onError: (error) =>
      toast.error("无法停止", error instanceof ApiError ? error.message : String(error)),
  });

  const test = useMutation({
    mutationFn: () => api.testLlm(),
    onSuccess: (result) => toast.success("连接成功", `${result.model} · ${result.elapsedMs} ms`),
    onError: (error) =>
      toast.error("连接失败", error instanceof ApiError ? error.message : String(error)),
  });

  const saveProvider = (next: Provider) => {
    setProvider(next);
    save.mutate({
      promptAssistant: {
        provider: next,
        cloud: {
          baseUrl: baseUrl.trim(),
          model: model.trim(),
          temperature: Number(temperature) || 0.6,
          maxTokens: Number(maxTokens) || 4096,
          timeoutS: Number(timeoutS) || 180,
        },
        local: {
          modelPath: modelPath.trim(),
          ctxSize: Number(ctxSize) || 16384,
          gpuLayers: Number(gpuLayers) || 99,
          idleMinutes: Number(idleMinutes) || 10,
          unloadBeforeRender: unload,
          useMmproj,
        },
        defaults: { fullGuide },
      },
    });
  };

  return (
    <div className="settings-section">
      <InlineAlert tone="info" title="云端与本地互斥">
        同一时间只使用一种来源。云端只认 OpenAI 兼容端点（自定义填写）；本地模式由应用启动
        llama.cpp，模型放在 <code className="mono">TELA-MODELS/llm</code>。
      </InlineAlert>

      <div className="settings-grid">
        {(["off", "cloud", "local"] as const).map((key) => (
          <button
            key={key}
            type="button"
            className={`provider-card ${provider === key ? "is-active" : ""}`}
            onClick={() => saveProvider(key)}
          >
            <span className="provider-icon">
              {key === "off" ? <Power size={18} /> : key === "cloud" ? <Cloud size={18} /> : <Cpu size={18} />}
            </span>
            <span>
              <strong>{key === "off" ? "关闭" : key === "cloud" ? "云端 API" : "本地 llama.cpp"}</strong>
              <span className="muted small">
                {key === "off"
                  ? "不显示生成入口"
                  : key === "cloud"
                    ? "自定义 OpenAI 兼容服务"
                    : "离线运行，占用显存"}
              </span>
            </span>
            {provider === key && <Badge tone="accent">当前</Badge>}
          </button>
        ))}
      </div>

      {provider === "cloud" && (
        <Card>
          <CardHeader title="云端端点" subtitle="不做厂商预设；只填写你自己的服务" icon={<Cloud size={18} />} />
          <CardBody>
            <div className="form-grid-2">
              <label className="field">
                <span className="field-label">Base URL</span>
                <input
                  className="input mono"
                  value={baseUrl}
                  placeholder="https://api.example.com/v1"
                  onChange={(event) => setBaseUrl(event.target.value)}
                />
                <span className="field-hint">兼容 /v1 或 /v1/chat/completions。</span>
              </label>
              <label className="field">
                <span className="field-label">模型名</span>
                <input
                  className="input mono"
                  value={model}
                  placeholder="your-model-name"
                  onChange={(event) => setModel(event.target.value)}
                />
              </label>
            </div>
            <div className="form-grid-2">
              <label className="field">
                <span className="field-label">Temperature</span>
                <input className="input" type="number" step={0.1} value={temperature} onChange={(event) => setTemperature(event.target.value)} />
              </label>
              <label className="field">
                <span className="field-label">Max tokens</span>
                <input className="input" type="number" value={maxTokens} onChange={(event) => setMaxTokens(event.target.value)} />
              </label>
              <label className="field">
                <span className="field-label">超时（秒）</span>
                <input className="input" type="number" value={timeoutS} onChange={(event) => setTimeoutS(event.target.value)} />
              </label>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="llm-api-key">
                API Key
              </label>
              <div className="pa-key-row">
                <input
                  id="llm-api-key"
                  className="input mono"
                  type="password"
                  value={apiKey}
                  placeholder={llm?.cloud.keySet ? "已保存，留空保持不变" : "sk-…"}
                  onChange={(event) => setApiKey(event.target.value)}
                  disabled={llm?.cloud.envKey}
                />
                <Button variant="primary" size="sm" icon={<KeyRound size={13} />} onClick={() => saveKey.mutate()} disabled={!apiKey.trim() || llm?.cloud.envKey} loading={saveKey.isPending}>
                  保存 Key
                </Button>
                <Button variant="ghost" size="sm" onClick={() => clearKey.mutate()} disabled={!llm?.cloud.keySet || llm?.cloud.envKey} loading={clearKey.isPending}>
                  清除
                </Button>
                <Button variant="secondary" size="sm" icon={<Sparkles size={13} />} onClick={() => test.mutate()} loading={test.isPending}>
                  测试连接
                </Button>
              </div>
              <span className="field-hint">
                {llm?.cloud.envKey
                  ? "由 TELA_LLM_API_KEY 提供，不能在界面修改。"
                  : "保存在 config/secrets.json，不进入设置文件或诊断包。"}
              </span>
            </div>
            <div className="row gap-2">
              <Button
                variant="primary"
                size="sm"
                icon={<Save size={13} />}
                onClick={() => saveProvider("cloud")}
                loading={save.isPending}
              >
                保存端点
              </Button>
              <Badge tone={llm?.cloud.keySet ? "success" : "warn"}>
                {llm?.cloud.keySet ? "Key 已配置" : "Key 未配置"}
              </Badge>
            </div>
          </CardBody>
        </Card>
      )}

      {provider === "local" && (
        <Card>
          <CardHeader
            title="本地 llama.cpp"
            subtitle="从 TELA-MODELS/llm 选择 GGUF；渲染前自动卸载"
            icon={<Cpu size={18} />}
            actions={
              <Badge tone={llm?.local.state === "ready" ? "success" : llm?.local.state === "failed" ? "danger" : "neutral"}>
                {llm?.local.state || "stopped"}
              </Badge>
            }
          />
          <CardBody>
            <label className="field">
              <span className="field-label">模型</span>
              <select
                className="input"
                value={modelPath}
                onChange={(event) => setModelPath(event.target.value)}
              >
                <option value="">自动选择最大的主模型</option>
                {(llm?.local.models || []).map((item) => (
                  <option key={item.path} value={item.path}>
                    {item.name} · {item.quant || "GGUF"} · {(item.sizeBytes / 1024 ** 3).toFixed(1)} GB
                  </option>
                ))}
              </select>
              <span className="field-hint">排除 mmproj 与 dspark 草稿模型。</span>
            </label>
            <div className="form-grid-2">
              <label className="field">
                <span className="field-label">上下文 ctx</span>
                <input className="input" type="number" value={ctxSize} onChange={(event) => setCtxSize(event.target.value)} />
              </label>
              <label className="field">
                <span className="field-label">GPU 层数</span>
                <input className="input" type="number" value={gpuLayers} onChange={(event) => setGpuLayers(event.target.value)} />
              </label>
              <label className="field">
                <span className="field-label">空闲卸载（分钟）</span>
                <input className="input" type="number" value={idleMinutes} onChange={(event) => setIdleMinutes(event.target.value)} />
              </label>
            </div>
            <div className="setting-rows is-tight">
              <label className="setting-row is-static">
                <span className="setting-row-text">
                  <span className="setting-label">渲染前自动卸载</span>
                  <span className="setting-desc">避免 17 GB LLM 与 tela 抢显存。</span>
                </span>
                <input type="checkbox" checked={unload} onChange={(event) => setUnload(event.target.checked)} />
              </label>
              <label className="setting-row is-static">
                <span className="setting-row-text">
                  <span className="setting-label">加载 mmproj</span>
                  <span className="setting-desc">提示词任务通常不需要；开启会多占显存。</span>
                </span>
                <input type="checkbox" checked={useMmproj} onChange={(event) => setUseMmproj(event.target.checked)} />
              </label>
            </div>
            <div className="row gap-2">
              <Button variant="primary" size="sm" icon={<Save size={13} />} onClick={() => saveProvider("local")} loading={save.isPending}>
                保存本地设置
              </Button>
              <Button
                variant="secondary"
                size="sm"
                icon={llm?.local.state === "starting" ? <Spinner size={13} /> : <Cpu size={13} />}
                onClick={() => start.mutate()}
                loading={start.isPending || llm?.local.state === "starting"}
                disabled={llm?.local.state === "ready"}
              >
                启动模型
              </Button>
              <Button variant="ghost" size="sm" icon={<Square size={13} />} onClick={() => stop.mutate()} disabled={llm?.local.state === "stopped"} loading={stop.isPending}>
                停止
              </Button>
              <Button variant="ghost" size="sm" icon={<RefreshCw size={13} />} onClick={() => void llmQuery.refetch()}>
                刷新
              </Button>
            </div>
            {llm?.local.error && (
              <InlineAlert tone="danger" title="本地模型错误">
                {llm.local.error.message}
              </InlineAlert>
            )}
            {llm?.local.port && (
              <span className="muted small mono">
                端口 {llm.local.port} · PID {llm.local.pid ?? "—"} · {llm.local.modelLabel || llm.local.model}
              </span>
            )}
          </CardBody>
        </Card>
      )}

      <Card>
        <CardHeader title="默认值" subtitle="工作台未覆盖时使用" icon={<Sparkles size={18} />} />
        <CardBody>
          <label className="setting-row is-static">
            <span className="setting-row-text">
              <span className="setting-label">使用完整技能指南</span>
              <span className="setting-desc">
                关闭时使用 compact 契约；本地上下文不足时会自动退回 compact。
              </span>
            </span>
            <input type="checkbox" checked={fullGuide} onChange={(event) => setFullGuide(event.target.checked)} />
          </label>
          <span className="muted small">
            输出描述固定用英文，台词/歌词/画面文字保留原文；这是 H3 规范的要求。
          </span>
        </CardBody>
      </Card>
    </div>
  );
}
