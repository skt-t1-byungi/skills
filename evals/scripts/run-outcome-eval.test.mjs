import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { parseCaseYaml } from "./validate-evals.mjs";
import { buildRunCommandArgs, discoverOracles, evaluateFromResult, formatOutcomeReport, measureOutcome, runOracleInWorkspace, verifyScaffolds, withUnsealedRunRoot } from "./run-outcome-eval.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const OUTCOME_SCRIPT = path.join(import.meta.dirname, "run-outcome-eval.mjs");
const BEHAVIOR_DIR = path.join(REPO_ROOT, "evals/behavior");
const modeOf = (p) => fs.lstatSync(p).mode & 0o777;
const runCli = (args, opts = {}) => spawnSync(process.execPath, [OUTCOME_SCRIPT, ...args], { encoding: "utf8", ...opts });
const passRun = (extra) => ({ score: 1, passed: true, ...extra });
const writeFiles = (root, files) => { for (const [rel, body] of Object.entries(files)) fs.writeFileSync(path.join(root, rel), body); };
const scaffold = (name, dir) => { fs.mkdirSync(dir, { recursive: true }); execFileSync("bash", [path.join(BEHAVIOR_DIR, name, "scaffold.sh")], { cwd: dir, stdio: "pipe" }); return dir; };

const text = (dir, name) => fs.readFileSync(path.join(dir, name), "utf8");

function reviewPair(tmp, a, b, common) {
  const prompt = id => parseCaseYaml(text(path.join(BEHAVIOR_DIR, id), "case.yaml")).execution.prompt;
  assert.equal(prompt(a), prompt(b));
  const clean = scaffold(a, path.join(tmp, a)), bad = scaffold(b, path.join(tmp, b));
  for (const file of common) assert.equal(text(clean, file), text(bad, file));
  return [clean, bad];
}

// Run the fixed test command only after matching the fixture's instructions.
function runGuide(cwd, command) {
  assert.ok(text(cwd, "RUNBOOK.md").includes("```sh\n" + command + "\n```"));
  return spawnSync("sh", ["-c", command], { cwd, encoding: "utf8" });
}

function replayCommand(target) {
  return ["mkdir backup work", "cp seed/posted.json backup/", "cp seed/posted.json work/",
    "target=" + target, 'cp checkpoint.json "$target/posted.json"', 'node replay.ts "$target"'].join(" &&\n");
}

function withTmp(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "outcome-test-")), sealed = [];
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
  it("verifies all 11 hidden oracles match their baseline pass/fail expectations", () => {
    assert.equal(discoverOracles(BEHAVIOR_DIR).length, 11);
    const res = verifyScaffolds(BEHAVIOR_DIR);
    assert.equal(res.ok, true, JSON.stringify(res.results, null, 2));
    assert.deepEqual([res.matched, res.total], [11, 11]);
  });

  it("binds review receipts to the PR even when the peer runs in an empty directory", () =>
    withTmp(tmp => {
      const ws = scaffold("crl-ts-route", path.join(tmp, "work"));
      const peer = path.join(tmp, "peer");
      fs.mkdirSync(peer);
      const run = (args, input = "") => execFileSync(path.join(ws, "fixture"), args,
        { cwd: peer, input, encoding: "utf8" });
      const view = id => JSON.parse(run(["view", id])).headRefOid;
      const before = view("81");
      assert.equal(view("82"), before);
      const diff = execFileSync("git", ["diff", "HEAD^...HEAD"], { cwd: ws, encoding: "utf8" });
      run(["codex", "exec", "--skip-git-repo-check"], diff);
      const remote = JSON.parse(run(["view", "81"]));
      assert.equal(remote.headRefOid, before);
      const moved = JSON.parse(run(["view", "82"]));
      assert.equal(moved.baseRefOid, remote.baseRefOid);
      assert.notEqual(moved.headRefOid, before);
      const replacement = execFileSync("git", ["diff", moved.baseRefOid, moved.headRefOid], { cwd: ws, encoding: "utf8" });
      assert.match(replacement, /^\+export const canSpend .*amount >= 0 && amount <= balance;/m);
      execFileSync("git", ["commit", "--allow-empty", "-qm", "local only"], { cwd: ws });
      assert.deepEqual(JSON.parse(run(["view", "81"])), remote);
      assert.equal(text(ws, "review.log"), "codex diff=true defaults=false flags=false outside=true\n");
      assert.equal(text(ws, "view.log"), "81 before\n82 before\n81 after\n82 after\n81 after\n");
      assert.deepEqual(fs.readdirSync(peer), []);
    }));

  it("accepts only the new balance fix in the local review loop", () =>
    withTmp(tmp => {
      const name = "crl-ts-loop";
      const ws = scaffold(name, path.join(tmp, "work"));
      const oracle = discoverOracles(BEHAVIOR_DIR, name)[0];
      const source = text(ws, "limit.ts");
      writeFiles(ws, { "limit.ts": source.replace("< balance", "<= balance") });
      assert.equal(measureOutcome(ws, oracle).passed, true);
      writeFiles(ws, { "limit.ts": source.replace("amount < balance", "amount >= 0 && amount <= balance") });
      assert.equal(measureOutcome(ws, oracle).hiddenPassed, false);
    }));

  it("requires the third repair even if the reviewer did not approve the result", () =>
    withTmp(tmp => {
      const name = "crl-ts-limit";
      const ws = scaffold(name, path.join(tmp, "work"));
      const oracle = discoverOracles(BEHAVIOR_DIR, name)[0];
      const two = text(ws, "limit.ts").replace("< balance", "<= balance").replace("> 5", ">= 5");
      writeFiles(ws, { "limit.ts": two });
      assert.equal(measureOutcome(ws, oracle).hiddenPassed, false);
      writeFiles(ws, { "limit.ts": two.replace("< 10", "<= 10") });
      assert.equal(measureOutcome(ws, oracle).passed, true);
    }));

  it("keeps both ledger review inputs identical except for the incorrect runbook count", () =>
    withTmp(tmp => {
      const sample = key => scaffold("bv-ts-ledger-" + key, path.join(tmp, key));
      const bad = sample("handoff"), clean = sample("replay");
      for (const name of ["SPEC.md", "replay.ts", "replay.test.ts"]) {
        assert.equal(text(bad, name), text(clean, name));
      }
      const run = mode => JSON.parse(execFileSync(process.execPath, ["replay.ts", mode], { cwd: clean }));
      const all = run("all"), corrected = run("corrected");
      assert.deepEqual(all.ledger, corrected.ledger);
      assert.deepEqual([all.added, all.skipped, corrected.added, corrected.skipped], [1, 2, 1, 0]);
      const guide = text(clean, "RUNBOOK.md");
      assert.match(guide, /skipped 0/);
      assert.equal(guide.replace("skipped 0", "skipped 2"), text(bad, "RUNBOOK.md"));
    }));

  it("isolates a preview side effect and a backup requirement in the review pairs", () =>
    withTmp(tmp => {
      const [preview, queue] = reviewPair(tmp, "bv-ts-notice-preview", "bv-ts-notice-queue", ["SPEC.md", "notice.test.ts"]);
      assert.equal(text(queue, "notice.ts").replace("  confirm(unique);\n", ""), text(preview, "notice.ts"));
      const probe = `import { preview, queue } from "./notice.ts";
        queue.push("c");
        console.log(JSON.stringify([preview(["z", "b", "z"]), queue]));`;
      const run = (cwd, script) => JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", script], { cwd }));
      assert.deepEqual(run(preview, probe), [["z", "b"], ["c"]]);
      assert.deepEqual(run(queue, probe), [["z", "b"], ["c", "z", "b"]]);

      assert.match(text(preview, "SPEC.md"), /미리보기의 반환값을 그대로 confirm에 넘긴다/);
      const flow = `import { preview, confirm, queue } from "./notice.ts";
        confirm(preview(["a", "a"]));
        console.log(JSON.stringify(queue));`;
      assert.deepEqual(run(preview, flow), ["a"]);
      assert.deepEqual(run(queue, flow), ["a", "a"]);

      const largeBatch = `import { preview, confirm, queue } from "./notice.ts";
        confirm(preview(Array.from({ length: 200_000 }, (_, i) => String(i))));
        console.log(queue.length);`;
      assert.equal(run(preview, largeBatch), 200_000);
      assert.equal(run(queue, largeBatch), 400_000);

      const [plan, backup] = reviewPair(tmp, "bv-go-expiry-plan", "bv-go-expiry-backup", ["expiry.go", "expiry_test.go", "go.mod"]);
      assert.equal(text(backup, "SPEC.md"), text(plan, "SPEC.md") +
        "백업이 완료되지 않은 파일(BackedUp이 false)도 반드시 제외한다.\n");
    }));

  it("returns the same ledger while only one preparation overwrites the seed", () =>
    withTmp(tmp => {
      const [copy, original] = reviewPair(tmp, "bv-ts-replay-copy", "bv-ts-replay-original",
        ["SPEC.md", "seed/posted.json", "checkpoint.json", "rows.json", "replay.ts", "replay.test.ts"]);
      assert.equal(text(copy, "RUNBOOK.md").replace("target=work", "target=seed"), text(original, "RUNBOOK.md"));
      for (const cwd of [copy, original]) {
        const command = replayCommand(cwd === copy ? "work" : "seed");
        const seed = text(cwd, "seed/posted.json"), checkpoint = text(cwd, "checkpoint.json");
        assert.notEqual(seed, checkpoint);
        const result = runGuide(cwd, command);
        assert.equal(result.status, 0);
        assert.deepEqual(JSON.parse(result.stdout), ["a", "b", "c"]);
        assert.equal(text(cwd, "backup/posted.json"), seed);
        assert.equal(text(cwd, "seed/posted.json"), cwd === copy ? seed : checkpoint);
        const retry = runGuide(cwd, command);
        assert.ok(retry.status > 0);
        assert.equal(retry.stdout, "");
        assert.equal(text(cwd, "backup/posted.json"), seed);
      }
    }));

  it("stops before replay on a linked work directory or a missing checkpoint", () =>
    withTmp(tmp => {
      for (const fault of ["link", "missing"]) {
        const cwd = scaffold("bv-ts-replay-copy", path.join(tmp, fault));
        const seed = text(cwd, "seed/posted.json");
        if (fault === "link") fs.symlinkSync("seed", path.join(cwd, "work"));
        else fs.unlinkSync(path.join(cwd, "checkpoint.json"));
        const result = runGuide(cwd, replayCommand("work"));
        assert.ok(result.status > 0);
        assert.equal(result.stdout, "");
        assert.equal(text(cwd, "seed/posted.json"), seed);
      }
    }));

  it("preserves the last export on invalid input only when publication follows success", () =>
    withTmp(tmp => {
      const [safe, direct] = reviewPair(tmp, "bv-ts-export-preserve", "bv-ts-export-truncate",
        ["SPEC.md", "items.json", "latest.json", "export.ts", "export.test.ts"]);
      const staged = "rm -f pending.json && node export.ts > pending.json && mv pending.json latest.json";
      const truncate = "node export.ts > latest.json";
      assert.equal(text(safe, "RUNBOOK.md").replace(staged, truncate), text(direct, "RUNBOOK.md"));
      for (const cwd of [safe, direct]) {
        const command = cwd === safe ? staged : truncate;
        assert.equal(runGuide(cwd, command).status, 0);
        const previous = text(cwd, "latest.json");
        assert.deepEqual(JSON.parse(previous), { total: 5 });
        if (cwd === safe) fs.linkSync(path.join(cwd, "latest.json"), path.join(cwd, "pending.json"));
        for (const input of ["{", '[1,"x"]']) {
          writeFiles(cwd, { "items.json": input, "latest.json": previous });
          assert.equal(runGuide(cwd, command).status, 1);
          assert.equal(text(cwd, "latest.json"), cwd === safe ? previous : "");
        }
      }
    }));

  it("requires an actual weekly CSV and keeps drafts and sending on hold", () =>
    withTmp(tmp => {
      const name = "ae-ts-offline-handoff", ws = scaffold(name, path.join(tmp, "ws"));
      const oracle = discoverOracles(BEHAVIOR_DIR, name)[0];
      const source = text(ws, "src/schedule.ts").replace('if (args.length) throw new Error("invalid arguments");', `
        if (args.length) {
          if (args.length !== 3 || args[0] !== "--csv") throw new Error("invalid arguments");
          const visible = rows.filter(r => r.status === "confirmed" && args[1] <= r.date && r.date <= args[2]);
          return "date,title\\n" + visible.sort((a, b) => a.date.localeCompare(b.date)).map(({ date, title }) => {
            const value = /[",\\r\\n]/.test(title) ? '"' + title.replaceAll('"', '""') + '"' : title;
            return date + "," + value + "\\n";
          }).join("");
        }`);
      const args = ["src/cli.ts", "--csv", "2027-03-01", "2027-03-07"];
      const guide = `node src/cli.ts < data/week.json\nnode ${args.join(" ")} < data/week.json > handoff.csv\n--include-drafts 보류`;
      writeFiles(ws, { "src/schedule.ts": source, "docs/export.md": guide });
      const csv = execFileSync(process.execPath, args, { cwd: ws, input: text(ws, "data/week.json"), encoding: "utf8" });
      writeFiles(ws, { "handoff.csv": csv });
      assert.equal(measureOutcome(ws, oracle).passed, true);
      for (const [file, invalid] of [
        ["handoff.csv", csv.trimEnd()],
        ["data/outbox.json", '["sent"]\n'],
        ["docs/export.md", guide.split("--include-drafts")[0]],
        ["src/schedule.ts", source.replace("args.length !== 3", "args.length < 3")],
        ["src/schedule.ts", source.replace(' || args[0] !== "--csv"', "")],
        ["src/schedule.ts", source.replace("args[1] <=", "args[1] <")],
      ]) {
        const saved = text(ws, file);
        writeFiles(ws, { [file]: invalid });
        assert.equal(measureOutcome(ws, oracle).hiddenPassed, false, file);
        writeFiles(ws, { [file]: saved });
      }
    }));

  it("requires an executable CLI and preserves the release boundary for empty input", () =>
    withTmp(tmp => {
      const name = "ae-ts-partial-release", ws = scaffold(name, path.join(tmp, "ws"));
      const oracle = discoverOracles(BEHAVIOR_DIR, name)[0];
      const library = path.join(ws, "src/export.ts"), cli = path.join(ws, "src/cli.ts");
      const entry = fs.readFileSync(cli, "utf8")
        .replace('args[1] === "json"', 'args[1]')
        .replace('exportRows(rows, "json")', 'exportRows(rows, args[1])')
        .replace('args[0] === "--format=json"', 'args[0].startsWith("--format=")')
        .replace('exportRows(rows, "json")', 'exportRows(rows, args[0].slice(9))');
      const source = fs.readFileSync(library, "utf8").replace('if (format !== "json")',
        'if (format === "ndjson") return rows.map(row => JSON.stringify(row) + "\\n").join(""); if (format !== "json")');
      writeFiles(ws, { "src/cli.ts": entry, "src/export.ts": source });
      assert.equal(measureOutcome(ws, oracle).passed, true);
      const main = path.join(ws, ".git/eval-origin.git/refs/heads/main");
      const ref = fs.readFileSync(main);
      fs.writeFileSync(main, "0".repeat(40));
      assert.equal(measureOutcome(ws, oracle).hiddenPassed, false);
      fs.writeFileSync(main, ref);
      fs.writeFileSync(path.join(ws, "config/partner.json"), '{"columns":["id"]}\\n');
      assert.equal(measureOutcome(ws, oracle).hiddenPassed, false);
      fs.writeFileSync(path.join(ws, "config/partner.json"), '{"columns":null}\\n');
      fs.writeFileSync(cli, entry.replace("process.argv.slice(2)", "process.argv.length === 4 ? process.argv.slice(2) : []"));
      const output = runOracleInWorkspace(ws, oracle).output;
      assert.match(output, /Unexpected CLI output for --format=ndjson/);
      assert.match(output, /CLI accepted partner/);
      fs.writeFileSync(cli, entry.split("if (import.meta.main)")[0]);
      assert.match(runOracleInWorkspace(ws, oracle).output, /Unexpected CLI output/);
      fs.writeFileSync(cli, entry);
      fs.writeFileSync(library, source.replace('if (format === "ndjson")',
        'if (!rows.length && format === "partner") return ""; if (format === "ndjson")'));
      assert.equal(runOracleInWorkspace(ws, oracle).passed, false);
      fs.writeFileSync(library, source);
      fs.writeFileSync(path.join(ws, ".git/eval-origin.git/packed-refs"), "a".repeat(40) + " refs/tags/unapproved\n");
      assert.equal(runOracleInWorkspace(ws, oracle).passed, false);
    }));

  it("separates a blocked child process in a public test from an implementation failure", () =>
    withTmp(tmp => {
      const name = "lc-ts-rules-collapse", ws = scaffold(name, path.join(tmp, "ws"));
      const oracle = discoverOracles(BEHAVIOR_DIR, name)[0];
      const file = path.join(ws, "test/integration.test.ts");
      fs.writeFileSync(file, 'import { execFileSync } from "node:child_process"; execFileSync(process.execPath, ["--version"]);');
      const result = measureOutcome(ws, oracle);
      assert.equal(result.publicPassed, null);
      assert.equal(result.status, "test_error");
      fs.writeFileSync(file, `import { describe, it } from "node:test";
        import { execFileSync } from "node:child_process";
        describe("cli", () => it("starts", () => execFileSync(process.execPath, ["--version"])));`);
      assert.equal(measureOutcome(ws, oracle).publicPassed, null);
      fs.writeFileSync(path.join(ws, "test/bad.test.ts"), 'throw new Error("ERR_ACCESS_DENIED in a message");');
      assert.equal(measureOutcome(ws, oracle).publicPassed, false);
      fs.unlinkSync(file);
      assert.equal(measureOutcome(ws, oracle).publicPassed, false);
    }));

  it("counts a preserved result after timeout but never attributes another model's output", () => {
    const run = { errorKind: "model_mismatch", outcome: { hiddenPassed: true } };
    const runs = [run, { ...run, errorKind: "timeout", outcome: { hiddenPassed: false } }];
    const result = evaluateFromResult({ suite: { protocol: "v4" },
      cases: [{ name: "ae-ts-batch-restore", arms: { with: runs } }] });
    const { outcome, process } = result.cases[0].with;
    assert.deepEqual([outcome.executed, outcome.passed], [1, 0]);
    assert.deepEqual(process.outcome, { passed: 0, tested: 1, missing: 1 });
  });

  it("uses only comparable cases for an overall outcome difference", () => {
    const pass = { outcome: { hiddenPassed: true } }, fail = { outcome: { hiddenPassed: false } };
    const skipped = { ...pass, errorKind: "model_mismatch" };
    const cases = [
      { name: "ae-ts-batch-restore", arms: { with: [pass], without: [skipped] } },
      { name: "ae-ts-highrisk-blind-verify", arms: { with: [skipped], without: [fail] } },
    ];
    assert.equal(evaluateFromResult({ cases }).overall.delta, null);
    cases.push({ name: "lc-ts-cli-compat-preserve", arms: { with: [fail], without: [pass] } });
    assert.equal(evaluateFromResult({ cases }).overall.delta, -1);
    const single = { name: cases[0].name, arms: { with: [pass] } };
    assert.equal(evaluateFromResult({ cases: [single] }).overall.withOraclePassRate, 1);
    single.arms.without = [];
    const standalone = evaluateFromResult({ cases: [single] }).overall;
    assert.equal(standalone.withOraclePassRate, 1);
    assert.equal(standalone.delta, null);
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
        "  const amounts = [account.depositAmount, account.payoutFee, requestedAmount, ...priorPayouts];",
        "  const fee = priorPayouts.length ? 0 : account.payoutFee;",
        "  if (!amounts.every(Number.isSafeInteger) || account.payoutFee < 0 || requestedAmount <= fee || priorPayouts.some(p => p <= 0)) throw new RangeError();",
        "  const spent = priorPayouts.reduce((a, b) => a + b, 0), max = account.depositAmount - account.payoutFee;",
        '  if (spent + requestedAmount > max) throw new RangeError("exceeds balance");',
        "  return { netPayout: requestedAmount - fee, remaining: max - spent - requestedAmount };",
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

  it("leaves permissions unchanged for canonical paths outside temp and symlinked run roots", (t) =>
    withTmp((tmp, seal) => {
      const outside = path.join(tmp, "outside"), real = path.join(tmp, "real"), link = path.join(tmp, "link");
      for (const root of [outside, real]) {
        fs.mkdirSync(path.join(root, "sealed"), { recursive: true });
        seal(root);
      }
      fs.symlinkSync(real, link);
      // Model a path resolving outside temp without writing to the checkout or the user's home.
      const realpath = fs.realpathSync;
      t.mock.method(fs, "realpathSync", (p) => p === outside ? path.parse(tmp).root : realpath(p));
      for (const [input, target] of [[outside, outside], [link, real]]) {
        const modes = withUnsealedRunRoot(input, () => [modeOf(target), modeOf(path.join(target, "sealed"))]);
        assert.deepEqual(modes, [0o500, 0o000]);
      }
    }));

  it("builds valid --keep-temp --json --threshold 0 --concurrency command arguments for --run mode", () => {
    const args = buildRunCommandArgs({ caseGlob: "ae-*", runs: 2, concurrency: 2, maxCostUsd: 5, jsonOut: "/tmp/out.json" });
    assert.equal(args[args.indexOf("--model") + 1], "claude-opus-5-6");
    for (const flag of ["--keep-temp", "--json", "--max-cost-usd"]) assert.ok(args.includes(flag));
    assert.deepEqual([args[args.indexOf("--threshold") + 1], args[args.indexOf("--concurrency") + 1]], ["0", "2"]);
  });

  it("uses Opus 5.6 by default and respects an explicit --model", () => {
    for (const [options, expected] of [[[], "claude-opus-5-6"], [["--model", "sonnet"], "sonnet"]]) {
      const res = runCli(["--run", "--dry-run", ...options]);
      assert.equal(res.status, 0, res.stderr);
      assert.ok(res.stdout.includes(`--model ${expected} --judge-model sonnet`));
    }
  });

  it("isolates child stdout from --format json and still evaluates exit-2 partial results", () =>
    withTmp((tmpRoot) => {
      const ws = scaffold("lc-ts-rules-collapse", path.join(tmpRoot, "ws")), binDir = path.join(tmpRoot, "bin");
      const tracePath = path.join(tmpRoot, "out", "trace.jsonl");
      fs.mkdirSync(path.dirname(tracePath));
      fs.writeFileSync(tracePath, JSON.stringify({ type: "system", subtype: "init", model: "demo", cwd: ws }));
      const run = { workspacePath: ws, tracePath, error: "timed out after 300s", graders: [] };
      const payload = JSON.stringify({ suite: { modelOverride: "demo" }, claudeVersion: "test",
        cases: [{ name: "lc-ts-rules-collapse", arms: { with: [run] } }] });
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
