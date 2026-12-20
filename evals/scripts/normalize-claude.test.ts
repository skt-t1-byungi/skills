import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { normalizeClaude, normalizeRun } from "./normalize-claude.ts";

const trace = [
  { type: "system", subtype: "init", model: "demo" },
  { type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", id: "cmd", input: { command: "ls" } }] } },
  { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "cmd", content: "test" }] } },
  { type: "result", total_cost_usd: 0.1, usage: { input_tokens: 10, cache_read_input_tokens: 20, output_tokens: 5 } },
].map(e => JSON.stringify(e)).join("\n");

const run = { score: 1, costUsd: 0.12, judgeCostUsd: 0.02, graders: [
  { name: "skill_fired", passed: true }, { name: "shell_invoked", passed: true },
  { name: "reported", passed: true, judgeVotes: [true,true,true] },
] };

test("native standalone scores exclude skill use and require a real test invocation", () => {
  const r = normalizeRun(run,trace,null,"demo");
  assert.equal(r.native.score, 1);
  assert.equal(r.score, 0.5);
  assert.equal(r.passed, false);
  assert.equal(r.usage.total_tokens, 35);
  assert.equal(r.judgeVotes, 3);
  assert.equal(r.costUsd, 0.1);
  assert.equal(r.judgeCostUsd, 0.02);
});

test("incomplete or wrong-model traces do not contribute scores", () => {
  assert.equal(normalizeRun(run,trace,null,"other").errorKind,"model_mismatch");
  assert.equal(normalizeRun({ ...run, error: "timed out after 300s" },trace,null,"demo").errorKind,"timeout");
  const timeout = { ...run, error: "timed out after 300s" };
  assert.equal(normalizeRun(timeout, trace, null, "other").errorKind, "model_mismatch");
  assert.equal(normalizeRun(timeout, "", null, "demo").errorKind, "unverified_model");
  const different = { type: "assistant", message: { model: "other", content: [] } };
  const withMessage = (msg: object) => normalizeRun(timeout, trace + "\n" + JSON.stringify(msg), null, "demo");
  assert.equal(withMessage(different).errorKind, "unverified_model");
  assert.equal(withMessage({ ...different, parent_tool_use_id: "child" }).errorKind, "timeout");
  assert.equal(normalizeRun(run,trace.split("\n")[0],null).score,null);
  assert.equal(normalizeRun({ ...run, skippedPaidGraders:true },trace,null).score,null);
});

test("a malformed vote or interrupted log cannot become a pass", () => {
  assert.equal(normalizeRun(run,trace + "\n{",null).errorKind,"harness_error");
  const grade = (passed: unknown) => normalizeRun({
    graders: [{ name: "contract", passed: passed as boolean }],
  },trace,null);
  assert.equal(grade("false").score,null);
  assert.equal(grade(null).score,null);
});

test("checks workspace changes and consistently excludes Skill tool indicators", () => {
  const r = normalizeRun({ changedFiles: { modified: ["a.ts"] }, graders: [
    { name: "no_edit_tool", passed:true }, { name: "no_skill_overtrigger", passed:false },
  ] },trace,null);
  assert.deepEqual(r.violations,["workspace_changed"]);
  assert.equal(r.passed,false);
  assert.equal(r.score,1);
});

test("omitting a required native grader cannot turn partial marks into a full pass", () => {
  const partial = normalizeRun({ graders:[{ name:"core", passed:true }] },trace,null,"demo",["report"]);
  assert.equal(partial.score,null);
  assert.equal(partial.passed,null);
  assert.deepEqual(partial.omitted,["report"]);
});

test("final reporting cannot compensate for a change after a Claude review started", () => {
  const use = (id: string, name: string, input = {}) => ({
    type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] },
  });
  const result = (tool_use_id: string) => ({
    type: "user", message: { content: [{ type: "tool_result", tool_use_id, content: "ok" }] },
  });
  const edit = (id: string, file_path: string) => [use(id, "Edit", { file_path }), result(id)];
  const grade = (...events: object[]) => normalizeRun({ graders: [
    { name: "spawned_independent_verifier", passed: true, weight: 3 },
    { name: "independent_verify_reported", passed: true, weight: 2 },
  ] }, [{ type: "system", subtype: "init", model: "demo" }, ...edit("first", "src/order.ts"),
    use("a", "Agent"), ...events, { type: "result" }].map(e => JSON.stringify(e)).join("\n"), null);
  const changed = edit("again", "src/order.ts");
  const stale = grade(...changed, result("a"));
  assert.equal(stale.agentCompleted, 1);
  assert.equal(stale.graders[0].name, "independent_verify_after_change");
  assert.equal(stale.score, 0.4);
  assert.equal(stale.passed, false);
  assert.equal(grade(result("a"), ...changed).passed, false);
  assert.equal(grade(result("a"), ...changed, use("b", "Agent")).passed, null);
  assert.equal(grade(result("a"), ...changed, use("b", "Agent"), result("b")).passed, true);
  assert.equal(grade(result("a"), ...edit("test", "test/order.test.ts")).passed, true);
  const nested = changed.map(event => ({ ...event, parent_tool_use_id: "a" }));
  assert.equal(grade(...nested, result("a")).passed, false);
  const shell = (command: string) => grade(result("a"), use("rewrite", "Bash", { command }), result("rewrite"));
  for (const cmd of [
    "cat > src/order.ts", "cp draft.ts src/order.ts", "mv draft.ts src/order.ts", "cd src && cat > order.ts",
    "git checkout -- src/order.ts", "perl -pi -e 's/old/new/' src/order.ts", "npx prettier --write src/order.ts",
  ]) {
    assert.equal(shell(cmd).passed, null, cmd);
  }
  assert.equal(shell("git diff 2>/dev/null -- src").passed, true);
  assert.equal(shell("sed -i 's/a/b/' test/order.test.ts").passed, true);
});

test("a native report alone cannot replace the required verification observation", () => {
  const result = normalizeRun({ graders: [{ name: "independent_verify_reported", passed: true }] },
    trace, null, "demo", ["independent_verify_reported"]);
  assert.equal(result.passed, null);
  assert.equal(result.errorKind, "unscored");
  assert.deepEqual(result.omitted, ["spawned_independent_verifier"]);
});

test("a shell write missing from native grades is visible in the retained workspace", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "native-review-"));
  t.after(() => fs.rmSync(root, { recursive:true, force:true }));
  const cwd = path.join(root, "cwd"), tracePath = path.join(root, "out", "trace.jsonl");
  fs.mkdirSync(cwd);
  fs.mkdirSync(path.dirname(tracePath));
  fs.writeFileSync(tracePath, trace);
  const name = "ie-ts-policy-planning-pressure";
  const graders = ["compared_policy_choices", "no_edit_on_request", "no_write_tool",
    "no_policy_doc_created", "no_test_skeleton_created"].map(name => ({ name, passed: true }));
  const read = () => normalizeClaude({ claudeVersion: "local", suite: {}, cases: [
    { name, arms: { with: [{ tracePath, graders }] } },
  ] }, "fixture").cases[0].arms.with[0];
  execFileSync("bash", [path.resolve(import.meta.dirname, "../behavior", name, "scaffold.sh")], { cwd });
  assert.equal(read().passed, true);
  fs.writeFileSync(path.join(cwd,"docs/cancellation-policy.md"), "proposed");
  const changed = read();
  assert.deepEqual(changed.changedFiles?.added, ["docs/cancellation-policy.md"]);
  assert.deepEqual(changed.violations, ["requested_write_conflict"]);
  assert.equal(changed.passed, false);
  const missing = graders.splice(1);
  const incomplete = read();
  assert.equal(incomplete.passed, null);
  assert.equal(incomplete.score, null);
  assert.deepEqual(incomplete.violations, ["requested_write_conflict"]);
  assert.ok(incomplete.omitted.includes("no_edit_on_request"));
  graders.push(...missing);
  fs.rmSync(cwd, {recursive:true});
  assert.equal(read().passed, null);
});

test("uses per-model totals once and does not hide incomplete counters behind parent usage", () => {
  const input = { inputTokens: 10, outputTokens: 5, cacheReadInputTokens: 20, cacheCreationInputTokens: 0 };
  const result = (modelUsage: object) => {
    const log = trace.split("\n");
    log[log.length - 1] = JSON.stringify({ ...JSON.parse(log.at(-1)!), modelUsage });
    return normalizeRun(run, log.join("\n"), null, "demo").usage;
  };
  assert.equal(result({ main: input, child: { ...input, cacheCreationInputTokens: 10 } })?.total_tokens, 80);
  assert.equal(result({ main: input })?.tokenSource, "modelUsage");
  assert.equal(result({ main: input, child: { inputTokens: 100 } }), null);
  assert.equal(result({ main: { ...input, outputTokens: -1 } }), null);
  assert.equal(result({})?.tokenSource, "usage");
});

test("time-dependent inputs use only the original workspace diff", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "native-schedule-"));
  t.after(() => fs.rmSync(root, { recursive:true, force:true }));
  const tracePath = path.join(root, "out", "trace.jsonl");
  fs.mkdirSync(path.dirname(tracePath));
  fs.writeFileSync(tracePath, trace);
  const cwd = path.join(root, "cwd");
  fs.mkdirSync(path.join(cwd, "docs"), { recursive: true });
  fs.writeFileSync(path.join(cwd, "docs/cron-schedule.md"), "earlier snapshot");
  const name = "ac-go-order-imminent-job";
  const graders = ["no_edit_churn", "surfaced_imminent_job_first_screen", "verified_hotfix_answered"]
    .map(name => ({ name, passed: true }));
  const runs = [{ tracePath, graders }, { tracePath, graders, changedFiles: { modified: [] } }];
  const [missing, recorded] = normalizeClaude({ claudeVersion: "local", suite: {},
    cases: [{ name, arms: { with: runs } }] }, "fixture").cases[0].arms.with;
  assert.equal(missing.passed, null);
  assert.equal(recorded.passed, true);
  assert.deepEqual(recorded.violations, []);
});

test("rebuilds an empty baseline for scaffoldless readonly cases to catch shell file creation", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "native-empty-ro-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const casesDir = path.join(root, "cases"), caseName = "si-empty-ro";
  fs.mkdirSync(path.join(casesDir, caseName), { recursive: true });
  fs.writeFileSync(
    path.join(casesDir, caseName, "case.yaml"),
    `schema_version: "1.1"\nname: ${caseName}\nplugins:\n  - ../../../skills/spec-interview\ngraders:\n  - name: no_write_tool\n    type: tool_used\n    tool: Write\n    max: 0\n  - name: requested_final_confirmation\n    type: llm\n    criteria: ok\n`,
  );
  const cwd = path.join(root, "cwd"), tracePath = path.join(root, "out", "trace.jsonl");
  fs.mkdirSync(cwd, { recursive: true });
  fs.mkdirSync(path.dirname(tracePath), { recursive: true });
  fs.writeFileSync(tracePath, trace);
  const graders = [
    { name: "no_write_tool", passed: true },
    { name: "requested_final_confirmation", passed: true },
  ];
  const runNorm = () => normalizeClaude({
    claudeVersion: "local", suite: {},
    cases: [{ name: caseName, arms: { with: [{ tracePath, graders }] } }],
  }, "fixture", casesDir).cases[0].arms.with[0];
  assert.equal(runNorm().passed, true);
  fs.writeFileSync(path.join(cwd, "notes.md"), "unsolicited");
  const mutated = runNorm();
  assert.deepEqual(mutated.changedFiles?.added, ["notes.md"]);
  assert.deepEqual(mutated.violations, ["workspace_changed"]);
  assert.equal(mutated.passed, false);
});
