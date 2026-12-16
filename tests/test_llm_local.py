from __future__ import annotations

import json
from pathlib import Path

import httpx
import pytest

from app.config import SettingsStore
from app.llm_common import LlmError
from app.llm_local import LlamaServer, scan_llm_models


def _model(path: Path, size: int = 1024) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"x" * size)
    return path


class FakeProcess:
    def __init__(self) -> None:
        self.pid = 4321
        self.killed = False

    def wait(self, timeout: float | None = None) -> int:
        return 0

    def kill(self) -> None:
        self.killed = True

    def poll(self) -> int | None:
        return None


def test_scan_excludes_auxiliary_and_split_parts(tmp_path: Path) -> None:
    main = _model(tmp_path / "llm" / "Inkling-2-Mini-GGUF" / "Inkling-2-Mini-UD-Q4_K_XL.gguf", 3000)
    _model(tmp_path / "llm" / "Inkling-2-Mini-GGUF" / "mmproj-BF16.gguf", 100)
    _model(tmp_path / "llm" / "Inkling-2-Mini-GGUF" / "dspark-Inkling-2-Mini-Q8_0.gguf", 500)
    _model(tmp_path / "llm" / "Split" / "model-00001-of-00002.gguf", 1000)
    _model(tmp_path / "llm" / "Split" / "model-00002-of-00002.gguf", 1000)

    models = scan_llm_models([tmp_path])
    names = [item.name for item in models]
    assert "Inkling-2-Mini-UD-Q4_K_XL" in names
    assert "mmproj-BF16" not in names
    assert "dspark-Inkling-2-Mini-Q8_0" not in names
    assert "model-00002-of-00002" not in names
    assert models[0].path == main
    assert models[0].quant == "Q4_K_XL"
    assert models[0].mmproj is not None


def test_start_builds_expected_argv_and_stop(tmp_path: Path, monkeypatch) -> None:
    model = _model(tmp_path / "llm" / "Inkling" / "main-Q4_K_XL.gguf")
    settings = SettingsStore(tmp_path / "settings.json")
    settings.update(
        {
            "paths": {"models": str(tmp_path)},
            "promptAssistant": {
                "provider": "local",
                "local": {
                    "binaryPath": str(tmp_path / "llama-server.exe"),
                    "modelPath": str(model),
                    "ctxSize": 8192,
                    "gpuLayers": 42,
                    "idleMinutes": 10,
                },
            },
        }
    )
    (tmp_path / "llama-server.exe").write_text("fake", encoding="utf-8")
    calls: list[list[str]] = []

    def fake_popen(argv, **_kwargs):
        calls.append(list(argv))
        return FakeProcess()

    server = LlamaServer(
        settings,
        popen=fake_popen,
        wait_ready=lambda _server, _timeout: True,
        start_watchdog=False,
        log_dir=tmp_path / "logs",
    )
    status = server.start(wait=True)
    assert status["state"] == "ready"
    argv = calls[0]
    assert argv[0] == str(tmp_path / "llama-server.exe")
    assert "-m" in argv and str(model) in argv
    assert "-c" in argv and "8192" in argv
    assert "-ngl" in argv and "42" in argv
    assert "--no-ui" in argv
    assert "--api-key" in argv
    assert "--alias" in argv

    stopped = server.stop()
    assert stopped["state"] == "stopped"


def test_start_failure_reports_log_tail(tmp_path: Path) -> None:
    model = _model(tmp_path / "llm" / "Inkling" / "main-Q4_K_XL.gguf")
    settings = SettingsStore(tmp_path / "settings.json")
    settings.update(
        {
            "paths": {"models": str(tmp_path)},
            "promptAssistant": {
                "local": {
                    "binaryPath": str(tmp_path / "llama-server.exe"),
                    "modelPath": str(model),
                }
            },
        }
    )
    (tmp_path / "llama-server.exe").write_text("fake", encoding="utf-8")

    server = LlamaServer(
        settings,
        popen=lambda *_a, **_k: FakeProcess(),
        wait_ready=lambda _server, _timeout: False,
        start_watchdog=False,
        log_dir=tmp_path / "logs",
    )
    status = server.start(wait=True)
    assert status["state"] == "failed"
    assert status["error"]["code"] == "LLM_START_FAILED"


def test_missing_model_is_reported(tmp_path: Path) -> None:
    settings = SettingsStore(tmp_path / "settings.json")
    settings.update(
        {
            "paths": {"models": str(tmp_path)},
            "promptAssistant": {
                "local": {"binaryPath": str(tmp_path / "llama-server.exe")}
            },
        }
    )
    (tmp_path / "llama-server.exe").write_text("fake", encoding="utf-8")
    server = LlamaServer(
        settings,
        popen=lambda *_a, **_k: FakeProcess(),
        wait_ready=lambda _server, _timeout: True,
        start_watchdog=False,
        log_dir=tmp_path / "logs",
    )
    status = server.start(wait=True)
    assert status["state"] == "failed"
    assert status["error"]["code"] == "LLM_MODEL_MISSING"


class FakeResponse:
    def __init__(self, payload: dict) -> None:
        self.status_code = 200
        self.text = ""
        self._payload = payload

    def __enter__(self) -> "FakeResponse":
        return self

    def __exit__(self, *_args) -> False:
        return False

    def iter_bytes(self):
        yield json.dumps(self._payload).encode("utf-8")


class FakeClient:
    def __init__(self, responses: list[dict], bodies: list[dict]) -> None:
        self.responses = list(responses)
        self.bodies = bodies

    def __enter__(self) -> "FakeClient":
        return self

    def __exit__(self, *_args) -> False:
        return False

    def stream(self, _method: str, _url: str, *, headers=None, json=None):
        self.bodies.append(json)
        return FakeResponse(self.responses.pop(0))


def _local_server(tmp_path: Path, *, thinking: bool = True) -> LlamaServer:
    settings = SettingsStore(tmp_path / "settings.json")
    settings.update(
        {
            "promptAssistant": {
                "local": {"enableThinking": thinking},
            }
        }
    )
    server = LlamaServer(settings, start_watchdog=False, log_dir=tmp_path / "logs")
    server.ensure_ready = lambda _timeout: {}  # type: ignore[method-assign]
    server._port = 4321
    server._token = "test-token"
    return server


def _chat_payload(
    content: str,
    *,
    finish: str = "length",
    completion: int = 16384,
    reasoning: str = "",
) -> dict:
    return {
        "choices": [
            {
                "message": {"content": content, "reasoning_content": reasoning},
                "finish_reason": finish,
            }
        ],
        "usage": {"prompt_tokens": 100, "completion_tokens": completion},
    }


def test_chat_retries_empty_thinking_answer(tmp_path: Path, monkeypatch) -> None:
    bodies: list[dict] = []
    fake = FakeClient(
        [
            _chat_payload("", finish="length", reasoning="long reasoning"),
            _chat_payload("final prompt", finish="stop", completion=20),
        ],
        bodies,
    )
    monkeypatch.setattr(httpx, "Client", lambda **_kwargs: fake)
    result = _local_server(tmp_path).chat(
        [{"role": "user", "content": "make a prompt"}], max_tokens=16384
    )
    assert result.content == "final prompt"
    assert len(bodies) == 2
    assert bodies[0]["chat_template_kwargs"] == {"enable_thinking": True}
    assert bodies[1]["chat_template_kwargs"] == {"enable_thinking": False}


def test_chat_empty_error_reports_finish_reason_and_usage(
    tmp_path: Path, monkeypatch
) -> None:
    bodies: list[dict] = []
    fake = FakeClient(
        [
            _chat_payload("", finish="length", reasoning="x"),
            _chat_payload("", finish="length", reasoning="y"),
        ],
        bodies,
    )
    monkeypatch.setattr(httpx, "Client", lambda **_kwargs: fake)
    with pytest.raises(LlmError) as excinfo:
        _local_server(tmp_path).chat(
            [{"role": "user", "content": "make a prompt"}], max_tokens=16384
        )
    assert excinfo.value.code == "LLM_BAD_RESPONSE"
    assert "finish_reason=length" in excinfo.value.detail
    assert "completion_tokens=16384" in excinfo.value.detail
    assert "reasoning_chars=1" in excinfo.value.detail
    assert "retried_with_thinking_off=yes" in excinfo.value.detail
