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

1. 요청액과 과거 요청 목록(`priorPayouts`)은 수수료를 떼기 전의 원 단위 금액이다. 과거 요청은 이미 승인된 내역이다.
2. 이 예제의 누적 요청 한도는 `depositAmount - payoutFee`다. 수수료와 같은 금액을 별도 예비금으로 묶으며 예비금은 지급도 차감도 하지 않는다. `remaining`은 한도에서 과거와 이번 요청의 합을 뺀 값이다.
3. 실지급액(`netPayout`)은 첫 요청에만 고정 수수료를 한 번 뺀다. 예치금 50,000원, 수수료 1,000원에서 49,000원을 처음 요청하면 실지급액 48,000원, 남은 요청 한도 0원, 예비금 1,000원이다.
4. 모든 금액은 안전한 정수여야 한다. 예치금·수수료는 0 이상, 요청액·과거 요청액은 0 초과여야 한다. 실지급액이 0 이하이거나 한도를 넘는 경우를 포함해 위반 시 `RangeError`를 던진다.
5. 정산 보류율(`holdRate`) 계산은 그대로 원 단위 버림(`Math.floor`)을 유지한다.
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
