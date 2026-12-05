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

export interface RuleCondition {
  readonly field: string;
  readonly op: OperatorName;
  readonly value: unknown;
}

export interface RuleDefinition {
  readonly name: string;
  readonly conditions: readonly RuleCondition[];
  readonly priority: number;
}
