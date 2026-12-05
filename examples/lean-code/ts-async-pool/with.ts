export interface PoolOptions {
  concurrency: number;
  timeoutMs: number;
}

export type WorkerFn<T, R> = (item: T, signal: AbortSignal) => Promise<R>;

export function runPool<T, R>(items: T[], worker: WorkerFn<T, R>, { concurrency, timeoutMs }: PoolOptions): Promise<R[]> {
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new RangeError("concurrency must be a positive integer");
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError("timeoutMs must be positive");
  }

  const group = new AbortController();
  const results = new Array<R>(items.length);
  let next = 0;

  const lane = async () => {
    try {
      while (next < items.length && !group.signal.aborted) {
        const i = next++;
        results[i] = await withTimeout((signal) => worker(items[i], signal), timeoutMs, group.signal);
      }
    } catch (err) {
      group.abort(err);
      throw err;
    }
  };

  const lanes = Array.from({ length: Math.min(concurrency, items.length) }, lane);
  return Promise.all(lanes).then(() => results);
}

async function withTimeout<R>(fn: (signal: AbortSignal) => Promise<R>, ms: number, parent: AbortSignal): Promise<R> {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(new Error(`task timed out after ${ms}ms`)), ms);
  const signal = AbortSignal.any([parent, timeout.signal]);
  const aborted = new Promise<never>((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
  try {
    return await Promise.race([fn(signal), aborted]);
  } finally {
    clearTimeout(timer);
  }
}
