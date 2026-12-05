export interface PoolOptions {
  concurrency: number;
  timeoutMs: number;
}

export type WorkerFn<T, R> = (item: T, signal: AbortSignal) => Promise<R>;

export function runPool<T, R>(items: T[], worker: WorkerFn<T, R>, options: PoolOptions): Promise<R[]> {
  const { concurrency, timeoutMs } = options;
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new RangeError("concurrency must be a positive integer");
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError("timeoutMs must be positive");
  }

  const group = new AbortController();
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  // Runs one item with its own abort signal, which fires on timeout or when the group aborts.
  async function runTask(item: T): Promise<R> {
    const task = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onGroupAbort = () => {
      clearTimeout(timer);
      task.abort(group.signal.reason);
    };
    group.signal.addEventListener("abort", onGroupAbort, { once: true });

    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const err = new Error(`task timed out after ${timeoutMs}ms`);
        task.abort(err);
        reject(err);
      }, timeoutMs);
    });

    try {
      return await Promise.race([worker(item, task.signal), timeout]);
    } finally {
      clearTimeout(timer);
      group.signal.removeEventListener("abort", onGroupAbort);
    }
  }

  // Each lane pulls items until the input is drained or a task fails.
  async function lane(): Promise<void> {
    while (nextIndex < items.length && !group.signal.aborted) {
      const idx = nextIndex;
      nextIndex += 1;
      try {
        results[idx] = await runTask(items[idx]);
      } catch (err) {
        group.abort(err);
        throw err;
      }
    }
  }

  const lanes = Array.from({ length: Math.min(concurrency, items.length) }, lane);
  return Promise.all(lanes).then(() => results);
}
