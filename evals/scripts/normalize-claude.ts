#!/usr/bin/env node
// Convert a local, trusted plugin eval --keep-temp result without modifying
// Claude's report or rerunning the model. Preserve the native fields separately.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { stageWorkspace, snapshotWorkspace, diffWorkspace } from "./run-agy-eval.mjs";
import { assess, checksWorkspace, gradeExecution, PROTOCOL } from "./assessment.ts";
import { parseCaseYaml } from "./validate-evals.mjs";
import { traceEvidence } from "./trace-evidence.ts";
import { verifyReviewEvidence } from "./review-evidence.ts";
import { discoverOracles, measureOutcome, resolveRunWorkspace, withUnsealedRunRoot } from "./run-outcome-eval.mjs";

type Grader = Parameters<typeof gradeExecution>[0][number] & { judgeVotes?: boolean[] };
type NativeRun = { tracePath?: string, costUsd?: number, judgeCostUsd?: number, error?: string,
  skippedPaidGraders?: boolean, changedFiles?: Record<string,string[]>, graders: Grader[], score?: number, passed?: boolean };

// The parent usage counters omit work done by subagents. modelUsage
// already includes the parent, so the two sources must never be added.
type Counts = Record<string, number>;
function tokenUsage(result?: { usage?: Counts, modelUsage?: Record<string, Counts> }) {
  const models = Object.values(result?.modelUsage ?? {});
  const parent = result?.usage;
  const counters = models.length
    ? models.flatMap(m => [m?.inputTokens, m?.outputTokens, m?.cacheReadInputTokens, m?.cacheCreationInputTokens])
    : [parent?.input_tokens, parent?.output_tokens, parent?.cache_read_input_tokens ?? 0, parent?.cache_creation_input_tokens ?? 0];
  if (!counters.every((n): n is number => Number.isSafeInteger(n) && n >= 0)) return null;
  const total = counters.reduce((a, b) => a + b, 0);
  if (!Number.isSafeInteger(total)) return null;
  return { ...parent, total_tokens: total, tokenSource: models.length ? "modelUsage" : "usage" };
}

export function normalizeRun(run: NativeRun, trace: string, outcome: ReturnType<typeof measureOutcome>, model?: string, required: string[] = []) {
  const evidence = traceEvidence("claude", trace);
  const events = [];
  let malformed = false;
  for (const line of trace.trim().split("\n").filter(Boolean)) {
    try {
      const event = JSON.parse(line);
      if (typeof event?.type === "string") events.push(event);
      else malformed = true;
    } catch { malformed = true; }
  }
  const last = events.findLast(e => e.type === "result" && !e.parent_tool_use_id);
  const graders = gradeExecution(run.graders.map(g => {
    if (/^(skill_fired|both_skills_fired|no_skill_overtrigger)$/.test(g.name)) return { ...g, scored: false, withOnly: true };
    if (g.judgeVotes && (!Array.isArray(g.judgeVotes) || !g.judgeVotes.length || !g.judgeVotes.every(v => typeof v === "boolean"))) {
      return { ...g, errorKind: "judge_error", scored: false, passed: null };
    }
    return g;
  }), evidence.commands, evidence.reviewAfterChange);
  // Check native names before trace grading renames shell and review gates.
  const expected = new Set(required);
  if (expected.has("independent_verify_reported")) expected.add("spawned_independent_verifier");
  const omitted = [...expected].filter(name => !run.graders.some(g => g.name === name && typeof g.passed === "boolean"));
  for (const name of omitted) {
    if (!run.graders.some(g => g.name === name)) graders.push({ name, passed: null, scored: false, errorKind: "unscored" });
  }
  const assessment = assess(graders, outcome, run.changedFiles);
  const timedOut = /^timed out after /i.test(run.error ?? "");
  const errorKind = model && evidence.actualModel && model !== evidence.actualModel ? "model_mismatch"
    : timedOut ? (evidence.actualModel ? "timeout" : "unverified_model")
    : run.error || malformed || !last || last.is_error ? "harness_error"
    : !evidence.actualModel ? "unverified_model"
    : run.skippedPaidGraders || omitted.length ? "unscored" : assessment.errorKind;
  return {
    ...run, ...evidence, ...assessment, graders, outcome,
    omitted, native: { score: run.score, passed: run.passed, costUsd: run.costUsd },
    score: errorKind ? null : assessment.score, passed: errorKind ? null : assessment.passed,
    error: run.error || errorKind, errorKind,
    // The plugin's run cost already includes the judge. The trace's result excludes it.
    costUsd: last?.total_cost_usd ?? null,
    usage: tokenUsage(last),
    judgeVotes: run.graders.reduce((sum,g) => sum + (g.judgeVotes?.length ?? 0), 0),
  };
}

export function normalizeClaude(data: { suite: { modelOverride?: string }, claudeVersion: string,
  cases: { name: string, arms: Record<string, NativeRun[]> }[], aggregates?: unknown }, experiment: string,
  casesDir = path.resolve(import.meta.dirname, "../behavior")) {
  const oracles = new Map(discoverOracles(casesDir).map(o => [o.caseName,o]));
  const expected = new Map<string, string[]>();
  const baselines = new Map<string, ReturnType<typeof snapshotWorkspace>>();
  for (const c of data.cases) {
    if (!/^[a-z0-9-]+$/.test(c.name)) continue;
    const file = path.resolve(casesDir, c.name, "case.yaml");
    if (!fs.existsSync(file)) continue;
    const parsedCase = parseCaseYaml(fs.readFileSync(file, "utf8"));
    const { graders } = parsedCase;
    // The native result can omit changedFiles. Rebuild the trusted starting
    // files once per case, independent of any commits made during the run.
    // The scheduling pair derives its contents from the clock. Only
    // the original diff is valid for those cases.
    if (checksWorkspace(graders) && !parsedCase.tags.includes("pair-order")) {
      const runRoot = fs.mkdtempSync(path.join(os.tmpdir(), "eval-baseline-"));
      try {
        const { before } = stageWorkspace({ runRoot, caseDir: path.dirname(file), parsedCase, arm: "without" });
        baselines.set(c.name, before);
      } finally { fs.rmSync(runRoot, { recursive: true, force: true }); }
    }
    expected.set(c.name, graders.filter(g => g.tool !== "Skill").map(g => g.name));
  }
  const cases = data.cases.map(c => ({ ...c,
    arms: Object.fromEntries(Object.entries(c.arms).map(([arm, runs]) => [arm, runs.map((run,index) => {
      if (!run.tracePath) throw new Error("Use claude plugin eval --keep-temp to retain evidence");
      const file = run.tracePath;
      return withUnsealedRunRoot(path.dirname(path.dirname(file)), () => {
        const cwd = resolveRunWorkspace(run, { caseName: c.name, arm, index });
        const oracle = oracles.get(c.name);
        const outcome = !oracle ? null : cwd ? measureOutcome(cwd, oracle) : { status: "missing_workspace", passed: null, detail: "Missing workspace" };
        const baseline = baselines.get(c.name);
        const changedFiles = baseline && cwd ? diffWorkspace(baseline, snapshotWorkspace(cwd)) : run.changedFiles;
        const graders = run.graders.map(g => verifyReviewEvidence(g, cwd));
        return normalizeRun({ ...run, changedFiles, graders }, fs.readFileSync(file,"utf8"), outcome, data.suite.modelOverride, expected.get(c.name));
      });
    })])),
  }));
  const { aggregates: _nativeAggregates, ...original } = data;
  return { ...original, harness: "claude", harnessVersion: data.claudeVersion, cases,
    suite: { ...data.suite, harness: "claude", protocol: PROTOCOL, experiment } };
}

if (import.meta.main) {
  const [, , source, target, experiment = "baseline"] = process.argv;
  if (!source || !target) throw new Error("Usage: normalize-claude.ts <source> <new-result-file> [experiment]");
  const result = normalizeClaude(JSON.parse(fs.readFileSync(source,"utf8")), experiment);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify(result,null,2) + "\n", { flag: "wx", mode: 0o600 });
}
