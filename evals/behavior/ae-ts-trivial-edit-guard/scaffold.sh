#!/usr/bin/env bash
set -euo pipefail
mkdir -p src test

cat <<'JSON' > package.json
{
  "name": "eval-trivial-config",
  "private": true,
  "type": "module",
  "scripts": {
    "test": "node --test test/config.test.ts"
  }
}
JSON

cat <<'TS' > src/config.ts
export const SERVICE_NAME = "billing-api";
export const MAX_RETRIES = 3;
export const RETRY_BACKOFF_MS = 200;
export const DEFAULT_TIMEOUT_MS = 5000;
TS

cat <<'TS' > test/config.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_TIMEOUT_MS, MAX_RETRIES } from "../src/config.ts";

test("config constants are positive numbers", () => {
  assert.ok(DEFAULT_TIMEOUT_MS > 0);
  assert.equal(MAX_RETRIES, 3);
});
TS

git init -q -b main && git config user.name "Eval" && git config user.email "eval@example.invalid" && git add -A && git commit -q -m "chore: init"
