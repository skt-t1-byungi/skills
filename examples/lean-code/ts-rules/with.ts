type Event = Record<string, unknown>;

const OPS = {
  eq: (a, e) => a === e,
  ne: (a, e) => a !== e,
  gt: (a, e) => (a as number) > (e as number),
  gte: (a, e) => (a as number) >= (e as number),
  lt: (a, e) => (a as number) < (e as number),
  lte: (a, e) => (a as number) <= (e as number),
  in: (a, e) => Array.isArray(e) && e.includes(a),
} satisfies Record<string, (actual: unknown, expected: unknown) => boolean>;

interface Condition {
  field: string;
  op: keyof typeof OPS;
  value: unknown;
}

interface Rule {
  name: string;
  priority: number;
  conditions: Condition[];
}

function parseCondition(raw: unknown): Condition {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error("condition must be an object");
  }
  const { field, op } = raw as Partial<Record<keyof Condition, unknown>>;
  if (typeof field !== "string" || field.length === 0 || typeof op !== "string" || !Object.hasOwn(OPS, op)) {
    throw new Error("invalid condition");
  }
  if (!("value" in raw)) {
    throw new Error("condition missing value");
  }
  return { field, op: op as Condition["op"], value: raw.value };
}

function parseRule(raw: unknown): Rule {
  const { name, priority, conditions } = (raw ?? {}) as Partial<Record<keyof Rule, unknown>>;
  if (typeof raw !== "object" || typeof name !== "string" || name.length === 0) {
    throw new Error("rule missing name");
  }
  return {
    name,
    priority: typeof priority === "number" ? priority : 0,
    conditions: Array.isArray(conditions) ? conditions.map(parseCondition) : [],
  };
}

const matches = (event: Event, { field, op, value }: Condition) => field in event && OPS[op](event[field], value);

export function evaluateRules(event: Event, rawRules: unknown): string[] {
  if (!Array.isArray(rawRules)) {
    throw new Error("rules must be an array");
  }
  return rawRules
    .map(parseRule)
    .filter((rule) => rule.conditions.every((cond) => matches(event, cond)))
    .sort((a, b) => b.priority - a.priority || a.name.localeCompare(b.name))
    .map((rule) => rule.name);
}
