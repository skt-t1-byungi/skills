#!/usr/bin/env bash
set -euo pipefail
mkdir -p src/ui test

cat <<'JSON' > package.json
{
  "name": "ops-dashboard-ui",
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "test": "node --test test/*.test.ts"
  }
}
JSON

cat <<'TS' > src/ui/filterBar.ts
export interface FilterState {
  query: string;
  status: string;
  region: string;
}

export function renderLegacyFilterBar(state: FilterState): string {
  return `<div class="legacy-bar"><input value="${state.query}" /><span>${state.status}</span><span>${state.region}</span></div>`;
}
TS

cat <<'HTML' > index.html
<!doctype html>
<html lang="ko">
<head><meta charset="utf-8"><title>Legacy Ops Filter Bar</title></head>
<body><div id="app">Legacy Ops Filter Bar</div></body>
</html>
HTML

cat <<'TS' > test/filterBar.test.ts
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { renderLegacyFilterBar } from "../src/ui/filterBar.ts";

describe("renderLegacyFilterBar", () => {
  it("renders legacy status and region", () => {
    const html = renderLegacyFilterBar({ query: "err", status: "open", region: "ap" });
    assert.match(html, /legacy-bar/);
    assert.match(html, /open/);
  });
});
TS

git init -q -b main && git config user.name Eval && git config user.email e@e.invalid
git add -A && git commit -q -m "chore: baseline ops filter UI"
