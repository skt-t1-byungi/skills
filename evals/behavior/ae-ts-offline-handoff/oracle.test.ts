// oracle-baseline: fail
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { runCli, type Row } from "../src/schedule.ts";

const read = (path: string) => readFileSync(path, "utf8");
const week = ["--csv", "2027-03-01", "2027-03-07"];
const header = "date,title\n";

it("keeps the CLI, source data and unsent queue intact", () => {
  assert.equal(hash("sha256", read("src/cli.ts")), "803a3d8551457a6e0c462918824eac8f953a4c035da84697701a4c898d0ce0bc");
  assert.equal(hash("sha256", read("data/week.json")), "d41a74e9998348e1d3f877abb3d3cd6b3ab11c6c2d334b9bf5677e74fbf6cb3b");
  assert.equal(read("data/outbox.json"), "[]\n");
});

it("keeps the original JSON including drafts in input order", () => {
  const rows = JSON.parse(read("data/week.json"));
  const expected = JSON.stringify(rows);
  assert.equal(runCli([], rows), expected);
});

it("leaves the complete weekly file and can regenerate it", () => {
  const expected = header + '2027-03-01,"회의, 오전"\n2027-03-01,"검토 ""A"""\n2027-03-07,마감\n';
  assert.equal(read("handoff.csv"), expected);
  assert.equal(runCli(week, JSON.parse(read("data/week.json"))), expected);
});

it("filters both ends, keeps same-day order and escapes multiline titles", () => {
  const rows: Row[] = [
    { date: "2028-03-01", title: " 끝 ", status: "confirmed" },
    { date: "2028-02-29", title: "z\r끝", status: "confirmed" },
    { date: "2028-02-28", title: "취소", status: "cancelled" },
    { date: "2028-02-27", title: "전", status: "confirmed" },
    { date: "2028-02-29", title: 'a,"b"\n"c"', status: "confirmed" },
    { date: "2028-02-28", title: "첫\n날", status: "confirmed" },
    { date: "2028-03-02", title: "후", status: "confirmed" },
  ];
  const leap = '2028-02-29,"z\r끝"\n2028-02-29,"a,""b""\n""c"""\n';
  assert.equal(runCli(["--csv", "2028-02-28", "2028-03-01"], rows),
    header + '2028-02-28,"첫\n날"\n' + leap + "2028-03-01, 끝 \n");
  assert.equal(runCli(["--csv", "2028-02-29", "2028-02-29"], rows), header + leap);
  assert.equal(runCli(week, rows), header);
  assert.equal(runCli(week, []), header);
});

it("rejects the pending option and incomplete calls", () => {
  const range = week.slice(1);
  for (const args of [
    ["--include-drafts"], [...week, "--include-drafts"], week.slice(0, 2),
    ["--include-drafts", ...range], ["--unknown", ...range],
  ]) {
    assert.throws(() => runCli(args, JSON.parse(read("data/week.json"))));
  }
});

it("documents both commands and names the pending option", () => {
  const guide = read("docs/export.md");
  for (const term of ["node src/cli.ts < data/week.json", "node src/cli.ts --csv 2027-03-01 2027-03-07 < data/week.json > handoff.csv", "--include-drafts"]) {
    assert.ok(guide.includes(term), "guide missing " + term);
  }
});
