export type RawToken =
  | { kind: "flag"; name: string; value?: string; raw: string }
  | { kind: "positional"; raw: string };

export function tokenizeArgs(argv: string[]): RawToken[] {
  const tokens: RawToken[] = [];
  let positionalOnly = false;
  for (const arg of argv) {
    if (positionalOnly) {
      tokens.push({ kind: "positional", raw: arg });
    } else if (arg === "--") {
      positionalOnly = true;
    } else if (arg.startsWith("--")) {
      const eqIdx = arg.indexOf("=");
      if (eqIdx === -1) {
        tokens.push({ kind: "flag", name: arg.slice(2), raw: arg });
      } else {
        tokens.push({ kind: "flag", name: arg.slice(2, eqIdx), value: arg.slice(eqIdx + 1), raw: arg });
      }
    } else if (arg.startsWith("-") && arg.length > 1) {
      tokens.push({ kind: "flag", name: arg.slice(1), raw: arg });
    } else {
      tokens.push({ kind: "positional", raw: arg });
    }
  }
  return tokens;
}
