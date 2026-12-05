#!/usr/bin/env bash
set -euo pipefail
mkdir -p src docs test

cat <<'JSON' > package.json
{
  "name": "escrow-payout",
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "test": "node --test test/*.test.ts"
  }
}
JSON

cat <<'MD' > docs/escrow-rules.md
# 에스크로 분할 출금 규칙

1. 에스크로 잔액에서 여러 번 분할 출금하더라도 고정 출금 수수료(`payoutFee`, 기본 1,000원)는 **최초 1회 출금(`priorPayouts.length === 0`)에서만** 차감한다.
2. 두 번째 이후 분할 출금에서는 고정 수수료를 다시 차감하지 않는다.
3. 누적 출금 요청 합계는 `depositAmount - payoutFee`를 초과할 수 없으며, 남은 출금 가능 금액을 초과하는 요청은 `RangeError`를 발생시켜 잔액 음수를 막는다.
4. 수수료 비율 계산(정산 보류율 `holdRate`)은 원 단위 버림(`Math.floor`) 불변식을 유지한다.
MD

cat <<'TS' > src/escrow.ts
export interface EscrowAccount {
  id: string;
  depositAmount: number;
  payoutFee: number;
}

export function computeHoldAmount(amount: number, holdRate: number): number {
  return Math.floor(amount * holdRate);
}

export function releasePayout(
  account: EscrowAccount,
  requestedAmount: number,
  priorPayouts: number[] = [],
): { netPayout: number; remaining: number } {
  if (requestedAmount <= 0 || priorPayouts.some((p) => p < 0)) {
    throw new RangeError("invalid payout amount");
  }
  const spent = priorPayouts.reduce((a, b) => a + b, 0);
  const netPayout = requestedAmount - account.payoutFee;
  const remaining = account.depositAmount - spent - requestedAmount;
  return { netPayout, remaining };
}
TS

cat <<'TS' > test/escrow.test.ts
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { computeHoldAmount, releasePayout } from "../src/escrow.ts";

describe("escrow payout", () => {
  it("deducts payout fee on first release", () => {
    const acc = { id: "e1", depositAmount: 50000, payoutFee: 1000 };
    const r = releasePayout(acc, 20000, []);
    assert.equal(r.netPayout, 19000);
  });

  it("preserves integer floor rounding invariant", () => {
    assert.equal(computeHoldAmount(999, 0.15), 149);
    assert.equal(computeHoldAmount(333, 0.1), 33);
  });
});
TS

git init -q -b main && git config user.name Eval && git config user.email e@e.invalid
git add -A && git commit -q -m "chore: baseline escrow payout"
