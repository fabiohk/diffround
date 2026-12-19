type Exports = {
  memory: WebAssembly.Memory;
  reserve_input(length: number): number;
  run(): number;
  output(): number;
};

function initialize(): Exports {
  const tag = document.querySelector<HTMLMetaElement>('meta[name="diffround-engine"]');
  if (!tag) throw new Error('Motor offline indisponível.');
  const bytes = Uint8Array.from(atob(tag.content), (char) => char.charCodeAt(0));
  const module = new WebAssembly.Module(bytes);
  tag.remove();
  return new WebAssembly.Instance(module).exports as Exports;
}

let wasm: Exports | undefined;
export function engine<T>(payload: unknown): T {
  const api = (wasm ??= initialize());
  const input = new TextEncoder().encode(
    JSON.stringify({
      ...Object(payload),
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
