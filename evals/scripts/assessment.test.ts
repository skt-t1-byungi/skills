import { test } from "node:test";
import assert from "node:assert/strict";
import { assess, gradeExecution, judgeVerdict } from "./assessment.ts";
import { evaluateDeterministicGrader, scoreGraders } from "./run-agy-eval.mjs";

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

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { discoverOracles, measureOutcome } from "./run-outcome-eval.mjs";
import { parseCaseYaml } from "./validate-evals.mjs";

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
