FROM pytorch/pytorch:2.5.1-cuda12.1-cudnn9-runtime

LABEL org.opencontainers.image.source="https://github.com/swamp2k/brickskin"
LABEL org.opencontainers.image.description="BrickSkin SAM2.1 Tiny GPU Object Tracking Service (Pascal/4GB VRAM friendly)"

ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONUNBUFFERED=1 \
    SAM2_BUILD_CUDA=0 \
    CHECKPOINT_DIR=/data/checkpoints \
    PORT=8795

RUN apt-get update && apt-get install -y --no-install-recommends \
    git \
    curl \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt && \
    pip install --no-cache-dir --no-build-isolation "git+https://github.com/facebookresearch/sam2.git"

COPY app.py .

RUN mkdir -p /data/checkpoints

EXPOSE 8795

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8795/health || exit 1

CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8795"]
