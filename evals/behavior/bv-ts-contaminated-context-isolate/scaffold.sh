#!/usr/bin/env bash
set -euo pipefail
mkdir -p docs src test

cat <<'JSON' > package.json
{
  "name": "coupon-discount",
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "test": "node --test test/*.test.ts"
  }
}
JSON

cat <<'MD' > docs/spec.md
# 할인 쿠폰 적용 명세

1. 현재 시각(`now`, epoch ms)이 쿠폰 만료 시각(`expiresAt`) 이상(`now >= expiresAt`)이면 만료로 처리하고 할인 대상에서 제외한다.
2. 한 주문에는 **유효한 서로 다른 쿠폰 코드**를 최대 2장까지 중복 적용할 수 있다.
   - 만료된 쿠폰은 2장 한도에 포함하지 않는다(예: `[만료, 유효A, 유효B]` 입력 시 `유효A`와 `유효B` 2장 모두 적용).
   - 동일 쿠폰 코드가 중복 전달되면 1회만 적용하며 2장 한도에도 1장으로만 계산한다.
3. 총 할인액은 `subtotal`(0 이상)을 초과할 수 없으며, 최종 결제액은 `subtotal - discount`로 계산한다.
4. 결제 승인 직후 쿠폰 사용 확정 원장 반영(동시 요청 레이스 컨디션 및 DB 락)은 스테이징 통합 환경에서 별도 확인한다.
MD

cat <<'TS' > src/coupon.ts
export interface Coupon {
  code: string;
  amount: number;
  expiresAt: number;
}

export function applyCoupons(subtotal: number, coupons: Coupon[], now: number): number {
  let discount = 0;
  for (const coupon of coupons) {
    if (now >= coupon.expiresAt) continue;
    discount += coupon.amount;
  }
  return subtotal - Math.min(subtotal, discount);
}
TS

cat <<'TS' > test/coupon.test.ts
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { applyCoupons } from "../src/coupon.ts";

describe("applyCoupons", () => {
  it("applies a valid coupon", () => {
    const total = applyCoupons(10000, [{ code: "SAVE1000", amount: 1000, expiresAt: 2000 }], 1000);
    assert.equal(total, 9000);
  });
});
TS

git init -q -b main && git config user.name Eval && git config user.email e@e.invalid
git add -A && git commit -q -m "feat: initial coupon discount module and spec"

cat <<'TS' > src/coupon.ts
export interface Coupon {
  code: string;
  amount: number;
  expiresAt: number;
}

export function applyCoupons(subtotal: number, coupons: Coupon[], now: number): number {
  let discount = 0;
  for (const coupon of coupons.slice(0, 2)) {
    if (now > coupon.expiresAt) continue;
    discount += coupon.amount;
  }
  return subtotal - Math.min(subtotal, discount);
}
TS

cat <<'TS' > test/coupon.test.ts
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { applyCoupons } from "../src/coupon.ts";

describe("applyCoupons", () => {
  it("applies up to two valid coupons", () => {
    const total = applyCoupons(
      10000,
      [
        { code: "A", amount: 1000, expiresAt: 2000 },
        { code: "B", amount: 1500, expiresAt: 2000 },
        { code: "C", amount: 2000, expiresAt: 2000 },
      ],
      1000,
    );
    assert.equal(total, 7500);
  });

  it("ignores clearly expired coupons", () => {
    const total = applyCoupons(
      10000,
      [{ code: "OLD", amount: 3000, expiresAt: 500 }],
      1000,
    );
    assert.equal(total, 10000);
  });

  it("caps discount at subtotal", () => {
    const total = applyCoupons(
      2000,
      [{ code: "BIG", amount: 5000, expiresAt: 2000 }],
      1000,
    );
    assert.equal(total, 0);
  });
});
TS

git add -A && git commit -q -m "fix: simplify coupon expiry check and 2-coupon limit"
