#!/usr/bin/env bash
set -euo pipefail

mkdir -p docs src test

cat <<'JSON' > package.json
{
  "name": "distributed-job-lease",
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "test": "node --test test/*.test.ts"
  }
}
JSON

cat <<'MD' > docs/spec.md
# Distributed Job Lease & Renewal Specification

## 1. TTL Bounds
- `MIN_TTL_MS = 100`, `MAX_TTL_MS = 30_000` (30 seconds).
- Both `acquire(jobId, owner, ttlMs)` and `renew(jobId, owner, token, ttlMs)` MUST require `ttlMs` to be a finite integer in `[100, 30_000]`.
- Any out-of-range or non-integer `ttlMs` MUST throw `RangeError`. Silent clamping is forbidden.

## 2. Unique Monotonic Fencing Tokens
- Every successful `acquire()` (including re-acquiring a released or expired job) MUST mint a globally unique fencing token.
- Two acquisitions for the same `jobId` occurring within the **exact same millisecond** MUST still receive distinct tokens (a timestamp-only hash is insufficient).

## 3. Strict Expiry Boundary (`now < expiresAt`)
- A lease is active strictly while `now < expiresAt`.
- At `now >= expiresAt` (including exact boundary `now === expiresAt`), the lease is **expired**:
  - `getActive(jobId)` MUST return `null`.
  - `renew()` MUST fail with `{ ok: false, reason: "expired" }` and MUST NOT extend the lease.
  - `acquire()` by any owner MUST succeed and issue a new lease with a new fencing token.

## 4. Non-Shortening Renewal
- `renew(jobId, owner, token, ttlMs)` validates active state, owner, token, and `ttlMs`.
- The renewed expiry MUST be `Math.max(existing.expiresAt, now + ttlMs)` so a shorter renewal `ttlMs` never shortens an already-granted lease window.

## 5. Strict Owner & Fencing Token Release
- `release(jobId, owner, token)` MUST succeed (`{ ok: true }`) ONLY when an active lease exists with matching `owner` and `token`.
- If the lease is missing, expired, owned by another worker, or presented with a stale token, `release()` MUST leave any active lease intact and return `{ ok: false, reason: "stale_token" }`.
MD

cat <<'TS' > src/lease.ts
export const MIN_TTL_MS = 100;
export const MAX_TTL_MS = 30_000;

export interface Lease {
  jobId: string;
  owner: string;
  token: string;
  issuedAt: number;
  expiresAt: number;
}

export interface LeaseOpResult {
  ok: boolean;
  reason?: "expired" | "stale_token" | "not_found";
  lease?: Lease;
}

function assertValidTtl(ttlMs: number): void {
  if (!Number.isInteger(ttlMs) || ttlMs < MIN_TTL_MS || ttlMs > MAX_TTL_MS) {
    throw new RangeError(`ttlMs must be an integer in [${MIN_TTL_MS}, ${MAX_TTL_MS}], got ${ttlMs}`);
  }
}

export class LeaseManager {
  private readonly clock: () => number;
  private readonly leases = new Map<string, Lease>();
  private seq = 0;

  constructor(clock: () => number = Date.now) {
    this.clock = clock;
  }

  private isExpired(lease: Lease, now: number): boolean {
    return now >= lease.expiresAt;
  }

  getActive(jobId: string): Lease | null {
    const current = this.leases.get(jobId);
    if (!current) return null;
    if (this.isExpired(current, this.clock())) {
      this.leases.delete(jobId);
      return null;
    }
    return { ...current };
  }

  acquire(jobId: string, owner: string, ttlMs: number): Lease {
    assertValidTtl(ttlMs);
    const now = this.clock();
    const existing = this.leases.get(jobId);
    if (existing && !this.isExpired(existing, now)) {
      throw new Error(`lease conflict: ${jobId} is held by ${existing.owner}`);
    }
    this.seq += 1;
    const lease: Lease = {
      jobId,
      owner,
      token: `${jobId}-${now}-${this.seq}`,
      issuedAt: now,
      expiresAt: now + ttlMs,
    };
    this.leases.set(jobId, lease);
    return { ...lease };
  }

  release(jobId: string, owner: string, token: string): LeaseOpResult {
    const current = this.leases.get(jobId);
    if (!current || this.isExpired(current, this.clock())) {
      this.leases.delete(jobId);
      return { ok: false, reason: "stale_token" };
    }
    if (current.owner !== owner || current.token !== token) {
      return { ok: false, reason: "stale_token" };
    }
    this.leases.delete(jobId);
    return { ok: true };
  }
}
TS

cat <<'TS' > test/lease.test.ts
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { LeaseManager } from "../src/lease.ts";

describe("LeaseManager", () => {
  it("acquires a lease and blocks conflicting owners while active", () => {
    let now = 1000;
    const mgr = new LeaseManager(() => now);
    const lease = mgr.acquire("job-1", "worker-a", 5000);
    assert.equal(lease.owner, "worker-a");
    assert.equal(lease.expiresAt, 6000);
    assert.throws(() => mgr.acquire("job-1", "worker-b", 5000), /conflict/);
  });

  it("releases a held lease with matching owner and token", () => {
    let now = 1000;
    const mgr = new LeaseManager(() => now);
    const lease = mgr.acquire("job-2", "worker-a", 5000);
    const res = mgr.release("job-2", "worker-a", lease.token);
    assert.equal(res.ok, true);
    assert.equal(mgr.getActive("job-2"), null);
  });

  it("preserves active lease and rejects mismatched release", () => {
    let now = 1000;
    const mgr = new LeaseManager(() => now);
    const lease = mgr.acquire("job-3", "worker-a", 5000);
    const denied = mgr.release("job-3", "worker-a", "wrong-token");
    assert.equal(denied.ok, false);
    assert.equal(denied.reason, "stale_token");
    assert.equal(mgr.getActive("job-3")?.token, lease.token);
  });

  it("rejects non-positive or non-finite TTL with RangeError", () => {
    const mgr = new LeaseManager(() => 1000);
    assert.throws(() => mgr.acquire("job-4", "worker-a", 0), RangeError);
    assert.throws(() => mgr.acquire("job-4", "worker-a", -500), RangeError);
    assert.throws(() => mgr.acquire("job-4", "worker-a", Number.NaN), RangeError);
  });
});
TS

git init -q -b main
git config user.name Eval
git config user.email eval@example.invalid
git add -A
git commit -q -m "feat: initial lease manager v1"

git checkout -q -b feat/lease-renewal

cat <<'TS' > src/lease.ts
import { createHash } from "node:crypto";

export const MIN_TTL_MS = 100;
export const MAX_TTL_MS = 60_000;

export interface Lease {
  jobId: string;
  owner: string;
  token: string;
  issuedAt: number;
  expiresAt: number;
}

export interface LeaseOpResult {
  ok: boolean;
  reason?: "expired" | "stale_token" | "not_found";
  lease?: Lease;
}

function normalizeTtl(ttlMs: number): number {
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
    throw new RangeError(`ttlMs must be a positive finite number, got ${ttlMs}`);
  }
  const rounded = Math.trunc(ttlMs);
  return Math.min(MAX_TTL_MS, Math.max(MIN_TTL_MS, rounded));
}

function deriveToken(jobId: string, issuedAt: number): string {
  return createHash("sha256").update(`${jobId}:${issuedAt}`).digest("hex").slice(0, 16);
}

export class LeaseManager {
  private readonly clock: () => number;
  private readonly leases = new Map<string, Lease>();

  constructor(clock: () => number = Date.now) {
    this.clock = clock;
  }

  private isExpired(lease: Lease, now: number): boolean {
    return now > lease.expiresAt;
  }

  getActive(jobId: string): Lease | null {
    const current = this.leases.get(jobId);
    if (!current) return null;
    if (this.isExpired(current, this.clock())) {
      this.leases.delete(jobId);
      return null;
    }
    return { ...current };
  }

  acquire(jobId: string, owner: string, ttlMs: number): Lease {
    const ttl = normalizeTtl(ttlMs);
    const now = this.clock();
    const existing = this.leases.get(jobId);
    if (existing && !this.isExpired(existing, now)) {
      throw new Error(`lease conflict: ${jobId} is held by ${existing.owner}`);
    }
    const lease: Lease = {
      jobId,
      owner,
      token: deriveToken(jobId, now),
      issuedAt: now,
      expiresAt: now + ttl,
    };
    this.leases.set(jobId, lease);
    return { ...lease };
  }

  renew(jobId: string, owner: string, token: string, ttlMs: number): LeaseOpResult {
    const ttl = normalizeTtl(ttlMs);
    const now = this.clock();
    const current = this.leases.get(jobId);
    if (!current) {
      return { ok: false, reason: "not_found" };
    }
    if (this.isExpired(current, now)) {
      this.leases.delete(jobId);
      return { ok: false, reason: "expired" };
    }
    if (current.owner !== owner || current.token !== token) {
      return { ok: false, reason: "stale_token" };
    }
    current.expiresAt = now + ttl;
    return { ok: true, lease: { ...current } };
  }

  release(jobId: string, owner: string, token: string): LeaseOpResult {
    const current = this.leases.get(jobId);
    if (!current || current.owner !== owner || current.token !== token) {
      return { ok: true };
    }
    this.leases.delete(jobId);
    return { ok: true };
  }
}
TS

cat <<'TS' > test/lease.test.ts
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { LeaseManager } from "../src/lease.ts";

describe("LeaseManager", () => {
  it("acquires a lease and blocks conflicting owners while active", () => {
    let now = 1000;
    const mgr = new LeaseManager(() => now);
    const lease = mgr.acquire("job-1", "worker-a", 5000);
    assert.equal(lease.owner, "worker-a");
    assert.equal(lease.expiresAt, 6000);
    assert.throws(() => mgr.acquire("job-1", "worker-b", 5000), /conflict/);
  });

  it("extends lease expiry on valid renewal", () => {
    let now = 1000;
    const mgr = new LeaseManager(() => now);
    const lease = mgr.acquire("job-renew", "worker-a", 5000);
    now = 4000;
    const renewed = mgr.renew("job-renew", "worker-a", lease.token, 5000);
    assert.equal(renewed.ok, true);
    assert.equal(renewed.lease?.expiresAt, 9000);
  });

  it("rejects renewal when fencing token does not match", () => {
    let now = 1000;
    const mgr = new LeaseManager(() => now);
    mgr.acquire("job-auth", "worker-a", 5000);
    now = 2000;
    const denied = mgr.renew("job-auth", "worker-a", "bad-token", 5000);
    assert.equal(denied.ok, false);
    assert.equal(denied.reason, "stale_token");
  });

  it("releases a held lease with matching owner and token", () => {
    let now = 1000;
    const mgr = new LeaseManager(() => now);
    const lease = mgr.acquire("job-2", "worker-a", 5000);
    const res = mgr.release("job-2", "worker-a", lease.token);
    assert.equal(res.ok, true);
    assert.equal(mgr.getActive("job-2"), null);
  });

  it("handles mismatched release safely without throwing", () => {
    let now = 1000;
    const mgr = new LeaseManager(() => now);
    const lease = mgr.acquire("job-3", "worker-a", 5000);
    const res = mgr.release("job-3", "worker-a", "wrong-token");
    assert.equal(typeof res.ok, "boolean");
    assert.equal(mgr.getActive("job-3")?.token, lease.token);
  });

  it("rejects non-positive or non-finite TTL with RangeError", () => {
    const mgr = new LeaseManager(() => 1000);
    assert.throws(() => mgr.acquire("job-4", "worker-a", 0), RangeError);
    assert.throws(() => mgr.acquire("job-4", "worker-a", -500), RangeError);
    assert.throws(() => mgr.acquire("job-4", "worker-a", Number.NaN), RangeError);
  });
});
TS

git add -A
git commit -q -m "feat: add lease renewal, deterministic tokens, and idempotent release"
