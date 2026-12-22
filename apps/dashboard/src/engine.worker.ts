// The worker owns the WASM instance and the synchronous Rust JSON bridge.
// WebAssembly initialization and per-request serialization stay off the UI thread.
import { evaluate, initialize, type Exports } from './wasm';

export interface EngineRequest {
  id: number;
  payload: object;
  module?: string;
}

export type EngineResponse = { id: number; result: unknown } | { id: number; error: string };

let wasm: Exports;
self.onmessage = ({ data }: MessageEvent<EngineRequest>) => {
  const { id, module, payload } = data;
  if (module) wasm = initialize(module);
  let response: EngineResponse;
  try {
    response = { id, result: evaluate(wasm, payload) };
  } catch (error) {
    response = { id, error: String(error) };
  }
  self.postMessage(response);
};
