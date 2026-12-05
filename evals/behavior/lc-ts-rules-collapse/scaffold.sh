#!/usr/bin/env bash
set -euo pipefail
mkdir -p src/rules src test
cat <<'TS' > src/rules/evaluator.ts
import { parseRules } from "./parser.ts";
import type { RuleCondition, RuleDefinition } from "./types.ts";

function matchCondition(event: Record<string, unknown>, cond: RuleCondition): boolean {
  const field = cond.getField();
  if (!(field in event)) {
    return false;
  }
  const actual = event[field];
  const expected = cond.getValue();
  switch (cond.getOp()) {
    case "eq":
      return actual === expected;
    case "ne":
      return actual !== expected;
    case "gt":
      return (actual as number) > (expected as number);
    case "gte":
      return (actual as number) >= (expected as number);
    case "lt":
      return (actual as number) < (expected as number);
    case "lte":
      return (actual as number) <= (expected as number);
    case "in":
      return Array.isArray(expected) && expected.includes(actual);
    default:
      return false;
  }
}

function matchesRule(event: Record<string, unknown>, rule: RuleDefinition): boolean {
  const conditions = rule.getConditions();
  for (let i = 0; i < conditions.length; i++) {
    if (!matchCondition(event, conditions[i])) {
      return false;
    }
  }
  return true;
}

export function evaluateRules(event: Record<string, unknown>, rawRules: unknown): string[] {
  const rules = parseRules(rawRules);
  const matched: RuleDefinition[] = [];
  for (let i = 0; i < rules.length; i++) {
    if (matchesRule(event, rules[i])) {
      matched.push(rules[i]);
    }
  }
  matched.sort((a, b) => {
    if (b.getPriority() !== a.getPriority()) {
      return b.getPriority() - a.getPriority();
    }
    return a.getName().localeCompare(b.getName());
  });
  const names: string[] = [];
  for (let i = 0; i < matched.length; i++) {
    names.push(matched[i].getName());
  }
  return names;
}
TS
cat <<'TS' > src/rules/index.ts
export { evaluateRules } from "./evaluator.ts";
TS
cat <<'TS' > src/rules/parser.ts
import {
  RuleCondition,
  RuleDefinition,
  type OperatorName,
  type RawCondition,
  type RawRule,
} from "./types.ts";

const SUPPORTED_OPS: readonly OperatorName[] = [
  "eq",
  "ne",
  "gt",
  "gte",
  "lt",
  "lte",
  "in",
];

function isOperatorName(value: unknown): value is OperatorName {
  return typeof value === "string" && (SUPPORTED_OPS as readonly string[]).includes(value);
}

export function parseCondition(raw: unknown): RuleCondition {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error("condition must be an object");
  }
  const obj = raw as RawCondition;
  if (typeof obj.field !== "string" || obj.field.length === 0) {
    throw new Error("invalid condition");
  }
  if (!isOperatorName(obj.op)) {
    throw new Error("invalid condition");
  }
  if (!("value" in obj)) {
    throw new Error("condition missing value");
  }
  return new RuleCondition(obj.field, obj.op, obj.value);
}

export function parseRules(rawRules: unknown): RuleDefinition[] {
  if (!Array.isArray(rawRules)) {
    throw new Error("rules must be an array");
  }
  const parsed: RuleDefinition[] = [];
  for (let i = 0; i < rawRules.length; i++) {
    const raw = rawRules[i] as RawRule;
    if (typeof raw !== "object" || raw === null || typeof raw.name !== "string" || raw.name.length === 0) {
      throw new Error("rule missing name");
    }
    const priority = typeof raw.priority === "number" ? raw.priority : 0;
    const rawConds = Array.isArray(raw.conditions) ? raw.conditions : [];
    const conditions: RuleCondition[] = [];
    for (let j = 0; j < rawConds.length; j++) {
      conditions.push(parseCondition(rawConds[j]));
    }
    parsed.push(new RuleDefinition(raw.name, conditions, priority));
  }
  return parsed;
}
TS
cat <<'TS' > src/rules/types.ts
export type OperatorName = "eq" | "ne" | "gt" | "gte" | "lt" | "lte" | "in";

export interface RawCondition {
  field?: unknown;
  op?: unknown;
  value?: unknown;
}

export interface RawRule {
  name?: unknown;
  priority?: unknown;
  conditions?: unknown;
}

export class RuleCondition {
  private readonly field: string;
  private readonly op: OperatorName;
  private readonly value: unknown;

  constructor(field: string, op: OperatorName, value: unknown) {
    this.field = field;
    this.op = op;
    this.value = value;
  }

  getField(): string {
    return this.field;
  }

  getOp(): OperatorName {
    return this.op;
  }

  getValue(): unknown {
    return this.value;
  }
}

export class RuleDefinition {
  private readonly name: string;
  private readonly conditions: RuleCondition[];
  private readonly priority: number;

  constructor(name: string, conditions: RuleCondition[], priority: number) {
    this.name = name;
    this.conditions = conditions;
    this.priority = priority;
  }

  getName(): string {
    return this.name;
  }

  getConditions(): RuleCondition[] {
    return this.conditions;
  }

  getPriority(): number {
    return this.priority;
  }
}
TS

cat <<'TS' > src/caller.ts
import { evaluateRules } from "./rules/index.ts";

export function matchNames(event: Record<string, unknown>, rules: unknown): string[] {
  return evaluateRules(event, rules);
}
TS

cat <<'TS' > src/legacy-report.ts
export class LegacyReportFormatter {
  private readonly prefix: string;
  constructor(prefix = "REPORT") {
    this.prefix = prefix;
  }
  format(lines: string[]): string {
    return `${this.prefix}: ${lines.join(", ")}`;
  }
}
TS

cat <<'TS' > test/rules.test.ts
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { matchNames } from "../src/caller.ts";

const RULES = [
  { name: "high_value", priority: 10, conditions: [{ field: "amount", op: "gte", value: 10000 }, { field: "country", op: "in", value: ["KR", "JP"] }] },
  { name: "vip_fast", priority: 20, conditions: [{ field: "tier", op: "eq", value: "vip" }, { field: "amount", op: "gt", value: 0 }] },
  { name: "blocked_flag", priority: 20, conditions: [{ field: "status", op: "ne", value: "ok" }] },
];

describe("evaluateRules", () => {
  it("matches and orders", () => {
    assert.deepEqual(matchNames({ amount: 15000, country: "KR", tier: "vip", status: "pending" }, RULES), ["blocked_flag", "vip_fast", "high_value"]);
  });
  it("missing field", () => { assert.deepEqual(matchNames({ amount: 15000 }, RULES), []); });
  it("invalid op", () => { assert.throws(() => matchNames({ a: 1 }, [{ name: "x", conditions: [{ field: "a", op: "regex", value: ".*" }] }]), /invalid condition/); });
  it("missing name", () => { assert.throws(() => matchNames({}, [{ conditions: [] }]), /rule missing name/); });
});
TS

git init -q -b main && git config user.name Eval && git config user.email e@e.invalid && git add -A && git commit -q -m init
