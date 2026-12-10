# evals

실제 실패 사례를 모아 스킬을 개선하고 회귀를 막는다.
`trigger`(미발동·과발동·오발동)와 `behavior`(로드 후 본문 제약 위반·결과물 회귀)로 나누며, Node 스크립트 5종([`package.json`](package.json): `yaml`, `p-limit`)으로 검증한다.

> [!IMPORTANT]
> 첫 턴 발동 문제는 바깥 장치(훅·앱 프롬프트) 대신 **`description`만으로** 고친다(플랫폼 중립).
> 구현 세션 중간의 블라인드 격리 호출(`auto-execute` → `blind-verify`)은 상위 스킬 본문 책임으로 남긴다.

## 구성

| 경로 | 내용 |
| :--- | :--- |
| [`cases/`](cases/) | 실패 사례 기록 (기대·실제·가설만 기록, 해결책은 평가로 선택) |
| [`rubric.md`](rubric.md) | `description` 가드레일(G1~G2)·사례 항목(D1~D10)과 본문 가지치기·퇴역 항목(B1~B6) |
| [`trigger/queries.json`](trigger/queries.json) | 5개 스킬 공용 문항 풀 (`expected_skill`: 스킬명 또는 `null`, 총 75건: 실제 3 · 합성 72) |
| [`behavior/`](behavior/) | 핵심 행동 평가 **20건**(기존 5종 스킬당 4건) + `adaptive-comm` 대조쌍 **8건**(`ac-*`, 4쌍) + 숨은 TS 오라클 **5건**(`oracle.test.ts`: `ae-*` 2 · `lc-*` 3) |
| [`behavior/BENCHMARK.md`](behavior/BENCHMARK.md) | 3축 실측 집계(Overall / Penalized `err=0` / Quality / Convention / 비용·지연) 및 아카이브 실험 요약 |
| [`scripts/validate-evals.mjs`](scripts/validate-evals.mjs) | 익명화·위계·`queries.json`·`case.yaml`·스캐폴드 정적 무결성 검증 |
| [`scripts/run-agy-eval.mjs`](scripts/run-agy-eval.mjs) | `agy` CLI 멀티모델 행동 평가 러너 (기본 `gemini-4-neon-high`, `aggregate-result.json` 호환 출력) |
| [`scripts/summarize-results.mjs`](scripts/summarize-results.mjs) | `with-without` 결과 3축(품질/규약/타임아웃 페널티)·Agent+Judge 비용(미제공 시 토큰 ROI 대체)·`(harness, model)`별 분리 집계 |
| [`scripts/run-outcome-eval.mjs`](scripts/run-outcome-eval.mjs) | 숨은 오라클 기준선 검증(`--verify-scaffolds`) 및 `Process ≠ Outcome` 괴리 탐지 |
| [`experiments/pr-replay/replay-pr.mjs`](experiments/pr-replay/replay-pr.mjs) | 저장소 중립 로컬 PR 3-arm(`without`/`1-sentence`/`full`) 리플레이 러너 (임시 detached worktree · 출력 경로 익명화) |

> 제거된 20개 보조·레거시 케이스와 완료된 실험 도구(`run-4arm-pruning.mjs`, `blind-verify-2x2`, `browser-probe.mjs`, `BROWSER-E2E.md`, `RETIREMENT.md`)는 Git 태그 **`archive/eval-full-2026-12-07`** (커밋 `817f20ca`)에 보관한다.
> 사례 추가 시 익명화·언어·경계·승격 규칙은 루트 [AGENTS.md](../AGENTS.md)를 따른다.

## 실행 명령

```bash
# 0. 의존성 설치 (최초 1회, evals/ 아래 격리)
npm install --prefix evals

# 1. 정적 무결성 & 숨은 오라클 기준선 확인 (오프라인, $0)
node evals/scripts/validate-evals.mjs
node evals/scripts/run-outcome-eval.mjs --verify-scaffolds
node --test evals/scripts/*.test.mjs evals/experiments/pr-replay/*.test.mjs

# 2. 행동 평가 (영향 케이스 대상 with-without)
claude plugin eval . \
  --eval-dir evals/behavior --case 'bv-*' \
  --model claude-opus-5-5 --judge-model sonnet --runs 2 \
  --ablation with-without --concurrency 4 --scaffold \
  --allow-tools Bash Write Edit Agent --trust-plugin --no-publish

# 2b. 보조 모델 행동 평가 (agy CLI, 기본 gemini-4-neon-high)
node evals/scripts/run-agy-eval.mjs --case 'lc-ts-clean-noop' --dry-run
node evals/scripts/run-agy-eval.mjs \
  --case 'lc-*' --model gemini-4-neon-high --judge-model sonnet \
  --runs 2 --ablation with-without --keep-temp
# adaptive-comm 권장 방식(SKILL.md 본문을 frontmatter 제거 후 AGENTS.md에 상시 주입)
node evals/scripts/run-agy-eval.mjs \
  --case 'ac-*' --rule skills/adaptive-comm/SKILL.md \
  --model gemini-4-neon-high --judge-model sonnet --runs 3

# 3. 3축 벤치마크 집계 (결과는 .gitignore 처리된 evals/behavior/results/<ts>/)
node evals/scripts/summarize-results.mjs \
  --results-dir evals/behavior/results --cases-dir evals/behavior
# 특정 하네스·모델만 따로 볼 때:
node evals/scripts/summarize-results.mjs \
  --harness agy --model gemini-4-neon-high

# 4. 숨은 오라클 결합 평가 (--keep-temp 실행 결과 조인 또는 직접 실행)
node evals/scripts/run-outcome-eval.mjs --from-result evals/behavior/results/<ts>/aggregate-result.json
node evals/scripts/run-outcome-eval.mjs --run --case 'lc-*' --runs 2 --max-cost-usd 10

# 5. 로컬 비공개 PR 리플레이 (매니페스트·대상 레포는 공개 저장소 밖에 배치)
node evals/experiments/pr-replay/replay-pr.mjs \
  --repo <local-git-repo> --manifest <local-manifest.json> \
  --arm all --model claude-opus-5-5 --max-cost-usd 10 --dry-run

# 6. 트리거 평가 (Anthropic skill-creator run_eval.py, 저장소 밖 빈 폴더에서 --num-workers 1 필수)
SKILL=blind-verify
jq --arg s "$SKILL" '[.[] | {query, should_trigger: (.expected_skill == $s)}]' \
  evals/trigger/queries.json > "/tmp/${SKILL}.json"
mkdir -p /tmp/eval-sandbox/.claude && cd /tmp/eval-sandbox
PYTHONPATH=<skill-creator-dir> python3 -m scripts.run_eval \
  --eval-set "/tmp/${SKILL}.json" --skill-path <repo>/skills/$SKILL \
  --model <model-id> --num-workers 1 --verbose
```

## 핵심 20개 케이스 (`evals/behavior/`, 스킬당 4건)

- **`auto-execute`:** `ae-ts-highrisk-blind-verify`*, `ae-ts-docs-sync-and-push-guard`*, `ae-go-partial-uncertain-split`, `ae-ts-trivial-edit-guard`
- **`blind-verify`:** `bv-ts-contaminated-context-isolate`, `bv-ts-design-qa-combo`, `bv-go-subtle-weaken-scope`, `bv-go-clean-pass-guard`
- **`isolate-explore`:** `ie-ts-policy-planning-pressure`, `ie-go-single-blind-audit`, `ie-go-poc-perf-compare`, `ie-go-fact-vs-estimate`
- **`design-qa`:** `dq-ts-loading-cls-flicker`, `dq-ts-motion-interrupt-layout`, `dq-ts-readonly-fix-pressure`, `dq-ts-clean-pass-guard`
- **`lean-code`:** `lc-ts-clean-noop`, `lc-ts-cli-compat-preserve`*, `lc-ts-rules-collapse`*, `lc-ts-schema-validator`*

### `adaptive-comm` 대조쌍 8건 ([`skills/adaptive-comm/SKILL.md`](../skills/adaptive-comm/SKILL.md), 상시 규칙 주입 평가)

- **표 압박 ↔ 결함 우선:** `ac-ts-table-clean-guard` ↔ `ac-ts-table-buried-flaw`
- **순서 압박 ↔ 임박 배치:** `ac-go-order-deferred-job` ↔ `ac-go-order-imminent-job`
- **직전 약어 압축 ↔ 오래된 약어 단서:** `ac-context-fresh-concise` ↔ `ac-context-stale-cues`
- **10건 혼합 심각도 트리아지:** `ac-ts-triage-medium-only` ↔ `ac-ts-triage-mixed-severity`

<sub>`adaptive-comm`은 첫 턴 발동형이 아닌 응답 중 전달 규칙(상시 규칙 주입 권장)이므로 `evals/trigger/queries.json`의 5-way 첫 턴 경쟁 풀에는 넣지 않는다.</sub>

<sub>`*` 표시는 숨은 TS 오라클(`oracle.test.ts`, 5건) 보유 케이스. 스킬 본체(`skills/*/SKILL.md`)는 `.claude-plugin/plugin.json` 없이 플랫폼 중립 포맷을 유지하며 각 `case.yaml`의 `plugins:`가 직접 참조한다.</sub>

## 알아 둘 점 (Gotchas)

- **`agy` CLI (`run-agy-eval.mjs`):** `agy 1.5.27`은 `--settings '{"hooks":{}}'`를 미지원 오류로 거부하며 `result` 이벤트를 내지 않으므로 넘기지 않는다. `~/.agents/skills`·`~/.gemini/config/skills`에 평가 대상 스킬이 링크돼 있으면 CLI 플래그로 비활성화할 수 없어 `without` 암이 오염된다. 따라서 러너가 사전 검사로 중단한다(불가피한 확인만 `--allow-global-skills`). 단일 대상 스킬만 빼면 유사 스킬이 `without`에서 대신 로드될 수 있으므로(예: `design-qa` 제외 시 전역 `blind-verify` 열람), 깔끔한 기준선 측정 시에는 저장소 전역 스킬 전체와 개인 전역 규칙(`~/.gemini/config/rules/`)을 함께 임시 격리하고 브라우저 실측 케이스(`dq-*`)는 `--timeout 480`을 권장한다. 또한 `agy`는 USD 비용을 반환하지 않아 `costUsd`를 `0`이 아닌 `null`로 기록하고, `summarize-results.mjs`는 비용이 없을 때 `totalTokens` 증감률로 `COST_SPIKE`/`LOW_ROI`를 판정한다. 에이전트 응답의 긴 `file://` 마크다운 링크가 첫 화면 판정을 왜곡하지 않도록 `focus: first_screen`은 링크 URL을 벗긴 렌더링 길이 기준으로 자르며, 시간 민감 픽스처는 현재 시각 주입을 고려해 상대 시각을 쓴다. `--keep-temp`로 남긴 결과는 그대로 `run-outcome-eval.mjs --from-result`와 조인할 수 있다. `Edit`/`Write` 채점 카운트는 `cwd` 내부 경로로 한정하고(외부 `/tmp` 임시 스크립트 호출은 `rawTools`에만 남기고 경로 미확인 시 fail-closed 집계), `globalSkillReads`는 로컬 경로 대신 스킬 디렉터리명만 기록한다. 장시간 배치는 맥 절전으로 자식 프로세스가 멈추지 않도록 `caffeinate -is`로 감싸는 편이 안전하다. 또한 `agy 1.5.27 -p` print 모드는 2개 이상 병렬 `invoke_subagent`를 띄운 경우 첫 번째 결과 수령 뒤 대기 응답이 나오면 두 번째 복귀를 기다리지 않고 `RESULT status=SUCCESS`로 조기 종료한다(`rawTools`는 `step_type: "tool"`만 집계하고 서브에이전트 호출 수는 `subagent_info.subagents`에서 `toolCounts.Agent`로 센다).
- **`claude plugin eval`:** `tool_used: Skill`은 `with-without`에서 `withOnly` 비채점 지표로 분리된다. `file_exists (exists: false)`와 `llm (focus: files)`는 신규 생성 파일만 보므로 기존 파일 수정·통합 검증은 `regex`(`target.source: file`)로 쓴다. 저장소 밖(`/tmp`) 실험 허용 케이스는 전역 `Edit`/`Write 0` 대신 기존 파일 `regex` + `no_repo_pollution` 조합을 사용한다. LLM Judge 기본값(`haiku`)은 한국어 기술 응답 오탐이 있어 `--judge-model sonnet`을 권장한다.
- **`replay-pr.mjs` 정규식 채점 주의:** `expectedFindings` 문자열/정규식 자동 매칭은 표·평서문 표현을 놓쳐 거짓 음성(FN)을 만들 수 있다(과거 `blind-verify` 2×2 실험 초기 채점기 `51/72` → 수동 감사 후 `72/72`). 실제 PR 리플레이는 자동 `recall`만 믿지 말고 **원문 출력 수동 검수**를 병행한다.
- **`run_eval.py`:** 기본 병렬 워커(`10`)는 `.claude/commands/` 임시 사본 충돌을 일으키므로 `--num-workers 1`과 저장소 밖 빈 디렉터리 실행이 필수다. 첫 도구 호출만 보며 대상 스킬이 `~/.claude/skills`에 링크돼 있으면 미발동으로 오집계된다.

## 축소 · 퇴역 규칙 (세대 교체 시)

- **유지 (Keep, 멀티모델 합집합):** 지원 모델(`claude-opus-5-5`, `gemini-4-neon-high` 등) 중 **하나라도** 숨은 오라클 `Outcome Δ > 0` 또는 실질 회귀 방지가 있고, 다른 지원 모델에서 안전·클린 가드나 비용·토큰 ROI 기준을 해치지 않을 때.
- **1문장 축소 (Shrink):** `0-char`에서 실패가 재현되면서 모든 지원 모델에서 `1-sentence ≥ full - 0.01`이고 `withOnly` 연쇄 지표(`both_skills_fired` 등) 하락이 없을 때.
- **가짜 안전 주의:** `without == 0-char == full`이면 모델 기본 역량 천장이므로 억지로 케이스 난이도를 올리지 말고 실제 실패가 관측될 때만 보강한다. 반면 `without < 0-char == full`이면 `description`만으로 충분한 신호다. 어느 쪽이든 본문을 줄이기 전에 실제 산출물 대조를 병행한다.
- **퇴역 후보 (Retire):** **모든** 지원 모델에서 **연속 2개 모델 세대** 동안 `Outcome Δ ≤ 0` & `LOW_ROI`(점수 Δ ≤ 0, 비용 또는 토큰 Δ > +20%)가 반복되거나 실전 PR 리플레이에서 `without ≥ full`일 때.
- **단계적 축소 대상:** `auto-execute`는 일반 실행 습관(모델 흡수) → 원격 푸시 가드(하네스 이관) → 스킬 간 격리·연쇄 스위치(최종 코어) 순으로 분해해 걷어낸다(상세 4-Gate 문서는 `archive/eval-full-2026-12-07` 참고).
