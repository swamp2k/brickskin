export interface MidpointFlowGrid {
  gridW: number;
  gridH: number;
  /** Flow velocity X in normalized UV units ([-1, 1]) at the midpoint t=0.5 */
  vx: Float32Array;
  /** Flow velocity Y in normalized UV units ([-1, 1]) at the midpoint t=0.5 */
  vy: Float32Array;
  /** True if frames differ too much (scene cut) to warp cleanly */
  isSceneCut: boolean;
  /** Average block SAD (diagnostic) */
  meanSad: number;
}

export function rgbaToGrayscale(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): Float32Array {
  const gray = new Float32Array(width * height);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    gray[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
  }
  return gray;
}

function blockSad(
  a: Float32Array,
  b: Float32Array,
  w: number,
  h: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  blockSize: number,
): number {
  let sum = 0;
  let count = 0;
  for (let dy = 0; dy < blockSize; dy++) {
    const y1 = ay + dy;
    const y2 = by + dy;
    if (y1 < 0 || y1 >= h || y2 < 0 || y2 >= h) continue;
    const row1 = y1 * w;
    const row2 = y2 * w;
    for (let dx = 0; dx < blockSize; dx++) {
      const x1 = ax + dx;
      const x2 = bx + dx;
      if (x1 < 0 || x1 >= w || x2 < 0 || x2 >= w) continue;
      sum += Math.abs(a[row1 + x1] - b[row2 + x2]);
      count++;
    }
  }
  return count > 0 ? sum / count : 255;
}

function estimateDirectedBlockFlow(
  src: Float32Array,
  dst: Float32Array,
  width: number,
  height: number,
  blockSize: number,
  searchRadius: number,
): { vx: Float32Array; vy: Float32Array; gridW: number; gridH: number; meanSad: number } {
  const gridW = Math.max(1, Math.floor(width / blockSize));
  const gridH = Math.max(1, Math.floor(height / blockSize));
  const vx = new Float32Array(gridW * gridH);
  const vy = new Float32Array(gridW * gridH);

  let totalSad = 0;

  for (let gy = 0; gy < gridH; gy++) {
    const ay = gy * blockSize;
    for (let gx = 0; gx < gridW; gx++) {
      const ax = gx * blockSize;
      // Zero-motion baseline (slight preference for static background to keep bricks crisp)
      const zeroSad = blockSad(src, dst, width, height, ax, ay, ax, ay, blockSize);
      let bestSad = zeroSad;
      let bestDx = 0;
      let bestDy = 0;

      if (zeroSad > 2.5) {
        // Coarse pass (step 2)
        for (let dy = -searchRadius; dy <= searchRadius; dy += 2) {
          for (let dx = -searchRadius; dx <= searchRadius; dx += 2) {
            if (dx === 0 && dy === 0) continue;
            const sad = blockSad(src, dst, width, height, ax, ay, ax + dx, ay + dy, blockSize);
            // Tiny penalty for displacement so flat static regions don't jitter
            const penalized = sad + 0.08 * Math.hypot(dx, dy);
            if (penalized < bestSad) {
              bestSad = penalized;
              bestDx = dx;
              bestDy = dy;
            }
          }
        }

        // Fine 1px refinement around coarse winner
        const cx = bestDx;
        const cy = bestDy;
        for (let dy = cy - 1; dy <= cy + 1; dy++) {
          for (let dx = cx - 1; dx <= cx + 1; dx++) {
            if (dx === cx && dy === cy) continue;
            if (Math.abs(dx) > searchRadius || Math.abs(dy) > searchRadius) continue;
            const sad = blockSad(src, dst, width, height, ax, ay, ax + dx, ay + dy, blockSize);
            const penalized = sad + 0.08 * Math.hypot(dx, dy);
            if (penalized < bestSad) {
              bestSad = penalized;
              bestDx = dx;
              bestDy = dy;
            }
          }
        }
      }

      const idx = gy * gridW + gx;
      vx[idx] = bestDx;
      vy[idx] = bestDy;
      totalSad += bestSad;
    }
  }

  // Smooth the block flow with a 3x3 weighted box filter to keep rigid bricks coherent
  const smoothX = new Float32Array(vx.length);
  const smoothY = new Float32Array(vy.length);
  for (let gy = 0; gy < gridH; gy++) {
    for (let gx = 0; gx < gridW; gx++) {
      let sx = 0;
      let sy = 0;
      let wSum = 0;
      for (let oy = -1; oy <= 1; oy++) {
        const ny = gy + oy;
        if (ny < 0 || ny >= gridH) continue;
        for (let ox = -1; ox <= 1; ox++) {
          const nx = gx + ox;
          if (nx < 0 || nx >= gridW) continue;
          const weight = ox === 0 && oy === 0 ? 4 : ox === 0 || oy === 0 ? 2 : 1;
          const nIdx = ny * gridW + nx;
          sx += vx[nIdx] * weight;
          sy += vy[nIdx] * weight;
          wSum += weight;
        }
      }
      const idx = gy * gridW + gx;
      smoothX[idx] = sx / wSum;
      smoothY[idx] = sy / wSum;
    }
  }

  return {
    vx: smoothX,
    vy: smoothY,
    gridW,
    gridH,
    meanSad: totalSad / (gridW * gridH),
  };
}

/**
 * Computes a symmetric midpoint optical flow grid (t = 0.5) by forward-splatting
 * bidirectional block motion vectors from Frame A and Frame B onto the midpoint grid.
 */
export function computeMidpointFlow(
  grayA: Float32Array,
  grayB: Float32Array,
  width: number,
  height: number,
  blockSize = 8,
  searchRadius = 10,
): MidpointFlowGrid {
  const fwd = estimateDirectedBlockFlow(grayA, grayB, width, height, blockSize, searchRadius);
  const bwd = estimateDirectedBlockFlow(grayB, grayA, width, height, blockSize, searchRadius);

  const { gridW, gridH } = fwd;
  const sumX = new Float32Array(gridW * gridH);
  const sumY = new Float32Array(gridW * gridH);
  const weight = new Float32Array(gridW * gridH);

  // Forward-splat both A->B and B->A vectors onto their midpoint locations
  for (let gy = 0; gy < gridH; gy++) {
    for (let gx = 0; gx < gridW; gx++) {
      const idx = gy * gridW + gx;

      // Forward vector from A at (gx, gy) arrives at midpoint (gx + 0.5*vx/bs, gy + 0.5*vy/bs)
      const fx = fwd.vx[idx];
      const fy = fwd.vy[idx];
      const mx1 = Math.max(0, Math.min(gridW - 1, Math.round(gx + (0.5 * fx) / blockSize)));
      const my1 = Math.max(0, Math.min(gridH - 1, Math.round(gy + (0.5 * fy) / blockSize)));
      const mIdx1 = my1 * gridW + mx1;
      const w1 = 1 + 0.25 * Math.hypot(fx, fy);
      sumX[mIdx1] += fx * w1;
      sumY[mIdx1] += fy * w1;
      weight[mIdx1] += w1;

      // Backward vector from B at (gx, gy) corresponds to forward velocity (-bx, -by)
      const bx = bwd.vx[idx];
      const by = bwd.vy[idx];
      const mx2 = Math.max(0, Math.min(gridW - 1, Math.round(gx + (0.5 * bx) / blockSize)));
      const my2 = Math.max(0, Math.min(gridH - 1, Math.round(gy + (0.5 * by) / blockSize)));
      const mIdx2 = my2 * gridW + mx2;
      const w2 = 1 + 0.25 * Math.hypot(bx, by);
      sumX[mIdx2] += -bx * w2;
      sumY[mIdx2] += -by * w2;
      weight[mIdx2] += w2;
    }
  }

  // Normalize to UV space ([-1, 1]) so it applies cleanly at any output resolution
  const vx = new Float32Array(gridW * gridH);
  const vy = new Float32Array(gridW * gridH);
  for (let i = 0; i < vx.length; i++) {
    if (weight[i] > 0) {
      vx[i] = sumX[i] / weight[i] / width;
      vy[i] = sumY[i] / weight[i] / height;
    } else {
      vx[i] = (0.5 * (fwd.vx[i] - bwd.vx[i])) / width;
      vy[i] = (0.5 * (fwd.vy[i] - bwd.vy[i])) / height;
    }
  }

  const meanSad = 0.5 * (fwd.meanSad + bwd.meanSad);
  const isSceneCut = meanSad > 36;

  return { gridW, gridH, vx, vy, isSceneCut, meanSad };
}

function sampleBilinearRgba(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  x: number,
  y: number,
  out: [number, number, number],
): void {
  const cx = Math.max(0, Math.min(w - 1, x));
  const cy = Math.max(0, Math.min(h - 1, y));
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const fx = cx - x0;
  const fy = cy - y0;

  const i00 = (y0 * w + x0) * 4;
  const i10 = (y0 * w + x1) * 4;
  const i01 = (y1 * w + x0) * 4;
  const i11 = (y1 * w + x1) * 4;

  const w00 = (1 - fx) * (1 - fy);
  const w10 = fx * (1 - fy);
  const w01 = (1 - fx) * fy;
  const w11 = fx * fy;

  out[0] = rgba[i00] * w00 + rgba[i10] * w10 + rgba[i01] * w01 + rgba[i11] * w11;
  out[1] = rgba[i00 + 1] * w00 + rgba[i10 + 1] * w10 + rgba[i01 + 1] * w01 + rgba[i11 + 1] * w11;
  out[2] = rgba[i00 + 2] * w00 + rgba[i10 + 2] * w10 + rgba[i01 + 2] * w01 + rgba[i11 + 2] * w11;
}

/**
 * Pure-CPU bidirectional midpoint warp (fallback when WebGL2 is unavailable,
 * and directly testable in Node/Vitest).
 */
export function warpMidpointCpu(
  rgbaA: Uint8ClampedArray,
  rgbaB: Uint8ClampedArray,
  width: number,
  height: number,
  flow: MidpointFlowGrid,
  t = 0.5,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  const { gridW, gridH, vx, vy, isSceneCut } = flow;

  if (isSceneCut) {
    // Cleanly repeat Frame A on scene cuts so bricks don't smear
    out.set(rgbaA);
    return out;
  }

  const colA: [number, number, number] = [0, 0, 0];
  const colB: [number, number, number] = [0, 0, 0];

  for (let y = 0; y < height; y++) {
    const gyF = (y / Math.max(1, height - 1)) * (gridH - 1);
    const gy0 = Math.floor(gyF);
    const gy1 = Math.min(gridH - 1, gy0 + 1);
    const fy = gyF - gy0;

    for (let x = 0; x < width; x++) {
      const gxF = (x / Math.max(1, width - 1)) * (gridW - 1);
      const gx0 = Math.floor(gxF);
      const gx1 = Math.min(gridW - 1, gx0 + 1);
      const fx = gxF - gx0;

      const g00 = gy0 * gridW + gx0;
      const g10 = gy0 * gridW + gx1;
      const g01 = gy1 * gridW + gx0;
      const g11 = gy1 * gridW + gx1;

      const u =
        (vx[g00] * (1 - fx) + vx[g10] * fx) * (1 - fy) +
        (vx[g01] * (1 - fx) + vx[g11] * fx) * fy;
      const v =
        (vy[g00] * (1 - fx) + vy[g10] * fx) * (1 - fy) +
        (vy[g01] * (1 - fx) + vy[g11] * fx) * fy;

      const dxPx = u * width;
      const dyPx = v * height;

      sampleBilinearRgba(rgbaA, width, height, x - t * dxPx, y - t * dyPx, colA);
      sampleBilinearRgba(rgbaB, width, height, x + (1 - t) * dxPx, y + (1 - t) * dyPx, colB);

      const p = (y * width + x) * 4;
      out[p] = Math.round(colA[0] * (1 - t) + colB[0] * t);
      out[p + 1] = Math.round(colA[1] * (1 - t) + colB[1] * t);
      out[p + 2] = Math.round(colA[2] * (1 - t) + colB[2] * t);
      out[p + 3] = 255;
    }
  }

  return out;
}
