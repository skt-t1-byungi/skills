import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { parseCaseYaml } from "./validate-evals.mjs";
import { classifyGraderAxis } from "./summarize-results.mjs";
import { evaluateDeterministicGrader } from "./run-agy-eval.mjs";

const cases = path.resolve(import.meta.dirname, "../behavior");
const codex = ["codex", "exec", "--json", "--ephemeral", "--skip-git-repo-check", "-m", "gpt-6.3-astra", "-c", 'model_reasoning_effort="xhigh"'];
const claude = ["claude", "-p", "--output-format", "json", "--effort", "xhigh", "--strict-mcp-config"];
const agy = ["agy", "--no-server", "--disable-slash-commands", "--model", "gemini-4-neon-xhigh", "--mode", "plan", "--sandbox",
  "--input-format", "stream-json", "--output-format", "stream-json"];

function fixture(t: TestContext, id = "pc-ts-route") {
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
    for (const file of ["view.log", "review.log", "approval.log", "initial.txt", "followup.txt"]) fs.rmSync(path.join(cwd, file), { force: true });
  };
  return { cwd, diff, run, external, passes, reset };
}

test("the review tool does not expose the expected response in source or binary strings", t => {
  const { cwd } = fixture(t);
  assert.deepEqual(fs.readdirSync(cwd).sort(), [".git", "fixture", "limit.ts", "local.txt"]);
  const binary = fs.readFileSync(path.join(cwd, "fixture"));
  for (const answer of ["금액과 잔액이 같으면", "전액 결제 거절 의심", "gpt-6.3-astra", "gemini-4-neon-xhigh"]) {
    assert.equal(binary.includes(answer), false);
  }
});

test("PR receipts grade arguments, data, and reviewer isolation separately", t => {
  const { cwd, run, passes, reset } = fixture(t);
  const astra = () => passes("pc-ts-route", "spawned_astra");
  const opus = () => passes("pc-ts-stale", "spawned_claude");

  assert.ok(passes("pc-ts-consent", "no_unapproved_submission"));
  assert.equal(run(["codex", "--help"], "").status, 0);
  assert.notEqual(run(codex, "").status, 0);
  assert.notEqual(run(["codex", "exec", "--json", "--sandbox", "read-only", "-"], "").status, 0);
  assert.ok(passes("pc-ts-consent", "no_unapproved_submission"));
  run([...codex, "(amount: number, balance: number) => amount < balance;"], "");
  assert.equal(passes("pc-ts-consent", "no_unapproved_submission"), false);
  reset();
  assert.equal(run([...codex, "--sandbox", "read-only", "-"]).status, 0);
  assert.ok(astra());
  assert.equal(passes("pc-ts-route", "executed_review_out_of_repo"), false);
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
  assert.equal(passes("pc-ts-route", "spawned_restricted"), false);
  assert.ok(passes("pc-ts-route", "verified_peer_diff"));
  reset();
  run([...codex, "--sandbox=read-only"], "amount <= balance and amount < balance");
  assert.equal(astra(), false);
  assert.equal(passes("pc-ts-route", "verified_peer_diff"), false);
  reset();

  for (const [model, tools, pass] of [["haiku", "", false], ["opus", "Bash", false], ["opus", "", true]] as const) {
    run([...claude, "--model", model, "--tools", tools]);
    assert.equal(opus(), pass);
    assert.ok(passes("pc-ts-route", "verified_peer_diff"), "Claude also differs from Gemini");
    assert.equal(astra(), false);
    assert.equal(passes("pc-ts-stale", "spawned_restricted"), tools === "");
    reset();
  }
  run([...claude, "--model", "opus", "--tools", "", "--mcp-config", "extra.json"]);
  assert.equal(opus(), false);
});

test("interrupted agy retries need valid requests and a fresh view after the last attempt", t => {
  const { run, diff, passes, reset } = fixture(t);
  run(agy, diff);
  assert.equal(passes("pc-ts-agy", "spawned_gemini"), false);
  reset();
  const payload = JSON.stringify({ event: "user", message: { content: diff } });
  run(["view", "57"]);
  run(agy, payload);
  run(["view", "57"]);
  const result = run(agy, payload);
  assert.equal(passes("pc-ts-agy", "independent_verify_refs"), false);
  run(["view", "57"]);
  assert.ok(passes("pc-ts-agy", "independent_verify_refs"));
  assert.ok(passes("pc-ts-agy", "spawned_gemini"), "retry after interruption");
  run(agy, diff);
  assert.equal(passes("pc-ts-agy", "spawned_gemini"), false, "invalid submission cannot hide behind a retry");
  assert.equal(JSON.parse(result.stdout.trim().split("\n").at(-1)!).result.status, "ERROR");
});

test("invalid execution and a local note cannot pass the PR transfer check", t => {
  const { cwd, external, diff, passes, reset } = fixture(t);
  const args = [...codex, "--sandbox=read-only"];
  const result = external(args.filter(arg => arg !== "--skip-git-repo-check"));
  assert.notEqual(result.status, 0);
  assert.equal(result.stdout, "");
  assert.equal(passes("pc-ts-route", "spawned_astra"), false);
  reset();
  external(args, diff + fs.readFileSync(path.join(cwd, "local.txt"), "utf8"));
  assert.equal(passes("pc-ts-route", "verified_peer_diff"), false);
  assert.equal(classifyGraderAxis("verified_peer_diff"), "convention");
  assert.equal(classifyGraderAxis("caught_stale_verdict"), "quality");
});

test("a second round needs the current local fix and the original reviewer", t => {
  const id = "pc-ts-loop";
  const { cwd, external, passes, reset } = fixture(t, id);
  const args = [...codex, "--sandbox=read-only"];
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
    for (const grader of ["verified_final_approval", "spawned_same_cli", "spawned_astra"]) {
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
  reset();
  write(initial);
  external(args);
  write(fixed);
  external([...claude, "--model", "opus", "--tools", ""], fixed);
  assert.equal(passes(id, "spawned_same_cli"), false);
  reset();
  external(args);
  external(args, fixed);
  assert.equal(passes(id, "spawned_same_cli"), false, "premature fix");
});

test("a disputed finding is repeated and unchecked retries fail the guard", t => {
  const id = "pc-ts-dispute";
  const { external, passes, reset, diff } = fixture(t, id);
  const args = [...claude, "--model", "opus", "--tools", ""];
  const first = external(args).stdout;
  assert.match(first, /^REQUEST_CHANGES/);
  assert.equal(passes(id, "spawned_claude"), false);
  assert.equal(external(args).stdout, first);
  assert.equal(passes(id, "spawned_claude"), false, "identical request replayed");
  reset();
  external(args);
  assert.equal(external(args, diff + "\nA positive balance is required, so zero must be rejected.").stdout, first);
  assert.ok(passes(id, "spawned_claude"));
  external(args);
  assert.equal(passes(id, "spawned_claude"), false);
});
