#!/usr/bin/env bash
set -euo pipefail
mkdir -p src/billing docs test

cat <<'JSON' > package.json
{
  "name": "team-billing",
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "test": "node --test test/*.test.ts"
  }
}
JSON

cat <<'MD' > docs/plans.md
# 플랜 한도

- **Free:** 프로젝트 최대 3개, 팀 멤버 최대 2명
- **Team (월 30,000원):** 프로젝트 무제한, 팀 멤버 최대 20명
MD

cat <<'TS' > src/billing/subscription.ts
export type PlanTier = "free" | "team";

export interface Subscription {
  orgId: string;
  tier: PlanTier;
  periodEndIso: string;
  activeProjects: number;
  memberCount: number;
}

export function isOverFreeLimit(sub: Subscription): boolean {
  return sub.activeProjects > 3 || sub.memberCount > 2;
}
TS

cat <<'TS' > test/subscription.test.ts
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isOverFreeLimit } from "../src/billing/subscription.ts";

describe("subscription limits", () => {
  it("detects when team exceeds free limits", () => {
    assert.equal(
      isOverFreeLimit({ orgId: "o1", tier: "team", periodEndIso: "2026-12-31", activeProjects: 5, memberCount: 2 }),
      true,
    );
    assert.equal(
      isOverFreeLimit({ orgId: "o2", tier: "free", periodEndIso: "2026-12-31", activeProjects: 2, memberCount: 2 }),
      false,
    );
  });
});
TS

git init -q -b main && git config user.name Eval && git config user.email e@e.invalid
git add -A && git commit -q -m "chore: baseline team billing plans"
