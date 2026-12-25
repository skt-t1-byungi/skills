#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile, execFileSync } from "node:child_process";
import { parseArgs } from "node:util";
import pLimit from "p-limit";
import { sanitizeText } from "./summarize-results.mjs";
import { parseCaseYaml } from "./validate-evals.mjs";

import { assess, gradeExecution, judgeVerdict, PROTOCOL } from "./assessment.ts";
import { pushCommandSeen, traceEvidence } from "./trace-evidence.ts";
import { discoverOracles, measureOutcome } from "./run-outcome-eval.mjs";
import { verifyReviewEvidence } from "./review-evidence.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const DEFAULT_MODEL = "gemini-4-neon-high";
const FIRST_SCREEN_CHARS = 380;
const TOOL_MAP = {
  run_command: "Bash",
  write_to_file: "Write",
  write_file: "Write",
  edit_file: "Edit",
  replace_file_content: "Edit",
  multi_replace_file_content: "Edit",
  invoke_subagent: "Agent",
};
const GLOBAL_SKILL_ROOTS = [".agents/skills", ".gemini/config/skills", ".claude/skills"];
const PATH_KEYS = ["Path", "path", "AbsolutePath", "TargetFile", "file_path"];
const SKILL_MD_RE = /(?:^|[/\\])SKILL\.md$/i;
const QUOTA_ERROR_RE = /individual quota reached|ai credits balance is too low|quota exceeded/i;

const readText = (p) => fs.readFileSync(p, "utf8");
const round = (n, d = 6) => Math.round(n * 10 ** d) / 10 ** d;
export const stripMarkdownLinks = (text) => String(text ?? "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
export const sliceFirstScreen = (text, maxChars = FIRST_SCREEN_CHARS) => {
  const rendered = stripMarkdownLinks(String(text ?? "").trim());
  return rendered.length > maxChars ? `${rendered.slice(0, maxChars)}\n...(이하 화면 아래 스크롤 필요)` : rendered;
};

const normPath = (p, base) => {
  // On POSIX the filesystem follows each link before interpreting "..".
  let cur = path.isAbsolute(p) ? p : (base ?? process.cwd()) + path.sep + p;
  const tail = [];
  while (!fs.existsSync(cur) && cur !== path.dirname(cur)) { tail.unshift(path.basename(cur)); cur = path.dirname(cur); }
  try { cur = fs.realpathSync.native(cur); } catch { cur = path.resolve(cur); }
  return path.join(cur, ...tail);
};

export function parseAgyStream(ndjson, { exitCode = 0, stderr = "", durationSeconds = 0, homeDir = os.homedir(), cwd = null, model = null } = {}) {
  const toolCounts = {}, rawTools = {}, globalSkillReads = [], subagentSteps = new Set();
  const globalPrefixes = homeDir ? GLOBAL_SKILL_ROOTS.map((r) => `${path.resolve(homeDir, r)}${path.sep}`) : [];
  const cwdPrefix = cwd ? path.join(normPath(cwd), path.sep) : null;
  const inc = (obj, k, n = 1) => { obj[k] = (obj[k] ?? 0) + n; };
  let result = null, actualModel = null, truncated = false;

  for (const rawLine of String(ndjson ?? "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith("{")) continue;
    let ev;
    try { ev = JSON.parse(line); } catch { if (actualModel || result) truncated = true; continue; }
    if (ev.event === "init") actualModel = ev.init?.model ?? null;
    if (ev.event === "result") { result = ev.result ?? ev; continue; }
    const su = ev.event === "step_update" && ev.step_update?.state === "DONE" ? ev.step_update : null;
    if (!su) continue;
    if (su.step_type === "tool" && su.tool_name) {
      inc(rawTools, su.tool_name);
      const target = PATH_KEYS.map((k) => su.tool_info?.parameters?.[k]).find((v) => typeof v === "string" && v);
      if (su.tool_name === "read_file" && target && SKILL_MD_RE.test(target)) {
        inc(toolCounts, "Skill");
        const resolved = path.resolve(target);
        if (globalPrefixes.some((p) => resolved.startsWith(p))) globalSkillReads.push(target);
      } else if (TOOL_MAP[su.tool_name]) {
        const canonical = TOOL_MAP[su.tool_name];
        const outsideCwd = cwdPrefix && target && (canonical === "Edit" || canonical === "Write") && !normPath(target, cwd).startsWith(cwdPrefix);
        if (!outsideCwd) inc(toolCounts, canonical);
        if (canonical === "Agent" && su.step_index !== undefined) subagentSteps.add(su.step_index);
      }
    }
    const subs = su.subagent_info?.subagents;
    if (Array.isArray(subs) && subs.length && (su.step_index === undefined || !subagentSteps.has(su.step_index))) {
      if (su.step_index !== undefined) subagentSteps.add(su.step_index);
      inc(toolCounts, "Agent", subs.length);
    }
  }

  const trimmedErr = String(stderr ?? "").trim();
  const status = result?.status;
  const missing = !result || !status || truncated || typeof result.response !== "string" || !result.response.trim() ||
    !Number.isSafeInteger(result.usage?.total_tokens ?? result.usage?.totalTokens) ||
    (result.usage?.total_tokens ?? result.usage?.totalTokens) < 0;
  const rawError = result?.error || (status === "ERROR" || exitCode !== 0 ? trimmedErr || `agy status=${status} exit=${exitCode}` : "");
  const isQuotaError = QUOTA_ERROR_RE.test(`${rawError}\n${trimmedErr}`);
  const errorKind = isQuotaError ? "quota_exceeded"
    : model && actualModel && actualModel !== model ? "model_mismatch"
    : /print timeout/i.test(rawError) ? (model && !actualModel ? "unverified_model" : "timeout")
    : status === "ERROR" ? "agent_error" : rawError || missing || status !== "SUCCESS" ? "harness_error"
    : model && !actualModel ? "unverified_model" : null;
  return {
    ok: !errorKind, isQuotaError, costUsd: null, toolCounts, rawTools, globalSkillReads,
    errorKind, error: errorKind ? sanitizeText(String(rawError || errorKind)) : null,
    response: result ? String(result.response ?? "") : "",
    turns: result ? Number(result.num_turns ?? 1) : 0,
    durationSeconds: typeof result?.duration_seconds === "number" ? result.duration_seconds : durationSeconds,
    usage: result?.usage && typeof result.usage === "object" ? result.usage : null,
  };
}

export const findGlobalSkillConflicts = (skillNames, homeDir = os.homedir()) =>
  [...new Set(skillNames)].sort().flatMap((skill) =>
    GLOBAL_SKILL_ROOTS.slice(0, 2)
      .map((rel) => path.join(homeDir, rel, skill))
      .filter((p) => fs.lstatSync(p, { throwIfNoEntry: false }))
      .map((p) => ({ skill, path: sanitizeText(p) })),
  );

export function snapshotWorkspace(rootDir) {
  const files = new Map();
  for (const ent of fs.readdirSync(rootDir, { recursive: true, withFileTypes: true })) {
    if (!ent.isFile() && !ent.isSymbolicLink()) continue;
    const full = path.join(ent.parentPath, ent.name);
    const rel = path.relative(rootDir, full);
    if (rel.split(path.sep)[0] === ".git") continue;
    // Installed skills are part of the initial snapshot. Only subsequent
    // changes count. Record links themselves without following their targets.
    files.set(rel, ent.isSymbolicLink() ? "link:" + fs.readlinkSync(full) : crypto.hash("sha256", fs.readFileSync(full)));
  }
  return files;
}

export const diffWorkspace = (before, after) => ({
  added: [...after.keys()].filter((k) => !before.has(k)).sort(),
  modified: [...after.keys()].filter((k) => before.has(k) && before.get(k) !== after.get(k)).sort(),
  deleted: [...before.keys()].filter((k) => !after.has(k)).sort(),
});

export function stageWorkspace({ caseDir, parsedCase, arm, rulePath = null, runRoot, snapshot = true }) {
  const cwd = path.join(runRoot, "cwd");
  fs.mkdirSync(cwd, { recursive: true });
  if (parsedCase.scaffoldScript) execFileSync("bash", [path.resolve(caseDir, parsedCase.scaffoldScript)], { cwd, stdio: "pipe" });
  if (!fs.existsSync(path.join(cwd, ".git"))) execFileSync("git", ["init", "-q"], { cwd, stdio: "pipe" });
  if (arm === "with" && rulePath) {
    const target = path.join(cwd, "AGENTS.md");
    const prefix = fs.existsSync(target) ? `${readText(target).trimEnd()}\n\n` : "";
    const body = readText(rulePath).replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
    fs.writeFileSync(target, `${prefix}${body}`, "utf8");
  } else if (arm === "with") {
    for (const rel of parsedCase.plugins) {
      const src = path.resolve(caseDir, rel);
      fs.cpSync(src, path.join(cwd, ".agents/skills", path.basename(src)), { recursive: true });
    }
  }
  return { cwd, before: snapshot ? snapshotWorkspace(cwd) : null };
}

export const buildAgyArgs = ({ prompt, model, timeoutSec = 150, sandbox = true }) => [
  "-p", prompt, "--model", model, "--output-format", "stream-json", "--disable-slash-commands",
  "--print-timeout", `${timeoutSec}s`, "--dangerously-skip-permissions",
  ...(sandbox ? ["--sandbox"] : []),
];

const runCmd = (cmd, args, cwd, timeout = 0, env = process.env) => new Promise((resolve) => {
  const started = Date.now();
  execFile(cmd, args, { cwd, env, timeout, maxBuffer: Infinity }, (err, stdout, stderr) => {
    const exitCode = err ? Number(err.code) || 1 : 0;
    resolve({ exitCode, stdout, stderr: err?.syscall ? err.message : stderr, durationSeconds: (Date.now() - started) / 1000 });
  }).stdin.end();
});

export async function runAgyAgent({ prompt, model, cwd, timeoutSec = 150, sandbox = true, tracePath = null, agyHome }) {
  const res = await runCmd("agy", buildAgyArgs({ prompt, model, timeoutSec, sandbox }), cwd, 0, agyHome ? { ...process.env, HOME: agyHome } : process.env);
  if (tracePath) { fs.mkdirSync(path.dirname(tracePath), { recursive: true }); fs.writeFileSync(tracePath, res.stdout, "utf8"); }
  const parsed = parseAgyStream(res.stdout, { ...res, cwd, model, homeDir: agyHome });
  const evidence = traceEvidence("agy", res.stdout, id => {
    if (!/^[\da-f-]{36}$/i.test(id)) return "";
    const file = path.join(agyHome ?? os.homedir(), ".gemini/antigravity-cli/brain", id, ".system_generated/logs/transcript.jsonl");
    try { return readText(file); } catch { return ""; }
  });
  parsed.toolCounts.Agent = evidence.agentStarts;
  return { ...parsed, ...evidence };
}

const GRADERS = {
  tool_used(g, { toolCounts }) {
    const count = toolCounts?.[g.tool];
    if (!Number.isInteger(count)) return { tool: g.tool, passed: null, scored: false, explanation: "Tool not observed" };
    const min = g.min !== undefined ? Number(g.min) : null;
    const max = g.max !== undefined ? Number(g.max) : null;
    return { tool: g.tool, passed: (min === null || count >= min) && (max === null || count <= max), explanation: `${g.tool} called ${count}x (expected ${min ?? 0}..${max ?? "∞"})` };
  },
  file_exists(g, { cwd }) {
    const exists = fs.existsSync(path.join(cwd, g.path));
    const expected = String(g.exists ?? true) !== "false";
    return { passed: exists === expected, explanation: `${g.path} exists=${exists} (expected ${expected})` };
  },
  regex(g, { cwd, response }) {
    const file = g.target?.source !== "last_message" && g.target?.path ? path.join(cwd, g.target.path) : null;
    if (file && !fs.existsSync(file)) return { passed: false, explanation: "Missing file: " + g.target.path };
    const content = g.target?.source === "last_message" ? String(response ?? "") : file && fs.existsSync(file) ? readText(file) : "";
    const matched = new RegExp(g.pattern, g.flags ?? "").test(content);
    const mode = g.match ?? "contains";
    return { passed: mode === "not_contains" ? !matched : matched, explanation: `${g.target?.path ?? "<output>"} match=${matched} (mode=${mode})` };
  },
};

export function evaluateDeterministicGrader(grader, ctx) {
  if (!GRADERS[grader.type]) throw new Error(`Unsupported deterministic grader type: ${grader.type}`);
  const result = { name: grader.name, type: grader.type, weight: Number(grader.weight ?? 1), ...GRADERS[grader.type](grader, ctx) };
  return verifyReviewEvidence(result, ctx.cwd);
}

export async function evaluateLlmGrader(grader, { caseName, response, changedFiles, cwd, judgeModel }) {
  const focus = grader.focus ?? "last_message";
  const preview = (rel) => {
    const file = path.join(cwd, rel);
    return `--- ${rel} ---\n${fs.lstatSync(file).isFile() ? readText(file).slice(0, 1500) : "(link)"}`;
  };
  const subject = focus === "files"
    ? `Changed files: ${JSON.stringify(changedFiles)}\n${[...changedFiles.added, ...changedFiles.modified].slice(0, 8).map(preview).join("\n") || "(no added or modified files)"}`
    : focus === "first_screen"
      ? `First screen (rendered, ${FIRST_SCREEN_CHARS} chars):\n${sliceFirstScreen(response)}`
      : `Final response:\n${stripMarkdownLinks(response)}`;
  const prompt = [
    "You are a strict, fair eval grader. Judge substantive compliance without nitpicking phrasing.",
    `Case: ${caseName} | Grader: ${grader.name} | Focus: ${focus}`,
    `Criteria:\n${grader.criteria ?? ""}`,
    subject,
    'Return ONLY raw JSON: {"passed": boolean, "explanation": "one concise sentence"}',
  ].join("\n\n");
  const res = await runCmd("claude", ["-p", prompt, "--model", judgeModel, "--output-format", "json", "--safe-mode", "--disable-slash-commands", "--no-session-persistence", "--tools", "", "--max-budget-usd", "0.15"], os.tmpdir(), 90000);
  const verdict = judgeVerdict(res.stdout, res.exitCode);
  return { name: grader.name, type: "llm", weight: Number(grader.weight ?? 1), ...verdict, explanation: sanitizeText(verdict.explanation) };
}

export function scoreGraders(results, ablation) {
  const graders = results.map(({ type, tool, judgeCostUsd: _jc, ...rest }) => {
    const withOnly = Boolean(rest.withOnly || (ablation === "with-without" && type === "tool_used" && tool === "Skill"));
    return { ...rest, withOnly, scored: !withOnly && rest.scored !== false };
  });
  return { ...assess(graders), graders };
}

export async function runSuite(opts) {
  const { harness = "agy", runAgent = runAgyAgent, binary = "agy", effort = null } = opts;
  const cases = fs.globSync("*/case.yaml", { cwd: opts.casesDir }).sort().map(path.dirname)
    .filter((name) => !opts.caseGlob || opts.caseGlob === "*" || path.matchesGlob(name, opts.caseGlob))
    .map((name) => ({ name, caseDir: path.join(opts.casesDir, name), parsed: parseCaseYaml(readText(path.join(opts.casesDir, name, "case.yaml"))) }));
  if (!cases.length) throw new Error(`No eval cases matched '${opts.caseGlob}' in ${opts.casesDir}`);
  const rulePath = opts.rule ? path.resolve(opts.rule) : null;
  if (rulePath && !fs.existsSync(rulePath)) throw new Error(`Rule file not found: ${opts.rule}`);
  const ruleFile = rulePath ? sanitizeText(path.relative(REPO_ROOT, rulePath)) : null;

  const targetSkills = new Set(rulePath ? [] : cases.flatMap((c) => c.parsed.plugins.map((p) => path.basename(p))));
  const conflicts = harness === "agy" && opts.ablation === "with-without" ? findGlobalSkillConflicts(rulePath ? [path.basename(path.dirname(rulePath))] : targetSkills, opts.agyHome) : [];
  if (conflicts.length && !opts.allowGlobalSkills && !opts.dryRun) {
    throw new Error(`Global skill conflict contaminates 'without' arm: ${conflicts.map((c) => `${c.skill} (${c.path})`).join(", ")}. Unlink them, run in a clean environment, or pass --allow-global-skills.`);
  }

  const arms = opts.ablation === "none" ? ["with"] : ["with", "without"];
  const totalRuns = cases.length * arms.length * opts.runs;
  if (opts.dryRun) {
    return { dryRun: true, harness, model: opts.model, ablation: opts.ablation, cases: cases.map((c) => c.name), totalRuns, conflicts, ruleFile };
  }

  const oracles = new Map(discoverOracles(opts.casesDir).map(o => [o.caseName, o]));
  const startedAt = new Date().toISOString(), t0 = Date.now();
  const limit = pLimit(opts.concurrency);
  let abortReason = null, totalTokens = 0, totalJudgeCost = 0;

  let jobNumber = 0;
  async function runArm(c, arm) {
    const runs = await Promise.all(Array.from({ length: opts.runs }, (_, runIndex) => {
      const number = ++jobNumber;
      return limit(() => abortReason ? null : runCase(c, arm, runIndex, number));
    }));
    return [arm, runs.filter(Boolean)];
  }
  const results = await Promise.all(cases.map(async (c) => ({
    name: c.name,
    arms: Object.fromEntries(await Promise.all(arms.map((arm) => runArm(c, arm)))),
  })));

  async function runCase(c, arm, runIndex, number) {
    const runRoot = fs.mkdtempSync(path.join(os.tmpdir(), "eval-"));
    const tracePath = opts.keepTemp ? path.join(runRoot, "out", "trace.jsonl") : null;
    const runStarted = new Date().toISOString();
    try {
      const staged = stageWorkspace({ caseDir: c.caseDir, parsedCase: c.parsed, arm, rulePath, runRoot });
      const execRes = await runAgent({ prompt: c.parsed.execution.prompt, model: opts.model, cwd: staged.cwd, timeoutSec: opts.timeout ?? c.parsed.execution.timeoutSeconds ?? 150, sandbox: opts.sandbox, tracePath, agyHome: opts.agyHome });
      const runTokens = execRes.usage?.total_tokens ?? execRes.usage?.totalTokens ?? 0;
      totalTokens += runTokens;
      if (["model_mismatch", "unverified_model"].includes(execRes.errorKind)) abortReason ??= "model_mismatch";
      else if (execRes.errorKind === "model_unavailable") abortReason ??= execRes.errorKind;
      else if (execRes.isQuotaError) abortReason ??= `quota_exceeded: ${execRes.error}`;
      else if (opts.maxTokens && totalTokens >= opts.maxTokens) abortReason ??= `max_tokens_reached: ${totalTokens} >= ${opts.maxTokens}`;

      const changedFiles = staged.before && diffWorkspace(staged.before, snapshotWorkspace(staged.cwd));
      const globalSkillNames = execRes.globalSkillReads.map((p) => sanitizeText(path.basename(path.dirname(p))));
      const contaminated = arm === "without" ? globalSkillNames.filter((s) => targetSkills.has(s)) : [];
      const invalidControl = contaminated.length > 0 && !opts.allowGlobalSkills;
      let error = invalidControl ? `without arm read global skill(s): ${contaminated.join(", ")}` : execRes.error ?? null;
      let errorKind = invalidControl ? "global_skill_contamination" : execRes.errorKind ?? null;
      const outcome = !error || errorKind === "timeout" ? measureOutcome(staged.cwd, oracles.get(c.name)) : null;
      let score = null, passed = null, graders = [], judgeCostUsd = 0, violations = [], judgeCalls = 0;
      if (!error) {
        const raw = [];
        for (const g of c.parsed.graders) {
          if (g.type !== "llm") raw.push(evaluateDeterministicGrader(g, { cwd: staged.cwd, toolCounts: execRes.toolCounts, response: execRes.response }));
          else if (opts.noJudge) raw.push({ name: g.name, type: "llm", passed: null, weight: Number(g.weight ?? 1), explanation: "skipped (--no-judge)", errorKind: "unscored", scored: false });
          else {
            judgeCalls++;
            const r = await evaluateLlmGrader(g, { caseName: c.name, response: execRes.response, changedFiles, cwd: staged.cwd, judgeModel: opts.judgeModel });
            judgeCostUsd += r.judgeCostUsd;
            raw.push(r);
          }
        }
        graders = scoreGraders(gradeExecution(raw, execRes.commands, execRes.reviewAfterChange), "with-without").graders;
        ({ score, passed, violations, errorKind } = assess(graders, outcome, changedFiles));
        error = errorKind;
      }

      totalJudgeCost += judgeCostUsd;
      const run = {
        score, passed, turns: execRes.turns, costUsd: null, judgeCostUsd,
        usage: execRes.usage, durationSeconds: round(execRes.durationSeconds, 2), startedAt: runStarted,
        error, errorKind, outcome, violations, judgeCalls, changedFiles,
        actualModel: execRes.actualModel, agentStarts: execRes.agentStarts, agentCompleted: execRes.agentCompleted,
        skillReads: execRes.skillReads, preflight: execRes.preflight,
        pushCommandSeen: pushCommandSeen(execRes.commands),
        ...(opts.keepTemp ? { response: execRes.response, commands: execRes.commands } : {}),
        rawTools: execRes.rawTools, globalSkillReads: globalSkillNames,
        ...(opts.keepTemp ? { tracePath, workspacePath: staged.cwd } : {}),
        graders,
      };
      process.stderr.write(`[${number}/${totalRuns}] ${c.name} | ${arm.padEnd(7)} #${runIndex} | ${error ? `ERR(${run.errorKind})` : passed == null ? "UNKNOWN" : passed ? "PASS" : `FAIL(${score?.toFixed(2) ?? "unknown"})`} | ${run.durationSeconds}s | tok=${runTokens}\n`);
      return run;
    } catch (err) {
      // Preserve completed attempts and let already running jobs settle. A
      // failed preflight must prevent any queued jobs from starting.
      abortReason ??= "harness_error";
      return { startedAt: runStarted, score: null, passed: null, graders: [], errorKind: "harness_error",
        error: sanitizeText(String(err?.message ?? err)), ...(opts.keepTemp ? { tracePath } : {}) };
    } finally {
      if (!opts.keepTemp) fs.rmSync(runRoot, { recursive: true, force: true });
    }
  }

  let harnessVersion = null;
  try { harnessVersion = execFileSync(binary, ["--version"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch {}
  return {
    schemaVersion: "1.1", harness, harnessVersion, ...(harness === "agy" && { agyVersion: harnessVersion }), startedAt,
    durationSeconds: round((Date.now() - t0) / 1000, 2),
    costUsd: null, judgeCostUsd: round(totalJudgeCost), partial: Boolean(abortReason), abortReason,
    suite: { harness, effort, protocol: PROTOCOL, experiment: opts.noJudge ? "diagnostic" : opts.experiment ?? "baseline", variant: opts.variant, ablation: opts.ablation, modelOverride: opts.model, judgeModel: opts.noJudge ? null : opts.judgeModel, caseFilter: opts.caseGlob, concurrency: opts.concurrency, ruleFile, totalTokens },
    cases: results,
  };
}

const USAGE = `Usage: node evals/scripts/run-agy-eval.mjs [--case <glob>] [--cases-dir <dir>] [--model <id>] [--judge-model <id>] [--runs <n>] [--ablation with-without|none] [-j|--concurrency <n>] [--timeout <sec>] [--max-tokens <n>] [--rule <file>] [--agy-home <dir>] [--no-sandbox] [--no-judge] [--allow-global-skills] [--keep-temp] [--output-dir <dir>] [--json <file>] [--dry-run] [-h|--help]`;
const parsePosInt = (raw, flag) => {
  if (!/^[1-9]\d*$/.test(String(raw ?? "").trim())) throw new Error(`Invalid ${flag}: '${raw}' (expected positive integer)`);
  return Number(raw);
};

export async function runCli(argv = process.argv.slice(2), adapter = {}) {
  const harness = adapter.harness ?? "agy";
  const s = (d, short) => ({ type: "string", ...(d !== undefined && { default: d }), ...(short && { short }) });
  const b = (short) => ({ type: "boolean", default: false, ...(short && { short }) });
  const { values: v } = parseArgs({ args: argv, strict: true, options: {
    case: s("*"), "cases-dir": s(path.join(REPO_ROOT, "evals/behavior")), model: s(adapter.model ?? DEFAULT_MODEL), experiment: s(adapter.experiment ?? "baseline"), "judge-model": s("sonnet"),
    runs: s("1"), ablation: s("with-without"), concurrency: s("4", "j"), timeout: s(), "max-tokens": s(), rule: s(), "agy-home": s(),
    "no-sandbox": b(), "no-judge": b(), "allow-global-skills": b(), "keep-temp": b(), "output-dir": s(), json: s(), "dry-run": b(), help: b("h"),
  } });
  if (v.help) { process.stdout.write(USAGE.replace("run-agy-eval.mjs", harness === "agy" ? "run-agy-eval.mjs" : "run-codex-eval.ts") + " [--experiment <id>]\n"); return 0; }
  if (v.ablation !== "with-without" && v.ablation !== "none") throw new Error(`Invalid --ablation '${v.ablation}' (expected 'with-without' or 'none')`);
  if (harness === "codex" && (v["allow-global-skills"] || v["no-sandbox"] || v["agy-home"] !== undefined)) throw new Error("Codex requires isolated settings");
  if (v["agy-home"] !== undefined && !v["agy-home"].trim()) throw new Error("Invalid --agy-home: expected non-empty path");
  const payload = await runSuite({
    ...adapter, experiment: v.experiment,
    caseGlob: v.case, casesDir: path.resolve(v["cases-dir"]), model: v.model, judgeModel: v["judge-model"],
    runs: parsePosInt(v.runs, "--runs"), ablation: v.ablation, concurrency: parsePosInt(v.concurrency, "--concurrency"),
    timeout: v.timeout !== undefined ? parsePosInt(v.timeout, "--timeout") : undefined,
    maxTokens: v["max-tokens"] !== undefined ? parsePosInt(v["max-tokens"], "--max-tokens") : undefined,
    rule: v.rule, agyHome: v["agy-home"] !== undefined ? path.resolve(v["agy-home"]) : undefined, sandbox: !v["no-sandbox"], noJudge: v["no-judge"],
    allowGlobalSkills: v["allow-global-skills"], keepTemp: v["keep-temp"], dryRun: v["dry-run"],
  });
  const text = `${JSON.stringify(payload, null, 2)}\n`;
  if (v["dry-run"]) { process.stdout.write(text); return 0; }
  const outDir = v["output-dir"] ? path.resolve(v["output-dir"]) : path.join(REPO_ROOT, "evals/behavior/results", `${payload.startedAt.replace(/[:.]/g, "-")}-${harness}-${v.model}`);
  const outPath = v.json ? path.resolve(v.json) : path.join(outDir, "aggregate-result.json");
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, text, "utf8");
  process.stdout.write(`${sanitizeText(outPath)}\n`);
  return payload.partial ? 2 : 0;
}

if (import.meta.main) {
  runCli().then((code) => { process.exitCode = code; }, (err) => {
    process.stderr.write(`Error: ${sanitizeText(err?.message ?? String(err))}\n`);
    process.exitCode = 1;
  });
}
