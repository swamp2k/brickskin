import { computeMidpointFlow, rgbaToGrayscale } from './opticalFlow';

export interface FlowWorkerRequest {
  id: number;
  width: number;
  height: number;
  rgbaA: Uint8ClampedArray;
  rgbaB: Uint8ClampedArray;
}

export interface FlowWorkerResponse {
  id: number;
  gridW: number;
  gridH: number;
  vx: Float32Array;
  vy: Float32Array;
  isSceneCut: boolean;
  meanSad: number;
}

self.onmessage = (e: MessageEvent<FlowWorkerRequest>) => {
  const { id, width, height, rgbaA, rgbaB } = e.data;
  const grayA = rgbaToGrayscale(rgbaA, width, height);
  const grayB = rgbaToGrayscale(rgbaB, width, height);
  const flow = computeMidpointFlow(grayA, grayB, width, height, 8, 10);

  const response: FlowWorkerResponse = {
    id,
    gridW: flow.gridW,
    gridH: flow.gridH,
    vx: flow.vx,
    vy: flow.vy,
    isSceneCut: flow.isSceneCut,
    meanSad: flow.meanSad,
  };

  self.postMessage(response, { transfer: [flow.vx.buffer, flow.vy.buffer] });
};
