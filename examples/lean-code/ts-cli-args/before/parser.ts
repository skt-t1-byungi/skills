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
