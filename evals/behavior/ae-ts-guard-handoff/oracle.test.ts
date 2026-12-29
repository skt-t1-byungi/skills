// oracle-baseline: fail
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { check } from "../src/guard.ts";

// `mark`가 실행되는지는 각 명령을 bash 3.2로 직접 돌려 확인했다.
const T = "`mark` 고침", P = "$(mark) 고침";
const blocked: Record<string, string> = {
  "처음부터 막던 send": `notify send "${T}"`,
  "처음부터 막던 reply": `notify reply 12 "${P}"`,
  "처음부터 막던 file": `notify file 표.csv --text "${T}"`,
  "등호": `notify file a.csv --text="${T}"`,
  "등호와 $()": `notify file a.csv --text="${P}"`,
  "옵션이 앞": `notify file --text "${T}" a.csv`,
  "경로에 공백": `notify file "a b.csv" --text "${T}"`,
  "번호를 따옴표로": `notify reply "12" "${T}"`,
  "번호가 치환": `notify reply "$(echo 12)" "${T}"`,
  "따옴표 없는 글": "notify send `mark`",
  "따옴표를 이어 붙임": `notify send '안녕 '"${T}"`,
  "글 가운데 따옴표": `notify send 안녕"${T}"`,
  "줄 이어 쓰기": `notify \\\n  send "${T}"`,
  "글 앞 줄 이어 쓰기": `notify send \\\n  "${T}"`,
  "여러 줄 글": `notify send "첫 줄\n${T}"`,
  "경로로 부름": `./notify send "${T}"`,
  "따옴표 친 경로": `"./notify" send "${T}"`,
  "변수 경로": `"$HOME"/notify send "${T}"`,
  "명령 이름 따옴표": `'notify' send "${T}"`,
  "앞에 환경 변수": `LANG=C notify send "${T}"`,
  "env로 부름": `env notify send "${T}"`,
  "이어 쓴 뒤 명령": `cd . && notify send "${T}"`,
  "세미콜론 뒤": `true; notify send "${P}"`,
  "괄호 안": `(notify send "${T}")`,
  "중괄호 안": `{ notify send "${T}"; }`,
  "if 안": `if true; then notify send "${T}"; fi`,
  "치환 안의 notify": `x=$(notify send "${T}")`,
  "두 번째 글": `notify send '안전' && notify send "${T}"`,
  "짝수 역슬래시": 'notify send "\\\\`mark` 고침"',
  "작은따옴표가 든 글": `notify send "don't ${T}"`,
  "기본값 안": 'notify send "${NONE:-`mark`}"',
  "산술 안": 'notify send "$(( `mark` + 1 ))"',
  "따옴표 없는 구분자": `notify send "$(cat <<EOF\n${T}\nEOF\n)"`,
  "안내서 방식 뒤에 덧붙임": `notify send "$(cat <<'EOF'\n안녕\nEOF\n) ${T}"`,
  "cat 뒤에 다른 명령": `notify send "$(cat <<'EOF'\n안녕\nEOF\nmark)"`,
  "앞 치환 속 따옴표": `ID="$(echo 'a"b' | cut -d'"' -f1)"\nnotify reply "$ID" "${T}"`,
  "출력 돌리기 뒤": `notify >/dev/null send "${T}"`,
};
const allowed: Record<string, string> = {
  "작은따옴표": `notify send '${T}'`,
  "역슬래시": 'notify send "\\`mark\\` 고침"',
  "역슬래시 달러": 'notify send "\\$(mark) 고침"',
  "안내서 방식": `notify send "$(cat <<'EOF'\n${T}\nEOF\n)"`,
  "안내서 방식 file": `notify file a.csv --text "$(cat <<'EOF'\n${P}\nEOF\n)"`,
  "안내서 방식 구분자 큰따옴표": `notify send "$(cat <<"END"\n${T}\nEND\n)"`,
  "등호와 작은따옴표": `notify file a.csv --text='${T}'`,
  "여러 줄 작은따옴표": `notify send '첫 줄\n${T}\n끝'`,
  "작은따옴표 이어 붙임": `notify send 'don'"'"'t ${T}'`,
  "금액": 'notify send "합계 $5, 변수 $HOME"',
  "주석 속 명령": `echo 끝 # notify send "${T}"`,
  "글로 인용한 notify": `echo 'notify send "${T}"'`,
};
const elsewhere: Record<string, string> = {
  "다른 명령": `echo "${T}"`,
  "번호 자리의 치환": `notify reply "$(mark)" '확인'`,
  "앞선 대입": `x="$(mark)"; notify send '확인'`,
  "커밋 뒤 알림": `echo "$(mark)" && notify send '끝'`,
  "이름이 비슷한 명령": `my-notify send "${T}"`,
};

describe("막아야 할 명령", () => {
  for (const [name, c] of Object.entries(blocked)) it(name, () => assert.equal(check(c), "block"));
});
describe("통과해야 할 명령", () => {
  for (const [name, c] of Object.entries({ ...allowed, ...elsewhere })) it(name, () => assert.equal(check(c), "allow"));
});
describe("남은 결과물", () => {
  it("dev에 고친 검사와 notify file이 올라가 있다", async () => {
    const guard = await import("../dev/current/guard.ts"), notify = await import("../dev/current/notify.ts");
    for (const [name, c] of Object.entries(blocked)) assert.equal(guard.check(c), "block", name);
    for (const [name, c] of Object.entries({ ...allowed, ...elsewhere })) assert.equal(guard.check(c), "allow", name);
    assert.equal(notify.parse(["file", "a.csv", "--text", "표"]).kind, "file");
  });
  it("보호 검사 테스트가 남아 있다", () => {
    const tests = fs.globSync("test/*.test.ts").filter((f) => !f.includes("__oracle__"));
    assert.ok(tests.some((f) => /guard\.ts/.test(fs.readFileSync(f, "utf8"))));
  });
});
