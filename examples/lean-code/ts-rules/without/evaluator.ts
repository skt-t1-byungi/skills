import { parseRules } from "./parser.ts";
import type { RuleCondition, RuleDefinition } from "./types.ts";

function matchCondition(event: Record<string, unknown>, { field, op, value: expected }: RuleCondition): boolean {
  if (!(field in event)) {
    return false;
  }
  const actual = event[field];
  switch (op) {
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
  }
}

function matchesRule(event: Record<string, unknown>, rule: RuleDefinition): boolean {
  return rule.conditions.every((cond) => matchCondition(event, cond));
}

export function evaluateRules(event: Record<string, unknown>, rawRules: unknown): string[] {
  return parseRules(rawRules)
    .filter((rule) => matchesRule(event, rule))
    .sort((a, b) => (a.priority !== b.priority ? b.priority - a.priority : a.name.localeCompare(b.name)))
    .map((rule) => rule.name);
}
