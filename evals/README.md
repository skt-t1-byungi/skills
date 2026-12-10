# 스킬 평가

설치할 스킬을 고르는 첫 턴은 [트리거 문항](trigger/queries.json)으로, 로드 후의 행동은 [행동 케이스](behavior/)로 평가한다. 행동 점수와 코드의 정확성은 따로 본다. [측정 기준선](behavior/BENCHMARK.md)에는 두 모델의 결과와 알려진 한계를 남겼다.

## 로컬 검증

저장소 루트에서 실행한다. 정적 검증은 스킬 위계, 익명화, 문항과 초기 파일의 무결성을 확인한다. 숨은 테스트는 모델에 보여 주지 않고, 초기 코드가 예상대로 통과하거나 실패하는지 먼저 확인한다.

```bash
npm ci --prefix evals
npm test --prefix evals
node evals/scripts/validate-evals.mjs
node evals/scripts/run-outcome-eval.mjs --verify-scaffolds
```

[비교 예시](../examples/lean-code/)를 수정했다면 그 폴더에서 `node --test ts-*/*.test.ts`와 `go test ./...`를 실행한다. CLI 파서, 규칙 평가기, 스키마 검증기의 `before/` 파일은 행동 평가의 초기 코드로도 쓰인다.

## 행동 평가

바꾼 스킬의 케이스만 골라 같은 입력에서 적용(`with`)과 제외(`without`)를 비교한다.

```bash
claude plugin eval . --eval-dir evals/behavior --case 'lc-*' \
  --model claude-opus-5-5 --judge-model sonnet --runs 2 \
  --ablation with-without --concurrency 4 --scaffold \
  --allow-tools Bash Write Edit Agent --trust-plugin --no-publish

node evals/scripts/run-agy-eval.mjs --case 'lc-*' \
  --model gemini-4-neon-high --judge-model sonnet --runs 2 --keep-temp

# adaptive-comm은 권장 설치 방식에 맞춰 본문을 AGENTS.md로 주입한다.
node evals/scripts/run-agy-eval.mjs --case 'ac-*' \
  --rule skills/adaptive-comm/SKILL.md --runs 3
```

- **깨끗한 기준선.** `agy`는 전역 스킬과 규칙도 읽는다. 비교할 때는 이 저장소의 스킬과 관련 상시 규칙이 없는 환경을 사용한다. 러너는 대상 스킬 충돌을 검사하며 `--dry-run`으로 케이스와 충돌을 미리 확인할 수 있다. 브라우저를 실행하는 `dq-*`는 Neon 기준선에서 `--timeout 480`을 사용했다.
- **채점 범위.** Claude의 `tool_used: Skill`은 두 조건의 점수에서 제외되는 발동 지표다. 기존 파일 변경을 검사할 때는 신규 파일만 보는 채점기 대신 `regex`의 `target.source: file`을 사용한다. 임시 경로의 실험을 허용하는 케이스는 저장소 안의 변경만 감점한다.
- **결과 해석.** [집계기](scripts/summarize-results.mjs)는 하네스·모델별로 품질, 행동 규약, 오류를 0점으로 포함한 점수를 나눠 보여 준다. 비용이 없는 실행은 토큰 증감으로 비교한다. 원본은 Git에서 제외된 `behavior/results/`에 쌓인다.

```bash
node evals/scripts/summarize-results.mjs --harness agy --model gemini-4-neon-high
# --keep-temp로 작업 공간을 남겨 둔 실행에 숨은 테스트를 적용한다.
node evals/scripts/run-outcome-eval.mjs --from-result "evals/behavior/results/<run>/aggregate-result.json"
# Claude 실행과 숨은 테스트를 한 번에 수행한다.
node evals/scripts/run-outcome-eval.mjs --run --case 'lc-*' --runs 2 --max-cost-usd 10
```

## 첫 턴 발동과 PR 리플레이

[실제 놓친 사례](cases/)에서 첫 턴 문제를 재현할 때는 `description`을 조정한다. 구현 중 독립 검증을 호출할 책임은 `auto-execute` 본문에 있다. `adaptive-comm`은 상시 적용을 권장하므로 첫 턴 경쟁에서 제외한다.

트리거 평가는 Anthropic skill-creator의 `run_eval.py`를 사용한다. 대상 스킬이 전역에 설치되지 않은 환경에서, 임시 명령 파일 충돌을 막기 위해 저장소 밖 빈 디렉터리와 워커 하나를 쓴다.

```bash
repo=$PWD
skill=blind-verify
sandbox=$(mktemp -d)
jq --arg s "$skill" '[.[] | {query, should_trigger: (.expected_skill == $s)}]' \
  evals/trigger/queries.json > "$sandbox/queries.json"
mkdir "$sandbox/.claude"
(cd "$sandbox" && PYTHONPATH="<skill-creator-dir>" python3 -m scripts.run_eval \
  --eval-set "$sandbox/queries.json" --skill-path "$repo/skills/$skill" \
  --model "<model-id>" --num-workers 1 --verbose)
```

[PR 리플레이](experiments/pr-replay/replay-pr.mjs)는 로컬 저장소의 커밋을 임시 worktree에서 재생한다. 비공개 매니페스트와 대상 저장소는 공개 저장소 밖에 둔다. `expectedFindings` 정규식은 같은 결함을 다르게 표현한 답을 놓칠 수 있어 실제 판정에는 원문 확인이 필요하다.

```bash
node evals/experiments/pr-replay/replay-pr.mjs \
  --repo "<local-git-repo>" --manifest "<local-manifest.json>" --arm all --dry-run
```

케이스 작성은 [AGENTS.md](../AGENTS.md), 본문 축소·퇴역 판단은 [루브릭](rubric.md)을 따른다. 이전 40개 케이스와 4조건 가지치기·2×2 실험 도구는 Git 태그 `archive/eval-full-2026-12-07`에 있다.
