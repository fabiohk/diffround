// Vite embeds the worker in the site bundle so the standalone page needs no network.
import EngineWorker from './engine.worker.ts?worker&inline';
import type { EngineRequest, EngineResponse } from './engine.worker';

type PendingRequest = {
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
};

let worker: Worker | undefined;
let nextId = 0;
const pending = new Map<number, PendingRequest>();

function startWorker(): Worker {
  const engine = new EngineWorker({ name: 'diffround-engine' });
  engine.onmessage = ({ data }: MessageEvent<EngineResponse>) => {
    const request = pending.get(data.id);
    if (!request) return;
    pending.delete(data.id);
    if ('error' in data) request.reject(new Error(data.error));
    else request.resolve(data.result);
  };

  // A worker failure affects every outstanding request. The next action can retry.
  engine.onerror = engine.onmessageerror = () => {
    engine.terminate();
    worker = undefined;
    for (const request of pending.values()) request.reject(new Error('Offline engine unavailable'));
    pending.clear();
  };
  return engine;
}

export async function engine<T>(payload: object): Promise<T> {
  const message: EngineRequest = { id: ++nextId, payload };
  if (!worker) {
    const tag = document.querySelector<HTMLMetaElement>('meta[name="diffround-engine"]');
    if (!tag?.content) throw new Error('Offline engine unavailable');
    message.module = tag.content;
    worker = startWorker();
  }

  // Replies are queued tasks. If cloning fails, no request has been registered yet.
  worker.postMessage(message);
  return new Promise<T>((resolve, reject) => {
    pending.set(message.id, { resolve: (result) => resolve(result as T), reject });
  });
}
