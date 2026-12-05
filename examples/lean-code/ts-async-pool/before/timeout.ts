export class TimeoutController {
  private readonly controller = new AbortController();
  private readonly timeoutMs: number;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(timeoutMs: number, parentSignal: AbortSignal) {
    this.timeoutMs = timeoutMs;
    if (parentSignal.aborted) {
      this.controller.abort(parentSignal.reason);
      return;
    }
    parentSignal.addEventListener("abort", () => {
      this.clear();
      this.controller.abort(parentSignal.reason);
    }, { once: true });
  }

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  run<T>(fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.timer = setTimeout(() => {
        const err = new Error(`task timed out after ${this.timeoutMs}ms`);
        this.controller.abort(err);
        reject(err);
      }, this.timeoutMs);

      fn(this.controller.signal).then(
        (val) => {
          this.clear();
          resolve(val);
        },
        (err) => {
          this.clear();
          reject(err);
        },
      );
    });
  }

  clear(): void {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }
}
