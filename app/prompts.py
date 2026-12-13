"""Single-flight prompt compilation service."""

from __future__ import annotations

import logging
import secrets as _secrets
import threading
import time
from typing import Any

from .config import SettingsStore
from .events import EventBus
from .llm_cloud import CloudProvider
from .llm_common import ChatResult, LlmError
from .prompt_h3 import (
    MAX_REPAIR_ATTEMPTS,
    build_messages,
    finalize,
    fits_context,
    labels_for,
    load_skill,
    target_for,
)
from .secrets import SecretStore
from .spec import prepare_spec

log = logging.getLogger(__name__)

ACTIONS = frozenset({"draft", "rewrite", "polish", "translate"})


class PromptService:
    def __init__(
        self,
        settings: SettingsStore,
        secrets: SecretStore,
        bus: EventBus,
        *,
        cloud: CloudProvider | None = None,
        local: Any | None = None,
    ) -> None:
        self.settings = settings
        self.secrets = secrets
        self.bus = bus
        self.cloud = cloud or CloudProvider(settings, secrets)
        self.local = local
        self._lock = threading.Lock()
        self._cancel = threading.Event()
        self._active_id = ""

    # -- status ---------------------------------------------------------
    def status(self) -> dict[str, Any]:
        config = self.settings.section("promptAssistant")
        provider = str(config.get("provider") or "off")
        local_status = self.local.status() if self.local is not None else {
            "state": "stopped",
            "installed": False,
            "models": [],
            "error": None,
        }
        render_busy = bool(getattr(self, "render_busy", lambda: False)())
        can = provider in {"cloud", "local"} and (
            self.cloud.configured() if provider == "cloud" else bool(local_status.get("installed"))
        )
        reason = ""
        if provider == "off":
            reason = "提示词助手未启用"
        elif provider == "cloud" and not self.cloud.configured():
            reason = "云端端点或模型未配置"
        elif provider == "local" and not local_status.get("installed"):
            reason = "未找到可用的 llama.cpp"
        if provider == "local" and render_busy:
            can = False
            reason = "渲染任务进行中，本地模型暂不可用"
        return {
            "provider": provider,
            "cloud": self.cloud.public(),
            "local": local_status,
            "renderBusy": render_busy,
            "canOptimize": can,
            "reason": reason,
        }

    # -- cancellation ---------------------------------------------------
    def cancel(self, request_id: str = "") -> None:
        if not self._active_id:
            return
        if request_id and request_id != self._active_id:
            return
        self._cancel.set()

    def cancel_active(self, reason: str = "") -> None:
        if reason:
            log.info("cancelling active prompt request: %s", reason)
        self.cancel()

    # -- main entry -----------------------------------------------------
    def optimize(
        self,
        spec: dict[str, Any],
        brief: str,
        action: str,
        options: dict[str, Any] | None = None,
        *,
        render_busy: bool = False,
    ) -> dict[str, Any]:
        options = options or {}
        action = str(action or "draft")
        if action not in ACTIONS:
            raise LlmError("PROMPT_ACTION_INVALID", "未知的优化方式", action)
        if not str(brief or "").strip() and not str(options.get("existingPrompt") or "").strip():
            raise LlmError("PROMPT_EMPTY_BRIEF", "请先写一句简短描述")
        if not self._lock.acquire(blocking=False):
            raise LlmError("LLM_BUSY", "已有一个提示词生成请求在进行", "请等待完成或取消")
        request_id = f"p-{_secrets.token_hex(4)}"
        self._active_id = request_id
        self._cancel = threading.Event()
        started = time.perf_counter()
        try:
            return self._run(
                request_id,
                spec,
                brief,
                action,
                options,
                started=started,
                render_busy=render_busy,
            )
        finally:
            self._active_id = ""
            self._lock.release()

    # -- internals ------------------------------------------------------
    def _run(
        self,
        request_id: str,
        spec: dict[str, Any],
        brief: str,
        action: str,
        options: dict[str, Any],
        *,
        started: float,
        render_busy: bool,
    ) -> dict[str, Any]:
        self._phase(request_id, "prepare", "准备提示词…", started)
        prepared, _notices = prepare_spec(spec or {})
        override = str(options.get("target") or "").strip()
        if override in {"T2VA", "I2VA", "FL2VA", "L2VA", "Ref2VA"}:
            target = override
        else:
            target = target_for(str(prepared.get("mode") or ""), prepared)
        if target is None:
            raise LlmError(
                "PROMPT_MODE_UNSUPPORTED",
                "当前模式不支持 H3 提示词生成",
                "请使用 T2VA / I2VA / FL2VA / L2VA / Ref2VA 对应的模式",
            )
        frames = int((prepared.get("output") or {}).get("frames") or 0)
        seconds = float(options.get("durationSeconds") or (frames / 24 if frames else 5))
        shots = max(1, int(options.get("shots") or 1))
        labels = labels_for(prepared, target)

        config = self.settings.section("promptAssistant")
        provider = str(config.get("provider") or "off")
        if provider == "off":
            raise LlmError("LLM_DISABLED", "提示词助手未启用", "请在设置 → 提示词助手启用")
        if provider == "local":
            if render_busy:
                raise LlmError("LLM_RENDER_BUSY", "渲染任务进行中，本地模型暂不可用", "可切换到云端或等待渲染结束")
            if self.local is None:
                raise LlmError("LLM_NOT_INSTALLED", "未配置本地 llama.cpp")
        else:
            if not self.cloud.configured():
                raise LlmError("LLM_NOT_CONFIGURED", "尚未配置云端模型", "请在设置中填写 Base URL 与模型名")

        compact = self._should_compact(config, provider, target, brief, options)
        messages = build_messages(
            target,
            prepared,
            brief,
            action,
            seconds=seconds,
            shots=shots,
            compact=compact,
            existing=str(options.get("existingPrompt") or ""),
            labels=labels,
        )
        self._phase(request_id, "generating", "生成提示词…", started)
        result = self._chat(provider, messages, config, started)
        prompt = finalize(
            result.content,
            target=target,
            seconds=seconds,
            shots=shots,
            labels=labels,
        )
        repaired = False
        if prompt["missing"] and MAX_REPAIR_ATTEMPTS:
            self._phase(request_id, "repairing", "补齐缺失字段…", started)
            repair_messages = [
                *messages,
                {"role": "assistant", "content": result.content},
                {
                    "role": "user",
                    "content": (
                        "Your previous answer had these defects:\n"
                        + "\n".join(f"- missing section: {item}" for item in prompt["missing"])
                        + "\n\nRewrite the COMPLETE prompt, keep the same content, fix only "
                        "these defects. Return prompt text only."
                    ),
                },
            ]
            repaired_result = self._chat(provider, repair_messages, config, started)
            repaired_prompt = finalize(
                repaired_result.content,
                target=target,
                seconds=seconds,
                shots=shots,
                labels=labels,
            )
            if len(repaired_prompt["missing"]) < len(prompt["missing"]):
                prompt = repaired_prompt
                result = repaired_result
                repaired = True

        elapsed = int((time.perf_counter() - started) * 1000)
        meta = result.as_meta()
        meta["elapsedMs"] = elapsed
        meta["repaired"] = repaired
        self._phase(request_id, "done", "生成完成", started)
        return {"requestId": request_id, "prompt": prompt, "meta": meta}

    def _chat(
        self,
        provider: str,
        messages: list[dict[str, str]],
        config: dict[str, Any],
        started: float,
    ) -> ChatResult:
        cloud = config.get("cloud") or {}
        local = config.get("local") or {}
        if provider == "cloud":
            return self.cloud.chat(
                messages,
                temperature=cloud.get("temperature", 0.6),
                max_tokens=cloud.get("maxTokens", 4096),
                timeout=cloud.get("timeoutS", 180),
                cancel=self._cancel,
            )
        if self.local is None:
            raise LlmError("LLM_NOT_INSTALLED", "未配置本地 llama.cpp")
        return self.local.chat(
            messages,
            temperature=0.6,
            max_tokens=4096,
            timeout=300,
            cancel=self._cancel,
        )

    def _should_compact(
        self,
        config: dict[str, Any],
        provider: str,
        target: str,
        brief: str,
        options: dict[str, Any],
    ) -> bool:
        guide = load_skill(target, compact=False)
        max_tokens = int((config.get("cloud") or {}).get("maxTokens") or 4096)
        if provider == "cloud":
            full = (config.get("defaults") or {}).get("fullGuide", True)
            return not bool(full) or not fits_context(
                system=guide, brief=brief, max_tokens=max_tokens, ctx=64_000
            )
        ctx = int((config.get("local") or {}).get("ctxSize") or 16384)
        return not fits_context(system=guide, brief=brief, max_tokens=max_tokens, ctx=ctx)

    def _phase(self, request_id: str, phase: str, message: str, started: float) -> None:
        self.bus.publish(
            "prompt.state",
            {
                "requestId": request_id,
                "phase": phase,
                "message": message,
                "elapsedMs": int((time.perf_counter() - started) * 1000),
            },
        )
