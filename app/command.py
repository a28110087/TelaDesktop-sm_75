"""Spec to tela argv. Never builds a shell string."""

from __future__ import annotations

import math
import re
from pathlib import Path
from typing import Any

from .spec import MAX_SEED, is_valid_frames, make_issue
from .refmods import clean_name as refmod_name
from .refmods import target_path as refmod_target_path
from .substitute import DEFAULT_NAME_TEMPLATE, safe_output_name, substitute

QUANT_ORDER = (
    "dit",
    "attn",
    "attn-dense",
    "attn-sparse",
    "vae-video-enc",
    "vae-video-dec",
    "text",
)
_SAFE = re.compile(r"^[A-Za-z0-9_@%+=:,./\\-]+$")


def _add(argv: list[str], flag: str, value: Any) -> None:
    if value is None:
        return
    if isinstance(value, bool):
        text = "on" if value else "off"
    elif isinstance(value, int):
        text = str(value)
    elif isinstance(value, float):
        text = _number(value)
    else:
        text = str(value)
    if not text:
        return
    argv.extend([flag, text])


def _number(value: Any) -> str:
    number = float(value)
    if number.is_integer():
        return str(int(number))
    return f"{number:g}"


def _safe_int(value: Any, default: int | None = None) -> int | None:
    """Best-effort int for untrusted spec values; never raises."""
    if value is None:
        return default
    try:
        return int(value)
    except (TypeError, ValueError, OverflowError):
        return default


def _safe_float(value: Any) -> float | None:
    """Best-effort finite float for untrusted spec values; never raises."""
    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError):
        return None
    return number if math.isfinite(number) else None


def _int_text(value: int) -> str:
    """Printable form of an untrusted int for an issue message; never raises.

    CPython refuses to stringify ints beyond ``sys.get_int_max_str_digits()``
    (4300 digits by default), and f-strings, ``%d`` and ``str`` all raise for
    those. ``prepare_spec`` feeds shots from arbitrary JSON into here, so fall
    back to a magnitude instead of turning a bad input into a 500.
    """
    try:
        return str(value)
    except ValueError:
        return f"<{value.bit_length()} bit int>"


def format_ref(ref: dict[str, Any]) -> str:
    path = str(ref.get("path") or "")
    size = str(ref.get("sizeExpr") or "").strip()
    return f"{path}:{size}" if size else path


def format_lora(lora: dict[str, Any]) -> str:
    path = str(lora.get("path") or "").strip()
    if not path:
        return ""
    if path == "none":
        return "none"
    mode = str(lora.get("mode") or "").strip()
    strength = lora.get("strength")
    if mode:
        numeric = 1.0 if strength is None else _safe_float(strength)
        return f"{path}:{_number(1.0 if numeric is None else numeric)}:{mode}"
    if strength is not None:
        numeric = _safe_float(strength)
        if numeric is not None and numeric != 1.0:
            return f"{path}:{_number(numeric)}"
    return path


def format_refmod(item: dict[str, Any]) -> str:
    ref = str(item.get("ref") or "")
    strength = item.get("strength")
    copies = item.get("copies")
    if copies is not None:
        safe_copies = _safe_int(copies)
        if safe_copies is not None:
            numeric = 1.0 if strength is None else _safe_float(strength)
            return f"{ref}:{_number(1.0 if numeric is None else numeric)}:{safe_copies}"
    if strength is not None:
        numeric = _safe_float(strength)
        if numeric is not None:
            return f"{ref}:{_number(numeric)}"
    return ref


def format_mask(inpaint: dict[str, Any]) -> str:
    mask = str(inpaint.get("mask") or "").strip()
    if not mask:
        return ""
    modifiers: list[str] = []
    if inpaint.get("invert"):
        modifiers.append("invert")
    if inpaint.get("grow") is not None:
        grow = _safe_int(inpaint.get("grow"))
        if grow is not None:
            modifiers.append(f"grow={grow}")
    if inpaint.get("feather") is not None:
        feather = _safe_int(inpaint.get("feather"))
        if feather is not None:
            modifiers.append(f"feather={feather}")
    return mask + "".join(f":{modifier}" for modifier in modifiers)


def default_output_path(spec: dict[str, Any], *, fallback_dir: str | Path | None = None) -> str | None:
    """Where the finished file should land, or ``None`` when unknowable.

    ``fallback_dir`` stands in for an empty ``output.dir``: the setting behind
    ``TELA_OUTPUT_DIR``. The runner passes it so a job always has a concrete
    destination even when the spec leaves the choice to the engine.
    """
    out = spec.get("output") or {}
    directory = str(out.get("dir") or "").strip()
    if not directory and fallback_dir:
        directory = str(fallback_dir).strip()
    if not directory:
        return None
    suffix = ".png" if int(out.get("frames") or 1) == 1 else ".mp4"
    explicit = str(out.get("name") or "").strip()
    if explicit:
        try:
            return str(Path(directory) / safe_output_name(explicit, suffix))
        except ValueError:
            return None
    sampling = spec.get("sampling") or {}
    # ``prepare_spec`` drops ``output.size`` whenever width/height are known, so
    # {size} must fall back to the resolved dimensions or it renders as "" and
    # leaves a dangling separator in the file name (``i2v_42_.mp4``).
    size = str(out.get("size") or "").strip()
    if not size and out.get("width") and out.get("height"):
        size = f"{out['width']}x{out['height']}"
    values = {
        "mode": str(spec.get("mode") or "render"),
        "seed": out.get("seed", -1),
        "steps": sampling.get("steps", ""),
        "frames": out.get("frames", ""),
        "size": size,
        "sampler": sampling.get("sampler", ""),
    }
    rendered = substitute(str(out.get("nameTemplate") or ""), values, default=DEFAULT_NAME_TEMPLATE)
    try:
        return str(Path(directory) / safe_output_name(rendered, suffix))
    except ValueError:
        return None


def stored_storyboard_path(spec: dict[str, Any]) -> str:
    """The spec's saved shots file, or ``""`` when it does not really point at one.

    Only a ``source: "file"`` storyboard references an external file; an inline
    one keeps ``filePath`` as a leftover from an older draft, and rendering from
    that stale path would hand the engine a shots file the user no longer means.
    """
    storyboard = spec.get("storyboard") or {}
    if str(storyboard.get("source") or "") != "file":
        return ""
    return str(storyboard.get("filePath") or "")


def _render_argv(
    spec: dict[str, Any],
    *,
    prompt_path: str | None,
    negative_path: str | None = None,
    output_path: str | None = None,
    storyboard_path: str | None = None,
) -> list[str]:
    """Shared ``render`` argv builder for a prompt render and a storyboard render.

    ``prompt_path is None`` means "no prompt file": tela rejects ``--shots``
    combined with ``--prompt`` (``--shots cannot be combined with --prompt``), so
    the storyboard path must not emit it either.
    """
    argv: list[str] = ["render"]
    model = spec.get("model") or {}

    _add(argv, "--checkpoint", model.get("checkpoint"))
    _add(argv, "--preset", model.get("preset"))
    for lora in model.get("loras") or []:
        token = format_lora(lora)
        if token:
            argv.extend(["--lora", token])
    _add(argv, "--dwd-adapter", model.get("dwdAdapter"))
    _add(argv, "--image-vae", model.get("imageVae"))

    # Global refs also apply to ``--shots``: tela falls back to the CLI refs for
    # every shot without its own per-shot ``ref``, which is how the storyboard's
    # optional board-wide references reach each shot.
    for ref in spec.get("refs") or []:
        token = format_ref(ref)
        if token:
            argv.extend(["--ref", token])
    for item in spec.get("refmods") or []:
        argv.extend(["--refmod", format_refmod(item)])
    # ``storyboard_path`` (a storyboard job's own shots file) wins over a stored
    # ``filePath``; emitting both produced a duplicated ``--shots`` flag. Only a
    # ``source: "file"`` storyboard really points at an external file, so an
    # inline one never renders from a leftover path.
    stored = stored_storyboard_path(spec)
    if not storyboard_path and stored:
        argv.extend(["--shots", f"@{stored}"])
    _add(argv, "--first-frame", spec.get("firstFrame"))
    _add(argv, "--last-frame", spec.get("lastFrame"))

    inpaint = spec.get("inpaint") or {}
    _add(argv, "--canvas", inpaint.get("canvas"))
    _add(argv, "--mask", format_mask(inpaint))
    _add(argv, "--denoise", inpaint.get("denoise"))
    _add(argv, "--diff-diffusion", inpaint.get("diffDiffusion"))
    if inpaint.get("facefix"):
        argv.append("--facefix")

    viggle = spec.get("viggle") or {}
    _add(argv, "--pins", viggle.get("pins"))
    _add(argv, "--keyframe-until", viggle.get("keyframeUntil"))
    if viggle.get("remake"):
        argv.extend(["--remake", "on"])

    if storyboard_path:
        argv.extend(["--shots", f"@{storyboard_path}"])
    elif prompt_path is not None:
        argv.extend(["--prompt", f"@{prompt_path}"])
        negative = str((spec.get("prompt") or {}).get("negative") or "").strip()
        if negative and negative_path:
            argv.extend(["--prompt-neg", f"@{negative_path}"])

    sampling = spec.get("sampling") or {}
    for flag, key in (
        ("--sampler", "sampler"),
        ("--steps", "steps"),
        ("--cfg", "cfg"),
        ("--shift", "shift"),
        ("--knots", "knots"),
    ):
        _add(argv, flag, sampling.get(key))

    quant = spec.get("quant") or {}
    for part in QUANT_ORDER:
        value = quant.get(part)
        if value:
            argv.extend(["--quant", f"{part}={value}"])

    accel = spec.get("accel") or {}
    for flag, key in (
        ("--cuda-graph", "cudaGraph"),
        ("--ref-cache", "refCache"),
        ("--ref-tokens", "refTokens"),
        ("--ref-mask", "refMask"),
        ("--ref-vlm-drop", "refVlmDrop"),
        ("--qkv-chunk", "qkvChunk"),
    ):
        _add(argv, flag, accel.get(key))
    if accel.get("preloadCodecs") is True:
        argv.extend(["--preload-codecs", "on"])
    elif accel.get("preloadCodecs") is False:
        argv.extend(["--preload-codecs", "off"])
    _add(argv, "--encode-cache", accel.get("encodeCache"))

    memory = spec.get("memory") or {}
    for flag, key in (
        ("--vram-budget", "vramBudget"),
        ("--window-frames", "windowFrames"),
        ("--window-overlap", "windowOverlap"),
        ("--window-blend", "windowBlend"),
        ("--window-rope", "windowRope"),
    ):
        _add(argv, flag, memory.get(key))

    audio = spec.get("audio") or {}
    audio_mode = str(audio.get("mode") or "none")
    if audio_mode == "file":
        _add(argv, "--audio", audio.get("path"))
    else:
        _add(argv, "--audio", audio_mode)

    out = spec.get("output") or {}
    width = int(out.get("width") or 0)
    height = int(out.get("height") or 0)
    if width > 0 and height > 0:
        argv.extend(["--width", str(width), "--height", str(height)])
    else:
        _add(argv, "--size", out.get("size"))
    _add(argv, "--frames", out.get("frames"))
    _add(argv, "--seed", out.get("seed"))
    _add(argv, "--crf", out.get("crf"))
    _add(argv, "--pix-fmt", out.get("pixFmt"))
    _add(argv, "--name", out.get("name"))
    if output_path:
        argv.extend(["-o", output_path])

    return argv


def build_args(
    spec: dict[str, Any],
    *,
    prompt_path: str | None,
    negative_path: str | None = None,
    output_path: str | None = None,
) -> list[str]:
    """Render argv for a prompt-driven spec."""
    return _render_argv(
        spec,
        prompt_path=prompt_path,
        negative_path=negative_path,
        output_path=output_path,
    )


def build_storyboard_args(
    spec: dict[str, Any],
    *,
    storyboard_path: str,
    output_path: str | None = None,
) -> list[str]:
    """Render argv for a storyboard: one ``--shots @file``, never a prompt file."""
    return _render_argv(
        spec,
        prompt_path=None,
        negative_path=None,
        output_path=output_path,
        storyboard_path=storyboard_path,
    )


def build_refmod_args(spec: dict[str, Any], *, output_path: str) -> list[str]:
    """``tela refmod`` argv; ``-o`` is always the resolved target file.

    tela treats ``-o`` as ``name|path`` and resolves a bare name against the
    model root, so the app passes the absolute ``<root>/refmods/<name>.safetensors``
    instead. That is what lets the preview, the job snapshot and the file the
    engine writes agree without re-deriving the layout in two places.
    """
    refmod = spec.get("refmod") or {}
    argv: list[str] = ["refmod"]
    for ref in spec.get("refs") or []:
        token = format_ref(ref)
        if token:
            argv.extend(["--ref", token])
    if not output_path:
        raise ValueError("RefMod 输出路径为空")
    argv.extend(["-o", output_path])
    # ``--name`` is the label stored inside the safetensors metadata; the file
    # name is already in ``-o``. They are intentionally allowed to differ.
    _add(argv, "--name", refmod.get("outName"))
    _add(argv, "--mask", refmod.get("mask"))
    _add(argv, "--concept", refmod.get("concept"))
    _add(argv, "--description", refmod.get("description"))
    _add(argv, "--retention", refmod.get("retention"))
    # ``0`` is the spec sentinel for "let the engine decide". tela rejects a
    # *present* ``--max-seconds=0`` ("must be positive") and an explicit
    # ``--frames=0`` is just as meaningless, so the flags are omitted rather
    # than forwarded with the sentinel.
    max_seconds = _safe_float(refmod.get("maxSeconds"))
    if max_seconds is not None and max_seconds > 0:
        _add(argv, "--max-seconds", max_seconds)
    frames = _safe_int(refmod.get("frames"))
    if frames is not None and frames > 0:
        _add(argv, "--frames", frames)
    _add(argv, "--size", refmod.get("size"))
    _add(argv, "--dtype", refmod.get("dtype"))
    return argv


def build_spec_args(
    spec: dict[str, Any],
    *,
    prompt_path: str | None,
    negative_path: str | None = None,
    output_path: str | None = None,
    storyboard_path: str | None = None,
) -> list[str]:
    """Pick the argv builder a spec needs; the one call site every caller shares.

    A storyboard render must emit ``--shots`` and never ``--prompt`` (tela
    rejects the combination), so the choice is keyed on the spec's mode rather
    than left to each caller. ``storyboard_path`` defaults to the stored
    ``spec["storyboard"]["filePath"]`` so a preview can be built without a job
    directory.
    """
    if str(spec.get("mode") or "") == "storyboard":
        path = storyboard_path or stored_storyboard_path(spec)
        return build_storyboard_args(spec, storyboard_path=path, output_path=output_path)
    if str(spec.get("mode") or "") == "refmod":
        # A build has no prompt/shots file; ``-o`` is mandatory and is resolved
        # by the caller (which knows the model root).
        return build_refmod_args(spec, output_path=output_path or "")
    return build_args(
        spec,
        prompt_path=prompt_path,
        negative_path=negative_path,
        output_path=output_path,
    )


# Shot keys tela 0.5.18 actually reads. Anything else is dropped: `prev` in
# particular is rejected outright ("unknown option 'prev'"), and silently
# forwarding it turned a working storyboard into a failed render.
SHOT_KEYS = ("prompt", "frames", "seconds", "seed", "prompt_neg")
MAX_SHOT_PROMPT = 8000


def normalize_shot(raw: Any, index: int) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Coerce one shot onto the engine's allow-list and report what was dropped."""
    issues: list[dict[str, Any]] = []
    if not isinstance(raw, dict):
        raw = {}
    prompt = raw.get("prompt")
    prompt = prompt if isinstance(prompt, str) else ""
    shot: dict[str, Any] = {"prompt": prompt[:MAX_SHOT_PROMPT]}
    if len(prompt) > MAX_SHOT_PROMPT:
        issues.append(
            make_issue(
                "SHOT_PROMPT_TRUNCATED",
                30,
                "info",
                f"第 {index} 镜的提示词超过 {MAX_SHOT_PROMPT} 字，已截断",
                field=f"storyboard.shots.{index - 1}.prompt",
            )
        )
    if not shot["prompt"].strip():
        issues.append(
            make_issue(
                "SHOT_PROMPT_MISSING",
                30,
                "block",
                f"第 {index} 镜没有提示词",
                field=f"storyboard.shots.{index - 1}.prompt",
                hint="每一镜都必须写提示词；引擎对空提示词的镜头直接拒绝（--shots: shot N is missing a string 'prompt'）。",
            )
        )

    frames = _safe_int(raw.get("frames"))
    seconds = _safe_float(raw.get("seconds"))
    if frames is not None and seconds is not None:
        issues.append(
            make_issue(
                "SHOT_FRAMES_AND_SECONDS",
                30,
                "warn",
                f"第 {index} 镜同时给了 frames 与 seconds，将只使用 frames",
                field=f"storyboard.shots.{index - 1}.frames",
            )
        )
    if frames is not None:
        if is_valid_frames(frames) and frames >= 1:
            shot["frames"] = frames
        else:
            issues.append(
                make_issue(
                    "SHOT_FRAMES_OFF_GRID",
                    30,
                    "block",
                    f"第 {index} 镜的帧数 {_int_text(frames)} 不在 17k+5 网格上",
                    field=f"storyboard.shots.{index - 1}.frames",
                    hint="使用 1 或 5, 22, 39, 56, 73, 90, …（1 + 17k）。",
                )
            )
    elif seconds is not None:
        if seconds > 0:
            shot["seconds"] = seconds
        else:
            issues.append(
                make_issue(
                    "SHOT_SECONDS_INVALID",
                    30,
                    "block",
                    f"第 {index} 镜的时长必须大于 0",
                    field=f"storyboard.shots.{index - 1}.seconds",
                )
            )

    seed = _safe_int(raw.get("seed"))
    if seed is not None:
        shot["seed"] = min(max(seed, 0), MAX_SEED)

    negative = raw.get("prompt_neg")
    if isinstance(negative, str) and negative.strip():
        shot["prompt_neg"] = negative.strip()[:MAX_SHOT_PROMPT]

    dropped = sorted(
        str(key) for key, value in raw.items() if key not in SHOT_KEYS and value not in (None, "", [], {})
    )
    if dropped:
        issues.append(
            make_issue(
                "SHOT_FIELD_DROPPED",
                30,
                "info",
                f"第 {index} 镜的字段 {', '.join(dropped)} 不被当前引擎支持，已忽略",
                field=f"storyboard.shots.{index - 1}",
                hint="引擎只接受 prompt / frames / seconds / seed / prompt_neg；镜头之间当前不做首尾帧串接。",
            )
        )
    return shot, issues


def storyboard_payload(shots: Any) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Sanitized shot array for ``--shots``, plus the issues produced on the way."""
    if not isinstance(shots, list):
        return [], []
    result: list[dict[str, Any]] = []
    issues: list[dict[str, Any]] = []
    for index, raw in enumerate(shots, start=1):
        shot, shot_issues = normalize_shot(raw, index)
        result.append(shot)
        issues.extend(shot_issues)
    return result, issues


def _quote(arg: str) -> str:
    if _SAFE.match(arg) and " " not in arg:
        return arg
    return '"' + arg.replace('"', '\\"') + '"'


def _ps_quote(arg: str) -> str:
    if _SAFE.match(arg) and " " not in arg:
        return arg
    return "'" + arg.replace("'", "''") + "'"


def _bat_quote(arg: str) -> str:
    if _SAFE.match(arg) and " " not in arg:
        return arg
    return '"' + arg.replace('"', '""').replace("%", "%%") + '"'


def format_command_line(argv: list[str]) -> str:
    return " ".join(_quote(arg) for arg in argv)


def format_ps1(argv: list[str]) -> str:
    return "& " + " ".join(_ps_quote(arg) for arg in argv) if argv else ""


def format_bat(argv: list[str]) -> str:
    return " ".join(_bat_quote(arg) for arg in argv)


def preview_command(
    spec: dict[str, Any],
    *,
    engine_exe: str = "tela.exe",
    job_dir: str = "<jobDir>",
    models_root: str | Path | None = None,
) -> dict[str, Any]:
    # A RefMod build is not a render: no prompt file, and ``-o`` must be the
    # absolute ``refmods/<name>.safetensors`` target. Without a model root (some
    # tests) show the same layout with a placeholder instead of an empty path.
    if str(spec.get("mode") or "") == "refmod":
        target = refmod_target_path(models_root, (spec.get("refmod") or {}).get("outName"))
        shown = str(target) if target else str(
            Path("<modelRoot>") / "refmods" / f"{refmod_name((spec.get('refmod') or {}).get('outName')) or '<name>'}.safetensors"
        )
        argv = [engine_exe, *build_refmod_args(spec, output_path=shown)]
        return {
            "argv": argv,
            "display": format_command_line(argv),
            "ps1": format_ps1(argv),
            "bat": format_bat(argv),
            "promptPath": "",
            "outputPath": shown,
        }
    prompt_path = f"{job_dir}/assets/prompt.txt"
    negative_path = f"{job_dir}/assets/prompt-neg.txt"
    # A storyboard job writes its shots here before rendering; naming it even
    # when the spec carries no saved ``filePath`` keeps the preview showing the
    # invocation that will actually run instead of a prompt render.
    storyboard_path = f"{job_dir}/assets/storyboard.json"
    output_path = default_output_path(spec)
    argv = [
        engine_exe,
        *build_spec_args(
            spec,
            prompt_path=prompt_path,
            negative_path=negative_path,
            output_path=output_path,
            storyboard_path=storyboard_path,
        ),
    ]
    return {
        "argv": argv,
        "display": format_command_line(argv),
        "ps1": format_ps1(argv),
        "bat": format_bat(argv),
        "promptPath": prompt_path,
        "outputPath": output_path,
    }
