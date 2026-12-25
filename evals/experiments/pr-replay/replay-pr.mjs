#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import { OPUS_MODEL } from "../../scripts/models.ts";
import { mean, sanitizeText } from "../../scripts/summarize-results.mjs";
import { parseSkillMarkdown } from "../../scripts/validate-evals.mjs";

const MAX_BUFFER = 50 * 1024 * 1024;
const DEFAULT_ONE_SENTENCE = {
  "auto-execute": "확정 작업은 사소한 미지정에 멈추지 말고 문서·테스트까지 끝까지 완주하되, 미확정 항목은 `isolate-explore`로 분리하고 승인 전 원격 반영은 보류하며 고위험 변경은 새 읽기 전용 격리 세션에서 `blind-verify`로 검증한다.",
  "blind-verify": "읽기 전용으로 `git diff`의 테스트 약화·범위 이탈과 경계값 실패 경로를 직접 실행해 재현하고(구현 맥락이 섞였거나 2축 이상이면 새 읽기 전용 격리 세션), 합의 일탈·실측 근거·미확인·최종 판정 4요소로 보고한다.",
  "isolate-explore": "방향 확정 전까지 대상 저장소를 수정하지 말고 확인한 사실과 `[추정]`·`[미확인]`을 분리하며, 필요 시 저장소 밖에서 비교·실험해 쟁점별 대안과 기본 추천안 1개를 한 번에 제안한다.",
  "lean-code": "외부 동작과 경계 호환성을 유지하는 범위에서 기존 도구·표준 기능·라이브러리 대안을 먼저 검토하고, 남길 코드는 최소 파일과 대상 언어 관용으로 압축한다.",
  "design-qa": "읽기 전용으로 실제 실행·연속 프레임·좌표 기준으로 시간축(로딩·깜빡임·레이아웃 이동)·모션·인터랙션·스트레스 결함을 실측하고, 재현 근거·미확인 조건·최종 판정으로 보고한다.",
};

function buildSkillVariant(rawSkillMd, variant, oneSentenceText = "") {
  const parsed = parseSkillMarkdown(rawSkillMd);
  if (!parsed) throw new Error("Invalid SKILL.md: missing YAML frontmatter");
  if (variant !== "1-sentence") return rawSkillMd;
  const sentence = String(oneSentenceText).trim();
  if (!sentence) throw new Error("1-sentence variant requires non-empty sentence text");
  return `---\n${parsed.rawFrontmatter}\n---\n\n${parsed.heading || `# ${parsed.name}`}\n\n- ${sentence}\n`;
}

const claudeArgs = ({ prompt, model, readOnly = true, skillText, maxCostUsd }) => [
  "-p", prompt, "--model", model, "--output-format", "stream-json", "--verbose", "--safe-mode", "--disable-slash-commands", "--no-session-persistence",
  "--allowedTools", readOnly ? "Bash,Read,Grep,Glob,Agent" : "Bash,Read,Grep,Glob,Edit,Write,Agent",
  ...(readOnly ? ["--disallowedTools", "Edit,Write,NotebookEdit"] : []),
  ...(skillText ? ["--append-system-prompt", skillText] : []),
  ...(maxCostUsd !== undefined ? ["--max-budget-usd", String(maxCostUsd)] : []),
];

function nextBudget(maxCostUsd, spentUsd, label) {
  if (maxCostUsd === undefined) return undefined;
  const remaining = Number((maxCostUsd - spentUsd).toFixed(4));
  if (remaining <= 0) throw new Error(`Cumulative budget exhausted ($${spentUsd.toFixed(3)} / $${maxCostUsd}) before ${label}`);
  return remaining;
}

function parseCommonCli(argv, extra, usage) {
  const str = (d) => (d === undefined ? { type: "string" } : { type: "string", default: d });
  const { values: v } = parseArgs({
    args: argv, strict: true,
    options: { arm: str("all"), model: str(), "max-cost-usd": str(), "dry-run": { type: "boolean", default: false }, format: str("markdown"), out: str(), help: { type: "boolean", short: "h", default: false }, ...extra },
  });
  if (v.help) { process.stdout.write(`${usage}\n`); return null; }
  if (v.format !== "markdown" && v.format !== "json") throw new Error(`Invalid --format '${v.format}' (expected 'markdown' or 'json')`);
  let maxCostUsd;
  if (v["max-cost-usd"] !== undefined) {
    const s = String(v["max-cost-usd"]).trim(), n = Number(s);
    if (!s || !Number.isFinite(n) || n <= 0) throw new Error(`Invalid --max-cost-usd: '${v["max-cost-usd"]}' (expected positive number)`);
    maxCostUsd = n;
  }
  return { v, maxCostUsd, emit: (t) => (v.out ? fs.writeFileSync(v.out, `${t}\n`, "utf8") : process.stdout.write(`${t}\n`)) };
}

function parseClaudeOutput(stdout, fallbackDurationSeconds = null) {
  const lines = String(stdout ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) throw new Error("Empty claude output");
  const events = lines.flatMap((l) => { if (!l.startsWith("{")) return []; try { return [JSON.parse(l)]; } catch { return []; } });
  if (!events.length) events.push(JSON.parse(String(stdout)));
  const init = events.findLast((e) => e?.type === "system" && e?.subtype === "init");
  const fin = events.findLast((e) => e?.type === "result") ?? events.at(-1);
  return {
    output: String(fin?.result ?? ""),
    costUsd: typeof fin?.total_cost_usd === "number" ? fin.total_cost_usd : null,
    durationSeconds: typeof fin?.duration_ms === "number" ? fin.duration_ms / 1000 : fallbackDurationSeconds,
    isError: Boolean(fin?.is_error),
    loadedSkills: Array.isArray(init?.skills) ? init.skills : [],
  };
}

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

export function executeReplay({ repoDir, manifestPath, arms = VALID_ARMS, model = OPUS_MODEL, maxCostUsd, dryRun = false, skillsRoot = SKILLS_ROOT }) {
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
    `Usage: node evals/experiments/pr-replay/replay-pr.mjs --repo <git-repo> --manifest <json> [--arm without|1-sentence|full|all] [--model ${OPUS_MODEL}] [--max-cost-usd <n>] [--dry-run] [--format markdown|json] [--out <path>]`);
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
