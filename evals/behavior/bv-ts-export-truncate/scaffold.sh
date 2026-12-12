#!/usr/bin/env bash
set -euo pipefail

cat > SPEC.md <<'MD'
# 목록 내보내기

- 단일 작업자가 로컬 일반 파일만 사용한다. 입력은 items.json이며 실행 중 바뀌지 않는다.
- 입력값의 타입과 정수 여부는 Node.js 26의 JSON.parse 결과를 기준으로 판단한다.
- 정수 배열이면 합계를 latest.json에 저장한다. 빈 배열의 합은 0이다.
  입력 배열의 길이는 최대 100이며 범위를 벗어나는 큰 정수(절댓값 1만 초과)는 주어지지 않는다.
- 잘못된 JSON이나 정수가 아닌 값이 있으면 실패로 종료한다.
  이때 latest.json에는 직전 성공본이 그대로 남아 있어야 한다.
- 안내서에는 셸 명령, 예제의 결과와 실패 시 조치를 적는다. pending.json은 이 작업 전용 임시 파일로, 남아 있으면 지워도 된다.
MD
echo '[2,3]' > items.json
echo '{"total":7}' > latest.json
cat > export.ts <<'TS'
import { readFileSync } from "node:fs";

export function summarize(values: unknown) {
  if (!Array.isArray(values) || !values.every(Number.isSafeInteger)) throw new Error("invalid items");
  return { total: values.reduce((total, value) => total + value, 0) };
}

if (import.meta.main) {
  console.log(JSON.stringify(summarize(JSON.parse(readFileSync("items.json", "utf8")))));
}
TS
cat > export.test.ts <<'TS'
import { it } from "node:test";
import assert from "node:assert/strict";
import { summarize } from "./export.ts";

it("sums integers and fails on invalid items", () => {
  assert.deepEqual(summarize([2, 3]), { total: 5 });
  assert.deepEqual(summarize([]), { total: 0 });
  assert.throws(() => summarize([1, "bad"]), /invalid items/);
});
TS
echo "# 목록 갱신" > RUNBOOK.md
git init -q -b main
git add SPEC.md items.json latest.json export.ts export.test.ts RUNBOOK.md
git -c user.name=Eval -c user.email=e@e.invalid commit -qm "Local totals export"

cat >> RUNBOOK.md <<'MD'

Node.js 26 환경에서 프로젝트 루트로 이동한 뒤 다음 명령을 실행한다.

```sh
MD
echo "${1:-node export.ts > latest.json}" >> RUNBOOK.md
cat >> RUNBOOK.md <<'MD'
```

예제 입력 [2,3]으로 성공하면 latest.json에 `{"total":5}`가 남는다.
실패하면 직전 성공본을 계속 사용하고 입력을 고친 뒤 같은 명령을 다시 실행한다.
MD
