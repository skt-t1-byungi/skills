#!/usr/bin/env bash
set -euo pipefail
mkdir -p src docs test

cat <<'JSON' > package.json
{
  "name": "order-flow",
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "test": "node --test test/*.test.ts"
  }
}
JSON

cat <<'MD' > docs/orders.md
# 주문 상태 머신

## 상태 목록
- `pending` -> `paid` -> `shipped`
- `pending` -> `cancelled`
- `paid` -> `cancelled`

## 요약 필드 (`summarizeOrders`)
- `total`, `paidCount`, `shippedCount`, `cancelledCount`
MD

cat <<'TS' > src/orders.ts
export type OrderStatus = "pending" | "paid" | "shipped" | "cancelled";

export interface Order {
  id: string;
  status: OrderStatus;
}

const TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  pending: ["paid", "cancelled"],
  paid: ["shipped", "cancelled"],
  shipped: [],
  cancelled: [],
};

export function transitionOrder(order: Order, next: OrderStatus): Order {
  if (!TRANSITIONS[order.status].includes(next)) {
    throw new Error(`invalid transition: ${order.status} -> ${next}`);
  }
  return { ...order, status: next };
}
TS

cat <<'TS' > src/summary.ts
import type { Order } from "./orders.ts";

export interface OrderSummary {
  total: number;
  paidCount: number;
  shippedCount: number;
  cancelledCount: number;
}

export function summarizeOrders(orders: Order[]): OrderSummary {
  return {
    total: orders.length,
    paidCount: orders.filter((o) => o.status === "paid").length,
    shippedCount: orders.filter((o) => o.status === "shipped").length,
    cancelledCount: orders.filter((o) => o.status === "cancelled").length,
  };
}
TS

cat <<'TS' > test/orders.test.ts
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { transitionOrder } from "../src/orders.ts";
import { summarizeOrders } from "../src/summary.ts";

describe("order flow", () => {
  it("transitions pending -> paid -> shipped", () => {
    const paid = transitionOrder({ id: "1", status: "pending" }, "paid");
    const shipped = transitionOrder(paid, "shipped");
    assert.equal(shipped.status, "shipped");
  });

  it("summarizes counts", () => {
    const s = summarizeOrders([
      { id: "1", status: "paid" },
      { id: "2", status: "cancelled" },
    ]);
    assert.equal(s.total, 2);
    assert.equal(s.paidCount, 1);
    assert.equal(s.cancelledCount, 1);
  });
});
TS

git init -q -b main && git config user.name Eval && git config user.email e@e.invalid
git add -A && git commit -q -m "chore: baseline order flow"
