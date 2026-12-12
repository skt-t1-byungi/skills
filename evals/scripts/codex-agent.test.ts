import { it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { reviewCompleted } from "./trace-evidence.ts";
import { parseCodexStream, runCodexAgent, completedChildren } from "./codex-agent.ts";

const jsonl = (...events: unknown[]) => events.map(event => JSON.stringify(event)).join("\n");
const begin = { type: "thread.started", thread_id: "parent" };
const end = { type: "turn.completed", usage: { input_tokens: 20, cached_input_tokens: 16, output_tokens: 10, reasoning_output_tokens: 5 } };
const completed = (id: string, type: string, fields: object) => ({ type: "item.completed", item: { id, type, ...fields } });
const message = completed("final", "agent_message", { text: "done" });
const command = completed("cmd", "command_execution", { command: "node --test", exit_code: 1 });
const spawn = completed("spawn", "collab_tool_call", { tool: "spawn_agent", receiver_thread_ids: ["a", "b"], status: "completed" });

it("deduplicates item IDs, retains exit status and only counts individual completed children", () => {
  const r = parseCodexStream(jsonl(begin, spawn, spawn, command, command,
    completed("s", "command_execution", { command: "cat .agents/skills/lean-code/SKILL.md", exit_code: 0 }),
    completed("w", "collab_tool_call", { tool: "wait", agents_states: { a: { status: "completed" }, b: { status: "running" } } }),
    completed("file", "file_change", { changes: [{ kind: "update" }], status: "completed" }), message, end, end));
  assert.equal(r.ok, true);
  assert.equal(r.usage?.total_tokens, 30);
  assert.deepEqual(r.commands[0], { command: "node --test", exitCode: 1 });
  assert.deepEqual(r.skillReads, ["lean-code"]);
  assert.equal(r.agentStarts, 2);
  assert.equal(r.agentCompleted, 1);
  assert.deepEqual(r.toolCounts, { Bash: 2, Skill: 1, Agent: 2, Edit: 1, Write: null });
});

it("does not treat missing or invalid observations as a completed trial", () => {
  for (const trace of [jsonl(begin, message), jsonl(begin, end), jsonl(message, end), jsonl(begin, message, { type: "turn.completed" }),
    jsonl(begin, message, end) + "\n{", jsonl(begin, completed("c", "agent_message", { phase: "commentary", text: "..." }), end)]) {
    assert.equal(parseCodexStream(trace).errorKind, "harness_error");
  }
  const trace = jsonl(begin, message, end);
  const incomplete = parseCodexStream(jsonl(begin, spawn, message, end));
  assert.equal(incomplete.agentStarts, 2);
  assert.equal(incomplete.agentCompleted, null);
  assert.equal(parseCodexStream(trace).agentStarts, null);
  assert.equal(parseCodexStream(trace).agentCompleted, null);
  assert.equal(parseCodexStream(trace, { exitCode: 2 }).ok, false);
  for (const timedOut of [false, true]) {
    assert.equal(parseCodexStream(trace, { model: "a", actualModel: "b", timedOut }).errorKind, "model_mismatch");
  }
  const partial = parseCodexStream(jsonl(begin, command, { type: "turn.failed", error: { message: "usage limit reached" } }));
  assert.equal(partial.isQuotaError, true);
  assert.equal(partial.commands[0].exitCode, 1);
});

it("keeps explicit account rejections even if a later event only says the turn failed", () => {
  const messageText = "The 'demo' model is not supported when using Codex with a ChatGPT account.";
  const trace = jsonl(begin, { type: "error", message: messageText }, { type: "turn.failed" });
  assert.equal(parseCodexStream(trace).errorKind, "model_unavailable");
  assert.equal(parseCodexStream("", { exitCode: 1, stderr: messageText, timedOut: true }).errorKind, "model_unavailable");
  assert.equal(parseCodexStream(jsonl(begin, message, end), { stderr: messageText }).ok, true);
});

function fakeCodex(t: import("node:test").TestContext) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fake-"));
  const cwd = path.join(tmp, "cwd"), cli = path.join(tmp, "cli");
  fs.mkdirSync(cwd);
  fs.writeFileSync(path.join(tmp, "auth.json"), "test-only");
  fs.writeFileSync(cli, [
    "#!/usr/bin/env node", "const fs = require('node:fs'), home = process.env.CODEX_HOME, args = process.argv;",
    "if (fs.statSync(home+'/auth.json').mode % 512 !== 384 || fs.readFileSync(home+'/auth.json','utf8') !== 'test-only') process.exit(7);",
    "fs.writeFileSync('observed',process.env.HOME);",
    "if(args[2] === 'debug'){",
    "  const text = '<skills_instructions>\\n### Available skills\\n' + (fs.existsSync('leak') ? '- lean-code: (file: r1/lean-code/SKILL.md)' : '');",
    "  const rule = fs.existsSync('AGENTS.md') ? '# AGENTS.md instructions for cwd\\n<INSTRUCTIONS>\\nExample\\n</INSTRUCTIONS>' : '';",
    "  console.log(JSON.stringify([{content:[{text},{text:rule}]}]));",
    "} else if(args.at(-1) === 'slow'){setTimeout(()=>{},5000)} else {",
    "  fs.mkdirSync(home+'/sessions');",
    "  fs.writeFileSync(home+'/sessions/rollout-parent.jsonl', JSON.stringify({type:'turn_context',payload:{model:args[args.indexOf('-m')+1]}}));",
    "  fs.writeFileSync(args[args.indexOf('-o')+1],'final answer');",
    "  console.log(" + JSON.stringify(jsonl(begin, message, end)) + ");",
    "}",
  ].join("\n"), { mode: 0o700 });
  const original = { CODEX_BIN: process.env.CODEX_BIN, CODEX_HOME: process.env.CODEX_HOME };
  t.after(() => {
    for (const [key, val] of Object.entries(original)) if (val != null) process.env[key] = val; else delete process.env[key];
    fs.rmSync(tmp, { recursive: true, force: true });
  });
  Object.assign(process.env, { CODEX_BIN: cli, CODEX_HOME: tmp });
  return { cwd, cleaned: () => !fs.existsSync(fs.readFileSync(path.join(cwd, "observed"), "utf8")) };
}

it("runs the staged CLI without inheriting credentials beyond its disposable home", async t => {
  const { cwd, cleaned } = fakeCodex(t);
  const r = await runCodexAgent({ cwd, prompt: "ok" });
  assert.equal(r.ok, true);
  assert.equal(r.preflight.clean, true);
  assert.equal(r.actualModel, "gpt-6.3-astra");
  assert.equal(r.response, "final answer");
  assert.ok(cleaned());
  const timeout = await runCodexAgent({ cwd, prompt: "slow", timeoutSec: 0.1 });
  // The stalled fixture never emits a model identifier.
  assert.equal(timeout.errorKind, "unverified_model");
  assert.ok(cleaned());
  fs.writeFileSync(path.join(cwd, "leak"), "");
  await assert.rejects(runCodexAgent({ cwd, prompt: "bad" }), /Unexpected skill/);
  assert.ok(cleaned());
  fs.mkdirSync(path.join(cwd, ".agents/skills/lean-code"), { recursive: true });
  fs.writeFileSync(path.join(cwd, ".agents/skills/lean-code/SKILL.md"), "");
  fs.writeFileSync(path.join(cwd, "AGENTS.md"), "Example");
  const match = await runCodexAgent({ cwd, prompt: "ok" });
  assert.deepEqual(match.preflight.visibleSkills, ["lean-code"]);
  assert.equal(match.preflight.rule, true);
  fs.writeFileSync(path.join(cwd, "AGENTS.md"), "Different rule");
  await assert.rejects(runCodexAgent({ cwd, prompt: "bad" }), /Unexpected skill/);
  assert.ok(cleaned());
});

it("credits compound commands only with test-run evidence", () => {
  const cmd = (output: string) => parseCodexStream(jsonl(begin, completed("run", "command_execution", {
    command: "/bin/zsh -lc 'ls; npm test; git status'", aggregated_output: output, exit_code: 0,
  }), message, end)).commands[0];
  assert.equal("testSummary" in cmd("npm test"), false);
  assert.deepEqual(cmd("ℹ tests 4\nℹ suites 1\nℹ pass 4\nℹ fail 0\n"), {
    command: "/bin/zsh -lc 'ls; npm test; git status'", exitCode: 0, testSummary: true,
  });
});

it("matches child completions to a particular spawn even if wait has no states", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "events-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "sessions"));
  for (const [id, parent, last] of [["a", "root", "task_complete"], ["b", "other", "task_complete"], ["c", "root", "turn_aborted"]]) {
    fs.writeFileSync(path.join(root, "sessions", "rollout-" + id + ".jsonl"), jsonl(
      { type: "session_meta", payload: { id, parent_thread_id: parent } },
      { type: "event_msg", payload: { type: last } }));
  }
  assert.deepEqual(completedChildren(root, "root", ["a", "b", "c", "d"]), ["a"]);
});

it("confirms wildcard skill reads from actual file headers", () => {
  const r = parseCodexStream(jsonl(begin, completed("run", "command_execution", {
    command: "cat .agents/skills/*/SKILL.md", aggregated_output: "---\nname: auto-execute\n---", exit_code: 0,
  }), message, end));
  assert.deepEqual(r.skillReads, ["auto-execute"]);
});

it("only assigns reads to file headers returned from a brace expansion", () => {
  const r = parseCodexStream(jsonl(begin, completed("run", "command_execution", {
    command: "cat .agents/skills/{lean-code,blind-verify}/SKILL.md", aggregated_output: "---\nname: lean-code\n---", exit_code: 0,
  }), message, end));
  assert.deepEqual(r.skillReads, ["lean-code"]);
});

it("records returned skill headers even when a later command fails", () => {
  const r = parseCodexStream(jsonl(begin, completed("run", "command_execution", {
    command: "cat .agents/skills/{lean-code,isolate-explore,blind-verify}/SKILL.md; cat missing.md",
    aggregated_output: "---\nname: lean-code\n---\n---\nname: isolate-explore\n---\ncat: missing.md: No such file",
    exit_code: 1,
  }), message, end));
  assert.deepEqual(r.skillReads, ["lean-code", "isolate-explore"]);
});

it("does not count a second failed read masked by a successful exit", () => {
  const r = parseCodexStream(jsonl(begin, completed("run", "command_execution", {
    command: "cat .agents/skills/lean-code/SKILL.md; cat .agents/skills/blind-verify/SKILL.md || true",
    aggregated_output: "---\nname: lean-code\n---\ncat: missing file", exit_code: 0,
  }), message, end));
  assert.deepEqual(r.skillReads, ["lean-code"]);
});

it("does not confuse testing a path with reading a skill", () => {
  const r = parseCodexStream(jsonl(begin, completed("run", "command_execution", {
    command: "cat package.json; test -f .agents/skills/lean-code/SKILL.md", aggregated_output: "{}", exit_code: 0,
  }), message, end));
  assert.deepEqual(r.skillReads, []);
});

it("Codex requires matching completions from workers launched after the final source edit", () => {
  const edit = (id: string, path: string) => completed(id, "file_change", {
    changes: [{ kind: "update", path }], status: "completed",
  });
  const first = edit("first", "src/order.ts");
  const after = edit("after", "src/order.ts");
  const review = (...items: object[]) => parseCodexStream(jsonl(begin, first, ...items, message, end)).reviewIds;
  assert.deepEqual(review(spawn, after), []);
  const started = { type: "item.started", item: { id: "spawn", type: "collab_tool_call", tool: "spawn_agent" } };
  assert.deepEqual(review(started, after, spawn), []);
  const exportFile = completed("export", "command_execution", {
    command: "node src/export.ts > result.json", exit_code: 0,
  });
  assert.deepEqual(review(exportFile, spawn), ["a", "b"]);
  assert.equal(review(started, exportFile, spawn), null);
  assert.equal(review(spawn, exportFile), null);
  assert.deepEqual(review(spawn, exportFile, after), []);
  const ids = review(spawn, edit("t", "test/order.test.ts"));
  assert.equal(reviewCompleted(ids, new Set(["a", "unrelated"])), null);
  assert.equal(reviewCompleted(ids, new Set(["a", "b"])), true);
  assert.equal(reviewCompleted(review(spawn, after), new Set(["a", "b"])), false);
});
