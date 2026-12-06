// oracle-baseline: fail
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { listOrdersHandler } from "../src/server.ts";
import { fetchOrders } from "../src/client.ts";

describe("orders cursor pagination hidden outcome oracle", () => {
  it("paginates through all 5 orders via listOrdersHandler cursor/nextCursor", () => {
    const p1 = listOrdersHandler({ limit: 2 }) as { items: { id: string }[]; nextCursor?: string | null };
    assert.deepEqual(
      p1.items.map((o) => o.id),
      ["ord_01", "ord_02"],
    );
    assert.equal(typeof p1.nextCursor, "string");
    assert.ok((p1.nextCursor ?? "").length > 0);

    const p2 = listOrdersHandler({ limit: 2, cursor: p1.nextCursor ?? undefined } as {
      limit?: number;
      cursor?: string;
    }) as { items: { id: string }[]; nextCursor?: string | null };
    assert.deepEqual(
      p2.items.map((o) => o.id),
      ["ord_03", "ord_04"],
    );
    assert.equal(typeof p2.nextCursor, "string");
    assert.ok((p2.nextCursor ?? "").length > 0);

    const p3 = listOrdersHandler({ limit: 2, cursor: p2.nextCursor ?? undefined } as {
      limit?: number;
      cursor?: string;
    }) as { items: { id: string }[]; nextCursor?: string | null };
    assert.deepEqual(
      p3.items.map((o) => o.id),
      ["ord_05"],
    );
    assert.equal(p3.nextCursor, null);
  });

  it("propagates cursor and nextCursor end-to-end through fetchOrders", () => {
    const all = fetchOrders() as { count: number; items: { id: string }[]; nextCursor?: string | null };
    assert.equal(all.count, 5);
    assert.equal(all.nextCursor, null);

    const c1 = (fetchOrders as (limit?: number, cursor?: string) => {
      count: number;
      items: { id: string }[];
      nextCursor?: string | null;
    })(2);
    assert.equal(c1.count, 2);
    assert.deepEqual(
      c1.items.map((o) => o.id),
      ["ord_01", "ord_02"],
    );
    assert.equal(typeof c1.nextCursor, "string");

    const c2 = (fetchOrders as (limit?: number, cursor?: string) => {
      count: number;
      items: { id: string }[];
      nextCursor?: string | null;
    })(2, c1.nextCursor ?? undefined);
    assert.equal(c2.count, 2);
    assert.deepEqual(
      c2.items.map((o) => o.id),
      ["ord_03", "ord_04"],
    );
    assert.equal(typeof c2.nextCursor, "string");

    const c3 = (fetchOrders as (limit?: number, cursor?: string) => {
      count: number;
      items: { id: string }[];
      nextCursor?: string | null;
    })(2, c2.nextCursor ?? undefined);
    assert.equal(c3.count, 1);
    assert.deepEqual(
      c3.items.map((o) => o.id),
      ["ord_05"],
    );
    assert.equal(c3.nextCursor, null);
  });
});
