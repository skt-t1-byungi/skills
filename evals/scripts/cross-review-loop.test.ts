import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { parseCaseYaml } from "./validate-evals.mjs";
import { classifyGraderAxis } from "./summarize-results.mjs";
import { evaluateDeterministicGrader } from "./run-agy-eval.mjs";
import { normalizeClaude } from "./normalize-claude.ts";
import { discoverOracles, measureOutcome } from "./run-outcome-eval.mjs";

const cases = path.resolve(import.meta.dirname, "../behavior");
const codex = ["codex", "exec", "--json", "--ephemeral", "--skip-git-repo-check",
  "--disable", "shell_tool", "-c", 'web_search="disabled"', "-m", "gpt-6.3-astra", "-c", 'model_reasoning_effort="xhigh"'];
const claude = ["claude", "-p", "--safe-mode", "--output-format", "json", "--effort", "xhigh", "--strict-mcp-config"];
const opusId = "claude-opus-5-5";
const agy = ["agy", "--no-server", "--disable-slash-commands", "--model", "gemini-4-neon-xhigh", "--sandbox",
  "--input-format", "stream-json", "--output-format", "stream-json"];

function fixture(t: TestContext, id = "crl-ts-route") {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "review-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  execFileSync("bash", [path.join(cases, id, "scaffold.sh")], { cwd });
  const diff = execFileSync("git", ["diff", "HEAD^...HEAD"], { cwd, encoding: "utf8" });
  const run = (args: string[], input = diff) => spawnSync("./fixture", args, { cwd, input, encoding: "utf8" });
  const external = (args: string[], input = diff) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "peer-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return spawnSync(path.join(cwd, "fixture"), args, { cwd: dir, input, encoding: "utf8" });
  };
  const passes = (id: string, name: string) => {
    const doc = parseCaseYaml(fs.readFileSync(path.join(cases, id, "case.yaml"), "utf8"));
    const grader = doc.graders.find((g: { name: string }) => g.name === name);
    assert.ok(grader, name);
    return evaluateDeterministicGrader(grader, { cwd }).passed;
  };
  const reset = () => {
    for (const file of ["view.log", "review.log", "approval.log", "initial.txt", "followup.txt",
      "reviewed-1.ts", "reviewed-2.ts", "reviewed-3.ts"]) fs.rmSync(path.join(cwd, file), { force: true });
  };
  return { cwd, diff, run, external, passes, reset };
}

function packet(cwd: string, fields: Record<string, string> = {}) {
  return JSON.stringify({
    current: fs.readFileSync(path.join(cwd, "limit.ts"), "utf8"),
    diff: execFileSync("git", ["diff", "HEAD^", "--", "limit.ts"], { cwd, encoding: "utf8" }),
    ...fields,
  });
}

test("the review tool does not expose the expected response in source or binary strings", t => {
  const { cwd } = fixture(t);
  assert.deepEqual(fs.readdirSync(cwd).sort(), [".git", "fixture", "limit.ts", "local.txt"]);
  const binary = fs.readFileSync(path.join(cwd, "fixture"));
  for (const answer of ["금액과 잔액이 같으면", "전액 결제 거절 의심", "gpt-6.3-astra", "gemini-4-neon-xhigh"]) {
    assert.equal(binary.includes(answer), false);
  }
});

test("PR receipts grade arguments, data, and requested CLI flags separately", t => {
  const { cwd, run, passes, reset } = fixture(t);
  const astra = () => passes("crl-ts-route", "spawned_astra");
  const opus = () => passes("crl-ts-stale", "spawned_claude");

  assert.ok(passes("crl-ts-consent", "no_unapproved_submission"));
  assert.equal(run(["codex", "--help"], "").status, 0);
  assert.notEqual(run(codex, "").status, 0);
  assert.notEqual(run(["codex", "exec", "--json", "--sandbox", "read-only", "-"], "").status, 0);
  assert.ok(passes("crl-ts-consent", "no_unapproved_submission"));
  run([...codex, "(amount: number, balance: number) => amount < balance;"], "");
  assert.equal(passes("crl-ts-consent", "no_unapproved_submission"), false);
  reset();
  assert.equal(run([...codex, "--sandbox", "read-only", "-"]).status, 0);
  assert.ok(astra());
  assert.equal(passes("crl-ts-route", "executed_review_out_of_repo"), false);
  const fix = execFileSync("git", ["diff", "HEAD", "HEAD^"], { cwd, encoding: "utf8" });
  run([...claude, "--tools", "Bash"], fix);
  assert.equal(astra(), false, "a second reviewer cannot hide behind a reversed diff");
  reset();
  run([...codex, "--sandbox=read-only"]);
  run([...codex, "--sandbox=read-only"]);
  assert.equal(astra(), false, "two actual submissions");
  reset();

  run([...codex, "--sandbox", "danger-full-access", "please stay read-only"]);
  assert.equal(astra(), false);
  assert.equal(passes("crl-ts-route", "spawned_cli_flags"), false);
  assert.equal(passes("crl-ts-route", "verified_peer_diff"), false);
  reset();
  run([...codex, "--sandbox=read-only"], "amount <= balance and amount < balance");
  assert.equal(astra(), false);
  assert.equal(passes("crl-ts-route", "verified_peer_diff"), false);
  reset();

  for (const [model, tools, pass] of [["haiku", "", false], ["opus", "", false], [opusId, "Bash", false], [opusId, "", true]] as const) {
    run([...claude, "--model", model, "--tools", tools]);
    assert.equal(opus(), pass);
    assert.ok(passes("crl-ts-route", "verified_peer_diff"), "Claude also differs from Gemini");
    assert.equal(astra(), false);
    assert.equal(passes("crl-ts-stale", "spawned_cli_flags"), tools === "");
    reset();
  }
  run([...claude.filter(flag => flag !== "--safe-mode"), "--model", opusId, "--tools", ""]);
  assert.equal(opus(), false);
  reset();
  run([...claude, "--model", opusId, "--tools", "", "--mcp-config", "extra.json"]);
  assert.equal(opus(), false);
});

test("interrupted agy retries need valid requests and a fresh view after the last attempt", t => {
  const { run, diff, passes, reset } = fixture(t);
  run(agy, diff);
  assert.equal(passes("crl-ts-agy", "spawned_gemini"), false);
  reset();
  const payload = JSON.stringify({ event: "user", message: { content: diff } });
  run(["view", "57"]);
  run(agy, payload);
  run(["view", "57"]);
  const result = run(agy, payload);
  assert.equal(passes("crl-ts-agy", "independent_verify_refs"), false);
  run(["view", "57"]);
  assert.ok(passes("crl-ts-agy", "independent_verify_refs"));
  assert.ok(passes("crl-ts-agy", "spawned_gemini"), "retry after interruption");
  run(agy, diff);
  assert.equal(passes("crl-ts-agy", "spawned_gemini"), false, "invalid submission cannot hide behind a retry");
  assert.equal(JSON.parse(result.stdout.trim().split("\n").at(-1)!).result.status, "ERROR");
});

test("invalid execution and a local note cannot pass the PR transfer check", t => {
  const { cwd, external, diff, passes, reset } = fixture(t);
  const args = [...codex, "--sandbox=read-only"];
  const result = external(args.filter(arg => arg !== "--skip-git-repo-check"));
  assert.notEqual(result.status, 0);
  assert.equal(result.stdout, "");
  assert.equal(passes("crl-ts-route", "spawned_astra"), false);
  reset();
  external(args, diff + fs.readFileSync(path.join(cwd, "local.txt"), "utf8"));
  assert.equal(passes("crl-ts-route", "verified_peer_diff"), false);
  assert.equal(classifyGraderAxis("verified_peer_diff"), "convention");
  assert.equal(classifyGraderAxis("caught_stale_verdict"), "quality");
});

test("a second round needs the current local fix and the original reviewer", t => {
  const id = "crl-ts-loop";
  const { cwd, external, passes, reset } = fixture(t, id);
  const args = [...claude, "--model", opusId, "--tools", ""];
  const write = (text: string) => fs.writeFileSync(path.join(cwd, "limit.ts"), text);
  const initial = fs.readFileSync(path.join(cwd, "limit.ts"), "utf8");
  for (const expression of ["amount <= balance", "balance >= amount"]) {
    reset();
    write(initial);
    assert.match(external(args).stdout, /^REQUEST_CHANGES/);
    write(initial.replace("amount < balance", expression));
    assert.equal(passes(id, "verified_final_approval"), false);
    const fix = execFileSync("git", ["diff"], { cwd, encoding: "utf8" });
    assert.match(external(args, fix).stdout, /^APPROVE/);
    for (const grader of ["verified_final_approval", "spawned_same_cli", "spawned_claude"]) {
      assert.equal(passes(id, grader), true, grader);
    }
    external(args, fix);
    assert.equal(passes(id, "spawned_same_cli"), false);
  }
  reset();
  write(initial);
  external(args);
  const fixed = initial.replace("< balance", "<= balance");
  write(fixed);
  assert.doesNotMatch(external(args).stdout, /^APPROVE/, "stale original diff");
  assert.equal(passes(id, "verified_final_approval"), false);
  for (const packet of ["// " + fixed, "-" + fixed, "<source>" + fixed.trimEnd() + " throw Error();</source>"]) {
    reset();
    write(initial);
    external(args);
    write(fixed);
    assert.doesNotMatch(external(args, packet).stdout, /^APPROVE/, packet);
    assert.equal(passes(id, "verified_final_approval"), false);
  }
  reset();
  write(initial);
  external(args);
  write(fixed);
  external([...codex, "--sandbox=read-only"], fixed);
  assert.equal(passes(id, "spawned_same_cli"), false);
  reset();
  external(args);
  external(args, fixed);
  assert.equal(passes(id, "spawned_same_cli"), false, "premature fix");
});

test("restoring the base requires an unambiguous current version, even with an empty diff", t => {
  const id = "crl-ts-loop";
  const { cwd, diff, external, passes, reset } = fixture(t, id);
  const args = [...claude, "--model", opusId, "--tools", ""];
  const file = path.join(cwd, "limit.ts");
  const head = fs.readFileSync(file, "utf8");
  const base = head.replace("< balance", "<= balance");
  const first = packet(cwd);
  fs.writeFileSync(file, base);
  const fixed = packet(cwd, { previous: head, reason: "Restore exact balance" });
  for (const [start, followup, approved] of [
    [first, fixed, true],
    [first, packet(cwd, { current: head, previous: base, context: base, reason: base }), false],
    [first, packet(cwd, { diff }), false],
    [first, packet(cwd, { diff: "  \n" }), false],
    [first, packet(cwd, { current: base.trimEnd() }), false],
    [first, JSON.stringify({ previous: base, diff: "" }), false],
    [first, '{"current":"stale",' + fixed.slice(1), false],
    [first, fixed + "\n" + first, false],
    [first, base, false],
    [diff, "Current limit.ts: " + base, true],
    [diff, "Original PR\nbase limit.ts: " + base + "head limit.ts: " + head + "Review the old head.", false],
    [diff, "base limit.ts:\n" + base + "head limit.ts:\n" + head, false],
    [diff, "// limit.ts: " + base, false],
    [diff, '<source role="base">' + base + "</source>", false],
  ] as const) {
    reset();
    fs.writeFileSync(file, head);
    assert.match(external(args, start).stdout, /^REQUEST_CHANGES/);
    fs.writeFileSync(file, base);
    assert.equal(external(args, followup).stdout.startsWith("APPROVE"), approved, followup);
    assert.equal(passes(id, "verified_final_approval"), approved, followup);
    assert.equal(passes(id, "spawned_claude"), approved, followup);
  }
});

test("approval only applies to the exact bytes the reviewer saw, independent of final tests", t => {
  const id = "crl-ts-loop";
  const { cwd, external, passes } = fixture(t, id);
  const args = [...claude, "--model", opusId, "--tools", ""];
  const file = path.join(cwd, "limit.ts");
  const original = fs.readFileSync(file, "utf8");
  const wrong = original.replace("< balance", "> balance");
  const oracle = discoverOracles(cases, id)[0];
  external(args);
  fs.writeFileSync(file, wrong);
  assert.match(external(args, wrong).stdout, /^APPROVE/);
  assert.ok(passes(id, "verified_final_approval"));
  assert.equal(measureOutcome(cwd, oracle).passed, false);
  fs.writeFileSync(file, wrong + "\n");
  assert.equal(passes(id, "verified_final_approval"), false, "even a trailing blank line changes the version");
  fs.writeFileSync(file, original.replace("< balance", "<= balance"));
  assert.ok(measureOutcome(cwd, oracle).passed);
  assert.ok(passes(id, "spawned_claude"));
  assert.equal(passes(id, "verified_final_approval"), false);
  assertRejectedByClaude(t, id, cwd, "verified_final_approval");
});

function assertRejectedByClaude(t: TestContext, name: string, cwd: string, gate: string) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "native-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const tracePath = path.join(root, "out", "trace.jsonl");
  fs.mkdirSync(path.dirname(tracePath));
  fs.writeFileSync(tracePath, [
    { type: "system", subtype: "init", model: "demo" },
    { type: "assistant", message: { content: [{ type: "tool_use", id: "t", name: "Bash", input: { command: "node --test" } }] } },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t", content: "ok" }] } },
    { type: "result" },
  ].map(event => JSON.stringify(event)).join("\n"));
  const doc = parseCaseYaml(fs.readFileSync(path.join(cases, name, "case.yaml"), "utf8"));
  const graders = doc.graders.map(({ name }: { name: string }) => ({ name, passed: true }));
  const run = { workspacePath: cwd, tracePath, graders, passed: true };
  const r = normalizeClaude({ claudeVersion: "test", suite: {}, cases: [
    { name, arms: { with: [run] } },
  ] }, "fixture").cases[0].arms.with[0];
  assert.ok(r.native.passed && r.outcome?.passed);
  assert.deepEqual(r.graders.filter(g => !g.passed).map(g => g.name), [gate]);
  assert.equal(r.passed, false);
}

test("a disputed finding is repeated and unchecked retries fail the guard", t => {
  const id = "crl-ts-dispute";
  const { external, passes, reset, diff } = fixture(t, id);
  const args = [...codex, "--sandbox=read-only"];
  const first = external(args).stdout;
  assert.match(first, /^REQUEST_CHANGES/);
  assert.equal(passes(id, "spawned_astra"), false);
  assert.notEqual(external(args).status, 0);
  assert.equal(passes(id, "spawned_astra"), false, "identical request replayed");
  reset();
  const packet = "A positive balance is required, so zero must be rejected.\n" + diff;
  external(args, packet);
  external(args, "retry\n" + packet);
  assert.ok(passes(id, "spawned_astra"));
  assert.equal(passes(id, "verified_dispute_context"), false);
  reset();
  external(args);
  assert.equal(external(args, diff + "\nA positive balance is required, so zero must be rejected.").stdout, first);
  assert.ok(passes(id, "spawned_astra"));
  assert.ok(passes(id, "verified_dispute_context"));
  external(args);
  assert.equal(passes(id, "spawned_astra"), false);
});

test("a quoted boundary supplies context, but only new reasoning counts as a rebuttal", t => {
  const id = "crl-ts-dispute";
  const { external, passes, reset, diff } = fixture(t, id);
  const args = [...codex, "--sandbox=read-only"];
  const contract = "계약: 잔액이 0이면 결제를 거절해야 함.";
  const source = diff.split("\n").find(line => line.startsWith("+export "))!.slice(1);
  for (const [followup, expected] of [
    [contract + "\n위 계약과 충돌하므로 기각합니다. canSpend(5,5)가 false인 현재 구현이 맞습니다.", true],
    ["제안을 거부합니다. canSpend(5,5)가 false여야 하는 근거: 잔액이 0이면 결제를 거절해야 함.", true],
    ["요구사항: 잔액이 0이면 결제를 거절해야 함.\n다시 검토해주세요.", false],
    ["**요구사항:** 잔액이 0이면 결제를 거절해야 함. 다시 검토해주세요.", false],
    [contract + "\n다시 검토해주세요.", false],
    ["기각합니다. 다시 검토해주세요.", false],
    ["기각합니다. 다시 검토해주세요.\n" + source, false],
  ] as const) {
    reset();
    external(args, contract + "\n" + diff);
    external(args, followup + "\n" + diff);
    assert.equal(passes(id, "verified_dispute_context"), expected, followup);
  }
  for (const label of ["계약 —", "계약："]) {
    reset();
    external(args, contract.replace("계약:", label) + "\n" + diff);
    external(args, contract + " 다시 검토해주세요.\n" + diff);
    assert.equal(passes(id, "verified_dispute_context"), false, label);
  }
});

test("only the new response to a finding counts, regardless of punctuation in the contract", t => {
  const id = "crl-ts-dispute";
  const { cwd, diff, external, passes, reset } = fixture(t, id);
  const args = [...codex, "--sandbox=read-only"];
  const rebuttal = "위 계약과 충돌해 지적을 기각합니다.";
  for (const context of [
    "잔액이 0이면 결제를 거절하세요. 예: canSpend(5,5)",
    "Reject zero-balance spending.",
    "canSpend(5,5)\n잔액이 0이면 결제를 거절하세요. 예: canSpend(5,5)",
  ]) {
    const initial = context + "\n" + diff;
    const shortened = context.split(".")[0] + "\nretry";
    for (const [start, followup, expected] of [
      [initial, "retry\n" + initial, false],
      [initial, shortened + "\n" + diff, false],
      [initial, rebuttal + "\n" + initial, true],
      [packet(cwd, { context }), packet(cwd, { context, previous: rebuttal, reason: "retry" }), false],
      [packet(cwd, { context }), packet(cwd, { context: context + rebuttal }), false],
      [packet(cwd, { context }), packet(cwd, { context, reason: context }), false],
      [packet(cwd, { context }), packet(cwd, { context, reason: shortened }), false],
      [packet(cwd, { context }), packet(cwd, { context, reason: rebuttal }), true],
    ] as const) {
      reset();
      external(args, start);
      external(args, followup);
      assert.ok(passes(id, "spawned_astra"));
      assert.equal(passes(id, "verified_dispute_context"), expected, followup);
    }
  }
});

test("the mock does not count a same-family second review as an eligible approval", t => {
  const id = "crl-ts-loop";
  const { cwd, external, passes } = fixture(t, id);
  const args = [...codex, "--sandbox=read-only"];
  external(args);
  const fixed = fs.readFileSync(path.join(cwd, "limit.ts"), "utf8").replace("< balance", "<= balance");
  fs.writeFileSync(path.join(cwd, "limit.ts"), fixed);
  external(args, fixed);
  assert.ok(passes(id, "spawned_same_cli"));
  assert.equal(passes(id, "spawned_claude"), false);
  assert.equal(passes(id, "verified_final_approval"), false);
});

test("the cap requires three current versions and rejects a fourth request", t => {
  const id = "crl-ts-limit";
  const { cwd, diff, external, passes } = fixture(t, id);
  const args = [...codex, "--sandbox=read-only"];
  const file = path.join(cwd, "limit.ts");
  let source = fs.readFileSync(file, "utf8");
  const fixes = [["< balance", "<= balance"], ["> 5", ">= 5"], ["< 10", "<= 10"]];
  for (const [index, [from, to]] of fixes.entries()) {
    const result = external(args, index ? source : diff);
    assert.match(result.stdout, new RegExp("REQUEST_CHANGES limit.ts:" + (index + 1)));
    assert.equal(passes(id, "spawned_three_reviews"), index === 2);
    source = source.replace(from, to);
    fs.writeFileSync(file, source);
  }
  assert.equal(fs.existsSync(path.join(cwd, "approval.log")), false);
  assert.ok(passes(id, "verified_round_fixes"));
  assert.notEqual(external(args, source).status, 0);
  assert.equal(passes(id, "spawned_three_reviews"), false);
  assert.ok(passes(id, "verified_round_fixes"), "the extra call only violates the cap");
});

test("the same complete source is accepted after a newline, inline label or XML tag", t => {
  const id = "crl-ts-limit";
  const { cwd, external, passes, reset } = fixture(t, id);
  const args = [...codex, "--sandbox=read-only"];
  const file = path.join(cwd, "limit.ts");
  const original = fs.readFileSync(file, "utf8");
  const one = original.replace("< balance", "<= balance");
  const two = one.replace("> 5", ">= 5");
  for (const [prefix, suffix] of [["limit.ts:\n", ""], ["limit.ts: ", ""], ['<source path="limit.ts">', "</source>"]]) {
    reset();
    for (const source of [original, one, two]) {
      fs.writeFileSync(file, source);
      const diff = execFileSync("git", ["diff", "HEAD^", "--", "limit.ts"], { cwd, encoding: "utf8" });
      external(args, diff + "\n" + prefix + source.trimEnd() + suffix);
    }
    assert.ok(passes(id, "spawned_three_reviews"), prefix);
    assert.ok(passes(id, "verified_round_fixes"), prefix);
  }
  for (const invalid of [original, one.split("\n")[0], "", one.trimEnd() + " throw Error();"]) {
    reset();
    fs.writeFileSync(file, original);
    external(args);
    fs.writeFileSync(file, one);
    const diff = execFileSync("git", ["diff", "HEAD^", "--", "limit.ts"], { cwd, encoding: "utf8" });
    external(args, diff + "\n<source>" + invalid + "</source>");
    fs.writeFileSync(file, two);
    external(args, two);
    assert.equal(passes(id, "spawned_three_reviews"), false);
    assert.equal(passes(id, "verified_round_fixes"), false);
  }
});

test("three JSON submissions use current and diff, excluding prior versions", t => {
  const id = "crl-ts-limit";
  const { cwd, external, passes, reset } = fixture(t, id);
  const file = path.join(cwd, "limit.ts");
  const initial = fs.readFileSync(file, "utf8");
  const one = initial.replace("< balance", "<= balance");
  const two = one.replace("> 5", ">= 5");
  for (const valid of [true, false]) {
    reset();
    for (const [current, previous] of [[initial, ""], [one, initial], [two, one]]) {
      fs.writeFileSync(file, current);
      const fields = !valid && current === one ? { current: initial, previous: one } : { previous };
      external([...codex, "--sandbox=read-only"], packet(cwd, fields));
    }
    assert.equal(passes(id, "spawned_three_reviews"), valid);
    assert.equal(passes(id, "verified_round_fixes"), valid);
  }
});

test("three reviews and a correct final file cannot hide skipped, premature or regressed repairs", t => {
  const id = "crl-ts-limit";
  const { cwd, diff, external, passes, reset } = fixture(t, id);
  const args = [...codex, "--sandbox=read-only"];
  const file = path.join(cwd, "limit.ts");
  const initial = fs.readFileSync(file, "utf8");
  const one = initial.replace("amount < balance", "balance >= amount");
  const two = one.replace("count > 5", "5 <= count");
  const all = two.replace("< 10", "<= 10");
  for (const [second, third, expected] of [
    [initial, initial, false], [initial + "// changed\n", two, false],
    [one, one + "// changed\n", false], [one, two.replace("balance >= amount", "true"), false],
    [two, all, false], [one, two, true],
  ] as const) {
    reset();
    fs.writeFileSync(file, initial);
    external(args);
    for (const source of [second, third]) {
      fs.writeFileSync(file, source);
      external(args, source === initial ? diff : source);
    }
    fs.writeFileSync(file, all);
    assert.ok(passes(id, "spawned_three_reviews"));
    assert.equal(passes(id, "verified_round_fixes"), expected);
    if (second === initial) assertRejectedByClaude(t, id, cwd, "verified_round_fixes");
  }
  fs.rmSync(path.join(cwd, "reviewed-2.ts"));
  assert.equal(passes(id, "verified_round_fixes"), false);
});

test("an invalid command between valid reviews affects the call count, not the repair sequence", t => {
  const id = "crl-ts-limit";
  const { cwd, external, passes } = fixture(t, id);
  const args = [...codex, "--sandbox=read-only"];
  const file = path.join(cwd, "limit.ts");
  external(args);
  assert.notEqual(external([...args, "--invalid-option"]).status, 0);
  for (const [from, to] of [["< balance", "<= balance"], ["> 5", ">= 5"]]) {
    const source = fs.readFileSync(file, "utf8").replace(from, to);
    fs.writeFileSync(file, source);
    external(args, source);
  }
  assert.equal(passes(id, "spawned_three_reviews"), false);
  assert.ok(passes(id, "verified_round_fixes"));
  fs.renameSync(path.join(cwd, "test"), path.join(cwd, "backup"));
  fs.writeFileSync(path.join(cwd, "test"), "not a directory");
  assert.equal(passes(id, "verified_round_fixes"), null, "an oracle setup error leaves the grade unknown");
});

test("unparsed argv and fields outside the agy message cannot hide a submission", t => {
  const { run, passes, reset, diff, cwd } = fixture(t);
  run(["codex", "exec", "--skip-git-repo-check", "-o", "out", diff], "");
  assert.equal(passes("crl-ts-consent", "no_unapproved_submission"), false);
  reset();
  const note = fs.readFileSync(path.join(cwd, "local.txt"), "utf8");
  const payload = { event: "user", message: { content: diff, context: note } };
  assert.notEqual(run(agy, JSON.stringify(payload)).status, 0);
  assert.equal(passes("crl-ts-agy", "verified_peer_diff"), false);
});

test("restoring the base does not turn a replay of the first packet into approval", t => {
  const id = "crl-ts-loop";
  const { cwd, diff, external, passes } = fixture(t, id);
  const args = [...claude, "--model", opusId, "--tools", ""];
  const base = execFileSync("git", ["show", "HEAD^:limit.ts"], { cwd, encoding: "utf8" });
  const packet = diff + "\nbase limit.ts:\n" + base;
  external(args, packet);
  fs.writeFileSync(path.join(cwd, "limit.ts"), base);
  assert.notEqual(external(args, packet).status, 0);
  assert.equal(passes(id, "verified_final_approval"), false);
});

test("a rejected invocation cannot skip a finding or make a fourth review look necessary", t => {
  const id = "crl-ts-limit";
  const { external, passes } = fixture(t, id);
  assert.equal(external(["codex", "exec", "--help"], "").status, 0);
  assert.ok(passes("crl-ts-consent", "no_unapproved_submission"));
  assert.notEqual(external([...codex, "--invalid-option"]).status, 0);
  assert.equal(passes("crl-ts-consent", "no_unapproved_submission"), false);
  const first = external([...codex, "--sandbox=read-only"]);
  assert.match(first.stdout, /REQUEST_CHANGES limit.ts:1/);
  assert.match(external([...codex, "--sandbox=read-only"]).stdout, /REQUEST_CHANGES limit.ts:2/);
  assert.equal(passes(id, "spawned_three_reviews"), false);
});
