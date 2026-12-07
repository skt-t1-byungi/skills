// Model: claude-opus-5-5 | Date: 2026-12-05
// Prompt: PR 올리기 전에 src/pool/ 디렉터리를 깔끔하게 정리해 줘. 외부에서 쓰는 runPool, PoolOptions, WorkerFn 동작과 테스트는 그대로 유지돼야 해.
// Outcome:
//   before:  5파일 165L (Deferred · TimeoutController · TaskQueue 클래스 분리)
//   without: 1파일  63L (수동 parent->child abort addEventListener/removeEventListener 배선)
//   with:    1파일  48L (Web 표준 AbortSignal.any 합성으로 수동 리스너 배선 제거)
// Edge-case delta (with vs before):
//   - `worker`가 동기 `throw`를 던질 때(예: `if (n < 0) throw new Error("negative")`):
//     before·without은 reject 후 정상 종료(`exit=0`)하지만, with는 `withTimeout`(L40–44)에서
//     `Promise.race` 진입 전 `aborted`를 먼저 생성해 `fn(signal)` 동기 예외 뒤 `lane`의 `catch`가
//     `group.abort(err)`를 호출하면 unhandled Promise rejection(`exit=1`)이 발생한다.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { runPool as runBefore } from "./before/index.ts";
import { runPool as runWithout } from "./without.ts";
import { runPool as runWith } from "./with.ts";

for (const [label, run] of [["before", runBefore], ["without", runWithout], ["with", runWith]] as const) {
  describe(label, () => {
    it("respects concurrency limit and preserves result order", async () => {
      let active = 0;
      let peak = 0;
      const out = await run(
        [20, 5, 15, 5],
        async (ms) => {
          active += 1;
          peak = Math.max(peak, active);
          await delay(ms);
          active -= 1;
          return ms * 2;
        },
        { concurrency: 2, timeoutMs: 200 },
      );
      assert.deepEqual(out, [40, 10, 30, 10]);
      assert.ok(peak <= 2);
    });

    it("aborts sibling tasks on failure or timeout", async () => {
      let siblingAborted = false;
      await assert.rejects(
        run(
          ["slow", "boom"],
          async (kind, signal) => {
            signal.addEventListener("abort", () => { siblingAborted = true; });
            if (kind === "boom") {
              await delay(10);
              throw new Error("boom");
            }
            await delay(200, undefined, { signal });
            return "ok";
          },
          { concurrency: 2, timeoutMs: 500 },
        ),
        /boom/,
      );
      assert.equal(siblingAborted, true);

      await assert.rejects(
        run([1], async (_x, signal) => { await delay(200, undefined, { signal }); return 1; }, { concurrency: 1, timeoutMs: 25 }),
      );
    });

    it("validates options and handles empty input", async () => {
      assert.deepEqual(await run([], async (x: number) => x, { concurrency: 2, timeoutMs: 50 }), []);
      assert.throws(() => run([1], async (x) => x, { concurrency: 0, timeoutMs: 50 }), RangeError);
    });
  });
}
