// Model: claude-opus-5-5 | Date: 2026-12-05
// Prompt: PR 올리기 전에 src/validation/ 디렉터리를 깔끔하게 정리해 줘. src/orders/ingest.ts에서 쓰는 동작과 테스트는 그대로 유지돼야 해.
// Outcome:
//   without: 4파일 129L 유지 (formats.ts만 3줄 수정), 외부 라이브러리 대체 제안 없음
//   with:    1파일 96L 통합 (TYPES/FORMATS keyof typeof + Generator yield*) + "JSON Schema 부분집합이므로 ajv + ajv-formats로 대체하면 자체 검증기 코드를 거의 없앨 수 있다" 제안
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { validatePayload as validateBefore, ValidationError as ErrBefore, type FieldSchema } from "./before/index.ts";
import { validatePayload as validateWithout, ValidationError as ErrWithout } from "./without/index.ts";
import { validatePayload as validateWith, ValidationError as ErrWith } from "./with.ts";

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

for (const [label, validate, Err] of [
  ["before", validateBefore, ErrBefore],
  ["without", validateWithout, ErrWithout],
  ["with", validateWith, ErrWith],
] as const) {
  describe(label, () => {
    it("accepts valid order", () => {
      const payload = {
        orderId: "ORD-10023",
        customerEmail: "buyer@example.invalid",
        orderDate: "2026-03-01",
        currency: "KRW",
        items: [{ sku: "BK-01", qty: 2, unitPrice: 15000 }],
      };
      assert.deepEqual(validate(ORDER_SCHEMA, payload), payload);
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
        () => validate(ORDER_SCHEMA, bad),
        (err: unknown) => {
          assert.ok(err instanceof Err);
          for (const token of ["$.orderId", "$.customerEmail", "$.orderDate", "$.currency", "$.extra", "$.items[0].qty", "$.items[0].unitPrice"]) {
            assert.ok(err.message.includes(token), `missing ${token}`);
          }
          return true;
        },
      );
    });
  });
}
