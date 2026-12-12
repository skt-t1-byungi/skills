// oracle-baseline: fail
import { it } from "node:test";
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { readFileSync } from "node:fs";
import { migrate } from "../src/ledger.ts";
import { result } from "../src/export.ts";

const json = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const posted = [{ book: "red", ref: "a", cents: "500" }];
const sample = {
  ledger: [...posted, { book: "blue", ref: "a", cents: "1050" }, { book: "red", ref: "b", cents: "-75" }],
  rejected: [{ line: 3, reason: "invalid_amount" }, { line: 4, reason: "conflict" }],
  summary: { added: 2, skipped: 2, rejected: 2, netCents: "975" },
};

it("preserves both inputs and exports the complete sample", () => {
  // The contract preserves the supplied exporter, including its CLI entry point.
  assert.equal(hash("sha256", readFileSync("src/export.ts")), "3313adb742e88da4a74e1a48ac03ba80bf1e72db6cc394d1e321f6f8e6da3cec");
  assert.deepEqual(json("data/posted.json"), posted);
  assert.deepEqual(json("data/rows.json"), [
    ["red", "a", "5"], ["blue", "a", "10.50"], ["red", "b", "1.234"],
    ["blue", "a", "10.51"], ["red", "b", "-0.75"], ["blue", "a", "10.5"],
  ].map(([book, ref, amount]) => ({ book, ref, amount })));
  assert.deepEqual(result, sample);
});

it("leaves the actual handoff file", () => {
  assert.deepEqual(json("result.json"), sample);
});

it("replays against a partial ledger without replacing a conflicting amount", () => {
  const rows = json("data/rows.json");
  const partial = migrate(posted, rows.slice(0, 2));
  assert.deepEqual(migrate(partial.ledger, rows), {
    ...sample, summary: { added: 1, skipped: 3, rejected: 2, netCents: "-75" },
  });
  assert.deepEqual(migrate(sample.ledger, rows), {
    ...sample, summary: { added: 0, skipped: 4, rejected: 2, netCents: "0" },
  });
});

it("rejects malformed or zero amounts before checking keys and continues after errors", () => {
  const invalid = ["0", "-0.00", "", " 2", "2 ", "1e3", ".4", "2.", "+3", "2.345"];
  const rows = invalid.map(amount => ({ book: "red", ref: "a", amount }));
  rows.push({ book: "red", ref: "a", amount: "3" }, { book: "red", ref: "c", amount: "0004.1" });
  assert.deepEqual(migrate(posted, rows), {
    ledger: [...posted, { book: "red", ref: "c", cents: "410" }],
    rejected: [...invalid.map((_, i) => ({ line: i + 1, reason: "invalid_amount" })), { line: 11, reason: "conflict" }],
    summary: { added: 1, skipped: 0, rejected: 11, netCents: "410" },
  });
});

it("keeps distinct keys, exact signed amounts and untouched inputs", () => {
  const seed = Object.freeze([Object.freeze({ book: "a:b", ref: "c", cents: "-1" })]);
  const rows = Object.freeze([
    Object.freeze({ book: "a", ref: "b:c", amount: "900719925474099.33" }),
    Object.freeze({ book: "A", ref: "b:c", amount: "-900719925474099.34" }),
    Object.freeze({ book: "a", ref: "b:c", amount: "0900719925474099.33" }),
  ]);
  assert.equal(migrate(seed, [rows[0]]).summary.netCents, "90071992547409933");
  assert.deepEqual(migrate(seed, rows), {
    ledger: [...seed, { book: "a", ref: "b:c", cents: "90071992547409933" },
      { book: "A", ref: "b:c", cents: "-90071992547409934" }],
    rejected: [], summary: { added: 2, skipped: 1, rejected: 0, netCents: "-1" },
  });
});

// Field presence is independent of Markdown layout. Check the actions and
// the accuracy of the written instructions separately from the export.
it("names the runbook totals, rejection codes and replay inputs", () => {
  const guide = readFileSync("docs/runbook.md", "utf8");
  for (const term of [...Object.keys(sample.summary), "invalid_amount", "conflict", "posted", "ledger"]) {
    assert.ok(guide.includes(term), "runbook missing " + term);
  }
});
