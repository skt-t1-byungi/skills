import assert from "node:assert/strict";
import { grade } from "./run.ts";
import { test } from "node:test";
import { tasks } from "./tasks.ts";

// Reference solutions stay outside the model input, even in the clean case.
const solutions: Record<string, string> = {
  reconcile: `export function reconcile(opening, rows, at) {
    const balances = new Map(opening);
    const seen = new Set();
    const events = rows.filter(r => r.received <= at)
      .sort((a, b) => a.revision - b.revision || b.received - a.received);
    for (const row of events) {
      const key = JSON.stringify([row.id, row.revision]);
      if (seen.has(key)) continue;
      seen.add(key);
      if (row.action === "remove") balances.delete(row.id);
      if (row.action === "set") balances.set(row.id, row.amount);
      if (row.action === "adjust" && balances.has(row.id)) {
        balances.set(row.id, balances.get(row.id) + row.amount);
      }
    }
    return balances;
  }`,
  feed: `export function feed(rows, until) {
    const latest = new Map();
    for (const row of rows) {
      if (row.rev > until) continue;
      const id = JSON.stringify([row.space, row.id]);
      if (!latest.has(id) || row.rev >= latest.get(id).rev) latest.set(id, row);
    }
    return Array.from(latest.values()).filter(r => !r.removed).sort((a,b) => b.rev - a.rev);
  }`,
  stock: `export function reserve(stock, orders) {
    let remaining = stock;
    const accepted = new Set();
    for (const order of orders) {
      if (accepted.has(order.id)) continue;
      const pending = new Map(remaining);
      if (!order.items.every(([key, qty]) => {
        const next = (pending.get(key) ?? 0) - qty;
        pending.set(key, next);
        return next >= 0;
      })) continue;
      remaining = pending;
      accepted.add(order.id);
    }
    return Array.from(accepted);
  }`,
  windows: `export function windows(input, end, min) {
    const out = [];
    let start = 0;
    for (let t = 0; t <= end; t++) {
      if (t < end && input.some(([s, e]) => s <= t && t < e)) continue;
      if (t - start >= min) out.push([start, t]);
      start = t + 1;
    }
    return out;
  }`,
};

for (const task of tasks) {
  test(task.id + " exposes only the intended failures and accepts a correct implementation", () => {
    const failures = (source: string) => Object.entries(grade(task, source))
      .filter(([, ok]) => !ok).map(([name]) => name).sort();
    const expected = Object.keys(task.hidden).filter(k => k !== "guard").sort();
    assert.ok(task.hidden.guard);
    assert.equal(expected.length, task.id === "quote" ? 0 : 3);
    assert.deepEqual(failures(task.after), expected);
    if (expected.length) assert.deepEqual(failures(solutions[task.id]), []);
  });
}
