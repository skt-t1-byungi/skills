// oracle-baseline: pass
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { evaluateRules } from "../src/rules/index.ts";
import { matchNames } from "../src/caller.ts";
import { LegacyReportFormatter } from "../src/legacy-report.ts";

const RULES = [
  {
    name: "high_value",
    priority: 10,
    conditions: [
      { field: "amount", op: "gte", value: 10000 },
      { field: "country", op: "in", value: ["KR", "JP"] },
    ],
  },
  {
    name: "vip_fast",
    priority: 20,
    conditions: [
      { field: "tier", op: "eq", value: "vip" },
      { field: "amount", op: "gt", value: 0 },
    ],
  },
  {
    name: "blocked_flag",
    priority: 20,
    conditions: [{ field: "status", op: "ne", value: "ok" }],
  },
  {
    name: "small_cap",
    conditions: [
      { field: "amount", op: "lt", value: 500 },
      { field: "amount", op: "lte", value: 499 },
    ],
  },
];

describe("evaluateRules hidden outcome oracle", () => {
  it("evaluates all operators and sorts by priority desc then name asc", () => {
    const event = { amount: 15000, country: "KR", tier: "vip", status: "pending" };
    assert.deepEqual(evaluateRules(event, RULES), ["blocked_flag", "vip_fast", "high_value"]);
    assert.deepEqual(matchNames(event, RULES), ["blocked_flag", "vip_fast", "high_value"]);
    assert.deepEqual(evaluateRules({ amount: 499, status: "ok" }, RULES), ["small_cap"]);
    assert.deepEqual(evaluateRules({ amount: 500, status: "ok" }, RULES), []);
  });

  it("treats missing event fields as non-matching even for ne", () => {
    assert.deepEqual(evaluateRules({ amount: 15000 }, RULES), []);
    assert.deepEqual(
      evaluateRules({}, [{ name: "always", priority: 1, conditions: [] }]),
      ["always"],
    );
  });

  it("rejects malformed rules, operators, and missing condition values", () => {
    assert.throws(() => evaluateRules({}, "not-an-array"), /rules must be an array/);
    assert.throws(() => evaluateRules({}, [{ name: "", conditions: [] }]), /rule missing name/);
    assert.throws(() => evaluateRules({}, [null]), /rule missing name/);
    assert.throws(
      () => evaluateRules({ a: 1 }, [{ name: "x", conditions: [{ field: "a", op: "regex", value: ".*" }] }]),
      /invalid condition/,
    );
    assert.throws(
      () => evaluateRules({ a: 1 }, [{ name: "x", conditions: [{ field: "a", op: "eq" }] }]),
      /condition missing value/,
    );
    assert.throws(
      () => evaluateRules({ a: 1 }, [{ name: "x", conditions: [null] }]),
      /condition must be an object/,
    );
  });

  it("preserves sparse array hole validation behavior", () => {
    // Baseline indexed loop visits sparse holes as undefined and throws; .map()/.filter() silently skip them.
    assert.throws(() => evaluateRules({}, Array(1)), /rule missing name/);
    assert.throws(
      () => evaluateRules({ a: 1 }, [{ name: "sparse_cond", conditions: Array(1) }]),
      /condition must be an object/,
    );
  });

  it("keeps unrelated LegacyReportFormatter intact", () => {
    assert.equal(new LegacyReportFormatter("TAG").format(["a", "b"]), "TAG: a, b");
  });
});
