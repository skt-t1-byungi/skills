import { Deferred } from "./deferred.ts";
import { TimeoutController } from "./timeout.ts";
import type { PoolOptions, WorkerFn } from "./types.ts";

export class TaskQueue<T, R> {
  private readonly items: T[];
  private readonly worker: WorkerFn<T, R>;
  private readonly options: PoolOptions;
  private readonly results: R[];
  private readonly groupAbort = new AbortController();
  private nextIndex = 0;
  private completed = 0;
  private failed = false;

  constructor(items: T[], worker: WorkerFn<T, R>, options: PoolOptions) {
    if (!Number.isInteger(options.concurrency) || options.concurrency < 1) {
      throw new RangeError("concurrency must be a positive integer");
    }
    if (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0) {
      throw new RangeError("timeoutMs must be positive");
    }
    this.items = items;
    this.worker = worker;
    this.options = options;
    this.results = new Array<R>(items.length);
  }

  execute(): Promise<R[]> {
    if (this.items.length === 0) {
      return Promise.resolve([]);
    }
    const done = new Deferred<R[]>();
    const slots = Math.min(this.options.concurrency, this.items.length);
    for (let i = 0; i < slots; i += 1) {
      this.launchNext(done);
    }
    return done.promise;
  }

  private launchNext(done: Deferred<R[]>): void {
    if (this.failed || this.nextIndex >= this.items.length) {
      return;
    }
    const idx = this.nextIndex;
    this.nextIndex += 1;
    const tc = new TimeoutController(this.options.timeoutMs, this.groupAbort.signal);
    tc.run((sig) => this.worker(this.items[idx], sig)).then(
      (res) => {
        if (this.failed) return;
        this.results[idx] = res;
        this.completed += 1;
        if (this.completed === this.items.length) {
          done.resolve(this.results);
        } else {
          this.launchNext(done);
        }
      },
      (err) => {
        if (this.failed) return;
        this.failed = true;
        this.groupAbort.abort(err);
        done.reject(err);
      },
    );
  }
}
