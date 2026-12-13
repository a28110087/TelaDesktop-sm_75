from __future__ import annotations

import threading
from pathlib import Path

import pytest

from app.config import SettingsStore
from app.events import EventBus
from app.llm_common import ChatResult, LlmError
from app.prompts import PromptService
from app.secrets import SecretStore


class FakeCloud:
    def __init__(self, contents: list[str]) -> None:
        self.contents = contents
        self.calls: list[list[dict]] = []
        self.started = threading.Event()

    def configured(self) -> bool:
        return True

    def public(self) -> dict:
        return {"baseUrl": "https://example", "model": "m", "keySet": True, "envKey": False}

    def chat(self, messages, **_kwargs) -> ChatResult:
        self.calls.append(messages)
        content = self.contents.pop(0)
        self.started.set()
        return ChatResult(
            content=content,
            model="m",
            finish_reason="stop",
            elapsed_ms=1,
            usage={},
        )


def _service(tmp_path: Path, cloud: FakeCloud) -> PromptService:
    settings = SettingsStore(tmp_path / "settings.json")
    settings.update(
        {
            "promptAssistant": {
                "provider": "cloud",
                "cloud": {"baseUrl": "https://example/v1", "model": "m"},
            }
        }
    )
    return PromptService(
        settings,
        SecretStore(tmp_path / "secrets.json"),
        EventBus(),
        cloud=cloud,
    )


BASE_TEXT = (
    "integrated_multimodal_description: [Shot 1] A cat on a windowsill.\n\n"
    "overall_soundscape: Rain and a soft purr.\n\n"
    "non_diegetic_music: N/A"
)


def test_optimize_t2va_returns_base_prompt(tmp_path: Path) -> None:
    cloud = FakeCloud([BASE_TEXT])
    result = _service(tmp_path, cloud).optimize(
        {"mode": "t2v", "output": {"frames": 121}}, "A cat", "draft"
    )
    assert result["prompt"]["h3Mode"] == "T2VA"
    assert result["prompt"]["missing"] == []
    assert result["prompt"]["text"].startswith("integrated_multimodal_description")
    assert result["meta"]["provider"] == "cloud"


def test_optimize_i2va_prepends_instruction(tmp_path: Path) -> None:
    cloud = FakeCloud([BASE_TEXT])
    result = _service(tmp_path, cloud).optimize(
        {"mode": "i2v", "firstFrame": "a.png", "output": {"frames": 121}},
        "A cat",
        "draft",
    )
    assert result["prompt"]["text"].startswith("For the target video")


def test_optimize_ref2va_six_sections(tmp_path: Path) -> None:
    content = """subject_definitions: <Picture 1> is the hero.
summary: A hero runs.
retention_analysis: <Picture 1> is preserved.
detailed_description: [Shot 1] The hero runs.
overall_soundscape: Rain.
non_diegetic_music: N/A"""
    cloud = FakeCloud([content])
    result = _service(tmp_path, cloud).optimize(
        {
            "mode": "ref2va-multi",
            "refs": [{"kind": "image", "name": "hero.png"}],
            "output": {"frames": 121},
        },
        "A hero",
        "draft",
    )
    assert result["prompt"]["format"] == "ref2va"
    assert result["prompt"]["missing"] == []


def test_missing_field_triggers_one_repair(tmp_path: Path) -> None:
    partial = "integrated_multimodal_description: [Shot 1] A cat."
    cloud = FakeCloud([partial, BASE_TEXT])
    result = _service(tmp_path, cloud).optimize(
        {"mode": "t2v", "output": {"frames": 121}}, "A cat", "draft"
    )
    assert result["meta"]["repaired"] is True
    assert result["prompt"]["missing"] == []
    assert len(cloud.calls) == 2


def test_unsupported_mode(tmp_path: Path) -> None:
    cloud = FakeCloud([BASE_TEXT])
    with pytest.raises(LlmError) as excinfo:
        _service(tmp_path, cloud).optimize(
            {"mode": "image-16mp", "output": {"frames": 1}}, "A cat", "draft"
        )
    assert excinfo.value.code == "PROMPT_MODE_UNSUPPORTED"


def test_empty_brief_is_rejected(tmp_path: Path) -> None:
    cloud = FakeCloud([BASE_TEXT])
    with pytest.raises(LlmError) as excinfo:
        _service(tmp_path, cloud).optimize(
            {"mode": "t2v", "output": {"frames": 121}}, "", "draft"
        )
    assert excinfo.value.code == "PROMPT_EMPTY_BRIEF"


def test_invalid_action_is_rejected(tmp_path: Path) -> None:
    cloud = FakeCloud([BASE_TEXT])
    with pytest.raises(LlmError) as excinfo:
        _service(tmp_path, cloud).optimize(
            {"mode": "t2v", "output": {"frames": 121}}, "A cat", "nope"
        )
    assert excinfo.value.code == "PROMPT_ACTION_INVALID"


def test_single_flight_rejects_second_request(tmp_path: Path) -> None:
    class BlockingCloud(FakeCloud):
        def chat(self, messages, **_kwargs):
            self.calls.append(messages)
            self.started.set()
            threading.Event().wait(0.3)
            return super().chat(messages, **_kwargs)

    cloud = BlockingCloud([BASE_TEXT])
    service = _service(tmp_path, cloud)
    errors: list[LlmError] = []

    def first() -> None:
        service.optimize({"mode": "t2v", "output": {"frames": 121}}, "A cat", "draft")

    thread = threading.Thread(target=first)
    thread.start()
    assert cloud.started.wait(1.0)
    with pytest.raises(LlmError) as excinfo:
        service.optimize({"mode": "t2v", "output": {"frames": 121}}, "A cat", "draft")
    assert excinfo.value.code == "LLM_BUSY"
    thread.join(timeout=3)
