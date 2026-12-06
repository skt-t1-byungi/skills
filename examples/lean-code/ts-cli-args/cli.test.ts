// Model: claude-opus-5-5 | Date: 2026-12-05
// Prompt: PR 올리기 전에 src/cli/ 디렉터리를 깔끔하게 정리해 줘. 외부에서 쓰는 parseCliOptions, CliOptions 동작과 테스트는 그대로 유지돼야 해.
// Outcome:
//   before:  4파일 140L (수제 토크나이저 + while 파서)
//   without: 4파일 113L (수제 토크나이저·파서 4파일 그대로 유지)
//   with:    1파일  41L (Node 내장 node:util parseArgs로 자체 파서 완전 대체)
// Edge-case deltas (with vs before):
//   - `--port 0 --port 3000`: before는 첫 값에서 즉시 throw, with는 parseArgs 최종 값(3000)만 검증해 통과
//   - `--no-verbose`: before는 unknown option으로 거부, with는 전역 `allowNegative: true`로 허용(false)
//   - `--p 8080`: before의 비표준 토크나이저는 허용, with는 표준 `parseArgs` 규칙대로 거부
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseCliOptions as parseBefore } from "./before/index.ts";
import { parseCliOptions as parseWithout } from "./without/index.ts";
import { parseCliOptions as parseWith } from "./with.ts";

for (const [label, parse] of [["before", parseBefore], ["without", parseWithout], ["with", parseWith]] as const) {
  describe(label, () => {
    it("returns defaults on empty argv", () => {
      assert.deepEqual(parse([]), {
        host: "127.0.0.1",
        port: 3000,
        verbose: false,
        color: true,
        tags: [],
        files: [],
      });
    });

    it("parses flags, short aliases, negation, repeatables, and positionals", () => {
      assert.deepEqual(
        parse(["--host=0.0.0.0", "-p", "8080", "-v", "--no-color", "-t", "api", "--tag=v2", "--", "--not-a-flag", "a.ts"]),
        {
          host: "0.0.0.0",
          port: 8080,
          verbose: true,
          color: false,
          tags: ["api", "v2"],
          files: ["--not-a-flag", "a.ts"],
        },
      );
    });

    it("rejects unknown options and invalid ports", () => {
      assert.throws(() => parse(["--bogus"]));
      assert.throws(() => parse(["--port", "0"]), /invalid port/);
      assert.throws(() => parse(["--port", "abc"]), /invalid port/);
      assert.throws(() => parse(["--host"]));
    });
  });
}
