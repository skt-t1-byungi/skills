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
