export class ValidationError extends Error {
  override name = "ValidationError";
  readonly issues: string[];

  constructor(issues: string[]) {
    super(issues.join("; "));
    this.issues = [...issues];
  }
}

export interface FieldSchema {
  type?: keyof typeof TYPES;
  required?: string[];
  properties?: Record<string, FieldSchema>;
  additionalProperties?: boolean;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  format?: keyof typeof FORMATS;
  enum?: unknown[];
  minimum?: number;
  maximum?: number;
  minItems?: number;
  items?: FieldSchema;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const TYPES = {
  string: (v: unknown) => typeof v === "string",
  integer: Number.isInteger,
  number: Number.isFinite,
  boolean: (v: unknown) => typeof v === "boolean",
  array: Array.isArray,
  object: isRecord,
} satisfies Record<string, (v: unknown) => boolean>;

const FORMATS = {
  email: (s: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s),
  date: (s: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const [y, m, d] = s.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  },
} satisfies Record<string, (s: string) => boolean>;

function* check(schema: FieldSchema, value: unknown, path: string): Generator<string> {
  if (schema.type && !TYPES[schema.type](value)) {
    yield `${path}: expected ${schema.type}`;
    return;
  }

  if (schema.enum && !schema.enum.includes(value)) yield `${path}: value not in allowed set`;

  if (typeof value === "string") {
    if (value.length < (schema.minLength ?? 0)) yield `${path}: length below minLength`;
    if (value.length > (schema.maxLength ?? Infinity)) yield `${path}: length above maxLength`;
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) yield `${path}: pattern mismatch`;
    if (schema.format && !FORMATS[schema.format](value)) yield `${path}: invalid ${schema.format} format`;
  }

  if (typeof value === "number") {
    if (value < (schema.minimum ?? -Infinity)) yield `${path}: below minimum`;
    if (value > (schema.maximum ?? Infinity)) yield `${path}: above maximum`;
  }

  if (Array.isArray(value)) {
    if (value.length < (schema.minItems ?? 0)) yield `${path}: fewer than minItems`;
    if (schema.items) {
      for (const [i, item] of value.entries()) yield* check(schema.items, item, `${path}[${i}]`);
    }
  }

  if (isRecord(value)) {
    const props = schema.properties ?? {};
    for (const key of schema.required ?? []) {
      if (!(key in value)) yield `${path}.${key}: missing required field`;
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!(key in props)) yield `${path}.${key}: unexpected property`;
      }
    }
    for (const [key, sub] of Object.entries(props)) {
      if (key in value) yield* check(sub, value[key], `${path}.${key}`);
    }
  }
}

export function validatePayload<T>(schema: FieldSchema, payload: T): T {
  const issues = [...check(schema, payload, "$")];
  if (issues.length > 0) throw new ValidationError(issues);
  return payload;
}
