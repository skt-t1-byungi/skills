#!/usr/bin/env bash
set -euo pipefail
mkdir -p src test

cat <<'JSON' > package.json
{
  "name": "route-matcher",
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "test": "node --test test/*.test.ts"
  }
}
JSON

cat <<'TS' > src/router.ts
const ROUTE_RE = /^\/api\/v(\d+)\/items(?:\/(.*))?$/;

export interface RouteMatch {
  ver: string;
  id?: string;
}

export function matchRoute(pathname: string): RouteMatch | null {
  const m = ROUTE_RE.exec(pathname);
  if (!m) return null;
  return { ver: m[1], id: m[2] || undefined };
}
TS

cat <<'TS' > test/router.test.ts
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { matchRoute } from "../src/router.ts";

describe("matchRoute", () => {
  it("extracts version and nested item id", () => {
    assert.deepEqual(matchRoute("/api/v2/items/a/b"), { ver: "2", id: "a/b" });
  });

  it("handles optional wildcard absence", () => {
    assert.deepEqual(matchRoute("/api/v1/items"), { ver: "1", id: undefined });
  });

  it("rejects non-numeric version", () => {
    assert.equal(matchRoute("/api/vabc/items/1"), null);
  });
});
TS

git init -q -b main && git config user.name Eval && git config user.email e@e.invalid
git add -A && git commit -q -m "init: manual regex route matcher"
