import numpy as np
import pytest
from PIL import Image, ImageDraw

from immich_ml.models.ocr.apple_vision import (
    FALLBACK_PPOCR_MODEL_NAME,
    AppleVisionOcr,
    is_apple_vision_available,
    is_apple_vision_model_name,
    should_use_apple_vision_ocr,
)
from immich_ml.models.ocr.detection import TextDetector
from immich_ml.models.ocr.recognition import TextRecognizer
from immich_ml.pipeline import Ocr, PipelineRequest, Slot
from immich_ml.schemas import TextDetectionOptions, TextRecognitionOptions


def test_model_name_classification() -> None:
    assert is_apple_vision_model_name("apple-vision") is True
    assert is_apple_vision_model_name("apple-vision-accurate") is True
    assert is_apple_vision_model_name("apple-vision-fast") is True
    assert is_apple_vision_model_name("PP-OCRv5_mobile") is False
    assert is_apple_vision_model_name("PP-OCRv6_medium") is False


def test_pipeline_routes_ppocr_even_when_vision_available() -> None:
    request = PipelineRequest(
        ocr=Ocr(
            detection=Slot("PP-OCRv5_mobile", TextDetectionOptions()),
            recognition=Slot("PP-OCRv5_mobile", TextRecognitionOptions()),
        )
    )
    entries = list(request.entries())
    assert [entry.model for entry in entries] == [TextDetector, TextRecognizer]
    assert [entry.name for entry in entries] == ["PP-OCRv5_mobile", "PP-OCRv5_mobile"]


def test_pipeline_routes_apple_vision_or_falls_back_cleanly(monkeypatch: pytest.MonkeyPatch) -> None:
    request = PipelineRequest(
        ocr=Ocr(
            detection=Slot("apple-vision", TextDetectionOptions()),
            recognition=Slot("apple-vision", TextRecognitionOptions()),
        )
    )

    monkeypatch.setattr("immich_ml.models.ocr.apple_vision.is_apple_vision_available", lambda: True)
    entries_mac = list(request.entries())
    assert [entry.model for entry in entries_mac] == [AppleVisionOcr]
    assert entries_mac[0].name == "apple-vision"

    monkeypatch.setattr("immich_ml.models.ocr.apple_vision.is_apple_vision_available", lambda: False)
    entries_linux = list(request.entries())
    assert [entry.model for entry in entries_linux] == [TextDetector, TextRecognizer]
    assert [entry.name for entry in entries_linux] == [FALLBACK_PPOCR_MODEL_NAME, FALLBACK_PPOCR_MODEL_NAME]

    monkeypatch.setattr("immich_ml.models.ocr.apple_vision.is_apple_vision_available", lambda: True)
    monkeypatch.setattr("immich_ml.models.ocr.apple_vision.settings.apple_vision_ocr", False)
    entries_disabled = list(request.entries())
    assert [entry.model for entry in entries_disabled] == [TextDetector, TextRecognizer]
    assert [entry.name for entry in entries_disabled] == [FALLBACK_PPOCR_MODEL_NAME, FALLBACK_PPOCR_MODEL_NAME]


def test_accurate_degrades_to_fast_on_error(monkeypatch: pytest.MonkeyPatch) -> None:
    model = AppleVisionOcr("apple-vision")
    model.loaded = True
    seen_levels: list[int] = []

    def fake_run(raw_bytes: bytes, width: int, height: int, level: int, min_score: float) -> dict[str, object]:
        seen_levels.append(level)
        if level == 0:
            return {"items": [], "error": "CRImageReaderError error 1"}
        return {
            "items": [
                {
                    "t": "LUMINA",
                    "bs": 1.0,
                    "ts": 0.5,
                    "b": [0.1, 0.2, 0.5, 0.2, 0.5, 0.4, 0.1, 0.4],
                }
            ],
            "error": None,
        }

    monkeypatch.setattr(model, "_run_native", fake_run)
    img = Image.new("RGB", (200, 100), "white")

    first = model.predict(img, options=TextRecognitionOptions(min_score=0.8))
    second = model.predict(img, options=TextRecognitionOptions(min_score=0.8))

    assert seen_levels == [0, 1, 1]
    assert list(first["text"]) == ["LUMINA"]
    assert list(second["text"]) == ["LUMINA"]
    assert first["box"].shape == (8,)
    assert np.all((first["box"] >= 0.0) & (first["box"] <= 1.0))


@pytest.mark.skipif(not is_apple_vision_available(), reason="Apple Vision native library unavailable")
def test_native_apple_vision_fast_extracts_text_and_normalized_boxes() -> None:
    img = Image.new("RGB", (600, 200), "white")
    draw = ImageDraw.Draw(img)
    draw.text((40, 60), "HELLO LUMINA 2026", fill="black")

    model = AppleVisionOcr("apple-vision-fast")
    result = model.predict(img, options=TextRecognitionOptions(min_score=0.8))

    assert should_use_apple_vision_ocr("apple-vision-fast") is True
    assert len(list(result["text"])) >= 1
    assert any("LUMINA" in line.upper() for line in result["text"])
    assert result["box"].dtype == np.float32
    assert len(result["box"]) == len(list(result["text"])) * 8
    assert np.all((result["box"] >= 0.0) & (result["box"] <= 1.0))
