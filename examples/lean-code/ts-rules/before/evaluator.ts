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
