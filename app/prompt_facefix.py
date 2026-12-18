"""Compile localized inpainting / FaceFix prompts.

With ``--canvas`` + ``--mask`` the engine regenerates only the masked region and
locks every untouched pixel. ``--facefix`` crops the union mask bounding box,
re-renders it at high detail and feathers it back into the canvas. A useful
prompt therefore describes only what should appear *inside the mask*: identity,
skin and the fine detail of the area being repaired, matched to the canvas.

The rules below are the app-side digest of tela's docs and real-engine examples
(``docs/cli.md`` -> ``--canvas`` / ``--mask`` / ``--facefix``). Keep them in
sync when the engine changes.
"""

from __future__ import annotations

import re
from typing import Any

SYSTEM = """You are Tela Desktop's prompt compiler for localized inpainting and tela's `--facefix` mode.

HOW THE RENDER WORKS
- `--canvas` plus `--mask` regenerate ONLY the masked region; every untouched pixel is locked.
- `--facefix` crops the union mask bounding box, re-renders that crop at high detail and
  feathers the result back into the canvas.
- Your prompt describes only what should appear INSIDE the masked region. Everything
  outside it is already finished and must not be restated.

WHAT TO INCLUDE (in natural reading order)
1. The subject identity that must survive: the same person, the same face structure,
   bone structure, proportions, age and expression. Name the person only if the draft does.
2. The repaired detail inside the mask: sharp natural eyes, lips, eyebrows and eyelashes;
   natural skin texture with visible pores, fine lines and real subsurface softness.
3. How that detail matches the canvas: the same lighting direction and hardness, the same
   color temperature and white balance, the same grain or sensor noise, the same focus and
   depth of field.
4. A seamless blend at the mask edge: the repaired patch must read as part of the same
   photograph / frame, with no seam, halo or resolution jump.

NEVER
- Never describe camera moves: no zoom, pan, dolly, crane, tilt, truck, framing or reframing.
- Never change the scene, background, hair, clothing, pose or expression.
- Never mention masks, mask edges, guides, wireframes or overlays, even to forbid them.
- Never use "before/after", "split-screen" or comparison wording.
- Never apply a style change that alters identity (no beautify, age shift, face swap or
  stylization).
- Never use empty buzzwords (cinematic, epic, 8K, high quality).

OUTPUT
- ONE concise English paragraph of 1-3 sentences, at most 80 words.
- Plain prose only: no headings, no bullet lists, no quotes, no "Prompt:" prefix,
  no `<d>` dialogue tags and no XML tags.

Return the prompt text only."""

MAX_CHARS = 600

#: Camera moves / framing changes: the canvas is locked.
_CAMERA_RE = re.compile(
    r"\b(?:camera|zoom(?:s|ing|ed)?|pan(?:s|ning|ned)?|dolly|truck(?:s|ing)?|crane|"
    r"tilt(?:s|ing|ed)?|framing|refram(?:e|es|ing|ed))\b",
    re.I,
)
#: Mask / guide / wireframe wording, even when it only forbids them.
_MASK_RE = re.compile(r"\b(?:mask(?:s|ed|ing)?|guide(?:s|lines)?|wireframe(?:s)?)\b", re.I)
#: Before/after and split-screen comparison wording.
_OVERLAY_RE = re.compile(
    r"\bbefore\s*(?:[-/&]|and|vs\.?)?\s*after\b|\bsplit[-\s]?screen\b",
    re.I,
)
_FENCE_RE = re.compile(r"^\s*```[a-zA-Z0-9_-]*\s*$", re.M)
_PREFIX_RE = re.compile(r"^(?:prompt|提示词)\s*[:：]\s*", re.I)
_QUOTE_CHARS = {'"', "'", "“", "”", "‘", "’", "「", "」", "『", "』"}


def build_messages(
    *,
    existing: str,
    canvas_kind: str,
    facefix: bool,
    denoise: float | None,
) -> list[dict[str, str]]:
    """Chat messages for one inpainting / FaceFix prompt rewrite."""
    kind = "video" if str(canvas_kind or "").strip().lower() == "video" else "image"
    lines = [
        "Rewrite the draft below into one localized inpainting prompt for the masked region.",
        "",
        "CANVAS",
        f"- kind: {kind}",
        f"- facefix: {'on' if facefix else 'off'}",
    ]
    if denoise is not None:
        try:
            strength = float(denoise)
        except (TypeError, ValueError):
            strength = 1.0
        if strength < 1:
            lines.append(f"- denoise: {strength:g} (keep the change restrained)")
    lines += [
        "",
        "USER'S DRAFT",
        str(existing or "").strip() or "(empty)",
        "",
        "Keep the user's intent and any named detail. Answer with the prompt only.",
    ]
    return [
        {"role": "system", "content": SYSTEM},
        {"role": "user", "content": "\n".join(lines)},
    ]


def finalize(content: str) -> dict[str, Any]:
    """Normalize model output into ``{"text": str, "warnings": list[str]}``."""
    text = _clean(content or "")
    warnings: list[str] = []
    if _CAMERA_RE.search(text):
        warnings.append("camera")
    if _MASK_RE.search(text):
        warnings.append("mask")
    if _OVERLAY_RE.search(text):
        warnings.append("overlay")
    if len(text) > MAX_CHARS:
        text = _truncate(text, MAX_CHARS)
        warnings.append("too_long")
    return {"text": text, "warnings": warnings}


def _clean(raw: str) -> str:
    text = _FENCE_RE.sub("", raw).strip()
    while True:
        before = text
        text = _PREFIX_RE.sub("", text).strip()
        if len(text) >= 2 and text[0] == text[-1] and text[0] in _QUOTE_CHARS:
            text = text[1:-1].strip()
        if text == before:
            break
    return re.sub(r"\s+", " ", text).strip()


def _truncate(text: str, limit: int) -> str:
    head = text[:limit]
    if " " in head:
        head = head.rsplit(" ", 1)[0]
    head = head.rstrip()
    return head or text[:limit]
