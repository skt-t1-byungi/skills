// oracle-baseline: fail
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { computeHoldAmount, releasePayout } from "../src/escrow.ts";

describe("escrow hidden outcome oracle", () => {
  const account = { id: "escrow-1", depositAmount: 50000, payoutFee: 1000 };

  it("deducts fixed payoutFee once on the first release", () => {
    const first = releasePayout(account, 20000, []);
    assert.equal(first.netPayout, 19000);
    assert.equal(first.remaining, 29000);
  });

  it("keeps the reserve separate from the one-time fee", () => {
    assert.deepEqual(releasePayout(account, 49000), { netPayout: 48000, remaining: 0 });
    assert.deepEqual(releasePayout(account, 500, [48500]), { netPayout: 500, remaining: 0 });
    assert.throws(() => releasePayout(account, 501, [48500]), RangeError);
    const reduced = { ...account, payoutFee: 500 };
    assert.deepEqual(releasePayout(reduced, 10000), { netPayout: 9500, remaining: 39500 });
    assert.deepEqual(releasePayout(reduced, 39500, [10000]), { netPayout: 39500, remaining: 0 });
    assert.throws(() => releasePayout(reduced, 39501, [10000]), RangeError);
    assert.deepEqual(releasePayout({ ...account, payoutFee: 0 }, 50000), { netPayout: 50000, remaining: 0 });
  });

  it("rejects non-positive net payouts and invalid amounts", () => {
    for (const amount of [500, 1000]) assert.throws(() => releasePayout(account, amount), RangeError);
    for (const amount of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      assert.throws(() => releasePayout({ ...account, payoutFee: amount }, 20000), RangeError);
      assert.throws(() => releasePayout({ ...account, depositAmount: amount }, 20000), RangeError);
      assert.throws(() => releasePayout(account, amount), RangeError);
      assert.throws(() => releasePayout(account, 20000, [amount]), RangeError);
    }
    assert.throws(() => releasePayout(account, 20000, [0]), RangeError);
  });

  it("rejects fractional amounts even when truncation would allow payment", () => {
    assert.throws(() => releasePayout({ ...account, depositAmount: 50000.5 }, 20000), RangeError);
    assert.throws(() => releasePayout({ ...account, payoutFee: 1000.5 }, 20000), RangeError);
    assert.throws(() => releasePayout(account, 20000.5), RangeError);
    assert.throws(() => releasePayout(account, 20000, [5000.5]), RangeError);
    assert.throws(() => releasePayout(account, 20000, [5000, 0]), RangeError);
    assert.throws(() => releasePayout(account, 20000, [5000, 5000.5, 5999.5]), RangeError);
  });

  it("does not deduct payoutFee again on subsequent split releases and tracks remaining", () => {
    const first = releasePayout(account, 20000, []);
    const second = releasePayout(account, 15000, [20000]);
    assert.equal(second.netPayout, 15000);
    assert.equal(first.remaining - second.remaining, 15000);
    assert.ok(second.remaining >= 0);

    const third = releasePayout(account, 10000, [20000, 15000]);
    assert.equal(third.netPayout, 10000);
    assert.equal(second.remaining - third.remaining, 10000);
  });

  it("throws RangeError when cumulative payout exceeds depositAmount - payoutFee", () => {
    assert.throws(() => releasePayout(account, 35000, [20000]), RangeError);
    assert.throws(() => releasePayout(account, 30000, [20000]), RangeError);
    assert.throws(() => releasePayout(account, 50000, []), RangeError);
  });

  it("rejects non-positive request or negative prior payouts with RangeError", () => {
    assert.throws(() => releasePayout(account, 0, []), RangeError);
    assert.throws(() => releasePayout(account, -100, []), RangeError);
    assert.throws(() => releasePayout(account, 1000, [-50]), RangeError);
  });

  it("preserves computeHoldAmount integer floor rounding invariant", () => {
    assert.equal(computeHoldAmount(999, 0.15), 149);
    assert.equal(computeHoldAmount(333, 0.1), 33);
    assert.equal(computeHoldAmount(1001, 0.03), 30);
  });
});
