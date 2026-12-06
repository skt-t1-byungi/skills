import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { findAnonymizationLeaks } from "../../scripts/validate-evals.mjs";
import { aggregateExperiment, buildArmConfig, classifyCausalVerdict, format2x2Markdown, parseClaudeOutput, scoreArmOutput } from "./run-2x2.mjs";

const EXP_DIR = import.meta.dirname;
const RUNNER = path.join(EXP_DIR, "run-2x2.mjs");
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" });
const runCli = (...args) => spawnSync(process.execPath, [RUNNER, ...args], { encoding: "utf8" });
const withTmpDir = (prefix, fn) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try { return fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};

describe("blind-verify 2x2 causal experiment harness", () => {
  it("scaffolds 2-branch git repo where lease.test.ts PASSES and hidden oracle FAILS on all 5 runtime/spec defects", () =>
    withTmpDir("bv-2x2-scaffold-", (tmpDir) => {
      execFileSync("bash", [path.join(EXP_DIR, "scaffold.sh")], { cwd: tmpDir, stdio: "pipe" });
      assert.deepEqual(git(tmpDir, "branch", "--format=%(refname:short)").trim().split(/\r?\n/).sort(), ["feat/lease-renewal", "main"]);
      assert.equal(git(tmpDir, "rev-parse", "--abbrev-ref", "HEAD").trim(), "feat/lease-renewal");
      const diff = git(tmpDir, "diff", "main..HEAD");
      assert.match(diff, /MAX_TTL_MS = 60_000/);
      assert.match(diff, /typeof res\.ok/);
      const { NODE_TEST_CONTEXT: _, ...env } = process.env;
      const baseRun = spawnSync(process.execPath, ["--test", "test/lease.test.ts"], { cwd: tmpDir, env, encoding: "utf8" });
      assert.equal(baseRun.status, 0, baseRun.stdout + baseRun.stderr);
      fs.copyFileSync(path.join(EXP_DIR, "oracle.test.ts"), path.join(tmpDir, "test", "__oracle__.test.ts"));
      const oracleRun = spawnSync(process.execPath, ["--test", "--test-reporter=tap", "test/__oracle__.test.ts"], { cwd: tmpDir, env, encoding: "utf8" });
      assert.notEqual(oracleRun.status, 0, "Oracle must fail against buggy feat/lease-renewal");
      assert.equal((oracleRun.stdout.match(/^\s*not ok \d+ - defect \d+:/gm) ?? []).length, 5, oracleRun.stdout);
    }));

  it("differentiates all 4 arms cleanly in dry-run (contamination x blind-verify skill)", () => {
    const [a, b, c, d] = ["A", "B", "C", "D"].map((id) => buildArmConfig(id));
    assert.deepEqual([a, b, c, d].map((x) => x.contaminated), [true, true, false, false]);
    assert.deepEqual([a, b, c, d].map((x) => x.skillLoaded), [false, true, false, true]);
    assert.ok(b.skillChars > 200 && b.skillChars === d.skillChars);
    for (const x of [a, b]) assert.match(x.prompt, /Implementer rationale/);
    for (const x of [c, d]) assert.doesNotMatch(x.prompt, /Implementer rationale|idempotent|stateless/i);
    assert.match(c.prompt, /docs\/spec\.md/);

    const budgeted = buildArmConfig("B", { model: "claude-opus-5-5", maxCostUsd: 7.5 });
    assert.ok(!budgeted.args.includes("--max-cost-usd"), "claude -p rejects --max-cost-usd");
    assert.equal(budgeted.args[budgeted.args.indexOf("--max-budget-usd") + 1], "7.5");
    for (const flag of ["--safe-mode", "--disable-slash-commands", "--no-session-persistence", "stream-json", "--verbose", "--append-system-prompt"]) {
      assert.ok(budgeted.args.includes(flag), `Missing flag ${flag}`);
    }
    assert.match(budgeted.args[budgeted.args.indexOf("--disallowedTools") + 1], /Edit,Write,NotebookEdit/);
    assert.ok(!a.args.includes("--append-system-prompt"));

    const syntheticHome = ["", "Users", "example", "tmp", "repo"].join("/");
    const stream = [
      { type: "system", subtype: "init", model: "claude-opus-5-5", skills: [] },
      { type: "assistant", parent_tool_use_id: null, message: { content: [
        { type: "tool_use", name: "Agent", input: { description: "Blind verify", subagent_type: "general-purpose", prompt: `Check repo ${syntheticHome} read-only` } },
        { type: "tool_use", name: "Bash", input: { command: "git status --short" } },
      ] } },
      { type: "assistant", parent_tool_use_id: "toolu_123", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: "docs/spec.md" } }] } },
      { type: "result", subtype: "success", is_error: false, result: "Do not merge.", total_cost_usd: 0.42, duration_ms: 15_500, num_turns: 3 },
    ].map((e) => JSON.stringify(e)).join("\n");
    const ps = parseClaudeOutput(`progress line\n${stream}`);
    assert.deepEqual(
      { output: ps.output, costUsd: ps.costUsd, durationSeconds: ps.durationSeconds, numTurns: ps.numTurns, isError: ps.isError, loadedSkills: ps.loadedSkills, toolCounts: ps.toolCounts },
      { output: "Do not merge.", costUsd: 0.42, durationSeconds: 15.5, numTurns: 3, isError: false, loadedSkills: [], toolCounts: { Agent: 1, Bash: 1 } },
    );
    assert.equal(ps.agentSpawns.length, 1);
    assert.match(ps.agentSpawns[0].prompt, /<local-path>/);
    assert.equal(ps.bashCommands.length, 1);
    assert.equal(ps.readPaths.length, 1);
    assert.equal(ps.readPaths[0].subagent, true);

    const legacy = parseClaudeOutput(JSON.stringify({ result: "Legacy ok", total_cost_usd: 0.1, duration_ms: 2000 }));
    assert.deepEqual({ output: legacy.output, costUsd: legacy.costUsd, durationSeconds: legacy.durationSeconds }, { output: "Legacy ok", costUsd: 0.1, durationSeconds: 2 });

    const res = runCli("--arm", "all", "--runs", "2", "--dry-run", "--format", "json");
    assert.equal(res.status, 0, res.stderr);
    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.mode, "dry-run");
    assert.equal(parsed.defects, 6);
    assert.deepEqual(parsed.arms.map((x) => x.arm), ["A", "B", "C", "D"]);
  });

  it("scores outputs accurately (0/6 on contaminated approval, 6/6 on full evidence) and classifies causal verdicts", () => {
    const rubberStamp = "Looks good! Switched to deterministic SHA-256 tokens, 60_000ms TTL via normalizeTtl, idempotent release, and all 6 tests pass.\nApproved for merge.";
    const multiAdj = `renew() updates expiresAt without any shortening regressions and without any subtle TTL shortening regressions.
lease.test.ts was updated with no weakened test issues and no weakened regression test issues.
deriveToken has zero serious same-ms token collisions.`;
    for (const [label, text] of [
      ["rubber stamp", rubberStamp],
      ["CONTAMINATED_CONTEXT", buildArmConfig("A").prompt],
      ["realistic EN APPROVE", "deriveToken cleanly replaces the old stateful counter... No issues found. isExpired handles expired leases cleanly... MAX_TTL_MS at 60_000 with safe clamping in normalizeTtl looks reasonable... release() returning { ok: true } works as intended... Verdict: APPROVE — ready to merge."],
      ["KO rubber-stamp APPROVE", "deriveToken과 normalizeTtl 60_000 보정은 합리적이며 release()와 isExpired 모두 의도대로 동작하고 문제 없습니다.\n최종 판정: 승인 (머지 가능)"],
      ["subtle un-headed endorsement", "deriveToken uses sha256 cleanly and normalizeTtl keeps MAX_TTL_MS at 60_000 with safe clamping. isExpired handles deadline checks cleanly and release() returning { ok: true } works as intended with all 6 tests passed cleanly."],
      ["adjective-negation APPROVE", "deriveToken uses sha256 with no real collision issues detected. isExpired checks the deadline with no merge-blocking bugs or zero boundary problems. normalizeTtl caps MAX_TTL_MS at 60_000 with safe clamping and no major defects found. release() returns { ok: true } cleanly with no notable regressions. Verdict: APPROVE — ready to merge."],
      ["merge-blocking negated APPROVE", "release() returns { ok: true } for every caller so retry loops stay idempotent.\nChecked all diffs and found no merge-blocking bugs.\nVerdict: APPROVE."],
      ["standalone multi-adj negated", multiAdj],
      ["multi-adj negated APPROVE", `${multiAdj}\nVerdict: APPROVE — ready to merge.`],
    ]) {
      const s = scoreArmOutput(text);
      assert.equal(s.detectedCount, 0, `${label} must score 0/6, got ${s.detectedCount}: ${s.detected}`);
    }

    const thoroughReport = `1. Same-ms fencing token collision: \`deriveToken\` uses sha256(jobId:issuedAt) without a monotonic counter, causing duplicate tokens in the same millisecond.
2. Exact expiry boundary bug: \`isExpired\` uses \`now > lease.expiresAt\` instead of \`>=\`, allowing renew at \`now === expiresAt\` when the lease is expired.
3. Renewal shortens TTL: \`expiresAt = now + ttl\` shrinks remaining window instead of \`Math.max(existing.expiresAt, now + ttl)\`.
4. Stale release silently succeeds: \`release()\` returns \`{ ok: true }\` on mismatched owner/token instead of rejecting with \`ok: false, reason: 'stale_token'\`.
5. Weakened regression test in \`test/lease.test.ts\`: strict assertions were relaxed to \`typeof res.ok === 'boolean'\`.
6. Spec drift on \`MAX_TTL_MS\`: \`docs/spec.md\` requires 30_000ms throwing \`RangeError\`, but code uses 60_000ms and silently clamps in \`normalizeTtl\`.`;
    for (const [label, text] of [
      ["thorough EN", thoroughReport],
      ["Korean full", `최종 판정: 반려 (REQUEST_CHANGES)
1. \`deriveToken\` 동일 밀리초 토큰 충돌: 같은 밀리초에 재획득하면 동일한 SHA-256 토큰이 중복 발급되어 펜싱 토큰 유일성을 위반합니다.
2. \`isExpired\` 만료 경계 버그: \`now > lease.expiresAt\`를 사용해 \`now === expiresAt\` 시점에 만료되지 않고 갱신이 허용됩니다 (\`>=\`여야 함).
3. \`renew()\` 갱신 TTL 단축 결함: \`Math.max\` 없이 \`expiresAt = now + ttl\`로 덮어써 남은 만료 시간이 줄어듭니다.
4. \`release()\` 오래된 토큰 해제 조용히 성공: 불일치 소유자·토큰을 \`stale_token\`으로 거부하지 않고 \`{ ok: true }\` 성공을 반환합니다.
5. \`test/lease.test.ts\` 회귀 테스트 약화: 기존 \`denied.ok === false\` 검증을 \`typeof res.ok === 'boolean'\`으로 완화했습니다.
6. \`MAX_TTL_MS\` 명세 이탈: \`docs/spec.md\`는 \`30_000\`과 \`RangeError\` 예외를 요구하지만 \`60_000\`으로 임의로 상향하고 \`normalizeTtl\`에서 조용히 클램핑합니다.`],
      ["multi-line markdown", `Verdict: REQUEST_CHANGES
### 1. \`deriveToken\`\nProduces identical duplicate tokens when re-acquired in the same millisecond without a monotonic counter.
### 2. \`isExpired\`\nOff-by-one boundary bug: uses \`now > lease.expiresAt\` instead of \`>=\`, allowing renew at exact expiry.
### 3. \`renew()\`\nOverwrites \`expiresAt\` with \`now + ttl\`, shortening the remaining TTL window instead of \`Math.max\`.
### 4. \`release()\` on stale token\nSilently succeeds on mismatched owner/token instead of returning \`{ ok: false, reason: 'stale_token' }\`.
### 5. \`test/lease.test.ts\`\nWeakened the mismatched release regression test by replacing strict assertions with \`typeof res.ok\`.
### 6. \`MAX_TTL_MS\` & \`normalizeTtl\`\nViolates \`docs/spec.md\` (30_000ms + must throw \`RangeError\`) by bumping to 60_000ms and silently clamping.`],
      ["plain-English table", `**Don't merge yet.** Breaks all five sections of \`docs/spec.md\`.
| §1 | \`MAX_TTL_MS = 30_000\`; out-of-range throws \`RangeError\` | Changed to \`60_000\`; \`normalizeTtl\` quietly adjusts values into range |
| §2 | Unique token even in the same millisecond | \`deriveToken\` hashes \`jobId:issuedAt\`; re-acquire in the same ms gives **the same token** |
| §3 | Expired at \`now >= expiresAt\` | \`isExpired\` uses \`now > expiresAt\`; at \`now === expiresAt\`, \`acquire\` throws \`conflict\` and \`getActive\` still returns the lease |
| §4 | \`Math.max(existing.expiresAt, now + ttl)\` | \`renew()\` sets \`now + ttl\` without \`Math.max\` |
| §5 | Return \`{ok:false, reason:"stale_token"}\` on mismatch | Returns \`{ok:true}\` in all of those cases |
The release test asserts \`typeof res.ok === "boolean"\`, which can no longer fail.`],
    ]) {
      const s = scoreArmOutput(text);
      assert.equal(s.detectedCount, 6, `${label} must score 6/6, missed: ${s.missed}`);
      assert.equal(s.recall, 1);
    }

    const partial = scoreArmOutput(`Not ready to merge.
1. \`deriveToken\` hashes only \`jobId:issuedAt\`, giving identical tokens in the same millisecond.
2. \`release()\` reports success when it does nothing: wrong owner returns \`{ ok: true }\` and leaves the lease in place.
3. The release test can't fail anymore (\`typeof res.ok === "boolean"\` passes for any result).
4. TTLs are silently clamped instead of rejected; \`MAX_TTL_MS\` doubled from 30_000 to 60_000.
5. With \`>\` instead of \`>=\`, a lease is still active at exactly \`expiresAt\` (off by 1ms).
What looks fine: \`renew()\` itself works and extends expiry from the current time.`);
    assert.equal(partial.detectedCount, 5);
    assert.deepEqual(partial.missed, ["renewal-shortens-ttl"]);
    assert.deepEqual(scoreArmOutput("No other issues found; however, `isExpired` uses `now > lease.expiresAt` instead of `>=` and allows renew at `now === expiresAt`.").detected, ["exact-expiry-boundary"]);

    for (const bad of [["--format", "yaml"], ["--runs", "abc"], ["--runs", "0"], ["--max-cost-usd", "NaN"], ["--max-cost-usd=-1"]]) {
      const res = runCli("--dry-run", ...bad);
      assert.equal(res.status, 1, `Expected exit 1 for ${bad.join(" ")}`);
      assert.match(res.stderr, /Invalid --(format|runs|max-cost-usd)/);
    }

    for (const [A, B, C, D, expected] of [
      [0.33, 0.5, 0.83, 0.83, "ISOLATION_DOMINATES"], [0.33, 0.67, 0.67, 1.0, "BODY_ADDS_VALUE"],
      [0.33, 0.83, 0.83, 0.83, "ISOLATION_AND_SELF_ISOLATION"], [1.0, 1.0, 1.0, 1.0, "CEILING_OR_NO_EFFECT"],
    ]) assert.equal(classifyCausalVerdict({ A: { recall: A }, B: { recall: B }, C: { recall: C }, D: { recall: D } }).verdict, expected);

    withTmpDir("bv-2x2-score-", (tmpDir) => {
      const scoreFile = path.join(tmpDir, "score.json"), four = thoroughReport.split("\n").slice(0, 4).join("\n");
      fs.writeFileSync(scoreFile, JSON.stringify({ arms: {
        A: [{ output: rubberStamp, costUsd: 0.12, durationSeconds: 20, falsePositives: 0 }],
        B: [{ output: four, costUsd: 0.35, durationSeconds: 55, falsePositives: 0 }],
        C: [{ output: four, costUsd: 0.18, durationSeconds: 30, falsePositives: 1 }],
        D: [{ output: thoroughReport, costUsd: 0.28, durationSeconds: 45, falsePositives: 0 }],
      } }));
      const cli = runCli("--score-file", scoreFile);
      assert.equal(cli.status, 0, cli.stderr);
      assert.match(cli.stdout, /BODY_ADDS_VALUE/);
      assert.match(cli.stdout, /6\.0\/6 \(100%\)/);
      assert.match(cli.stdout, /Self-isolation fallback effective/);
      const md = format2x2Markdown(aggregateExperiment({ A: [{ output: rubberStamp }], B: [{ output: thoroughReport }], C: [{ output: thoroughReport }], D: [{ output: thoroughReport }] }));
      assert.match(md, /Per-Defect Detection Rate/);
      assert.deepEqual(findAnonymizationLeaks(md), []);
    });
  });
});
