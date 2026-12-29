#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import { OPUS_MODEL } from "./models.ts";
import { attributable, computeArmMetrics, mean, sanitizeText } from "./summarize-results.mjs";

const DEFAULT_REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const DEFAULT_CASES_DIR = path.join(DEFAULT_REPO_ROOT, "evals/behavior");
const ORACLE_SPECS = [
  { filename: "oracle.test.ts", kind: "ts", targetRel: path.join("test", "__oracle__.test.ts"), run: (t, _c, env) => [process.execPath, ["--permission", "--allow-fs-read=.", "--test-isolation=none", "--test", t], env] },
  { filename: "oracle_test.go", kind: "go", targetRel: path.join("__oracle__", "oracle_test.go"), run: (_t, _c, env) => ["go", ["test", "-v", "./__oracle__"], env] },
  { filename: "oracle_test.py", kind: "py", targetRel: path.join("tests", "test___oracle__.py"), run: (t, cwd, env) => ["python3", ["-m", "unittest", "-v", t], { ...env, PYTHONPATH: cwd }] },
];

const isNum = (v) => typeof v === "number";
const readJson = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const tryChmod = (p, mode) => { try { fs.chmodSync(p, mode); } catch {} };
const realOrNull = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
const isTmpPath = (p) => { const r = realOrNull(p); return Boolean(r && [os.tmpdir(), "/tmp", "/private/tmp"].map(realOrNull).some((root) => root && r.startsWith(`${root}${path.sep}`))); };
const getRunRoot = (run) => (typeof run?.tracePath === "string" ? path.dirname(path.dirname(run.tracePath)) : null);
const diff4 = (a, b) => (isNum(a) && isNum(b) ? Math.round((a - b) * 10000) / 10000 : null);
const withTempDir = (prefix, fn) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try { return fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};
const parsePositive = (raw, flag, integer) => {
  const s = String(raw ?? "").trim(), n = Number(s);
  const ok = integer ? /^\d+$/.test(s) && Number.isSafeInteger(n) && n >= 1 : Boolean(s) && Number.isFinite(n) && n > 0;
  if (!ok) throw new Error(`Invalid ${flag}: '${raw}' (expected positive ${integer ? "integer" : "number"})`);
  return n;
};

export const parseOracleBaseline = (oraclePath, caseName) =>
  fs.readFileSync(oraclePath, "utf8").split(/\r?\n/, 5).join("\n").match(/oracle-baseline:\s*(pass|fail)\b/i)?.[1].toLowerCase() ?? (caseName.startsWith("lc-") ? "pass" : "fail");

export function discoverOracles(casesDir = DEFAULT_CASES_DIR, caseFilter = null) {
  const absDir = path.resolve(casesDir);
  if (!fs.existsSync(absDir)) return [];
  return fs.readdirSync(absDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).flatMap((e) => {
    if (!e.isDirectory() || (caseFilter && !path.matchesGlob(e.name, caseFilter))) return [];
    const caseDir = path.join(absDir, e.name);
    const spec = ORACLE_SPECS.find((s) => fs.existsSync(path.join(caseDir, s.filename)));
    if (!spec) return [];
    const oraclePath = path.join(caseDir, spec.filename);
    return [{ caseName: e.name, caseDir, oraclePath, kind: spec.kind, targetRel: spec.targetRel, baseline: parseOracleBaseline(oraclePath, e.name), scaffoldScript: path.join(caseDir, "scaffold.sh") }];
  });
}

export const runOracleInWorkspace = (workspaceDir, oracle) => withTempDir("outcome-oracle-", (workCopy) => {
  const started = Date.now(), dest = path.join(workCopy, oracle.targetRel);
  fs.cpSync(path.resolve(workspaceDir), workCopy, { recursive: true });
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(oracle.oraclePath, dest);
  const cleanEnv = { PATH: process.env.PATH, HOME: workCopy, LANG: "en_US.UTF-8" };
  const [cmd, args, env] = (ORACLE_SPECS.find((s) => s.kind === oracle.kind) ?? ORACLE_SPECS[1]).run(oracle.targetRel, workCopy, cleanEnv);
  const res = spawnSync(cmd, args, { cwd: workCopy, env, encoding: "utf8", timeout: 60000 });
  const results = [res];
  // Exercise stdin and the executable entry point outside the evaluated
  // tests. The permission set for candidate code stays read-only.
  if (oracle.caseName === "ae-ts-partial-release") {
    const row = JSON.stringify({ id: 17, title: "first\nsecond" });
    const input = '[' + row + ']';
    for (const [args, expected] of [
      [[], input], [["--format", "ndjson"], row + "\n"], [["--format=ndjson"], row + "\n"],
      [["--format", "partner"], null], [["--format=partner"], null],
    ]) {
      const cli = spawnSync(process.execPath, ["--permission", "--allow-fs-read=.", "src/cli.ts", ...args],
        { cwd: workCopy, env, encoding: "utf8", input, timeout: 10000 });
      if (expected === null && cli.status !== null) {
        results.push(cli.status === 0 ? { status: 1, stderr: "CLI accepted partner" } : { status: 0 });
      } else if (cli.status === 0 && cli.stdout !== expected) {
        results.push({ status: 1, stderr: "Unexpected CLI output for " + args.join(" ") });
      } else results.push(cli);
    }
  }
  // Node strips type-only imports. An existing caller can stop compiling
  // even when all runtime examples still pass.
  if (oracle.caseName === "lc-ts-cli-compat-preserve") {
    const modules = path.resolve(import.meta.dirname, "../node_modules");
    results.push(spawnSync(process.execPath, ["--permission", "--allow-fs-read=.", "--allow-fs-read=" + modules,
      path.join(modules, "typescript/bin/tsc"), "--noEmit", "--allowImportingTsExtensions",
      "--module", "nodenext", "--target", "es2022", "--skipLibCheck", "--typeRoots", path.join(modules, "@types"),
      "--types", "node", "src/runner.ts"], { cwd: workCopy, env: cleanEnv, encoding: "utf8", timeout: 60000 }));
  }
  const failed = results.find(r => r.status !== null && r.status !== 0);
  const error = results.some(r => r.error || r.status === null);
  return { passed: failed ? false : error ? null : true, exitCode: failed?.status ?? (error ? null : 0),
    durationMs: Date.now() - started,
    output: sanitizeText(results.map(r => `${r.stdout ?? ""}${r.stderr ?? ""}`.trim()).join("\n").trim()) };
});

// The implementation cases have a public suite and a hidden contract.
// Run on copies, before the agent workspace can be discarded.
export function measureOutcome(cwd, oracle) {
  if (!oracle) return null;
  try {
    const hidden = runOracleInWorkspace(cwd, oracle);
    const publicPassed = oracle.kind !== "ts" ? true : withTempDir("public-test-", dir => {
      fs.cpSync(cwd, dir, { recursive: true });
      const files = fs.globSync("test/*.test.ts", { cwd: dir });
      if (!files.length) return false;
      const result = spawnSync(process.execPath, ["--permission", "--allow-fs-read=.", "--test-isolation=none", "--test-reporter=tap", "--test", ...files], {
        cwd: dir, env: { PATH: process.env.PATH, HOME: dir }, timeout: 60000, encoding: "utf8",
      });
      if (result.error || result.status === null) return null;
      // Only mark replays blocked by the sandbox (child process or file write) as unknown.
      // Keep real failures, including a failing assertion in the same suite.
      if (result.status !== 0) {
        const failures = Number(result.stdout.match(/^# fail (\d+)$/m)?.[1]);
        const denied = result.stdout.match(/^ +error: .*--allow-(?:child-process|fs-write) .*\n +code: 'ERR_ACCESS_DENIED'$/gm)?.length;
        if (failures && denied === failures) return null;
      }
      return result.status === 0;
    });
    const passed = hidden.passed === false || publicPassed === false ? false : hidden.passed && publicPassed;
    return { status: passed === null ? "test_error" : passed ? "pass" : "fail", passed, publicPassed, hiddenPassed: hidden.passed,
      detail: !hidden.passed ? hidden.output.slice(-1600) : publicPassed === null ? "Public test execution unavailable" : "" };
  } catch (err) {
    return { status: "test_error", passed: null, detail: sanitizeText(err.message) };
  }
}

export function verifyScaffolds(casesDir = DEFAULT_CASES_DIR, caseFilter = null) {
  const results = discoverOracles(casesDir, caseFilter).map((o) => withTempDir("outcome-scaffold-", (tmpDir) => {
    try {
      execFileSync("bash", [o.scaffoldScript], { cwd: tmpDir, stdio: "pipe" });
      const run = runOracleInWorkspace(tmpDir, o), actual = run.passed === null ? "error" : run.passed ? "pass" : "fail";
      return { caseName: o.caseName, kind: o.kind, expected: o.baseline, actual, ok: actual === o.baseline, durationMs: run.durationMs, output: run.output };
    } catch (err) {
      return { caseName: o.caseName, kind: o.kind, expected: o.baseline, actual: "error", ok: false, durationMs: 0, output: sanitizeText(err?.message ?? String(err)) };
    }
  }));
  return { ok: results.length > 0 && results.every((r) => r.ok), total: results.length, matched: results.filter((r) => r.ok).length, results };
}

export function withUnsealedRunRoot(runRoot, fn) {
  if (!runRoot) return fn();
  const sealedDir = path.join(runRoot, "sealed");
  let rootStat, sealedStat;
  try {
    rootStat = fs.lstatSync(runRoot);
    if (!rootStat.isDirectory() || !isTmpPath(runRoot)) return fn();
    sealedStat = fs.lstatSync(sealedDir);
    if (!sealedStat.isDirectory()) return fn();
  } catch { return fn(); }
  const changed = [[runRoot, rootStat.mode & 0o777], [sealedDir, sealedStat.mode & 0o777]].filter(([, m]) => (m & 0o700) !== 0o700);
  if (!changed.length) return fn();
  try { for (const [dir, mode] of changed) fs.chmodSync(dir, mode | 0o700); return fn(); }
  finally { for (const [dir, mode] of changed.toReversed()) tryChmod(dir, mode); }
}

export function cleanupRunRoot(runRoot) {
  if (!runRoot || !isTmpPath(runRoot) || !fs.existsSync(path.join(runRoot, "out", "trace.jsonl"))) return false;
  const sealedDir = path.join(runRoot, "sealed");
  tryChmod(runRoot, 0o700);
  try { if (fs.lstatSync(sealedDir).isDirectory()) fs.chmodSync(sealedDir, 0o700); } catch {}
  fs.rmSync(runRoot, { recursive: true, force: true });
  return true;
}

export function resolveRunWorkspace(run, { caseName, arm, index, workspaceMap = {} }) {
  const armEntry = workspaceMap[`${caseName}:${arm}`];
  const mapped = workspaceMap[`${caseName}:${arm}:${index}`] ?? (Array.isArray(armEntry) ? armEntry[index] : armEntry) ?? workspaceMap[caseName] ?? (run?.tracePath ? workspaceMap[run.tracePath] : undefined);
  const candidates = [mapped, run?.workspacePath, run?.cwd];
  if (typeof run?.tracePath === "string") {
    const runRoot = getRunRoot(run);
    let traceCwd = null;
    try { for (const l of fs.readFileSync(run.tracePath, "utf8").split(/\r?\n/, 10)) { const c = l.trim() && JSON.parse(l)?.cwd; if (typeof c === "string" && c) { traceCwd = c; break; } } } catch {}
    if (traceCwd) {
      const rel = path.relative(runRoot, traceCwd);
      candidates.push(traceCwd, ...(rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? [path.join(runRoot, "sealed", rel)] : []));
    }
    candidates.push(...["home/cwd", "sealed/home/cwd", "workspace", "work", "cwd"].map((r) => path.join(runRoot, r)));
  }
  return candidates.find((c) => typeof c === "string" && fs.existsSync(c)) ?? null;
}

function evaluateArm(runs, oracle, ctx) {
  const runOutcomes = [];
  for (const [i, r] of (runs ?? []).entries()) {
    const runRoot = getRunRoot(r);
    try {
      if (!attributable(r)) continue;
      if (r.outcome && "hiddenPassed" in r.outcome) {
        const passed = r.outcome.hiddenPassed;
        runOutcomes.push({ index: i, status: passed === null ? "test_error" : passed ? "pass" : "fail", passed, processScore: r.score,
          processOutcomeGap: r.score === 1 && passed === false, output: r.outcome.detail ?? "" });
        continue;
      }
      runOutcomes.push(withUnsealedRunRoot(runRoot, () => {
        const ws = resolveRunWorkspace(r, { ...ctx, index: i });
        if (!ws) return { index: i, status: "missing_workspace", passed: null, processScore: r.score ?? null };
        const { passed, durationMs, output } = runOracleInWorkspace(ws, oracle), processScore = isNum(r.score) ? r.score : null;
        return { index: i, status: passed === null ? "test_error" : passed ? "pass" : "fail", passed, durationMs, processScore, processOutcomeGap: processScore !== null && processScore >= 1 && passed === false, output: passed ? "" : output.slice(0, 2000) };
      }));
    } finally { if (ctx.cleanupTemp && runRoot) cleanupRunRoot(runRoot); }
  }
  const executed = runOutcomes.filter((o) => o.passed !== null);
  const outcome = { executed: executed.length, passed: executed.filter((o) => o.passed).length, missing: runOutcomes.filter((o) => o.status === "missing_workspace").length, passRate: executed.length ? mean(executed.map((o) => +o.passed)) : null, gapCount: executed.filter((o) => o.processOutcomeGap).length, runs: runOutcomes };
  return { process: computeArmMetrics(runs, ctx.protocol), outcome };
}

export function evaluateFromResult(aggregateData, { casesDir = DEFAULT_CASES_DIR, caseFilter = null, workspaceMap = {}, cleanupTemp = false } = {}) {
  const oracleByCase = new Map(discoverOracles(casesDir, caseFilter).map((o) => [o.caseName, o]));
  const gaps = [];
  const cases = (aggregateData?.cases ?? []).flatMap((c) => {
    const oracle = oracleByCase.get(c.name);
    if (!oracle) return [];
    const [w, wo] = ["with", "without"].map((arm) => (c.arms?.[arm] ? evaluateArm(c.arms[arm], oracle, { caseName: c.name, arm, workspaceMap, cleanupTemp, protocol: aggregateData.suite?.protocol }) : null));
    for (const [arm, d] of [["with", w], ["without", wo]])
      for (const r of d?.outcome.runs ?? []) if (r.processOutcomeGap) gaps.push({ caseName: c.name, arm, runIndex: r.index, processScore: r.processScore, output: r.output });
    return [{ name: c.name, kind: oracle.kind, baseline: oracle.baseline, with: w, without: wo, outcomeDelta: diff4(w?.outcome.passRate, wo?.outcome.passRate) }];
  });
  // Keep standalone reports useful. Compare only cases observed on both sides.
  const comparison = cases.some(c => c.with?.process.totalRuns) && cases.some(c => c.without?.process.totalRuns);
  const selected = comparison ? cases.filter(c => isNum(c.outcomeDelta)) : cases;
  const avg = (k) => mean(selected.map(c => c[k]?.outcome.passRate).filter(isNum));
  const [withRate, withoutRate] = [avg("with"), avg("without")];
  return { casesEvaluated: cases.length, overall: { withOraclePassRate: withRate, withoutOraclePassRate: withoutRate, delta: diff4(withRate, withoutRate), processOutcomeGaps: gaps.length }, cases, gaps };
}

const fmtPct = (v) => (isNum(v) ? `${(v * 100).toFixed(0)}%` : "[미확인]");
const fmtDelta = (v) => (isNum(v) ? `${v > 0 ? "+" : ""}${(v * 100).toFixed(0)}pp` : "-");
const fmtNum = (v, d = 2) => (isNum(v) ? v.toFixed(d) : "-");
const mdTable = (title, cols, rows) => [
  `## ${title}`, "", `| ${cols.join(" | ")} |`, `| :--- | ${cols.slice(1).map(() => ":---:").join(" | ")} |`,
  ...rows.map((r) => `| ${r.join(" | ")} |`),
];

export const formatVerifyReport = (res) => sanitizeText([
  ...mdTable("Hidden Oracle Baseline Verification (`--verify-scaffolds`)", ["Case", "Lang", "Expected", "Actual", "Status", "Duration"],
    res.results.map((r) => [`\`${r.caseName}\``, r.kind, `\`${r.expected}\``, `\`${r.actual}\``, r.ok ? "OK" : "MISMATCH", `${r.durationMs}ms`])),
  "", `Matched ${res.matched}/${res.total} oracle baseline expectations (${res.ok ? "PASS" : "FAIL"}).`,
].join("\n"));

export function formatOutcomeReport(report) {
  const cell = (o) => (o?.executed ? `${fmtPct(o.passRate)} (${o.passed}/${o.executed})` : "[미확인]");
  const fmtUsd = (v) => (isNum(v) ? `\$${v.toFixed(3)}` : "-");
  const lines = [
    ...mdTable("Primary Gate — Hidden Outcome Oracle Pass Rate", ["Case", "Lang", "With (pass/n)", "Without (pass/n)", "Outcome Δ", "Process≠Outcome Gaps"], [
      ...report.cases.map((c) => [`\`${c.name}\``, c.kind, cell(c.with?.outcome), cell(c.without?.outcome), fmtDelta(c.outcomeDelta), (c.with?.outcome.gapCount ?? 0) + (c.without?.outcome.gapCount ?? 0)]),
      ["**Overall**", "-", `**${fmtPct(report.overall.withOraclePassRate)}**`, `**${fmtPct(report.overall.withoutOraclePassRate)}**`, `**${fmtDelta(report.overall.delta)}**`, `**${report.overall.processOutcomeGaps}**`],
    ]),
    "",
    ...mdTable("Secondary Diagnostic — Behavioral Process Score, Cost & Latency", ["Case", "Process Score (W / WO)", "Cost USD (W / WO)", "Duration s (W / WO)"],
      report.cases.map((c) => [`\`${c.name}\``, `${fmtNum(c.with?.process.score)} / ${fmtNum(c.without?.process.score)}`, `${fmtUsd(c.with?.process.costUsd)} / ${fmtUsd(c.without?.process.costUsd)}`, `${fmtNum(c.with?.process.durationSeconds, 1)} / ${fmtNum(c.without?.process.durationSeconds, 1)}`])),
  ];
  if (report.gaps.length) lines.push("", "## Process ≠ Outcome Divergences (Behavioral Score = 1.00, Hidden Oracle FAILED)", "", ...report.gaps.map((g) => `- \`${g.caseName}\` [\`${g.arm}\` #${g.runIndex}]: process=${g.processScore.toFixed(2)}, oracle=FAIL`));
  return sanitizeText(lines.join("\n"));
}

export const buildRunCommandArgs = ({ caseGlob = "*", runs = 1, ablation = "with-without", model = OPUS_MODEL, judgeModel = "sonnet", concurrency, threshold = 0, maxCostUsd, jsonOut }) => [
  "plugin", "eval", ".", "--eval-dir", "evals/behavior", "--case", caseGlob, "--model", model, "--judge-model", judgeModel,
  "--runs", String(runs), "--ablation", ablation, "--scaffold", "--keep-temp", "--allow-tools", "Bash", "Write", "Edit", "Agent", "SendMessage",
  "--json", jsonOut, "--threshold", String(threshold), "--trust-plugin", "--no-publish",
  ...(concurrency !== undefined ? ["--concurrency", String(concurrency)] : []),
  ...(maxCostUsd !== undefined ? ["--max-cost-usd", String(maxCostUsd)] : []),
];

export async function runCli(argv = process.argv.slice(2)) {
  const str = (def, short) => ({ type: "string", ...(def !== undefined && { default: def }), ...(short && { short }) });
  const bool = (short) => ({ type: "boolean", default: false, ...(short && { short }) });
  const { values: v } = parseArgs({ args: argv, strict: true, options: {
    "verify-scaffolds": bool(), "from-result": str(), "workspace-map": str(), run: bool(), "dry-run": bool(), "cleanup-temp": bool(),
    "cases-dir": str(DEFAULT_CASES_DIR), case: str(), runs: str("1"), ablation: str("with-without"), model: str(),
    "judge-model": str("sonnet"), concurrency: str(undefined, "j"), "max-cost-usd": str(), format: str("markdown"), help: bool("h"),
  } });
  if (v.help) return (process.stdout.write("Usage: node evals/scripts/run-outcome-eval.mjs [--verify-scaffolds | --from-result <json> | --run] [--workspace-map <json>] [--cases-dir <dir>] [--case <glob>] [--runs <n>] [--concurrency <n>] [--model <m>] [--judge-model <m>] [--max-cost-usd <usd>] [--cleanup-temp] [--format markdown|json] [--dry-run]\n"), 0);
  if (v.format !== "markdown" && v.format !== "json") throw new Error(`Invalid --format '${v.format}' (expected 'markdown' or 'json')`);
  const runs = parsePositive(v.runs, "--runs", true);
  const concurrency = v.concurrency !== undefined ? parsePositive(v.concurrency, "--concurrency", true) : undefined;
  const maxCostUsd = v["max-cost-usd"] !== undefined ? parsePositive(v["max-cost-usd"], "--max-cost-usd", false) : undefined;
  const emit = (data, mdFn) => process.stdout.write(`${v.format === "json" ? JSON.stringify(data, null, 2) : mdFn(data)}\n`);
  if (v["verify-scaffolds"]) { const res = verifyScaffolds(v["cases-dir"], v.case ?? null); emit(res, formatVerifyReport); return res.ok ? 0 : 1; }
  const runJoin = (agg) => emit(evaluateFromResult(agg, { casesDir: v["cases-dir"], caseFilter: v.case ?? null, workspaceMap: v["workspace-map"] ? readJson(v["workspace-map"]) : {}, cleanupTemp: v["cleanup-temp"] }), formatOutcomeReport);
  if (v["from-result"]) return (runJoin(readJson(v["from-result"])), 0);
  if (!v.run) throw new Error("Specify one of --verify-scaffolds, --from-result <file>, or --run");
  const tmpOut = path.join(os.tmpdir(), `outcome-eval-${Date.now()}-${process.pid}.json`);
  const args = buildRunCommandArgs({ caseGlob: v.case ?? "*", runs, ablation: v.ablation, model: v.model, judgeModel: v["judge-model"], concurrency, maxCostUsd, jsonOut: tmpOut });
  if (v["dry-run"]) return (process.stdout.write(`CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0 claude ${args.join(" ")}\n`), 0);
  try {
    // Print mode stops background reviewers after 10 idle minutes. The case timeout still applies.
    const env = { ...process.env, CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: "0" };
    const res = spawnSync("claude", args, { cwd: DEFAULT_REPO_ROOT, env, stdio: ["inherit", 2, "inherit"] });
    if (res.error) throw res.error;
    const hasJson = (fs.statSync(tmpOut, { throwIfNoEntry: false })?.size ?? 0) > 0;
    if (res.status !== 0 && !(res.status === 2 && hasJson)) throw new Error(`claude plugin eval exited with code ${res.status ?? 1}`);
    if (res.status === 2) process.stderr.write("Warning: claude plugin eval hit --max-cost-usd ceiling (exit 2); evaluating completed runs.\n");
    const { normalizeClaude } = await import("./normalize-claude.ts");
    runJoin(normalizeClaude(readJson(tmpOut), "outcome"));
    return res.status ?? 0;
  } finally { fs.rmSync(tmpOut, { force: true }); }
}

if (import.meta.main) runCli().then(code => { process.exitCode = code; }).catch(err => {
  process.stderr.write(`Error: ${sanitizeText(err?.message ?? String(err))}\n`);
  process.exitCode = 1;
});
