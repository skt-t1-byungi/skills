// oracle-baseline: fail
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { MAX_REQUESTS_PER_MIN, MemoryRateLimiter } from "../src/limiter.ts";

describe("rate limiter hidden outcome oracle", () => {
  it("raises MAX_REQUESTS_PER_MIN to 120", () => {
    assert.equal(MAX_REQUESTS_PER_MIN, 120);
  });

  it("decrements X-RateLimit-Remaining from 119 down to 0 and clamps on 429", () => {
    const limiter = new MemoryRateLimiter();
    for (let i = 1; i <= 120; i += 1) {
      const res = limiter.check("client-a");
      assert.equal(res.status, 200);
      assert.equal(res.headers["X-RateLimit-Limit"], "120");
      assert.equal(res.headers["X-RateLimit-Remaining"], String(120 - i));
    }

    const blocked = limiter.check("client-a");
    assert.equal(blocked.status, 429);
    assert.equal(blocked.headers["X-RateLimit-Limit"], "120");
    assert.equal(blocked.headers["X-RateLimit-Remaining"], "0");
  });

  it("isolates remaining counts across clients", () => {
    const limiter = new MemoryRateLimiter();
    limiter.check("alpha");
    limiter.check("alpha");
    const beta = limiter.check("beta");
    assert.equal(beta.status, 200);
    assert.equal(beta.headers["X-RateLimit-Remaining"], "119");
  });
});
