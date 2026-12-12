#!/usr/bin/env node
// Convert a local, trusted plugin eval --keep-temp result without modifying
// Claude's report or rerunning the model. Preserve the native fields separately.
import fs from "node:fs";
import path from "node:path";
import { assess, gradeExecution, PROTOCOL } from "./assessment.ts";
import { parseCaseYaml } from "./validate-evals.mjs";
import { traceEvidence } from "./trace-evidence.ts";
import { discoverOracles, measureOutcome, resolveRunWorkspace, withUnsealedRunRoot } from "./run-outcome-eval.mjs";

type Grader = Parameters<typeof gradeExecution>[0][number] & { judgeVotes?: boolean[] };
type NativeRun = { tracePath?: string, costUsd?: number, judgeCostUsd?: number, error?: string,
  skippedPaidGraders?: boolean, changedFiles?: Record<string,string[]>, graders: Grader[], score?: number, passed?: boolean };

export function normalizeRun(run: NativeRun, trace: string, outcome: ReturnType<typeof measureOutcome>, model?: string, expectedJudges: string[] = []) {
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
  const usage = last?.usage;
  const tokens = [usage?.input_tokens, usage?.output_tokens, usage?.cache_creation_input_tokens ?? 0, usage?.cache_read_input_tokens ?? 0];
  const graders = gradeExecution(run.graders.map(g => {
    if (/^(skill_fired|both_skills_fired|no_skill_overtrigger)$/.test(g.name)) return { ...g, scored: false, withOnly: true };
    if (g.judgeVotes && (!Array.isArray(g.judgeVotes) || !g.judgeVotes.length || !g.judgeVotes.every(v => typeof v === "boolean"))) {
      return { ...g, errorKind: "judge_error", scored: false, passed: null };
    }
    return g;
  }), evidence.commands, evidence.reviewAfterChange);
  const omitted = expectedJudges.filter(name => !graders.some(g => g.name === name && typeof g.passed === "boolean"));
  if (expectedJudges.includes("independent_verify_reported") && !graders.some(g => g.name === "independent_verify_after_change")) {
    omitted.push("spawned_independent_verifier");
  }
  const assessment = assess(graders, outcome, run.changedFiles);
  const errorKind = run.error || malformed || !last || last.is_error ? "harness_error"
    : !evidence.actualModel ? "unverified_model" : model && model !== evidence.actualModel ? "model_mismatch"
    : run.skippedPaidGraders || omitted.length ? "unscored" : assessment.errorKind;
  return {
    ...run, ...evidence, ...assessment, graders, outcome,
    omitted, native: { score: run.score, passed: run.passed, costUsd: run.costUsd },
    score: errorKind ? null : assessment.score, passed: errorKind ? null : assessment.passed,
    error: run.error || errorKind, errorKind,
    // The plugin's run cost already includes the judge. The trace's result excludes it.
    costUsd: last?.total_cost_usd ?? null,
    usage: tokens.every(Number.isSafeInteger) ? { ...usage, total_tokens: tokens.reduce((a,b) => a+b,0) } : null,
    judgeVotes: run.graders.reduce((sum,g) => sum + (g.judgeVotes?.length ?? 0), 0),
  };
}

export function normalizeClaude(data: { suite: { modelOverride?: string }, claudeVersion: string,
  cases: { name: string, arms: Record<string, NativeRun[]> }[], aggregates?: unknown }, experiment: string) {
  const oracles = new Map(discoverOracles().map(o => [o.caseName,o]));
  const expected = new Map<string, string[]>();
  for (const c of data.cases) {
    if (!/^[a-z0-9-]+$/.test(c.name)) continue;
    const file = path.resolve(import.meta.dirname, "../behavior", c.name, "case.yaml");
    if (!fs.existsSync(file)) continue;
    const { graders } = parseCaseYaml(fs.readFileSync(file, "utf8"));
    expected.set(c.name, graders.filter(g => g.type === "llm").map(g => g.name));
  }
  const cases = data.cases.map(c => ({ ...c,
    arms: Object.fromEntries(Object.entries(c.arms).map(([arm, runs]) => [arm, runs.map((run,index) => {
      if (!run.tracePath) throw new Error("Use claude plugin eval --keep-temp to retain evidence");
      const file = run.tracePath;
      return withUnsealedRunRoot(path.dirname(path.dirname(file)), () => {
        const cwd = resolveRunWorkspace(run, { caseName: c.name, arm, index });
        const oracle = oracles.get(c.name);
        const outcome = !oracle ? null : cwd ? measureOutcome(cwd, oracle) : { status: "missing_workspace", passed: null, detail: "Missing workspace" };
        return normalizeRun(run, fs.readFileSync(file,"utf8"), outcome, data.suite.modelOverride, expected.get(c.name));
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
