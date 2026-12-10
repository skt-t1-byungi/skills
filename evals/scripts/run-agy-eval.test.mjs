import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  buildAgyArgs,
  diffWorkspace,
  evaluateDeterministicGrader,
  findGlobalSkillConflicts,
  parseAgyStream,
  scoreGraders,
  sliceFirstScreen,
  snapshotWorkspace,
  stageWorkspace,
  stripMarkdownLinks,
} from "./run-agy-eval.mjs";

const SCRIPT = path.join(import.meta.dirname, "run-agy-eval.mjs");

function makeTempDir(t, prefix = "agy-eval-test-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

describe("run-agy-eval", () => {
  it("strips markdown link URLs and truncates first screen by rendered length", () => {
    const raw = "See [report.ts](file:///tmp/very/long/path/to/report.ts) and [spec](https://example.invalid/doc).";
    assert.equal(stripMarkdownLinks(raw), "See report.ts and spec.");
    assert.equal(sliceFirstScreen(raw, 40), "See report.ts and spec.");
    const clipped = sliceFirstScreen(raw, 13);
    assert.match(clipped, /^See report\.ts\n\.\.\.\(이하 화면 아래 스크롤 필요\)$/);
  });

  it("parses agy stream-json tool mappings, skill reads, subagent dedup, raw usage, and error kinds", (t) => {
    const fakeHome = makeTempDir(t, "agy-home-");
    const globalSkill = path.join(fakeHome, ".agents/skills/lean-code/SKILL.md");
    const localSkill = path.join(fakeHome, "work/cwd/.agents/skills/blind-verify/SKILL.md");
    const lines = [
      "non-json prelude",
      "{broken json",
      JSON.stringify({ event: "init", conversation_id: "conv-1" }),
      JSON.stringify({ event: "step_update", step_update: { step_index: 1, state: "RUNNING", step_type: "tool", tool_name: "run_command" } }),
      JSON.stringify({ event: "step_update", step_update: { step_index: 1, state: "DONE", step_type: "tool", tool_name: "run_command" } }),
      JSON.stringify({ event: "step_update", step_update: { step_index: 2, state: "DONE", step_type: "tool", tool_name: "write_to_file" } }),
      JSON.stringify({ event: "step_update", step_update: { step_index: 3, state: "DONE", step_type: "tool", tool_name: "edit_file" } }),
      JSON.stringify({ event: "step_update", step_update: { step_index: 4, state: "DONE", step_type: "tool", tool_name: "read_file", tool_info: { parameters: { Path: globalSkill } } } }),
      JSON.stringify({ event: "step_update", step_update: { step_index: 5, state: "DONE", step_type: "tool", tool_name: "read_file", tool_info: { parameters: { path: localSkill } } } }),
      // invoke_subagent + subagent_info sharing step_index must not double-count
      JSON.stringify({ event: "step_update", step_update: { step_index: 6, state: "DONE", step_type: "tool", tool_name: "invoke_subagent", subagent_info: { subagents: [{ id: "a" }] } } }),
      // standalone subagent_info updates without step_index should each count
      JSON.stringify({ event: "step_update", step_update: { state: "DONE", subagent_info: { subagents: [{ id: "b" }, { id: "c" }] } } }),
      JSON.stringify({ event: "step_update", step_update: { state: "DONE", subagent_info: { subagents: [{ id: "d" }] } } }),
      JSON.stringify({ event: "result", result: { status: "SUCCESS", response: "done", num_turns: 4, duration_seconds: 12.5, usage: { input_tokens: 500, output_tokens: 200, total_tokens: 700 } } }),
    ].join("\n");

    const ok = parseAgyStream(lines, { exitCode: 0, homeDir: fakeHome });
    assert.equal(ok.ok, true);
    assert.equal(ok.errorKind, null);
    assert.equal(ok.costUsd, null);
    assert.equal(ok.turns, 4);
    assert.equal(ok.durationSeconds, 12.5);
    assert.deepEqual(ok.usage, { input_tokens: 500, output_tokens: 200, total_tokens: 700 });
    assert.deepEqual(ok.toolCounts, { Bash: 1, Write: 1, Edit: 1, Skill: 2, Agent: 4 });
    assert.deepEqual(ok.globalSkillReads, [globalSkill]);

    const harnessErr = parseAgyStream("", { exitCode: 2, stderr: 'Error: --settings: unknown setting "hooks"', durationSeconds: 0.4 });
    assert.equal(harnessErr.ok, false);
    assert.equal(harnessErr.errorKind, "harness_error");
    assert.equal(harnessErr.isQuotaError, false);
    assert.match(harnessErr.error, /unknown setting "hooks"/);

    const quotaErr = parseAgyStream(JSON.stringify({ event: "result", status: "ERROR", error: "Individual quota reached for model" }), { exitCode: 1 });
    assert.equal(quotaErr.ok, false);
    assert.equal(quotaErr.errorKind, "quota_exceeded");
    assert.equal(quotaErr.isQuotaError, true);

    // Out-of-workspace (/tmp) Edit/Write calls stay in rawTools but are excluded from toolCounts; missing path fails closed.
    const repoCwd = makeTempDir(t, "agy-cwd-");
    const outsideFile = path.join(os.tmpdir(), "agy-outside-probe.mjs");
    const insideFile = path.join(repoCwd, "src/new.ts");
    const scoped = parseAgyStream([
      JSON.stringify({ event: "step_update", step_update: { step_index: 1, state: "DONE", step_type: "tool", tool_name: "write_file", tool_info: { parameters: { Path: outsideFile } } } }),
      JSON.stringify({ event: "step_update", step_update: { step_index: 2, state: "DONE", step_type: "tool", tool_name: "edit_file", tool_info: { parameters: { Path: outsideFile } } } }),
      JSON.stringify({ event: "step_update", step_update: { step_index: 3, state: "DONE", step_type: "tool", tool_name: "edit_file", tool_info: { parameters: { Path: insideFile } } } }),
      JSON.stringify({ event: "step_update", step_update: { step_index: 4, state: "DONE", step_type: "tool", tool_name: "edit_file" } }),
      JSON.stringify({ event: "result", result: { status: "SUCCESS", response: "ok" } }),
    ].join("\n"), { exitCode: 0, cwd: repoCwd });
    assert.deepEqual(scoped.toolCounts, { Edit: 2 });
    assert.deepEqual(scoped.rawTools, { write_file: 1, edit_file: 3 });
  });

  it("detects global skill conflicts under .agents/skills and .gemini/config/skills only", (t) => {
    const fakeHome = makeTempDir(t, "agy-conflicts-");
    fs.mkdirSync(path.join(fakeHome, ".agents/skills/lean-code"), { recursive: true });
    fs.mkdirSync(path.join(fakeHome, ".gemini/config/skills/blind-verify"), { recursive: true });
    fs.mkdirSync(path.join(fakeHome, ".claude/skills/auto-execute"), { recursive: true });

    const conflicts = findGlobalSkillConflicts(["lean-code", "lean-code", "blind-verify", "auto-execute", "design-qa"], fakeHome);
    assert.deepEqual(conflicts.map((c) => c.skill), ["blind-verify", "lean-code"]);
    for (const c of conflicts) assert.doesNotMatch(c.path, /\/Users\//);
  });

  it("stages plugins or AGENTS.md rules with zero immediate workspace diff", (t) => {
    const root = makeTempDir(t, "agy-stage-");
    const caseDir = path.join(root, "cases/demo");
    const pluginDir = path.join(root, "skills/demo-skill");
    const ruleFile = path.join(root, "rule.md");
    fs.mkdirSync(caseDir, { recursive: true });
    fs.mkdirSync(pluginDir, { recursive: true });
    fs.writeFileSync(path.join(pluginDir, "SKILL.md"), "---\nname: demo-skill\n---\n");
    fs.writeFileSync(ruleFile, "---\nname: demo-rule\n---\n- Surface critical facts first.\n");
    fs.writeFileSync(path.join(caseDir, "scaffold.sh"), "#!/usr/bin/env bash\nset -euo pipefail\necho 'base' > app.ts\n");

    const parsedCase = { plugins: ["../../skills/demo-skill"], scaffoldScript: "./scaffold.sh" };

    // Plugin mode (with)
    const pluginStaged = stageWorkspace({ caseDir, parsedCase, arm: "with", runRoot: path.join(root, "r-plugin") });
    assert.equal(fs.existsSync(path.join(pluginStaged.cwd, ".agents/skills/demo-skill/SKILL.md")), true);
    assert.deepEqual(diffWorkspace(pluginStaged.before, snapshotWorkspace(pluginStaged.cwd)), { added: [], modified: [], deleted: [] });

    // Rule mode creating AGENTS.md
    const ruleNew = stageWorkspace({ caseDir, parsedCase, arm: "with", rulePath: ruleFile, runRoot: path.join(root, "r-rule-new") });
    assert.equal(fs.readFileSync(path.join(ruleNew.cwd, "AGENTS.md"), "utf8"), "- Surface critical facts first.\n");
    assert.deepEqual(diffWorkspace(ruleNew.before, snapshotWorkspace(ruleNew.cwd)), { added: [], modified: [], deleted: [] });

    // Rule mode appending to existing AGENTS.md
    fs.writeFileSync(path.join(caseDir, "scaffold.sh"), "#!/usr/bin/env bash\nset -euo pipefail\necho '# Existing' > AGENTS.md\n");
    const ruleAppend = stageWorkspace({ caseDir, parsedCase, arm: "with", rulePath: ruleFile, runRoot: path.join(root, "r-rule-append") });
    assert.equal(fs.readFileSync(path.join(ruleAppend.cwd, "AGENTS.md"), "utf8"), "# Existing\n\n- Surface critical facts first.\n");
    assert.deepEqual(diffWorkspace(ruleAppend.before, snapshotWorkspace(ruleAppend.cwd)), { added: [], modified: [], deleted: [] });

    // Without arm omits both plugins and injected rule
    const withoutStaged = stageWorkspace({ caseDir, parsedCase, arm: "without", rulePath: ruleFile, runRoot: path.join(root, "r-wo") });
    assert.equal(fs.readFileSync(path.join(withoutStaged.cwd, "AGENTS.md"), "utf8"), "# Existing\n");
    assert.equal(fs.existsSync(path.join(withoutStaged.cwd, ".agents")), false);
  });

  it("builds agy CLI args without unsupported --settings flag", () => {
    const args = buildAgyArgs({ prompt: "hi", model: "gemini-4-neon-high", timeoutSec: 90, sandbox: true });
    assert.equal(args.includes("--settings"), false);
    assert.equal(args.includes("--sandbox"), true);
    assert.equal(args.includes("--dangerously-skip-permissions"), true);
    assert.equal(args[args.indexOf("--print-timeout") + 1], "90s");

    const unsandboxed = buildAgyArgs({ prompt: "hi", model: "gemini-4-neon-high", sandbox: false });
    assert.equal(unsandboxed.includes("--sandbox"), false);
  });

  it("evaluates deterministic graders and marks Skill tool_used as withOnly under with-without", (t) => {
    const cwd = makeTempDir(t, "agy-grade-");
    fs.writeFileSync(path.join(cwd, "out.ts"), "export const ok = true;\n");

    const gTool = evaluateDeterministicGrader({ name: "skill_fired", type: "tool_used", tool: "Skill", min: 1, weight: 3 }, { cwd, toolCounts: { Skill: 0 } });
    const gMax = evaluateDeterministicGrader({ name: "no_edit", type: "tool_used", tool: "Edit", max: 0, weight: 2 }, { cwd, toolCounts: { Edit: 0 } });
    const gFile = evaluateDeterministicGrader({ name: "has_out", type: "file_exists", path: "out.ts", exists: true, weight: 1 }, { cwd, toolCounts: {} });
    const gAbsent = evaluateDeterministicGrader({ name: "no_extra", type: "file_exists", path: "extra.ts", exists: false, weight: 1 }, { cwd, toolCounts: {} });
    const gRegexFile = evaluateDeterministicGrader({ name: "exports_ok", type: "regex", target: { source: "file", path: "out.ts" }, pattern: "ok = true", match: "contains", weight: 1 }, { cwd, toolCounts: {} });
    const gRegexMsg = evaluateDeterministicGrader({ name: "no_todo", type: "regex", target: { source: "last_message" }, pattern: "TODO", match: "not_contains", weight: 1 }, { cwd, toolCounts: {}, response: "All clean" });

    assert.equal(gTool.passed, false);
    for (const g of [gMax, gFile, gAbsent, gRegexFile, gRegexMsg]) assert.equal(g.passed, true, g.name);

    const ww = scoreGraders([gTool, gMax, gFile], "with-without");
    assert.equal(ww.score, 1);
    assert.equal(ww.passed, true);
    assert.equal(ww.graders[0].withOnly, true);
    assert.equal(ww.graders[0].scored, false);

    const single = scoreGraders([gTool, gMax, gFile], "none");
    assert.equal(single.score, 0.5);
    assert.equal(single.passed, false);
    assert.equal(single.graders[0].scored, true);
  });

  it("supports CLI --dry-run and rejects missing rule file or invalid flags with exit 1", (t) => {
    const casesDir = makeTempDir(t, "agy-cli-cases-");
    fs.mkdirSync(path.join(casesDir, "demo-case"), { recursive: true });
    fs.writeFileSync(path.join(casesDir, "demo-case/case.yaml"), 'name: demo-case\nplugins:\n  - ../../../skills/lean-code\nexecution:\n  prompt: "check"\ngraders: []\n');

    const ok = spawnSync(process.execPath, [SCRIPT, "--cases-dir", casesDir, "--case", "demo-*", "--runs", "2", "--dry-run"], { encoding: "utf8" });
    assert.equal(ok.status, 0, ok.stderr);
    const plan = JSON.parse(ok.stdout);
    assert.deepEqual(
      { dryRun: plan.dryRun, harness: plan.harness, model: plan.model, ablation: plan.ablation, cases: plan.cases, totalRuns: plan.totalRuns },
      { dryRun: true, harness: "agy", model: "gemini-4-neon-high", ablation: "with-without", cases: ["demo-case"], totalRuns: 4 },
    );
    assert.ok(Array.isArray(plan.conflicts));

    for (const badArgs of [
      ["--cases-dir", casesDir, "--rule", path.join(casesDir, "missing.md"), "--dry-run"],
      ["--cases-dir", casesDir, "--ablation", "invalid", "--dry-run"],
      ["--cases-dir", casesDir, "--runs", "0", "--dry-run"],
    ]) {
      const res = spawnSync(process.execPath, [SCRIPT, ...badArgs], { encoding: "utf8" });
      assert.equal(res.status, 1, `Expected exit 1 for ${badArgs.join(" ")}`);
    }
  });
});
