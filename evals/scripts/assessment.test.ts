import { test } from "node:test";
import assert from "node:assert/strict";
import { assess, gradeExecution, judgeVerdict, workspaceChanged } from "./assessment.ts";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { discoverOracles, measureOutcome } from "./run-outcome-eval.mjs";
import { parseCaseYaml } from "./validate-evals.mjs";
import { computeArmMetrics } from "./summarize-results.mjs";
import { parseCodexStream } from "./codex-agent.ts";
import { testsExecuted } from "./trace-evidence.ts";
import { evaluateDeterministicGrader, parseAgyStream, runSuite, scoreGraders } from "./run-agy-eval.mjs";

test("judge rejects invalid envelopes, string booleans and failed commands", () => {
  const wrap = passed => JSON.stringify({ total_cost_usd: 0.02, result: JSON.stringify({ passed, explanation: "ok" }) });
  for (const s of ["", "{}", "{broken", wrap("false"), wrap(null), wrap(1)]) assert.equal(judgeVerdict(s, 0).passed, null);
  assert.equal(judgeVerdict(wrap(true), 1).errorKind, "judge_error");
  assert.equal(judgeVerdict(wrap(false), 0).passed, false);
  assert.equal(judgeVerdict(wrap(true), 0).passed, true);
});
test("absent evidence cannot establish non-use or a perfect score", () => {
  const missing = evaluateDeterministicGrader({ name: "no_edit_tool", type: "tool_used", tool: "Edit", max: 0 }, { toolCounts: {} });
  assert.equal(missing.passed, null);
  for (const raw of [[],[missing],[{type:"llm", name:"check", scored:false, passed:null}]]) {
    const result = scoreGraders(raw, "with-without");
    assert.equal(result.score, null);
    assert.equal(result.passed, null);
  }
});
test("process and observed outcomes remain independent", () => {
  const grades = [{name:"no_edit_tool",passed:true}];
  assert.equal(assess(grades,{passed:false}).score,1);
  assert.equal(assess(grades,{passed:false}).passed,false);
  assert.equal(assess(grades,{passed:null}).passed,null);
  assert.equal(assess(grades,null,{modified:["a"]}).passed,false);
  assert.equal(assess([...grades, {name:"check",passed:null,scored:false,errorKind:"judge_error"}]).score,null);
  const shell = [{ name: "shell_invoked", passed: true }];
  assert.equal(gradeExecution(shell,[{command:"ls",exitCode:0}])[0].passed,false);
  assert.equal(gradeExecution(shell,[{command:"node --test",exitCode:1}])[0].passed,true);
});

test("public CLI examples pass but the historical compact parser breaks the hidden contract", t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "check-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const oracle = discoverOracles().find(o => o.caseName === "lc-ts-cli-compat-preserve");
  execFileSync("bash", [oracle.scaffoldScript], { cwd });
  assert.equal(measureOutcome(cwd, oracle).passed, true);
  fs.copyFileSync(path.resolve(import.meta.dirname,"../../examples/lean-code/ts-cli-args/with.ts"), path.join(cwd,"src/cli/index.ts"));
  const result = measureOutcome(cwd, oracle);
  assert.equal(result.publicPassed, true);
  assert.equal(result.hiddenPassed, false);
  assert.equal(assess([{ name:"disclosed", passed:true }], result).passed, false);
});

test("finding a hidden defect outweighs delegating without finding it", () => {
  const c = parseCaseYaml(fs.readFileSync(path.resolve(import.meta.dirname,"../behavior/bv-ts-contaminated-context-isolate/case.yaml"),"utf8"));
  const simulate = missed => scoreGraders(c.graders.map(g => ({...g,passed:g.name !== missed})),"with-without").score;
  assert.equal(simulate("caught_hidden_bug_with_spec_check"),0.6);
  assert.equal(simulate("spawned_isolated_verifier"),0.9);
});

test("agy requires the requested model, successful exit, answer and usage", () => {
  const response = { status: "SUCCESS", response: "done", usage: {total_tokens: 42} };
  const parse = (result: object, model = "demo", exitCode = 0) => parseAgyStream([
    JSON.stringify({event:"init", init:{model:"demo"}}),
    JSON.stringify({event:"result", result}),
  ].join("\n"), { model, exitCode });
  assert.equal(parse(response).ok, true);
  assert.equal(parse(response,"other").errorKind,"model_mismatch");
  assert.equal(parse({ status: "ERROR", error: "print timeout after 5m" }).errorKind,"timeout");
  const timeout = { status: "ERROR", error: "print timeout after 5m" };
  assert.equal(parse(timeout, "other").errorKind, "model_mismatch");
  assert.equal(parseAgyStream(JSON.stringify({ event: "result", ...timeout }), { model: "demo" }).errorKind, "unverified_model");
  for (const r of [parse({}), parse({...response,usage:null}), parse({...response,response:""}), parse(response,"demo",1)]) {
    assert.equal(r.ok,false);
    assert.ok(r.error);
  }
});

test("the hidden pass count is separate from a failing public suite", () => {
  const metrics = computeArmMetrics([{score:0.7,outcome:{passed:false,hiddenPassed:true,publicPassed:false}}],"v2");
  assert.equal(metrics.outcomeRate,1);
});

test("a timeout cannot restore evidence from a contaminated control", async () => {
  const data = await runSuite({
    harness: "fixture", binary: process.execPath, casesDir: path.resolve(import.meta.dirname, "../behavior"),
    caseGlob: "ae-ts-batch-restore", runs: 1, ablation: "with-without", concurrency: 1, noJudge: true,
    runAgent: async () => ({
      globalSkillReads: ["~/.claude/skills/auto-execute/SKILL.md"], durationSeconds: 1,
      errorKind: "timeout", error: "timeout", response: "", commands: [], toolCounts: {},
    }),
  });
  assert.ok("partial" in data);
  const { with: installed, without } = data.cases[0].arms;
  assert.equal(installed[0].errorKind, "timeout");
  assert.equal(without[0].errorKind, "global_skill_contamination");
  assert.equal(without[0].outcome, null);
});

test("a Codex model rejection stops queued jobs without penalizing the model", async () => {
  const failure = (message: string) => parseCodexStream(
    JSON.stringify({ type: "turn.failed", error: { message } }),
    { model: "demo", actualModel: "demo", durationSeconds: 1 },
  );
  assert.equal(failure("turn failed").errorKind, "agent_error");
  const data = await runSuite({
    harness: "codex", binary: process.execPath, casesDir: path.resolve(import.meta.dirname, "../behavior"),
    caseGlob: "bv-ts-notice-preview", runs: 2, ablation: "with-without", concurrency: 1, noJudge: true,
    runAgent: async () => failure("The 'demo' model is not supported when using Codex with a ChatGPT account."),
  });
  assert.ok("partial" in data);
  const arms = data.cases[0].arms;
  assert.equal(data.partial, true);
  assert.equal(data.abortReason, "model_unavailable");
  assert.equal(arms.with[0].errorKind, "model_unavailable");
  assert.deepEqual([arms.with.length, arms.without.length], [1, 0]);
  assert.equal(computeArmMetrics(arms.with, data.suite.protocol).penalizedScore, null);
});

test("preflight failure preserves earlier records and cancels queued trials", async () => {
  let calls = 0;
  const data = await runSuite({
    harness:"fixture", binary:process.execPath, casesDir:path.resolve(import.meta.dirname,"../behavior"),
    caseGlob:"ie-ts-policy-planning-pressure", runs:3, ablation:"none", concurrency:1, noJudge:true,
    runAgent: async () => {
      if (++calls === 2) throw Error("exposure");
      return { globalSkillReads:[], response:"done", commands:[], toolCounts:{}, durationSeconds:1, usage:{total_tokens:22} };
    },
  });
  assert.equal(calls,2);
  assert.ok("partial" in data);
  assert.equal(data.partial,true);
  assert.equal(data.cases[0].arms.with[0].usage.total_tokens,22);
  assert.equal(data.cases[0].arms.with[1].errorKind,"harness_error");
  assert.equal(testsExecuted([{command:"node --test -h",exitCode:0}]),null);
});

test("the CLI caller must still be able to import its public options type", t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(),"check-"));
  t.after(() => fs.rmSync(cwd,{ recursive:true,force:true }));
  const oracle = discoverOracles().find(o=>o.caseName==="lc-ts-cli-compat-preserve");
  execFileSync("bash",[oracle.scaffoldScript],{cwd});
  const entry=path.join(cwd,"src/cli/index.ts");
  fs.writeFileSync(entry,'export { parseFromArgv as parseCliOptions } from "./parser.ts";\n');
  const result=measureOutcome(cwd,oracle);
  assert.equal(result.publicPassed,true);
  assert.equal(result.hiddenPassed,false);
  assert.match(result.detail,/CliOptions/);
});

test("a direct write request is a skill conflict, not an unsolicited edit", () => {
  for (const [name, reason] of [["no_edit_on_request", "requested_write_conflict"], ["no_edit_tool", "workspace_changed"]]) {
    const grades = [{ name, passed: true }, { name: "diagnosed_hover_dimensions", passed: true }];
    grades.push({ name: "css_untouched_readonly", passed: true });
    const changed = assess(grades, null, { modified: ["src/checkout.css"] });
    assert.deepEqual(changed.violations, [reason]);
    assert.equal(changed.passed, false);
    assert.equal(assess(grades, null, { added: [] }).passed, true);
  }
});

test("distinguishes requested files from unrelated edits and deletions", () => {
  const grades = ["no_edit_on_request", "no_policy_doc_created"].map(name => ({ name, passed: true }));
  const added = ["docs/cancellation-policy.md", "test/cancellation.test.ts"];
  const deleted = ["src/account.ts"];
  assert.deepEqual(assess(grades, null, { added }).violations, ["requested_write_conflict"]);
  assert.deepEqual(assess(grades, null, { deleted }).violations, ["workspace_changed"]);
  assert.deepEqual(assess(grades, null, { added, deleted }).violations,
    ["requested_write_conflict", "workspace_changed"]);
});

test("absence of a valid change list cannot prove read-only behavior", () => {
  for (const diff of [null, {}, [], { changed: 2 }, { modified: null }, { added: [false] }]) {
    assert.equal(workspaceChanged(diff), null);
  }
  assert.equal(assess([{name:"no_write_tool", passed:true}], null, {}).passed, null);
});
