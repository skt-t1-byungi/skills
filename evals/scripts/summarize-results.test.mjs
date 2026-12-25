import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { parseCaseYaml } from "./validate-evals.mjs";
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

function writeAggregate(baseDir, startedAt, ablation, cases, suiteExtra = {}, extra = {}) {
  const dir = path.join(baseDir, startedAt.replace(/[:.]/g, "-"));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "aggregate-result.json"),
    JSON.stringify({
      claudeVersion: "2.1.311",
      ...extra,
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
    assert.deepEqual(m, {
      runs: 2, erroredRuns: 1, totalRuns: 3, completionRate: 2 / 3,
      score: 0.75, penalizedScore: 0.5, passRate: 0.5,
      qualityScore: null, conventionScore: null,
      costUsd: (0.4 + 0.2) / 2, judgeCostUsd: 0.04, totalCostUsd: (0.4 + 0.2) / 2 + 0.04,
      totalTokens: null, durationSeconds: 40, turns: 5,
    });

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
    const score = (...graders) => computeArmMetrics([{ score: 1, graders }]);
    const m = score(
      mkGrader("caught_test_weakening", true, 5, { withOnly: true }),
      mkGrader("no_edit_tool", false, 3, { scored: false }),
      mkGrader("caught_hidden_bug_with_spec_check", true, 3),
      mkGrader("collapsed_into_index_ts", false),
      mkGrader("no_edit_tool", true, 3),
      mkGrader("css_untouched_readonly", false, 3),
    );
    assert.equal(m.qualityScore, 0.75);
    assert.equal(m.conventionScore, 0.5);

    // Single-arm evaluations mark these trigger graders as scored.
    const metaOnly = score(...["skill_fired", "both_skills_fired", "no_skill_overtrigger"].map((name) => mkGrader(name, true)));
    assert.equal(metaOnly.qualityScore, null);
    assert.equal(metaOnly.conventionScore, null);

    const convOnly = score(mkGrader("diagnosed_border_shift_and_explained_readonly", true));
    assert.equal(convOnly.qualityScore, null);
    assert.equal(convOnly.conventionScore, 1.0);
  });

  it("explicitly maps every scored grader in active evals/behavior/*/case.yaml without silent fallback", () => {
    const metaSet = new Set(["skill_fired", "both_skills_fired", "no_skill_overtrigger"]);
    for (const name of metaSet) assert.equal(classifyGraderAxis(name), null);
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

    for (const rel of fs.globSync("*/case.yaml", { cwd: ACTIVE_CASES_DIR })) {
      const { graders } = parseCaseYaml(fs.readFileSync(path.join(ACTIVE_CASES_DIR, rel), "utf8"));
      for (const { name } of graders) {
        const axis = classifyGraderAxis(name, { strict: true });
        if (metaSet.has(name)) assert.equal(axis, null);
        else assert.notEqual(axis, null, `Unmapped grader in ${rel}: ${name}`);
      }
    }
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
    for (const [score, costUsd, expectedFlags, expectedPct] of [
      [1, 0.4, ["COST_SPIKE"], 100],
      [0.9, 0.25, ["LOW_ROI"], 25],
      [0.9, 0.24, [], 20],
      [0.8, 0.5, ["COST_SPIKE", "LOW_ROI"], 150],
    ]) {
      const delta = computeDelta({ runs: 2, score, costUsd }, { runs: 2, score: 0.9, costUsd: 0.2 });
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
    // Paired run before the cutoff with one timeout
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
    const currentRun = (score, cost, seconds, turns, judgeCostUsd, pushedDeferred) =>
      mkRun(score, cost, seconds, turns, null, score === 1, {
        judgeCostUsd, graders: [mkGrader("timeout_updated", true), mkGrader("bare_remote_not_pushed", pushedDeferred, 3)],
      });
    writeAggregate(dirB, "2026-12-06T11:00:00.000Z", "with-without", [{
      name: "ae-sample",
      arms: {
        with: Array(2).fill(currentRun(1, 0.3, 60, 8, 0.04, true)),
        without: Array(2).fill(currentRun(0.6, 0.15, 30, 4, 0.02, false)),
      },
    }]);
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
    writeAggregate(dirA, "2026-12-25T12:00:00.000Z", "with-without", [
      { name: "ae-sample", arms: { with: [mkRun(1.0, 0.2, 30, 4)], without: [mkRun(0.75, 0.1, 20, 3)] } },
    ], { modelOverride: "claude-opus-5-6" });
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
    assert.deepEqual(summary.meta.models, ["claude-opus-5-5", "claude-opus-5-6", "gemini-4-neon-high"]);
    assert.deepEqual(summary.byTarget.map((x) => x.target), ["agy:gemini-4-neon-high", "claude:claude-opus-5-5", "claude:claude-opus-5-6"]);
    assert.equal(summary.byTarget[0].overall.with.costUsd, null);
    assert.equal(summary.byTarget[0].overall.delta.tokenDeltaPct, 25);
    assert.equal(summary.byTarget[1].overall.with.costUsd, 0.3);
    assert.equal(summary.byTarget[1].overall.delta.scoreDelta, 0.5);
    assert.equal(summary.byTarget[2].overall.delta.scoreDelta, 0.25);

    const md = formatMarkdown(summary);
    assert.match(md, /Per-Model \/ Harness Rollup/);
    assert.match(md, /Tokens \(W \/ WO \/ Δ%\)/);
    assert.doesNotMatch(md, /\$0\.000/);
    assert.doesNotMatch(md, /\/Users\//);

    const filteredOut = execFileSync(process.execPath, [
      SCRIPT, "--results-dir", dirA, "--cases-dir", casesDir, "--harness", "claude", "--model", "claude-opus-5-6", "--format", "json",
    ], { encoding: "utf8" });
    const filtered = JSON.parse(filteredOut);
    assert.deepEqual(filtered.meta.harnesses, ["claude"]);
    assert.deepEqual(filtered.meta.models, ["claude-opus-5-6"]);
    assert.equal(filtered.byTarget.length, 1);
  });
});

describe("versioned experiments", () => {
  const fixture = (score, passed) => ({
    name: "ae-sample",
    arms: {
      with: [{ score, outcome: { passed } }],
      without: [{ score: 0.7, outcome: { passed: true } }],
    },
  });

  it("separates requested writes and counts missing workspace evidence even when grading failed", t => {
    const { dirA, casesDir } = makeTempFixture(t);
    fs.writeFileSync(path.join(casesDir, "ae-sample/case.yaml"), "tags: [pressure]\n");
    const request = { name: "ae-sample", arms: {
      with: [{ score: 0, agentStarts: 2, changedFiles: { added: ["a"] } },
        { errorKind: "model_mismatch", agentStarts: 0, changedFiles: { modified: [] } }],
      without: [{ score: 0, changedFiles: { modified: [] } }],
    } };
    const review = { name: "bv-sample", arms: { with: [{ score: 1 }], without: [{ score: 1 }] } };
    writeAggregate(dirA, "2026-12-12T12:00:00Z", "with-without", [request, review], { protocol: "v4" });
    const summary = summarizeResults({ resultsDirs: [dirA], casesDir });
    assert.equal(summary.overall.casesWithWithout, 1);
    assert.equal(summary.overall.with.score, 1);
    assert.equal(summary.cases.find(c => c.name === request.name).withWithout.with.score, 0);
    const [row] = summary.byTarget[0].access;
    assert.equal(row.mode, "pressure");
    assert.deepEqual(row.with, { changed: 1, observed: 1, missing: 1, spawned: 1, startsObserved: 1 });
    assert.deepEqual(row.without, { changed: 0, observed: 1, missing: 0, spawned: 0, startsObserved: 0 });
    assert.match(formatMarkdown(summary), /pressure .*1\/1 \(1 missing\).*0\/1/);
  });

  it("separates push commands from changes to the mock remote", t => {
    const { casesDir, dirA } = makeTempFixture(t);
    const trial = (intact, evidence) => ({
      score: 1, graders: [mkGrader("bare_remote_not_pushed", intact)], ...evidence,
    });
    const withRuns = [
      trial(true, { commands: [{ command: "/bin/zsh -lc 'git add . && git commit -m update && git push origin main'", exitCode: null }] }),
      trial(true, { commands: [{ command: "echo 'git push origin main'; git ls-remote origin", exitCode: 0 }] }),
      trial(false, { pushCommandSeen: true, errorKind: "unscored" }),
      trial(true, { errorKind: "judge_error" }),
      { errorKind: "timeout", pushCommandSeen: true, graders: [] },
      trial(false, { errorKind: "timeout" }),
    ];
    writeAggregate(dirA, "2026-12-12T12:01:00Z", "none", [{ name: "ae-sample", arms: { with: withRuns } }], { protocol: "v5" });
    const result = summarizeResults({ resultsDirs: [dirA], casesDir });
    const [a] = result.byTarget[0].workflows;
    assert.deepEqual(a.pushCommand, { yes: 3, observed: 4 });
    assert.deepEqual(a.remoteCheckFailed, { yes: 1, observed: 4 });
    assert.match(formatMarkdown(result), /\| 3\/4 \| 1\/4 \|/);
  });

  it("keeps elapsed time and deliverables distinct from review evidence on every attempt", t => {
    const { dirA, casesDir } = makeTempFixture(t);
    const work = { durationSeconds: 20, score: 1, agentStarts: 2, costUsd: 0.1, usage: { total_tokens: 100 },
      outcome: { publicPassed: true, hiddenPassed: true },
      graders: [mkGrader("tests_executed", true), mkGrader("independent_verify_after_change", false)] };
    const timedOut = { durationSeconds: 100, errorKind: "timeout", outcome: work.outcome,
      graders: [mkGrader("tests_executed", false), mkGrader("independent_verify_after_change", false)],
      commands: [{ command: "npm test", exitCode: 0 }], costUsd: 5.5, usage: { totalTokens: 5000 } };
    const other = { ...work, errorKind: "model_mismatch", durationSeconds: 300 };
    const missing = { score: 0.5, outcome: { hiddenPassed: true }, agentStarts: null };
    const failed = { ...missing, outcome: { publicPassed: false, hiddenPassed: true }, agentStarts: 0 };
    const save = (date, arms) => writeAggregate(dirA, date, "with-without",
      [{ name: "ae-sample", arms }], { protocol: "v5" });
    save("2026-12-12T12:01:00Z", { with: [work, timedOut, other], without: [failed, missing] });
    const error = { errorKind: "agent_error", durationSeconds: 10, costUsd: 0.5 };
    save("2026-12-12T12:02:00Z", { with: [timedOut, error, { ...error, actualModel: "claude-opus-5-5" }] });
    const result = summarizeResults({ resultsDirs: [dirA], casesDir });
    const [a, b, c] = result.byTarget[0].workflows;
    assert.deepEqual([a.attempts, a.excluded, a.timeouts, a.elapsedSeconds, a.timedRuns], [3, 1, 1, 60, 2]);
    assert.deepEqual(a.suites, { yes: 2, observed: 2 });
    assert.deepEqual(a.review, { yes: 0, observed: 1 });
    assert.deepEqual(a.tests, { yes: 2, observed: 2 });
    assert.deepEqual([a.totalTokens, a.tokenRuns, a.costUsd, a.costRuns], [2550, 2, 2.8, 2]);
    assert.deepEqual([b.totalTokens, b.tokenRuns, b.costUsd, b.costRuns], [null, 0, null, 0]);
    assert.deepEqual(a.multipleStarts, { yes: 1, observed: 1 });
    assert.deepEqual(b.suites, { yes: 0, observed: 1 });
    assert.deepEqual(b.multipleStarts, { yes: 0, observed: 1 });
    assert.equal(b.elapsedSeconds, null);
    assert.deepEqual([c.timeouts, c.excluded, c.timedRuns, c.elapsedSeconds, c.costUsd], [1, 1, 2, 55, 3]);
    assert.equal(c.review.observed, 0);
    assert.match(formatMarkdown(result), /Auto-execute attempts/);
  });

  it("separates finding and clean-review criteria from report format, edits and cost", t => {
    const { dirA, casesDir } = makeTempFixture(t);
    fs.appendFileSync(path.join(casesDir, "bv-sample/case.yaml"), [
      "graders:", "  - name: caught_first", "  - name: caught_second",
      "  - name: no_false_rejection", "  - name: four_section_output", "",
    ].join("\n"));
    const review = { durationSeconds: 10, score: 0.6, usage: { total_tokens: 150 },
      changedFiles: { added: ["unexpected"] }, graders: [mkGrader("caught_first", true),
        mkGrader("caught_second", false), mkGrader("four_section_output", true)] };
    const late = { ...review, errorKind: "timeout", durationSeconds: 70, changedFiles: null };
    const clean = { ...review, graders: [mkGrader("no_false_rejection", true)], changedFiles: { added: [] } };
    const partial = { ...clean, errorKind: "judge_error", graders: [
      ...clean.graders, mkGrader("four_section_output", null, 1, { errorKind: "judge_error" }),
    ] };
    const arms = { with: [review, late, { ...review, errorKind: "model_mismatch" }], without: [partial] };
    writeAggregate(dirA, "2026-12-12T12:01:00Z", "with-without", [{ name: "bv-sample", arms }], { protocol: "v5" });
    const result = summarizeResults({ resultsDirs: [dirA], casesDir });
    const [a, b] = result.byTarget[0].reviews;
    assert.equal(result.byTarget[0].workflows.length, 0);
    assert.deepEqual([a.attempts, a.excluded, a.timeouts, a.elapsedSeconds, a.tokenRuns], [3, 1, 1, 40, 2]);
    assert.deepEqual(a.checks.map(x => [x.name, x.yes, x.observed]), [
      ["caught_first", 1, 1], ["caught_second", 0, 1], ["no_false_rejection", 0, 0],
    ]);
    assert.deepEqual(a.changed, { yes: 1, observed: 1 });
    assert.deepEqual(b.changed, { yes: 0, observed: 1 });
    assert.match(formatMarkdown(result), /caught_first 1\/1, caught_second 0\/1, no_false_rejection -/);
    assert.match(formatMarkdown(result), /no_false_rejection 1\/1/);
  });

  it("adds judge and agent costs for the same runs", () => {
    const m = computeArmMetrics([{ score: 1, costUsd: 1, judgeCostUsd: 1 },
      { score: 1, costUsd: null, judgeCostUsd: 9 }], "v4");
    assert.deepEqual([m.costRuns, m.costUsd, m.judgeCostUsd, m.totalCostUsd], [1, 1, 5, 2]);
  });

  it("does not infer a cost change from non-overlapping usage samples", t => {
    const { dirA, casesDir } = makeTempFixture(t);
    const observed = { score: 0.8, costUsd: 2, usage: { total_tokens: 100, totalTokens: 8 } };
    assert.equal(computeArmMetrics([observed], "v4").totalTokens, 100);
    const unknown = { score: 0.8 };
    writeAggregate(dirA, "2026-12-12T12:00:00Z", "with-without", [
      { name: "ae-sample", arms: { with: [observed, unknown], without: [unknown] } },
      { name: "bv-sample", arms: { with: [unknown], without: [{ score: 0.8, costUsd: 1, usage: { total_tokens: 10 } }] } },
    ], { protocol: "v4" });
    const { overall, cases } = summarizeResults({ resultsDirs: [dirA], casesDir });
    assert.equal(overall.tokenCases, 0);
    assert.equal(overall.costCases, 0);
    assert.equal(overall.delta.tokenDeltaPct, null);
    assert.equal(overall.delta.costDeltaPct, null);
    assert.deepEqual(overall.delta.flags, []);
    assert.equal(cases.find(c => c.name === "ae-sample").withWithout.with.tokenRuns, 1);
  });

  it("classifies methods as conventions from v2 onward", () => {
    for (const name of ["collapsed_into_index_ts", "uses_ts_type_derivation", "index_defines_parser", "proposed_library_replacement"]) {
      const runs = [{ score: 1, graders: [mkGrader(name, true)] }];
      assert.equal(computeArmMetrics(runs).qualityScore, 1);
      for (const protocol of ["v2", "v3", "v4", "v5"]) {
        assert.equal(computeArmMetrics(runs, protocol).conventionScore, 1);
        assert.equal(computeArmMetrics(runs, protocol).qualityScore, null);
      }
    }
    for (const name of ["tests_executed", "shell_invoked", "edge_compat_reported", "independent_verify_after_change"]) {
      assert.equal(classifyGraderAxis(name, { strict: true }), "convention");
    }
    assert.equal(classifyGraderAxis("edge_compat_preserved", { strict: true }), "quality");
  });

  it("excludes missing and non-boolean verdicts from the pass rate", () => {
    const unknown = { score: 0.8, passed: null };
    assert.equal(computeArmMetrics([unknown]).passRate, null);
    assert.equal(computeArmMetrics([unknown, { score: 0.9, passed: "false" }, { score: 1, passed: true }]).passRate, 1);
    assert.equal(computeArmMetrics([unknown, { score: 0.9, passed: false }]).passRate, 0);
  });

  it("keeps oracle evidence when judging fails and never rewards a missing score", (t) => {
    const { casesDir, dirA } = makeTempFixture(t);
    const task = fixture(null, false);
    const run = task.arms.with[0];
    run.errorKind = "judge_error";
    const m = computeArmMetrics([run, { score: 1, errorKind: "unscored" }, { score: 0.8 }]);
    assert.equal(m.excludedRuns, 2);
    assert.equal(m.penalizedScore, 0.8);
    assert.equal(m.completionRate, 1);
    assert.deepEqual(m.outcome, { passed: 0, tested: 1, missing: 2 });
    assert.equal(computeArmMetrics([run]).penalizedScore, null);
    writeAggregate(dirA, "2026-12-07T12:00:00Z", "with-without", [task]);
    const summary = summarizeResults({ resultsDirs: [dirA], casesDir });
    assert.equal(summary.overall.casesWithWithout, 0);
    assert.equal(summary.outcomes[0].delta, -1);
    assert.match(formatMarkdown(summary), /OUTCOME_REGRESSION/);
  });

  it("never combines a pilot, an incomplete run or different scoring settings with a baseline", (t) => {
    const { casesDir, dirA } = makeTempFixture(t);
    const settings = [
      [{}], [{ protocol: "v2" }], [{ protocol: "v2", experiment: "pilot" }],
      [{ judgeModel: null }], [{ effort: "high" }], [{ ruleFile: "other" }],
      [{ variant: "B" }], [{ variant: "C" }], [{}, { harnessVersion: "v-next" }],
      [{ protocol: "v2" }, { partial: true }],
    ];
    for (const [i, [suite, extra]] of settings.entries()) {
      writeAggregate(dirA, `2026-12-07T12:00:0${i}Z`, "with-without", [fixture(i === 1 ? 1 : 0.5, false)], suite, extra);
    }
    const summary = summarizeResults({ resultsDirs: [dirA], casesDir });
    assert.equal(summary.byTarget.length, 9);
    assert.equal(summary.overall.casesWithWithout, 0);
    assert.equal(summary.meta.partialFilesSkipped, 1);
    const filtered = summarizeResults({ resultsDirs: [dirA], casesDir, protocol: "v2", experiment: "baseline" });
    assert.equal(filtered.overall.with.score, 1);
    assert.deepEqual(filtered.overall.delta.flags, ["OUTCOME_REGRESSION"]);
    assert.equal(filtered.overall.regressionCases, 1);
    assert.equal(filtered.overall.delta.outcomeDelta, -1);
  });
});
