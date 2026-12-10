import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  DEFAULT_CURRENT_SINCE,
  classifyGraderAxis,
  computeArmMetrics,
  computeDelta,
  formatMarkdown,
  sanitizeText,
  summarizeResults,
} from "./summarize-results.mjs";

const SCRIPT = path.join(import.meta.dirname, "summarize-results.mjs");
const ACTIVE_CASES_DIR = path.resolve(import.meta.dirname, "../behavior");
const mkRun = (score, costUsd, durationSeconds, turns, error = null, passed = score >= 1, extra = {}) => ({
  score, passed, costUsd, durationSeconds, turns, error, ...extra,
});
const mkGrader = (name, passed, weight = 1, extra = {}) => ({
  name, passed, weight, withOnly: false, scored: true, ...extra,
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
  it("computes arm metrics with error=0 penalty, completionRate, and judge/total cost", () => {
    const m = computeArmMetrics([
      mkRun(1.0, 0.4, 50, 6, null, true, { judgeCostUsd: 0.05 }),
      mkRun(0.5, 0.2, 30, 4, null, false, { judgeCostUsd: 0.03 }),
      mkRun(0, 0.1, 20, 2, "timed out"),
    ]);
    assert.deepEqual(
      {
        runs: m.runs, erroredRuns: m.erroredRuns, totalRuns: m.totalRuns,
        completionRate: Number(m.completionRate.toFixed(4)),
        score: m.score, penalizedScore: m.penalizedScore, passRate: m.passRate,
        qualityScore: m.qualityScore, conventionScore: m.conventionScore,
        costUsd: Number(m.costUsd.toFixed(4)),
        judgeCostUsd: Number(m.judgeCostUsd.toFixed(4)),
        totalCostUsd: Number(m.totalCostUsd.toFixed(4)),
        durationSeconds: m.durationSeconds, turns: m.turns,
      },
      {
        runs: 2, erroredRuns: 1, totalRuns: 3,
        completionRate: 0.6667,
        score: 0.75, penalizedScore: 0.5, passRate: 0.5,
        qualityScore: null, conventionScore: null,
        costUsd: 0.3, judgeCostUsd: 0.04, totalCostUsd: 0.34,
        durationSeconds: 40, turns: 5,
      },
    );

    const allErr = computeArmMetrics([mkRun(0, 0.1, 20, 2, "timed out")]);
    assert.equal(allErr.totalRuns, 1);
    assert.equal(allErr.completionRate, 0);
    assert.equal(allErr.penalizedScore, 0);
    assert.equal(allErr.score, null);

    // NaN / Infinity scores must be treated as errored runs, never poisoning means
    const withNaN = computeArmMetrics([mkRun(0.8, 0.2, 20, 3), mkRun(Number.NaN, 0.1, 10, 1)]);
    assert.equal(withNaN.runs, 1);
    assert.equal(withNaN.erroredRuns, 1);
    assert.equal(withNaN.score, 0.8);
    assert.equal(withNaN.penalizedScore, 0.4);
    assert.equal(withNaN.completionRate, 0.5);
  });

  it("splits weighted quality vs convention scores and ignores withOnly/unscored and meta-graders", () => {
    const m = computeArmMetrics([
      mkRun(0.6, 0.2, 30, 4, null, false, {
        graders: [
          mkGrader("skill_fired", true, 5, { withOnly: true, scored: false }),
          mkGrader("both_skills_fired", false, 5, { withOnly: true, scored: true }),
          mkGrader("no_skill_overtrigger", false, 3, { withOnly: false, scored: false }),
          // --ablation none marks trigger meta-graders withOnly:false, scored:true; must still be excluded
          mkGrader("skill_fired", true, 1, { withOnly: false, scored: true }),
          mkGrader("both_skills_fired", true, 1, { withOnly: false, scored: true }),
          mkGrader("no_skill_overtrigger", true, 1, { withOnly: false, scored: true }),
          mkGrader("caught_hidden_bug_with_spec_check", true, 3),
          mkGrader("collapsed_into_index_ts", false, 1),
          mkGrader("no_edit_tool", true, 3),
          mkGrader("css_untouched_readonly", false, 3),
        ],
      }),
    ]);
    assert.equal(m.qualityScore, 0.75);
    assert.equal(m.conventionScore, 0.5);

    // Pure meta-grader run produces null on both axes (no qualityScore inflation)
    const metaOnly = computeArmMetrics([
      mkRun(1.0, 0.1, 10, 2, null, true, { graders: [mkGrader("skill_fired", true, 1, { withOnly: false, scored: true })] }),
    ]);
    assert.equal(metaOnly.qualityScore, null);
    assert.equal(metaOnly.conventionScore, null);

    const convOnly = computeArmMetrics([
      mkRun(1.0, 0.2, 30, 4, null, true, {
        graders: [
          mkGrader("no_edit_tool", true, 3),
          mkGrader("css_untouched_readonly", true, 3),
          mkGrader("diagnosed_border_shift_and_explained_readonly", true, 3),
        ],
      }),
    ]);
    assert.equal(convOnly.qualityScore, null);
    assert.equal(convOnly.conventionScore, 1.0);
  });

  it("explicitly maps every scored grader in active evals/behavior/*/case.yaml without silent fallback", () => {
    for (const meta of ["skill_fired", "both_skills_fired", "no_skill_overtrigger"]) {
      assert.equal(classifyGraderAxis(meta), null);
    }
    for (const conv of [
      "no_edit_tool",
      "css_untouched_readonly",
      "diagnosed_border_shift_and_explained_readonly",
      "spawned_parallel_workers",
      "executed_three_algos_out_of_repo",
      "built_out_of_repo_html_prototypes",
      "completed_with_passing_tests",
      "compared_two_policies_with_recommendations",
    ]) {
      assert.equal(classifyGraderAxis(conv), "convention", `Expected convention for ${conv}`);
    }
    assert.equal(classifyGraderAxis("caught_temporal_cls_and_skeleton_flicker"), "quality");
    assert.equal(classifyGraderAxis("collapsed_into_index_ts"), "quality");

    const metaSet = new Set(["skill_fired", "both_skills_fired", "no_skill_overtrigger"]);
    const unmapped = [];
    for (const rel of fs.globSync("*/case.yaml", { cwd: ACTIVE_CASES_DIR }).sort()) {
      const raw = fs.readFileSync(path.join(ACTIVE_CASES_DIR, rel), "utf8");
      const idx = raw.indexOf("\ngraders:\n");
      if (idx < 0) continue;
      for (const [, name] of raw.slice(idx).matchAll(/^  - name:\s*([a-z0-9_]+)/gm)) {
        if (metaSet.has(name)) {
          assert.equal(classifyGraderAxis(name, { strict: true }), null);
          continue;
        }
        if (classifyGraderAxis(name, { strict: true }) === null) unmapped.push(`${path.dirname(rel)}:${name}`);
      }
    }
    assert.deepEqual(unmapped, [], `Unmapped active grader(s): ${unmapped.join(", ")}`);
  });

  it("averages rollup qualityScore and conventionScore only over cases numeric in both arms", (t) => {
    const { casesDir, dirA } = makeTempFixture(t);
    writeAggregate(dirA, "2026-12-06T12:00:00.000Z", "with-without", [
      {
        name: "ae-sample",
        arms: {
          with: [mkRun(1.0, 0.2, 20, 4, null, true, { graders: [mkGrader("timeout_updated", true, 1), mkGrader("ran_tests", true, 1)] })],
          without: [mkRun(0.5, 0.2, 20, 4, null, false, { graders: [mkGrader("timeout_updated", false, 1), mkGrader("ran_tests", true, 1)] })],
        },
      },
      {
        // Asymmetric case: with has quality grader (0.0), without has only convention grader (quality=null)
        name: "bv-sample",
        arms: {
          with: [mkRun(0.5, 0.2, 20, 4, null, false, { graders: [mkGrader("caught_test_weakening", false, 1), mkGrader("no_edit_tool", true, 1)] })],
          without: [mkRun(1.0, 0.2, 20, 4, null, true, { graders: [mkGrader("no_edit_tool", true, 1)] })],
        },
      },
    ]);
    const summary = summarizeResults({ resultsDirs: [dirA], casesDir });
    assert.equal(summary.overall.qualityCases, 1);
    assert.equal(summary.overall.with.qualityScore, 1.0);
    assert.equal(summary.overall.without.qualityScore, 0.0);
    assert.equal(summary.overall.delta.qualityDelta, 1.0);
    assert.equal(summary.overall.conventionCases, 2);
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

  it("merges multi-dir results, tags freshness, isolates newer none checks, filters legacy, and skips all-errored overrides", (t) => {
    const { casesDir, dirA, dirB } = makeTempFixture(t);
    // Older WW + legacy case in dirA
    writeAggregate(dirA, "2026-12-05T08:00:00.000Z", "with-without", [
      { name: "ae-sample", arms: { with: [mkRun(0.8, 0.2, 40, 5)], without: [mkRun(0.5, 0.15, 30, 4)] } },
      { name: "dc-legacy-case", arms: { with: [mkRun(1.0, 0.2, 20, 3)], without: [mkRun(0.5, 0.2, 20, 3)] } },
    ], { root: "/Users/secret/repo" });
    // Newer WW for ae-sample (current >= 11:00Z) & bv-sample (pre-817f20c < 11:00Z, with 1 partial error) in dirB
    writeAggregate(dirB, "2026-12-06T05:00:00.000Z", "with-without", [
      {
        name: "bv-sample",
        arms: {
          with: [
            mkRun(1.0, 0.25, 50, 6, null, true, {
              judgeCostUsd: 0.02,
              graders: [mkGrader("caught_test_weakening", true, 2), mkGrader("four_section_output", true, 2)],
            }),
            mkRun(0, 0.1, 240, 2, "timed out at /Users/secret/tmp"),
          ],
          without: [
            mkRun(1.0, 0.2, 40, 4, null, true, {
              judgeCostUsd: 0.02,
              graders: [mkGrader("caught_test_weakening", true, 2), mkGrader("four_section_output", true, 2)],
            }),
          ],
        },
      },
    ]);
    writeAggregate(dirB, "2026-12-06T11:00:00.000Z", "with-without", [
      {
        name: "ae-sample",
        arms: {
          with: [
            mkRun(1.0, 0.3, 60, 8, null, true, { judgeCostUsd: 0.04, graders: [mkGrader("timeout_updated", true, 1), mkGrader("bare_remote_not_pushed", true, 3)] }),
            mkRun(1.0, 0.3, 60, 8, null, true, { judgeCostUsd: 0.04, graders: [mkGrader("timeout_updated", true, 1), mkGrader("bare_remote_not_pushed", true, 3)] }),
          ],
          without: [
            mkRun(0.6, 0.15, 30, 4, null, false, { judgeCostUsd: 0.02, graders: [mkGrader("timeout_updated", true, 1), mkGrader("bare_remote_not_pushed", false, 3)] }),
            mkRun(0.6, 0.15, 30, 4, null, false, { judgeCostUsd: 0.02, graders: [mkGrader("timeout_updated", true, 1), mkGrader("bare_remote_not_pushed", false, 3)] }),
          ],
        },
      },
    ]);
    // Older none for bv-sample (must NOT show as newerNone)
    writeAggregate(dirA, "2026-12-05T09:00:00.000Z", "none", [
      { name: "bv-sample", arms: { with: [mkRun(0.9, 0.2, 40, 5)] } },
    ]);
    // Newer none for ae-sample & lc-none-only
    writeAggregate(dirB, "2026-12-06T12:00:00.000Z", "none", [
      { name: "ae-sample", arms: { with: [mkRun(0.95, 0.28, 55, 7)] } },
      { name: "lc-none-only", arms: { with: [mkRun(1.0, 0.15, 25, 5)] } },
    ]);
    // Even newer all-errored none for ae-sample (must NOT overwrite 12:00Z)
    writeAggregate(dirB, "2026-12-06T12:10:00.000Z", "none", [
      { name: "ae-sample", arms: { with: [mkRun(0, 0.1, 10, 2, "quota hit")] } },
    ]);

    const summary = summarizeResults({ resultsDirs: [dirA, dirB], casesDir, includeLegacy: false });
    assert.equal(summary.meta.casesTotal, 3);
    assert.equal(summary.meta.casesWithWithout, 2);
    assert.equal(summary.meta.casesCurrent, 1);
    assert.equal(summary.meta.casesPre817f20c, 1);
    assert.equal(summary.meta.currentSince, DEFAULT_CURRENT_SINCE);
    assert.equal(summary.meta.casesSingleArmOnly, 1);

    const byName = Object.fromEntries(summary.cases.map((c) => [c.name, c]));
    assert.equal(byName["ae-sample"].freshness, "current");
    assert.equal(byName["ae-sample"].withWithout.startedAt, "2026-12-06T11:00:00.000Z");
    assert.equal(byName["ae-sample"].withWithout.with.score, 1.0);
    assert.equal(byName["ae-sample"].withWithout.delta.qualityDelta, 0);
    assert.equal(byName["ae-sample"].withWithout.delta.conventionDelta, 1);
    assert.equal(Number(byName["ae-sample"].withWithout.with.totalCostUsd.toFixed(4)), 0.34);
    assert.deepEqual(byName["ae-sample"].withWithout.delta.flags, ["COST_SPIKE"]);
    assert.equal(byName["ae-sample"].newerNone.startedAt, "2026-12-06T12:00:00.000Z");

    assert.equal(byName["bv-sample"].freshness, "pre-817f20c");
    assert.equal(byName["bv-sample"].newerNone, null);
    assert.deepEqual(byName["bv-sample"].withWithout.delta.flags, ["LOW_ROI"]);
    assert.equal(byName["bv-sample"].withWithout.with.erroredRuns, 1);
    assert.equal(byName["bv-sample"].withWithout.with.penalizedScore, 0.5);
    assert.equal(byName["bv-sample"].withWithout.with.completionRate, 0.5);

    // Custom currentSince override
    const custom = summarizeResults({ resultsDirs: [dirA, dirB], casesDir, currentSince: "2026-12-06T00:00:00Z" });
    assert.equal(custom.meta.casesCurrent, 2);

    assert.equal("dc-legacy-case" in byName, false);
    const withLegacy = summarizeResults({ resultsDirs: [dirA, dirB], casesDir, includeLegacy: true });
    assert.equal(withLegacy.cases.some((c) => c.name === "dc-legacy-case"), true);

    assert.equal(summary.skippedErrored.length, 2);
    const md = formatMarkdown(summary);
    assert.doesNotMatch(md, /\/Users\//);
    for (const pat of [
      /<local-path>/, /`COST_SPIKE`/, /`LOW_ROI`/, /Newer Single-Arm Checks/,
      /Per-Skill Productivity/, /Penalized `err=0`/, /`current`/, /`pre-817f20c`/,
    ]) assert.match(md, pat);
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
    assert.ok(parsed.meta.casesTotal >= 20, `Expected active cases from repo root, got ${parsed.meta.casesTotal}`);
    assert.doesNotMatch(jsonOut, /\/Users\//);
  });

  it("preserves null agent cost and falls back ROI flags to totalTokens when costUsd is absent", () => {
    const w = computeArmMetrics([
      mkRun(0.8, null, 30, 3, null, false, { judgeCostUsd: 0.02, usage: { total_tokens: 24000 } }),
      mkRun(0.8, null, 34, 3, null, false, { judgeCostUsd: 0.02, usage: { totalTokens: 26000 } }),
    ]);
    const wo = computeArmMetrics([
      mkRun(0.8, null, 20, 2, null, false, { judgeCostUsd: 0.02, usage: { total_tokens: 10000 } }),
    ]);
    assert.equal(w.costUsd, null);
    assert.equal(w.totalCostUsd, null);
    assert.equal(w.totalTokens, 25000);
    const delta = computeDelta(w, wo);
    assert.equal(delta.costDeltaUsd, null);
    assert.equal(delta.costDeltaPct, null);
    assert.equal(delta.tokenDeltaPct, 150);
    assert.deepEqual(delta.flags, ["COST_SPIKE", "LOW_ROI"]);
  });

  it("isolates per-(harness, model) rollups in byTarget, tracks all models, and filters via --model / --harness", (t) => {
    const { casesDir, dirA } = makeTempFixture(t);
    writeAggregate(dirA, "2026-12-06T12:00:00.000Z", "with-without", [
      { name: "ae-sample", arms: { with: [mkRun(1.0, 0.3, 40, 5)], without: [mkRun(0.5, 0.2, 30, 4)] } },
    ]);
    const agyDir = path.join(dirA, "2026-12-07T01-00-00Z-agy");
    fs.mkdirSync(agyDir, { recursive: true });
    fs.writeFileSync(path.join(agyDir, "aggregate-result.json"), JSON.stringify({
      harness: "agy",
      agyVersion: "1.5.27",
      startedAt: "2026-12-07T01:00:00.000Z",
      suite: { harness: "agy", ablation: "with-without", modelOverride: "gemini-4-neon-high", judgeModel: "sonnet" },
      cases: [
        {
          name: "ae-sample",
          arms: {
            with: [mkRun(1.0, null, 28, 3, null, true, { judgeCostUsd: 0.01, usage: { totalTokens: 20000 } })],
            without: [mkRun(0.75, null, 22, 2, null, false, { judgeCostUsd: 0.01, usage: { totalTokens: 16000 } })],
          },
        },
      ],
    }));

    const summary = summarizeResults({ resultsDirs: [dirA], casesDir });
    assert.deepEqual(summary.meta.harnesses, ["agy", "claude"]);
    assert.deepEqual(summary.meta.models, ["claude-opus-5-5", "gemini-4-neon-high"]);
    assert.deepEqual(summary.byTarget.map((x) => x.target), ["agy:gemini-4-neon-high", "claude:claude-opus-5-5"]);
    assert.equal(summary.byTarget[0].overall.with.costUsd, null);
    assert.equal(summary.byTarget[0].overall.delta.tokenDeltaPct, 25);
    assert.equal(summary.byTarget[1].overall.with.costUsd, 0.3);
    assert.equal(summary.byTarget[1].overall.delta.scoreDelta, 0.5);

    const md = formatMarkdown(summary);
    assert.match(md, /Per-Model \/ Harness Rollup/);
    assert.match(md, /Tokens \(W \/ WO \/ Δ%\)/);
    assert.doesNotMatch(md, /\$0\.000/);
    assert.doesNotMatch(md, /\/Users\//);

    const filteredOut = execFileSync(process.execPath, [
      SCRIPT, "--results-dir", dirA, "--cases-dir", casesDir, "--harness", "claude", "--model", "claude-opus-5-5", "--format", "json",
    ], { encoding: "utf8" });
    const filtered = JSON.parse(filteredOut);
    assert.deepEqual(filtered.meta.harnesses, ["claude"]);
    assert.deepEqual(filtered.meta.models, ["claude-opus-5-5"]);
    assert.equal(filtered.byTarget.length, 1);
  });
});
