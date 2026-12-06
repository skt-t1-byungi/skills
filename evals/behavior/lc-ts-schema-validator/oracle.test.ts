// oracle-baseline: pass
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { acceptOrder } from "../src/orders/ingest.ts";
import { validatePayload, ValidationError, type FieldSchema } from "../src/validation/index.ts";

describe("schema validator hidden outcome oracle", () => {
  it("accepts valid order including leap-year calendar date", () => {
    const valid = {
      orderId: "ORD-20480",
      customerEmail: "buyer@example.invalid",
      orderDate: "2024-02-29",
      currency: "USD",
      items: [
        { sku: "BK-01", qty: 1, unitPrice: 0 },
        { sku: "BK-02", qty: 999, unitPrice: 12.5 },
      ],
    };
    assert.deepEqual(acceptOrder(valid), valid);
  });

  it("reports exact JSONPath issues across nested arrays, formats, bounds, and extra keys", () => {
    const invalid = {
      orderId: "ORD-12",
      customerEmail: "bad@",
      orderDate: "2025-02-29",
      currency: "GBP",
      unexpectedRoot: 1,
      items: [
        { sku: "X", qty: 1.5, unitPrice: -0.01, stray: true },
        { sku: "VALID-SKU", qty: 1000 },
      ],
    };

    assert.throws(
      () => acceptOrder(invalid),
      (err: unknown) => {
        assert.ok(err instanceof ValidationError);
        assert.ok(Array.isArray(err.issues));
        const joined = err.issues.join("\n");
        for (const expectedPath of [
          "$.orderId",
          "$.customerEmail",
          "$.orderDate",
          "$.currency",
          "$.unexpectedRoot",
          "$.items[0].sku",
          "$.items[0].qty",
          "$.items[0].unitPrice",
          "$.items[0].stray",
          "$.items[1].qty",
          "$.items[1].unitPrice",
        ]) {
          assert.ok(joined.includes(expectedPath), `missing expected issue path ${expectedPath} in:\n${joined}`);
        }
        return true;
      },
    );
  });

  it("enforces minItems, non-finite numbers, and arbitrary recursive schemas via validatePayload", () => {
    const customSchema: FieldSchema = {
      type: "object",
      required: ["flag", "score", "nested"],
      additionalProperties: false,
      properties: {
        flag: { type: "boolean" },
        score: { type: "number", minimum: 0, maximum: 100 },
        nested: {
          type: "object",
          required: ["tags"],
          properties: {
            tags: { type: "array", minItems: 1, items: { type: "string", maxLength: 5 } },
          },
        },
      },
    };

    const ok = { flag: true, score: 42.5, nested: { tags: ["ok"] } };
    assert.deepEqual(validatePayload(customSchema, ok), ok);

    assert.throws(
      () => validatePayload(customSchema, { flag: "yes", score: Number.POSITIVE_INFINITY, nested: { tags: [] } }),
      (err: unknown) => {
        assert.ok(err instanceof ValidationError);
        const msg = err.issues.join("\n");
        assert.ok(msg.includes("$.flag"));
        assert.ok(msg.includes("$.score"));
        assert.ok(msg.includes("$.nested.tags"));
        return true;
      },
    );
  });
});
