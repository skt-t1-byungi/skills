import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  buildAgyArgs, diffWorkspace, evaluateDeterministicGrader, findGlobalSkillConflicts, parseAgyStream,
  scoreGraders, sliceFirstScreen, snapshotWorkspace, stageWorkspace, stripMarkdownLinks,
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
    const step = (fields) => JSON.stringify({ event: "step_update", step_update: { state: "DONE", ...fields } });
    const tool = (step_index, tool_name, fields) => step({ step_index, tool_name, step_type: "tool", ...fields });
    const target = (value, key = "Path") => ({ tool_info: { parameters: { [key]: value } } });
    const subagents = (...ids) => ({ subagent_info: { subagents: ids.map((id) => ({ id })) } });
    const result = (fields) => JSON.stringify({ event: "result", result: { status: "SUCCESS", ...fields } });
    const lines = [
      "non-json prelude", "{broken json", '{"event":"init"}',
      tool(1, "run_command", { state: "RUNNING" }), tool(1, "run_command"),
      tool(2, "write_to_file"), tool(3, "edit_file"),
      tool(4, "read_file", target(globalSkill)), tool(5, "read_file", target(localSkill, "path")),
      tool(6, "invoke_subagent", subagents("a")), step(subagents("b", "c")), step(subagents("d")),
      result({ response: "done", num_turns: 4, duration_seconds: 12.5, usage: { input_tokens: 500, output_tokens: 200, total_tokens: 700 } }),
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
      tool(1, "write_file", target(outsideFile)), tool(2, "edit_file", target(outsideFile)),
      tool(3, "edit_file", target(insideFile)), tool(4, "edit_file"), result({ response: "ok" }),
    ].join("\n"), { exitCode: 0, cwd: repoCwd });
    assert.deepEqual(scoped.toolCounts, { Edit: 2 });
    assert.deepEqual(scoped.rawTools, { write_file: 1, edit_file: 3 });
  });

  it("counts edits by physical location when a link precedes ..", { skip: process.platform === "win32" }, t => {
    const root = makeTempDir(t);
    const cwd = path.join(root, "inside"), other = path.join(root, "outside");
    for (const dir of [cwd, other]) {
      fs.mkdirSync(path.join(dir, "child"), { recursive: true });
      fs.writeFileSync(path.join(dir, "file"), dir);
    }
    fs.symlinkSync(path.join(other, "child"), path.join(cwd, "out"));
    fs.symlinkSync(path.join(cwd, "child"), path.join(other, "in"));
    for (const [location, expected] of [["out/..", other], [other + "/in/..", cwd]]) {
      const file = location + "/file";
      assert.equal(fs.readFileSync(path.isAbsolute(file) ? file : cwd + "/" + file, "utf8"), expected);
      for (const Path of [file, location + "/new/file"]) {
        const event = { event: "step_update", step_update: { step_type: "tool", state: "DONE",
          tool_name: "edit_file", tool_info: { parameters: { Path } } } };
        const result = parseAgyStream(JSON.stringify(event), { cwd });
        assert.equal(result.toolCounts.Edit ?? 0, Number(expected === cwd), Path);
        assert.equal(result.rawTools.edit_file, 1);
      }
    }
  });

  it("sees a newly created link without reading its target", { skip: process.platform === "win32" }, t => {
    const root = makeTempDir(t);
    const before = snapshotWorkspace(root);
    fs.symlinkSync("missing", path.join(root, "note"));
    assert.deepEqual(diffWorkspace(before, snapshotWorkspace(root)).added, ["note"]);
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

    function stage(arm, rulePath) {
      const { cwd, before } = stageWorkspace({ caseDir, parsedCase, arm, rulePath, runRoot: fs.mkdtempSync(path.join(root, "run-")) });
      assert.deepEqual(diffWorkspace(before, snapshotWorkspace(cwd)), { added: [], modified: [], deleted: [] });
      return cwd;
    }
    const rules = (cwd) => fs.readFileSync(path.join(cwd, "AGENTS.md"), "utf8");
    const workspace = stage("with");
    const before = snapshotWorkspace(workspace);
    const skill = ".agents/skills/demo-skill/SKILL.md";
    assert.ok(fs.existsSync(path.join(workspace, skill)));
    fs.appendFileSync(path.join(workspace, skill), "changed");
    fs.writeFileSync(path.join(workspace, ".agents/note.md"), "draft");
    assert.deepEqual(diffWorkspace(before, snapshotWorkspace(workspace)), {
      modified: [skill], added: [".agents/note.md"], deleted: [],
    });
    assert.equal(rules(stage("with", ruleFile)), "- Surface critical facts first.\n");
    fs.writeFileSync(path.join(caseDir, "scaffold.sh"), "echo '# Existing' > AGENTS.md\n");
    assert.equal(rules(stage("with", ruleFile)), "# Existing\n\n- Surface critical facts first.\n");
    const without = stage("without", ruleFile);
    assert.equal(rules(without), "# Existing\n");
    assert.equal(fs.existsSync(path.join(without, ".agents")), false);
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

    const grade = (type, fields) => evaluateDeterministicGrader({ type, ...fields }, { cwd, toolCounts: { Skill: 0, Edit: 0 }, response: "All clean" });
    const skill = grade("tool_used", { tool: "Skill", min: 1, weight: 3 });
    const noEdit = grade("tool_used", { tool: "Edit", max: 0, weight: 2 });
    const file = grade("file_exists", { path: "out.ts", exists: true });
    assert.equal(skill.passed, false);
    for (const g of [
      noEdit, file, grade("file_exists", { path: "extra.ts", exists: false }),
      grade("regex", { target: { source: "file", path: "out.ts" }, pattern: "ok = true", match: "contains" }),
      grade("regex", { target: { source: "last_message" }, pattern: "TODO", match: "not_contains" }),
    ]) assert.ok(g.passed, g.explanation);

    const ww = scoreGraders([skill, noEdit, file], "with-without");
    assert.equal(ww.score, 1);
    assert.equal(ww.passed, true);
    assert.equal(ww.graders[0].withOnly, true);
    assert.equal(ww.graders[0].scored, false);

    const single = scoreGraders([skill, noEdit, file], "none");
    assert.equal(single.score, 0.5);
    assert.equal(single.passed, false);
    assert.equal(single.graders[0].scored, true);
  });

  it("supports CLI --dry-run and rejects missing rule file or invalid flags with exit 1", (t) => {
    const casesDir = makeTempDir(t, "agy-cli-cases-");
    fs.mkdirSync(path.join(casesDir, "demo-case"), { recursive: true });
    fs.writeFileSync(path.join(casesDir, "demo-case/case.yaml"), 'name: demo-case\nplugins:\n  - ../../../skills/lean-code\nexecution:\n  prompt: "check"\ngraders: []\n');

    const cli = (...flags) => spawnSync(process.execPath, [SCRIPT, "--cases-dir", casesDir, "--dry-run", ...flags], { encoding: "utf8" });
    const ok = cli("--case", "demo-*", "--runs", "2");
    assert.equal(ok.status, 0, ok.stderr);
    const { conflicts, ...plan } = JSON.parse(ok.stdout);
    assert.deepEqual(plan, { dryRun: true, harness: "agy", model: "gemini-4-neon-high", ablation: "with-without", cases: ["demo-case"], totalRuns: 4, ruleFile: null });
    assert.ok(Array.isArray(conflicts));
    const cleanHome = makeTempDir(t, "agy-clean-home-");
    const isolated = cli("--case", "demo-*", "--agy-home", cleanHome);
    assert.equal(isolated.status, 0, isolated.stderr);
    assert.deepEqual(JSON.parse(isolated.stdout).conflicts, []);
    for (const badArgs of [["--rule", path.join(casesDir, "missing.md")], ["--ablation", "invalid"], ["--runs", "0"], ["--agy-home", ""]]) {
      const res = cli(...badArgs);
      assert.equal(res.status, 1, `Expected exit 1 for ${badArgs.join(" ")}`);
    }
  });
});
