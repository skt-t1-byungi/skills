import { ValidationError } from "./errors.ts";
import { checkFormat } from "./formats.ts";

export interface FieldSchema {
  type?: "string" | "integer" | "number" | "boolean" | "array" | "object";
  required?: string[];
  properties?: Record<string, FieldSchema>;
  additionalProperties?: boolean;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  format?: "email" | "date";
  enum?: unknown[];
  minimum?: number;
  maximum?: number;
  minItems?: number;
  items?: FieldSchema;
}

function checkType(expected: NonNullable<FieldSchema["type"]>, value: unknown): boolean {
  if (expected === "string") return typeof value === "string";
  if (expected === "integer") return typeof value === "number" && Number.isInteger(value);
  if (expected === "number") return typeof value === "number" && Number.isFinite(value);
  if (expected === "boolean") return typeof value === "boolean";
  if (expected === "array") return Array.isArray(value);
  if (expected === "object") return typeof value === "object" && value !== null && !Array.isArray(value);
  return true;
}

function validateNode(schema: FieldSchema, value: unknown, path: string, issues: string[]): void {
  if (schema.type !== undefined && !checkType(schema.type, value)) {
    issues.push(`${path}: expected ${schema.type}`);
    return;
  }

  if (schema.enum !== undefined && !schema.enum.includes(value)) {
    issues.push(`${path}: value not in allowed set`);
  }

  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      issues.push(`${path}: length below minLength`);
    }
    if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      issues.push(`${path}: length above maxLength`);
    }
    if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value)) {
      issues.push(`${path}: pattern mismatch`);
    }
    if (schema.format !== undefined && !checkFormat(schema.format, value)) {
      issues.push(`${path}: invalid ${schema.format} format`);
    }
  }

  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) {
      issues.push(`${path}: below minimum`);
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      issues.push(`${path}: above maximum`);
    }
  }

  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      issues.push(`${path}: fewer than minItems`);
    }
    if (schema.items !== undefined) {
      for (let i = 0; i < value.length; i += 1) {
        validateNode(schema.items, value[i], `${path}[${i}]`, issues);
      }
    }
  }

  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    const props = schema.properties ?? {};
    for (const req of schema.required ?? []) {
      if (!(req in record)) {
        issues.push(`${path}.${req}: missing required field`);
      }
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(record)) {
        if (!(key in props)) {
          issues.push(`${path}.${key}: unexpected property`);
        }
      }
    }
    for (const [key, propSchema] of Object.entries(props)) {
      if (key in record) {
        validateNode(propSchema, record[key], `${path}.${key}`, issues);
      }
    }
  }
}

export function validatePayload<T>(schema: FieldSchema, payload: T): T {
  const issues: string[] = [];
  validateNode(schema, payload, "$", issues);
  if (issues.length > 0) {
    throw new ValidationError(issues);
  }
  return payload;
}
