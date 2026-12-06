import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import {
  aggregateFourArms,
  buildCommandPlan,
  buildSkillVariant,
  classifyCaseVerdict,
  formatFourArmMarkdown,
  matchCases,
  materializeOverlays,
  normalizeArmRuns,
} from "./run-4arm-pruning.mjs";

const SCRIPT = path.join(import.meta.dirname, "run-4arm-pruning.mjs");
const mk = (score, costUsd = 0.2, durationSeconds = 30, turns = 5, graders) => ({
  score,
  passed: score >= 1,
  costUsd,
  durationSeconds,
  turns,
  error: null,
  ...(graders ? { graders } : {}),
});
const gr = (name, weight, passed, { withOnly = false, scored = true } = {}) => ({ name, weight, passed, withOnly, scored });

function makeTempRepo(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pruning-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const files = {
    "skills/lean-code/SKILL.md": "---\nname: lean-code\ndescription: >-\n  Simplify bloated code.\n---\n\n# Lean Code\n\n- Bullet 1.\n- Bullet 2.\n",
    "skills/blind-verify/SKILL.md": "---\nname: blind-verify\ndescription: >-\n  Read-only verification.\n---\n\n# Blind Verify\n\n- Verify blindly.\n",
    "evals/behavior/lc-alpha/case.yaml": "name: lc-alpha\nplugins:\n  - ../../../skills/lean-code\n  - ../../../skills/blind-verify\n",
    "evals/behavior/lc-alpha/scaffold.sh": "#!/usr/bin/env bash\necho ok\n",
    "evals/behavior/bv-beta/case.yaml": "name: bv-beta\nplugins:\n  - ../../../skills/blind-verify\n",
  };
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  fs.chmodSync(path.join(root, "evals/behavior/lc-alpha/scaffold.sh"), 0o755);
  return root;
}

describe("run-4arm-pruning", () => {
  it("builds 0-char and 1-sentence SKILL.md variants preserving frontmatter and heading", () => {
    const raw = "---\nname: lean-code\ndescription: Short desc\n---\n\n# Lean Code\n\n- Long body.\n";
    assert.equal(buildSkillVariant(raw, "0-char"), "---\nname: lean-code\ndescription: Short desc\n---\n\n# Lean Code\n");
    assert.equal(
      buildSkillVariant(raw, "1-sentence", "Keep only minimal idiomatic code."),
      "---\nname: lean-code\ndescription: Short desc\n---\n\n# Lean Code\n\n- Keep only minimal idiomatic code.\n",
    );
  });

  it("materializes isolated temp overlays with copied sibling skills inside containment root without mutating repo SKILL.md", (t) => {
    const root = makeTempRepo(t);
    const origSkill = fs.readFileSync(path.join(root, "skills/lean-code/SKILL.md"), "utf8");
    const matched = matchCases(path.join(root, "evals/behavior"), "lc-*");
    assert.deepEqual(matched, ["lc-alpha"]);

    const overlays = materializeOverlays({
      rootDir: root,
      skillName: "lean-code",
      caseNames: matched,
      oneSentence: "Prefer stdlib and collapse shallow layers.",
    });
    t.after(() => fs.rmSync(overlays.tempRoot, { recursive: true, force: true }));

    assert.equal(fs.readFileSync(path.join(root, "skills/lean-code/SKILL.md"), "utf8"), origSkill);

    // Resolve combo plugins via ../../../skills/... strictly INSIDE armRoot containment (copied, not symlinked)
    const zeroCaseDir = path.join(overlays.overlayDirs["0-char"].evalDir, "lc-alpha");
    const zeroArmReal = fs.realpathSync(overlays.overlayDirs["0-char"].armRoot);
    const targetSkill = path.resolve(zeroCaseDir, "../../../skills/lean-code/SKILL.md");
    const siblingSkill = path.resolve(zeroCaseDir, "../../../skills/blind-verify/SKILL.md");
    assert.equal(fs.existsSync(targetSkill), true);
    assert.equal(fs.existsSync(siblingSkill), true);
    assert.equal(fs.lstatSync(path.dirname(siblingSkill)).isSymbolicLink(), false);
    assert.ok(fs.realpathSync(siblingSkill).startsWith(`${zeroArmReal}${path.sep}`));
    assert.doesNotMatch(fs.readFileSync(targetSkill, "utf8"), /Bullet 1/);
    assert.match(fs.readFileSync(path.join(overlays.overlayDirs["1-sentence"].skillDir, "SKILL.md"), "utf8"), /Prefer stdlib and collapse shallow layers\./);
    assert.ok((fs.statSync(path.join(zeroCaseDir, "scaffold.sh")).mode & 0o111) !== 0);

    const plan = buildCommandPlan({
      rootDir: root, caseGlob: "lc-*", runs: 3, model: "claude-opus-5-5", judgeModel: "sonnet", concurrency: 2, maxCostUsd: 10, overlays,
    });
    assert.equal(plan.length, 3);
    assert.deepEqual(plan.map((p) => p.id), ["full+without", "0-char", "1-sentence"]);
    assert.ok(plan[0].args.includes("with-without"));
    assert.ok(plan[1].args.includes("--threshold"));
    assert.ok(plan[2].args.includes("--max-cost-usd"));
  });

  it("runs CLI --dry-run cleanly without invoking claude and cleans up temp overlays", (t) => {
    const root = makeTempRepo(t);
    const out = execFileSync(
      process.execPath,
      [SCRIPT, "--root", root, "--skill", "lean-code", "--case", "lc-*", "--one-sentence", "Custom core rule.", "--runs", "2", "--max-cost-usd", "8", "--dry-run"],
      { encoding: "utf8" },
    );
    for (const pat of [
      /4-Arm Pruning Dry-Run Plan: lean-code/,
      /Matched cases \(1\): lc-alpha/,
      /\[without \+ full\] claude plugin eval \./,
      /\[0-char\] claude plugin eval/,
      /\[1-sentence\] claude plugin eval/,
      /- Custom core rule\./,
    ]) {
      assert.match(out, pat);
    }
  });

  it("aggregates 4-arm results, classifies verdicts, and renders Markdown table", () => {
    // Includes score degradation when cheaper + IEEE-754 ULP equality ((9/11+11/11)/2 vs (10/11+10/11)/2)
    const verdictCases = [
      [{ without: mk(0.5), zeroChar: mk(1.0), oneSentence: mk(1.0), full: mk(1.0, 0.25, 40) }, "FAKE_SAFETY_0CHAR"],
      [{ without: mk(0.5), zeroChar: mk(0.6), oneSentence: mk(1.0, 0.22, 35), full: mk(1.0, 0.3, 50) }, "ADOPT_1_SENTENCE"],
      [{ without: mk(0.9), zeroChar: mk(0.7), oneSentence: mk(0.8, 0.25, 40), full: mk(0.85, 0.35, 60) }, "RETIRE_OR_PRUNE"],
      [{ without: mk(0.9, 0.35, 40), zeroChar: mk(0.6), oneSentence: mk(0.8), full: mk(0.75, 0.15, 20) }, "RETIRE_OR_PRUNE"],
      [{ without: mk(0.9), zeroChar: mk(0.8), oneSentence: mk(0.8), full: mk(0.9, 0.3, 40) }, "RETIRE_OR_PRUNE"],
      [{ without: mk(0.5), zeroChar: mk(0.6), oneSentence: mk(0.8, 0.25, 40), full: mk(1.0, 0.3, 50) }, "KEEP_FULL"],
      [{ without: mk((10 / 11 + 10 / 11) / 2, 0.244, 46), zeroChar: mk((9 / 11 + 10 / 11) / 2, 0.262, 55), oneSentence: mk((9 / 11 + 10 / 11) / 2, 0.248, 50), full: mk((9 / 11 + 11 / 11) / 2, 0.265, 53) }, "RETIRE_OR_PRUNE"],
      [{ without: mk(0.5), zeroChar: mk((10 / 11 + 10 / 11) / 2, 0.25, 45), oneSentence: mk((10 / 11 + 10 / 11) / 2, 0.25, 45), full: mk((9 / 11 + 11 / 11) / 2, 0.26, 46) }, "FAKE_SAFETY_0CHAR"],
    ];
    for (const [arms, expected] of verdictCases) assert.equal(classifyCaseVerdict(arms), expected);

    const report = aggregateFourArms({
      skillName: "lean-code",
      bodyChars: { zero: 11, oneSentence: 101, full: 314 },
      fullWW: {
        cases: [
          { name: "lc-a", arms: { without: [mk(0.5)], with: [mk(1.0, 0.3, 50)] } },
          { name: "lc-b", arms: { without: [mk(0.6)], with: [mk(1.0, 0.24, 40)] } },
        ],
      },
      zeroChar: { cases: [{ name: "lc-a", arms: { with: [mk(0.6, 0.2, 32)] } }, { name: "lc-b", arms: { with: [mk(0.7, 0.2, 32)] } }] },
      oneSentence: { cases: [{ name: "lc-a", arms: { with: [mk(0.8, 0.25, 42)] } }, { name: "lc-b", arms: { with: [mk(1.0, 0.22, 36)] } }] },
    });

    assert.equal(report.overallVerdict, "KEEP_FULL");
    assert.equal(report.cases.find((c) => c.name === "lc-a").verdict, "KEEP_FULL");
    assert.equal(report.cases.find((c) => c.name === "lc-b").verdict, "ADOPT_1_SENTENCE");

    const md = formatFourArmMarkdown(report);
    for (const pat of [/# 4-Arm Pruning Report: `lean-code`/, /\| `without` \|/, /\| `0-char` \| 11 \|/, /\| `1-sentence` \| 101 \|/, /\| `full` \| 314 \|/, /`ADOPT_1_SENTENCE`/]) {
      assert.match(md, pat);
    }
  });

  it("normalizes --ablation none arm scores by excluding withOnly/unscored graders from full with-without", () => {
    const withOnlyFired = gr("skill_fired", 1, true, { withOnly: true, scored: false });
    const noneInflated = [gr("skill_fired", 1, true), gr("core", 7, true), gr("core_miss", 1, false), gr("extra", 2, false)];
    const fullWW = {
      cases: [
        {
          name: "lc-norm",
          arms: {
            without: [mk(10 / 11, 0.25, 50, 9, [gr("main_check", 10, true), gr("type_check", 1, false)])],
            with: [mk(10 / 11, 0.22, 40, 7, [withOnlyFired, gr("main_check", 10, true), gr("type_check", 1, false)])],
          },
        },
        {
          name: "lc-inflated-guard",
          arms: {
            without: [mk(0.5)],
            with: [mk(0.8, 0.2, 30, 5, [withOnlyFired, gr("core", 8, true), gr("extra", 2, false)])],
          },
        },
      ],
    };
    // Under --ablation none, skill_fired is scored=true and folded into raw score
    const zeroChar = {
      cases: [
        { name: "lc-norm", arms: { with: [mk(9 / 12, 0.27, 53, 10, [gr("skill_fired", 1, true), gr("main_check", 8, true), gr("behavior_check", 2, false), gr("type_check", 1, false)])] } },
        { name: "lc-inflated-guard", arms: { with: [mk(8 / 11, 0.2, 30, 5, noneInflated)] } },
      ],
    };
    const oneSentence = {
      cases: [
        { name: "lc-norm", arms: { with: [mk(1, 0.23, 42, 8, [gr("skill_fired", 1, true), gr("main_check", 10, true), gr("type_check", 1, true)])] } },
        { name: "lc-inflated-guard", arms: { with: [mk(8 / 11, 0.2, 30, 5, noneInflated)] } },
      ],
    };

    const report = aggregateFourArms({ skillName: "lean-code", fullWW, zeroChar, oneSentence });
    const normCase = report.cases.find((c) => c.name === "lc-norm");
    assert.ok(Math.abs(normCase.zeroChar.score - 8 / 11) < 1e-12);
    assert.equal(normCase.oneSentence.score, 1);

    // If skill_fired failed while all behavioral graders passed, normalized passed becomes true
    const normalized = normalizeArmRuns(
      [{ score: 10 / 11, passed: false, error: null, graders: [gr("skill_fired", 1, false), gr("core", 10, true)] }],
      new Set(["skill_fired"]),
    );
    assert.equal(normalized[0].score, 1);
    assert.equal(normalized[0].passed, true);

    const guardCase = report.cases.find((c) => c.name === "lc-inflated-guard");
    assert.ok(Math.abs(guardCase.zeroChar.score - 0.7) < 1e-12);
    assert.equal(guardCase.verdict, "KEEP_FULL");
  });

  it("rejects invalid numeric CLI flags (--runs, --concurrency, --max-cost-usd) with exit 1", (t) => {
    const root = makeTempRepo(t);
    const badInvocations = [
      ["--runs", "abc"], ["--runs", "0"], ["--runs", "2x"],
      ["--concurrency", "NaN"], ["--concurrency=-1"],
      ["--max-cost-usd", "NaN"], ["--max-cost-usd", "0"], ["--max-cost-usd=-5"], ["--max-cost-usd", "3usd"],
    ];
    for (const badFlags of badInvocations) {
      const res = spawnSync(process.execPath, [SCRIPT, "--root", root, "--skill", "lean-code", "--case", "lc-*", "--dry-run", ...badFlags], { encoding: "utf8" });
      assert.equal(res.status, 1, `Expected exit 1 for ${badFlags.join(" ")}, got ${res.status}`);
      assert.match(res.stderr, /Invalid --(runs|concurrency|max-cost-usd)/);
    }
  });
});
