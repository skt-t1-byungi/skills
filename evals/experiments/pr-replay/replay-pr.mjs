#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { mean, sanitizeText } from "../../scripts/summarize-results.mjs";
import { buildSkillVariant, DEFAULT_ONE_SENTENCE } from "../../scripts/run-4arm-pruning.mjs";
import { claudeArgs, MAX_BUFFER, nextBudget, parseClaudeOutput, parseCommonCli } from "../blind-verify-2x2/run-2x2.mjs";

const SKILLS_ROOT = path.resolve(import.meta.dirname, "../../../skills");
const VALID_ARMS = ["without", "1-sentence", "full"];
const STRUCTURED_JSON_KEYS = new Set(["id", "skill", "mode", "arm", "status", "model"]);
const RESERVED_BASENAMES = new Set(["true", "false", "null", "full", "without", "review", "implement", "completed", "error", "markdown", "json", "cases", "arms", "results", "pass", "fail"]);
const git = (cwd, args) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

export function createSanitizer({ repoDir, manifestPath } = {}) {
  const expand = (p, token) => {
    if (!p) return [];
    const abs = path.resolve(p);
    let real;
    try { real = fs.realpathSync(abs); } catch {}
    return [abs, real].filter((v) => v && v.length >= 2).map((v) => [v, token]);
  };
  const seen = new Set();
  const pathRules = [...expand(repoDir, "<private-repo>"), ...expand(manifestPath, "<manifest>")]
    .sort(([a], [b]) => b.length - a.length)
    .filter(([v]) => !seen.has(v) && seen.add(v))
    .map(([v, token]) => [new RegExp(RegExp.escape(v), "g"), token]);
  const repoBase = repoDir ? path.basename(path.resolve(repoDir)) : null;
  const baseRe = repoBase?.length >= 4 && !RESERVED_BASENAMES.has(repoBase.toLowerCase())
    ? new RegExp(`(?<![A-Za-z0-9_-])${RegExp.escape(repoBase)}(?![A-Za-z0-9_-])`, "g")
    : null;
  const home = os.homedir();
  const homeRe = home && home !== "/" ? new RegExp(`${RegExp.escape(home)}(?:[/\\\\][^\\s"'\`),]*)?`, "g") : null;
  const apply = (text, withBase) => {
    let out = pathRules.reduce((s, [re, tok]) => s.replace(re, tok), String(text ?? ""));
    if (withBase && baseRe) out = out.replace(baseRe, "<private-repo>");
    if (homeRe) out = out.replace(homeRe, "<local-path>");
    return sanitizeText(out).replace(/\/(?:var\/folders|tmp)\/[^\s"'`),]*/g, "<tmp-path>");
  };
  return Object.assign((text) => apply(text, true), { pathsOnly: (text) => apply(text, false) });
}

export function sanitizeJsonValue(value, sanitize, key = null) {
  if (typeof value === "string") return key && STRUCTURED_JSON_KEYS.has(key) && typeof sanitize.pathsOnly === "function" ? sanitize.pathsOnly(value) : sanitize(value);
  if (Array.isArray(value)) return value.map((item) => sanitizeJsonValue(item, sanitize, key === "arms" ? "arm" : null));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, sanitizeJsonValue(v, sanitize, k)]));
  return value;
}

export function loadManifest(manifestPath) {
  const raw = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const list = Array.isArray(raw) ? raw : raw?.cases;
  if (!Array.isArray(list) || !list.length) throw new Error("Manifest must contain a non-empty 'cases' array");
  return list.map((c, i) => {
    for (const key of ["id", "skill", "baseCommit", "prompt"]) {
      if (typeof c?.[key] !== "string" || !c[key].trim()) throw new Error(`cases[${i}]: missing non-empty '${key}'`);
    }
    if (c.mode !== "review" && c.mode !== "implement") throw new Error(`cases[${i}](${c.id}): mode must be 'review' or 'implement'`);
    if (c.mode === "review" && !c.headCommit) throw new Error(`cases[${i}](${c.id}): review mode requires 'headCommit'`);
    return {
      id: c.id, skill: c.skill, baseCommit: c.baseCommit, headCommit: c.headCommit ?? null, mode: c.mode, prompt: c.prompt,
      expectedFindings: Array.isArray(c.expectedFindings) ? c.expectedFindings : [],
      oracleCmd: typeof c.oracleCmd === "string" && c.oracleCmd.trim() ? c.oracleCmd.trim() : null,
    };
  });
}

export const resolveCommit = (repoDir, ref) => git(repoDir, ["rev-parse", "--verify", `${ref}^{commit}`]).trim();
const gitStatusPorcelain = (repoDir) => git(repoDir, ["status", "--porcelain"]);

export function withDetachedWorktree(repoDir, sha, fn) {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), "pr-replay-wt-")), wtDir = path.join(parent, "wt");
  let added = false, removed = false;
  try {
    git(repoDir, ["worktree", "add", "--detach", wtDir, sha]);
    added = true;
    return fn(wtDir);
  } finally {
    if (added) { try { git(repoDir, ["worktree", "remove", "--force", wtDir]); removed = true; } catch {} }
    fs.rmSync(parent, { recursive: true, force: true });
    if (added && !removed) { try { git(repoDir, ["worktree", "prune"]); } catch {} }
  }
}

export function loadArmSkillText(skillName, arm, skillsRoot = SKILLS_ROOT) {
  if (arm === "without") return null;
  const skillFile = path.join(skillsRoot, skillName, "SKILL.md");
  if (!fs.existsSync(skillFile)) throw new Error(`Skill not found: skills/${skillName}/SKILL.md`);
  const raw = fs.readFileSync(skillFile, "utf8");
  if (arm === "full") return raw.trim();
  const sentence = DEFAULT_ONE_SENTENCE[skillName];
  if (!sentence) throw new Error(`No 1-sentence variant configured for skill '${skillName}'`);
  return buildSkillVariant(raw, "1-sentence", sentence).trim();
}

export function scoreExpectedFindings(output, expectedFindings = []) {
  if (!expectedFindings.length) return null;
  const text = String(output ?? "");
  const matched = expectedFindings.filter((item) => (typeof item === "string"
    ? new RegExp(item.split(/[-_\s]+/).map(RegExp.escape).join("[-_\\s]+"), "i")
    : new RegExp(item.pattern, item.flags ?? "i")).test(text)).length;
  return { matched, total: expectedFindings.length, recall: matched / expectedFindings.length };
}

export function buildClaudeArgs({ entry, baseSha, arm, model, maxCostUsd, skillsRoot = SKILLS_ROOT }) {
  const skillText = loadArmSkillText(entry.skill, arm, skillsRoot);
  const readOnly = entry.mode === "review";
  const prompt = readOnly ? `${entry.prompt}\n\nDiff range to inspect: \`git diff ${baseSha}..HEAD\`. Operate strictly read-only without editing files.` : entry.prompt;
  return { args: claudeArgs({ prompt, model, readOnly, skillText, maxCostUsd }), skillChars: skillText?.length ?? 0 };
}

export function executeReplay({ repoDir, manifestPath, arms = VALID_ARMS, model = "claude-opus-5-5", maxCostUsd, dryRun = false, skillsRoot = SKILLS_ROOT }) {
  const absRepo = path.resolve(repoDir), cases = loadManifest(manifestPath);
  const sanitize = createSanitizer({ repoDir: absRepo, manifestPath });
  const sourceHeadBefore = resolveCommit(absRepo, "HEAD"), sourceStatusBefore = gitStatusPorcelain(absRepo);
  const results = [];
  let spentUsd = 0;

  for (const entry of cases) {
    const baseSha = resolveCommit(absRepo, entry.baseCommit);
    const targetSha = entry.mode === "review" ? resolveCommit(absRepo, entry.headCommit) : baseSha;
    for (const arm of arms) {
      const runBudget = dryRun ? maxCostUsd : nextBudget(maxCostUsd, spentUsd, `${entry.id} (${arm})`);
      const { args, skillChars } = buildClaudeArgs({ entry, baseSha, arm, model, maxCostUsd: runBudget, skillsRoot });
      const baseRow = { id: entry.id, skill: entry.skill, mode: entry.mode, arm, skillChars, recall: null, oraclePassed: null, costUsd: null, durationSeconds: null, worktreeClean: null, loadedSkillsCount: null };
      const row = withDetachedWorktree(absRepo, targetSha, (wtDir) => {
        if (resolveCommit(wtDir, "HEAD") !== targetSha) throw new Error(`Worktree HEAD mismatch for ${entry.id}`);
        if (dryRun) return { ...baseRow, status: "dry_run_ok" };
        const started = Date.now();
        const res = spawnSync("claude", args, { cwd: wtDir, encoding: "utf8", timeout: 300_000, maxBuffer: MAX_BUFFER });
        const fallbackDur = (Date.now() - started) / 1000;
        let parsed = null;
        try { if (res.stdout?.trim()) parsed = parseClaudeOutput(res.stdout, fallbackDur); } catch {}
        const worktreeClean = gitStatusPorcelain(wtDir).trim() === "" && resolveCommit(wtDir, "HEAD") === targetSha;
        const failed = res.error || res.status !== 0 || !parsed || parsed.isError;
        let oraclePassed = null;
        if (!failed && entry.oracleCmd) {
          const { NODE_TEST_CONTEXT: _, ...env } = process.env;
          const oRes = spawnSync("bash", ["-lc", entry.oracleCmd], { cwd: wtDir, env, encoding: "utf8", timeout: 120_000 });
          oraclePassed = oRes.status === 0 && !oRes.error;
        }
        return {
          ...baseRow, status: failed ? "error" : "completed",
          recall: failed ? null : scoreExpectedFindings(parsed.output, entry.expectedFindings)?.recall ?? null,
          oraclePassed, costUsd: parsed?.costUsd ?? null, durationSeconds: parsed?.durationSeconds ?? fallbackDur,
          worktreeClean, loadedSkillsCount: parsed ? parsed.loadedSkills.length : null,
        };
      });
      results.push(row);
      if (typeof row.costUsd === "number") spentUsd += row.costUsd;
    }
  }

  const sourceRepoUnchanged = resolveCommit(absRepo, "HEAD") === sourceHeadBefore && gitStatusPorcelain(absRepo) === sourceStatusBefore;
  if (!sourceRepoUnchanged) throw new Error("Source repository mutated unexpectedly during replay");
  const byArm = Object.fromEntries(arms.map((arm) => {
    const sub = results.filter((r) => r.arm === arm);
    const avg = (fn) => mean(sub.map(fn).filter((v) => typeof v === "number"));
    return [arm, { cases: sub.length, recall: avg((r) => r.recall), oraclePassRate: avg((r) => (typeof r.oraclePassed === "boolean" ? Number(r.oraclePassed) : null)), costUsd: avg((r) => r.costUsd), durationSeconds: avg((r) => r.durationSeconds) }];
  }));
  return { dryRun, model, casesCount: cases.length, arms, totalCostUsd: dryRun ? null : Number(spentUsd.toFixed(6)), sourceRepoUnchanged, byArm, results, sanitize };
}

export function formatReplayMarkdown(report) {
  const pct = (v) => (typeof v === "number" ? `${(v * 100).toFixed(0)}%` : "-");
  const usd = (v) => (typeof v === "number" ? `$${v.toFixed(3)}` : "-");
  const sec = (v) => (typeof v === "number" ? `${v.toFixed(1)}s` : "-");
  return report.sanitize([
    `# PR Replay Report (${report.dryRun ? "Dry-Run" : "Live"}, model=\`${report.model}\`)`, "",
    "## Per-Arm Rollup", "",
    "| Arm | Cases | Recall | Oracle Pass | Cost USD | Duration |", "| :--- | :-: | :-: | :-: | :-: | :-: |",
    ...report.arms.map((arm) => { const m = report.byArm[arm]; return `| \`${arm}\` | ${m.cases} | ${pct(m.recall)} | ${pct(m.oraclePassRate)} | ${usd(m.costUsd)} | ${sec(m.durationSeconds)} |`; }),
    "", "## Per-Case Matrix (Sanitized — No Repo Paths or Diffs)", "",
    "| Case ID | Skill | Mode | Arm | Skill Chars | Status | Recall | Oracle | Cost | Duration |",
    "| :--- | :--- | :-: | :--- | :-: | :-: | :-: | :-: | :-: | :-: |",
    ...report.results.map((r) => `| \`${r.id}\` | \`${r.skill}\` | \`${r.mode}\` | \`${r.arm}\` | ${r.skillChars} | \`${r.status}\` | ${pct(r.recall)} | ${r.oraclePassed === null ? "-" : r.oraclePassed ? "PASS" : "FAIL"} | ${usd(r.costUsd)} | ${sec(r.durationSeconds)} |`),
  ].join("\n"));
}

export function runCli(argv = process.argv.slice(2)) {
  const cli = parseCommonCli(argv, { repo: { type: "string" }, manifest: { type: "string" } },
    "Usage: node evals/experiments/pr-replay/replay-pr.mjs --repo <git-repo> --manifest <json> [--arm without|1-sentence|full|all] [--model claude-opus-5-5] [--max-cost-usd <n>] [--dry-run] [--format markdown|json] [--out <path>]");
  if (!cli) return 0;
  const { v, maxCostUsd, emit } = cli;
  if (!v.repo || !v.manifest) throw new Error("Required options: --repo <path> and --manifest <json>");
  const arms = v.arm === "all" ? VALID_ARMS : [v.arm];
  if (arms.some((a) => !VALID_ARMS.includes(a))) throw new Error(`Invalid --arm '${v.arm}'`);
  const report = executeReplay({ repoDir: v.repo, manifestPath: v.manifest, arms, model: v.model, maxCostUsd, dryRun: v["dry-run"] });
  const { sanitize, ...serializable } = report;
  emit(v.format === "json" ? JSON.stringify(sanitizeJsonValue(serializable, sanitize), null, 2) : formatReplayMarkdown(report));
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  try { process.exitCode = runCli(); }
  catch (err) { process.stderr.write(`Error: ${sanitizeText(err?.message ?? String(err))}\n`); process.exitCode = 1; }
}
