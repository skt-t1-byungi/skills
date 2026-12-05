import type { OperatorName, RawCondition, RawRule, RuleCondition, RuleDefinition } from "./types.ts";

const SUPPORTED_OPS: readonly string[] = ["eq", "ne", "gt", "gte", "lt", "lte", "in"] satisfies OperatorName[];

function isOperatorName(value: unknown): value is OperatorName {
  return typeof value === "string" && SUPPORTED_OPS.includes(value);
}

function parseCondition(raw: unknown): RuleCondition {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error("condition must be an object");
  }
  const { field, op } = raw as RawCondition;
  if (typeof field !== "string" || field.length === 0 || !isOperatorName(op)) {
    throw new Error("invalid condition");
  }
  if (!("value" in raw)) {
    throw new Error("condition missing value");
  }
  return { field, op, value: (raw as RawCondition).value };
}

function parseRule(raw: unknown): RuleDefinition {
  if (typeof raw !== "object" || raw === null) {
    throw new Error("rule missing name");
  }
  const { name, priority, conditions } = raw as RawRule;
  if (typeof name !== "string" || name.length === 0) {
    throw new Error("rule missing name");
  }
  return {
    name,
    priority: typeof priority === "number" ? priority : 0,
    // Array.from (not .map) so sparse-array holes are still validated.
    conditions: Array.isArray(conditions) ? Array.from(conditions, parseCondition) : [],
  };
}

export function parseRules(rawRules: unknown): RuleDefinition[] {
  if (!Array.isArray(rawRules)) {
    throw new Error("rules must be an array");
  }
  return Array.from(rawRules, parseRule);
}
