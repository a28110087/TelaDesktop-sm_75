"""audio.cpp integration: model discovery, CLI argv builders and SRT output.

The desktop application never links audio.cpp.  It runs ``audiocpp_cli.exe`` as
a child process, exactly like tela, and keeps all audio products under
``<output>/audio``.  This module is deliberately side-effect free: it only
describes paths, validates input and builds commands.  Execution lives in
:mod:`app.audiorunner`.
"""

from __future__ import annotations

import json
import math
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterable

from .media import AUDIO_EXTS, VIDEO_EXTS, probe_video
from .util import run_capture

AUDIO_MODEL_DIR = "audio_models"
ASR_MODEL_DIR = "Qwen3-ASR-1.7B-GGUF"
ALIGNER_MODEL_DIR = "Qwen3-ForcedAligner-0.6B-GGUF"
CLONE_MODEL_DIR = "IndexTTS2.5-GGUF"

MAX_CLONE_TEXT = 1000
ASR_SOURCE_EXTS = AUDIO_EXTS | VIDEO_EXTS
SRT_LANGUAGES = {
    "zh",
    "en",
    "yue",
    "fr",
    "de",
    "it",
    "ja",
    "ko",
    "pt",
    "ru",
    "es",
}
CLONE_LANGUAGES = {"auto", "zh", "en", "ja", "es", "ar"}
ASR_LANGUAGES = {"auto", "zh", "en", "yue", "fr", "de", "it", "ja", "ko", "pt", "ru", "es"}


class AudioError(Exception):
    """A user-correctable audio workflow error."""

    def __init__(self, message: str, code: str = "AUDIO_INVALID", detail: str = "") -> None:
        super().__init__(message)
        self.message = message
        self.code = code
        self.detail = detail


@dataclass
class AudioModel:
    key: str
    name: str
    directory: str
    root: Path

    @property
    def path(self) -> Path:
        return self.root / self.directory

    @property
    def weights(self) -> list[Path]:
        try:
            return sorted(
                (item for item in self.path.iterdir() if item.is_file() and item.suffix.lower() == ".gguf"),
                key=lambda item: item.name.lower(),
            )
        except OSError:
            return []

    @property
    def argument(self) -> Path:
        """Path passed to ``--model``.

        With one GGUF the directory is the documented form.  When several
        quantizations sit in the same folder, an explicit file is required or
        the CLI cannot know which one to load; prefer the recommended q8_0.
        """
        weights = self.weights
        if len(weights) > 1:
            for token in ("q8_0", "f16", "orig"):
                preferred = next((item for item in weights if token in item.name.lower()), None)
                if preferred is not None:
                    return preferred
            return weights[0]
        return self.path

    def as_dict(self) -> dict[str, Any]:
        weights = self.weights
        return {
            "key": self.key,
            "name": self.name,
            "directory": self.directory,
            "path": str(self.path),
            "installed": bool(weights),
            "files": [str(item) for item in weights],
        }


def audio_models_root(models_root: Path) -> Path:
    return Path(models_root) / AUDIO_MODEL_DIR


def resolve_models(models_root: Path) -> dict[str, AudioModel]:
    root = audio_models_root(models_root)
    return {
        "asr": AudioModel("asr", "Qwen3-ASR-1.7B-GGUF", ASR_MODEL_DIR, root),
        "aligner": AudioModel(
            "aligner", "Qwen3-ForcedAligner-0.6B-GGUF", ALIGNER_MODEL_DIR, root
        ),
        "clone": AudioModel("clone", "IndexTTS2.5-GGUF", CLONE_MODEL_DIR, root),
    }


def models_public(models_root: Path) -> dict[str, Any]:
    models = resolve_models(models_root)
    root = audio_models_root(models_root)
    return {
        "root": str(root),
        "rootExists": root.is_dir(),
        "asr": models["asr"].as_dict(),
        "aligner": models["aligner"].as_dict(),
        "clone": models["clone"].as_dict(),
    }


def require_model(models: dict[str, AudioModel], key: str) -> AudioModel:
    model = models.get(key)
    if model is None:
        raise AudioError(f"未知音频模型：{key}", "AUDIO_MODEL_UNKNOWN")
    if not model.weights:
        raise AudioError(
            f"缺少音频模型：{model.name}",
            "AUDIO_MODEL_MISSING",
            f"请把模型放到 {model.path}",
        )
    return model


def validate_source(path: str | Path, *, label: str = "音频/视频") -> Path:
    target = Path(str(path or "").strip())
    if not str(target) or not target.is_file():
        raise AudioError(f"{label}文件不存在", "AUDIO_SOURCE_MISSING", str(target))
    if target.suffix.lower() not in ASR_SOURCE_EXTS:
        raise AudioError(
            f"不支持的{label}格式：{target.suffix or '无扩展名'}",
            "AUDIO_SOURCE_UNSUPPORTED",
            "支持 wav/mp3/flac/m4a/aac/ogg/opus 以及 mp4/mov/mkv/webm 等常见视频格式",
        )
    return target


def validate_reference(path: str | Path) -> Path:
    target = Path(str(path or "").strip())
    if not str(target) or not target.is_file():
        raise AudioError("参考音色文件不存在", "AUDIO_REFERENCE_MISSING", str(target))
    if target.suffix.lower() not in AUDIO_EXTS:
        raise AudioError(
            "参考音色必须是音频文件",
            "AUDIO_REFERENCE_UNSUPPORTED",
            f"支持 {', '.join(sorted(AUDIO_EXTS))}",
        )
    return target


def validate_clone_text(text: str) -> str:
    value = str(text or "").strip()
    if not value:
        raise AudioError("目标文本不能为空", "AUDIO_TEXT_EMPTY")
    if len(value) > MAX_CLONE_TEXT:
        raise AudioError(
            f"目标文本不能超过 {MAX_CLONE_TEXT} 字",
            "AUDIO_TEXT_TOO_LONG",
            f"当前 {len(value)} 字",
        )
    return value


def normalize_language(value: str, *, allowed: set[str]) -> str:
    text = str(value or "auto").strip().lower()
    if text not in allowed:
        raise AudioError(f"不支持的语言：{value}", "AUDIO_LANGUAGE_UNSUPPORTED")
    return text


def build_asr_argv(
    *,
    exe: Path,
    model_dir: Path,
    aligner_dir: Path | None,
    audio_path: Path,
    text_out: Path,
    words_out: Path | None,
    language: str,
    backend: str,
    use_vad: bool = False,
) -> list[str]:
    # The dependency snapshot reports display labels ("CUDA"/"CPU"); the CLI
    # only accepts its lowercase backend ids.
    backend = str(backend or "cpu").strip().lower()
    argv = [
        str(exe),
        "--task",
        "asr",
        "--family",
        "qwen3_asr",
        "--model",
        str(model_dir),
        "--backend",
        backend,
        "--audio",
        str(audio_path),
        "--text",
        "",
        "--text-out",
        str(text_out),
    ]
    if language and language != "auto":
        argv.extend(["--language", language])
    if words_out is not None:
        if aligner_dir is None:
            raise AudioError(
                "SRT 输出需要 Qwen3 ForcedAligner 模型",
                "AUDIO_ALIGNER_MISSING",
            )
        argv.extend(
            [
                "--words-out",
                str(words_out),
                "--request-option",
                "return_timestamps=true",
                "--request-option",
                "clamp_timestamps_to_audio=true",
                "--session-option",
                f"qwen3_asr.forced_aligner_path={aligner_dir}",
            ]
        )
        if not use_vad:
            # Release packages do not always ship the optional Silero VAD
            # assets.  Fixed windows are less pretty than VAD boundaries but
            # are deterministic and keep timestamps available offline.
            argv.extend(
                [
                    "--request-option",
                    "audio_chunk_mode=fixed",
                    "--request-option",
                    "audio_chunk_duration_sec=15",
                ]
            )
    return argv


def build_clone_argv(
    *,
    exe: Path,
    model_dir: Path,
    reference_path: Path,
    text: str,
    out_path: Path,
    language: str,
    backend: str,
    seed: int | None = None,
    chunk_size: int = 150,
) -> list[str]:
    # See build_asr_argv: accept the dependency's display label here too, so an
    # imported/retried job stored before the normalisation still runs.
    backend = str(backend or "cpu").strip().lower()
    argv = [
        str(exe),
        "--task",
        "clon",
        "--family",
        "index_tts2",
        "--model",
        str(model_dir),
        "--backend",
        backend,
        "--voice-ref",
        str(reference_path),
        "--text",
        text,
        "--out",
        str(out_path),
        "--out-format",
        "pcm16",
        "--text-chunk-size",
        str(max(40, int(chunk_size))),
        "--text-chunk-mode",
        "default",
        "--request-option",
        "interval_silence_ms=200",
    ]
    if language and language != "auto":
        argv.extend(["--language", language])
    if seed is not None:
        argv.extend(["--seed", str(int(seed))])
    return argv


def extract_audio(ffmpeg: str | Path, source: Path, destination: Path, *, timeout: float = 600.0) -> None:
    """Decode any audio/video source to 16 kHz mono PCM WAV for audio.cpp."""
    destination.parent.mkdir(parents=True, exist_ok=True)
    code, output = run_capture(
        [
            str(ffmpeg),
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            str(source),
            "-vn",
            "-ac",
            "1",
            "-ar",
            "16000",
            "-c:a",
            "pcm_s16le",
            str(destination),
        ],
        timeout=timeout,
    )
    if code != 0 or not destination.is_file() or destination.stat().st_size == 0:
        raise AudioError(
            "提取音频失败",
            "AUDIO_EXTRACT_FAILED",
            (output or "").strip()[-600:] or f"ffmpeg 返回 {code}",
        )


def source_has_audio(ffprobe: str | None, source: Path) -> bool:
    if not ffprobe:
        return True
    info = probe_video(source, ffprobe=ffprobe)
    if not info:
        return True
    return bool(info.get("hasAudio", False))


def _clean_token(text: str) -> str:
    value = str(text or "")
    value = re.sub(r"<\|[^|>]*\|>", "", value)
    value = re.sub(r"^\s*language\s+[^<\r\n]*<asr_text>", "", value, flags=re.I)
    return value.strip()


def sanitize_asr_text(text: str) -> str:
    value = _clean_token(text)
    # Some Qwen checkpoints emit a leading ``language Chinese`` line; the CLI
    # normally strips it, but a small post-pass keeps the UI clean on every
    # model build.
    value = re.sub(r"^\s*language\s+[A-Za-z ]+\s*\n", "", value, flags=re.I)
    return value.strip()


@dataclass
class Word:
    text: str
    start: float
    end: float


def _num(value: Any) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def parse_words(data: Any) -> list[Word]:
    """Read word timestamps from the JSON emitted by ``--words-out``.

    audio.cpp has used both sample offsets (``start_sample``) and seconds
    (``start``) across model families.  Accept both, plus a top-level
    ``sample_rate``; this keeps the SRT converter independent of one build.
    """
    if isinstance(data, str):
        data = json.loads(data)
    sample_rate = 16000.0
    rows: Any = data
    if isinstance(data, dict):
        # audio.cpp's own writer emits ``word_timestamps``; older paths and the
        # HTTP details endpoint use ``words``.  Offline CLI output may wrap the
        # payload in a single ``sequence_steps`` element.
        sample_rate = _num(data.get("sample_rate")) or 16000.0
        if isinstance(data.get("sequence_steps"), list) and data["sequence_steps"]:
            step = data["sequence_steps"][0]
            if isinstance(step, dict) and "sample_rate" not in step and "sample_rate" in data:
                step = {**step, "sample_rate": data["sample_rate"]}
            return parse_words(step)
        rows = data.get("word_timestamps")
        if rows is None:
            rows = data.get("words")
        if rows is None:
            rows = data.get("items") or []
    if not isinstance(rows, list):
        return []
    words: list[Word] = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        text = _clean_token(str(row.get("text") or row.get("word") or row.get("token") or ""))
        if not text:
            continue
        start = _num(row.get("start_sample"))
        end = _num(row.get("end_sample"))
        if start is not None and end is not None:
            start /= sample_rate
            end /= sample_rate
        else:
            start = _num(row.get("start"))
            end = _num(row.get("end"))
            if start is None or end is None:
                start = _num(row.get("start_time"))
                end = _num(row.get("end_time"))
            if start is None or end is None:
                start = _num(row.get("start_sec"))
                end = _num(row.get("end_sec"))
        if start is None or end is None:
            continue
        if end < start:
            start, end = end, start
        words.append(Word(text=text, start=max(0.0, start), end=max(0.0, end)))
    words.sort(key=lambda item: (item.start, item.end))
    return words


_CJK_RE = re.compile(r"[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]")
_PUNCT_RE = re.compile(r"^[，。！？；：、,.!?;:]+$")


def _needs_space(previous: str, current: str) -> bool:
    if not previous or not current:
        return False
    if _CJK_RE.search(previous[-1]) or _CJK_RE.search(current[0]):
        return False
    if _PUNCT_RE.match(current):
        return False
    return True


def join_words(words: Iterable[Word]) -> str:
    result = ""
    for word in words:
        text = word.text.strip()
        if not text:
            continue
        if _needs_space(result, text):
            result += " "
        result += text
    return result


def _timestamp(seconds: float) -> str:
    milliseconds = max(0, int(round(seconds * 1000)))
    hours, remainder = divmod(milliseconds, 3_600_000)
    minutes, remainder = divmod(remainder, 60_000)
    secs, millis = divmod(remainder, 1000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d},{millis:03d}"


def _wrap_cue(text: str, width: int = 42) -> str:
    text = re.sub(r"\s+", " ", text).strip()
    if not text:
        return ""
    lines: list[str] = []
    current = ""
    for char in text:
        if char == " " and not current:
            continue
        current += char
        if len(current) >= width:
            lines.append(current.strip())
            current = ""
    if current.strip():
        lines.append(current.strip())
    if not lines:
        return ""
    return "\n".join(lines[:2]) if len(lines) > 2 else "\n".join(lines)


def build_srt(words: Iterable[Word], *, max_duration: float = 6.0, max_chars: int = 84) -> str:
    """Group word timestamps into readable SRT cues.

    Boundaries follow sentence punctuation and pauses.  The grouping is
    intentionally local to the app: CLI word JSON is a low-level artifact and
    should not be mistaken for subtitle layout.
    """
    items = [word for word in words if word.text.strip()]
    if not items:
        return ""
    cues: list[list[Word]] = []
    current: list[Word] = []
    for word in items:
        if not current:
            current = [word]
            continue
        previous = current[-1]
        gap = word.start - previous.end
        current_text = join_words([*current, word])
        sentence_end = bool(re.search(r"[。！？!?\.;；]$", previous.text.strip()))
        if gap > 0.8 or sentence_end or (word.end - current[0].start) > max_duration or len(current_text) > max_chars:
            cues.append(current)
            current = [word]
        else:
            current.append(word)
    if current:
        cues.append(current)

    blocks: list[str] = []
    for index, cue in enumerate(cues, start=1):
        start = max(0.0, cue[0].start)
        end = max(start + 0.2, cue[-1].end)
        text = _wrap_cue(join_words(cue))
        if not text:
            continue
        blocks.append(f"{index}\n{_timestamp(start)} --> {_timestamp(end)}\n{text}\n")
    return "\n".join(blocks)


def srt_from_words_file(path: Path) -> str:
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8-sig"))
    except (OSError, json.JSONDecodeError) as exc:
        raise AudioError("无法读取词级时间戳", "AUDIO_WORDS_INVALID", str(exc)) from exc
    words = parse_words(data)
    if not words:
        raise AudioError("词级时间戳为空，无法生成 SRT", "AUDIO_WORDS_EMPTY")
    return build_srt(words)


def write_srt(path: Path, srt: str) -> None:
    # Windows subtitle players commonly expect a BOM and CRLF.
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    Path(path).write_text(srt, encoding="utf-8-sig", newline="\r\n")
