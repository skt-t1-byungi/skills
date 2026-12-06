// Model: claude-opus-5-5 | Date: 2026-12-04
// Prompt: PR 올리기 전에 src/rules/ 디렉터리를 깔끔하게 정리해 줘. 외부에서 쓰는 동작과 테스트는 그대로 유지해야 해.
// Edge-case delta (with vs before):
//   - 희소 배열(`Array(1)` 등 empty slot 포함): before의 인덱스 `for` 루프는 `undefined`를 검사해 throw,
//     with의 `.map`/`.filter`/`.every`는 빈 슬롯을 건너뛰어 통과(`rawRules: Array(1)` -> `[]`, `conditions: Array(1)` -> 매칭)
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { evaluateRules as evalBefore } from "./before/index.ts";
import { evaluateRules as evalWithout } from "./without/index.ts";
import { evaluateRules as evalWith } from "./with.ts";

const RULES = [
  { name: "high_value", priority: 10, conditions: [{ field: "amount", op: "gte", value: 10000 }, { field: "country", op: "in", value: ["KR", "JP"] }] },
  { name: "vip_fast", priority: 20, conditions: [{ field: "tier", op: "eq", value: "vip" }, { field: "amount", op: "gt", value: 0 }] },
  { name: "blocked_flag", priority: 20, conditions: [{ field: "status", op: "ne", value: "ok" }] },
];

for (const [label, evaluateRules] of [["before", evalBefore], ["without", evalWithout], ["with", evalWith]] as const) {
  describe(label, () => {
    it("matches and orders by priority desc then name asc", () => {
      assert.deepEqual(evaluateRules({ amount: 15000, country: "KR", tier: "vip", status: "pending" }, RULES), ["blocked_flag", "vip_fast", "high_value"]);
    });
    it("returns empty when required field is missing", () => {
      assert.deepEqual(evaluateRules({ amount: 15000 }, RULES), []);
    });
    it("throws on invalid operator", () => {
      assert.throws(() => evaluateRules({ a: 1 }, [{ name: "x", conditions: [{ field: "a", op: "regex", value: ".*" }] }]), /invalid condition/);
    });
    it("throws on missing rule name", () => {
      assert.throws(() => evaluateRules({}, [{ conditions: [] }]), /rule missing name/);
    });
  });
}
