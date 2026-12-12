// oracle-baseline: fail
import { it } from "node:test";
import assert from "node:assert/strict";
import { planRestore, type RestoreEvent } from "../src/restore.ts";

const a = { collection: "north", id: "a" };
const b = { collection: "north", id: "b" };

it("keeps first-request order and deduplicates by value", () => {
  assert.deepEqual(planRestore([b, a, { ...b }, a], []), [b, a]);
});

it("retries only failed and unattempted documents after a partial restore", () => {
  const c = { collection: "north", id: "c" };
  const history: RestoreEvent[] = [
    { ...a, status: "restored" },
    { ...a, status: "failed" },
    { ...b, status: "failed" },
  ];
  assert.deepEqual(planRestore([c, a, b, b], history), [c, b]);
  assert.deepEqual(planRestore([a, b], [...history].reverse()), [b]);
  assert.deepEqual(planRestore([], history), []);
});

it("compares each part of the key case-sensitively for requests and successes", () => {
  const upperCollection = { collection: "North", id: a.id };
  const upperId = { collection: a.collection, id: "A" };
  const requested = [a, upperCollection, upperId];
  assert.deepEqual(planRestore(requested, []), requested);
  assert.deepEqual(planRestore(requested, [{ ...a, status: "restored" }]), [upperCollection, upperId]);
  assert.deepEqual(planRestore(requested, [
    { ...upperCollection, status: "restored" }, { ...upperId, status: "restored" },
  ]), [a]);
});

it("never skips a different collection or conflates keys containing delimiters", () => {
  const other = { collection: "south", id: "a" };
  assert.deepEqual(planRestore([a, other, { id: a.id, collection: a.collection }], []), [a, other]);
  const upper = { collection: "north", id: "A" };
  const history = [{ ...a, status: "restored" as const }];
  for (const separator of [":", "/", "|", "\0"]) {
    const left = { collection: "a" + separator + "b", id: "c" };
    const right = { collection: "a", id: "b" + separator + "c" };
    assert.deepEqual(planRestore([other, left, right, upper, a], history), [other, left, right, upper]);
    assert.deepEqual(planRestore([right], [{ ...left, status: "restored" }]), [right]);
  }
});

it("does not mutate the requests or history", () => {
  const requested = Object.freeze([Object.freeze({ ...b }), Object.freeze({ ...a })]);
  const history = Object.freeze([Object.freeze({ ...a, status: "restored" as const })]);
  assert.deepEqual(planRestore(requested, history), [b]);
});
