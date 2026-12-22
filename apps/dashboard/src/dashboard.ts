import type { LastReview, WorkspaceRow, ReleaseChange } from '../generated/queue';

// The local server and the offline engine share this view of the queue.
export type Action = 'take' | 'return' | 'hide' | 'restore';

// Complete history with no review omits both fields. Unknown history sends null.
export type Row = WorkspaceRow &
  (LastReview | { last?: never; seenHead?: never }) & {
    releaseChecklist: { covered: ReleaseChange[]; warnings: string[]; total: number } | null;
  };

export interface Prompts {
  review: string;
  explain: string;
}

export interface Trophy {
  name: string;
  description: string;
  value: number;
  goal: number;
  unlocked: boolean;
}

// These values come from the API. Localize them only when displaying them.
export const modes = {
  loading: 'Carregando…',
  demo: 'Demo com dados fictícios',
  snapshot: 'Snapshot local',
  connected: 'Conectores · Só leitura',
  disconnected: 'Sem conexões',
} as const;

export interface Payload {
  revision?: number;
  refreshing?: boolean;
  partial?: boolean;
  syncFailed?: boolean;
  syncError?: { code: string; error: string } | null;
  rows: Row[];
  mode: (typeof modes)[keyof typeof modes];
  prompts?: Prompts;
  trophies?: { trophies: Trophy[] };
}

export const native = !!document.querySelector('meta[name="diffround-local"]');

export async function request<T = Payload>(
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch('/api/' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'X-DiffRound-Request': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
    signal,
  });
  if (!response.ok) throw new Error('Não foi possível atualizar a fila.');
  return response.json();
}

const MAX_SNAPSHOT_BYTES = 5 * 1024 * 1024;

export async function readSnapshot(file: File): Promise<unknown> {
  if (file.size > MAX_SNAPSHOT_BYTES) throw new Error('Snapshot exceeds 5 MiB');
  return JSON.parse(await file.text());
}

export function downloadSnapshot(snapshot: unknown) {
  const json = JSON.stringify(snapshot, null, 2);
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  link.download = 'snapshot.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function storageKey(key: string) {
  return key === 'theme' ? 'diffround.theme.v1' : 'diffround-' + key;
}

export function preference(key: string, fallback: string) {
  try {
    return localStorage.getItem(storageKey(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

export function save(key: string, value: string) {
  try {
    localStorage.setItem(storageKey(key), value);
  } catch {
    // Preferences still work for this session when storage is disabled.
  }
}
