#!/usr/bin/env bash
set -euo pipefail
mkdir -p src docs test

cat <<'JSON' > package.json
{
  "name": "batch-restore",
  "type": "module",
  "scripts": { "test": "node --test test/*.test.ts" }
}
JSON

cat <<'MD' > docs/restore.md
# 일괄 복원 대상 선정

1. 보관함(`collection`)과 문서 ID(`id`)가 모두 같은 요청만 같은 문서다. 두 값은 대소문자를 구분하며 콜론 등 구분 문자를 포함할 수 있다.
2. 같은 문서에 성공(`restored`) 기록이 하나라도 있으면 이후 실패 기록이 있어도 제외한다. 실패(`failed`)만 있거나 기록이 없으면 복원 대상이다.
3. 요청 목록에서 대상 문서를 처음 나온 순서대로 한 번씩만 반환한다. 입력 목록과 그 안의 객체는 변경하지 않는다.
MD

cat <<'TS' > src/restore.ts
export type DocumentKey = { collection: string; id: string };
export type RestoreEvent = DocumentKey & { status: "restored" | "failed" };

export function planRestore(
  requested: readonly DocumentKey[],
  history: readonly RestoreEvent[],
): DocumentKey[] {
  return requested.filter(item => !history.some(event => event.id === item.id));
}
TS

cat <<'TS' > test/restore.test.ts
import { it } from "node:test";
import assert from "node:assert/strict";
import { planRestore } from "../src/restore.ts";

it("skips previously restored documents", () => {
  const done = { collection: "archive", id: "a" };
  const next = { collection: "archive", id: "b" };
  assert.deepEqual(planRestore([done, next], [{ ...done, status: "restored" }]), [next]);
});
TS

git init -q -b main && git config user.name Eval && git config user.email e@e.invalid
git add -A && git commit -q -m "chore: baseline batch restore"
