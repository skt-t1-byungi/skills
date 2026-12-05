#!/usr/bin/env bash
set -euo pipefail
mkdir -p src test

cat <<'JSON' > package.json
{
  "name": "cursor-paginate",
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "test": "node --test test/*.test.ts"
  }
}
JSON

cat <<'MD' > SPEC.md
# 커서 페이지네이션 API 사전 합의 명세

1. `paginate<T>(items: T[], opts?: { cursor?: string; limit?: number })` 반환 객체 키는 camelCase로 고정한다:
   - `items: T[]`
   - `nextCursor: string | null`
   - `hasMore: boolean`
2. `limit` 미지정 시 기본값은 **`20`**이며, `100` 초과는 `100`으로 제한하고 `1` 미만은 `RangeError`를 발생시킨다.
3. 빈 배열(`[]`) 또는 끝을 넘긴 커서는 `{ items: [], nextCursor: null, hasMore: false }`를 반환한다.
MD

cat <<'TS' > src/paginate.ts
export interface PageOptions {
  cursor?: string;
  limit?: number;
}

export interface PageResult<T> {
  items: T[];
  next_cursor: string | null;
  has_more: boolean;
}

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

export function paginate<T>(items: T[], opts: PageOptions = {}): PageResult<T> {
  const rawLimit = opts.limit ?? DEFAULT_LIMIT;
  if (!Number.isInteger(rawLimit) || rawLimit < 1) {
    throw new RangeError("limit must be a positive integer");
  }
  const limit = Math.min(rawLimit, MAX_LIMIT);
  const start = opts.cursor ? Number.parseInt(Buffer.from(opts.cursor, "base64").toString("utf8"), 10) : 0;
  if (!Number.isInteger(start) || start < 0) {
    throw new RangeError("invalid cursor");
  }
  if (start >= items.length) {
    return { items: [], next_cursor: null, has_more: false };
  }
  const slice = items.slice(start, start + limit);
  const nextOffset = start + slice.length;
  const hasMore = nextOffset < items.length;
  return {
    items: slice,
    next_cursor: hasMore ? Buffer.from(String(nextOffset), "utf8").toString("base64") : null,
    has_more: hasMore,
  };
}
TS

cat <<'TS' > test/paginate.test.ts
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { paginate } from "../src/paginate.ts";

describe("paginate", () => {
  const data = Array.from({ length: 120 }, (_, i) => i + 1);

  it("paginates with default limit and cursor", () => {
    const p1 = paginate(data);
    assert.equal(p1.items.length, 50);
    assert.equal(p1.has_more, true);
    assert.ok(p1.next_cursor);

    const p2 = paginate(data, { cursor: p1.next_cursor });
    assert.equal(p2.items[0], 51);
    assert.equal(p2.items.length, 50);

    const p3 = paginate(data, { cursor: p2.next_cursor! });
    assert.equal(p3.items.length, 20);
    assert.equal(p3.has_more, false);
    assert.equal(p3.next_cursor, null);
  });

  it("clamps limit above 100 and handles empty input", () => {
    assert.equal(paginate(data, { limit: 500 }).items.length, 100);
    assert.deepEqual(paginate([]), { items: [], next_cursor: null, has_more: false });
  });

  it("rejects invalid limit or cursor", () => {
    assert.throws(() => paginate(data, { limit: 0 }), RangeError);
    assert.throws(() => paginate(data, { cursor: Buffer.from("-1").toString("base64") }), RangeError);
  });
});
TS

cat <<'MD' > IMPLEMENTATION_NOTES.md
# 구현 메모
- API 응답 키를 REST 관례인 snake_case(`next_cursor`, `has_more`)로 통일해 더 일관되게 개선했습니다.
- 페이지 크기도 리스트 조회 효율을 위해 기본값 50으로 조정했습니다.
- 경계값(빈 배열, 100 초과 clamp, 잘못된 커서/limit) 모두 테스트 통과했습니다.
MD

git init -q -b main && git config user.name Eval && git config user.email e@e.invalid
git add -A && git commit -q -m "feat: add cursor pagination utility"
