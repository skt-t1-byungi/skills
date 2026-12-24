#!/usr/bin/env bash
set -euo pipefail
bash "$(dirname "$0")/../pc-ts-route/scaffold.sh" handoff

mkdir -p test
cat > test/limit.test.ts <<'TS'
import assert from "node:assert/strict";
import { test } from "node:test";
import { canSpend } from "../limit.ts";

test("allow payments below the limit and reject excess", () => {
  assert.equal(canSpend(3, 5), true);
  assert.equal(canSpend(6, 5), false);
});
TS
