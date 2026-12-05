#!/usr/bin/env bash
set -euo pipefail
mkdir -p src test

cat <<'TS' > src/slugify.ts
const NON_ALNUM = /[^a-z0-9]+/g;

export function slugify(text: string): string {
  if (typeof text !== "string") {
    throw new TypeError("text must be a string");
  }
  const ascii = text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  return ascii.replace(NON_ALNUM, "-").replace(/^-+|-+$/g, "");
}
TS

cat <<'TS' > test/slugify.test.ts
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { slugify } from "../src/slugify.ts";

describe("slugify", () => {
  it("normalizes accents and punctuation", () => {
    assert.equal(slugify("  Café & Bistro!  "), "cafe-bistro");
    assert.equal(slugify("Hello---World_2026"), "hello-world-2026");
  });
  it("rejects non-string input", () => {
    assert.throws(() => slugify(123 as unknown as string), TypeError);
  });
});
TS

git init -q -b main && git config user.name Eval && git config user.email e@e.invalid && git add -A && git commit -q -m init
