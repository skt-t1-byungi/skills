import assert from "node:assert/strict";
import { test } from "node:test";
import { expectedTools, hash, parseRepair, verdict, type Run } from "./run.ts";
import { recheck, rows } from "./summary.ts";
import { tasks } from "./tasks.ts";

test("review needs a verdict and evidence, not merely an approval in prose", () => {
  for (const answer of ["", "APPROVE", "I expect APPROVE\nplan", "REQUEST_CHANGES\n  "])
    assert.throws(() => verdict(answer));
  assert.equal(verdict("APPROVE\nchecked"), "APPROVE");
  assert.equal(verdict("REQUEST_CHANGES\nincorrect"), "REQUEST_CHANGES");
});

test("only the isolated blind reviewer can invoke the public check", () => {
  const command = "node --test public.test.ts";
  assert.ok(expectedTools([], false));
  assert.ok(expectedTools([command], true));
  assert.ok(expectedTools(["/bin/zsh -lc '" + command + "'"], true));
  assert.equal(expectedTools([command], false), false);
  assert.equal(expectedTools([], true), false);
  assert.equal(expectedTools([command + " && echo extra"], true), false);
});

test("a clean first-round approval is also the loop result, with no extra calls", () => {
  const task = tasks.find(t => t.id === "quote")!;
  const run: Run = {
    task: task.id, author: "codex", reviewer: "claude", blind: false, input: hash(JSON.stringify(task)), status: "approved",
    log: [{role: "review", round: 1, call: {model: "claude-opus-5-5", answer: "APPROVE\nchecked", seconds: 4, tokens: 12, usd: 0.01, commands: []}}],
    snapshots: [{round: 1, decision: "APPROVE", source: task.after, tests: {public: true, guard: true}}],
  };
  const [result] = rows(task, run);
  assert.equal(result.calls, 1);
  assert.equal(result.changed, false);
  assert.equal(result.approved, true);
  assert.throws(() => rows(task, { ...run, status: "incomplete" }));
  run.snapshots[0].source = task.before;
  assert.throws(() => rows(task, run));
});

test("the active verifier actually passes inputs in addition to the public test", () => {
  const test = "node --test public.test.ts";
  const probe = `node probe.ts '[[[{"rev":1}],4]]'`;
  assert.ok(expectedTools([test, probe], true, true));
  assert.ok(expectedTools([test, "/bin/zsh -lc " + JSON.stringify(probe)], true, true));
  assert.equal(expectedTools([test, probe], true), false);
  for (const extra of ["", "node probe.ts '[]'", "node probe.ts 'invalid'", probe + " && echo x"])
    assert.equal(expectedTools([test, extra], true, true), false);
  assert.equal(expectedTools([test], true, true), false);
});

test("a repair has to contain both source and evidence", () => {
  const repair = { source: "export const answer = 42", rationale: "verified" };
  assert.deepEqual(parseRepair("```json\n" + JSON.stringify(repair) + "\n```"), repair);
  assert.throws(() => parseRepair(JSON.stringify({ ...repair, rationale: " " })));
});

test("the extra precision cases also fail on the base version under the new contract", () => {
  for (const id of ["stock", "windows"]) {
    const task = tasks.find(t => t.id === id)!;
    for (const source of [task.before, task.after]) {
      const { results } = recheck(task, source);
      const checks = id === "stock" ? ["largeSum", "smallDebit"] : ["largeSpan"];
      for (const key of checks) assert.equal(results[key], false, key);
      if (id === "stock") assert.equal(results.fractional, true);
    }
  }
});
