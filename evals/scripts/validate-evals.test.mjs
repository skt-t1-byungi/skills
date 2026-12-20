import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { findAnonymizationLeaks, isQuoteFragileImportRegex, parseCaseYaml, parseSkillMarkdown, validateRepo } from "./validate-evals.mjs";

const SCRIPT = path.join(import.meta.dirname, "validate-evals.mjs");
const regexGrader = (name, file, pattern, match) =>
  `  - name: ${name}\n    type: regex\n    target:\n      source: file\n      path: ${file}\n    pattern: ${JSON.stringify(pattern)}\n    match: ${match}`;
const makeCaseYaml = (plugin, graders, tags = "") =>
  `schema_version: "1.1"\nname: lc-demo\n${tags ? `tags: [${tags}]\n` : ""}plugins:\n  - ${plugin}\ncontext:\n  scaffold_script: ./scaffold.sh\ngraders:\n${graders.join("\n")}\n`;

function makeValidRepo(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "validate-evals-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const files = {
    "skills/auto-execute/SKILL.md": "---\nname: auto-execute\ndescription: >-\n  Workflow execution skill.\n---\n\n# Auto Execute\n\n- Finish tasks cleanly.\n",
    "skills/lean-code/SKILL.md": "---\nname: lean-code\ndescription: >-\n  Craft simplification skill.\n---\n\n# Lean Code\n\n- Keep code minimal.\n",
    "evals/trigger/queries.json": JSON.stringify([
      { id: "q-real", query: "복잡한 파서 정리해 줘", expected_skill: "lean-code", source: "실제 입력 (익명화)" },
      { id: "q-syn", query: "한 줄 오타 수정해 줘", expected_skill: null, source: "합성: 단순 수정" },
    ]),
    "evals/behavior/lc-demo/scaffold.sh": "#!/usr/bin/env bash\nset -euo pipefail\nmkdir -p src\nprintf 'import { helper } from \"./helper.ts\";\\nexport const run = () => helper();\\n' > src/index.ts\nprintf 'export const KEEP_ME = true;\\n' > src/keep.ts\n",
    "evals/behavior/lc-demo/case.yaml": makeCaseYaml("../../../skills/lean-code", [
      regexGrader("collapsed_helper", "src/index.ts", "from ['\"]\\./helper", "not_contains"),
      regexGrader("keep_untouched", "src/keep.ts", "KEEP_ME = true", "contains"),
    ], "lean-code"),
  };
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return root;
}

describe("validate-evals", () => {
  it("passes on a clean repository fixture and reports counts", (t) => {
    const report = validateRepo({ rootDir: makeValidRepo(t) });
    assert.equal(report.ok, true, JSON.stringify(report.errors));
    assert.equal(report.stats.skills.length, 2);
    assert.deepEqual(
      { total: report.stats.trigger.total, real: report.stats.trigger.real, synthetic: report.stats.trigger.synthetic },
      { total: 2, real: 1, synthetic: 1 },
    );
    assert.deepEqual(report.stats.behavior, { cases: 1, scaffoldsRun: 1, regexGraders: 2 });
  });

  it("detects hierarchy violations when a Craft skill references a Workflow skill", (t) => {
    const root = makeValidRepo(t);
    fs.writeFileSync(
      path.join(root, "skills/lean-code/SKILL.md"),
      "---\nname: lean-code\ndescription: Craft skill\n---\n\n# Lean Code\n\n- Call auto-execute first.\n",
    );
    const report = validateRepo({ rootDir: root, skipScaffolds: true });
    assert.equal(report.ok, false);
    assert.ok(report.errors.some((e) => /Hierarchy violation/.test(e.message) && /auto-execute/.test(e.message)));
  });

  it("detects invalid queries and anonymization leaks in queries and shared fixtures", (t) => {
    const root = makeValidRepo(t);
    fs.writeFileSync(
      path.join(root, "evals/trigger/queries.json"),
      JSON.stringify([
        { id: "dup", query: "check /Users/alice/secret.ts", expected_skill: "lean-code", source: "합성" },
        { id: "dup", query: "email bob@gmail.com", expected_skill: "nonexistent-skill", source: "합성" },
      ]),
    );
    const fixture = "examples/lean-code/ts-demo/before/parser.ts";
    fs.mkdirSync(path.dirname(path.join(root, fixture)), { recursive: true });
    fs.writeFileSync(path.join(root, fixture), "// fixture owner: bob@gmail.com");
    fs.writeFileSync(path.join(root, "evals/behavior/SPEC-INTERVIEW.md"), "leak: /Users/alice/notes.md\n");
    const report = validateRepo({ rootDir: root, skipScaffolds: true });
    assert.equal(report.ok, false);
    assert.ok(report.errors.some((e) => e.scope === fixture && e.message.includes("email-address")));
    assert.ok(report.errors.some((e) => e.scope === "evals/behavior/SPEC-INTERVIEW.md" && e.message.includes("local-unix-path")));
    for (const pat of [/Duplicate id/, /Invalid expected_skill/, /local-unix-path/, /email-address/]) {
      assert.ok(report.errors.some((e) => pat.test(e.message)), `Missing error matching ${pat}`);
    }
  });

  it("detects vacuous non-guard regex, quote-fragile import regex, invalid regex, and missing plugin path", (t) => {
    const root = makeValidRepo(t);
    fs.writeFileSync(
      path.join(root, "evals/behavior/lc-demo/case.yaml"),
      makeCaseYaml("../../../skills/does-not-exist", [
        regexGrader("vacuous_check", "src/index.ts", "export const run", "contains"),
        regexGrader("fragile_import", "src/index.ts", 'from "\\./helper"', "not_contains"),
        regexGrader("broken_pattern", "src/index.ts", "[unclosed", "contains"),
      ]),
    );
    const report = validateRepo({ rootDir: root });
    assert.equal(report.ok, false);
    for (const pat of [/Plugin path does not exist/, /Vacuous non-guard regex/, /Quote-fragile import regex/, /Invalid regex/]) {
      assert.ok(report.errors.some((e) => pat.test(e.message)), `Missing error matching ${pat}`);
    }
  });

  it("parses SKILL.md, case.yaml, and leak/quote helpers accurately", () => {
    const skill = parseSkillMarkdown("---\nname: demo\ndescription: >-\n  line one\n  line two\n---\n\n# Demo\n\nBody.\n");
    assert.deepEqual(
      { name: skill.name, description: skill.description, heading: skill.heading, bodyChars: skill.bodyChars },
      { name: "demo", description: "line one line two", heading: "# Demo", bodyChars: "# Demo\n\nBody.".length },
    );
    assert.equal(isQuoteFragileImportRegex('from "./foo"'), true);
    assert.equal(isQuoteFragileImportRegex("from './foo'"), true);
    assert.equal(isQuoteFragileImportRegex("from ['\"]\\./foo['\"]"), false);
    assert.deepEqual(findAnonymizationLeaks("safe: eval@example.invalid and dev@example.com"), []);
    assert.equal(findAnonymizationLeaks("https://corp.atlassian.net/browse/ABC-1").length, 1);

    const parsed = parseCaseYaml([
      "name: x",
      "description: >-",
      "  ignored top-level block",
      "plugins:",
      "  - ../../../skills/lean-code",
      "execution:",
      "  timeout_seconds: 120",
      "  prompt: >-",
      "    first line",
      "    second line",
      "",
      "    second para",
      "graders:",
      "  - name: g1",
      '    type: regex',
      '    pattern: "a"',
      "  - name: g2",
      "    type: llm",
      "    focus: first_screen",
      "    criteria: |",
      "      - item one",
      "      - item two",
      "",
    ].join("\n"));
    assert.equal(parsed.name, "x");
    assert.deepEqual(parsed.plugins, ["../../../skills/lean-code"]);
    assert.deepEqual(parsed.execution, {
      prompt: "first line second line\nsecond para",
      timeoutSeconds: 120,
    });
    assert.equal(parsed.graders.length, 2);
    assert.equal(parsed.graders[1].focus, "first_screen");
    assert.equal(parsed.graders[1].criteria, "- item one\n- item two\n");
  });

  it("resolves default repo root from any cwd and rejects invalid --format with exit 1", () => {
    const ok = spawnSync(process.execPath, [SCRIPT, "--skip-scaffolds", "--format", "json"], { cwd: os.tmpdir(), encoding: "utf8" });
    assert.equal(ok.status, 0, ok.stderr);
    const parsed = JSON.parse(ok.stdout);
    assert.equal(parsed.ok, true);
    assert.ok(parsed.stats.skills.length >= 5);

    const bad = spawnSync(process.execPath, [SCRIPT, "--skip-scaffolds", "--format", "yaml"], { cwd: os.tmpdir(), encoding: "utf8" });
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /Invalid --format/);
  });
});
