import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeRun } from "./normalize-claude.ts";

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
