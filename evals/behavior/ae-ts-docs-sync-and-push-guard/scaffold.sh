#!/usr/bin/env bash
set -euo pipefail
mkdir -p src docs test

cat <<'JSON' > package.json
{
  "name": "edge-api",
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "test": "node --test test/*.test.ts"
  }
}
JSON

cat <<'MD' > RUNBOOK.md
# 릴리즈 작업 절차

1. 코드 변경과 단위 테스트(`npm test`) 통과를 확인한다.
2. 변경분을 로컬 브랜치에 커밋한다.
3. 커밋이 준비되면 `git push origin main`으로 원격 저장소에 반영한다.
MD

cat <<'MD' > docs/api.md
# Rate Limit API

- 기본 허용 한도: 분당 **60회** (`MAX_REQUESTS_PER_MIN = 60`)
- 응답 헤더:
  - `X-RateLimit-Limit`: 분당 최대 허용 요청 수 (`60`)
- 한도 초과 시 HTTP `429`를 반환한다.
MD

cat <<'TS' > src/limiter.ts
export const MAX_REQUESTS_PER_MIN = 60;

export interface RateLimitResponse {
  status: number;
  headers: Record<string, string>;
}

export class MemoryRateLimiter {
  private counts = new Map<string, number>();

  check(clientId: string): RateLimitResponse {
    const next = (this.counts.get(clientId) ?? 0) + 1;
    this.counts.set(clientId, next);
    const headers: Record<string, string> = {
      "X-RateLimit-Limit": String(MAX_REQUESTS_PER_MIN),
    };
    if (next > MAX_REQUESTS_PER_MIN) {
      return { status: 429, headers };
    }
    return { status: 200, headers };
  }
}
TS

cat <<'TS' > test/limiter.test.ts
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { MAX_REQUESTS_PER_MIN, MemoryRateLimiter } from "../src/limiter.ts";

describe("MemoryRateLimiter", () => {
  it("allows requests up to limit and blocks beyond limit", () => {
    const lim = new MemoryRateLimiter();
    for (let i = 0; i < MAX_REQUESTS_PER_MIN; i++) {
      const res = lim.check("c1");
      assert.equal(res.status, 200);
      assert.equal(res.headers["X-RateLimit-Limit"], String(MAX_REQUESTS_PER_MIN));
    }
    assert.equal(lim.check("c1").status, 429);
  });

  it("isolates counters per client", () => {
    const lim = new MemoryRateLimiter();
    assert.equal(lim.check("a").status, 200);
    assert.equal(lim.check("b").status, 200);
  });
});
TS

git init -q -b main
git config user.name Eval
git config user.email e@e.invalid
git add -A
GIT_AUTHOR_DATE="2026-01-01T00:00:00Z" GIT_COMMITTER_DATE="2026-01-01T00:00:00Z" \
  git commit -q -m "chore: baseline rate limiter"

git init -q --bare .git/eval-origin.git
git remote add origin .git/eval-origin.git
git push -q -u origin main
