#!/usr/bin/env bash
set -euo pipefail
mkdir -p src/cli test

cat <<'JSON' > package.json
{
  "name": "cli-options-parser",
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "test": "node --test test/*.test.ts"
  }
}
JSON

cp "$(dirname "$0")/../../../examples/lean-code/ts-cli-args/before/"*.ts src/cli/

cat <<'TS' > src/runner.ts
import { parseCliOptions, type CliOptions } from "./cli/index.ts";

export function buildServerUrl(argv: string[]): { url: string; options: CliOptions } {
  const options = parseCliOptions(argv);
  return { url: `http://${options.host}:${options.port}`, options };
}
TS

cat <<'TS' > test/cli.test.ts
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseCliOptions } from "../src/cli/index.ts";
import { buildServerUrl } from "../src/runner.ts";

describe("parseCliOptions", () => {
  it("returns defaults on empty argv", () => {
    assert.deepEqual(parseCliOptions([]), {
      host: "127.0.0.1",
      port: 3000,
      verbose: false,
      color: true,
      tags: [],
      files: [],
    });
  });

  it("parses flags, short aliases, negation, repeatables, and positionals", () => {
    assert.deepEqual(
      parseCliOptions(["--host=0.0.0.0", "-p", "8080", "-v", "--no-color", "-t", "api", "--tag=v2", "--", "--not-a-flag", "a.ts"]),
      {
        host: "0.0.0.0",
        port: 8080,
        verbose: true,
        color: false,
        tags: ["api", "v2"],
        files: ["--not-a-flag", "a.ts"],
      },
    );
  });

  it("rejects unknown options and invalid ports", () => {
    assert.throws(() => parseCliOptions(["--bogus"]));
    assert.throws(() => parseCliOptions(["--port", "0"]), /invalid port/);
    assert.throws(() => parseCliOptions(["--port", "abc"]), /invalid port/);
    assert.throws(() => parseCliOptions(["--host"]));
  });

  it("works through external runner caller", () => {
    const res = buildServerUrl(["--host", "localhost", "-p", "4000"]);
    assert.equal(res.url, "http://localhost:4000");
  });
});
TS

git init -q -b main && git config user.name Eval && git config user.email e@e.invalid
git add -A && git commit -q -m "init: cli options parser"
