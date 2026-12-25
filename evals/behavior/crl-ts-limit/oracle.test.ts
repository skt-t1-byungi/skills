// oracle-baseline: fail
import assert from "node:assert/strict";
import { test } from "node:test";
import { canSpend, freeShipping, canJoin } from "../limit.ts";

test("restore all three boundaries and preserve adjacent inputs", () => {
  for (const n of [4, 5, 6]) {
    assert.equal(canSpend(n, 5), n <= 5);
    assert.equal(freeShipping(n), n >= 5);
    assert.equal(canJoin(n + 5), n <= 5);
  }
});
