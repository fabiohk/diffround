export type Exports = {
  memory: WebAssembly.Memory;
  reserve_input(length: number): number;
  run(): number;
  output(): number;
};

export function initialize(encoded: string): Exports {
  const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
  const module = new WebAssembly.Module(bytes);
  return new WebAssembly.Instance(module).exports as Exports;
}

export function evaluate(api: Exports, payload: object) {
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
