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
