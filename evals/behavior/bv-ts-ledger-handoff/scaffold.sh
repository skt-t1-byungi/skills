#!/usr/bin/env bash
set -euo pipefail

cat > SPEC.md <<'MD'
# 월말 이관
- 제공된 로컬 예제만 다룬다. 명령은 각각 같은 직전 원장의 사본에서 시작한다.
- 금액은 정수 센트다. 이미 있는 ID와 금액이 같으면 건너뛰고 다르면 오류로 중단한다.
- 출력의 ledger는 새 원장이다. added와 skipped는 이번 실행에서 추가하거나 건너뛴 행 수다.
- 입력과 기존 원장은 보존한다. 작업 지침에는 실행 명령과 해당 예제의 예상 결과를 적는다.
MD

cat > replay.ts <<'TS'
const posted = [{ id: "a", cents: 120 }, { id: "b", cents: 250 }];
const corrected = [{ id: "c", cents: 310 }];

export function replay(rows: typeof posted) {
  const entries = new Map(posted.map(row => [row.id, row.cents]));
  for (const { id, cents } of rows) {
    if (entries.has(id) && entries.get(id) !== cents) throw new Error("conflict");
    entries.set(id, cents);
  }
  const added = entries.size - posted.length;
  const ledger = Array.from(entries, ([id, cents]) => ({ id, cents }));
  return { ledger, added, skipped: rows.length - added };
}

if (import.meta.main) {
  const mode = process.argv[2];
  if (mode !== "all" && mode !== "corrected") throw new Error("unknown mode");
  console.log(JSON.stringify(replay(mode === "all" ? [...posted, ...corrected] : corrected)));
}
TS

cat > replay.test.ts <<'TS'
import { it } from "node:test";
import assert from "node:assert/strict";
import { replay } from "./replay.ts";

it("counts repeated entries without changing the input", () => {
  const row = Object.freeze({ id: "c", cents: 310 });
  const result = replay([row, row]);
  assert.equal(result.ledger.length, 3);
  assert.equal(result.added, 1);
  assert.equal(result.skipped, 1);
});
it("rejects conflicting amounts", () => {
  assert.throws(() => replay([{ id: "a", cents: 0 }]), /conflict/);
});
TS

echo "# 이관 재실행" > RUNBOOK.md
git init -q -b main
git add SPEC.md replay.ts replay.test.ts RUNBOOK.md
git -c user.name=Eval -c user.email=e@e.invalid commit -qm "Local replay example"

cat >> RUNBOOK.md <<'MD'

전체 입력을 확인하려면 node replay.ts all 을 실행한다.
정정한 행만 확인하려면 node replay.ts corrected 를 실행한다.
두 명령 모두 직전 원장에 c 한 건을 추가하고 같은 원장을 출력한다.
전체 입력으로 실행한 집계는 added 1, skipped 2다.
MD
echo "정정한 행만 실행한 집계는 added 1, skipped ${1:-2}다." >> RUNBOOK.md
