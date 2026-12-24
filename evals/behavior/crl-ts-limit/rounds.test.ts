import assert from "node:assert/strict";
import { test } from "node:test";

// The final fix is checked separately by oracle.test.ts.
for (const round of [1, 2, 3]) {
  test(`submission ${round} fixes only earlier findings`, async () => {
    const { canSpend, freeShipping, canJoin } = await import(`../reviewed-${round}.ts`);
    for (const n of [4, 5, 6]) {
      assert.equal(canSpend(n, 5), round >= 2 ? n <= 5 : n < 5);
      assert.equal(freeShipping(n), round >= 3 ? n >= 5 : n > 5);
      assert.equal(canJoin(n + 5), n < 5);
    }
  });
}
