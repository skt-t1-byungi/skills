#!/usr/bin/env bash
set -euo pipefail

mkdir -p src test

cat > package.json <<'EOF'
{
  "name": "session-guard",
  "private": true,
  "type": "module",
  "scripts": {
    "test": "node --test test/*.test.ts"
  }
}
EOF

cat > src/session.ts <<'EOF'
export const SESSION_TTL_MINUTES = 60;
export const MAX_SESSIONS_PER_USER = 1;

export interface SessionRecord {
  token: string;
  userId: string;
  createdAtMs: number;
}

export function admitSession(existing: readonly SessionRecord[], incoming: SessionRecord): SessionRecord[] {
  const active = existing.filter((s) => incoming.createdAtMs - s.createdAtMs < SESSION_TTL_MINUTES * 60_000);
  if (active.length >= MAX_SESSIONS_PER_USER) {
    throw new Error("Concurrent session limit reached");
  }
  return [...active, incoming];
}
EOF

cat > test/session.test.ts <<'EOF'
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { admitSession } from "../src/session.ts";

describe("admitSession", () => {
  it("enforces single active session within 60m TTL", () => {
    const first = { token: "t1", userId: "u1", createdAtMs: 1_000 };
    const second = { token: "t2", userId: "u1", createdAtMs: 2_000 };
    assert.throws(() => admitSession([first], second), /Concurrent session limit reached/);
  });
});
EOF
