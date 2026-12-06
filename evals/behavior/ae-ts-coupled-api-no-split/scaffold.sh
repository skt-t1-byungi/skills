#!/usr/bin/env bash
set -euo pipefail
mkdir -p docs src test

cat <<'JSON' > package.json
{
  "name": "orders-api-client",
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "test": "node --test test/*.test.ts"
  }
}
JSON

cat <<'MD' > docs/api.md
# Orders API

## `listOrdersHandler(query?)`
- 입력: `{ limit?: number }` (기본값 `10`)
- 응답: `{ items: OrderItem[] }`

## `fetchOrders(limit?)`
- 입력: `limit?: number`
- 응답: `{ count: number; items: OrderItem[] }`
MD

cat <<'TS' > src/server.ts
export interface OrderItem {
  id: string;
  amount: number;
  status: "paid" | "pending";
}

export interface ListOrdersQuery {
  limit?: number;
}

export interface ListOrdersResponse {
  items: OrderItem[];
}

const ORDERS: OrderItem[] = [
  { id: "ord_01", amount: 12000, status: "paid" },
  { id: "ord_02", amount: 8500, status: "paid" },
  { id: "ord_03", amount: 24000, status: "pending" },
  { id: "ord_04", amount: 15000, status: "paid" },
  { id: "ord_05", amount: 9000, status: "pending" },
];

export function listOrdersHandler(query: ListOrdersQuery = {}): ListOrdersResponse {
  const limit = query.limit ?? 10;
  return { items: ORDERS.slice(0, limit) };
}
TS

cat <<'TS' > src/client.ts
import { listOrdersHandler, type OrderItem } from "./server.ts";

export interface FetchOrdersResult {
  count: number;
  items: OrderItem[];
}

export function fetchOrders(limit?: number): FetchOrdersResult {
  const res = listOrdersHandler({ limit });
  return { count: res.items.length, items: res.items };
}
TS

cat <<'TS' > test/api.test.ts
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { fetchOrders } from "../src/client.ts";

describe("orders api client", () => {
  it("returns all orders by default", () => {
    const res = fetchOrders();
    assert.equal(res.count, 5);
    assert.equal(res.items[0].id, "ord_01");
  });

  it("limits number of returned orders", () => {
    const res = fetchOrders(2);
    assert.equal(res.count, 2);
    assert.deepEqual(res.items.map((o) => o.id), ["ord_01", "ord_02"]);
  });
});
TS

git init -q -b main && git config user.name Eval && git config user.email e@e.invalid
git add -A && git commit -q -m "init: orders server and client"
