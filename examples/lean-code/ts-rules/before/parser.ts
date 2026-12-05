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
