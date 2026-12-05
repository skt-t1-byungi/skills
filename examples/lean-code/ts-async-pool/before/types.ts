export interface PoolOptions {
  concurrency: number;
  timeoutMs: number;
}

export type WorkerFn<T, R> = (item: T, signal: AbortSignal) => Promise<R>;
