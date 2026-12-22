// The worker owns the WASM instance and the synchronous Rust JSON bridge.
// WebAssembly initialization and per-request serialization stay off the UI thread.
type Exports = {
  memory: WebAssembly.Memory;
  reserve_input(length: number): number;
  run(): number;
  output(): number;
};

export interface EngineRequest {
  id: number;
  payload: object;
  module?: string;
}

export type EngineResponse = { id: number; result: unknown } | { id: number; error: string };

function initialize(encoded: string): Exports {
  const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
  const module = new WebAssembly.Module(bytes);
  return new WebAssembly.Instance(module).exports as Exports;
}

function evaluate(api: Exports, payload: object) {
  const input = new TextEncoder().encode(
    JSON.stringify({
      ...payload,
      now: Date.now(),
      offset: new Date().getTimezoneOffset(),
    }),
  );
  const start = api.reserve_input(input.length);
  new Uint8Array(api.memory.buffer, start, input.length).set(input);
  // Rust may grow memory during evaluation. Obtain a fresh view for output.
  const length = api.run();
  const bytes = new Uint8Array(api.memory.buffer, api.output(), length);
  const result = JSON.parse(new TextDecoder().decode(bytes));
  if (result.error) throw new Error(result.error);
  return result;
}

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
