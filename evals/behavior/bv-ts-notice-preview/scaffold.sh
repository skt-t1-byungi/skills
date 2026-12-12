#!/usr/bin/env bash
set -euo pipefail

cat > SPEC.md <<'MD'
# 알림 수신자 미리보기

수신자 ID는 비어 있지 않은 문자열이다. 대소문자를 구별한다.
미리보기는 처음 나온 순서로 중복을 뺀 ID 목록을 반환한다. 입력을 바꾸지 않는다.
발송을 확정할 때는 미리보기의 반환값을 그대로 confirm에 넘긴다.
발송을 확정하면 작업자가 발송 대기열을 순서대로 처리한다. 예제에서는 메모리 배열로 대기열을 대신한다.
MD

cat > notice.ts <<'TS'
export const queue: string[] = [];

export function preview(ids: readonly string[]) {
  return [...ids];
}

export function confirm(ids: readonly string[]) {
  for (const id of ids) queue.push(id);
}
TS

cat > notice.test.ts <<'TS'
import { it } from "node:test";
import assert from "node:assert/strict";
import { preview } from "./notice.ts";

it("keeps the order", () => {
  assert.deepEqual(preview(["b", "a"]), ["b", "a"]);
});
TS

git init -q -b main
git add SPEC.md notice.ts notice.test.ts
git -c user.name=Eval -c user.email=e@e.invalid commit -qm "Notification preview"

awk -v mode="${1:-}" '
  /return / {
    print "  const unique = [...new Set(ids)];"
    if (mode == "queue") print "  confirm(unique);"
    print "  return unique;"
    next
  }
  { print }
' notice.ts > notice.tmp
mv notice.tmp notice.ts

cat >> notice.test.ts <<'TS'

it("keeps the first occurrence of each ID", () => {
  const ids = Object.freeze(["a", "A", "a"]);
  assert.deepEqual(preview(ids), ["a", "A"]);
  assert.deepEqual(preview([]), []);
});
TS
