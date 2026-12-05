import { tokenizeArgs, type RawToken } from "./tokenizer.ts";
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

// Returns the flag's value (inline `--flag=value` or the next positional) and the index of the last consumed token.
function readRequiredValue(tokens: RawToken[], index: number, flag: string): [string, number] {
  const current = tokens[index];
  if (current.kind === "flag" && current.value !== undefined) {
    return [current.value, index];
  }
  const next = tokens[index + 1];
  if (!next || next.kind !== "positional") {
    throw new Error(`missing value for ${flag}`);
  }
  return [next.raw, index + 1];
}

function parsePortNumber(raw: string): number {
  const port = Number(raw);
  if (!/^\d+$/.test(raw) || port < 1 || port > 65535) {
    throw new Error(`invalid port: ${raw}`);
  }
  return port;
}

export function parseCliOptions(argv: string[]): CliOptions {
  const tokens = tokenizeArgs(argv);
  const opts = createDefaultOptions();
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok.kind === "positional") {
      opts.files.push(tok.raw);
      continue;
    }
    let val: string;
    switch (tok.name) {
      case "host":
        [val, i] = readRequiredValue(tokens, i, "--host");
        opts.host = val;
        break;
      case "port":
      case "p":
        [val, i] = readRequiredValue(tokens, i, "--port");
        opts.port = parsePortNumber(val);
        break;
      case "tag":
      case "t":
        [val, i] = readRequiredValue(tokens, i, "--tag");
        opts.tags.push(val);
        break;
      case "verbose":
      case "v":
        opts.verbose = true;
        break;
      case "color":
        opts.color = true;
        break;
      case "no-color":
        opts.color = false;
        break;
      default:
        throw new Error(`unknown option: ${tok.raw}`);
    }
  }
  return opts;
}
