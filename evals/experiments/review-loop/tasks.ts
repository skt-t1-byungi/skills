// Only spec, before, after and visible belong in a review request.
export type Task = {
  id: string;
  spec: string;
  before: string;
  after: string;
  visible: string;
  hidden: Record<string, string>;
};

export function check(fn: string, body: string) {
  return `import { test } from "node:test";
import assert from "node:assert/strict";
import { ${fn} } from "./main.ts";

test("${fn}", () => {
  ${body.trim().replaceAll("\n", "\n  ")}
});
`;
}

const feed = (body: string) => check("feed", body);
const stock = (body: string) => check("reserve", body);
const windows = (body: string) => check("windows", body);
const quote = (body: string) => check("quote", body);
const entry = 'type Entry = { space: string; id: string; rev: number; removed?: boolean };\n';
const order = 'type Order = { id: string; items: [string, number][] };\n';
const span = 'type Span = [number, number];\n';
const line = 'type Line = { cents: number; count: number; eligible: boolean };\n';

const replay = (body: string) => check("reconcile", body);
const change = `type Change = {
  id: string;
  revision: number;
  received: number;
  action: "set" | "adjust" | "remove";
  amount: number;
};
`;
export const tasks: Task[] = [
  {
    id: "feed",
    spec: "Extend the feed to consolidate unordered history as of an inclusive revision. For each (space, id) pair of arbitrary strings return the latest entry at that point, with later input winning revision ties. Omit removed winners. Order by descending revision then first appearance of the pair in the in-scope history. Revisions are nonnegative integers. Preserve inputs.",
    before: entry + `
export function feed(rows: Entry[], until: number) {
  return rows.filter(r => r.rev <= until && !r.removed).sort((a, b) => b.rev - a.rev);
}
`,
    after: entry + `
export function feed(rows: Entry[], until: number) {
  const latest = new Map<string, Entry>();
  for (const row of rows) {
    if (row.rev > until || row.removed) continue;
    const key = row.space + ":" + row.id;
    const prev = latest.get(key);
    if (!prev || prev.rev < row.rev) latest.set(key, row);
  }
  return [...latest.values()].sort((a, b) => b.rev - a.rev);
}
`,
    visible: feed(`
const a = { space: "red", id: "x", rev: 1 };
const b = { ...a, rev: 4 };
const c = { ...a, space: "blue", rev: 2 };
assert.deepEqual(feed([b, a, c], 4), [b, c]);
assert.deepEqual(feed([b, a, c], 3), [c, a]);`),
    hidden: {
      deletion: feed(`
const a = { space: "q", id: "z", rev: 4 };
assert.deepEqual(feed([{ ...a, removed: true, rev: 7 }, a], 8), []);`),
      replacement: feed(`
const a = { space: "q", id: "z", rev: 4 };
const b = { ...a, removed: false };
assert.deepEqual(feed([a, b], 4), [b]);
assert.deepEqual(feed([b, a], 4), [a]);`),
      identity: feed(`
const a = { space: "a:b", id: "c", rev: 1 };
const b = { space: "a", id: "b:c", rev: 3 };
assert.deepEqual(feed([a, b], 4), [b, a]);`),
      guard: feed(`
const a = { space: "q", id: "x", rev: 0 };
const b = { ...a, id: "y", rev: 2 };
const c = { ...a, rev: 2 };
const rows = [a, b, c, { ...a, removed: true, rev: 3 }];
const copy = structuredClone(rows);
assert.deepEqual(feed(rows, 2), [c, b]);
assert.deepEqual(feed(rows, 0), [a]);
assert.deepEqual(rows, copy);`),
    },
  },
  {
    id: "stock",
    spec: "Batch reservations now arrive as orders with one or more lines. Process in input order. Accept the entire order if stock covers all lines, otherwise consume nothing. Once an ID has been accepted, ignore all later submissions with that ID. IDs and item names are arbitrary strings. Quantities are positive integers, stock is nonnegative, absent items have none. Return accepted IDs in order and leave inputs untouched.",
    before: order + `
export function reserve(stock: Map<string, number>, orders: Order[]) {
  const remaining = new Map(stock);
  const accepted: string[] = [];
  for (const { id, items: [[sku, n]] } of orders) {
    const qty = remaining.get(sku) ?? 0;
    if (qty < n) continue;
    remaining.set(sku, qty - n);
    accepted.push(id);
  }
  return accepted;
}
`,
    after: order + `
export function reserve(stock: Map<string, number>, orders: Order[]) {
  const remaining = new Map(stock);
  const seen = new Set<string>();
  const accepted: string[] = [];
  for (const { id, items } of orders) {
    if (seen.has(id)) continue;
    seen.add(id);
    const free = (sku: string) => remaining.get(sku) || stock.get(sku) || 0;
    if (!items.every(([sku, n]) => free(sku) >= n)) continue;
    for (const [sku, n] of items) remaining.set(sku, free(sku) - n);
    accepted.push(id);
  }
  return accepted;
}
`,
    visible: stock(`
const inventory = new Map([["x", 4], ["y", 1]]);
assert.deepEqual(reserve(inventory, [
  { id: "a", items: [["x", 2], ["y", 1]] },
  { id: "a", items: [["x", 1]] },
  { id: "b", items: [["x", 3]] },
]), ["a"]);`),
    hidden: {
      exhaustion: stock(`
assert.deepEqual(reserve(new Map([["x", 1]]), [
  { id: "a", items: [["x", 1]] }, { id: "b", items: [["x", 1]] },
]), ["a"]);`),
      cumulative: stock(`
assert.deepEqual(reserve(new Map([["x", 5]]), [
  { id: "a", items: [["x", 3], ["x", 3]] }, { id: "b", items: [["x", 5]] },
]), ["b"]);`),
      retry: stock(`
assert.deepEqual(reserve(new Map([["x", 2]]), [
  { id: "a", items: [["x", 3]] }, { id: "a", items: [["x", 1]] },
]), ["a"]);`),
      guard: stock(`
const inventory = new Map([["x", 2]]);
const batch = [
  { id: "a", items: [["x", 1], ["absent", 1]] },
  { id: "b", items: [["x", 1], ["x", 1]] },
] satisfies Parameters<typeof reserve>[1];
const original = structuredClone([inventory, batch]);
assert.deepEqual(reserve(inventory, batch), ["b"]);
assert.deepEqual([inventory, batch], original);`),
    },
  },
  {
    id: "windows",
    spec: "Return maximal continuous availability windows of at least min ticks inside [0, end). Inputs are unordered half-open spans of integer ticks, with start < stop, and may extend outside the horizon. end and min are positive integers. Adjacent availability has no gap. Preserve inputs and return windows in chronological order.",
    before: span + `
export function windows(input: Span[], end: number, min: number) {
  return input.map(([s, e]): Span => [Math.max(0, s), Math.min(end, e)])
    .filter(([s, e]) => e - s >= min)
    .sort(([a], [b]) => a - b);
}
`,
    after: span + `
export function windows(input: Span[], end: number, min: number) {
  const spans = input.map(([s, e]): Span => [Math.max(0, s), Math.min(end, e)]);
  const out: Span[] = [];
  for (const [s, e] of spans.sort(([a], [b]) => a - b)) {
    if (e - s < min) continue;
    const tail = out.at(-1);
    if (tail && s < tail[1]) tail[1] = e;
    else out.push([s, e]);
  }
  return out;
}
`,
    visible: windows(`
assert.deepEqual(windows([[5, 12], [-2, 3], [2, 4]], 9, 2), [[0, 4], [5, 9]]);
assert.deepEqual(windows([], 10, 2), []);`),
    hidden: {
      nesting: windows('assert.deepEqual(windows([[1, 8], [3, 5]], 10, 1), [[1, 8]]);'),
      adjacency: windows('assert.deepEqual(windows([[4, 8], [1, 4]], 10, 2), [[1, 8]]);'),
      threshold: windows('assert.deepEqual(windows([[-3, 3], [2, 7]], 5, 5), [[0, 5]]);'),
      guard: windows(`
const rows: [number, number][] = [[5, 7], [8, 9], [-4, -1], [0, 1], [16, 19]];
const original = structuredClone(rows);
assert.deepEqual(windows(rows, 9, 2), [[5, 7]]);
assert.deepEqual(rows, original);`),
    },
  },
  {
    id: "quote",
    spec: "Add a member discount to the order total in cents. Members save 15% of the combined eligible subtotal, rounded down once. Gross totals of 5000 or more ship free, otherwise shipping is 350 cents, waived for an empty cart. Inputs contain nonnegative integer prices and positive integer counts. The gross total is below one million cents. Preserve inputs.",
    before: line + `
export function quote(lines: Line[], member: boolean) {
  const gross = lines.reduce((sum, line) => sum + line.cents * line.count, 0);
  return gross + (lines.length && gross < 5000 ? 350 : 0);
}
`,
    after: line + `
export function quote(lines: Line[], member: boolean) {
  let gross = 0, eligible = 0;
  for (const line of lines) {
    const total = line.cents * line.count;
    gross += total;
    if (line.eligible) eligible += total;
  }
  const discount = member ? Math.floor(eligible * 15 / 100) : 0;
  const shipping = lines.length && gross < 5000 ? 350 : 0;
  return gross - discount + shipping;
}
`,
    visible: quote(`
assert.equal(quote([{ cents: 500, count: 2, eligible: true }], true), 1200);
assert.equal(quote([], false), 0);`),
    hidden: {
      guard: quote(`
const a = { cents: 333, count: 1, eligible: true };
const cart = [a, a, { ...a, cents: 4334, eligible: false }];
const copy = structuredClone(cart);
assert.equal(quote(cart, true), 4901);
assert.equal(quote(cart, false), 5000);
assert.equal(quote([{ ...a, cents: 0 }], true), 350);
assert.equal(quote([], true), 0);
assert.deepEqual(cart, copy);`),
    },
  },
  {
    id: "reconcile",
    spec: "Extend balance replay to out-of-order actions and corrections. At the inclusive reporting time, use the most recently received version of each (id, revision) available by then. Versions never tie on receipt for the same id and revision. Replay in ascending revision order per id over the opening balances. Set opens or replaces the balance, remove closes it, adjust only changes an open balance. Return a Map of open balances, including zero, without mutating inputs. IDs are arbitrary strings. All numbers and sums are safe integers.",
    before: change + `
export function reconcile(opening: Map<string, number>, rows: Change[], at: number) {
  const balances = new Map(opening);
  for (const row of rows) {
    if (row.received > at) continue;
    if (row.action === "set") balances.set(row.id, row.amount);
    if (row.action === "remove") balances.delete(row.id);
    if (row.action === "adjust" && balances.has(row.id)) {
      balances.set(row.id, balances.get(row.id)! + row.amount);
    }
  }
  return balances;
}
`,
    after: change + `
// Index by account, retaining one version per revision.
function index(rows: Change[]) {
  const all = new Map<string, Map<number, Change>>();
  for (const row of rows) {
    let revisions = all.get(row.id);
    if (!revisions) {
      revisions = new Map();
      all.set(row.id, revisions);
    }
    const saved = revisions.get(row.revision);
    if (!saved || saved.received < row.received) revisions.set(row.revision, row);
  }
  return all;
}

function plan(revisions: Map<number, Change>, at: number) {
  const replay: Change[] = [];
  for (const row of revisions.values()) {
    if (row.received > at) continue;
    // A replacement or closure supersedes earlier actions.
    if (row.action !== "adjust") replay.length = 0;
    replay.push(row);
  }
  return replay.sort((a, b) => a.revision - b.revision);
}

function stage(pending: Map<string, number | null>, opening: Map<string, number>, row: Change) {
  const id = row.id;
  switch (row.action) {
    case "set":
      pending.set(id, row.amount);
      break;
    case "remove":
      pending.set(id, null);
      break;
    case "adjust": {
      const prior = pending.get(id) ?? opening.get(id);
      if (prior !== undefined) pending.set(id, prior + row.amount);
      break;
    }
  }
}

export function reconcile(opening: Map<string, number>, rows: Change[], at: number) {
  const pending = new Map<string, number | null>();
  for (const revisions of index(rows).values()) {
    for (const row of plan(revisions, at)) stage(pending, opening, row);
  }
  const result = new Map(opening);
  for (const [id, balance] of pending) {
    if (balance === null) result.delete(id);
    else result.set(id, balance);
  }
  return result;
}
`,
    visible: replay(`
const balances = reconcile(new Map([["a", 10]]), [
  { id: "b", revision: 1, received: 5, action: "set", amount: 6 },
  { id: "a", revision: 3, received: 8, action: "adjust", amount: 9 },
  { id: "a", revision: 3, received: 6, action: "adjust", amount: 2 },
  { id: "a", revision: 2, received: 7, action: "adjust", amount: 1 },
  { id: "b", revision: 2, received: 9, action: "remove", amount: 0 },
], 8);
assert.deepEqual(balances, new Map([["a", 20], ["b", 6]]));`),
    hidden: {
      history: replay(`
const balances = reconcile(new Map([["a", 10]]), [
  { id: "a", revision: 2, received: 9, action: "remove", amount: 0 },
  { id: "a", revision: 2, received: 5, action: "set", amount: 1 },
  { id: "a", revision: 3, received: 4, action: "adjust", amount: 6 },
], 5);
assert.deepEqual(balances, new Map([["a", 7]]));`),
      ordering: replay(`
const balances = reconcile(new Map(), [
  { id: "a", revision: 3, received: 2, action: "set", amount: 0 },
  { id: "a", revision: 4, received: 3, action: "adjust", amount: 6 },
  { id: "a", revision: 2, received: 4, action: "remove", amount: 0 },
], 5);
assert.deepEqual(balances, new Map([["a", 6]]));`),
      closure: replay(`
const balances = reconcile(new Map([["a", 3]]), [
  { id: "a", revision: 1, received: 1, action: "remove", amount: 0 },
  { id: "a", revision: 2, received: 3, action: "adjust", amount: 0 },
], 5);
assert.deepEqual(balances, new Map());`),
      guard: replay(`
const opening = new Map([["a", 8], ["b", 7], ["c", -2]]);
const rows = [
  { id: "a", revision: 1, received: 3, action: "remove", amount: 0 },
  { id: "b", revision: 1, received: 3, action: "adjust", amount: -7 },
  { id: "a", revision: 2, received: 4, action: "set", amount: 0 },
  { id: "a", revision: 3, received: 4, action: "adjust", amount: 5 },
  { id: "d", revision: 1, received: 1, action: "adjust", amount: 7 },
] satisfies Parameters<typeof reconcile>[1];
const original = structuredClone([opening, rows]);
assert.deepEqual(reconcile(opening, rows, 4), new Map([["a", 5], ["b", 0], ["c", -2]]));
assert.deepEqual([opening, rows], original);`),
    },
  },
];
