from __future__ import annotations

from app.config import SettingsStore
from app.preview import PreviewDecoder, encode_png, parse_halfblock_row


def _row(red: int = 10, width: int = 32) -> str:
    return f"\x1b[38;2;{red};20;30m" + "▀" * width + "\x1b[0m"


def test_parse_halfblock_row_uses_truecolor() -> None:
    parsed = parse_halfblock_row("\x1b[38;2;1;2;3m\x1b[48;2;4;5;6m" + "▀" * 32)
    assert parsed is not None
    top, bottom = parsed
    assert top[0] == (1, 2, 3)
    assert bottom[0] == (4, 5, 6)


def test_decoder_emits_png_after_blank_line() -> None:
    decoder = PreviewDecoder()
    for _ in range(8):
        decoder.feed(_row())
    assert decoder.take() is None
    decoder.feed("")
    frame = decoder.take(force=True)
    assert frame is not None
    assert (frame.width, frame.height) == (32, 16)
    assert frame.png.startswith(b"\x89PNG\r\n\x1a\n")


def test_narrow_hud_bar_does_not_split_the_image() -> None:
    decoder = PreviewDecoder()
    for _ in range(4):
        decoder.feed(_row())
    # A HUD progress bar is only 18 blocks wide; it must be ignored rather than
    # treated as a pixel row or a frame boundary.
    decoder.feed("\x1b[38;2;1;1;1m" + "▀" * 18 + "  step 1/2\x1b[0m")
    for _ in range(4):
        decoder.feed(_row())
    decoder.feed("")
    frame = decoder.take(force=True)
    assert frame is not None
    assert (frame.width, frame.height) == (32, 16)


def test_hud_text_on_a_wide_row_is_kept_as_pixels() -> None:
    decoder = PreviewDecoder()
    for _ in range(8):
        decoder.feed(_row() + "  step 2/2")
    decoder.feed("")
    frame = decoder.take(force=True)
    assert frame is not None
    assert (frame.width, frame.height) == (32, 16)


def test_too_narrow_frames_are_discarded() -> None:
    decoder = PreviewDecoder()
    for _ in range(8):
        decoder.feed(_row(width=18))
    decoder.feed("")
    assert decoder.take(force=True) is None


def test_encode_png_rejects_bad_geometry() -> None:
    assert encode_png(0, 1, b"") == b""
    assert encode_png(2, 2, b"\x00" * 4) == b""


def test_preview_scale_setting(tmp_path) -> None:
    settings = SettingsStore(tmp_path / "settings.json")
    assert settings.preview_scale() == "3"
    settings.update({"ui": {"samplingPreviewQuality": "high"}})
    assert settings.preview_scale() == "4"
    settings.update({"ui": {"samplingPreview": False}})
    assert settings.preview_scale() == "0.5"
    # Unknown quality values fall back to standard rather than failing.
    settings.update({"ui": {"samplingPreview": True, "samplingPreviewQuality": "ultra"}})
    assert settings.preview_scale() == "3"
