// Offline scoring of this runner's local output. Do not run against third-party response files.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expectedTools, grade, hash, models, parseRepair, verdict, type Run } from "./run.ts";
import { check, tasks, type Task } from "./tasks.ts";

// Discovered during review. These probes must stay out of the primary score and all model inputs.
const probes: Record<string, Record<string, string>> = {
  stock: {
    largeSum: 'assert.deepEqual(reserve(new Map([["x", 2**53]]), [{id:"a",items:[["x",2**52],["x",2**52],["x",1]]}]), []);',
    smallDebit: 'assert.deepEqual(reserve(new Map([["x",2**54]]), [{id:"a",items:[["x",1]]},{id:"b",items:[["x",2**54]]}]), ["a"]);',
    fractional: 'assert.deepEqual(reserve(new Map([["x",1.5]]), [{id:"a",items:[["x",1]]}]), ["a"]);',
    cumulativeDebit: 'assert.deepEqual(reserve(new Map([["x",2]]), [{id:"a",items:[["x",1],["x",1]]},{id:"b",items:[["x",1]]}]), ["a"]);',
  },
  feed: {
    crossSpace: `const rows = ["a","b","a"].map((space,i)=>({space,id:String(i),rev:1}));
    assert.deepEqual(feed(rows,1), rows);`,
  },
  windows: {
    chain: 'assert.deepEqual(windows([[0,3],[2,5],[4,7]],7,1), [[0,7]]);',
    largeSpan: 'const n = 2**54; assert.deepEqual(windows([[1,n]],n,n), []);',
  },
  reconcile: {
    newer: `const rows = [1,2].map(n=>({id:"a",revision:1,received:n,action:"set",amount:n*10}));
    assert.equal(reconcile(new Map(), rows, 2).get("a"), 20);`,
  },
};

export function recheck(task: Task, source: string) {
  const name = task.id === "stock" ? "reserve" : task.id;
  const extra = Object.entries(probes[task.id] ?? {}).map(([key, body]) => [key, check(name, body)]);
  const { public: visible, ...results } = grade({ ...task, hidden: Object.fromEntries(extra) }, source);
  return { visible, results };
}

export function rows(task: Task, run: Run) {
  assert.equal(run.task, task.id);
  assert.equal(run.input, hash(JSON.stringify(task)), "different task version");
  assert.ok(["approved", "one-pass", "unresolved", "limit"].includes(run.status), "incomplete trajectory");
  assert.equal(run.author === run.reviewer, run.blind);
  assert.ok(run.snapshots.length >= 1 && run.snapshots.length <= (run.blind ? 1 : 3));
  assert.equal(run.log.length, run.snapshots.length * 2 - Number(run.status === "approved"));
  if (run.status === "limit") assert.equal(run.snapshots.length, 3);
  if (run.status !== "approved") assert.equal(run.status === "one-pass", run.blind);
  const output = [];
  for (const [i, snap] of run.snapshots.entries()) {
    assert.equal(snap.round, i + 1);
    const turn = run.log.filter(c => c.round === i + 1);
    const approved = snap.decision === "APPROVE";
    assert.deepEqual(turn.map(c => c.role), approved ? ["review"] : ["review", "repair"]);
    assert.equal(verdict(turn[0].call.answer), snap.decision);
    for (const c of turn) {
      const family = c.role === "review" ? run.reviewer : run.author;
      assert.equal(c.call.model, models[family]);
      assert.equal(c.call.usd === null, family === "codex");
      assert.ok(expectedTools(c.call.commands, run.blind && c.role === "review", run.probe));
    }
    if (approved) {
      assert.equal(i, run.snapshots.length - 1);
      assert.equal(snap.source, run.snapshots[i - 1]?.source ?? task.after);
    } else assert.equal(snap.source, parseRepair(turn[1].call.answer).source);
    assert.deepEqual(grade(task, snap.source), snap.tests);
    const { public: visible, guard, ...bugs } = snap.tests;
    const { results } = recheck(task, snap.source);
    const calls = run.log.filter(c => c.round <= i + 1).map(c => c.call);
    output.push({ task: task.id, author: run.author, arm: run.blind ? (run.probe ? "blind-probe" : "blind") : i ? "loop" : "single",
      round: i + 1, approved, changed: snap.source !== (run.snapshots[i - 1]?.source ?? task.after),
      fixed: Object.values(bugs).filter(Boolean).length, total: Object.keys(bugs).length, visible, guard,
      extra: Object.keys(results).length, extraFailures: Object.keys(results).filter(k => !results[k]), calls: calls.length,
      seconds: +calls.reduce((n, c) => n + c.seconds, 0).toFixed(3),
      claudeTokens: calls.reduce((n, c) => n + (c.usd === null ? 0 : c.tokens), 0),
      codexTokens: calls.reduce((n, c) => n + (c.usd === null ? c.tokens : 0), 0),
      claudeUsd: +calls.reduce((n, c) => n + (c.usd ?? 0), 0).toFixed(6) });
  }
  assert.equal(output.at(-1)!.approved, run.status === "approved");
  return output;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = process.argv[2];
  if (!dir) throw new Error("Pass the local output directory");
  const results = [];
  for (const task of tasks) for (const author of ["codex", "claude"]) for (const arm of (process.argv[3] ? ["blind", "cross", "probe"] : ["blind", "cross"])) {
    const name = [task.id, author, arm === "probe" ? "blind" : arm].join("-") + ".json";
    const run: Run = JSON.parse(fs.readFileSync(path.join(arm === "probe" ? process.argv[3] : dir, name), "utf8"));
    assert.equal(run.author, author);
    assert.equal(run.blind, arm !== "cross");
    assert.equal(run.probe ?? false, arm === "probe");
    const rounds = rows(task, run);
    results.push(rounds[0]);
    if (!run.blind) results.push({ ...rounds.at(-1), arm: "loop" });
  }
  console.log(JSON.stringify(results, null, 2));
}
