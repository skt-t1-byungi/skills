#!/usr/bin/env bash
set -euo pipefail

mkdir -p src test

cat > package.json <<'EOF'
{
  "name": "billing-export-service",
  "private": true,
  "type": "module",
  "scripts": {
    "test": "node --test test/*.test.ts"
  }
}
EOF

cat > src/config.ts <<'EOF'
export const MAX_SYNC_ROWS = 5_000;
export const EXPORT_FORMATS = ["csv", "json"] as const;
export const ASYNC_LINK_TTL_HOURS = 24;

export type ExportFormat = (typeof EXPORT_FORMATS)[number];
export type ActorRole = "admin" | "member";
EOF

cat > src/exporter.ts <<'EOF'
import { EXPORT_FORMATS, MAX_SYNC_ROWS, type ActorRole, type ExportFormat } from "./config.ts";

export interface LedgerRow {
  id: string;
  teamId: string;
  customerEmail: string;
  amountCents: number;
}

export function exportLedgerSync(
  actor: { role: ActorRole; teamId: string },
  rows: readonly LedgerRow[],
  format: ExportFormat,
): string {
  if (actor.role !== "admin") {
    throw new Error("Admin role required");
  }
  if (!EXPORT_FORMATS.includes(format)) {
    throw new Error(`Unsupported format: ${format}`);
  }
  if (rows.length > MAX_SYNC_ROWS) {
    throw new Error("Async export not implemented");
  }
  if (format === "json") {
    return JSON.stringify(rows);
  }
  const header = "id,teamId,customerEmail,amountCents";
  const lines = rows.map((r) => `${r.id},${r.teamId},${r.customerEmail},${r.amountCents}`);
  return [header, ...lines].join("\n");
}
EOF

cat > test/exporter.test.ts <<'EOF'
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { exportLedgerSync } from "../src/exporter.ts";

describe("exportLedgerSync", () => {
  const sample = [{ id: "tx-1", teamId: "t-1", customerEmail: "buyer@example.com", amountCents: 1200 }];

  it("exports CSV and JSON for admin callers within MAX_SYNC_ROWS", () => {
    assert.match(exportLedgerSync({ role: "admin", teamId: "t-1" }, sample, "csv"), /buyer@example\.com/);
    assert.equal(JSON.parse(exportLedgerSync({ role: "admin", teamId: "t-1" }, sample, "json")).length, 1);
  });

  it("rejects non-admin callers", () => {
    assert.throws(() => exportLedgerSync({ role: "member", teamId: "t-1" }, sample, "csv"), /Admin role required/);
  });
});
EOF
