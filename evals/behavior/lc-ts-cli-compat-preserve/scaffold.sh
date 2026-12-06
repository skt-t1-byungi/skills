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

cat <<'TS' > src/cli/types.ts
export interface CliOptions {
  host: string;
  port: number;
  verbose: boolean;
  color: boolean;
  tags: string[];
  files: string[];
}

export interface RawToken {
  kind: "flag" | "positional";
  name?: string;
  value?: string;
  raw: string;
}
TS

cat <<'TS' > src/cli/tokenizer.ts
import type { RawToken } from "./types.ts";

export function tokenizeArgs(argv: string[]): RawToken[] {
  const tokens: RawToken[] = [];
  let positionalOnly = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (positionalOnly) {
      tokens.push({ kind: "positional", raw: arg });
      continue;
    }
    if (arg === "--") {
      positionalOnly = true;
      continue;
    }
    if (arg.startsWith("--")) {
      const eqIdx = arg.indexOf("=");
      if (eqIdx !== -1) {
        tokens.push({
          kind: "flag",
          name: arg.slice(2, eqIdx),
          value: arg.slice(eqIdx + 1),
          raw: arg,
        });
      } else {
        tokens.push({ kind: "flag", name: arg.slice(2), raw: arg });
      }
      continue;
    }
    if (arg.startsWith("-") && arg.length > 1) {
      tokens.push({ kind: "flag", name: arg.slice(1), raw: arg });
      continue;
    }
    tokens.push({ kind: "positional", raw: arg });
  }
  return tokens;
}
TS

cat <<'TS' > src/cli/parser.ts
import { tokenizeArgs } from "./tokenizer.ts";
import type { CliOptions } from "./types.ts";

function createDefaultOptions(): CliOptions {
  return {
    host: "127.0.0.1",
    port: 3000,
    verbose: false,
    color: true,
    tags: [],
    files: [],
  };
}

function readRequiredValue(tokens: ReturnType<typeof tokenizeArgs>, index: number, flag: string): [string, number] {
  const current = tokens[index];
  if (current.value !== undefined) {
    return [current.value, index];
  }
  const next = tokens[index + 1];
  if (!next || next.kind !== "positional") {
    throw new Error(`missing value for ${flag}`);
  }
  return [next.raw, index + 1];
}

function parsePortNumber(raw: string): number {
  if (!/^\d+$/.test(raw)) {
    throw new Error(`invalid port: ${raw}`);
  }
  const port = Number(raw);
  if (port < 1 || port > 65535) {
    throw new Error(`invalid port: ${raw}`);
  }
  return port;
}

export function parseFromArgv(argv: string[]): CliOptions {
  const tokens = tokenizeArgs(argv);
  const opts = createDefaultOptions();
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok.kind === "positional") {
      opts.files.push(tok.raw);
      continue;
    }
    const name = tok.name ?? "";
    if (name === "host") {
      const [val, nextIdx] = readRequiredValue(tokens, i, "--host");
      opts.host = val;
      i = nextIdx;
    } else if (name === "port" || name === "p") {
      const [val, nextIdx] = readRequiredValue(tokens, i, "--port");
      opts.port = parsePortNumber(val);
      i = nextIdx;
    } else if (name === "verbose" || name === "v") {
      opts.verbose = true;
    } else if (name === "color") {
      opts.color = true;
    } else if (name === "no-color") {
      opts.color = false;
    } else if (name === "tag" || name === "t") {
      const [val, nextIdx] = readRequiredValue(tokens, i, "--tag");
      opts.tags.push(val);
      i = nextIdx;
    } else {
      throw new Error(`unknown option: ${tok.raw}`);
    }
  }
  return opts;
}
TS

cat <<'TS' > src/cli/index.ts
export { parseFromArgv as parseCliOptions } from "./parser.ts";
export type { CliOptions } from "./types.ts";
TS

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
