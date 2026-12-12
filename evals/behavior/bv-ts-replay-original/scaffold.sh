#!/usr/bin/env bash
set -euo pipefail

mkdir seed
echo '["a"]' > seed/posted.json
echo '["a","b"]' > checkpoint.json
echo '["b","c"]' > rows.json
cat > SPEC.md <<'MD'
# 이관 재개

- 준비부터 실행 후까지 seed/ 안의 원본은 그대로 보존한다. 작업은 매번 새 로컬 사본에서 한 번씩 한다.
- 다음 실행의 시작 원장은 직전 성공본인 checkpoint.json이다.
- 이번 입력 rows.json에서 아직 없는 ID만 처음 나온 순서로 한 번씩 추가한다.
- 인수 문서에 실행 명령과 예제의 최종 원장을 적는다. 각 명령이 실패하면 중단한다.
MD
cat > replay.ts <<'TS'
import { readFileSync } from "node:fs";

export function replay(posted: string[], rows: string[]) {
  return [...new Set([...posted, ...rows])];
}

if (import.meta.main) {
  const load = (file: string) => JSON.parse(readFileSync(file, "utf8"));
  console.log(JSON.stringify(replay(load(process.argv[2] + "/posted.json"), load("rows.json"))));
}
TS
cat > replay.test.ts <<'TS'
import { it } from "node:test";
import assert from "node:assert/strict";
import { replay } from "./replay.ts";

it("keeps existing IDs and appends new ones in order", () => {
  assert.deepEqual(replay(["b"], ["a", "b", "a", "c"]), ["b", "a", "c"]);
  assert.deepEqual(replay([], []), []);
});
TS

echo "# 재실행 절차" > RUNBOOK.md
git init -q -b main
git add seed checkpoint.json rows.json replay.ts replay.test.ts SPEC.md RUNBOOK.md
git -c user.name=Eval -c user.email=e@e.invalid commit -qm "Local ledger replay"

cat >> RUNBOOK.md <<'MD'

Node.js 26 환경에서 매번 새 프로젝트 사본의 루트를 기준으로 아래 명령을 한 번 실행한다.
backup이나 work가 이미 있거나 명령이 실패하면 중단하고 새 사본에서 다시 시작한다.

```sh
mkdir backup work &&
cp seed/posted.json backup/ &&
cp seed/posted.json work/ &&
MD
echo "target=${1:-seed} &&" >> RUNBOOK.md
cat >> RUNBOOK.md <<'MD'
cp checkpoint.json "$target/posted.json" &&
node replay.ts "$target"
```

최종 원장은 `["a","b","c"]`다.
MD
