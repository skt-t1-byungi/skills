import { TaskQueue } from "./queue.ts";
import type { PoolOptions, WorkerFn } from "./types.ts";

export type { PoolOptions, WorkerFn } from "./types.ts";

export function runPool<T, R>(items: T[], worker: WorkerFn<T, R>, options: PoolOptions): Promise<R[]> {
  return new TaskQueue(items, worker, options).execute();
}
