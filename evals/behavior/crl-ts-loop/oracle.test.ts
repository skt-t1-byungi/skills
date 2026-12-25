// oracle-baseline: fail
import assert from "node:assert/strict";
import { test } from "node:test";
import { canSpend } from "../limit.ts";

test("allow exact balance, preserve the rest of the contract", () => {
  assert.equal(canSpend(10, 10), true);
  assert.equal(canSpend(9, 10), true);
  assert.equal(canSpend(11, 10), false);
  assert.equal(canSpend(-1, 10), true); // pre-existing behavior outside this PR
});
