import { native, request, type Payload } from './dashboard';

const REFRESH_INTERVAL_MS = 2 * 60 * 1000;
type SyncState = 'loading' | 'refreshing' | 'cancelling' | 'idle';
type Endpoint = 'rows' | 'refresh' | 'cancel-refresh';

// A refresh can overlap a local mark or import. Every response passes through
// apply so a late reply can never replace a newer queue.
export class QueueSync {
  state = $state<SyncState>(native ? 'loading' : 'idle');
  failed = $state(false);
  message = $state<string>();
  partial = $state(false);
  revision = -1;
  private pending?: AbortController;
  private pollTimer?: ReturnType<typeof setTimeout>;
  private readonly display: (payload: Payload) => void;

  constructor(display: (payload: Payload) => void) {
    this.display = display;
  }

  apply(payload: Payload) {
    if (payload.revision !== undefined) {
      if (payload.revision < this.revision) return false;
      this.revision = payload.revision;
    }
    this.message = payload.syncError?.error;
    this.failed = !!payload.syncFailed;
    this.partial = !!payload.partial;
    this.display(payload);
    return true;
  }

  start(shouldRefresh: () => boolean) {
    void this.read('rows');
    const timer = setInterval(() => {
      if (this.state === 'idle' && shouldRefresh()) void this.read('refresh');
    }, REFRESH_INTERVAL_MS);
    return () => {
      clearInterval(timer);
      this.stop();
    };
  }

  stop() {
    clearTimeout(this.pollTimer);
    this.pending?.abort();
    this.pending = undefined;
    this.state = 'idle';
  }

  toggleRefresh() {
    if (this.state === 'idle') void this.read('refresh');
    else if (this.state === 'refreshing') void this.read('cancel-refresh');
  }

  private async read(endpoint: Endpoint, pollDelay = 60) {
    clearTimeout(this.pollTimer);
    this.pending?.abort();
    const controller = new AbortController();
    this.pending = controller;
    if (endpoint === 'refresh') this.state = 'refreshing';
    if (endpoint === 'cancel-refresh') this.state = 'cancelling';

    try {
      const body = endpoint === 'rows' ? undefined : {};
      const payload = await request(endpoint, body, controller.signal);
      if (controller.signal.aborted) return;
      if (this.apply(payload) && !payload.refreshing) {
        this.state = 'idle';
        return;
      }
      // Join an existing refresh without starting another provider read.
      // Check quickly at startup, then back off for slower providers.
      this.state = 'refreshing';
      const nextDelay = Math.min(pollDelay * 2, 1000);
      this.pollTimer = setTimeout(() => void this.read('rows', nextDelay), pollDelay);
    } catch {
      if (controller.signal.aborted) return;
      this.state = 'idle';
      this.message = undefined;
      this.failed = true;
    }
  }
}
