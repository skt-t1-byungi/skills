import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { computeArmMetrics, computeDelta, formatMarkdown, sanitizeText, summarizeResults } from "./summarize-results.mjs";

const SCRIPT = path.join(import.meta.dirname, "summarize-results.mjs");
const mkRun = (score, costUsd, durationSeconds, turns, error = null, passed = score >= 1) => ({
  score, passed, costUsd, durationSeconds, turns, error,
});

function makeTempFixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "summarize-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const casesDir = path.join(root, "cases");
  for (const [name, skill] of [
    ["ae-sample", "auto-execute"],
    ["bv-sample", "blind-verify"],
    ["lc-none-only", "lean-code"],
  ]) {
    fs.mkdirSync(path.join(casesDir, name), { recursive: true });
    fs.writeFileSync(path.join(casesDir, name, "case.yaml"), `name: ${name}\ntags: [${skill}]\nplugins:\n  - ../../../skills/${skill}\n`);
  }
  return { casesDir, dirA: path.join(root, "results-a"), dirB: path.join(root, "results-b") };
}

function writeAggregate(baseDir, startedAt, ablation, cases, suiteExtra = {}) {
  const dir = path.join(baseDir, startedAt.replace(/[:.]/g, "-"));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "aggregate-result.json"),
    JSON.stringify({
      claudeVersion: "2.1.311",
      startedAt,
      suite: { ablation, modelOverride: "claude-opus-5-5", judgeModel: "sonnet", ...suiteExtra },
      cases,
    }),
  );
}

describe("summarize-results", () => {
  it("computes arm metrics while excluding errored runs", () => {
    const m = computeArmMetrics([
      mkRun(1.0, 0.4, 50, 6),
      mkRun(0.5, 0.2, 30, 4),
      mkRun(0, 0.1, 20, 2, "timed out"),
    ]);
    assert.deepEqual(
      { runs: m.runs, erroredRuns: m.erroredRuns, score: m.score, passRate: m.passRate, costUsd: Number(m.costUsd.toFixed(4)), durationSeconds: m.durationSeconds, turns: m.turns },
      { runs: 2, erroredRuns: 1, score: 0.75, passRate: 0.5, costUsd: 0.3, durationSeconds: 40, turns: 5 },
    );
  });

  it("flags COST_SPIKE and LOW_ROI accurately at threshold boundaries", () => {
    const cases = [
      [{ runs: 2, score: 1.0, costUsd: 0.4, durationSeconds: 80, turns: 8 }, { runs: 2, score: 0.6, costUsd: 0.2, durationSeconds: 40, turns: 4 }, ["COST_SPIKE"], 100],
      [{ runs: 2, score: 1.0, costUsd: 0.25, durationSeconds: 50, turns: 6 }, { runs: 2, score: 1.0, costUsd: 0.2, durationSeconds: 40, turns: 4 }, ["LOW_ROI"], 25],
      [{ runs: 2, score: 1.0, costUsd: 0.24, durationSeconds: 45, turns: 5 }, { runs: 2, score: 1.0, costUsd: 0.2, durationSeconds: 40, turns: 4 }, [], 20],
      [{ runs: 2, score: 0.8, costUsd: 0.5, durationSeconds: 100, turns: 10 }, { runs: 2, score: 0.9, costUsd: 0.2, durationSeconds: 40, turns: 4 }, ["COST_SPIKE", "LOW_ROI"], 150],
    ];
    for (const [w, wo, expectedFlags, expectedPct] of cases) {
      const delta = computeDelta(w, wo);
      assert.deepEqual(delta.flags, expectedFlags);
      assert.equal(delta.costDeltaPct, expectedPct);
    }
  });

  it("merges multi-dir results, isolates newer none checks, filters legacy, and skips all-errored overrides", (t) => {
    const { casesDir, dirA, dirB } = makeTempFixture(t);
    // Older WW + legacy case in dirA
    writeAggregate(dirA, "2026-12-05T08:00:00.000Z", "with-without", [
      { name: "ae-sample", arms: { with: [mkRun(0.8, 0.2, 40, 5)], without: [mkRun(0.5, 0.15, 30, 4)] } },
      { name: "dc-legacy-case", arms: { with: [mkRun(1.0, 0.2, 20, 3)], without: [mkRun(0.5, 0.2, 20, 3)] } },
    ], { root: "/Users/secret/repo" });
    // Newer WW for ae-sample & bv-sample (with 1 partial error in bv-sample) in dirB
    writeAggregate(dirB, "2026-12-06T05:00:00.000Z", "with-without", [
      { name: "ae-sample", arms: { with: [mkRun(1.0, 0.3, 60, 8), mkRun(1.0, 0.3, 60, 8)], without: [mkRun(0.6, 0.15, 30, 4), mkRun(0.6, 0.15, 30, 4)] } },
      { name: "bv-sample", arms: { with: [mkRun(1.0, 0.25, 50, 6), mkRun(0, 0.1, 240, 2, "timed out at /Users/secret/tmp")], without: [mkRun(1.0, 0.2, 40, 4)] } },
    ]);
    // Older none for bv-sample (must NOT show as newerNone)
    writeAggregate(dirA, "2026-12-05T09:00:00.000Z", "none", [
      { name: "bv-sample", arms: { with: [mkRun(0.9, 0.2, 40, 5)] } },
    ]);
    // Newer none for ae-sample & lc-none-only
    writeAggregate(dirB, "2026-12-06T06:00:00.000Z", "none", [
      { name: "ae-sample", arms: { with: [mkRun(0.95, 0.28, 55, 7)] } },
      { name: "lc-none-only", arms: { with: [mkRun(1.0, 0.15, 25, 5)] } },
    ]);
    // Even newer all-errored none for ae-sample (must NOT overwrite 06:00Z)
    writeAggregate(dirB, "2026-12-06T06:10:00.000Z", "none", [
      { name: "ae-sample", arms: { with: [mkRun(0, 0.1, 10, 2, "quota hit")] } },
    ]);

    const summary = summarizeResults({ resultsDirs: [dirA, dirB], casesDir, includeLegacy: false });
    assert.equal(summary.meta.casesTotal, 3);
    assert.equal(summary.meta.casesWithWithout, 2);
    assert.equal(summary.meta.casesSingleArmOnly, 1);

    const byName = Object.fromEntries(summary.cases.map((c) => [c.name, c]));
    assert.equal(byName["ae-sample"].withWithout.startedAt, "2026-12-06T05:00:00.000Z");
    assert.equal(byName["ae-sample"].withWithout.with.score, 1.0);
    assert.deepEqual(byName["ae-sample"].withWithout.delta.flags, ["COST_SPIKE"]);
    assert.equal(byName["ae-sample"].newerNone.startedAt, "2026-12-06T06:00:00.000Z");
    assert.equal(byName["ae-sample"].newerNone.with.score, 0.95);

    assert.equal(byName["bv-sample"].newerNone, null);
    assert.deepEqual(byName["bv-sample"].withWithout.delta.flags, ["LOW_ROI"]);
    assert.equal(byName["bv-sample"].withWithout.with.erroredRuns, 1);

    assert.equal(byName["lc-none-only"].withWithout, null);
    assert.equal(byName["lc-none-only"].newerNone.with.score, 1.0);

    assert.equal("dc-legacy-case" in byName, false);
    const withLegacy = summarizeResults({ resultsDirs: [dirA, dirB], casesDir, includeLegacy: true });
    assert.equal(withLegacy.cases.some((c) => c.name === "dc-legacy-case"), true);

    assert.equal(summary.skippedErrored.length, 2);
    const md = formatMarkdown(summary);
    assert.doesNotMatch(md, /\/Users\//);
    for (const pat of [/<local-path>/, /`COST_SPIKE`/, /`LOW_ROI`/, /Newer Single-Arm Checks/]) assert.match(md, pat);
  });

  it("sanitizes local user paths from arbitrary text and supports CLI JSON/Markdown output", (t) => {
    assert.equal(sanitizeText("fail at /Users/alice/dev/repo/a.ts and /private/tmp/e-123/out"), "fail at <local-path> and <tmp-path>");

    const { casesDir, dirA } = makeTempFixture(t);
    writeAggregate(dirA, "2026-12-06T05:00:00.000Z", "with-without", [
      { name: "ae-sample", arms: { with: [mkRun(1, 0.2, 30, 5)], without: [mkRun(0.5, 0.15, 25, 4)] } },
    ]);
    const jsonOut = execFileSync(process.execPath, [SCRIPT, "--results-dir", dirA, "--cases-dir", casesDir, "--format", "json"], { encoding: "utf8" });
    assert.equal(JSON.parse(jsonOut).meta.casesWithWithout, 1);
    assert.doesNotMatch(jsonOut, /\/Users\//);
  });

  it("resolves default --cases-dir and --results-dir relative to repo root when invoked from outside cwd", () => {
    const jsonOut = execFileSync(process.execPath, [SCRIPT, "--format", "json"], { cwd: os.tmpdir(), encoding: "utf8" });
    const parsed = JSON.parse(jsonOut);
    assert.ok(parsed.meta.casesTotal >= 40, `Expected active cases from repo root, got ${parsed.meta.casesTotal}`);
    assert.doesNotMatch(jsonOut, /\/Users\//);
  });
});
