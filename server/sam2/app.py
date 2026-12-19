import asyncio
import base64
import io
import json
import os
import shutil
import tempfile
import urllib.request
from pathlib import Path
from typing import Any

import numpy as np
import torch
from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from PIL import Image

from sam2.build_sam import build_sam2, build_sam2_video_predictor
from sam2.sam2_image_predictor import SAM2ImagePredictor

MODEL_NAME = "sam2.1_hiera_tiny"
MODEL_CFG = "configs/sam2.1/sam2.1_hiera_t.yaml"
CHECKPOINT_URL = (
    "https://dl.fbaipublicfiles.com/segment_anything_2/092824/sam2.1_hiera_tiny.pt"
)
CHECKPOINT_DIR = Path(os.environ.get("CHECKPOINT_DIR", "/data/checkpoints"))
CHECKPOINT_PATH = CHECKPOINT_DIR / f"{MODEL_NAME}.pt"
API_TOKEN = os.environ.get("BRICKSKIN_API_TOKEN", "").strip()
ALLOWED_ORIGINS = [
    o.strip()
    for o in os.environ.get("ALLOWED_ORIGINS", "*").split(",")
    if o.strip()
]

app = FastAPI(title="BrickSkin SAM2 Object Tracker", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)

gpu_lock = asyncio.Lock()
device = "cuda" if torch.cuda.is_available() else "cpu"
gpu_name = torch.cuda.get_device_name(0) if device == "cuda" else "CPU"

image_predictor: SAM2ImagePredictor | None = None
video_predictor: Any = None
model_ready = False
model_error: str | None = None


def ensure_checkpoint() -> Path:
    CHECKPOINT_DIR.mkdir(parents=True, exist_ok=True)
    if not CHECKPOINT_PATH.exists() or CHECKPOINT_PATH.stat().st_size < 10_000_000:
        tmp = CHECKPOINT_PATH.with_suffix(".tmp")
        urllib.request.urlretrieve(CHECKPOINT_URL, tmp)
        tmp.replace(CHECKPOINT_PATH)
    return CHECKPOINT_PATH


def load_models() -> None:
    global image_predictor, video_predictor, model_ready, model_error
    try:
        ckpt = str(ensure_checkpoint())
        sam_model = build_sam2(MODEL_CFG, ckpt, device=device)
        image_predictor = SAM2ImagePredictor(sam_model)
        video_predictor = build_sam2_video_predictor(MODEL_CFG, ckpt, device=device)
        model_ready = True
        model_error = None
    except Exception as exc:
        model_error = str(exc)
        model_ready = False
        raise


@app.on_event("startup")
async def on_startup() -> None:
    # Load SAM2 weights in background thread so /health responds immediately
    asyncio.create_task(asyncio.to_thread(load_models))


def verify_auth(authorization: str | None = Header(default=None)) -> None:
    if not API_TOKEN:
        return
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing Bearer token")
    token = authorization.removeprefix("Bearer ").strip()
    if token != API_TOKEN:
        raise HTTPException(status_code=401, detail="Invalid token")


def parse_points(points_json: str, width: int, height: int) -> tuple[np.ndarray, np.ndarray]:
    try:
        raw = json.loads(points_json)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid points JSON: {exc}")
    if not isinstance(raw, list) or len(raw) == 0:
        raise HTTPException(status_code=400, detail="Provide at least one point")

    coords = []
    labels = []
    for p in raw:
        x = float(p["x"]) * width
        y = float(p["y"]) * height
        label = 1 if int(p.get("label", 1)) == 1 else 0
        coords.append([x, y])
        labels.append(label)

    return np.array(coords, dtype=np.float32), np.array(labels, dtype=np.int32)


def object_mask_to_removal_png(object_mask: np.ndarray) -> bytes:
    """
    Converts a boolean HxW object mask (True = keep object) into BrickSkin's
    transparent PNG removal mask (alpha 0 = keep object, alpha 255 = remove bg).
    """
    h, w = object_mask.shape
    rgba = np.zeros((h, w, 4), dtype=np.uint8)
    remove = ~object_mask
    rgba[remove, 0] = 255
    rgba[remove, 1] = 255
    rgba[remove, 2] = 255
    rgba[remove, 3] = 255
    buf = io.BytesIO()
    Image.fromarray(rgba, mode="RGBA").save(buf, format="PNG", optimize=True)
    return buf.getvalue()


@app.get("/health")
async def health() -> dict[str, Any]:
    return {
        "ok": True,
        "ready": model_ready,
        "loading": not model_ready and model_error is None,
        "error": model_error,
        "gpu": gpu_name,
        "device": device,
        "model": MODEL_NAME,
        "authRequired": bool(API_TOKEN),
    }


@app.get("/auth/verify", dependencies=[Depends(verify_auth)])
async def auth_verify() -> dict[str, Any]:
    return {"ok": True, "ready": model_ready, "gpu": gpu_name}


def _run_preview_sync(image_bytes: bytes, points_json: str) -> bytes:
    if not model_ready or image_predictor is None:
        raise HTTPException(status_code=503, detail="SAM2 model is still loading")

    img = Image.open(io.BytesIO(image_bytes)).convert("RGB")
    w, h = img.size
    np_img = np.array(img)
    point_coords, point_labels = parse_points(points_json, w, h)

    with torch.inference_mode():
        image_predictor.set_image(np_img)
        masks, scores, _ = image_predictor.predict(
            point_coords=point_coords,
            point_labels=point_labels,
            multimask_output=True,
        )
    best_idx = int(np.argmax(scores))
    obj_mask = masks[best_idx] > 0.5
    if device == "cuda":
        torch.cuda.empty_cache()
    return object_mask_to_removal_png(obj_mask)


@app.post("/preview", dependencies=[Depends(verify_auth)])
async def preview(
    image: UploadFile = File(...),
    points: str = Form(...),
) -> Response:
    raw = await image.read()
    async with gpu_lock:
        png_bytes = await asyncio.to_thread(_run_preview_sync, raw, points)
    return Response(content=png_bytes, media_type="image/png")


def _run_track_sync(
    frame_bytes_list: list[bytes],
    start_index: int,
    points_json: str,
) -> list[str]:
    if not model_ready or video_predictor is None:
        raise HTTPException(status_code=503, detail="SAM2 model is still loading")
    if len(frame_bytes_list) == 0:
        raise HTTPException(status_code=400, detail="No frames provided")

    start_idx = max(0, min(len(frame_bytes_list) - 1, start_index))
    tmp_dir = Path(tempfile.mkdtemp(prefix="brickskin_sam2_"))
    try:
        width = 0
        height = 0
        for idx, data in enumerate(frame_bytes_list):
            img = Image.open(io.BytesIO(data)).convert("RGB")
            if idx == 0:
                width, height = img.size
            elif img.size != (width, height):
                img = img.resize((width, height), Image.Resampling.BILINEAR)
            img.save(tmp_dir / f"{idx:05d}.jpg", format="JPEG", quality=90)

        point_coords, point_labels = parse_points(points_json, width, height)

        masks_by_idx: dict[int, np.ndarray] = {}

        with torch.inference_mode():
            # Offload video & state to CPU so 4GB Quadro P1000 never OOMs
            state = video_predictor.init_state(
                video_path=str(tmp_dir),
                offload_video_to_cpu=True,
                offload_state_to_cpu=True,
            )
            video_predictor.add_new_points_or_box(
                inference_state=state,
                frame_idx=start_idx,
                obj_id=1,
                points=point_coords,
                labels=point_labels,
            )

            # Propagate forward from start_idx
            for out_idx, _obj_ids, out_logits in video_predictor.propagate_in_video(
                state, start_frame_idx=start_idx, reverse=False
            ):
                masks_by_idx[int(out_idx)] = (out_logits[0] > 0.0).cpu().numpy().squeeze()

            # Propagate backward if user marked a frame after frame 0
            if start_idx > 0:
                for out_idx, _obj_ids, out_logits in video_predictor.propagate_in_video(
                    state, start_frame_idx=start_idx, reverse=True
                ):
                    if int(out_idx) not in masks_by_idx:
                        masks_by_idx[int(out_idx)] = (
                            (out_logits[0] > 0.0).cpu().numpy().squeeze()
                        )

            video_predictor.reset_state(state)

        if device == "cuda":
            torch.cuda.empty_cache()

        encoded: list[str] = []
        for idx in range(len(frame_bytes_list)):
            obj_mask = masks_by_idx.get(idx)
            if obj_mask is None:
                obj_mask = np.zeros((height, width), dtype=bool)
            png_bytes = object_mask_to_removal_png(obj_mask)
            encoded.append(base64.b64encode(png_bytes).decode("ascii"))
        return encoded
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


@app.post("/track", dependencies=[Depends(verify_auth)])
async def track(
    frames: list[UploadFile] = File(...),
    startIndex: int = Form(0),
    points: str = Form(...),
) -> dict[str, Any]:
    raw_list = [await f.read() for f in frames]
    async with gpu_lock:
        encoded_masks = await asyncio.to_thread(
            _run_track_sync, raw_list, startIndex, points
        )
    return {"masks": encoded_masks, "count": len(encoded_masks)}
