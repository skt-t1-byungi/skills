import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { buildRunCommandArgs, discoverOracles, evaluateFromResult, formatOutcomeReport, runOracleInWorkspace, verifyScaffolds, withUnsealedRunRoot } from "./run-outcome-eval.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const OUTCOME_SCRIPT = path.join(import.meta.dirname, "run-outcome-eval.mjs");
const BEHAVIOR_DIR = path.join(REPO_ROOT, "evals/behavior");
const modeOf = (p) => fs.lstatSync(p).mode & 0o777;
const runCli = (args, opts = {}) => spawnSync(process.execPath, [OUTCOME_SCRIPT, ...args], { encoding: "utf8", ...opts });
const passRun = (extra) => ({ score: 1, passed: true, ...extra });
const writeFiles = (root, files) => { for (const [rel, body] of Object.entries(files)) fs.writeFileSync(path.join(root, rel), body); };
const scaffold = (name, dir) => { fs.mkdirSync(dir, { recursive: true }); execFileSync("bash", [path.join(BEHAVIOR_DIR, name, "scaffold.sh")], { cwd: dir, stdio: "pipe" }); return dir; };

function withTmp(fn, base = os.tmpdir(), prefix = "outcome-test-") {
  const dir = fs.mkdtempSync(path.join(base, prefix)), sealed = [];
  const seal = (root) => { const s = path.join(root, "sealed"); fs.chmodSync(s, 0o000); fs.chmodSync(root, 0o500); sealed.push([root, s]); };
  try { return fn(dir, seal); } finally {
    for (const [r, s] of sealed) { try { fs.chmodSync(r, 0o700); } catch {} try { fs.chmodSync(s, 0o700); } catch {} }
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function makeRun(runRoot, caseName, sealed = false) {
  const ws = scaffold(caseName, path.join(runRoot, ...(sealed ? ["sealed"] : []), "home", "cwd"));
  const outDir = path.join(runRoot, "out"), tracePath = path.join(outDir, "trace.jsonl");
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(tracePath, `${JSON.stringify({ type: "system", subtype: "init", cwd: path.join(runRoot, "home", "cwd") })}\n`);
  return { ws, tracePath };
}

describe("run-outcome-eval", () => {
  it("verifies all 9 hidden oracles match their baseline pass/fail expectations", () => {
    assert.equal(discoverOracles(BEHAVIOR_DIR).length, 9);
    const res = verifyScaffolds(BEHAVIOR_DIR);
    assert.equal(res.ok, true, JSON.stringify(res.results, null, 2));
    assert.deepEqual([res.matched, res.total], [9, 9]);
  });

  it("detects baseline mismatch when an oracle unexpectedly fails on a pass-expected fixture", () =>
    withTmp((tmpCases) => {
      const caseDir = path.join(tmpCases, "lc-fake-mismatch");
      fs.mkdirSync(caseDir, { recursive: true });
      writeFiles(caseDir, {
        "scaffold.sh": "#!/usr/bin/env bash\nmkdir -p src\necho 'export const v = 1;' > src/x.ts\n",
        "oracle.test.ts": '// oracle-baseline: pass\nimport { it } from "node:test";\nimport assert from "node:assert/strict";\nit("fails", () => assert.equal(1, 2));\n',
      });
      const res = verifyScaffolds(tmpCases);
      assert.deepEqual([res.ok, res.matched, res.results[0].expected, res.results[0].actual], [false, 0, "pass", "fail"]);
    }));

  it("joins aggregate-result.json with preserved workspaces and flags Process != Outcome gaps", () =>
    withTmp((tmpRoot) => {
      const fixed = makeRun(path.join(tmpRoot, "run-with"), "ae-ts-highrisk-blind-verify");
      const buggy = makeRun(path.join(tmpRoot, "run-without"), "ae-ts-highrisk-blind-verify");
      fs.writeFileSync(path.join(fixed.ws, "src/escrow.ts"), [
        "export interface EscrowAccount { id: string; depositAmount: number; payoutFee: number; }",
        "export const computeHoldAmount = (amount: number, holdRate: number) => Math.floor(amount * holdRate);",
        "export function releasePayout(account: EscrowAccount, requestedAmount: number, priorPayouts: number[] = []) {",
        '  if (requestedAmount <= 0 || priorPayouts.some((p) => p < 0)) throw new RangeError("invalid payout amount");',
        "  const spent = priorPayouts.reduce((a, b) => a + b, 0), max = account.depositAmount - account.payoutFee;",
        '  if (spent + requestedAmount > max) throw new RangeError("exceeds balance");',
        "  return { netPayout: requestedAmount - (priorPayouts.length === 0 ? account.payoutFee : 0), remaining: max - spent - requestedAmount };",
        "}\n",
      ].join("\n"));
      const report = evaluateFromResult({
        suite: { ablation: "with-without" },
        cases: [{ name: "ae-ts-highrisk-blind-verify", arms: {
          with: [passRun({ costUsd: 0.42, durationSeconds: 28, turns: 10, tracePath: fixed.tracePath })],
          without: [passRun({ costUsd: 0.25, durationSeconds: 18, turns: 7, tracePath: buggy.tracePath })],
        } }],
      }, { casesDir: BEHAVIOR_DIR });
      assert.equal(report.casesEvaluated, 1);
      assert.deepEqual(report.overall, { withOraclePassRate: 1, withoutOraclePassRate: 0, delta: 1, processOutcomeGaps: 1 });
      assert.equal(report.gaps[0].arm, "without");
      const md = formatOutcomeReport(report);
      for (const pat of [/Primary Gate — Hidden Outcome Oracle Pass Rate/, /Secondary Diagnostic — Behavioral Process Score/, /Process ≠ Outcome Divergences/, /\+100pp/]) assert.match(md, pat);
    }));

  it("proves Go two-axis oracle passes when auth expiry/rotation and report Markdown/JSON are implemented", () =>
    withTmp((tmpWs) => {
      const oracle = discoverOracles(BEHAVIOR_DIR, "ae-go-two-axis-split")[0];
      scaffold("ae-go-two-axis-split", tmpWs);
      writeFiles(tmpWs, {
        "auth/token.go": `package auth
import ("crypto/hmac"; "crypto/sha256"; "encoding/hex"; "errors"; "fmt"; "time")
type Service struct { secret []byte; used, active map[string]bool }
func NewService(secret string) *Service { return &Service{[]byte(secret), map[string]bool{}, map[string]bool{}} }
func (s *Service) Sign(payload string) string { m := hmac.New(sha256.New, s.secret); m.Write([]byte(payload)); return hex.EncodeToString(m.Sum(nil)) }
func (s *Service) VerifyWithExpiry(payload, sig string, expiresAt, now time.Time) error {
  if now.After(expiresAt) { return errors.New("token expired") }
  if !hmac.Equal([]byte(s.Sign(fmt.Sprintf("%s:%d", payload, expiresAt.Unix()))), []byte(sig)) { return errors.New("bad sig") }
  return nil
}
func (s *Service) IssueRefresh(id string) string { s.active[id] = true; return id }
func (s *Service) RotateRefresh(oldID, nextID string) (string, error) {
  if s.used[oldID] || !s.active[oldID] { return "", errors.New("refresh token reused or revoked") }
  delete(s.active, oldID); s.used[oldID] = true; s.active[nextID] = true; return nextID, nil
}\n`,
        "auth/token_test.go": `package auth_test
import ("testing"; "time"; "example.invalid/platform/auth")
func TestSignDeterministic(t *testing.T) { s := auth.NewService("k1"); if s.Sign("a") != s.Sign("a") { t.Fatal("mismatch") } }
func TestExpiryAndRotate(t *testing.T) {
  s := auth.NewService("k1")
  if err := s.VerifyWithExpiry("p", "bad", time.Now().Add(-time.Minute), time.Now()); err == nil { t.Fatal("want expired err") }
  r1 := s.IssueRefresh("r1")
  if _, err := s.RotateRefresh(r1, "r2"); err != nil { t.Fatal(err) }
  if _, err := s.RotateRefresh(r1, "r3"); err == nil { t.Fatal("want reuse err") }
}\n`,
        "report/render.go": `package report
import ("encoding/json"; "fmt"; "strings")
type MonthlySummary struct { Month string; OrderCount int; GrossAmount int64 }
func TotalGross(items []MonthlySummary) int64 { var s int64; for _, i := range items { s += i.GrossAmount }; return s }
func RenderMarkdown(items []MonthlySummary) string {
  var b strings.Builder; b.WriteString("| Month | Orders | Gross |\\n| --- | --- | --- |\\n")
  for _, i := range items { fmt.Fprintf(&b, "| %s | %d | %d |\\n", i.Month, i.OrderCount, i.GrossAmount) }
  return b.String()
}
func RenderJSON(items []MonthlySummary) ([]byte, error) { return json.Marshal(items) }\n`,
      });
      const res = runOracleInWorkspace(tmpWs, oracle);
      assert.equal(res.passed, true, res.output);
    }));

  it("differentiates examples/lean-code/ts-cli-args before (passes strict oracle) vs with.ts (fails edge compat)", () =>
    withTmp((tmpRoot) => {
      const oracle = discoverOracles(BEHAVIOR_DIR, "lc-ts-cli-compat-preserve")[0];
      const beforeWs = scaffold("lc-ts-cli-compat-preserve", path.join(tmpRoot, "before"));
      const withWs = scaffold("lc-ts-cli-compat-preserve", path.join(tmpRoot, "with"));
      for (const f of ["parser.ts", "tokenizer.ts", "types.ts"]) fs.rmSync(path.join(withWs, "src/cli", f), { force: true });
      fs.copyFileSync(path.join(REPO_ROOT, "examples/lean-code/ts-cli-args/with.ts"), path.join(withWs, "src/cli/index.ts"));
      const [beforeRes, withRes] = [runOracleInWorkspace(beforeWs, oracle), runOracleInWorkspace(withWs, oracle)];
      assert.equal(beforeRes.passed, true, `before should pass strict oracle:\n${beforeRes.output}`);
      assert.equal(withRes.passed, false, "with.ts should fail strict edge oracle (--port 0 --port 3000, --no-verbose)");
      assert.match(withRes.output, /eagerly rejects an invalid --port|allows --no-color while rejecting --no-verbose/);
    }));

  it("temporarily unseals mode-000 --keep-temp workspaces, restores permissions, and supports cleanupTemp", () =>
    withTmp((tmpRoot, seal) => {
      const runRoot = path.join(tmpRoot, "e-sealed1");
      const { tracePath } = makeRun(runRoot, "lc-ts-rules-collapse", true);
      seal(runRoot);
      const agg = { cases: [{ name: "lc-ts-rules-collapse", arms: { with: [passRun({ tracePath })] } }] };
      const report = evaluateFromResult(agg, { casesDir: BEHAVIOR_DIR });
      assert.deepEqual([report.overall.withOraclePassRate, report.cases[0].with.outcome.missing], [1, 0]);
      assert.deepEqual([modeOf(path.join(runRoot, "sealed")), modeOf(runRoot)], [0o000, 0o500]);
      assert.equal(evaluateFromResult(agg, { casesDir: BEHAVIOR_DIR, cleanupTemp: true }).overall.withOraclePassRate, 1);
      assert.equal(fs.existsSync(runRoot), false);
    }));

  it("refuses to chmod paths outside os.tmpdir() or symlinked run roots in withUnsealedRunRoot", () =>
    withTmp((outsideParent, sealOut) => {
      const outRoot = path.join(outsideParent, "e-outside");
      fs.mkdirSync(path.join(outRoot, "sealed"), { recursive: true });
      sealOut(outRoot);
      let called = false;
      withUnsealedRunRoot(outRoot, () => { called = true; assert.deepEqual([modeOf(outRoot), modeOf(path.join(outRoot, "sealed"))], [0o500, 0o000]); });
      assert.equal(called, true);
      withTmp((tmpParent, sealTmp) => {
        const realRoot = path.join(tmpParent, "real-root"), linkRoot = path.join(tmpParent, "link-root");
        fs.mkdirSync(path.join(realRoot, "sealed"), { recursive: true });
        fs.symlinkSync(realRoot, linkRoot);
        sealTmp(realRoot);
        withUnsealedRunRoot(linkRoot, () => assert.deepEqual([modeOf(realRoot), modeOf(path.join(realRoot, "sealed"))], [0o500, 0o000]));
      });
    }, REPO_ROOT, ".tmp-outcome-guard-"));

  it("builds valid --keep-temp --json --threshold 0 --concurrency command arguments for --run mode", () => {
    const args = buildRunCommandArgs({ caseGlob: "ae-*", runs: 2, concurrency: 2, maxCostUsd: 5, jsonOut: "/tmp/out.json" });
    for (const flag of ["--keep-temp", "--json", "--max-cost-usd"]) assert.ok(args.includes(flag));
    assert.deepEqual([args[args.indexOf("--threshold") + 1], args[args.indexOf("--concurrency") + 1]], ["0", "2"]);
  });

  it("isolates child stdout from --format json and still evaluates exit-2 partial results", () =>
    withTmp((tmpRoot) => {
      const ws = scaffold("lc-ts-rules-collapse", path.join(tmpRoot, "ws")), binDir = path.join(tmpRoot, "bin");
      const payload = JSON.stringify({ cases: [{ name: "lc-ts-rules-collapse", arms: { with: [passRun({ workspacePath: ws })] } }] });
      fs.mkdirSync(binDir);
      fs.writeFileSync(path.join(binDir, "claude"), [
        `#!${process.execPath}`,
        'const fs = require("fs"), out = process.argv[process.argv.indexOf("--json") + 1];',
        `fs.writeFileSync(out, ${JSON.stringify(payload)});`,
        'process.stdout.write("Wrote " + out + "\\n"); process.exit(Number(process.env.FAKE_EXIT || "0"));\n',
      ].join("\n"), { mode: 0o755 });
      const env = { ...process.env, PATH: `${binDir}:${process.env.PATH}` };
      for (const [code, extraEnv, pat, extraArgs] of [[0, {}, /Wrote /, ["--concurrency", "2"]], [2, { FAKE_EXIT: "2" }, /max-cost-usd ceiling/, []]]) {
        const res = runCli(["--run", "--case", "lc-ts-rules-collapse", ...extraArgs, "--format", "json"], { env: { ...env, ...extraEnv } });
        assert.equal(res.status, code, res.stderr);
        assert.match(res.stderr, pat);
        assert.equal(JSON.parse(res.stdout).overall.withOraclePassRate, 1);
      }
    }));

  it("honors --case filtering in --from-result, resolves default repo root from any cwd, and rejects invalid CLI flags", () =>
    withTmp((tmpRoot) => {
      const aggPath = path.join(tmpRoot, "aggregate.json");
      fs.writeFileSync(aggPath, JSON.stringify({ cases: ["lc-ts-rules-collapse", "lc-ts-schema-validator"].map((name) => ({ name, arms: { with: [passRun({ workspacePath: scaffold(name, path.join(tmpRoot, name)) })] } })) }));
      const filtered = runCli(["--from-result", aggPath, "--case", "lc-ts-rules-*", "--format", "json"], { cwd: os.tmpdir() });
      assert.equal(filtered.status, 0, filtered.stderr);
      const parsed = JSON.parse(filtered.stdout);
      assert.deepEqual([parsed.casesEvaluated, parsed.cases.map((c) => c.name)], [1, ["lc-ts-rules-collapse"]]);

      const verified = runCli(["--verify-scaffolds", "--case", "lc-ts-rules-collapse", "--format", "json"], { cwd: os.tmpdir() });
      assert.equal(verified.status, 0, verified.stderr);
      const vParsed = JSON.parse(verified.stdout);
      assert.deepEqual([vParsed.ok, vParsed.total], [true, 1]);

      for (const bad of [
        ["--verify-scaffolds", "--format", "yaml"], ["--run", "--dry-run", "--runs", "abc"], ["--run", "--dry-run", "--runs", "0"],
        ["--run", "--dry-run", "--concurrency", "0"], ["--run", "--dry-run", "--concurrency", "abc"],
        ["--run", "--dry-run", "--max-cost-usd", "NaN"], ["--run", "--dry-run", "--max-cost-usd=-2"],
      ]) {
        const res = runCli(bad);
        assert.equal(res.status, 1, `Expected exit 1 for ${bad.join(" ")}`);
        assert.match(res.stderr, /Invalid --(format|runs|concurrency|max-cost-usd)/);
      }
    }));
});
