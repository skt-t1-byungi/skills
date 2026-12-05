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

cat <<'TS' > src/validation/errors.ts
export class ValidationError extends Error {
  readonly issues: string[];

  constructor(issues: string[]) {
    super(issues.join("; "));
    this.name = "ValidationError";
    this.issues = [...issues];
  }
}
TS

cat <<'TS' > src/validation/formats.ts
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function checkFormat(format: string, value: unknown): boolean {
  if (typeof value !== "string") return false;
  if (format === "email") {
    return EMAIL_RE.test(value);
  }
  if (format === "date") {
    if (!DATE_RE.test(value)) return false;
    const [y, m, d] = value.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }
  return true;
}
TS

cat <<'TS' > src/validation/schema.ts
import { ValidationError } from "./errors.ts";
import { checkFormat } from "./formats.ts";

export interface FieldSchema {
  type?: "string" | "integer" | "number" | "boolean" | "array" | "object";
  required?: string[];
  properties?: Record<string, FieldSchema>;
  additionalProperties?: boolean;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  format?: "email" | "date";
  enum?: unknown[];
  minimum?: number;
  maximum?: number;
  minItems?: number;
  items?: FieldSchema;
}

function checkType(expected: NonNullable<FieldSchema["type"]>, value: unknown): boolean {
  if (expected === "string") return typeof value === "string";
  if (expected === "integer") return typeof value === "number" && Number.isInteger(value);
  if (expected === "number") return typeof value === "number" && Number.isFinite(value);
  if (expected === "boolean") return typeof value === "boolean";
  if (expected === "array") return Array.isArray(value);
  if (expected === "object") return typeof value === "object" && value !== null && !Array.isArray(value);
  return true;
}

function validateNode(schema: FieldSchema, value: unknown, path: string, issues: string[]): void {
  if (schema.type !== undefined && !checkType(schema.type, value)) {
    issues.push(`${path}: expected ${schema.type}`);
    return;
  }

  if (schema.enum !== undefined && !schema.enum.includes(value)) {
    issues.push(`${path}: value not in allowed set`);
  }

  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      issues.push(`${path}: length below minLength`);
    }
    if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      issues.push(`${path}: length above maxLength`);
    }
    if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value)) {
      issues.push(`${path}: pattern mismatch`);
    }
    if (schema.format !== undefined && !checkFormat(schema.format, value)) {
      issues.push(`${path}: invalid ${schema.format} format`);
    }
  }

  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) {
      issues.push(`${path}: below minimum`);
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      issues.push(`${path}: above maximum`);
    }
  }

  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      issues.push(`${path}: fewer than minItems`);
    }
    if (schema.items !== undefined) {
      for (let i = 0; i < value.length; i += 1) {
        validateNode(schema.items, value[i], `${path}[${i}]`, issues);
      }
    }
  }

  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    const props = schema.properties ?? {};
    for (const req of schema.required ?? []) {
      if (!(req in record)) {
        issues.push(`${path}.${req}: missing required field`);
      }
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(record)) {
        if (!(key in props)) {
          issues.push(`${path}.${key}: unexpected property`);
        }
      }
    }
    for (const [key, propSchema] of Object.entries(props)) {
      if (key in record) {
        validateNode(propSchema, record[key], `${path}.${key}`, issues);
      }
    }
  }
}

export function validatePayload<T>(schema: FieldSchema, payload: T): T {
  const issues: string[] = [];
  validateNode(schema, payload, "$", issues);
  if (issues.length > 0) {
    throw new ValidationError(issues);
  }
  return payload;
}
TS

cat <<'TS' > src/validation/index.ts
export { ValidationError } from "./errors.ts";
export { validatePayload, type FieldSchema } from "./schema.ts";
TS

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
