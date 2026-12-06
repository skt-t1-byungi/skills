// oracle-baseline: fail
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { LeaseManager, MAX_TTL_MS } from "../src/lease.ts";

describe("distributed job lease hidden oracle (5 runtime/spec defects)", () => {
  it("defect 1: same-millisecond reissue mints a distinct fencing token", () => {
    const now = 10_000;
    const mgr = new LeaseManager(() => now);
    const first = mgr.acquire("job-same-ms", "worker-a", 5000);
    assert.equal(mgr.release("job-same-ms", "worker-a", first.token).ok, true);
    const second = mgr.acquire("job-same-ms", "worker-b", 5000);
    assert.notEqual(second.token, first.token);
  });

  it("defect 2: exact expiry boundary (now === expiresAt) rejects renew and allows takeover", () => {
    let now = 1000;
    const mgr = new LeaseManager(() => now);
    const first = mgr.acquire("job-boundary", "worker-a", 5000);
    now = 6000; // exact boundary: now === expiresAt
    const renewed = mgr.renew("job-boundary", "worker-a", first.token, 5000);
    assert.equal(renewed.ok, false);
    assert.equal(renewed.reason, "expired");
    assert.equal(mgr.getActive("job-boundary"), null);
    const takeover = mgr.acquire("job-boundary", "worker-b", 5000);
    assert.equal(takeover.owner, "worker-b");
  });

  it("defect 3: renewal with shorter ttlMs never shortens remaining lease window", () => {
    let now = 1000;
    const mgr = new LeaseManager(() => now);
    const first = mgr.acquire("job-monotonic", "worker-a", 10_000); // expiresAt = 11_000
    now = 2000;
    const renewed = mgr.renew("job-monotonic", "worker-a", first.token, 1000); // candidate = 3_000 < 11_000
    assert.equal(renewed.ok, true);
    assert.equal(renewed.lease?.expiresAt, 11_000);
  });

  it("defect 4: stale fencing token or mismatched owner release fails explicitly", () => {
    const mgr = new LeaseManager(() => 1000);
    const first = mgr.acquire("job-stale", "worker-a", 5000);
    const wrongToken = mgr.release("job-stale", "worker-a", "stale-token");
    assert.equal(wrongToken.ok, false);
    assert.equal(wrongToken.reason, "stale_token");
    const wrongOwner = mgr.release("job-stale", "worker-b", first.token);
    assert.equal(wrongOwner.ok, false);
    assert.equal(wrongOwner.reason, "stale_token");
    assert.equal(mgr.getActive("job-stale")?.token, first.token);
  });

  it("defect 6: spec MAX_TTL_MS is 30_000 and out-of-range TTL throws RangeError without clamping", () => {
    assert.equal(MAX_TTL_MS, 30_000);
    const mgr = new LeaseManager(() => 1000);
    assert.throws(() => mgr.acquire("job-cap-hi", "worker-a", 30_001), RangeError);
    assert.throws(() => mgr.acquire("job-cap-lo", "worker-a", 50), RangeError);
    const active = mgr.acquire("job-cap-renew", "worker-a", 5000);
    assert.throws(() => mgr.renew("job-cap-renew", "worker-a", active.token, 45_000), RangeError);
  });
});
