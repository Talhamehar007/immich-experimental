from __future__ import annotations

import ctypes
import os
import platform
import subprocess
import threading
from pathlib import Path
from typing import Any, ClassVar

import numpy as np
import orjson
from PIL import Image

from immich_ml.config import log, settings
from immich_ml.models.base import InferenceModel
from immich_ml.schemas import ModelSource, ModelTask, ModelType, TextRecognitionOptions

from .schemas import TextRecognitionOutput

APPLE_VISION_MODEL_NAMES = frozenset({"apple-vision", "apple-vision-accurate", "apple-vision-fast"})
FALLBACK_PPOCR_MODEL_NAME = "PP-OCRv5_mobile"
MAX_VISION_DIMENSION = 1600
NATIVE_DIR = Path(__file__).resolve().parent / "native"
SWIFT_SOURCE = NATIVE_DIR / "vision_ocr.swift"
DYLIB_PATH = NATIVE_DIR / "libvision_ocr.dylib"

_lib: ctypes.CDLL | None = None
_lib_checked = False
_lib_lock = threading.Lock()


def is_apple_vision_model_name(model_name: str) -> bool:
    return model_name.strip().lower() in APPLE_VISION_MODEL_NAMES


def _compile_dylib_if_needed() -> Path | None:
    if platform.system() != "Darwin" or not SWIFT_SOURCE.exists():
        return None
    if DYLIB_PATH.exists() and DYLIB_PATH.stat().st_mtime >= SWIFT_SOURCE.stat().st_mtime:
        return DYLIB_PATH
    tmp_path = NATIVE_DIR / f".libvision_ocr.{os.getpid()}.{threading.get_ident()}.tmp.dylib"
    try:
        subprocess.run(
            [
                "swiftc",
                "-O",
                "-emit-library",
                "-module-name",
                "VisionOcr",
                "-framework",
                "Vision",
                "-framework",
                "CoreGraphics",
                "-framework",
                "Foundation",
                "-o",
                str(tmp_path),
                str(SWIFT_SOURCE),
            ],
            check=True,
            capture_output=True,
            text=True,
        )
        if not tmp_path.exists():
            return None
        os.replace(tmp_path, DYLIB_PATH)
        return DYLIB_PATH if DYLIB_PATH.exists() else None
    except Exception as error:
        log.warning(f"Failed to compile Apple Vision OCR dylib: {error}")
        return None
    finally:
        try:
            if tmp_path.exists():
                tmp_path.unlink()
        except OSError:
            pass


def _load_vision_library() -> ctypes.CDLL | None:
    global _lib, _lib_checked
    if _lib_checked:
        return _lib

    with _lib_lock:
        if _lib_checked:
            return _lib
        try:
            if platform.system() != "Darwin":
                return None

            dylib = _compile_dylib_if_needed()
            if dylib is None:
                return None

            try:
                lib = ctypes.CDLL(str(dylib))
                lib.vision_ocr_available.argtypes = []
                lib.vision_ocr_available.restype = ctypes.c_int32

                lib.vision_ocr_free.argtypes = [ctypes.c_void_p]
                lib.vision_ocr_free.restype = None

                lib.vision_ocr_recognize_rgba.argtypes = [
                    ctypes.c_char_p,
                    ctypes.c_int32,
                    ctypes.c_int32,
                    ctypes.c_int32,
                    ctypes.c_float,
                    ctypes.c_int32,
                ]
                lib.vision_ocr_recognize_rgba.restype = ctypes.c_void_p

                if lib.vision_ocr_available() == 1:
                    _lib = lib
                    log.info(f"Loaded native Apple Vision ANE OCR library from {dylib}")
            except Exception as error:
                log.warning(f"Failed to load Apple Vision OCR library: {error}")
                _lib = None
        finally:
            _lib_checked = True

    return _lib


def is_apple_vision_available() -> bool:
    return _load_vision_library() is not None


def should_use_apple_vision_ocr(model_name: str) -> bool:
    return settings.apple_vision_ocr and is_apple_vision_model_name(model_name) and is_apple_vision_available()


class AppleVisionOcr(InferenceModel[TextRecognitionOptions]):
    depends: ClassVar[list[tuple[ModelType, ModelTask]]] = []
    identity: ClassVar[tuple[ModelType, ModelTask]] = (ModelType.RECOGNITION, ModelTask.OCR)
    sources: ClassVar[tuple[ModelSource, ...]] = (ModelSource.APPLE_VISION,)

    def __init__(self, model_name: str, **model_kwargs: Any) -> None:
        super().__init__(model_name, **model_kwargs)
        self._fast = model_name.strip().lower() == "apple-vision-fast"
        self._accurate_degraded = False
        self._empty: TextRecognitionOutput = {
            "box": np.empty(0, dtype=np.float32),
            "boxScore": np.empty(0, dtype=np.float32),
            "text": [],
            "textScore": np.empty(0, dtype=np.float32),
        }

    def download(self) -> None:
        return

    def load(self) -> None:
        with self._load_lock:
            if self.loaded:
                return
            lib = _load_vision_library()
            if lib is None:
                raise RuntimeError("Native Apple Vision OCR library is unavailable on this host")
            self._vision_lib = lib
            self.loaded = True

    def unload(self) -> None:
        with self._load_lock:
            self.loaded = False

    def build(self) -> None:
        self.load()

    def _run_native(self, raw_bytes: bytes, width: int, height: int, level: int, min_score: float) -> dict[str, Any]:
        ptr = self._vision_lib.vision_ocr_recognize_rgba(
            raw_bytes,
            width,
            height,
            level,
            ctypes.c_float(min_score),
            1,
        )
        if not ptr:
            return {"items": [], "error": "null_response"}

        try:
            result: dict[str, Any] = orjson.loads(ctypes.string_at(ptr))
            return result
        finally:
            self._vision_lib.vision_ocr_free(ptr)

    def _predict(self, img: Image.Image, options: TextRecognitionOptions) -> TextRecognitionOutput:
        if img.width < 8 or img.height < 8:
            return self._empty

        work_img = img
        longest = max(work_img.width, work_img.height)
        if longest > MAX_VISION_DIMENSION:
            scale = MAX_VISION_DIMENSION / longest
            work_img = work_img.resize(
                (max(8, int(round(work_img.width * scale))), max(8, int(round(work_img.height * scale)))),
                resample=Image.Resampling.LANCZOS,
            )

        rgba = work_img if work_img.mode == "RGBA" else work_img.convert("RGBA")
        raw_bytes = rgba.tobytes()

        min_score = max(0.0, min(1.0, float(options.min_score)))
        effective_min_score = min(min_score, 0.5)
        level = 1 if (self._fast or self._accurate_degraded) else 0

        payload = self._run_native(raw_bytes, rgba.width, rgba.height, level, effective_min_score)
        if payload.get("error") and level == 0:
            self._accurate_degraded = True
            log.warning(
                "Apple Vision Accurate failed (%s) — check free space on macOS boot volume '/'; "
                "falling back to Apple Vision Fast for this session.",
                payload["error"],
            )
            payload = self._run_native(raw_bytes, rgba.width, rgba.height, 1, effective_min_score)

        if payload.get("error"):
            log.warning(f"Apple Vision OCR returned error: {payload['error']}")
            return self._empty

        items = payload.get("items") or []
        if not items:
            return self._empty

        count = len(items)
        boxes = np.empty(count * 8, dtype=np.float32)
        box_scores = np.empty(count, dtype=np.float32)
        text_scores = np.empty(count, dtype=np.float32)
        texts: list[str] = []

        for idx, item in enumerate(items):
            base = idx * 8
            boxes[base : base + 8] = item["b"]
            box_scores[idx] = item["bs"]
            text_scores[idx] = item["ts"]
            texts.append(item["t"])

        return {
            "box": boxes,
            "boxScore": box_scores,
            "text": texts,
            "textScore": text_scores,
        }
