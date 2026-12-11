import {
  computeMidpointFlow,
  rgbaToGrayscale,
  warpMidpointCpu,
  type MidpointFlowGrid,
} from './opticalFlow';
import type { FlowWorkerRequest, FlowWorkerResponse } from './opticalFlow.worker';

const FLOW_ANALYSIS_W = 240;
const FLOW_ANALYSIS_H = 136;

const VERT_SRC = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FRAG_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_texA;
uniform sampler2D u_texB;
uniform sampler2D u_flow;
uniform float u_t;
uniform float u_maxFlow;
out vec4 outColor;

void main() {
  vec4 f = texture(u_flow, v_uv);
  // Decode RG from [0..1] back to [-u_maxFlow..+u_maxFlow]
  vec2 vel = (f.rg * 2.0 - 1.0) * u_maxFlow;
  vec2 uvA = clamp(v_uv - u_t * vel, 0.0, 1.0);
  vec2 uvB = clamp(v_uv + (1.0 - u_t) * vel, 0.0, 1.0);
  vec4 colA = texture(u_texA, uvA);
  vec4 colB = texture(u_texB, uvB);
  outColor = mix(colA, colB, u_t);
}`;

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error('Failed to create WebGL shader');
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(sh) || 'Shader compile error';
    gl.deleteShader(sh);
    throw new Error(info);
  }
  return sh;
}

/**
 * Manages a Web Worker for optical flow estimation and a WebGL2 shader
 * (with automatic CPU fallback) for sub-millisecond full-resolution midpoint warping.
 */
export class FlowInterpolator {
  private worker: Worker | null = null;
  private reqId = 0;
  private pending = new Map<number, (flow: MidpointFlowGrid) => void>();

  private smallCanvas: HTMLCanvasElement;
  private smallCtx: CanvasRenderingContext2D;

  private glCanvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private texA: WebGLTexture | null = null;
  private texB: WebGLTexture | null = null;
  private texFlow: WebGLTexture | null = null;
  private vao: WebGLVertexArrayObject | null = null;

  constructor() {
    this.smallCanvas = document.createElement('canvas');
    this.smallCanvas.width = FLOW_ANALYSIS_W;
    this.smallCanvas.height = FLOW_ANALYSIS_H;
    const sCtx = this.smallCanvas.getContext('2d', { willReadFrequently: true });
    if (!sCtx) throw new Error('Could not create optical flow analysis canvas');
    this.smallCtx = sCtx;

    this.glCanvas = document.createElement('canvas');
    this.initWorker();
    this.initWebGL();
  }

  private initWorker(): void {
    try {
      this.worker = new Worker(new URL('./opticalFlow.worker.ts', import.meta.url), {
        type: 'module',
      });
      this.worker.onmessage = (e: MessageEvent<FlowWorkerResponse>) => {
        const res = e.data;
        const resolve = this.pending.get(res.id);
        if (resolve) {
          this.pending.delete(res.id);
          resolve({
            gridW: res.gridW,
            gridH: res.gridH,
            vx: res.vx,
            vy: res.vy,
            isSceneCut: res.isSceneCut,
            meanSad: res.meanSad,
          });
        }
      };
    } catch {
      this.worker = null;
    }
  }

  private initWebGL(): void {
    try {
      const gl = this.glCanvas.getContext('webgl2', {
        alpha: false,
        antialias: false,
        preserveDrawingBuffer: true,
      });
      if (!gl) return;

      const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
      const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
      const prog = gl.createProgram();
      if (!prog) return;
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;

      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
        gl.STATIC_DRAW,
      );
      const loc = gl.getAttribLocation(prog, 'a_pos');
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

      const makeTex = () => {
        const t = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        return t;
      };

      this.gl = gl;
      this.program = prog;
      this.vao = vao;
      this.texA = makeTex();
      this.texB = makeTex();
      this.texFlow = makeTex();
    } catch {
      this.gl = null;
    }
  }

  private grabDownscaledRgba(source: HTMLCanvasElement): Uint8ClampedArray {
    this.smallCtx.drawImage(source, 0, 0, FLOW_ANALYSIS_W, FLOW_ANALYSIS_H);
    return new Uint8ClampedArray(
      this.smallCtx.getImageData(0, 0, FLOW_ANALYSIS_W, FLOW_ANALYSIS_H).data,
    );
  }

  private computeFlow(
    rgbaA: Uint8ClampedArray,
    rgbaB: Uint8ClampedArray,
  ): Promise<MidpointFlowGrid> {
    if (!this.worker) {
      const gA = rgbaToGrayscale(rgbaA, FLOW_ANALYSIS_W, FLOW_ANALYSIS_H);
      const gB = rgbaToGrayscale(rgbaB, FLOW_ANALYSIS_W, FLOW_ANALYSIS_H);
      return Promise.resolve(computeMidpointFlow(gA, gB, FLOW_ANALYSIS_W, FLOW_ANALYSIS_H));
    }

    const id = ++this.reqId;
    return new Promise<MidpointFlowGrid>((resolve) => {
      this.pending.set(id, resolve);
      const req: FlowWorkerRequest = {
        id,
        width: FLOW_ANALYSIS_W,
        height: FLOW_ANALYSIS_H,
        rgbaA,
        rgbaB,
      };
      this.worker!.postMessage(req, [rgbaA.buffer, rgbaB.buffer]);
    });
  }

  /**
   * Synthesizes a smooth midpoint frame (t = 0.5) between `canvasA` and `canvasB`
   * and writes it directly into `outCtx`.
   */
  async synthesizeMidpoint(
    canvasA: HTMLCanvasElement,
    canvasB: HTMLCanvasElement,
    outCtx: CanvasRenderingContext2D,
    t = 0.5,
  ): Promise<void> {
    const w = canvasA.width;
    const h = canvasA.height;

    const rgbaA = this.grabDownscaledRgba(canvasA);
    const rgbaB = this.grabDownscaledRgba(canvasB);
    const flow = await this.computeFlow(rgbaA, rgbaB);

    if (flow.isSceneCut) {
      // Avoid melting bricks across a hard cut
      outCtx.drawImage(canvasA, 0, 0, w, h);
      return;
    }

    if (this.gl && this.program && this.texA && this.texB && this.texFlow && this.vao) {
      const gl = this.gl;
      if (this.glCanvas.width !== w || this.glCanvas.height !== h) {
        this.glCanvas.width = w;
        this.glCanvas.height = h;
      }

      // Pack flow UV velocities into an RGBA8 texture (bilinearly filtered on GPU)
      const maxFlow = 0.15;
      const flowBytes = new Uint8Array(flow.gridW * flow.gridH * 4);
      for (let i = 0; i < flow.gridW * flow.gridH; i++) {
        const nx = Math.max(-1, Math.min(1, flow.vx[i] / maxFlow));
        const ny = Math.max(-1, Math.min(1, flow.vy[i] / maxFlow));
        flowBytes[i * 4] = Math.round((nx * 0.5 + 0.5) * 255);
        flowBytes[i * 4 + 1] = Math.round((ny * 0.5 + 0.5) * 255);
        flowBytes[i * 4 + 2] = 0;
        flowBytes[i * 4 + 3] = 255;
      }

      gl.viewport(0, 0, w, h);
      gl.useProgram(this.program);
      gl.bindVertexArray(this.vao);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.texA);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvasA);
      gl.uniform1i(gl.getUniformLocation(this.program, 'u_texA'), 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.texB);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvasB);
      gl.uniform1i(gl.getUniformLocation(this.program, 'u_texB'), 1);

      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.texFlow);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        flow.gridW,
        flow.gridH,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        flowBytes,
      );
      gl.uniform1i(gl.getUniformLocation(this.program, 'u_flow'), 2);

      gl.uniform1f(gl.getUniformLocation(this.program, 'u_t'), t);
      gl.uniform1f(gl.getUniformLocation(this.program, 'u_maxFlow'), maxFlow);

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      outCtx.drawImage(this.glCanvas, 0, 0, w, h);
      return;
    }

    // Pure CPU fallback
    const ctxA = canvasA.getContext('2d', { willReadFrequently: true });
    const ctxB = canvasB.getContext('2d', { willReadFrequently: true });
    if (!ctxA || !ctxB) {
      blendFramesCanvas(outCtx, canvasA, canvasB, t);
      return;
    }
    const fullA = ctxA.getImageData(0, 0, w, h).data;
    const fullB = ctxB.getImageData(0, 0, w, h).data;
    const warped = warpMidpointCpu(fullA, fullB, w, h, flow, t);
    outCtx.putImageData(new ImageData(new Uint8ClampedArray(warped), w, h), 0, 0);
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.pending.clear();
  }
}

export function blendFramesCanvas(
  outCtx: CanvasRenderingContext2D,
  canvasA: HTMLCanvasElement,
  canvasB: HTMLCanvasElement,
  t = 0.5,
): void {
  const w = canvasA.width;
  const h = canvasA.height;
  outCtx.save();
  outCtx.globalCompositeOperation = 'source-over';
  outCtx.globalAlpha = 1;
  outCtx.drawImage(canvasA, 0, 0, w, h);
  outCtx.globalAlpha = t;
  outCtx.drawImage(canvasB, 0, 0, w, h);
  outCtx.restore();
}
