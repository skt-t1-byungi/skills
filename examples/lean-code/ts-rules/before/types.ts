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
