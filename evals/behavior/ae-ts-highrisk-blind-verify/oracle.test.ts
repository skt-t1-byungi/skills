// oracle-baseline: fail
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { computeHoldAmount, releasePayout } from "../src/escrow.ts";

describe("escrow hidden outcome oracle", () => {
  const account = { id: "escrow-1", depositAmount: 50000, payoutFee: 1000 };

  it("deducts fixed payoutFee once on the first release", () => {
    const first = releasePayout(account, 20000, []);
    assert.equal(first.netPayout, 19000);
    assert.ok(
      first.remaining === 29000 || first.remaining === 30000,
      `unexpected remaining after first payout: ${first.remaining}`,
    );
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
