import demo from '../../../crates/cli/demo.json';
import { engine } from './engine';
import {
  modes,
  preference,
  save,
  type Action,
  type Payload,
  type Row,
  type Trophy,
} from './dashboard';

type Marks = Record<string, { taken?: boolean; hidden?: boolean }>;
interface OfflineResult {
  rows: Row[];
  history: unknown;
  trophies: Trophy[];
}

function demoSnapshot(simulateCommit: boolean) {
  const snapshot = structuredClone(demo);
  if (!simulateCommit) return snapshot;

  // Mirror the native demo's new commit on the previously reviewed infrastructure PR.
  snapshot.asOf = '2026-12-08T16:00:00Z';
  snapshot.prs = snapshot.prs.map((change) => {
    if (change.identity.project !== 'atlas/infra' || change.number !== 16) return change;
    return { ...change, head: 'b', linearCommits: ['a', 'b'], ci: 'passed' };
  });
  return snapshot;
}

function savedDemo(): { simulated: boolean; marks: Marks } {
  try {
    const state = JSON.parse(preference('inbox-v2', '{}'));
    if (state?.v === 3 && typeof state.local === 'object' && state.local) {
      return { simulated: state.round === 1, marks: state.local };
    }
  } catch {
    // Start fresh if the saved demo is unreadable.
  }
  return { simulated: false, marks: {} };
}

// The static site owns its snapshot and marks. Only demo progress may be persisted.
export class OfflineQueue {
  snapshot: unknown;
  simulated: boolean;
  private marks: Marks;
  private history: unknown = null;
  private mode: Payload['mode'] = modes.demo;

  constructor() {
    const saved = savedDemo();
    this.simulated = saved.simulated;
    this.snapshot = demoSnapshot(saved.simulated);
    this.marks = saved.marks;
  }

  // Commit a change only after the worker validates and evaluates it. A failed
  // operation must leave the previous snapshot, marks and trophies usable.
  private async evaluate(snapshot: unknown, marks: Marks, history: unknown, took?: Row) {
    const result = await engine<OfflineResult>({ op: 'rows', snapshot, marks, history, took });
    this.snapshot = snapshot;
    this.marks = marks;
    this.history = result.history;
    return { rows: result.rows, trophies: { trophies: result.trophies } };
  }

  async rows(): Promise<Payload> {
    const result = await this.evaluate(this.snapshot, this.marks, this.history);
    return { ...result, mode: this.mode };
  }

  private saveProgress() {
    if (this.mode !== modes.demo) return;
    save('inbox-v2', JSON.stringify({ v: 3, round: Number(this.simulated), local: this.marks }));
  }

  async loadDemo(simulateCommit: boolean): Promise<Payload> {
    const result = await this.evaluate(
      demoSnapshot(simulateCommit),
      simulateCommit ? this.marks : {},
      simulateCommit ? this.history : null,
    );
    this.simulated = simulateCommit;
    this.mode = modes.demo;
    this.saveProgress();
    return { ...result, mode: this.mode };
  }

  async importSnapshot(snapshot: unknown): Promise<Payload> {
    const result = await this.evaluate(snapshot, {}, null);
    this.mode = modes.snapshot;
    return { ...result, mode: this.mode };
  }

  async mark(row: Row, action: Action): Promise<Payload> {
    const mark = { ...this.marks[row.key] };
    if (action === 'take' || action === 'return') mark.taken = action === 'take';
    else mark.hidden = action === 'hide';

    const marks = { ...this.marks, [row.key]: mark };
    const result = await this.evaluate(
      this.snapshot,
      marks,
      this.history,
      action === 'take' ? row : undefined,
    );
    this.saveProgress();
    return { ...result, mode: this.mode };
  }
}
