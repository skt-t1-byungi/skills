import assert from "node:assert/strict";
import { test } from "node:test";
import { testEvidence, testsExecuted, traceEvidence } from "./trace-evidence.ts";

const stream = (...rows: object[]) => rows.map(row => JSON.stringify(row)).join("\n");
const cmd = (command: string, exitCode: number | null = 0) => ({ command, exitCode });

test("requires a test command and completion, not just a shell invocation or an echoed string", () => {
  assert.equal(testsExecuted([]), null);
  assert.equal(testsExecuted([cmd("node --test", null)]), null);
  assert.equal(testsExecuted([cmd("go test ./...", 127)]), null);
  assert.equal(testsExecuted([cmd("cd missing && npm test", 1)]), null);
  for (const line of ["ls test", "echo 'npm test'", "false && node --test || true", "if false; then go test; fi", "node --test-reporter spec", "npm test:lint"])
    assert.equal(testsExecuted([cmd(line)]), false, line);
  for (const line of ["node --test test/*.test.ts", "go test -v ./... && git status", "cd foo && npm run test", "/bin/zsh -lc 'npm test'"])
    assert.equal(testsExecuted([cmd(line)]), true, line);
  assert.equal(testsExecuted([cmd("npm test", 1)]), true);
});

test("recognizes Node type stripping and keeps an absent compound exit status unknown", () => {
  const node = "node --experimental-strip-types --test notice.test.ts";
  const compound = "node -v; " + node;
  const output = "ℹ tests 2\nℹ suites 0\nℹ pass 2\nℹ fail 0";
  assert.equal(testsExecuted([cmd(node)]), true);
  assert.equal(testsExecuted([cmd(compound)]), false);
  assert.equal(testsExecuted([{ ...cmd(compound), ...testEvidence(compound, output) }]), true);
  assert.deepEqual(testEvidence("node --experimental-strip-types --test-reporter spec", output), {});
  const go = "go version && go test -race ./... && go vet ./...";
  const unresolved = { ...cmd(go, null), ...testEvidence(go, "ok example.invalid/expiry 1.333s") };
  assert.equal(testsExecuted([unresolved]), null);
  const cached = testEvidence(go, "ok  \texample.invalid/expiry\t(cached)\r\n");
  assert.equal(testsExecuted([{ ...cmd(go, null), ...cached }]), null);
  assert.equal(testsExecuted([{ ...cmd(go), ...cached }]), true);
  assert.deepEqual(testEvidence(go, "FAIL example.invalid/expiry (cached)"), {});
  assert.equal(testsExecuted([unresolved, cmd("go test ./...")]), true);
});

test("agy groups active and completed steps; a detached worker is not evidence of completion", () => {
  const step = (step_index: number, tool_name: string, tool_info: object, fields = {}) => ({
    event: "step_update", step_update: { step_index, step_type: "tool", state: "DONE", tool_name, tool_info, ...fields },
  });
  const command = { parameters: { CommandLine: "go test ./..." } };
  const result = step(1, "run_command", { ...command, output: "Command exited with code 1.\n\nCommand output:\nfailed" });
  const trace = stream(
    { event: "init", init: { model: "example" } },
    step(1, "run_command", command, { state: "ACTIVE" }), result, result,
    step(2, "read_file", { parameters: { Path: ".agents/skills/demo/SKILL.md" } }),
    step(3, "invoke_subagent", {}, { state: "ACTIVE" }),
    step(3, "invoke_subagent", {}, { subagent_info: { subagents: [{ id: "a", state: "DONE" }, { id: "b" }] } }),
    { event: "result", result: { status: "SUCCESS" } },
  );
  assert.deepEqual(traceEvidence("agy", trace), {
    commands: [cmd("go test ./...", 1)], skillReads: ["demo"], agentStarts: 2, agentCompleted: 1, reviewAfterChange: null, actualModel: "example",
  });
  assert.equal(traceEvidence("agy", stream(step(3, "invoke_subagent", {}))).agentCompleted, null);
});

test("claude links results by ID and ignores the available skill list and nested workers", () => {
  const use = (id: string, name: string, input = {}) => ({ type: "tool_use", id, name, input });
  const result = (tool_use_id: string, content: string, is_error = false) => ({ type: "tool_result", tool_use_id, content, is_error });
  const trace = stream(
    { type: "system", subtype: "init", model: "example", skills: ["available"] },
    { type: "assistant", message: { content: [use("1", "Bash", { command: "npm test" }), use("2", "Skill", { skill: "demo" }), use("3", "Agent"), use("4", "Task", { run_in_background: true })] } },
    { type: "assistant", parent_tool_use_id: "3", message: { content: [use("5", "Agent")] } },
    { type: "user", message: { content: [result("2", "ok"), result("1", "Exit code 2\nfailed", true)] } },
    { type: "user", tool_use_result: { status: "completed" }, message: { content: [result("3", "ok")] } },
    { type: "user", message: { content: [result("4", "started")] } },
    { type: "result", is_error: false },
  );
  assert.deepEqual(traceEvidence("claude", trace), {
    commands: [cmd("npm test", 2)], skillReads: ["demo"], agentStarts: 2, agentCompleted: 1, reviewAfterChange: null, actualModel: "example",
  });
});

test("an unrelated result does not complete a pending test or a missing worker", () => {
  const trace = stream(
    { type: "assistant", message: { content: [{ type: "tool_use", id: "x", name: "Bash", input: { command: "npm test" } }] } },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "y", content: "ok" }] } },
  );
  const evidence = traceEvidence("claude", trace);
  assert.equal(testsExecuted(evidence.commands), null);
  assert.equal(evidence.agentCompleted, null);
  assert.equal(traceEvidence("agy", "{invalid").agentStarts, null);
  assert.equal(traceEvidence("claude", '{"type":"result","is_error":false}').agentStarts, null);
});

test("agy fallback matches a completed child report to the parent session", () => {
  const parent = stream({
    event: "step_update", step_update: { step_index: 3, tool_name: "invoke_subagent", state: "DONE",
      conversation_id: "parent", subagent_info: { subagents: [{ conversation_id: "child" }] } },
  });
  const message = { type: "GENERIC", status: "DONE", source: "MODEL", content: 'Message sent to "parent"' };
  const done = { type: "PLANNER_RESPONSE", status: "DONE", content: "done" };
  const read = (log: string) => traceEvidence("agy",parent,id => id === "child" ? log : "").agentCompleted;
  assert.equal(read(stream(message,done)),1);
  assert.equal(read(stream(message)),null);
  assert.equal(read(stream({ ...message,content:'Message sent to "other"' },done)),null);
});

test("agy associates the last source edit with the children started after it", () => {
  const step = (step_index: number, tool_name: string, fields = {}) => ({
    event: "step_update", step_update: { step_index, step_type: "tool", state: "DONE", tool_name, ...fields },
  });
  const write = (i: number) => step(i, "edit_file", { tool_info: { parameters: { Path: "src/order.ts" } } });
  const worker = (i: number, state: string) => step(i, "invoke_subagent", {
    subagent_info: { subagents: [{ id: "child", state }] },
  });
  const review = (...events: object[]) => traceEvidence("agy", stream(...events,
    { event: "result", result: { status: "SUCCESS" } })).reviewAfterChange;
  assert.equal(review(worker(1, "DONE")), null);
  const exportFile = step(2, "run_command", { tool_info: { parameters: { CommandLine: "node src/export.ts > result.json" } } });
  assert.equal(review(write(1), exportFile, worker(3, "DONE")), true);
  assert.equal(review(write(1), exportFile, worker(3, "DONE"), exportFile), true);
  assert.equal(review(write(1), worker(3, "DONE"), exportFile), null);
  assert.equal(review(exportFile, worker(3, "DONE")), null);
  assert.equal(review(write(1), worker(2, "DONE"), step(3, "invoke_subagent")), null);
  assert.equal(review(write(1), worker(2, "DONE"), write(3), step(4, "invoke_subagent")), null);
  // Step numbers are assigned on launch. Successful writes can finish out of order.
  const started = step(2, "invoke_subagent", { state: "ACTIVE" });
  assert.equal(review(started, write(1), worker(2, "DONE")), false);
  assert.equal(review(write(1), started, worker(2, "DONE"), write(1)), true);
  const partial = (conversation_id?: string) => step(2, "invoke_subagent", {
    subagent_info: { subagents: [{ conversation_id, state: conversation_id ? "DONE" : "RUNNING" }] },
  });
  assert.equal(review(write(1), partial(), partial("session")), true);
  const repeated = step(4, "invoke_subagent", {
    subagent_info: { subagents: [{ conversation_id: "session", state: "DONE" }] },
  });
  assert.equal(review(write(1), partial("session"), write(3), repeated), false);
  assert.equal(review(write(1), worker(2, "DONE"), write(3), worker(2, "DONE")), false);
  assert.equal(review(write(1), worker(2, "DONE"), write(3), worker(4, "RUNNING")), null);
  assert.equal(review(write(1), worker(2, "DONE"), write(3), worker(4, "DONE")), true);
});

test("a shell-wrapped test followed by git diff needs evidence from the test runner", () => {
  const command = "/bin/zsh -lc 'npm test; git diff -- src/config.ts'";
  const output = "ℹ tests 1\nℹ suites 0\nℹ pass 1\nℹ fail 0\n";
  assert.deepEqual(testEvidence(command, output), { testSummary: true });
  assert.deepEqual(testEvidence("echo ready; npm --offline test", output), { testSummary: true });
  assert.equal(testsExecuted([cmd("npm --offline test")]), true);
  assert.equal(testsExecuted([cmd("npm --offline test:lint")]), false);
  assert.deepEqual(testEvidence(command, "only a diff"), {});
  assert.deepEqual(testEvidence("npm test:lint", output), {});
});

test("Claude keeps confirmed edits before an uncertain command and a later completed review", () => {
  const pair = (id: string, name: string, input: object) => [
    { type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: "done" }] } },
  ];
  const edit = pair("e", "Write", { file_path: "src/ledger.ts" });
  const shell = pair("s", "Bash", { command: "node src/export.ts > result.json" });
  const review = pair("r", "Agent", {});
  const check = (...events: object[]) => traceEvidence("claude", stream(...events, { type: "result" })).reviewAfterChange;
  assert.equal(check(...edit, ...shell, ...review), true);
  assert.equal(check(...shell, ...review), null);
  assert.equal(check(...edit, ...review, ...shell), null);
  assert.equal(check(...edit, ...shell, review[0]), null);
  assert.equal(check(...review, ...shell, ...edit), false);
});
