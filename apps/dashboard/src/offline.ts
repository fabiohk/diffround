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

  private evaluate(snapshot: unknown, marks: Marks, history: unknown, took?: Row): Payload {
    const result = engine<OfflineResult>({ op: 'rows', snapshot, marks, history, took });
    this.history = result.history;
    return { rows: result.rows, mode: this.mode, trophies: { trophies: result.trophies } };
  }

  rows(took?: Row) {
    return this.evaluate(this.snapshot, this.marks, this.history, took);
  }

  private saveProgress() {
    if (this.mode !== modes.demo) return;
    save('inbox-v2', JSON.stringify({ v: 3, round: Number(this.simulated), local: this.marks }));
  }

  loadDemo(simulateCommit: boolean) {
    if (!simulateCommit) {
      this.marks = {};
      this.history = null;
    }
    this.simulated = simulateCommit;
    this.mode = modes.demo;
    this.snapshot = demoSnapshot(simulateCommit);
    const payload = this.rows();
    this.saveProgress();
    return payload;
  }

  importSnapshot(snapshot: unknown): Payload {
    // Let the engine validate the file before replacing the current session.
    const payload = this.evaluate(snapshot, {}, null);
    this.snapshot = snapshot;
    this.marks = {};
    this.mode = modes.snapshot;
    return { ...payload, mode: this.mode };
  }

  mark(row: Row, action: Action) {
    const mark = (this.marks[row.key] ??= {});
    if (action === 'take' || action === 'return') mark.taken = action === 'take';
    else mark.hidden = action === 'hide';

    const payload = this.rows(action === 'take' ? row : undefined);
    this.saveProgress();
    return payload;
  }
}
