from __future__ import annotations

import json
import threading
from pathlib import Path
from typing import Any

import pytest

from app import audio, audiorunner, paths
from app.audiorunner import ASR_KIND, AudioRunner
from app.config import SettingsStore
from app.deps import DepInfo
from app.events import EventBus
from app.jobs import JobError, JobStore


def _settings(tmp_path: Path) -> SettingsStore:
    store = SettingsStore(tmp_path / "settings.json")
    store.update({"paths": {"models": str(tmp_path / "models"), "output": str(tmp_path / "out")}})
    return store


def _models(tmp_path: Path) -> Path:
    root = tmp_path / "models" / "audio_models"
    for name in (audio.ASR_MODEL_DIR, audio.ALIGNER_MODEL_DIR, audio.CLONE_MODEL_DIR):
        target = root / name
        target.mkdir(parents=True)
        (target / "model-q8_0.gguf").write_bytes(b"GGUF")
    return root


def test_models_public_reports_installed_weights(tmp_path: Path) -> None:
    _models(tmp_path)
    public = audio.models_public(tmp_path / "models")
    assert public["asr"]["installed"] is True
    assert public["aligner"]["installed"] is True
    assert public["clone"]["installed"] is True
    assert public["asr"]["files"][0].endswith("model-q8_0.gguf")
    assert public["root"].endswith("audio_models")


def test_missing_model_is_an_actionable_error(tmp_path: Path) -> None:
    models = audio.resolve_models(tmp_path / "models")
    with pytest.raises(audio.AudioError) as exc:
        audio.require_model(models, "asr")
    assert exc.value.code == "AUDIO_MODEL_MISSING"
    assert "audio_models" in exc.value.detail


def test_model_argument_prefers_q8_when_several_ggufs_exist(tmp_path: Path) -> None:
    root = _models(tmp_path)
    f16 = root / audio.ASR_MODEL_DIR / "model-f16.gguf"
    f16.write_bytes(b"GGUF")
    model = audio.resolve_models(tmp_path / "models")["asr"]
    assert model.argument.name == "model-q8_0.gguf"


def test_clone_text_limit_counts_characters() -> None:
    assert audio.validate_clone_text("字" * 1000)
    with pytest.raises(audio.AudioError) as exc:
        audio.validate_clone_text("字" * 1001)
    assert exc.value.code == "AUDIO_TEXT_TOO_LONG"


def test_source_validation_rejects_unknown_extension(tmp_path: Path) -> None:
    source = tmp_path / "notes.txt"
    source.write_text("x", encoding="utf-8")
    with pytest.raises(audio.AudioError) as exc:
        audio.validate_source(source)
    assert exc.value.code == "AUDIO_SOURCE_UNSUPPORTED"


def test_asr_argv_uses_aligner_and_fixed_chunks_for_srt(tmp_path: Path) -> None:
    argv = audio.build_asr_argv(
        exe=tmp_path / "audiocpp_cli.exe",
        model_dir=tmp_path / "models" / "asr",
        aligner_dir=tmp_path / "models" / "aligner",
        audio_path=tmp_path / "source.wav",
        text_out=tmp_path / "transcript.txt",
        words_out=tmp_path / "words.json",
        language="zh",
        backend="CUDA",
    )
    assert argv[argv.index("--task") + 1] == "asr"
    assert argv[argv.index("--family") + 1] == "qwen3_asr"
    assert argv[argv.index("--backend") + 1] == "cuda"
    assert argv[argv.index("--words-out") + 1] == str(tmp_path / "words.json")
    assert "return_timestamps=true" in argv
    assert "audio_chunk_mode=fixed" in argv
    assert any("qwen3_asr.forced_aligner_path=" in item for item in argv)


def test_asr_argv_without_aligner_has_no_timestamp_options(tmp_path: Path) -> None:
    argv = audio.build_asr_argv(
        exe=tmp_path / "audiocpp_cli.exe",
        model_dir=tmp_path / "models" / "asr",
        aligner_dir=None,
        audio_path=tmp_path / "source.wav",
        text_out=tmp_path / "transcript.txt",
        words_out=None,
        language="auto",
        backend="cpu",
    )
    assert "--words-out" not in argv
    assert "--language" not in argv
    assert not any("return_timestamps" in item for item in argv)


def test_asr_srt_requires_aligner(tmp_path: Path) -> None:
    with pytest.raises(audio.AudioError) as exc:
        audio.build_asr_argv(
            exe=tmp_path / "audiocpp_cli.exe",
            model_dir=tmp_path / "models" / "asr",
            aligner_dir=None,
            audio_path=tmp_path / "source.wav",
            text_out=tmp_path / "transcript.txt",
            words_out=tmp_path / "words.json",
            language="zh",
            backend="cuda",
        )
    assert exc.value.code == "AUDIO_ALIGNER_MISSING"


def test_clone_argv_uses_reference_and_chunking(tmp_path: Path) -> None:
    argv = audio.build_clone_argv(
        exe=tmp_path / "audiocpp_cli.exe",
        model_dir=tmp_path / "models" / "IndexTTS2.5-GGUF",
        reference_path=tmp_path / "ref.wav",
        text="你好",
        out_path=tmp_path / "out.wav",
        language="zh",
        backend="CUDA",
        seed=7,
        chunk_size=150,
    )
    assert argv[argv.index("--task") + 1] == "clon"
    assert argv[argv.index("--family") + 1] == "index_tts2"
    assert argv[argv.index("--backend") + 1] == "cuda"
    assert argv[argv.index("--voice-ref") + 1] == str(tmp_path / "ref.wav")
    assert argv[argv.index("--text-chunk-size") + 1] == "150"
    assert argv[argv.index("--seed") + 1] == "7"
    assert argv[argv.index("--out-format") + 1] == "pcm16"


def test_parse_words_accepts_sample_offsets() -> None:
    words = audio.parse_words(
        {
            "sample_rate": 16000,
            "words": [
                {"text": "Hello", "start_sample": 0, "end_sample": 8000},
                {"text": "world", "start_sample": 8000, "end_sample": 16000},
            ],
        }
    )
    assert [(item.text, item.start, item.end) for item in words] == [
        ("Hello", 0.0, 0.5),
        ("world", 0.5, 1.0),
    ]


def test_parse_words_accepts_word_timestamps_and_sequence_steps() -> None:
    words = audio.parse_words(
        {
            "sample_rate": 16000,
            "sequence_steps": [
                {
                    "word_timestamps": [
                        {"word": "one", "start_sample": 0, "end_sample": 8000},
                        {"word": "two", "start_sample": 8000, "end_sample": 16000},
                    ]
                }
            ],
        }
    )
    assert [(item.text, item.start, item.end) for item in words] == [
        ("one", 0.0, 0.5),
        ("two", 0.5, 1.0),
    ]


def test_parse_words_accepts_seconds_and_sorts() -> None:
    words = audio.parse_words(
        {
            "words": [
                {"word": "b", "start": 2.0, "end": 2.5},
                {"word": "a", "start": 1.0, "end": 1.5},
            ]
        }
    )
    assert [item.text for item in words] == ["a", "b"]


def test_build_srt_groups_and_formats_timestamps() -> None:
    words = [
        audio.Word("你好", 0.0, 0.4),
        audio.Word("世界。", 0.4, 0.9),
        audio.Word("下一句", 3.0, 3.6),
    ]
    srt = audio.build_srt(words)
    assert "00:00:00,000 --> 00:00:00,900" in srt
    assert "你好世界。" in srt
    assert "00:00:03,000 --> 00:00:03,600" in srt
    assert srt.strip().split("\n\n")[0].startswith("1\n")


def test_sanitize_asr_text_strips_model_tokens() -> None:
    raw = "language Chinese<asr_text>你好<|im_end|>"
    assert audio.sanitize_asr_text(raw) == "你好"


def test_srt_from_words_file(tmp_path: Path) -> None:
    path = tmp_path / "words.json"
    path.write_text(json.dumps({"words": [{"text": "hi", "start": 0, "end": 0.5}]}), encoding="utf-8")
    srt = audio.srt_from_words_file(path)
    assert "hi" in srt
    assert "00:00:00,000" in srt


class _FakeDependency:
    state = "ok"
    installed = True
    path = "fake-audiocpp.exe"
    detail = ""
    extra = {"backend": "cuda"}

    def resolve(self, *args: Any, **kwargs: Any) -> "_FakeDependency":
        return self


class _FakeProcess:
    def __init__(self, cwd: Path, kind: str) -> None:
        self.pid = 4242
        self._lines = ["loading model", "done"]
        self._cwd = cwd
        self._kind = kind

    def __iter__(self):
        return iter(self._lines)

    @property
    def stdout(self):
        return self

    def wait(self, timeout: float | None = None) -> int:
        return 0


def _runner(tmp_path: Path, monkeypatch, *, kind: str) -> tuple[AudioRunner, JobStore]:
    _models(tmp_path)
    monkeypatch.setattr(paths, "audio_work_dir", lambda: tmp_path / "work")
    def fake_extract(_ffmpeg, _source, destination, **_kwargs):
        Path(destination).write_bytes(b"RIFF")

    monkeypatch.setattr(audiorunner, "extract_audio", fake_extract)

    def fake_popen(argv, **kwargs):
        cwd = Path(kwargs["cwd"])
        if kind == ASR_KIND:
            (cwd / "transcript.txt").write_text("language Chinese<asr_text>你好", encoding="utf-8")
            (cwd / "words.json").write_text(
                json.dumps({"words": [{"text": "你好", "start": 0, "end": 0.5}]}), encoding="utf-8"
            )
        else:
            (cwd / "output.wav").write_bytes(b"RIFF")
        return _FakeProcess(cwd, kind)

    monkeypatch.setattr(audiorunner.subprocess, "Popen", fake_popen)
    store = JobStore(tmp_path / "jobs")
    runner = AudioRunner(
        store=store,
        bus=EventBus(),
        deps=_FakeDependency(),
        settings=_settings(tmp_path),
        ffmpeg_provider=lambda: "ffmpeg.exe",
        ffprobe_provider=lambda: None,
        gpu_lock=threading.Lock(),
    )
    return runner, store


def _wait(store: JobStore, job_id: str) -> dict[str, Any]:
    for _ in range(200):
        job = store.get(job_id)
        if job["status"] not in {"queued", "running"}:
            return job
        import time

        time.sleep(0.02)
    raise AssertionError("audio job did not finish")


def test_runner_asr_text_job_writes_output_tree(tmp_path: Path, monkeypatch) -> None:
    source = tmp_path / "input.wav"
    source.write_bytes(b"RIFF")
    runner, store = _runner(tmp_path, monkeypatch, kind=ASR_KIND)
    job = runner.submit_asr(str(source), language="zh", output_format="text")
    finished = _wait(store, job["id"])
    assert finished["status"] == "succeeded", finished.get("error")
    out_dir = Path(finished["outputPath"]).parent
    assert out_dir == tmp_path / "out" / "audio" / "asr" / job["id"]
    assert (out_dir / "transcript.txt").read_text(encoding="utf-8").strip() == "你好"
    assert (out_dir / "meta.json").is_file()


def test_runner_asr_srt_job_requires_language(tmp_path: Path, monkeypatch) -> None:
    source = tmp_path / "input.mp4"
    source.write_bytes(b"fake")
    runner, _store = _runner(tmp_path, monkeypatch, kind=ASR_KIND)
    with pytest.raises(JobError) as exc:
        runner.submit_asr(str(source), language="auto", output_format="srt")
    assert exc.value.code == "AUDIO_SRT_LANGUAGE_REQUIRED"


def test_runner_clone_job_writes_wav(tmp_path: Path, monkeypatch) -> None:
    reference = tmp_path / "ref.wav"
    reference.write_bytes(b"RIFF")
    runner, store = _runner(tmp_path, monkeypatch, kind="audio-clone")
    job = runner.submit_clone(str(reference), "你好", language="zh")
    finished = _wait(store, job["id"])
    assert finished["status"] == "succeeded", finished.get("error")
    out_dir = Path(finished["outputPath"]).parent
    assert out_dir == tmp_path / "out" / "audio" / "clone" / job["id"]
    assert (out_dir / "output.wav").read_bytes() == b"RIFF"
    assert (out_dir / "reference.wav").is_file()


def test_runner_clone_rejects_long_text(tmp_path: Path, monkeypatch) -> None:
    reference = tmp_path / "ref.wav"
    reference.write_bytes(b"RIFF")
    runner, _store = _runner(tmp_path, monkeypatch, kind="audio-clone")
    with pytest.raises(JobError) as exc:
        runner.submit_clone(str(reference), "字" * 1001)
    assert exc.value.code == "AUDIO_TEXT_TOO_LONG"
