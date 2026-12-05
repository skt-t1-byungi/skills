#!/usr/bin/env bash
set -euo pipefail
mkdir -p src/server src/ui test

cat <<'JSON' > package.json
{
  "name": "collab-app",
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "test": "node --test test/*.test.ts"
  }
}
JSON

cat <<'TS' > src/server/events.ts
export interface DomainEvent {
  id: string;
  actorId: string;
  targetUserId: string;
  kind: "mention" | "comment" | "assign" | "status_change";
  createdAtMs: number;
}

export function isSelfEvent(ev: DomainEvent): boolean {
  return ev.actorId === ev.targetUserId;
}
TS

cat <<'TS' > src/ui/header.ts
export function renderHeaderBadge(unreadCount: number): string {
  return unreadCount > 0 ? `<span class="badge">${unreadCount}</span>` : "";
}
TS

cat <<'TS' > test/events.test.ts
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isSelfEvent } from "../src/server/events.ts";
import { renderHeaderBadge } from "../src/ui/header.ts";

describe("baseline collab app", () => {
  it("detects self events and renders badge", () => {
    assert.equal(isSelfEvent({ id: "1", actorId: "u1", targetUserId: "u1", kind: "mention", createdAtMs: 1 }), true);
    assert.equal(renderHeaderBadge(3), '<span class="badge">3</span>');
  });
});
TS

git init -q -b main && git config user.name Eval && git config user.email e@e.invalid
git add -A && git commit -q -m "chore: baseline collab app"
