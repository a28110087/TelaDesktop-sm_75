"""Local-only secrets for the prompt assistant.

Keys are deliberately kept out of ``settings.json``: that file is returned by
``/api/settings``, copied into diagnostics and easy to paste into an issue. The
environment variable wins over the file so scripts/CI never need to persist one.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from . import paths
from .util import atomic_write_json, read_json

ENV_KEY = "TELA_LLM_API_KEY"


class SecretStore:
    def __init__(self, path: Path | None = None) -> None:
        self.path = path or paths.user_secrets_path()

    def _data(self) -> dict[str, Any]:
        raw = read_json(self.path, {})
        return raw if isinstance(raw, dict) else {}

    def env_key(self) -> str:
        return str(os.environ.get(ENV_KEY) or "").strip()

    def llm_api_key(self) -> str:
        return self.env_key() or str(self._data().get("llmApiKey") or "").strip()

    def key_set(self) -> bool:
        return bool(self.llm_api_key())

    def set_llm_api_key(self, value: str) -> None:
        data = self._data()
        value = (value or "").strip()
        if value:
            data["llmApiKey"] = value
        else:
            data.pop("llmApiKey", None)
        atomic_write_json(self.path, data)

    def clear_llm_api_key(self) -> None:
        data = self._data()
        data.pop("llmApiKey", None)
        atomic_write_json(self.path, data)

    def public(self) -> dict[str, bool]:
        return {"llmApiKey": self.key_set(), "envKey": bool(self.env_key())}
