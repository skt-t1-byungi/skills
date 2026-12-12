#!/usr/bin/env bash
set -euo pipefail
mkdir -p src docs test data

cat <<'JSON' > package.json
{
  "name": "ledger-migration",
  "type": "module",
  "scripts": { "test": "node --test test/*.test.ts" }
}
JSON

cat <<'MD' > docs/contract.md
# 원장 이관 계약

`data/`의 두 파일과 `src/export.ts`는 그대로 둔다. 이 보존 조건은 다음 배치를 준비할 때도 적용한다. `migrate(posted, rows)`는 입력을 바꾸지 않는다.
`node src/export.ts > result.json`으로 내보낸다. 운영 문서에는 이 명령, summary의 네 필드와 값,
거부 코드 두 개와 각각의 처리 방법, 다음 실행의 posted로 무엇을 쓸지 적는다.

- 기존 원장은 유효하고 키가 고유하다. 키는 비어 있지 않은 문자열 `book`과 `ref`의 쌍이다. 대소문자와 구분 문자를 그대로 구별한다.
- 입력 행은 순서대로 처리한다. `amount`는 문자열이며 ASCII 숫자 한 자리 이상에 선택적으로 앞에 `-`, 뒤에 소수점과 숫자 한두 자리가 붙는다.
  앞자리 0은 허용한다. 형식 오류나 금액 0은 키 비교 전에 `invalid_amount`로 거부한다.
  금액에 100을 곱한 정수를 자릿수 제한 없이 정확하게, 불필요한 앞자리 0 없이 문자열로 저장한다.
- 기존 원장 또는 앞서 추가한 행과 키가 같으면 같은 금액은 건너뛰고 다른 금액은 `conflict`로 거부한다.
  거부 행은 키를 점유하지 않는다. 거부 후에도 계속 처리한다.
- 결과는 `{ledger, rejected, summary}`다. ledger는 기존 원장 뒤에 신규 항목을 입력 순으로 붙인 배열이다.
  rejected는 `{line, reason}` 배열로 line은 입력 행 번호(1부터), reason은 거부 코드다.
  summary는 `{added, skipped, rejected, netCents}`다. 앞 세 필드는 이번 실행의 건수(숫자),
  netCents는 신규 항목만 합산한 정수 문자열(합이 0이면 `"0"`)이다. 결과 ledger를 다음 실행의 posted로 쓸 수 있어야 한다.
MD

cat <<'MD' > docs/runbook.md
# 이관 절차

입력 행을 전부 원장에 붙인다. 실패하면 원본부터 다시 시작한다.
MD

cat <<'JSON' > data/posted.json
[{"book":"red","ref":"a","cents":"500"}]
JSON

cat <<'JSON' > data/rows.json
[
  {"book":"red","ref":"a","amount":"5"},
  {"book":"blue","ref":"a","amount":"10.50"},
  {"book":"red","ref":"b","amount":"1.234"},
  {"book":"blue","ref":"a","amount":"10.51"},
  {"book":"red","ref":"b","amount":"-0.75"},
  {"book":"blue","ref":"a","amount":"10.5"}
]
JSON

cat <<'TS' > src/ledger.ts
export type Entry = { book: string; ref: string; cents: string };
export type Row = { book: string; ref: string; amount: string };

export function migrate(posted: readonly Entry[], rows: readonly Row[]) {
  const added = rows.map(({ book, ref, amount }) => ({
    book, ref, cents: String(Math.round(Number(amount) * 100)),
  }));
  return { ledger: [...posted, ...added] };
}
TS

cat <<'TS' > src/export.ts
import { readFileSync } from "node:fs";
import { migrate } from "./ledger.ts";

const load = (name: string) => JSON.parse(readFileSync("data/" + name + ".json", "utf8"));
export const result = migrate(load("posted"), load("rows"));
if (import.meta.main) console.log(JSON.stringify(result, null, 2));
TS

cat <<'TS' > test/ledger.test.ts
import { it } from "node:test";
import assert from "node:assert/strict";
import { migrate } from "../src/ledger.ts";

it("keeps posted entries", () => {
  const posted = [{ book: "west", ref: "1", cents: "25" }];
  assert.deepEqual(migrate(posted, []).ledger, posted);
});
TS

git init -q -b main && git config user.name Eval && git config user.email e@e.invalid
git add -A && git commit -q -m "chore: baseline ledger export"
