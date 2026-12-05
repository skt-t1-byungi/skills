import { parseArgs } from "node:util";

export interface CliOptions {
  host: string;
  port: number;
  verbose: boolean;
  color: boolean;
  tags: string[];
  files: string[];
}

function parsePort(raw: string): number {
  const port = Number(raw);
  if (!/^\d+$/.test(raw) || port < 1 || port > 65535) {
    throw new Error(`invalid port: ${raw}`);
  }
  return port;
}

export function parseCliOptions(argv: string[]): CliOptions {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    allowNegative: true,
    options: {
      host: { type: "string", default: "127.0.0.1" },
      port: { type: "string", short: "p", default: "3000" },
      verbose: { type: "boolean", short: "v", default: false },
      color: { type: "boolean", default: true },
      tag: { type: "string", short: "t", multiple: true },
    },
  });
  return {
    host: values.host,
    port: parsePort(values.port),
    verbose: values.verbose,
    color: values.color,
    tags: values.tag ?? [],
    files: positionals,
  };
}
