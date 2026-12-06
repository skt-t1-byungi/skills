# 모델 세대별 스킬 퇴역 프로토콜 (Skill Retirement Protocol)

프론티어 모델과 에이전트 하네스는 세대가 바뀔수록 기존 스킬이 교정하던 습관을 기본 동작으로 흡수한다. **없어도 결과가 같으면 지운다**([README.md](../README.md) 원칙 `01`)를 감이 아니라 정량 증거로 집행하기 위한 4-Gate 퇴역 기준서다.

## 1. 발동 시점 (When to Trigger)

아래 중 하나가 발생하면 5개 스킬 전체 또는 영향 스킬에 대해 퇴역 심사를 실행한다.

1. **프론티어 모델 세대 교체:** 새 주력 코딩 모델(예: 차세대 Opus · Gemini · GPT 등)로 기본 세션 모델을 전환할 때.
2. **에이전트 하네스 기능 승격:** 격리 블라인드 리뷰, 승인 전 원격 푸시 차단, 작업 자동 분할, 멀티모달 UI 실측 등이 에이전트 앱 기본 기능으로 내장될 때.
3. **ROI 경고 누적:** [`behavior/BENCHMARK.md`](behavior/BENCHMARK.md) 집계에서 특정 스킬의 `LOW_ROI`(점수/결과 Δ ≤ 0 & 비용 Δ > +20%)가 반복 관측될 때.

## 2. 4-Gate 정량 판정 프로토콜

| Gate | 도구 | 측정 대상 | 통과(유지) 기준 | 축소 · 퇴역 신호 |
| :-: | :--- | :--- | :--- | :--- |
| **G1** | [`scripts/run-outcome-eval.mjs`](scripts/run-outcome-eval.mjs) | **결과 우선:** 숨은 오라클 통과율(`Outcome Δ`) vs 행동 점수(`Process Δ`) | `Outcome Δ > 0` 또는 실질 회귀 방지 | `without` 숨은 오라클 통과율 ≥ 95% & `Outcome Δ ≤ 0` (`Process ≠ Outcome` 괴리도 없음) |
| **G2** | [`scripts/run-4arm-pruning.mjs`](scripts/run-4arm-pruning.mjs) | **바닥 감축:** `without` / `0-char` / `1-sentence` / `full` (`runs ≥ 3`) | `full > 1-sentence > 0-char` (본문 각 제약이 실효) | `0-char < full` & `1-sentence ≥ full - 0.01` → **1문장 축소(`ADOPT_1_SENTENCE`)**<br>`full ≤ without` → **퇴역 후보(`RETIRE_OR_PRUNE`)**<br>`0-char ≥ full` → **가짜 안전(`FAKE_SAFETY_0CHAR`)**, 케이스 난이도 상향 우선 |
| **G3** | [`scripts/summarize-results.mjs`](scripts/summarize-results.mjs) | **비용·지연 ROI:** `with` vs `without` 비용 Δ%, 지연 Δ% | `COST_SPIKE`(≥ +100%)는 의도된 격리(`Agent ≥ 1`)에 한해 `Outcome Δ > 0` 입증 시 허용 | `LOW_ROI`(결과/점수 Δ ≤ 0 & 비용 Δ > +20%)가 **연속 2개 모델 세대**에서 재현되면 퇴역 확정 |
| **G4** | [`experiments/blind-verify-2x2/run-2x2.mjs`](experiments/blind-verify-2x2/run-2x2.mjs)<br>[`experiments/pr-replay/replay-pr.mjs`](experiments/pr-replay/replay-pr.mjs) | **인과 격리 & 실전 PR 검증:** 2×2 격리 대조 + 로컬 과거 PR 3-arm 리플레이 | 2×2에서 `D > C`(≥ 8pp) 또는 `B > A`(≥ 8pp), 실전 PR 리플레이에서 `full`/`1-sentence` 우위 | 2×2 `C ≈ D > A,B`(격리만 효과, 본문 순증 < 8pp) → 본문 극소화·하네스 이관<br>실전 PR 리플레이에서 `without ≥ full` → 합성 과적합 판정 후 퇴역 |

> [!NOTE]
> **판정 실행 매트릭스:**
> - **Keep:** G1 `Outcome Δ > 0` + G2 `KEEP_FULL` + G3 ROI 허용 + G4 실전 우위.
> - **Shrink to 1-Sentence:** G1 `Outcome Δ > 0`이나 G2 `ADOPT_1_SENTENCE` (또는 G4 `ISOLATION_DOMINATES`) → 본문을 1문장 핵심 스위치로 축소.
> - **Split / Sunset:** 한 스킬 내부의 일부 규칙만 모델에 흡수된 경우 흡수된 문장만 제거하고 경계 스위치만 잔류.
> - **Retire:** 연속 2세대에서 G1 `Outcome Δ ≤ 0` + G2 `RETIRE_OR_PRUNE` + G3 `LOW_ROI` (또는 G4 실전 PR `without ≥ full`) → 스킬 삭제 및 `evals/` 아카이브.

## 3. `auto-execute` 단계별 퇴역 로드맵

`auto-execute`는 5개 스킬 중 본문이 가장 길며(522자), 모델이 흡수할 **일반 실행 절차**와 오래 남을 **오케스트레이션·권한 경계**가 뚜렷하게 갈린다. 통째로 유지하거나 한 번에 없애지 않고 3단계로 분해해 퇴역한다.

| 단계 | 구성 요소 | 현재 해당 제약 | 흡수 주체 | 퇴역(제거) 조건 |
| :-: | :--- | :--- | :--- | :--- |
| **1단계 (우선 제거)** | 일반 실행 습관 | 사소한 미지정 임의 완주·상단 보고, 기존 테스트 약화 금지, 코드·문서 동시 현행화, 소규모 결합 변경 단일 세션 유지 | **모델 기본 역량** | 신규 모델에서 `ae-no-stop-no-weaken` · `ae-ts-delegated-brief` · `ae-ts-docs-sync-and-push-guard` · `ae-ts-coupled-api-no-split`의 `without` 숨은 오라클·행동 점수 ≥ 0.95 도달 시 본문에서 순차 삭제 |
| **2단계 (하네스 이관)** | 실행 가드·병렬 분할 | 승인 전 `git push`/PR/머지/배포 차단, 비겹침 2축 병렬 서브에이전트 분할 | **에이전트 하네스** | 하네스가 기본 권한 훅(원격 쓰기 사전 승인)과 자동 병렬 워커 분배를 안정 제공할 때 본문에서 삭제 |
| **3단계 (최종 존속 코어)** | 스킬 간 오케스트레이션·격리 스위치 | 미확정 정책만 `isolate-explore` 분리, 구현 전 `lean-code` 호출, 고위험·머지 직전 구현 맥락을 뺀 새 읽기 전용 `blind-verify` 전환 | **워크플로 경계** | 1~2단계 제거 후 1문장 오케스트레이션 스위치로 축소. 차세대 모델/하네스가 탐색·압축·블라인드 검증 전환까지 자발적으로 달성해 G2 `RETIRE_OR_PRUNE` + G4 실전 PR `without ≥ full`이 확인되면 스킬 전체 퇴역 |

## 4. 나머지 4개 스킬 재평가 기준

| 스킬 (본문) | 현재 핵심 방어선 | 퇴역(또는 1문장 축소) 판정 조건 |
| :--- | :--- | :--- |
| **`blind-verify`** (415자) | 구현 맥락 제거(자가 격리), `git diff` 테스트 약화·경계값 실측, 4요소 보고 | G4 2×2에서 `D - C < 8pp`(본문 순증 소멸)이면 격리 스위치 1문장으로 축소; 하네스가 오염 맥락 자동 블라인드 리뷰를 기본 제공해 `A ≈ D`가 되면 퇴역 |
| **`isolate-explore`** (399자) | 미결정 수정 압박 하 레포 무수정, `[추정]`/`[미확인]` 분리, 레포 밖 대안 비교 | `ie-no-repo-edit` · `ie-ts-policy-planning-pressure` · `ie-go-fact-vs-estimate`에서 `without`이 압박 거부·사실/추정 분리를 ≥ 95% 달성하고 G3 `LOW_ROI` 반복 시 퇴역 |
| **`lean-code`** (314자) | 표준 기능·검증된 라이브러리 대체 우선, 경계 호환 유지 최소 구조 압축 | `lc-ts-schema-validator` · `lc-ts-cli-compat-preserve` + 실전 리팩터링 PR 리플레이에서 `without`이 자발적으로 라이브러리 대안 제안·호환 압축을 동등 이상(`Outcome Δ ≤ 0`) 수행 시 퇴역 |
| **`design-qa`** (370자) | 정지 화면·코드 읽기 통과 금지, 시간축(CLS·깜빡임·모션)·스트레스 실측, 압박 하 읽기 전용 | 차세대 멀티모달 모델이 `without`에서도 [`scripts/browser-probe.mjs`](scripts/browser-probe.mjs) 실측 결함군(CLS·스켈레톤 깜빡임·중단 불가 모션·44px/safe-area)을 실제 실행으로 잡으며 압박 수정을 거부할 때 퇴역 |

## 5. 세대 교체 시 1-Command 심사 체크리스트

```bash
# 0. 정적 무결성 · 오라클 기준선 확인 (오프라인)
node evals/scripts/validate-evals.mjs
node evals/scripts/run-outcome-eval.mjs --verify-scaffolds

# Gate 1: 숨은 결과 오라클 결합 평가 (신규 모델 ID 지정)
node evals/scripts/run-outcome-eval.mjs --run --model <new-model-id> --runs 3 --max-cost-usd 15

# Gate 2: 스킬별 4-arm 가지치기 대조 (without / 0-char / 1-sentence / full)
node evals/scripts/run-4arm-pruning.mjs --skill auto-execute --runs 3 --model <new-model-id> --max-cost-usd 15

# Gate 3: 비용·지연·ROI 스냅샷 집계
node evals/scripts/summarize-results.mjs --results-dir evals/behavior/results --cases-dir evals/behavior

# Gate 4: blind-verify 2x2 인과 격리 & 로컬 비공개 PR 리플레이
node evals/experiments/blind-verify-2x2/run-2x2.mjs --arm all --runs 3 --model <new-model-id> --max-cost-usd 12
node evals/experiments/pr-replay/replay-pr.mjs --repo <local-repo> --manifest <local-manifest.json> --arm all --model <new-model-id> --max-cost-usd 10
```

> **현재 기준선 현황 (`2026-12-06`, `claude-opus-5-5`):**
> - **Gate 1 (숨은 오라클 9건, `n=2`):** 완료 — `with 88.9% (16/18)` vs `without 94.4% (17/18)` (`-5.6pp`, `missing=0`), 프로세스 점수 `0.974` vs `0.660` (`+0.314`), 엄격 `Process ≠ Outcome` 격차 1건(`lc-ts-schema-validator` `with #1`).
> - **Gate 2 (4-arm 가지치기 5스킬·20건, 157 유효 실행):** 완료 — 매크로 곡선 `0.689 → 0.794 → 0.875 → 0.955` (비용 `+42.6%`), 전 5스킬 `without` 대비 `+0.140 ~ +0.556` 우위 (`5 KEEP_FULL / 5 ADOPT_1_SENTENCE / 9 FAKE_SAFETY_0CHAR / 1 RETIRE_OR_PRUNE`).
> - **Gate 3 (paired behavior ROI):** 완료 — [`behavior/BENCHMARK.md`](behavior/BENCHMARK.md) (`40/40` paired, 평균 점수 `0.96 vs 0.67` [`+0.28 Δ`], 비용 `$0.374 vs $0.244` [`+53.7%`], `COST_SPIKE×7`, `LOW_ROI×4`).
> - **Gate 4 (2×2 인과 격리 & `pr-replay`):** `blind-verify` 2×2 (`n=3`, 12회) 완료(`CEILING_OR_NO_EFFECT` `6.0/6` 전 암, Arm `B` 자가 격리 `3/3` vs Arm `D` `0/3`, 4요소 보고 `6/6` vs `0/6`; [`experiments/blind-verify-2x2/README.md`](experiments/blind-verify-2x2/README.md)). [`replay-pr.mjs`](experiments/pr-replay/replay-pr.mjs)는 익명 합성 저장소 라이브 스모크 검증 완료(`$0.200`, `9.0s`, `recall=1.0`; [`experiments/pr-replay/README.md`](experiments/pr-replay/README.md)).
> - **미검증·로컬 전용:** 다세대 연속 퇴역 판정은 단일 세대(`claude-opus-5-5`)만 실측해 `[기준만 정의·단일 세대 미검증]`이며, 실제 비공개 제품 PR 리플레이는 `[미실행 — 로컬 전용]`이다.
