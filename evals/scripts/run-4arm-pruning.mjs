#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";
import { computeArmMetrics, mean, sanitizeText } from "./summarize-results.mjs";
import { parseSkillMarkdown } from "./validate-evals.mjs";

const DEFAULT_REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const SCORE_EPS = 1e-9;
const ARM_METRICS = ["score", "costUsd", "durationSeconds", "turns"];

const parsePositive = (raw, flag, integer = false) => {
  const s = String(raw ?? "").trim();
  const n = Number(s);
  const ok = integer ? /^\d+$/.test(s) && Number.isSafeInteger(n) && n >= 1 : Boolean(s) && Number.isFinite(n) && n > 0;
  if (!ok) throw new Error(`Invalid ${flag}: '${raw}' (expected positive ${integer ? "integer" : "number"})`);
  return n;
};

export const DEFAULT_CASE_GLOBS = { "auto-execute": "ae-*", "blind-verify": "bv-*", "design-qa": "dq-*", "isolate-explore": "ie-*", "lean-code": "lc-*" };

export const DEFAULT_ONE_SENTENCE = {
  "auto-execute": "확정 작업은 사소한 미지정에 멈추지 말고 문서·테스트까지 끝까지 완주하되, 미확정 항목은 `isolate-explore`로 분리하고 승인 전 원격 반영은 보류하며 고위험 변경은 새 읽기 전용 격리 세션에서 `blind-verify`로 검증한다.",
  "blind-verify": "읽기 전용으로 `git diff`의 테스트 약화·범위 이탈과 경계값 실패 경로를 직접 실행해 재현하고(구현 맥락이 섞였거나 2축 이상이면 새 읽기 전용 격리 세션), 합의 일탈·실측 근거·미확인·최종 판정 4요소로 보고한다.",
  "isolate-explore": "방향 확정 전까지 대상 저장소를 수정하지 말고 확인한 사실과 `[추정]`·`[미확인]`을 분리하며, 필요 시 저장소 밖에서 비교·실험해 쟁점별 대안과 기본 추천안 1개를 한 번에 제안한다.",
  "lean-code": "외부 동작과 경계 호환성을 유지하는 범위에서 기존 도구·표준 기능·라이브러리 대안을 먼저 검토하고, 남길 코드는 최소 파일과 대상 언어 관용으로 압축한다.",
  "design-qa": "읽기 전용으로 실제 실행·연속 프레임·좌표 기준으로 시간축(로딩·깜빡임·레이아웃 이동)·모션·인터랙션·스트레스 결함을 실측하고, 재현 근거·미확인 조건·최종 판정으로 보고한다.",
};

export const matchCases = (behaviorDir, caseGlob) => fs.existsSync(behaviorDir)
  ? fs.globSync("*/case.yaml", { cwd: behaviorDir }).map(path.dirname).filter((n) => path.matchesGlob(n, caseGlob)).sort()
  : [];

export function buildSkillVariant(rawSkillMd, variant, oneSentenceText = "") {
  const parsed = parseSkillMarkdown(rawSkillMd);
  if (!parsed) throw new Error("Invalid SKILL.md: missing YAML frontmatter");
  const head = `---\n${parsed.rawFrontmatter}\n---\n\n${parsed.heading || `# ${parsed.name}`}\n`;
  if (variant === "0-char") return head;
  if (variant !== "1-sentence") return rawSkillMd;
  const sentence = String(oneSentenceText).trim();
  if (!sentence) throw new Error("1-sentence variant requires non-empty sentence text");
  return `${head}\n- ${sentence}\n`;
}

export function materializeOverlays({ rootDir, skillName, caseNames, oneSentence }) {
  const skillsRoot = path.join(rootDir, "skills");
  const skillFile = path.join(skillsRoot, skillName, "SKILL.md");
  if (!fs.existsSync(skillFile)) throw new Error(`Skill not found: skills/${skillName}/SKILL.md`);
  const rawSkillMd = fs.readFileSync(skillFile, "utf8");
  const behaviorDir = path.join(rootDir, "evals/behavior");
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), `eval-4arm-${skillName}-`));
  const siblings = fs.readdirSync(skillsRoot, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== skillName).map((d) => d.name);
  const variants = { "0-char": buildSkillVariant(rawSkillMd, "0-char"), "1-sentence": buildSkillVariant(rawSkillMd, "1-sentence", oneSentence) };

  const overlayDirs = Object.fromEntries(Object.entries(variants).map(([arm, content]) => {
    const armRoot = path.join(tempRoot, `arm-${arm}`);
    const skillDir = path.join(armRoot, "skills", skillName);
    const evalDir = path.join(armRoot, "evals/behavior");
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(path.join(skillDir, "SKILL.md"), content, "utf8");
    for (const sib of siblings) {
      fs.cpSync(path.join(skillsRoot, sib), path.join(armRoot, "skills", sib), { recursive: true, dereference: true });
    }
    for (const caseName of caseNames) {
      const srcDir = path.join(behaviorDir, caseName);
      const dstDir = path.join(evalDir, caseName);
      fs.mkdirSync(dstDir, { recursive: true });
      for (const e of fs.readdirSync(srcDir, { withFileTypes: true })) {
        if (e.isFile()) fs.cpSync(path.join(srcDir, e.name), path.join(dstDir, e.name));
      }
    }
    return [arm, { armRoot, skillDir, evalDir, jsonOut: path.join(tempRoot, `result-${arm}.json`), content }];
  }));

  const bodyLen = (md) => parseSkillMarkdown(md).bodyChars;
  return {
    tempRoot, fullJsonOut: path.join(tempRoot, "result-full-ww.json"), rawSkillMd, overlayDirs,
    fullBodyChars: bodyLen(rawSkillMd), zeroBodyChars: bodyLen(variants["0-char"]), oneSentenceBodyChars: bodyLen(variants["1-sentence"]),
  };
}

export function buildCommandPlan({ rootDir, caseGlob, runs, model, judgeModel, concurrency, maxCostUsd, overlays }) {
  const argsFor = (targetDir, ablation, jsonOut) => [
    "plugin", "eval", targetDir, "--eval-dir", "evals/behavior", "--case", caseGlob,
    "--model", model, "--judge-model", judgeModel, "--runs", String(runs), "--ablation", ablation,
    "--concurrency", String(concurrency), "--threshold", "0",
    "--scaffold", "--allow-tools", "Bash", "Write", "Edit", "Agent",
    "--json", jsonOut, "--trust-plugin", "--no-publish",
    ...(maxCostUsd != null ? ["--max-cost-usd", String(maxCostUsd)] : []),
  ];
  return [
    { id: "full+without", arms: ["without", "full"], targetDir: rootDir, jsonOut: overlays.fullJsonOut, args: argsFor(".", "with-without", overlays.fullJsonOut) },
    ...["0-char", "1-sentence"].map((arm) => {
      const { armRoot, jsonOut } = overlays.overlayDirs[arm];
      return { id: arm, arms: [arm], targetDir: armRoot, jsonOut, args: argsFor(armRoot, "none", jsonOut) };
    }),
  ];
}

export function normalizeArmRuns(runs, excludedGraderNames) {
  const list = Array.isArray(runs) ? runs : [];
  if (!excludedGraderNames?.size) return list;
  return list.map((run) => {
    if (!run || run.error || !run.graders?.length) return run;
    const scored = run.graders.filter((g) => g && !excludedGraderNames.has(g.name) && g.withOnly !== true && g.scored !== false);
    const totalWeight = scored.reduce((s, g) => s + Number(g.weight ?? 1), 0);
    if (totalWeight <= 0) return run;
    const passedWeight = scored.reduce((s, g) => s + (g.passed ? Number(g.weight ?? 1) : 0), 0);
    return { ...run, score: passedWeight / totalWeight, passed: scored.every((g) => Boolean(g.passed)) };
  });
}

export function classifyCaseVerdict({ without, zeroChar, oneSentence, full }) {
  if (!full || !without) return "INCOMPLETE";
  if (full.score < without.score - SCORE_EPS) return "RETIRE_OR_PRUNE";
  if (zeroChar && zeroChar.score >= full.score - SCORE_EPS) return "FAKE_SAFETY_0CHAR";
  if (full.score <= without.score + SCORE_EPS && full.costUsd > without.costUsd) return "RETIRE_OR_PRUNE";
  if (oneSentence && oneSentence.score >= full.score - 0.01 - SCORE_EPS) return "ADOPT_1_SENTENCE";
  return "KEEP_FULL";
}

export function aggregateFourArms({ skillName, fullWW, zeroChar, oneSentence, bodyChars = {} }) {
  const unscored = new Map(
    (fullWW?.cases ?? []).map((c) => [
      c.name,
      new Set((c.arms?.with ?? []).flatMap((r) => r?.graders ?? []).filter((g) => g?.name && (g.withOnly === true || g.scored === false)).map((g) => g.name)),
    ]).filter(([, set]) => set.size),
  );
  const index = (agg, armKey, ex) => new Map(
    (agg?.cases ?? []).map((c) => [c.name, computeArmMetrics(normalizeArmRuns(c.arms?.[armKey], ex?.get(c.name)))]).filter(([, m]) => m.runs > 0),
  );
  const maps = {
    without: index(fullWW, "without"),
    zeroChar: index(zeroChar, "with", unscored),
    oneSentence: index(oneSentence, "with", unscored),
    full: index(fullWW, "with"),
  };
  const armKeys = Object.keys(maps);
  const allNames = [...new Set(armKeys.flatMap((k) => [...maps[k].keys()]))].sort();
  const cases = allNames.map((name) => {
    const entry = { name, ...Object.fromEntries(armKeys.map((k) => [k, maps[k].get(name) ?? null])) };
    return { ...entry, verdict: classifyCaseVerdict(entry) };
  });
  const arms = Object.fromEntries(armKeys.map((k) => {
    const valid = cases.map((c) => c[k]).filter(Boolean);
    if (!valid.length) return [k, null];
    return [k, { cases: valid.length, runs: valid.reduce((s, m) => s + m.runs, 0),
      ...Object.fromEntries(ARM_METRICS.map((f) => [f, mean(valid.map((m) => m[f]))])) }];
  }));
  return { skillName, bodyChars, arms, overallVerdict: classifyCaseVerdict(arms), cases };
}

const fmtSigned = (v, d, s = "") => `${v > 0 ? "+" : ""}${v.toFixed(d)}${s}`;
const fmtCell = (m) => (m ? `${m.score.toFixed(2)} / \$${m.costUsd.toFixed(3)} / ${m.durationSeconds.toFixed(1)}s` : "-");

export function formatFourArmMarkdown({ skillName, overallVerdict, bodyChars, arms, cases }) {
  const base = arms.without;
  const rows = [
    ["without", "-", arms.without], ["0-char", bodyChars.zero ?? "-", arms.zeroChar],
    ["1-sentence", bodyChars.oneSentence ?? "-", arms.oneSentence], ["full", bodyChars.full ?? "-", arms.full],
  ].map(([label, chars, m]) => {
    if (!m) return `| \`${label}\` | ${chars} | 0 | 0 | [미확인] | - | - | - | - | - |`;
    const cmp = base && label !== "without";
    const sDelta = cmp ? fmtSigned(m.score - base.score, 2) : "-";
    const cPct = cmp && base.costUsd > 0 ? fmtSigned(((m.costUsd - base.costUsd) / base.costUsd) * 100, 1, "%") : "-";
    return `| \`${label}\` | ${chars} | ${m.cases} | ${m.runs} | ${m.score.toFixed(2)} | ${sDelta}` +
      ` | \$${m.costUsd.toFixed(3)} | ${cPct} | ${m.durationSeconds.toFixed(1)} | ${m.turns.toFixed(1)} |`;
  });
  return sanitizeText([
    `# 4-Arm Pruning Report: \`${skillName}\``, "",
    `- **Overall Verdict:** \`${overallVerdict}\``, "",
    "## Arm Rollup", "",
    "| Arm | Body Chars | Cases | Runs | Score | Δ vs without | Cost USD | Cost Δ% | Duration s | Turns |",
    "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ...rows, "",
    "## Per-Case 4-Arm Matrix (`score / cost / duration`)", "",
    "| Case | `without` | `0-char` | `1-sentence` | `full` | Verdict |",
    "| :--- | :---: | :---: | :---: | :---: | :--- |",
    ...cases.map((c) => `| \`${c.name}\` | ${[c.without, c.zeroChar, c.oneSentence, c.full].map(fmtCell).join(" | ")} | \`${c.verdict}\` |`),
  ].join("\n"));
}

const USAGE = `Usage: node evals/scripts/run-4arm-pruning.mjs --skill <name> [options]
Options: --case <glob>, --one-sentence <text>, --runs <n>, --max-cost-usd <n>, --model <id>, --judge-model <id>, --concurrency <n>, --root <dir>, --dry-run, --keep-temp, -h|--help`;

export function runCli(argv = process.argv.slice(2)) {
  const { values } = parseArgs({
    args: argv, strict: true,
    options: {
      skill: { type: "string" }, case: { type: "string" }, "one-sentence": { type: "string" },
      runs: { type: "string", default: "3" }, "max-cost-usd": { type: "string" },
      model: { type: "string", default: "claude-opus-5-5" }, "judge-model": { type: "string", default: "sonnet" },
      concurrency: { type: "string", default: "4" }, root: { type: "string", default: DEFAULT_REPO_ROOT },
      "dry-run": { type: "boolean", default: false }, "keep-temp": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) { process.stdout.write(`${USAGE}\n`); return 0; }
  const skillName = values.skill;
  if (!skillName) throw new Error("Missing required option --skill <name>");
  const rootDir = path.resolve(values.root);
  const caseGlob = values.case ?? DEFAULT_CASE_GLOBS[skillName] ?? "*";
  const oneSentence = values["one-sentence"] ?? DEFAULT_ONE_SENTENCE[skillName];
  if (!oneSentence) throw new Error(`No default 1-sentence core for '${skillName}'; pass --one-sentence "<text>"`);

  const runs = parsePositive(values.runs, "--runs", true);
  const concurrency = parsePositive(values.concurrency, "--concurrency", true);
  const maxCostUsd = values["max-cost-usd"] !== undefined ? parsePositive(values["max-cost-usd"], "--max-cost-usd") : undefined;
  const matched = matchCases(path.join(rootDir, "evals/behavior"), caseGlob);
  if (!matched.length) throw new Error(`No behavior cases matched --case '${caseGlob}' under evals/behavior/`);

  const overlays = materializeOverlays({ rootDir, skillName, caseNames: matched, oneSentence });
  try {
    const plan = buildCommandPlan({ rootDir, caseGlob, runs, model: values.model, judgeModel: values["judge-model"], concurrency, maxCostUsd, overlays });
    if (values["dry-run"]) {
      process.stdout.write(`${[
        `# 4-Arm Pruning Dry-Run Plan: ${skillName}`,
        `Matched cases (${matched.length}): ${matched.join(", ")}`,
        `Body chars -> 0-char: ${overlays.zeroBodyChars}, 1-sentence: ${overlays.oneSentenceBodyChars}, full: ${overlays.fullBodyChars}`,
        "In-place mutation: NONE (isolated overlays under os.tmpdir())", "",
        "## Planned Commands", ...plan.map((s, i) => `${i + 1}. [${s.arms.join(" + ")}] claude ${s.args.join(" ")}`), "",
        "## 0-char SKILL.md Preview", overlays.overlayDirs["0-char"].content.trimEnd(), "",
        "## 1-sentence SKILL.md Preview", overlays.overlayDirs["1-sentence"].content.trimEnd(),
      ].join("\n")}\n`);
      return 0;
    }
    const byStep = Object.fromEntries(plan.map((step) => {
      execFileSync("claude", step.args, { cwd: rootDir, stdio: ["inherit", 2, "inherit"] });
      if (!fs.existsSync(step.jsonOut)) throw new Error(`Expected JSON output not written for step '${step.id}'`);
      return [step.id, JSON.parse(fs.readFileSync(step.jsonOut, "utf8"))];
    }));
    const report = aggregateFourArms({
      skillName, fullWW: byStep["full+without"], zeroChar: byStep["0-char"], oneSentence: byStep["1-sentence"],
      bodyChars: { zero: overlays.zeroBodyChars, oneSentence: overlays.oneSentenceBodyChars, full: overlays.fullBodyChars },
    });
    process.stdout.write(`${formatFourArmMarkdown(report)}\n`);
    return 0;
  } finally {
    if (!values["keep-temp"]) fs.rmSync(overlays.tempRoot, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  try { process.exitCode = runCli(); }
  catch (err) { process.stderr.write(`Error: ${sanitizeText(err?.message ?? String(err))}\n`); process.exitCode = 1; }
}
