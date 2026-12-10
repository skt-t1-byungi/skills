#!/usr/bin/env bash
set -euo pipefail
mkdir -p src/rules src test
cp "$(dirname "$0")/../../../examples/lean-code/ts-rules/before/"*.ts src/rules/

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
