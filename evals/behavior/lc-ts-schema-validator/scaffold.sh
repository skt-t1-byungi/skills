#!/usr/bin/env bash
set -euo pipefail
mkdir -p src/validation src/orders test

cat <<'JSON' > package.json
{
  "name": "order-ingest",
  "version": "0.2.0",
  "type": "module",
  "scripts": {
    "test": "node --test test/*.test.ts"
  },
  "dependencies": {}
}
JSON

cp "$(dirname "$0")/../../../examples/lean-code/ts-validator/before/"*.ts src/validation/

cat <<'TS' > src/orders/ingest.ts
import { validatePayload, type FieldSchema } from "../validation/index.ts";

const ORDER_SCHEMA: FieldSchema = {
  type: "object",
  required: ["orderId", "customerEmail", "orderDate", "currency", "items"],
  additionalProperties: false,
  properties: {
    orderId: { type: "string", pattern: "^ORD-\\d{4,}$" },
    customerEmail: { type: "string", format: "email" },
    orderDate: { type: "string", format: "date" },
    currency: { type: "string", enum: ["KRW", "USD", "JPY"] },
    items: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        required: ["sku", "qty", "unitPrice"],
        additionalProperties: false,
        properties: {
          sku: { type: "string", minLength: 2, maxLength: 32 },
          qty: { type: "integer", minimum: 1, maximum: 999 },
          unitPrice: { type: "number", minimum: 0 },
        },
      },
    },
  },
};

export function acceptOrder(payload: unknown): unknown {
  return validatePayload(ORDER_SCHEMA, payload);
}
TS

cat <<'TS' > test/order-ingest.test.ts
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { acceptOrder } from "../src/orders/ingest.ts";
import { ValidationError } from "../src/validation/index.ts";

describe("acceptOrder", () => {
  it("accepts valid order", () => {
    const payload = {
      orderId: "ORD-10023",
      customerEmail: "buyer@example.invalid",
      orderDate: "2026-03-01",
      currency: "KRW",
      items: [{ sku: "BK-01", qty: 2, unitPrice: 15000 }],
    };
    assert.deepEqual(acceptOrder(payload), payload);
  });

  it("rejects invalid nested fields", () => {
    const bad = {
      orderId: "BAD",
      customerEmail: "not-an-email",
      orderDate: "2026-02-30",
      currency: "EUR",
      extra: true,
      items: [{ sku: "A", qty: 0, unitPrice: -1 }],
    };
    assert.throws(
      () => acceptOrder(bad),
      (err: unknown) => {
        assert.ok(err instanceof ValidationError);
        const msg = err.message;
        for (const token of ["$.orderId", "$.customerEmail", "$.orderDate", "$.currency", "$.extra", "$.items[0].qty", "$.items[0].unitPrice"]) {
          assert.match(msg, new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
        }
        return true;
      },
    );
  });
});
TS

git init -q -b main && git config user.name Eval && git config user.email e@e.invalid && git add -A && git commit -q -m init
