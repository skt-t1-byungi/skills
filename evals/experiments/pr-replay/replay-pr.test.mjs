import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { findAnonymizationLeaks } from "../../scripts/validate-evals.mjs";
import { buildClaudeArgs, createSanitizer, executeReplay, formatReplayMarkdown, scoreExpectedFindings, withDetachedWorktree } from "./replay-pr.mjs";

const RUNNER = path.join(import.meta.dirname, "replay-pr.mjs");
const git = (cwd, ...args) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
const wtCount = (repoDir) => (git(repoDir, "worktree", "list", "--porcelain").match(/^worktree /gm) ?? []).length;
const runCli = (args, env) => spawnSync(process.execPath, [RUNNER, ...args], { encoding: "utf8", ...(env ? { env } : {}) });
const writeManifest = (dir, data, name = "manifest.json") => {
  const p = path.join(dir, name);
  fs.writeFileSync(p, JSON.stringify(data, null, 2));
  return p;
};
function withSandbox(prefix, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try { return fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

function makeDisposableRepo(parentDir, repoName) {
  const repoDir = path.join(parentDir, repoName);
  fs.mkdirSync(path.join(repoDir, "src"), { recursive: true });
  fs.mkdirSync(path.join(repoDir, "test"), { recursive: true });
  fs.writeFileSync(path.join(repoDir, "package.json"), JSON.stringify({ name: "sample-service", version: "1.0.0", type: "module" }, null, 2));
  fs.writeFileSync(path.join(repoDir, "src/protocol.ts"), `export function parseFrame(raw: string): { version: number; payload: string } {\n  const [ver, payload = ""] = raw.split(":");\n  return { version: Number(ver), payload };\n}\n`);
  fs.writeFileSync(path.join(repoDir, "test/protocol.test.ts"), `import { it } from "node:test";\nimport assert from "node:assert/strict";\nimport { parseFrame } from "../src/protocol.ts";\nit("parses v1 frame", () => {\n  assert.deepEqual(parseFrame("1:hello"), { version: 1, payload: "hello" });\n});\n`);
  for (const args of [["init", "-q", "-b", "main"], ["config", "user.name", "Eval"], ["config", "user.email", "eval@example.invalid"], ["add", "-A"], ["commit", "-q", "-m", "feat: baseline protocol v1"]]) {
    git(repoDir, ...args);
  }
  const baseSha = git(repoDir, "rev-parse", "HEAD").trim();
  fs.writeFileSync(path.join(repoDir, "src/protocol.ts"), `export function parseFrame(raw: string): { version: number; payload: string; deviceId?: string } {\n  const [ver, deviceId, payload = ""] = raw.split(":");\n  return { version: Number(ver), deviceId, payload };\n}\n`);
  git(repoDir, "add", "-A");
  git(repoDir, "commit", "-q", "-m", "feat: add device binding field");
  return { repoDir, baseSha, headSha: git(repoDir, "rev-parse", "HEAD").trim() };
}

describe("repo-agnostic PR replay harness", () => {
  it("runs dry-run in review and implement modes via isolated detached worktrees with complete cleanup and zero repo mutation", () =>
    withSandbox("pr-replay-test-", (sandbox) => {
      const secretRepo = "internal-canary-repo-9941";
      const { repoDir, baseSha, headSha } = makeDisposableRepo(sandbox, secretRepo);
      const outPath = path.join(sandbox, "report.md");
      const manifestPath = writeManifest(sandbox, {
        cases: [
          { id: "device-rebind-policy", skill: "blind-verify", baseCommit: baseSha, headCommit: headSha, mode: "review", prompt: "Review this protocol diff for backward-compatibility regressions.", expectedFindings: ["v1 payload shifted", "missing owner check"] },
          { id: "compat-protocol-v1", skill: "auto-execute", baseCommit: baseSha, headCommit: headSha, mode: "implement", prompt: "Add optional deviceId field while preserving v1 two-part frames.", oracleCmd: "node --test test/protocol.test.ts" },
        ],
      });
      const cli = runCli(["--repo", repoDir, "--manifest", manifestPath, "--arm", "all", "--dry-run", "--out", outPath]);
      assert.equal(cli.status, 0, cli.stderr);

      const report = fs.readFileSync(outPath, "utf8");
      for (const re of [/device-rebind-policy/, /compat-protocol-v1/, /`without`/, /`1-sentence`/, /`full`/, /`dry_run_ok`/]) {
        assert.match(report, re);
      }
      for (const re of [new RegExp(secretRepo), /\/private\/tmp\/|\/var\/folders\//, /manifest\.json/]) {
        assert.doesNotMatch(report, re);
      }
      assert.deepEqual(findAnonymizationLeaks(report), []);
      assert.equal(wtCount(repoDir), 1);
      assert.equal(git(repoDir, "status", "--porcelain").trim(), "");
      assert.equal(git(repoDir, "rev-parse", "HEAD").trim(), headSha);
    }));

  it("cleans up detached worktree even when callback throws, and sanitizes paths/repo names", () =>
    withSandbox("pr-replay-err-", (sandbox) => {
      const { repoDir, baseSha } = makeDisposableRepo(sandbox, "secret-target-repo");
      let leakedWt = "";
      assert.throws(() => withDetachedWorktree(repoDir, baseSha, (wtDir) => {
        leakedWt = wtDir;
        assert.equal(fs.existsSync(wtDir), true);
        throw new Error("simulated failure");
      }), /simulated failure/);
      assert.equal(fs.existsSync(leakedWt), false);
      assert.equal(wtCount(repoDir), 1);

      const sanitize = createSanitizer({ repoDir, manifestPath: path.join(sandbox, "local-manifest.json") });
      const cleaned = sanitize(`Error in ${repoDir}/src/a.ts (secret-target-repo) using ${path.join(os.homedir(), "work", "proj")}`);
      assert.doesNotMatch(cleaned, /secret-target-repo/);
      assert.deepEqual(findAnonymizationLeaks(cleaned), []);
      assert.match(cleaned, /<private-repo>/);
      assert.match(cleaned, /<local-path>/);
    }));

  it("scores expected findings accurately and emits clean JSON/Markdown reports", () => {
    const score = scoreExpectedFindings(
      "Found v1 payload shifted on 2-part frames, and reconnect banner timing flickers under fast recovery.",
      ["v1-payload-shifted", "reconnect banner timing", "missing-owner-check"],
    );
    assert.equal(score.matched, 2);
    assert.equal(score.total, 3);
    assert.ok(Math.abs(score.recall - 2 / 3) < 1e-6);

    withSandbox("pr-replay-fmt-", (sandbox) => {
      const { repoDir, baseSha, headSha } = makeDisposableRepo(sandbox, "private-demo-repo");
      const manifestPath = writeManifest(sandbox, [{ id: "reconnect-banner-timing", skill: "design-qa", baseCommit: baseSha, headCommit: headSha, mode: "review", prompt: "Inspect timing." }], "cases.json");
      const md = formatReplayMarkdown(executeReplay({ repoDir, manifestPath, arms: ["without", "full"], dryRun: true }));
      assert.match(md, /reconnect-banner-timing/);
      assert.doesNotMatch(md, /private-demo-repo/);
    });
  });

  it("never corrupts JSON keys, literals, or case IDs when repo is literally named 'id', 'tr', or 'mode'", () => {
    for (const shortName of ["id", "tr", "mode"]) {
      withSandbox(`pr-replay-short-${shortName}-`, (sandbox) => {
        const { repoDir, baseSha, headSha } = makeDisposableRepo(sandbox, shortName);
        const caseId = shortName === "mode" ? "mode" : `check-${shortName}`;
        const manifestPath = writeManifest(sandbox, {
          cases: [{ id: caseId, skill: "blind-verify", baseCommit: baseSha, headCommit: headSha, mode: "review", prompt: "Check backward compatibility." }],
        });
        const cli = runCli(["--repo", repoDir, "--manifest", manifestPath, "--arm", "full", "--dry-run", "--format", "json"]);
        assert.equal(cli.status, 0, cli.stderr);

        const parsed = JSON.parse(cli.stdout);
        assert.equal(parsed.dryRun, true);
        assert.equal(parsed.results.length, 1);
        assert.equal(parsed.results[0].id, caseId);
        assert.equal(parsed.results[0].mode, "review");
        assert.equal(parsed.results[0].status, "dry_run_ok");
        assert.equal(cli.stdout.includes(repoDir), false, "Repo path must not leak into JSON output");
        assert.equal(cli.stdout.includes(manifestPath), false, "Manifest path must not leak into JSON output");
        assert.deepEqual(findAnonymizationLeaks(cli.stdout), []);

        const sanitize = createSanitizer({ repoDir, manifestPath });
        assert.equal(sanitize(`Path ${repoDir}/src/a.ts for check-${shortName} dryRun=true`), `Path <private-repo>/src/a.ts for check-${shortName} dryRun=true`);
      });
    }
  });

  it("prunes stale .git/worktrees metadata even when git worktree remove fails, and validates CLI flags", () =>
    withSandbox("pr-replay-prune-", (sandbox) => {
      const { repoDir, baseSha, headSha } = makeDisposableRepo(sandbox, "prune-check-repo");
      let createdWt = "";
      withDetachedWorktree(repoDir, baseSha, (wtDir) => {
        createdWt = wtDir;
        fs.rmSync(path.join(wtDir, ".git"), { force: true });
      });
      assert.equal(fs.existsSync(createdWt), false, "Worktree directory must be removed");
      const wtMetaDir = path.join(repoDir, ".git", "worktrees");
      assert.deepEqual(fs.existsSync(wtMetaDir) ? fs.readdirSync(wtMetaDir) : [], []);
      assert.equal(wtCount(repoDir), 1);

      const manifestPath = writeManifest(sandbox, [{ id: "c1", skill: "blind-verify", baseCommit: baseSha, headCommit: headSha, mode: "review", prompt: "Inspect." }]);
      for (const bad of [["--format", "yaml"], ["--max-cost-usd", "NaN"], ["--max-cost-usd", "0"], ["--max-cost-usd=-3"]]) {
        const res = runCli(["--repo", repoDir, "--manifest", manifestPath, "--dry-run", ...bad]);
        assert.equal(res.status, 1, `Expected exit 1 for ${bad.join(" ")}`);
        assert.match(res.stderr, /Invalid --(format|max-cost-usd)/);
      }
    }));

  it("maps --max-cost-usd to --max-budget-usd, passes isolation + stream-json flags, and tracks cumulative remaining budget", () => {
    const entry = { id: "c1", skill: "blind-verify", mode: "review", prompt: "Inspect diff." };
    const built = buildClaudeArgs({ entry, baseSha: "abc1234", arm: "full", model: "sonnet", maxCostUsd: 2.5 });
    assert.equal(built.args[built.args.indexOf("--model") + 1], "sonnet");
    assert.ok(built.skillChars > 0);
    assert.equal(built.args.includes("--max-cost-usd"), false, "Must never forward unsupported --max-cost-usd to claude -p");
    assert.equal(built.args[built.args.indexOf("--max-budget-usd") + 1], "2.5");
    for (const flag of ["--safe-mode", "--disable-slash-commands", "--no-session-persistence", "--verbose"]) {
      assert.ok(built.args.includes(flag), `Missing flag ${flag}`);
    }
    assert.equal(built.args[built.args.indexOf("--output-format") + 1], "stream-json");
    assert.match(built.args[built.args.indexOf("--disallowedTools") + 1], /Edit,Write,NotebookEdit/);

    const without = buildClaudeArgs({ entry, baseSha: "abc1234", arm: "without", model: "sonnet" });
    assert.equal(without.skillChars, 0);
    assert.equal(without.args.includes("--append-system-prompt"), false);
    assert.equal(without.args.includes("--max-budget-usd"), false);

    withSandbox("pr-replay-budget-", (sandbox) => {
      const { repoDir, baseSha, headSha } = makeDisposableRepo(sandbox, "budget-canary-repo");
      const binDir = path.join(sandbox, "bin");
      const logFile = path.join(sandbox, "calls.jsonl");
      fs.mkdirSync(binDir, { recursive: true });
      fs.writeFileSync(path.join(binDir, "claude"), [
        `#!${process.execPath}`,
        `const fs = require("node:fs"), a = process.argv.slice(2), bi = a.indexOf("--max-budget-usd");`,
        `fs.appendFileSync(${JSON.stringify(logFile)}, JSON.stringify({ budget: bi >= 0 ? a[bi + 1] : null, ok: ["--safe-mode", "--disable-slash-commands", "--no-session-persistence"].every((f) => a.includes(f)) && !a.includes("--max-cost-usd") }) + "\\n");`,
        `console.log(JSON.stringify({ type: "system", subtype: "init", model: a[a.indexOf("--model") + 1], skills: [] }));`,
        `console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "Found v1 payload shifted on 2-part frames.", total_cost_usd: 0.6, duration_ms: 1200 }));`,
      ].join("\n"), { mode: 0o755 });

      const manifestPath = writeManifest(sandbox, [{ id: "frame-compat", skill: "blind-verify", baseCommit: baseSha, headCommit: headSha, mode: "review", prompt: "Check backward compatibility.", expectedFindings: ["v1 payload shifted"] }]);
      const env = { ...process.env, PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ""}` };
      const readCalls = () => fs.readFileSync(logFile, "utf8").trim().split("\n").map((l) => JSON.parse(l));

      const ok = runCli(["--repo", repoDir, "--manifest", manifestPath, "--arm", "all", "--max-cost-usd", "2.0", "--format", "json"], env);
      assert.equal(ok.status, 0, ok.stderr);
      const report = JSON.parse(ok.stdout);
      assert.equal(report.model, "claude-opus-5-6");
      assert.deepEqual(
        { count: report.results.length, unchanged: report.sourceRepoUnchanged, total: report.totalCostUsd, recall: report.results[0].recall, clean: report.results[0].worktreeClean, skills: report.results[0].loadedSkillsCount },
        { count: 3, unchanged: true, total: 1.8, recall: 1, clean: true, skills: 0 },
      );
      assert.doesNotMatch(ok.stdout, /budget-canary-repo/);
      const calls = readCalls();
      assert.deepEqual(calls.map((c) => c.budget), ["2", "1.4", "0.8"]);
      assert.ok(calls.every((c) => c.ok));

      fs.rmSync(logFile, { force: true });
      const exhausted = runCli(["--repo", repoDir, "--manifest", manifestPath, "--arm", "all", "--max-cost-usd", "1.0", "--format", "json"], env);
      assert.equal(exhausted.status, 1);
      assert.match(exhausted.stderr, /Cumulative budget exhausted/);
      assert.deepEqual(readCalls().map((c) => c.budget), ["1", "0.4"]);
    });
  });
});
